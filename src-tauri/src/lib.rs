use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

const LIBRARY_DIR_NAME: &str = ".tikclip";
const LIBRARY_FILE_NAME: &str = "library.json";
const LIBRARY_BACKUP_FILE_NAME: &str = "library.backup.json";
const FINGERPRINT_CHUNK_SIZE: usize = 65536;

const MEDIA_EXTENSIONS: &[&str] = &[
    ".mp4", ".webm", ".mov", ".m4v", ".mkv", ".jpg", ".jpeg", ".png", ".webp", ".avif",
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FsChangedPayload {
    dirs: Vec<String>,
    full_rescan: bool,
    library_changed: bool,
}

enum WatchChange {
    Dir(String),
    FullRescan,
    LibraryChanged,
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

/// 跨端一致的轻量文件指纹算法（与前端 TypeScript 实现比特级一致）
/// 仅采样文件大小 + 头部 64KB + 尾部 64KB，毫秒级完成大视频指纹计算
fn hash_fingerprint(file_size: u64, head: &[u8], tail: &[u8]) -> String {
    let mut h1: u32 = 0x811c9dc5;
    let mut h2: u32 = 0x811c9dc5 ^ 0x9e3779b9;

    for b in file_size.to_le_bytes() {
        h1 = (h1 ^ b as u32).wrapping_mul(16777619);
        h2 = (h2 ^ (b as u32 ^ 0x5a)).wrapping_mul(2246822519);
    }
    for &b in head {
        h1 = (h1 ^ b as u32).wrapping_mul(16777619);
        h2 = (h2 ^ (b as u32 ^ 0x5a)).wrapping_mul(2246822519);
    }
    for &b in tail {
        h1 = (h1 ^ b as u32).wrapping_mul(16777619);
        h2 = (h2 ^ (b as u32 ^ 0x5a)).wrapping_mul(2246822519);
    }

    h1 ^= h1 >> 16;
    h1 = h1.wrapping_mul(0x85ebca6b);
    h1 ^= h1 >> 13;
    h1 = h1.wrapping_mul(0xc2b2ae35);
    h1 ^= h1 >> 16;

    h2 ^= h2 >> 16;
    h2 = h2.wrapping_mul(0x85ebca6b);
    h2 ^= h2 >> 13;
    h2 = h2.wrapping_mul(0xc2b2ae35);
    h2 ^= h2 >> 16;

    format!("{:08x}{:08x}", h1, h2)
}

// 计算指定视频文件的轻量内容指纹（头 64KB + 尾 64KB + 文件大小）
#[tauri::command]
async fn compute_file_fingerprint(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = File::open(&path).map_err(|e| format!("Failed to open file: {}", e))?;
        let file_size = file
            .metadata()
            .map_err(|e| format!("Failed to stat file: {}", e))?
            .len();

        if file_size <= (FINGERPRINT_CHUNK_SIZE * 2) as u64 {
            let mut buf = Vec::with_capacity(file_size as usize);
            file.read_to_end(&mut buf)
                .map_err(|e| format!("Failed to read file: {}", e))?;
            return Ok(hash_fingerprint(file_size, &buf, &[]));
        }

        let mut head = vec![0u8; FINGERPRINT_CHUNK_SIZE];
        file.read_exact(&mut head)
            .map_err(|e| format!("Failed to read file head: {}", e))?;

        file.seek(SeekFrom::Start(file_size - FINGERPRINT_CHUNK_SIZE as u64))
            .map_err(|e| format!("Failed to seek file tail: {}", e))?;

        let mut tail = vec![0u8; FINGERPRINT_CHUNK_SIZE];
        file.read_exact(&mut tail)
            .map_err(|e| format!("Failed to read file tail: {}", e))?;

        Ok(hash_fingerprint(file_size, &head, &tail))
    })
    .await
    .map_err(|e| format!("Fingerprint task join error: {}", e))?
}

// 原子重命名辅助（兼容 Windows 杀软短时文件占用重试）
fn rename_with_retry(from: &Path, to: &Path) -> Result<(), String> {
    let mut last_err = None;
    for attempt in 0..4 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < 3 {
                    std::thread::sleep(Duration::from_millis(25 * (attempt + 1) as u64));
                }
            }
        }
    }
    Err(format!(
        "Failed to replace {}: {}",
        to.display(),
        last_err.map(|e| e.to_string()).unwrap_or_default()
    ))
}

