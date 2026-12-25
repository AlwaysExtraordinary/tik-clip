pub mod adblock_engine;
pub mod injected_scripts;
pub mod userscript_engine;

#[cfg(target_os = "windows")]
mod platform_windows;
#[cfg(target_os = "macos")]
mod platform_macos;

use adblock_engine::{
    AdblockManager, AdblockStats, AdblockSyncConfig, ElementHideRule, FilterListConfig,
    FilterListUpdateResult,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
#[cfg(not(target_os = "macos"))]
use tauri::webview::Color;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, WebviewUrl};
use tauri_plugin_opener::OpenerExt;
use userscript_engine::{UserscriptItem, UserscriptManager};

const TAB_LABEL_PREFIX: &str = "browser-tab-";

static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBoundsInput {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TabUpdatedPayload {
    tab_id: String,
    url: Option<String>,
    title: Option<String>,
    favicon: Option<String>,
    is_loading: Option<bool>,
    can_go_back: Option<bool>,
    can_go_forward: Option<bool>,
    blocked_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NewTabRequestedPayload {
    url: String,
    source_tab_id: String,
    active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ElementPickedPayload {
    tab_id: String,
    host: String,
    selector: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PickerClosedPayload {
    tab_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserscriptMenuItem {
    id: String,
    script_id: String,
    script_name: String,
    caption: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UserscriptMenusPayload {
    tab_id: String,
    menus: Vec<UserscriptMenuItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExternalProtocolPayload {
    tab_id: String,
    url: String,
    scheme: String,
}

#[derive(Debug, Clone)]
struct TabRuntime {
    label: String,
    bridge_token: String,
    current_url: String,
    blocked_count: u64,
    nav_seq: u64,
    injected_end_seq: u64,
}

pub struct BrowserState {
    pub adblock: AdblockManager,
    pub userscripts: UserscriptManager,
    http_client: reqwest::Client,
    data_dir: PathBuf,
    color_scheme: RwLock<String>,
    bg_color: RwLock<(u8, u8, u8)>,
    tabs: Mutex<HashMap<String, TabRuntime>>,
    /** 已请求关闭的标签 ID 集合，用于拦截异步创建中的子 Webview 变成孤儿视图 */
    closed_tabs: Mutex<HashSet<String>>,
}

// 解析 #RRGGBB 或 #RGB 十六进制颜色为 RGB 三元组
fn parse_hex_rgb(hex: &str) -> Option<(u8, u8, u8)> {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        let r = u8::from_str_radix(&clean[0..2], 16).ok()?;
        let g = u8::from_str_radix(&clean[2..4], 16).ok()?;
        let b = u8::from_str_radix(&clean[4..6], 16).ok()?;
        return Some((r, g, b));
    }
    if clean.len() == 3 {
        let r = u8::from_str_radix(&clean[0..1], 16).ok()? * 17;
        let g = u8::from_str_radix(&clean[1..2], 16).ok()? * 17;
        let b = u8::from_str_radix(&clean[2..3], 16).ok()? * 17;
        return Some((r, g, b));
    }
    None
}

impl BrowserState {
    // 初始化内置浏览器全局后端状态（独立于视频库，存放在应用配置目录）
    pub fn new(app: &AppHandle) -> Self {
        let config_dir = app
            .path()
            .app_config_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let data_dir = config_dir.join("browser-profile");
        let _ = std::fs::create_dir_all(&data_dir);

        // 在构造 reqwest 客户端前安装 rustls ring 加密提供者（与 tauri-plugin-updater 共用 ring，避免 rustls-no-provider 触发 panic）
        let _ = rustls::crypto::ring::default_provider().install_default();

        let http_client = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            adblock: AdblockManager::new(config_dir.clone()),
            userscripts: UserscriptManager::new(config_dir),
            http_client,
            data_dir,
            color_scheme: RwLock::new("auto".to_string()),
            bg_color: RwLock::new((18, 18, 20)),
            tabs: Mutex::new(HashMap::new()),
            closed_tabs: Mutex::new(HashSet::new()),
        }
    }

    // 判定标签是否已在创建过程中被用户关闭
    fn is_tab_closed(&self, tab_id: &str) -> bool {
        self.closed_tabs
            .lock()
            .ok()
            .map(|set| set.contains(tab_id))
            .unwrap_or(false)
    }

    // 标记标签已关闭（超过上限时清理历史集合避免内存增长）
    fn mark_tab_closed(&self, tab_id: &str) {
        if let Ok(mut set) = self.closed_tabs.lock() {
            if set.len() > 256 {
                set.clear();
            }
            set.insert(tab_id.to_string());
        }
    }

    // 获取当前生效的浏览器深浅色模式（"dark" | "light" | "auto"）
    pub fn get_color_scheme(&self) -> String {
        self.color_scheme
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "auto".to_string())
    }

    // 获取当前原生子 Webview 填充底色 RGB（用于避免侧边栏收起或缩放时露出默认白边）
    pub fn get_bg_color(&self) -> (u8, u8, u8) {
        self.bg_color
            .read()
            .map(|g| *g)
            .unwrap_or((18, 18, 20))
    }

    // 更新浏览器深浅色模式与底色并同步所有已打开的子 Webview
    pub fn set_color_scheme(
        &self,
        app: &AppHandle,
        scheme: String,
        background_color: Option<String>,
    ) {
        let normalized = match scheme.as_str() {
            "dark" => "dark".to_string(),
            "light" => "light".to_string(),
            _ => "auto".to_string(),
        };
        if let Ok(mut guard) = self.color_scheme.write() {
            *guard = normalized.clone();
        }
        let resolved_rgb = background_color
            .as_deref()
            .and_then(parse_hex_rgb)
            .unwrap_or_else(|| match normalized.as_str() {
                "light" => (243, 244, 246),
                _ => (18, 18, 20),
            });
        if let Ok(mut guard) = self.bg_color.write() {
            *guard = resolved_rgb;
        }
        let (r, g, b) = resolved_rgb;

        let snapshot: Vec<TabRuntime> = self
            .tabs
            .lock()
            .ok()
            .map(|m| m.values().cloned().collect())
            .unwrap_or_default();

        for tab in snapshot {
            if let Some(wv) = app.get_webview(&tab.label) {
                #[cfg(not(target_os = "macos"))]
                let _ = wv.set_background_color(Some(Color(r, g, b, 255)));
                #[cfg(target_os = "windows")]
                {
                    platform_windows::set_preferred_color_scheme(&wv, &normalized);
                    platform_windows::set_background_color(&wv, r, g, b);
                }
                #[cfg(target_os = "macos")]
                {
                    platform_macos::set_preferred_color_scheme(&wv, &normalized);
                    platform_macos::set_under_page_background_color(&wv, r, g, b);
                }
                let js =
                    injected_scripts::build_set_color_scheme_script(&tab.bridge_token, &normalized);
                let _ = wv.eval(&js);
            }
        }
    }

    // 累加指定标签页与全局的广告拦截计数，并通知主界面更新角标
    pub fn increment_tab_blocked(&self, app: &AppHandle, tab_id: &str) {
        self.adblock.record_blocked();
        let next_count = if let Ok(mut tabs) = self.tabs.lock() {
            if let Some(tab) = tabs.get_mut(tab_id) {
                tab.blocked_count += 1;
                Some(tab.blocked_count)
            } else {
                None
            }
        } else {
            None
        };

        if let Some(count) = next_count {
            emit_tab_updated(
                app,
                TabUpdatedPayload {
                    tab_id: tab_id.to_string(),
                    url: None,
                    title: None,
                    favicon: None,
                    is_loading: None,
                    can_go_back: None,
                    can_go_forward: None,
                    blocked_count: Some(count),
                },
            );
        }
    }

    // 同步标签页的历史前进 / 后退可用状态
    pub fn update_tab_history(
        &self,
        app: &AppHandle,
        tab_id: &str,
        can_go_back: bool,
        can_go_forward: bool,
        current_url: Option<String>,
    ) {
        let filtered_url = current_url.filter(|u| !u.is_empty() && u != "about:blank");
        if let Some(ref url) = filtered_url {
            if let Ok(mut tabs) = self.tabs.lock() {
                if let Some(tab) = tabs.get_mut(tab_id) {
                    tab.current_url = url.clone();
                }
            }
        }
        emit_tab_updated(
            app,
            TabUpdatedPayload {
                tab_id: tab_id.to_string(),
                url: filtered_url,
                title: None,
                favicon: None,
                is_loading: None,
                can_go_back: Some(can_go_back),
                can_go_forward: Some(can_go_forward),
                blocked_count: None,
            },
        );
    }

    // 读取标签运行时快照（label, token, url）
    fn get_tab_runtime(&self, tab_id: &str) -> Option<TabRuntime> {
        self.tabs.lock().ok()?.get(tab_id).cloned()
    }

    // 向所有已打开标签页重新应用隐藏样式表（在新增/删除/切换隐藏规则或广告拦截开关时实时生效）
    fn refresh_cosmetic_css_all_tabs(&self, app: &AppHandle) {
        let snapshot: Vec<TabRuntime> = self
            .tabs
            .lock()
            .ok()
            .map(|m| m.values().cloned().collect())
            .unwrap_or_default();

        for tab in snapshot {
            if tab.current_url.is_empty() || tab.current_url == "about:blank" {
                continue;
            }
            if let Some(wv) = app.get_webview(&tab.label) {
                let css = self.adblock.build_cosmetic_css_for_url(&tab.current_url);
                let js = injected_scripts::build_apply_cosmetic_css_script(&tab.bridge_token, &css);
                let _ = wv.eval(&js);
            }
        }
    }

    // 针对指定标签页与 URL 异步注入隐藏样式与对应阶段的油猴脚本
    // 必须脱离 WebView 原生回调所在的主线程执行 eval，避免阻塞事件循环造成死锁
    fn inject_for_phase_async(
        self: &Arc<Self>,
        app: &AppHandle,
        tab_id: &str,
        page_url: &str,
        phase: &'static str,
    ) {
        let state = Arc::clone(self);
        let app = app.clone();
        let tab_id = tab_id.to_string();
        let page_url = page_url.to_string();

        // document-end 阶段在同一次导航内（domReady / PageLoadEvent::Finished）仅注入一次油猴脚本，避免重复执行
        let should_run_scripts = if phase == "document-end" {
            if let Ok(mut tabs) = self.tabs.lock() {
                if let Some(tab) = tabs.get_mut(&tab_id) {
                    if tab.injected_end_seq == tab.nav_seq && tab.nav_seq > 0 {
                        false
                    } else {
                        tab.injected_end_seq = tab.nav_seq;
                        true
                    }
                } else {
                    false
                }
            } else {
                true
            }
        } else {
            true
        };

        tauri::async_runtime::spawn(async move {
            let Some(tab) = state.get_tab_runtime(&tab_id) else {
                return;
            };
            let Some(wv) = app.get_webview(&tab.label) else {
                return;
            };

            let css = state.adblock.build_cosmetic_css_for_url(&page_url);
            let css_js =
                injected_scripts::build_apply_cosmetic_css_script(&tab.bridge_token, &css);
            let _ = wv.eval(&css_js);

            if !should_run_scripts {
                return;
            }
            let scripts = state.userscripts.matched_scripts_for_url(&page_url, phase);
            for script in scripts {
                let wrapped = state
                    .userscripts
                    .build_wrapped_script(&script, &tab.bridge_token);
                let _ = wv.eval(&wrapped);
            }
        });
    }
}

// 生成高熵随机桥接令牌（用于隔离外部网页对原生通道的访问）
fn generate_bridge_token() -> String {
    let seq = TOKEN_SEQ.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    let mut h1 = now ^ (pid << 48) ^ ((seq as u128) << 80) ^ 0x9e3779b97f4a7c15_u128;
    h1 = h1.wrapping_mul(0xbf58476d1ce4e5b9_u128);
    let h2 = (h1 >> 64) ^ (now.wrapping_mul(0x94d049bb133111eb_u128));
    format!("{:016x}{:016x}", h1 as u64, h2 as u64)
}

fn tab_label(tab_id: &str) -> String {
    let safe: String = tab_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    format!("{}{}", TAB_LABEL_PREFIX, safe)
}

fn emit_tab_updated(app: &AppHandle, payload: TabUpdatedPayload) {
    let _ = app.emit_to("main", "browser://tab-updated", payload);
}

// 处理来自子 Webview 原生通道（WebMessageReceived / WKScriptMessageHandler）的桥接消息
pub fn handle_bridge_message(
    app: &AppHandle,
    state: &Arc<BrowserState>,
    tab_id: &str,
    expected_token: &str,
    raw: &str,
) {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return;
    };
    if !val
        .get("__tikclipBridge")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return;
    }
    let Some(token) = val.get("token").and_then(|v| v.as_str()) else {
        return;
    };
    if token != expected_token {
        return;
    }
    let Some(msg_type) = val.get("type").and_then(|v| v.as_str()) else {
        return;
    };

    match msg_type {
        "pageMeta" => {
            let url = val
                .get("url")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let title = val
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let favicon = val
                .get("favicon")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(ref u) = url {
                if let Ok(mut tabs) = state.tabs.lock() {
                    if let Some(t) = tabs.get_mut(tab_id) {
                        t.current_url = u.clone();
                    }
                }
            }
            emit_tab_updated(
                app,
                TabUpdatedPayload {
                    tab_id: tab_id.to_string(),
                    url,
                    title,
                    favicon,
                    is_loading: None,
                    can_go_back: None,
                    can_go_forward: None,
                    blocked_count: None,
                },
            );
        }
        "domReady" => {
            if let Some(url) = val.get("url").and_then(|v| v.as_str()) {
                state.inject_for_phase_async(app, tab_id, url, "document-end");
            }
        }
        "pageReady" => {
            emit_tab_updated(
                app,
                TabUpdatedPayload {
                    tab_id: tab_id.to_string(),
                    url: None,
                    title: None,
                    favicon: None,
                    is_loading: Some(false),
                    can_go_back: None,
                    can_go_forward: None,
                    blocked_count: None,
                },
            );
        }
        "windowLoad" => {
            emit_tab_updated(
                app,
                TabUpdatedPayload {
                    tab_id: tab_id.to_string(),
                    url: None,
                    title: None,
                    favicon: None,
                    is_loading: Some(false),
                    can_go_back: None,
                    can_go_forward: None,
                    blocked_count: None,
                },
            );
            if let Some(url) = val.get("url").and_then(|v| v.as_str()) {
                state.inject_for_phase_async(app, tab_id, url, "document-idle");
            }
        }
        "elementPicked" => {
            let host = val
                .get("host")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let selector = val
                .get("selector")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            if !selector.is_empty() {
                let _ = app.emit_to(
                    "main",
                    "browser://element-picked",
                    ElementPickedPayload {
                        tab_id: tab_id.to_string(),
                        host,
                        selector,
                    },
                );
            }
        }
        "pickerClosed" => {
            let _ = app.emit_to(
                "main",
                "browser://picker-closed",
                PickerClosedPayload {
                    tab_id: tab_id.to_string(),
                },
            );
        }
        "userscriptMenus" => {
            if let Some(menus_val) = val.get("menus") {
                if let Ok(menus) = serde_json::from_value::<Vec<UserscriptMenuItem>>(menus_val.clone())
                {
                    let _ = app.emit_to(
                        "main",
                        "browser://userscript-menus",
                        UserscriptMenusPayload {
                            tab_id: tab_id.to_string(),
                            menus,
                        },
                    );
                }
            }
        }
        "gmSetValue" => {
            if let (Some(script_id), Some(key)) = (
                val.get("scriptId").and_then(|v| v.as_str()),
                val.get("key").and_then(|v| v.as_str()),
            ) {
                let value = val
                    .get("value")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                state
                    .userscripts
                    .gm_set_value(script_id, key.to_string(), value);
            }
        }
        "gmDeleteValue" => {
            if let (Some(script_id), Some(key)) = (
                val.get("scriptId").and_then(|v| v.as_str()),
                val.get("key").and_then(|v| v.as_str()),
            ) {
                state.userscripts.gm_delete_value(script_id, key);
            }
        }
        "openNewTab" => {
            if let Some(url) = val.get("url").and_then(|v| v.as_str()) {
                let active = val
                    .get("active")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                if url.starts_with("http://") || url.starts_with("https://") {
                    let source_url = state
                        .get_tab_runtime(tab_id)
                        .map(|t| t.current_url)
                        .unwrap_or_default();
                    // 无论是否由页面透明浮层 <a> 伪装成用户点击，均统一走弹窗广告规则校验（如 tsyndicate / popads 等）
                    if state.adblock.should_block_popup(url, &source_url) {
                        state.increment_tab_blocked(app, tab_id);
                        return;
                    }
                    let _ = app.emit_to(
                        "main",
                        "browser://new-tab-requested",
                        NewTabRequestedPayload {
                            url: url.to_string(),
                            source_tab_id: tab_id.to_string(),
                            active,
                        },
                    );
                }
            }
        }
        "externalProtocol" => {
            if let Some(raw_url) = val.get("url").and_then(|v| v.as_str()) {
                if let Ok(parsed) = url::Url::parse(raw_url) {
                    let scheme = parsed.scheme().to_lowercase();
                    if is_safe_external_protocol(&scheme) {
                        let _ = app.emit_to(
                            "main",
                            "browser://external-protocol",
                            ExternalProtocolPayload {
                                tab_id: tab_id.to_string(),
                                url: raw_url.to_string(),
                                scheme,
                            },
                        );
                    }
                }
            }
        }
        "gmOpenInTab" => {
            if let Some(url) = val.get("url").and_then(|v| v.as_str()) {
                let active = val
                    .get("active")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                if url.starts_with("http://") || url.starts_with("https://") {
                    let _ = app.emit_to(
                        "main",
                        "browser://new-tab-requested",
                        NewTabRequestedPayload {
                            url: url.to_string(),
                            source_tab_id: tab_id.to_string(),
                            active,
                        },
                    );
                }
            }
        }
        "gmXhr" => {
            let Some(req_id) = val.get("reqId").and_then(|v| v.as_str()).map(String::from) else {
                return;
            };
            let Some(data) = val.get("data").cloned() else {
                return;
            };
            let app_clone = app.clone();
            let state_clone = Arc::clone(state);
            let tab_id_owned = tab_id.to_string();
            let token_owned = expected_token.to_string();

            tauri::async_runtime::spawn(async move {
                let result = execute_gm_xhr(&state_clone.http_client, data).await;
                let Some(tab) = state_clone.get_tab_runtime(&tab_id_owned) else {
                    return;
                };
                let Some(wv) = app_clone.get_webview(&tab.label) else {
                    return;
                };
                let js = match result {
                    Ok(payload) => {
                        let json =
                            serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                        injected_scripts::build_gm_response_script(&token_owned, &req_id, true, &json)
                    }
                    Err(err_msg) => {
                        let json =
                            serde_json::to_string(&err_msg).unwrap_or_else(|_| "\"Error\"".into());
                        injected_scripts::build_gm_response_script(
                            &token_owned,
                            &req_id,
                            false,
                            &json,
                        )
                    }
                };
                let _ = wv.eval(&js);
            });
        }
        _ => {}
    }
}

// 通过 Rust reqwest 执行油猴 GM_xmlhttpRequest（支持无视页面 CORS 跨域请求）
async fn execute_gm_xhr(
    client: &reqwest::Client,
    data: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let url = data
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing url".to_string())?;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Only http/https URLs are allowed".to_string());
    }

    let method_str = data
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or("GET");
    let method = reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);
    let timeout_ms = data
        .get("timeout")
        .and_then(|v| v.as_u64())
        .unwrap_or(20_000)
        .clamp(1_000, 60_000);

    let mut req_builder = client
        .request(method, url)
        .timeout(std::time::Duration::from_millis(timeout_ms));

    if let Some(headers_obj) = data.get("headers").and_then(|v| v.as_object()) {
        for (k, v) in headers_obj {
            if let Some(val_str) = v.as_str() {
                req_builder = req_builder.header(k.as_str(), val_str);
            }
        }
    }
    if let Some(body) = data.get("data").and_then(|v| v.as_str()) {
        req_builder = req_builder.body(body.to_string());
    }

    let resp = req_builder.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let status_text = resp
        .status()
        .canonical_reason()
        .unwrap_or("")
        .to_string();
    let final_url = resp.url().to_string();

    let mut headers_text = String::new();
    for (k, v) in resp.headers() {
        if let Ok(vs) = v.to_str() {
            headers_text.push_str(k.as_str());
            headers_text.push_str(": ");
            headers_text.push_str(vs);
            headers_text.push_str("\r\n");
        }
    }

    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "status": status,
        "statusText": status_text,
        "finalUrl": final_url,
        "headers": headers_text,
        "body": body,
    }))
}

