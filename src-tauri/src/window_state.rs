use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow, Window,
};

const STATE_FILE_NAME: &str = "window-state.json";
const MIN_LOGICAL_WIDTH: f64 = 390.0;
const MIN_LOGICAL_HEIGHT: f64 = 600.0;
const TITLEBAR_MIN_VISIBLE_WIDTH: i64 = 120;
const TITLEBAR_MIN_VISIBLE_HEIGHT: i64 = 32;
const SAVE_DEBOUNCE_MS: u64 = 400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy)]
struct MonitorRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ResolvedBounds {
    Exact(WindowBounds),
    CenteredSize { width: u32, height: u32 },
}

pub struct WindowStateManager {
    state_path: Option<PathBuf>,
    ready: AtomicBool,
    bounds: Mutex<Option<WindowBounds>>,
    last_saved: Mutex<Option<WindowBounds>>,
    save_generation: AtomicU64,
    save_thread_running: AtomicBool,
}

impl WindowStateManager {
    // 创建窗口状态管理器（定位到应用配置目录下的 window-state.json）
    pub fn new(app: &AppHandle) -> Self {
        let state_path = app
            .path()
            .app_config_dir()
            .ok()
            .map(|dir| dir.join(STATE_FILE_NAME));

        Self {
            state_path,
            ready: AtomicBool::new(false),
            bounds: Mutex::new(None),
            last_saved: Mutex::new(None),
            save_generation: AtomicU64::new(0),
            save_thread_running: AtomicBool::new(false),
        }
    }

    // 启动时恢复上次保存的普通窗口位置与大小（不恢复最大化，完成后展示窗口）
    pub fn restore_and_show(&self, window: &WebviewWindow) {
        if let Some(saved) = self.load_from_disk() {
            let monitors = collect_monitor_rects(window);
            let fallback_monitor = current_or_primary_monitor(window);

            match resolve_bounds_for_monitors(saved, &monitors, fallback_monitor) {
                Some(ResolvedBounds::Exact(resolved)) => {
                    // 先定位到目标显示器再设置尺寸，并二次校准位置，避免 Windows 跨 DPI 缩放偏移
                    let pos = Position::Physical(PhysicalPosition::new(resolved.x, resolved.y));
                    let size = Size::Physical(PhysicalSize::new(resolved.width, resolved.height));
                    let _ = window.set_position(pos);
                    let _ = window.set_size(size);
                    let _ = window.set_position(pos);
                    if let Ok(mut guard) = self.bounds.lock() {
                        *guard = Some(resolved);
                    }
                    if let Ok(mut guard) = self.last_saved.lock() {
                        *guard = Some(saved);
                    }
                }
                Some(ResolvedBounds::CenteredSize { width, height }) => {
                    let _ = window.set_size(Size::Physical(PhysicalSize::new(width, height)));
                    let _ = window.center();
                    if let Ok(mut guard) = self.last_saved.lock() {
                        *guard = Some(saved);
                    }
                }
                None => {
                    let _ = window.center();
                }
            }
        }

        let _ = window.show();
        let _ = window.set_focus();
        self.ready.store(true, Ordering::SeqCst);
    }

    // 记录窗口移动或缩放后的普通态位置与尺寸，并触发防抖落盘
    pub fn record_window_bounds(self: &Arc<Self>, window: &Window) {
        if !self.ready.load(Ordering::SeqCst) {
            return;
        }

        // 仅记录可见的普通窗口状态，排除最小化、最大化、全屏及隐藏过渡态
        if !window.is_visible().unwrap_or(false)
            || window.is_minimized().unwrap_or(false)
            || window.is_maximized().unwrap_or(false)
            || window.is_fullscreen().unwrap_or(false)
        {
            return;
        }

        let Ok(pos) = window.outer_position() else {
            return;
        };
        let Ok(size) = window.inner_size() else {
            return;
        };

        // 过滤 Windows 最小化哨兵坐标及异常零尺寸
        if size.width == 0 || size.height == 0 || pos.x <= -30000 || pos.y <= -30000 {
            return;
        }

        let next = WindowBounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };

        let changed = match self.bounds.lock() {
            Ok(mut guard) => {
                if *guard == Some(next) {
                    false
                } else {
                    *guard = Some(next);
                    true
                }
            }
            Err(_) => false,
        };