// 读取 .tikclip/library.json（主文件缺失或损坏时自动回退至 library.backup.json）
#[tauri::command]
async fn read_library_file(root_path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let lib_dir = PathBuf::from(&root_path).join(LIBRARY_DIR_NAME);
        let main_path = lib_dir.join(LIBRARY_FILE_NAME);
        let backup_path = lib_dir.join(LIBRARY_BACKUP_FILE_NAME);

        if let Ok(text) = fs::read_to_string(&main_path) {
            if !text.trim().is_empty() && serde_json::from_str::<serde_json::Value>(&text).is_ok() {
                return Ok(Some(text));
            }
        }

        if let Ok(backup_text) = fs::read_to_string(&backup_path) {
            if !backup_text.trim().is_empty()
                && serde_json::from_str::<serde_json::Value>(&backup_text).is_ok()
            {
                return Ok(Some(backup_text));
            }
        }

        Ok(None)
    })
    .await
    .map_err(|e| format!("Read library task join error: {}", e))?
}

// 原子写入 .tikclip/library.json 并自动轮转保留上一份 library.backup.json
#[tauri::command]
async fn write_library_file(root_path: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let lib_dir = PathBuf::from(&root_path).join(LIBRARY_DIR_NAME);
        fs::create_dir_all(&lib_dir)
            .map_err(|e| format!("Failed to create .tikclip dir: {}", e))?;

        let main_path = lib_dir.join(LIBRARY_FILE_NAME);
        let tmp_path = lib_dir.join(format!("{}.tmp", LIBRARY_FILE_NAME));
        let backup_path = lib_dir.join(LIBRARY_BACKUP_FILE_NAME);
        let backup_tmp_path = lib_dir.join(format!("{}.tmp", LIBRARY_BACKUP_FILE_NAME));

        // 1. 先将新内容落盘到临时文件并强制刷盘
        {
            let mut file = File::create(&tmp_path)
                .map_err(|e| format!("Failed to create temp library file: {}", e))?;
            file.write_all(content.as_bytes())
                .map_err(|e| format!("Failed to write temp library file: {}", e))?;
            file.sync_all()
                .map_err(|e| format!("Failed to sync temp library file: {}", e))?;
        }

        // 2. 若旧主文件有效，则先轮转保存为备份文件
        if let Ok(prev_bytes) = fs::read(&main_path) {
            if !prev_bytes.is_empty() {
                if let Ok(mut bk_file) = File::create(&backup_tmp_path) {
                    if bk_file.write_all(&prev_bytes).is_ok() && bk_file.sync_all().is_ok() {
                        let _ = rename_with_retry(&backup_tmp_path, &backup_path);
                    }
                }
            }
        }

        // 3. 原子替换主文件
        rename_with_retry(&tmp_path, &main_path)?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Write library task join error: {}", e))?
}

/// 从变动路径中提取受影响的相对目录（支持根目录 ""、多级子目录及 .tikclip/library.json）
enum PathClassify {
    Dir(String),
    LibraryChanged,
    Ignore,
    FullRescan,
}

fn extract_relative_components(root: &Path, event_path: &Path) -> Option<Vec<String>> {
    if let Ok(rel) = event_path.strip_prefix(root) {
        let mut comps = Vec::new();
        for c in rel.components() {
            match c {
                Component::Normal(name) => comps.push(name.to_string_lossy().to_string()),
                _ => return None,
            }
        }
        return Some(comps);
    }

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
            let mut comps = Vec::new();
            for c in &event_comps[root_comps.len()..] {
                match c {
                    Component::Normal(name) => comps.push(name.to_string_lossy().to_string()),
                    _ => return None,
                }
            }
            return Some(comps);
        }
    }

    None
}

fn is_media_file_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    MEDIA_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
}

fn classify_event_path(root: &Path, event_path: &Path, is_remove: bool) -> PathClassify {
    let Some(comps) = extract_relative_components(root, event_path) else {
        return PathClassify::FullRescan;
    };

    if comps.is_empty() {
        return PathClassify::FullRescan;
    }

    // 单独识别 .tikclip/library.json 变动，忽略 .tikclip 下其他临时/备份文件
    if comps[0].eq_ignore_ascii_case(LIBRARY_DIR_NAME) {
        if comps.len() == 2 && comps[1].eq_ignore_ascii_case(LIBRARY_FILE_NAME) {
            return PathClassify::LibraryChanged;
        }
        return PathClassify::Ignore;
    }

    // 忽略任意隐藏文件或隐藏目录
    if comps.iter().any(|c| c.is_empty() || c.starts_with('.')) {
        return PathClassify::Ignore;
    }

    let parent_rel = if comps.len() > 1 {
        comps[..comps.len() - 1].join("/")
    } else {
        String::new()
    };

    if !is_remove {
        if event_path.is_dir() {
            // 新建或移入的文件夹可能包含嵌套子目录与视频，触发快速全量增量扫描
            return PathClassify::FullRescan;
        }
        if event_path.is_file() {
            return PathClassify::Dir(parent_rel);
        }
    }

    // 路径已不存在（删除或重命名源路径）：媒体文件精确局部刷新，否则视为目录级变动走全量增量扫描
    if let Some(last) = comps.last() {
        if is_media_file_name(last) {
            return PathClassify::Dir(parent_rel);
        }
    }

    PathClassify::FullRescan
}