/// 在主窗口内创建并挂载一个新的浏览器标签子 Webview（必须为 async 避免阻塞主 UI 线程导致 Windows WebView2 创建死锁）
#[tauri::command]
pub async fn browser_create_tab(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    tab_id: String,
    url: String,
    bounds: BrowserBoundsInput,
    visible: bool,
) -> Result<(), String> {
    let state_arc = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        create_tab_blocking(app, state_arc, tab_id, url, bounds, visible)
    })
    .await
    .map_err(|e| format!("Create tab join error: {}", e))?
}

fn create_tab_blocking(
    app: AppHandle,
    state_arc: Arc<BrowserState>,
    tab_id: String,
    url: String,
    bounds: BrowserBoundsInput,
    visible: bool,
) -> Result<(), String> {
    // 若在进入阻塞创建前该标签已被关闭，直接中止，防止生成孤儿子 Webview
    if state_arc.is_tab_closed(&tab_id) {
        return Ok(());
    }

    let label = tab_label(&tab_id);
    if let Some(existing) = app.get_webview(&label) {
        let parsed = url::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;
        existing.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = existing.set_bounds(Rect {
            position: LogicalPosition::new(bounds.x, bounds.y).into(),
            size: LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)).into(),
        });
        if visible {
            let _ = existing.show();
        } else {
            let _ = existing.hide();
        }
        return Ok(());
    }

    let parsed_url = url::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;
    let main_window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let bridge_token = generate_bridge_token();
    let current_scheme = state_arc.get_color_scheme();
    let bootstrap_js =
        injected_scripts::build_bootstrap_script(&tab_id, &bridge_token, &current_scheme);

    if let Ok(mut tabs) = state_arc.tabs.lock() {
        tabs.insert(
            tab_id.clone(),
            TabRuntime {
                label: label.clone(),
                bridge_token: bridge_token.clone(),
                current_url: url.clone(),
                blocked_count: 0,
                nav_seq: 1,
                injected_end_seq: 0,
            },
        );
    }

    let app_for_load = app.clone();
    let state_for_load = Arc::clone(&state_arc);
    let tab_for_load = tab_id.clone();

    let app_for_title = app.clone();
    let tab_for_title = tab_id.clone();

    let app_for_newwin = app.clone();
    let state_for_newwin = Arc::clone(&state_arc);
    let tab_for_newwin = tab_id.clone();

    let app_for_nav = app.clone();
    let tab_for_nav = tab_id.clone();

    let blank_url = url::Url::parse("about:blank").expect("valid about:blank url");

    #[cfg(not(target_os = "macos"))]
    let (bg_r, bg_g, bg_b) = state_arc.get_bg_color();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(blank_url))
        .data_directory(state_arc.data_dir.clone());
    // macOS 下调用 background_color 会被 wry 设为 drawsBackground=NO（透明画布），叠加在主深色 WebView 上会导致黑屏与合成卡顿；
    // 仅在非 macOS 端设置默认底色，macOS 端保持默认不透明画布并由 platform_macos 单独设置 underPageBackgroundColor
    #[cfg(not(target_os = "macos"))]
    let builder = builder.background_color(Color(bg_r, bg_g, bg_b, 255));
    // macOS 14+ 禁用隐藏子标签页的后台挂起，避免切换标签/弹窗隐藏后切回出现卡死或黑屏
    #[cfg(target_os = "macos")]
    let builder =
        builder.background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    let builder = builder
        .initialization_script(&bootstrap_js)
        .on_navigation(move |target_url| {
            let scheme = target_url.scheme().to_lowercase();
            if is_standard_browser_scheme(&scheme) {
                return true;
            }
            if is_safe_external_protocol(&scheme) {
                let _ = app_for_nav.emit_to(
                    "main",
                    "browser://external-protocol",
                    ExternalProtocolPayload {
                        tab_id: tab_for_nav.clone(),
                        url: target_url.to_string(),
                        scheme,
                    },
                );
                emit_tab_updated(
                    &app_for_nav,
                    TabUpdatedPayload {
                        tab_id: tab_for_nav.clone(),
                        url: None,
                        title: None,
                        favicon: None,
                        is_loading: Some(false),
                        can_go_back: None,
                        can_go_forward: None,
                        blocked_count: None,
                    },
                );
            }
            false
        })
        .on_document_title_changed(move |_wv, title| {
            emit_tab_updated(
                &app_for_title,
                TabUpdatedPayload {
                    tab_id: tab_for_title.clone(),
                    url: None,
                    title: Some(title),
                    favicon: None,
                    is_loading: None,
                    can_go_back: None,
                    can_go_forward: None,
                    blocked_count: None,
                },
            );
        })
        .on_page_load(move |wv, payload| {
            let page_url = payload.url().to_string();
            if page_url == "about:blank" || page_url.is_empty() {
                return;
            }
            match payload.event() {
                PageLoadEvent::Started => {
                    if let Ok(mut tabs) = state_for_load.tabs.lock() {
                        if let Some(tab) = tabs.get_mut(&tab_for_load) {
                            tab.current_url = page_url.clone();
                            tab.blocked_count = 0;
                            tab.nav_seq += 1;
                        }
                    }
                    // 清空上一页面的油猴菜单命令
                    let _ = app_for_load.emit_to(
                        "main",
                        "browser://userscript-menus",
                        UserscriptMenusPayload {
                            tab_id: tab_for_load.clone(),
                            menus: Vec::new(),
                        },
                    );
                    emit_tab_updated(
                        &app_for_load,
                        TabUpdatedPayload {
                            tab_id: tab_for_load.clone(),
                            url: Some(page_url.clone()),
                            title: None,
                            favicon: None,
                            is_loading: Some(true),
                            can_go_back: None,
                            can_go_forward: None,
                            blocked_count: Some(0),
                        },
                    );
                    state_for_load.inject_for_phase_async(
                        &app_for_load,
                        &tab_for_load,
                        &page_url,
                        "document-start",
                    );
                }
                PageLoadEvent::Finished => {
                    emit_tab_updated(
                        &app_for_load,
                        TabUpdatedPayload {
                            tab_id: tab_for_load.clone(),
                            url: Some(page_url.clone()),
                            title: None,
                            favicon: None,
                            is_loading: Some(false),
                            can_go_back: None,
                            can_go_forward: None,
                            blocked_count: None,
                        },
                    );
                    state_for_load.inject_for_phase_async(
                        &app_for_load,
                        &tab_for_load,
                        &page_url,
                        "document-end",
                    );
                    #[cfg(target_os = "macos")]
                    {
                        let app_m = app_for_load.clone();
                        let state_m = Arc::clone(&state_for_load);
                        let tab_m = tab_for_load.clone();
                        let wv_m = wv.clone();
                        tauri::async_runtime::spawn(async move {
                            platform_macos::sync_history_state(&wv_m, &app_m, &state_m, &tab_m);
                        });
                    }
                    let _ = wv;
                }
            }
        })
        .on_new_window(move |target_url, _features| {
            let scheme = target_url.scheme().to_lowercase();
            let target_str = target_url.to_string();

            // 磁力链接等外部应用协议（magnet / thunder / ed2k 等）转发给主界面确认唤起外部应用
            if !is_standard_browser_scheme(&scheme) {
                if is_safe_external_protocol(&scheme) {
                    let _ = app_for_newwin.emit_to(
                        "main",
                        "browser://external-protocol",
                        ExternalProtocolPayload {
                            tab_id: tab_for_newwin.clone(),
                            url: target_str,
                            scheme,
                        },
                    );
                }
                return NewWindowResponse::Deny;
            }

            let source_url = state_for_newwin
                .get_tab_runtime(&tab_for_newwin)
                .map(|t| t.current_url)
                .unwrap_or_default();

            if state_for_newwin
                .adblock
                .should_block_popup(&target_str, &source_url)
            {
                state_for_newwin.increment_tab_blocked(&app_for_newwin, &tab_for_newwin);
                return NewWindowResponse::Deny;
            }

            if target_str.starts_with("http://") || target_str.starts_with("https://") {
                let _ = app_for_newwin.emit_to(
                    "main",
                    "browser://new-tab-requested",
                    NewTabRequestedPayload {
                        url: target_str,
                        source_tab_id: tab_for_newwin.clone(),
                        active: true,
                    },
                );
            }
            NewWindowResponse::Deny
        });

    let child = main_window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| format!("Failed to create browser child webview: {}", e))?;

    // 在加载真实目标地址之前先挂载双端原生拦截与安全消息桥接，消除首屏竞态
    #[cfg(target_os = "windows")]
    platform_windows::attach_platform_hooks(
        &child,
        app.clone(),
        Arc::clone(&state_arc),
        tab_id.clone(),
        bridge_token,
    );
    #[cfg(target_os = "macos")]
    platform_macos::attach_platform_hooks(
        &child,
        app.clone(),
        Arc::clone(&state_arc),
        tab_id.clone(),
        bridge_token,
    );

    // 创建期间若用户已关闭该标签，立即销毁刚挂载的子 Webview，杜绝无法移除的僵尸覆层
    if state_arc.is_tab_closed(&tab_id) {
        if let Ok(mut tabs) = state_arc.tabs.lock() {
            tabs.remove(&tab_id);
        }
        #[cfg(target_os = "macos")]
        platform_macos::detach_platform_hooks(&child);
        let _ = child.hide();
        let _ = child.close();
        return Ok(());
    }

    if !visible {
        let _ = child.hide();
    } else {
        #[cfg(target_os = "macos")]
        platform_macos::refresh_layout(&child);
    }

    child
        .navigate(parsed_url)
        .map_err(|e| format!("Failed to navigate tab: {}", e))?;

    Ok(())
}

