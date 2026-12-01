use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FsChangedPayload {
    folders: Vec<String>,
    full_rescan: bool,
}

enum WatchChange {
    Folder(String),
    FullRescan,
}

pub struct WatcherState {
    watcher: Arc<Mutex<Option<RecommendedWatcher>>>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            watcher: Arc::new(Mutex::new(None)),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PreFullscreenState {
    Normal,
    #[cfg(target_os = "windows")]
    Maximized,
    AlreadyFullscreen,
}

pub struct FullscreenState {
    pre_state: Mutex<Option<PreFullscreenState>>,
}

impl Default for FullscreenState {
    fn default() -> Self {
        Self {
            pre_state: Mutex::new(None),
        }
    }
}

/// 从变动路径中提取受影响的一级子目录名称（隐藏目录返回 Ignore，根目录自身或无法匹配返回 FullRescan）
enum PathClassify {
    Folder(String),
    Ignore,
    FullRescan,
}

fn classify_event_path(root: &Path, event_path: &Path) -> PathClassify {
    let rel_first_comp: Option<String> = if let Ok(rel) = event_path.strip_prefix(root) {
        match rel.components().next() {
            Some(Component::Normal(name)) => Some(name.to_string_lossy().to_string()),
            None => return PathClassify::FullRescan,
            _ => return PathClassify::FullRescan,
        }
    } else {
        // Windows 盘符或路径大小写差异兜底匹配
        #[cfg(target_os = "windows")]
        {
            let root_comps: Vec<String> = root
                .components()
                .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
                .collect();
            let event_comps: Vec<_> = event_path.components().collect();
            if event_comps.len() >= root_comps.len()
                && root_comps
                    .iter()
                    .zip(event_comps.iter())
                    .all(|(r, e)| *r == e.as_os_str().to_string_lossy().to_lowercase())
            {
                match event_comps.get(root_comps.len()) {
                    Some(Component::Normal(name)) => Some(name.to_string_lossy().to_string()),
                    None => return PathClassify::FullRescan,
                    _ => return PathClassify::FullRescan,
                }
            } else {
                return PathClassify::FullRescan;
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            return PathClassify::FullRescan;
        }
    };

    match rel_first_comp {
        Some(name) if name.is_empty() || name.starts_with('.') => PathClassify::Ignore,
        Some(name) => PathClassify::Folder(name),
        None => PathClassify::FullRescan,
    }
}

// 启动目录文件变动监听（单线程尾防抖聚合，仅通知受影响的一级子目录）
#[tauri::command]
fn start_watching_directory(
    path: String,
    app: AppHandle,
    state: State<'_, WatcherState>,
) -> Result<(), String> {
    let watch_path = PathBuf::from(&path);
    if !watch_path.exists() {
        return Err(format!("Path does not exist: {}", path));
    }

    let mut watcher_lock = state
        .watcher
        .lock()
        .map_err(|e| format!("Lock error: {}", e))?;

    // 释放之前的监听器（同时关闭其 channel，自动回收旧防抖线程）
    *watcher_lock = None;

    let (tx, rx) = mpsc::channel::<WatchChange>();
    let app_clone = app.clone();

    // 单一后台防抖聚合线程：650ms 静默期后一次性发送汇总变动，避免双触发与频繁创建线程
    std::thread::spawn(move || {
        let debounce_window = Duration::from_millis(650);
        loop {
            let first = match rx.recv() {
                Ok(msg) => msg,
                Err(_) => break,
            };

            let mut folders = HashSet::new();
            let mut full_rescan = false;

            match first {
                WatchChange::Folder(f) => {
                    folders.insert(f);
                }
                WatchChange::FullRescan => {
                    full_rescan = true;
                }
            }

            loop {
                match rx.recv_timeout(debounce_window) {
                    Ok(WatchChange::Folder(f)) => {
                        folders.insert(f);
                    }
                    Ok(WatchChange::FullRescan) => {
                        full_rescan = true;
                    }
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }

            let payload = FsChangedPayload {
                folders: if full_rescan {
                    Vec::new()
                } else {
                    folders.into_iter().collect()
                },
                full_rescan,
            };
            let _ = app_clone.emit("app://fs-changed", payload);
        }
    });

    let root_for_cb = watch_path.clone();
    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| match res {
            Ok(event) => match event.kind {
                EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {
                    if event.paths.is_empty() {
                        let _ = tx.send(WatchChange::FullRescan);
                        return;
                    }
                    for p in &event.paths {
                        match classify_event_path(&root_for_cb, p) {
                            PathClassify::Folder(folder) => {
                                let _ = tx.send(WatchChange::Folder(folder));
                            }
                            PathClassify::FullRescan => {
                                let _ = tx.send(WatchChange::FullRescan);
                            }
                            PathClassify::Ignore => {}
                        }
                    }
                }
                _ => {}
            },
            Err(e) => {
                eprintln!("Directory watch error: {:?}", e);
            }
        },
        Config::default(),
    )
    .map_err(|e| format!("Failed to initialize watcher: {}", e))?;

    watcher
        .watch(&watch_path, RecursiveMode::Recursive)
        .map_err(|e| format!("Failed to start watch path: {}", e))?;

    *watcher_lock = Some(watcher);
    Ok(())
}

// 停止目录文件监听
#[tauri::command]
fn stop_watching_directory(state: State<'_, WatcherState>) -> Result<(), String> {
    let mut watcher_lock = state
        .watcher
        .lock()
        .map_err(|e| format!("Lock error: {}", e))?;
    *watcher_lock = None;
    Ok(())
}

mod stream;

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// 原生窗口全屏状态机控制（统一兼容 Windows 最大化任务栏防黑边与 macOS 红绿灯原生全屏）
#[tauri::command]
fn set_app_fullscreen(
    window: tauri::WebviewWindow,
    fullscreen: bool,
    state: State<'_, FullscreenState>,
) -> Result<(), String> {
    let mut pre_state = state
        .pre_state
        .lock()
        .map_err(|e| format!("Lock error: {}", e))?;

    if fullscreen {
        // 已处于应用视频全屏时保持幂等
        if pre_state.is_some() {
            return Ok(());
        }

        // 若窗口原本已处于系统原生全屏（如 macOS 点击红绿灯进入全屏），仅记录状态，不触发重复切换
        if window.is_fullscreen().unwrap_or(false) {
            *pre_state = Some(PreFullscreenState::AlreadyFullscreen);
            return Ok(());
        }

        #[cfg(target_os = "windows")]
        {
            // Windows 无边框窗口在最大化状态下直接全屏会被任务栏工作区截断，先隐藏并还原再全屏
            let is_max = window.is_maximized().unwrap_or(false);
            if is_max {
                let _ = window.hide();
                let _ = window.unmaximize();
            }
            if let Err(e) = window.set_fullscreen(true) {
                if is_max {
                    let _ = window.maximize();
                    let _ = window.show();
                }
                return Err(e.to_string());
            }
            if is_max {
                let _ = window.show();
            }
            *pre_state = Some(if is_max {
                PreFullscreenState::Maximized
            } else {
                PreFullscreenState::Normal
            });
        }
        #[cfg(not(target_os = "windows"))]
        {
            window.set_fullscreen(true).map_err(|e| e.to_string())?;
            *pre_state = Some(PreFullscreenState::Normal);
        }
    } else {
        let Some(prev) = pre_state.take() else {
            return Ok(());
        };

        match prev {
            // 进入前已是系统原生全屏（如 macOS 红绿灯全屏），退出视频全屏时不退出窗口全屏
            PreFullscreenState::AlreadyFullscreen => {}
            #[cfg(target_os = "windows")]
            PreFullscreenState::Maximized => {
                if window.is_fullscreen().unwrap_or(false) {
                    let _ = window.hide();
                    window.set_fullscreen(false).map_err(|e| e.to_string())?;
                    let _ = window.maximize();
                    let _ = window.show();
                } else {
                    let _ = window.maximize();
                }
            }
            PreFullscreenState::Normal => {
                if window.is_fullscreen().unwrap_or(false) {
                    window.set_fullscreen(false).map_err(|e| e.to_string())?;
                }
            }
        }
    }

    Ok(())
}

pub fn run() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "windows")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_decorations(false);
                }
            }
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("stream", |_ctx, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                let response = match stream::handle_stream_request(request) {
                    Ok(resp) => resp,
                    Err(err) => {
                        eprintln!("Stream protocol error: {:?}", err);
                        tauri::http::Response::builder()
                            .status(tauri::http::StatusCode::INTERNAL_SERVER_ERROR)
                            .header(tauri::http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                            .header(tauri::http::header::CONTENT_TYPE, "text/plain")
                            .body(err.to_string().into_bytes())
                            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
                    }
                };
                responder.respond(response);
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    // macOS 解锁 WKWebView 默认 60Hz 帧率限制，支持 ProMotion 120Hz 等高刷屏
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_plugin_macos_fps::init());

    builder
        .manage(WatcherState::default())
        .manage(FullscreenState::default())
        .invoke_handler(tauri::generate_handler![
            start_watching_directory,
            stop_watching_directory,
            open_folder,
            set_app_fullscreen
        ])
        .run(tauri::generate_context!())
        .expect("error while running tik-clip application");
}