// 启动目录文件变动监听（单线程尾防抖聚合，支持根目录平铺、多级子目录与 library.json 外部变更）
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

            let mut dirs = HashSet::new();
            let mut full_rescan = false;
            let mut library_changed = false;

            match first {
                WatchChange::Dir(d) => {
                    dirs.insert(d);
                }
                WatchChange::FullRescan => {
                    full_rescan = true;
                }
                WatchChange::LibraryChanged => {
                    library_changed = true;
                }
            }

            loop {
                match rx.recv_timeout(debounce_window) {
                    Ok(WatchChange::Dir(d)) => {
                        dirs.insert(d);
                    }
                    Ok(WatchChange::FullRescan) => {
                        full_rescan = true;
                    }
                    Ok(WatchChange::LibraryChanged) => {
                        library_changed = true;
                    }
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }

            let payload = FsChangedPayload {
                dirs: if full_rescan {
                    Vec::new()
                } else {
                    dirs.into_iter().collect()
                },
                full_rescan,
                library_changed,
            };
            let _ = app_clone.emit("app://fs-changed", payload);
        }
    });

    let root_for_cb = watch_path.clone();
    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| match res {
            Ok(event) => match event.kind {
                EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {
                    let is_remove = matches!(event.kind, EventKind::Remove(_));
                    if event.paths.is_empty() {
                        let _ = tx.send(WatchChange::FullRescan);
                        return;
                    }
                    for p in &event.paths {
                        match classify_event_path(&root_for_cb, p, is_remove) {
                            PathClassify::Dir(dir) => {
                                let _ = tx.send(WatchChange::Dir(dir));
                            }
                            PathClassify::LibraryChanged => {
                                let _ = tx.send(WatchChange::LibraryChanged);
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

mod browser;
mod stream;
mod window_state;

// 在系统文件管理器中定位并高亮指定文件或目录
#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        if target.is_file() {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", path))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("explorer")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if target.is_file() {
            std::process::Command::new("open")
                .arg("-R")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("open")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "linux")]
    {
        let open_target = if target.is_file() {
            target.parent().unwrap_or(&target).to_path_buf()
        } else {
            target
        };
        std::process::Command::new("xdg-open")
            .arg(&open_target)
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
            let window_state = Arc::new(window_state::WindowStateManager::new(app.handle()));
            app.manage(Arc::clone(&window_state));

            let browser_state = Arc::new(browser::BrowserState::new(app.handle()));
            app.manage(browser_state);

            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = window.set_decorations(false);
                }
                window_state.restore_and_show(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let Some(state) = window.try_state::<Arc<window_state::WindowStateManager>>() else {
                return;
            };

            match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                    state.inner().record_window_bounds(window);
                }
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed => {
                    state.inner().flush();
                }
                _ => {}
            }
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

    // macOS 解锁 WKWebView 默认 60Hz 帧率限制，并注册 WebContent 进程崩溃自动恢复
    #[cfg(target_os = "macos")]
    let builder = builder
        .plugin(tauri_plugin_macos_fps::init())
        .on_web_content_process_terminate(|webview| {
            browser::handle_web_content_process_terminate(&webview);
        });

    let app = builder
        .manage(WatcherState::default())
        .manage(FullscreenState::default())
        .invoke_handler(tauri::generate_handler![
            start_watching_directory,
            stop_watching_directory,
            compute_file_fingerprint,
            read_library_file,
            write_library_file,
            reveal_in_explorer,
            set_app_fullscreen,
            browser::browser_create_tab,
            browser::browser_navigate,
            browser::browser_set_bounds,
            browser::browser_set_visible,
            browser::browser_sync_visibility,
            browser::browser_close_tab,
            browser::browser_go_back,
            browser::browser_go_forward,
            browser::browser_reload,
            browser::browser_stop,
            browser::browser_clear_browsing_data,
            browser::browser_start_element_picker,
            browser::browser_stop_element_picker,
            browser::browser_sync_hide_rules,
            browser::browser_sync_adblock_config,
            browser::browser_update_filter_lists,
            browser::browser_get_adblock_stats,
            browser::browser_sync_userscripts,
            browser::browser_fetch_userscript_url,
            browser::browser_fetch_favicon_data,
            browser::browser_trigger_userscript_menu,
            browser::browser_set_color_scheme,
            browser::browser_open_external_protocol
        ])
        .build(tauri::generate_context!())
        .expect("error while building tik-clip application");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<Arc<window_state::WindowStateManager>>() {
                state.inner().flush();
            }
        }
    });
}