/// 导航指定标签页到新 URL
#[tauri::command]
pub async fn browser_navigate(app: AppHandle, tab_id: String, url: String) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("Browser tab not found: {}", tab_id))?;
    let parsed = url::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;
    wv.navigate(parsed).map_err(|e| e.to_string())
}

/// 同步子 Webview 在主窗口内的逻辑坐标与尺寸（单次原子更新位置与宽高，消除收起侧边栏时的分帧白边，最小化期间忽略瞬态尺寸）
#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    tab_id: String,
    bounds: BrowserBoundsInput,
) -> Result<(), String> {
    if let Some(main_win) = app.get_window("main") {
        if main_win.is_minimized().unwrap_or(false) {
            return Ok(());
        }
    }
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    let _ = wv.set_bounds(Rect {
        position: LogicalPosition::new(bounds.x, bounds.y).into(),
        size: LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)).into(),
    });
    Ok(())
}

/// 切换子 Webview 显示或隐藏（切走 Tab 或打开设置弹窗时隐藏）
#[tauri::command]
pub async fn browser_set_visible(app: AppHandle, tab_id: String, visible: bool) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    if visible {
        wv.show().map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        platform_macos::refresh_layout(&wv);
    } else {
        wv.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 关闭并销毁指定标签页子 Webview（先登记关闭标记再销毁，拦截并发创建中的幽灵标签）
#[tauri::command]
pub async fn browser_close_tab(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    tab_id: String,
) -> Result<(), String> {
    state.mark_tab_closed(&tab_id);
    let label = tab_label(&tab_id);
    if let Ok(mut tabs) = state.tabs.lock() {
        tabs.remove(&tab_id);
    }
    if let Some(wv) = app.get_webview(&label) {
        #[cfg(target_os = "macos")]
        platform_macos::detach_platform_hooks(&wv);
        let _ = wv.hide();
        let _ = wv.close();
    }
    Ok(())
}

/// 权威同步全部原生子 Webview 的显隐、位置与孤儿清理：
/// 任何不在 alive_tab_ids 中的 browser-tab-* 子视图会被立即隐藏并销毁，杜绝残余覆盖层
#[tauri::command]
pub async fn browser_sync_visibility(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    show_tab_id: Option<String>,
    alive_tab_ids: Vec<String>,
    bounds: Option<BrowserBoundsInput>,
) -> Result<(), String> {
    let alive_labels: HashSet<String> = alive_tab_ids.iter().map(|id| tab_label(id)).collect();
    let show_label = show_tab_id.as_deref().map(tab_label);
    let is_minimized = app
        .get_window("main")
        .and_then(|w| w.is_minimized().ok())
        .unwrap_or(false);

    let all_webviews = app.webviews();
    for (label, wv) in all_webviews {
        if !label.starts_with(TAB_LABEL_PREFIX) {
            continue;
        }
        if !alive_labels.contains(&label) {
            #[cfg(target_os = "macos")]
            platform_macos::detach_platform_hooks(&wv);
            let _ = wv.hide();
            let _ = wv.close();
            continue;
        }
        if show_label.as_deref() == Some(label.as_str()) {
            if !is_minimized {
                if let Some(ref b) = bounds {
                    if b.width > 1.0 && b.height > 1.0 {
                        let _ = wv.set_bounds(Rect {
                            position: LogicalPosition::new(b.x, b.y).into(),
                            size: LogicalSize::new(b.width.max(1.0), b.height.max(1.0)).into(),
                        });
                    }
                }
            }
            let _ = wv.show();
            #[cfg(target_os = "macos")]
            platform_macos::refresh_layout(&wv);
        } else {
            let _ = wv.hide();
        }
    }

    if let Ok(mut tabs) = state.tabs.lock() {
        tabs.retain(|id, _| alive_labels.contains(&tab_label(id)));
    }

    Ok(())
}

/// 后退
#[tauri::command]
pub async fn browser_go_back(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    #[cfg(target_os = "windows")]
    platform_windows::go_back(&wv);
    #[cfg(target_os = "macos")]
    platform_macos::go_back(&wv);
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = wv.eval("window.history.back();");
    Ok(())
}

/// 前进
#[tauri::command]
pub async fn browser_go_forward(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    #[cfg(target_os = "windows")]
    platform_windows::go_forward(&wv);
    #[cfg(target_os = "macos")]
    platform_macos::go_forward(&wv);
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = wv.eval("window.history.forward();");
    Ok(())
}

/// 刷新当前标签页
#[tauri::command]
pub async fn browser_reload(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    wv.reload().map_err(|e| e.to_string())
}

/// 停止加载当前标签页
#[tauri::command]
pub async fn browser_stop(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = tab_label(&tab_id);
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    #[cfg(target_os = "windows")]
    platform_windows::stop_loading(&wv);
    #[cfg(target_os = "macos")]
    platform_macos::stop_loading(&wv);
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = wv.eval("window.stop();");
    Ok(())
}

/// 清除内置浏览器所有 Cookie 与缓存数据（不影响主界面 IndexedDB）
#[tauri::command]
pub async fn browser_clear_browsing_data(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
) -> Result<(), String> {
    let labels: Vec<String> = state
        .tabs
        .lock()
        .ok()
        .map(|m| m.values().map(|t| t.label.clone()).collect())
        .unwrap_or_default();

    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.clear_all_browsing_data();
        }
    }
    Ok(())
}