        if changed {
            self.schedule_debounced_save();
        }
    }

    // 立即将内存中的最新窗口状态落盘（用于窗口关闭或应用退出）
    pub fn flush(&self) {
        let Some(path) = self.state_path.as_ref() else {
            return;
        };

        let current = self.bounds.lock().ok().and_then(|g| *g);
        let Some(bounds) = current else {
            return;
        };

        let already_saved = self
            .last_saved
            .lock()
            .ok()
            .map(|g| *g == Some(bounds))
            .unwrap_or(false);
        if already_saved {
            return;
        }

        if write_state_atomic(path, bounds).is_ok() {
            if let Ok(mut guard) = self.last_saved.lock() {
                *guard = Some(bounds);
            }
        }
    }

    // 防抖异步落盘（单线程复用，避免拖拽/缩放窗口期间高频创建线程与写盘）
    fn schedule_debounced_save(self: &Arc<Self>) {
        self.save_generation.fetch_add(1, Ordering::SeqCst);
        if self
            .save_thread_running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }

        let manager = Arc::clone(self);
        std::thread::spawn(move || loop {
            let observed_gen = manager.save_generation.load(Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(SAVE_DEBOUNCE_MS));
            if manager.save_generation.load(Ordering::SeqCst) == observed_gen {
                manager.flush();
                manager.save_thread_running.store(false, Ordering::SeqCst);
                if manager.save_generation.load(Ordering::SeqCst) != observed_gen
                    && manager
                        .save_thread_running
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                {
                    continue;
                }
                break;
            }
        });
    }

    // 从磁盘读取上次持久化的窗口几何信息
    fn load_from_disk(&self) -> Option<WindowBounds> {
        let path = self.state_path.as_ref()?;
        let text = fs::read_to_string(path).ok()?;
        let bounds: WindowBounds = serde_json::from_str(&text).ok()?;
        if bounds.width == 0 || bounds.height == 0 || bounds.x <= -30000 || bounds.y <= -30000 {
            return None;
        }
        Some(bounds)
    }
}

// 原子写入 window-state.json（先写临时文件再替换，避免异常退出导致配置损坏）
fn write_state_atomic(path: &Path, bounds: WindowBounds) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let content = serde_json::to_string_pretty(&bounds).map_err(|e| e.to_string())?;
    let tmp_path = path.with_extension("json.tmp");

    {
        let mut file = File::create(&tmp_path).map_err(|e| e.to_string())?;
        file.write_all(content.as_bytes())
            .map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
    }

    for attempt in 0..4 {
        match fs::rename(&tmp_path, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                if attempt < 3 {
                    std::thread::sleep(Duration::from_millis(25 * (attempt + 1) as u64));
                } else {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(e.to_string());
                }
            }
        }
    }

    Ok(())
}

// 采集所有可用显示器的工作区（排除任务栏/菜单栏区域）
fn collect_monitor_rects(window: &WebviewWindow) -> Vec<MonitorRect> {
    window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let work_area = m.work_area();
            MonitorRect {
                x: work_area.position.x,
                y: work_area.position.y,
                width: work_area.size.width,
                height: work_area.size.height,
                scale_factor: m.scale_factor(),
            }
        })
        .collect()
}

// 获取当前窗口所在显示器或主显示器工作区
fn current_or_primary_monitor(window: &WebviewWindow) -> Option<MonitorRect> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let work_area = monitor.work_area();
    Some(MonitorRect {
        x: work_area.position.x,
        y: work_area.position.y,
        width: work_area.size.width,
        height: work_area.size.height,
        scale_factor: monitor.scale_factor(),
    })
}

// 计算矩形重叠面积
fn overlap_area(bounds: WindowBounds, monitor: MonitorRect) -> i64 {
    let left = (bounds.x as i64).max(monitor.x as i64);
    let top = (bounds.y as i64).max(monitor.y as i64);
    let right = (bounds.x as i64 + bounds.width as i64).min(monitor.x as i64 + monitor.width as i64);
    let bottom =
        (bounds.y as i64 + bounds.height as i64).min(monitor.y as i64 + monitor.height as i64);

    (right - left).max(0) * (bottom - top).max(0)
}

// 判断窗口标题栏拖拽区域是否足够可见，避免恢复后无法拖动窗口
fn is_titlebar_reachable(bounds: WindowBounds, monitor: MonitorRect) -> bool {
    let scale = monitor.scale_factor.max(1.0);
    let min_visible_w = (TITLEBAR_MIN_VISIBLE_WIDTH as f64 * scale).round() as i64;
    let min_visible_h = (TITLEBAR_MIN_VISIBLE_HEIGHT as f64 * scale).round() as i64;

    let mon_left = monitor.x as i64;
    let mon_top = monitor.y as i64;
    let mon_right = mon_left + monitor.width as i64;
    let mon_bottom = mon_top + monitor.height as i64;

    let win_left = bounds.x as i64;
    let win_top = bounds.y as i64;
    let win_right = win_left + bounds.width as i64;

    let visible_w = win_right.min(mon_right) - win_left.max(mon_left);
    let titlebar_top_ok = win_top >= mon_top && win_top + min_visible_h <= mon_bottom;

    titlebar_top_ok && visible_w >= min_visible_w.min(bounds.width as i64)
}