/// 在当前标签页启动可视化元素拾取器（手动点选隐藏广告元素）
#[tauri::command]
pub async fn browser_start_element_picker(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    tab_id: String,
) -> Result<(), String> {
    let Some(tab) = state.get_tab_runtime(&tab_id) else {
        return Err("Tab webview is not active".to_string());
    };
    let wv = app
        .get_webview(&tab.label)
        .ok_or_else(|| "Tab webview not found".to_string())?;
    let js = injected_scripts::build_element_picker_script(&tab.bridge_token);
    wv.eval(&js).map_err(|e| e.to_string())
}

/// 关闭当前标签页的元素拾取器
#[tauri::command]
pub async fn browser_stop_element_picker(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    tab_id: String,
) -> Result<(), String> {
    let Some(tab) = state.get_tab_runtime(&tab_id) else {
        return Ok(());
    };
    if let Some(wv) = app.get_webview(&tab.label) {
        let js = injected_scripts::build_stop_picker_script(&tab.bridge_token);
        let _ = wv.eval(&js);
    }
    Ok(())
}

/// 同步用户手动元素隐藏规则并立即更新所有已打开标签页
#[tauri::command]
pub async fn browser_sync_hide_rules(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    rules: Vec<ElementHideRule>,
) -> Result<(), String> {
    state.adblock.sync_hide_rules(rules);
    state.refresh_cosmetic_css_all_tabs(&app);
    Ok(())
}

/// 同步广告拦截配置（开关、弹窗拦截、自定义规则、订阅列表）并实时刷新
#[tauri::command]
pub async fn browser_sync_adblock_config(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    config: AdblockSyncConfig,
) -> Result<AdblockStats, String> {
    let state_arc = Arc::clone(&state);
    // 规则解析与编译为 CPU 密集型任务，移出异步工作线程避免阻塞 IPC 响应
    let stats = tauri::async_runtime::spawn_blocking(move || {
        state_arc.adblock.sync_config(config);
        state_arc.adblock.stats()
    })
    .await
    .map_err(|e| format!("Adblock sync join error: {}", e))?;

    state.refresh_cosmetic_css_all_tabs(&app);
    #[cfg(target_os = "macos")]
    {
        let labels: Vec<String> = state
            .tabs
            .lock()
            .ok()
            .map(|m| m.values().map(|t| t.label.clone()).collect())
            .unwrap_or_default();
        let state_for_mac = Arc::clone(&state);
        platform_macos::sync_native_adblock_rules_for_tabs(&app, &state_for_mac, labels);
    }
    Ok(stats)
}

/// 联网下载更新广告拦截订阅列表并重建引擎
#[tauri::command]
pub async fn browser_update_filter_lists(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    lists: Vec<FilterListConfig>,
) -> Result<Vec<FilterListUpdateResult>, String> {
    let results = state
        .adblock
        .update_filter_lists(&state.http_client, lists)
        .await;
    state.refresh_cosmetic_css_all_tabs(&app);
    #[cfg(target_os = "macos")]
    {
        let labels: Vec<String> = state
            .tabs
            .lock()
            .ok()
            .map(|m| m.values().map(|t| t.label.clone()).collect())
            .unwrap_or_default();
        let state_arc = Arc::clone(&state);
        platform_macos::sync_native_adblock_rules_for_tabs(&app, &state_arc, labels);
    }
    Ok(results)
}