// 按目标显示器工作区与最小窗口限制钳制尺寸
fn clamp_size_to_monitor(width: u32, height: u32, monitor: MonitorRect) -> (u32, u32) {
    let scale = monitor.scale_factor.max(1.0);
    let min_w = ((MIN_LOGICAL_WIDTH * scale).round() as u32).min(monitor.width);
    let min_h = ((MIN_LOGICAL_HEIGHT * scale).round() as u32).min(monitor.height);

    (
        width.clamp(min_w, monitor.width),
        height.clamp(min_h, monitor.height),
    )
}

// 校验保存的窗口边界是否仍处于当前连接的显示器内，必要时自动钳制或居中兜底
fn resolve_bounds_for_monitors(
    saved: WindowBounds,
    monitors: &[MonitorRect],
    fallback_monitor: Option<MonitorRect>,
) -> Option<ResolvedBounds> {
    if monitors.is_empty() {
        return Some(ResolvedBounds::Exact(saved));
    }

    let best_monitor = monitors
        .iter()
        .copied()
        .max_by_key(|m| overlap_area(saved, *m))
        .filter(|m| overlap_area(saved, *m) > 0);

    if let Some(monitor) = best_monitor {
        let (width, height) = clamp_size_to_monitor(saved.width, saved.height, monitor);
        let candidate = WindowBounds {
            x: saved.x,
            y: saved.y,
            width,
            height,
        };

        if width == saved.width
            && height == saved.height
            && is_titlebar_reachable(candidate, monitor)
        {
            return Some(ResolvedBounds::Exact(candidate));
        }

        let max_x = monitor.x as i64 + monitor.width as i64 - width as i64;
        let max_y = monitor.y as i64 + monitor.height as i64 - height as i64;
        let clamped_x = (saved.x as i64).clamp(monitor.x as i64, max_x.max(monitor.x as i64)) as i32;
        let clamped_y = (saved.y as i64).clamp(monitor.y as i64, max_y.max(monitor.y as i64)) as i32;

        return Some(ResolvedBounds::Exact(WindowBounds {
            x: clamped_x,
            y: clamped_y,
            width,
            height,
        }));
    }

    // 上次所在的副屏已断开或坐标完全越界：保留钳制后的尺寸并回退到主屏居中
    let target = fallback_monitor.or_else(|| monitors.first().copied())?;
    let (width, height) = clamp_size_to_monitor(saved.width, saved.height, target);
    Some(ResolvedBounds::CenteredSize { width, height })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn primary_1080p() -> MonitorRect {
        MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
            scale_factor: 1.0,
        }
    }

    #[test]
    fn keeps_exact_bounds_when_inside_monitor() {
        let saved = WindowBounds {
            x: 200,
            y: 100,
            width: 1280,
            height: 820,
        };
        let resolved = resolve_bounds_for_monitors(saved, &[primary_1080p()], Some(primary_1080p()));
        assert_eq!(resolved, Some(ResolvedBounds::Exact(saved)));
    }

    #[test]
    fn supports_negative_secondary_monitor_coordinates() {
        let left_monitor = MonitorRect {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1040,
            scale_factor: 1.0,
        };
        let saved = WindowBounds {
            x: -1600,
            y: 80,
            width: 1200,
            height: 800,
        };
        let resolved =
            resolve_bounds_for_monitors(saved, &[primary_1080p(), left_monitor], Some(primary_1080p()));
        assert_eq!(resolved, Some(ResolvedBounds::Exact(saved)));
    }

    #[test]
    fn centers_when_previous_monitor_is_disconnected() {
        let saved = WindowBounds {
            x: 2500,
            y: 120,
            width: 1280,
            height: 820,
        };
        let resolved = resolve_bounds_for_monitors(saved, &[primary_1080p()], Some(primary_1080p()));
        assert_eq!(
            resolved,
            Some(ResolvedBounds::CenteredSize {
                width: 1280,
                height: 820
            })
        );
    }

    #[test]
    fn clamps_titlebar_when_top_is_above_work_area() {
        let saved = WindowBounds {
            x: 100,
            y: -40,
            width: 1280,
            height: 820,
        };
        let resolved = resolve_bounds_for_monitors(saved, &[primary_1080p()], Some(primary_1080p()));
        assert_eq!(
            resolved,
            Some(ResolvedBounds::Exact(WindowBounds {
                x: 100,
                y: 0,
                width: 1280,
                height: 820,
            }))
        );
    }
}