/// 查询当前广告拦截引擎统计信息
#[tauri::command]
pub async fn browser_get_adblock_stats(
    state: State<'_, Arc<BrowserState>>,
) -> Result<AdblockStats, String> {
    Ok(state.adblock.stats())
}

/// 同步所有 .user.js 油猴脚本并在后台预取 @require 依赖
#[tauri::command]
pub async fn browser_sync_userscripts(
    state: State<'_, Arc<BrowserState>>,
    enabled: bool,
    scripts: Vec<UserscriptItem>,
) -> Result<(), String> {
    state.userscripts.sync_scripts(enabled, scripts);
    let state_clone = Arc::clone(&state);
    tauri::async_runtime::spawn(async move {
        state_clone
            .userscripts
            .prefetch_requires(&state_clone.http_client)
            .await;
    });
    Ok(())
}

/// 通过 Rust 侧下载远程 .user.js 脚本源码（绕过浏览器 CORS，支持 GreasyFork 链接）
#[tauri::command]
pub async fn browser_fetch_userscript_url(
    state: State<'_, Arc<BrowserState>>,
    url: String,
) -> Result<String, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("Invalid URL: only http/https supported".to_string());
    }
    let resp = state
        .http_client
        .get(trimmed)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch script: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP error {}", resp.status()));
    }
    resp.text()
        .await
        .map_err(|e| format!("Failed to read response: {}", e))
}

// 从 HTML <link> 标签属性片段中提取指定属性值（支持双引号、单引号与无引号）
fn extract_html_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let needle = attr_name.as_bytes();
    let mut i = 0;
    while i + needle.len() < bytes.len() {
        let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
        if prev_ok && &bytes[i..i + needle.len()] == needle {
            let mut j = i + needle.len();
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'=' {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j >= bytes.len() {
                    return None;
                }
                let quote = bytes[j];
                if quote == b'"' || quote == b'\'' {
                    let start = j + 1;
                    if let Some(rel_end) = tag[start..].find(quote as char) {
                        return Some(tag[start..start + rel_end].trim().to_string());
                    }
                    return None;
                } else {
                    let start = j;
                    let mut end = start;
                    while end < bytes.len()
                        && !bytes[end].is_ascii_whitespace()
                        && bytes[end] != b'>'
                        && bytes[end] != b'/'
                    {
                        end += 1;
                    }
                    return Some(tag[start..end].trim().to_string());
                }
            }
        }
        i += 1;
    }
    None
}

// 对解析出的 <link> 图标候选进行清晰度评分（SVG > 128~256px > apple-touch-icon > 普通 png > ico）
fn score_favicon_candidate(rel: &str, href: &str, sizes: &str, mime_type: &str) -> i32 {
    let rel_lower = rel.to_ascii_lowercase();
    let is_icon_rel = rel_lower
        .split_whitespace()
        .any(|tok| tok == "icon" || tok == "apple-touch-icon" || tok == "apple-touch-icon-precomposed");
    if !is_icon_rel || href.is_empty() {
        return -1;
    }
    let href_lower = href.to_ascii_lowercase();
    let type_lower = mime_type.to_ascii_lowercase();
    if type_lower.contains("svg") || href_lower.ends_with(".svg") || href_lower.contains(".svg?") {
        return 1000;
    }
    let sizes_lower = sizes.to_ascii_lowercase();
    if sizes_lower == "any" {
        return 900;
    }
    let best_dim = sizes_lower
        .split(|c: char| !c.is_ascii_digit())
        .filter_map(|part| part.parse::<i32>().ok())
        .max()
        .unwrap_or(0);
    if best_dim > 0 {
        return if (128..=256).contains(&best_dim) {
            500 + best_dim
        } else if best_dim > 256 {
            480
        } else {
            best_dim
        };
    }
    if rel_lower.contains("apple-touch-icon") {
        return 450;
    }
    if href_lower.contains(".png") || href_lower.contains(".webp") {
        return 120;
    }
    if href_lower.contains(".ico") {
        return 32;
    }
    64
}

// 扫描 HTML <head> 中的所有 <link> 图标声明并挑出清晰度最高的绝对 URL
fn pick_best_favicon_from_html(html: &str, base_url: &url::Url) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let head_slice = match lower.find("</head>") {
        Some(idx) => &html[..idx],
        None => &html[..html.len().min(65536)],
    };
    let head_lower = head_slice.to_ascii_lowercase();

    let mut best: Option<(i32, String)> = None;
    let mut cursor = 0;
    while let Some(rel_pos) = head_lower[cursor..].find("<link") {
        let start = cursor + rel_pos;
        let Some(end_offset) = head_slice[start..].find('>') else {
            break;
        };
        let end = start + end_offset + 1;
        let tag = &head_slice[start..end];
        cursor = end;

        let rel = extract_html_attr(tag, "rel").unwrap_or_default();
        let href = extract_html_attr(tag, "href").unwrap_or_default();
        if href.is_empty() || href.starts_with("data:") {
            continue;
        }
        let sizes = extract_html_attr(tag, "sizes").unwrap_or_default();
        let mime = extract_html_attr(tag, "type").unwrap_or_default();
        let score = score_favicon_candidate(&rel, &href, &sizes, &mime);
        if score < 0 {
            continue;
        }
        if let Ok(resolved) = base_url.join(&href) {
            let resolved_str = resolved.to_string();
            if best.as_ref().is_none_or(|(prev, _)| score > *prev) {
                best = Some((score, resolved_str));
            }
        }
    }

    best.map(|(_, url)| url)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedFaviconPayload {
    pub data_url: String,
    pub source_url: String,
    pub width: u32,
}

// 轻量无依赖 Base64 编码（用于将站点图标字节编码为 Data URL 本地持久化）
fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

// 结合响应头与文件魔数推断图标 MIME 类型及大致像素宽度（SVG 记为 256，非图像内容返回 None）
fn inspect_favicon_bytes(bytes: &[u8], content_type: &str) -> Option<(&'static str, u32)> {
    if bytes.len() < 16 || bytes.len() > 512 * 1024 {
        return None;
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A，IHDR 宽度位于偏移 16..20
    if bytes.len() >= 24 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        return Some(("image/png", w.max(h)));
    }
    // ICO: 00 00 01 00，扫描 ICONDIRENTRY 取最大尺寸（0 代表 256px）
    if bytes.len() >= 22 && bytes[0..4] == [0x00, 0x00, 0x01, 0x00] {
        let count = u16::from_le_bytes([bytes[4], bytes[5]]) as usize;
        let mut best_dim: u32 = 0;
        for idx in 0..count.min(32) {
            let off = 6 + idx * 16;
            if off + 2 > bytes.len() {
                break;
            }
            let w = if bytes[off] == 0 { 256 } else { bytes[off] as u32 };
            let h = if bytes[off + 1] == 0 { 256 } else { bytes[off + 1] as u32 };
            best_dim = best_dim.max(w.max(h));
        }
        return Some(("image/x-icon", best_dim));
    }
    // WebP: RIFF....WEBP
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(("image/webp", 128));
    }
    // JPEG: FF D8 FF
    if bytes.len() >= 3 && bytes[0..3] == [0xFF, 0xD8, 0xFF] {
        return Some(("image/jpeg", 128));
    }
    // GIF: GIF87a / GIF89a
    if bytes.len() >= 10 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        let w = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        let h = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
        return Some(("image/gif", w.max(h)));
    }
    // SVG（过滤常见 HTML 404/拦截页）
    let ct_lower = content_type.to_ascii_lowercase();
    let prefix = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).to_ascii_lowercase();
    if prefix.contains("<svg") && !prefix.contains("<html") && !prefix.contains("<!doctype html") {
        return Some(("image/svg+xml", 256));
    }
    if ct_lower.starts_with("image/svg") && !prefix.contains("<html") {
        return Some(("image/svg+xml", 256));
    }
    None
}

// 下载单个图标 URL 并校验是否为合法图像，返回 (Data URL, 像素宽度)
async fn download_favicon_candidate(
    client: &reqwest::Client,
    icon_url: &str,
    timeout_secs: u64,
) -> Option<(String, u32)> {
    let trimmed = icon_url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return None;
    }
    let resp = client
        .get(trimmed)
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = resp.bytes().await.ok()?;
    let (mime, width) = inspect_favicon_bytes(&bytes, &ct)?;
    let data_url = format!("data:{};base64,{}", mime, encode_base64(&bytes));
    Some((data_url, width))
}

/// 抓取站点高清图标并编码为 Data URL 返回，供前端持久化缓存（优先原生高清图标，过低分辨率自动尝试高清源升级）
#[tauri::command]
pub async fn browser_fetch_favicon_data(
    state: State<'_, Arc<BrowserState>>,
    url: String,
    preferred_icon_url: Option<String>,
) -> Result<Option<FetchedFaviconPayload>, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Ok(None);
    }
    let Ok(parsed_url) = url::Url::parse(trimmed) else {
        return Ok(None);
    };
    let host = parsed_url
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    let origin = parsed_url.origin().ascii_serialization();
    let default_ico = format!("{}/favicon.ico", origin);

    let mut best: Option<FetchedFaviconPayload> = None;
    let mut tried_urls: Vec<String> = Vec::new();

    // 1. 若调用方传入了明确的高质量图标 URL（非默认 /favicon.ico），优先尝试
    if let Some(pref) = preferred_icon_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with("data:"))
    {
        if pref != default_ico {
            tried_urls.push(pref.to_string());
            if let Some((data_url, width)) =
                download_favicon_candidate(&state.http_client, pref, 6).await
            {
                best = Some(FetchedFaviconPayload {
                    data_url,
                    source_url: pref.to_string(),
                    width,
                });
                if width >= 64 {
                    return Ok(best);
                }
            }
        }
    }

    // 2. 拉取站点 HTML <head> 解析高分辨率图标（SVG / PNG / apple-touch-icon）
    if let Ok(resp) = state
        .http_client
        .get(trimmed)
        .timeout(std::time::Duration::from_secs(6))
        .send()
        .await
    {
        if resp.status().is_success() {
            let final_url = resp.url().clone();
            if let Ok(bytes) = resp.bytes().await {
                let html = String::from_utf8_lossy(&bytes[..bytes.len().min(131_072)]);
                if let Some(html_icon_url) = pick_best_favicon_from_html(&html, &final_url) {
                    if !tried_urls.contains(&html_icon_url) {
                        tried_urls.push(html_icon_url.clone());
                        if let Some((data_url, width)) =
                            download_favicon_candidate(&state.http_client, &html_icon_url, 6).await
                        {
                            if best.as_ref().is_none_or(|b| width > b.width) {
                                best = Some(FetchedFaviconPayload {
                                    data_url,
                                    source_url: html_icon_url,
                                    width,
                                });
                            }
                            if width >= 64 {
                                return Ok(best);
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. 原生图标缺失或分辨率低于 48px 时，尝试 128px 高清图标服务升级（公网域名生效）
    let is_local_host = host.is_empty()
        || host == "localhost"
        || host.parse::<std::net::IpAddr>().is_ok();
    if !is_local_host && best.as_ref().is_none_or(|b| b.width < 48) {
        let hd_url = format!(
            "https://www.google.com/s2/favicons?domain={}&sz=128",
            host
        );
        if let Some((data_url, width)) =
            download_favicon_candidate(&state.http_client, &hd_url, 4).await
        {
            if width >= 48 && best.as_ref().is_none_or(|b| width > b.width) {
                return Ok(Some(FetchedFaviconPayload {
                    data_url,
                    source_url: hd_url,
                    width,
                }));
            }
        }
    }

    // 4. 仍无任何图标时回退站点默认 /favicon.ico
    if best.is_none() && !tried_urls.contains(&default_ico) {
        if let Some((data_url, width)) =
            download_favicon_candidate(&state.http_client, &default_ico, 5).await
        {
            best = Some(FetchedFaviconPayload {
                data_url,
                source_url: default_ico,
                width,
            });
        }
    }

    Ok(best)
}

/// 触发当前页面中油猴脚本通过 GM_registerMenuCommand 注册的菜单回调
#[tauri::command]
pub async fn browser_trigger_userscript_menu(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    tab_id: String,
    menu_id: String,
) -> Result<(), String> {
    let Some(tab) = state.get_tab_runtime(&tab_id) else {
        return Ok(());
    };
    if let Some(wv) = app.get_webview(&tab.label) {
        let js = injected_scripts::build_trigger_menu_script(&tab.bridge_token, &menu_id);
        wv.eval(&js).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 设置内置浏览器的网页首选深浅色模式与底色（"dark" | "light" | "auto"）
#[tauri::command]
pub async fn browser_set_color_scheme(
    app: AppHandle,
    state: State<'_, Arc<BrowserState>>,
    scheme: String,
    background_color: Option<String>,
) -> Result<(), String> {
    state.set_color_scheme(&app, scheme, background_color);
    Ok(())
}

/// 唤起操作系统注册的外部应用处理自定义协议链接（如 magnet: / thunder: / ed2k: / mailto:）
#[tauri::command]
pub async fn browser_open_external_protocol(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid protocol URL: {}", e))?;
    let scheme = parsed.scheme().to_lowercase();
    if !is_safe_external_protocol(&scheme) {
        return Err(format!("Blocked unsafe protocol scheme: {}", scheme));
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| format!("Failed to open external app: {}", e))
}

// 浏览器内部可直接导航的标准协议
fn is_standard_browser_scheme(scheme: &str) -> bool {
    matches!(
        scheme,
        "http" | "https" | "about" | "blob" | "data" | "ws" | "wss"
    )
}

// 允许交由系统唤起外部应用的协议校验（拦截本地文件与危险脚本/系统漏洞协议）
fn is_safe_external_protocol(scheme: &str) -> bool {
    if scheme.is_empty() || is_standard_browser_scheme(scheme) {
        return false;
    }
    let blocked = matches!(
        scheme,
        "file"
            | "javascript"
            | "vbscript"
            | "jscript"
            | "ms-msdt"
            | "search-ms"
            | "ms-cxh"
            | "ms-officecmd"
            | "shell"
            | "cmd"
            | "powershell"
    );
    if blocked {
        return false;
    }
    let mut chars = scheme.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphabetic()
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

/// macOS WebKit WebContent 渲染进程异常终止时的自动恢复处理（防止网页永久黑屏卡死，5 秒冷却防死循环）
#[cfg(target_os = "macos")]
pub fn handle_web_content_process_terminate(webview: &tauri::Webview) {
    let label = webview.label().to_string();
    if !label.starts_with(TAB_LABEL_PREFIX) {
        return;
    }

    static LAST_RELOAD: std::sync::OnceLock<Mutex<HashMap<String, std::time::Instant>>> =
        std::sync::OnceLock::new();
    let map = LAST_RELOAD.get_or_init(|| Mutex::new(HashMap::new()));

    let should_reload = if let Ok(mut guard) = map.lock() {
        let now = std::time::Instant::now();
        if guard.len() > 64 {
            guard.retain(|_, ts| now.duration_since(*ts).as_secs() < 60);
        }
        match guard.get(&label) {
            Some(prev) if now.duration_since(*prev).as_secs() < 5 => false,
            _ => {
                guard.insert(label.clone(), now);
                true
            }
        }
    } else {
        true
    };

    if !should_reload {
        return;
    }

    eprintln!(
        "macOS browser WebContent process terminated for {}, reloading to recover",
        label
    );
    let wv_clone = webview.clone();
    tauri::async_runtime::spawn(async move {
        let _ = wv_clone.reload();
        platform_macos::refresh_layout(&wv_clone);
    });
}
