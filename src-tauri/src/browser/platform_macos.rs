#![cfg(target_os = "macos")]

use crate::browser::adblock_engine::MacosContentBlockingPayload;
use crate::browser::{handle_bridge_message, BrowserState};
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{define_class, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
    NSColor, NSView,
};
use objc2_foundation::{NSError, NSObject, NSObjectProtocol, NSString};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKScriptMessage, WKScriptMessageHandler,
    WKUserContentController, WKWebView,
};
use std::cell::RefCell;
use std::sync::Arc;
use tauri::{AppHandle, Manager, Webview};

const BRIDGE_HANDLER_NAME: &str = "tikclipBridge";
const LEGACY_RULE_LIST_IDENTIFIER: &str = "com.alwaysub.tikclip.adblock";
const RULE_LIST_IDENTIFIER_PREFIX: &str = "com.alwaysub.tikclip.adblock.";

struct BridgeHandlerIvars {
    app: AppHandle,
    state: Arc<BrowserState>,
    tab_id: String,
    expected_token: String,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = BridgeHandlerIvars]
    struct TikClipScriptMessageHandler;

    unsafe impl NSObjectProtocol for TikClipScriptMessageHandler {}

    unsafe impl WKScriptMessageHandler for TikClipScriptMessageHandler {
        #[allow(non_snake_case)]
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        unsafe fn userContentController_didReceiveScriptMessage(
            &self,
            _user_content_controller: &WKUserContentController,
            message: &WKScriptMessage,
        ) {
            let body: Retained<AnyObject> = message.body();
            if let Ok(ns_str) = body.downcast::<NSString>() {
                let raw = ns_str.to_string();
                let ivars = self.ivars();
                handle_bridge_message(
                    &ivars.app,
                    &ivars.state,
                    &ivars.tab_id,
                    &ivars.expected_token,
                    &raw,
                );
            }
        }
    }
);

impl TikClipScriptMessageHandler {
    fn new(
        mtm: MainThreadMarker,
        app: AppHandle,
        state: Arc<BrowserState>,
        tab_id: String,
        expected_token: String,
    ) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(BridgeHandlerIvars {
            app,
            state,
            tab_id,
            expected_token,
        });
        unsafe { objc2::msg_send![super(this), init] }
    }
}

/// 主线程 WKContentRuleList 编译缓存，确保同版本规则仅查找/编译一次并跨标签页零开销复用
#[derive(Default)]
struct RuleListCache {
    active_hash: Option<u64>,
    compiled_hash: Option<u64>,
    compiled_list: Option<Retained<WKContentRuleList>>,
    compiling_hash: Option<u64>,
    pending_controllers: Vec<Retained<WKUserContentController>>,
    legacy_cleaned: bool,
}

thread_local! {
    static RULE_LIST_CACHE: RefCell<RuleListCache> = RefCell::new(RuleListCache::default());
}

fn rule_list_identifier(hash: u64) -> String {
    format!("{}{:016x}", RULE_LIST_IDENTIFIER_PREFIX, hash)
}

fn push_unique_controller(
    list: &mut Vec<Retained<WKUserContentController>>,
    controller: Retained<WKUserContentController>,
) {
    let target_ptr = Retained::as_ptr(&controller);
    if !list.iter().any(|item| Retained::as_ptr(item) == target_ptr) {
        list.push(controller);
    }
}

unsafe fn finish_rule_list_load(
    mtm: MainThreadMarker,
    target_hash: u64,
    rule_list_ptr: *mut WKContentRuleList,
    err: *mut NSError,
) {
    let retained_list = if err.is_null() && !rule_list_ptr.is_null() {
        Retained::retain(rule_list_ptr)
    } else {
        if !err.is_null() {
            let desc = (*err).localizedDescription().to_string();
            eprintln!("macOS WKContentRuleList compile/load error: {}", desc);
        }
        None
    };

    let (controllers_to_apply, prev_hash_to_remove, clean_legacy) =
        RULE_LIST_CACHE.with(|cell| {
            let mut cache = cell.borrow_mut();
            if cache.compiling_hash == Some(target_hash) {
                cache.compiling_hash = None;
            }
            // 若编译期间用户已禁用拦截或切换至更新版本规则，直接丢弃陈旧结果
            if cache.active_hash != Some(target_hash) {
                return (Vec::new(), None, false);
            }
            let Some(list) = retained_list.clone() else {
                cache.pending_controllers.clear();
                return (Vec::new(), None, false);
            };
            let prev = cache.compiled_hash.filter(|h| *h != target_hash);
            cache.compiled_hash = Some(target_hash);
            cache.compiled_list = Some(list);
            let pending = std::mem::take(&mut cache.pending_controllers);
            let should_clean_legacy = !cache.legacy_cleaned;
            cache.legacy_cleaned = true;
            (pending, prev, should_clean_legacy)
        });

    if let Some(list) = retained_list {
        for controller in controllers_to_apply {
            controller.removeAllContentRuleLists();
            controller.addContentRuleList(&list);
        }
    }

    if let Some(store) = WKContentRuleListStore::defaultStore(mtm) {
        if clean_legacy {
            let legacy_id = NSString::from_str(LEGACY_RULE_LIST_IDENTIFIER);
            let noop = RcBlock::new(|_err: *mut NSError| {});
            store.removeContentRuleListForIdentifier_completionHandler(
                Some(&legacy_id),
                Some(&noop),
            );
        }
        if let Some(old_hash) = prev_hash_to_remove {
            let old_id = NSString::from_str(&rule_list_identifier(old_hash));
            let noop = RcBlock::new(|_err: *mut NSError| {});
            store.removeContentRuleListForIdentifier_completionHandler(
                Some(&old_id),
                Some(&noop),
            );
        }
    }
}

/// 在主线程按内容哈希查找或单次编译 WKContentRuleList，并挂载到目标 controller（可选）
unsafe fn ensure_rule_list_on_main_thread(
    mtm: MainThreadMarker,
    controller: Option<Retained<WKUserContentController>>,
    payload_opt: Option<Arc<MacosContentBlockingPayload>>,
) {
    let Some(payload) = payload_opt else {
        RULE_LIST_CACHE.with(|cell| {
            let mut cache = cell.borrow_mut();
            cache.active_hash = None;
            cache.pending_controllers.clear();
        });
        if let Some(ctrl) = controller {
            ctrl.removeAllContentRuleLists();
        }
        return;
    };

    let target_hash = payload.hash;
    let cached_hit: Option<Retained<WKContentRuleList>> = RULE_LIST_CACHE.with(|cell| {
        let mut cache = cell.borrow_mut();
        cache.active_hash = Some(target_hash);
        if cache.compiled_hash == Some(target_hash) {
            return cache.compiled_list.clone();
        }
        None
    });

    if let Some(list) = cached_hit {
        if let Some(ctrl) = controller {
            ctrl.removeAllContentRuleLists();
            ctrl.addContentRuleList(&list);
        }
        return;
    }

    let should_start_load = RULE_LIST_CACHE.with(|cell| {
        let mut cache = cell.borrow_mut();
        if let Some(ctrl) = controller {
            ctrl.removeAllContentRuleLists();
            push_unique_controller(&mut cache.pending_controllers, ctrl);
        }
        if cache.compiling_hash == Some(target_hash) {
            false
        } else {
            cache.compiling_hash = Some(target_hash);
            true
        }
    });

    if !should_start_load {
        return;
    }

    let Some(store) = WKContentRuleListStore::defaultStore(mtm) else {
        RULE_LIST_CACHE.with(|cell| {
            let mut cache = cell.borrow_mut();
            if cache.compiling_hash == Some(target_hash) {
                cache.compiling_hash = None;
            }
            cache.pending_controllers.clear();
        });
        return;
    };

    let identifier_str = rule_list_identifier(target_hash);
    let identifier = NSString::from_str(&identifier_str);
    let payload_for_compile = Arc::clone(&payload);
    let id_for_compile = identifier_str;

    // 优先命中 WebKit 磁盘持久化编译缓存，仅在未命中时执行一次编译
    let lookup_block = RcBlock::new(move |rule_list: *mut WKContentRuleList, err: *mut NSError| {
        let Some(mtm_cb) = MainThreadMarker::new() else {
            return;
        };
        if err.is_null() && !rule_list.is_null() {
            finish_rule_list_load(mtm_cb, target_hash, rule_list, std::ptr::null_mut());
            return;
        }

        // 若等待查找期间目标版本已变更，取消过期的编译任务
        let still_active =
            RULE_LIST_CACHE.with(|cell| cell.borrow().active_hash == Some(target_hash));
        if !still_active {
            RULE_LIST_CACHE.with(|cell| {
                let mut cache = cell.borrow_mut();
                if cache.compiling_hash == Some(target_hash) {
                    cache.compiling_hash = None;
                }
            });
            return;
        }

        let Some(store_cb) = WKContentRuleListStore::defaultStore(mtm_cb) else {
            return;
        };
        let id_ns = NSString::from_str(&id_for_compile);
        let encoded_ns = NSString::from_str(&payload_for_compile.json);
        let compile_block =
            RcBlock::new(move |compiled: *mut WKContentRuleList, compile_err: *mut NSError| {
                let Some(mtm_done) = MainThreadMarker::new() else {
                    return;
                };
                finish_rule_list_load(mtm_done, target_hash, compiled, compile_err);
            });

        store_cb.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&id_ns),
            Some(&encoded_ns),
            Some(&compile_block),
        );
    });

    store.lookUpContentRuleListForIdentifier_completionHandler(
        Some(&identifier),
        Some(&lookup_block),
    );
}

/// 为 macOS WKWebView 挂载安全脚本消息通道（tikclipBridge）、缓存复用型原生广告拦截规则与外观/回弹底色
pub fn attach_platform_hooks(
    webview: &Webview,
    app: AppHandle,
    state: Arc<BrowserState>,
    tab_id: String,
    bridge_token: String,
) {
    let payload_opt = state.adblock.macos_content_blocking_payload();
    let scheme_owned = state.get_color_scheme();
    let (bg_r, bg_g, bg_b) = state.get_bg_color();
    let state_clone = Arc::clone(&state);

    let _ = webview.with_webview(move |platform_wv| unsafe {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        let config = wk_webview.configuration();
        let controller = config.userContentController();

        let handler_name = NSString::from_str(BRIDGE_HANDLER_NAME);
        controller.removeScriptMessageHandlerForName(&handler_name);
        let handler =
            TikClipScriptMessageHandler::new(mtm, app, state_clone, tab_id, bridge_token);
        let proto = ProtocolObject::from_ref(&*handler);
        controller.addScriptMessageHandler_name(proto, &handler_name);

        apply_appearance(wk_webview, &scheme_owned);
        apply_under_page_background_color(wk_webview, bg_r, bg_g, bg_b);
        ensure_rule_list_on_main_thread(mtm, Some(controller), payload_opt);
    });
}

/// 关闭标签页前卸载脚本消息通道与内容拦截列表，避免句柄泄漏或关闭后回调残留
pub fn detach_platform_hooks(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        let controller = wk_webview.configuration().userContentController();
        let handler_name = NSString::from_str(BRIDGE_HANDLER_NAME);
        controller.removeScriptMessageHandlerForName(&handler_name);
        controller.removeAllContentRuleLists();
    });
}

unsafe fn apply_appearance(wk_webview: &WKWebView, scheme: &str) {
    match scheme {
        "dark" => {
            if let Some(app) = NSAppearance::appearanceNamed(NSAppearanceNameDarkAqua) {
                wk_webview.setAppearance(Some(&app));
            }
        }
        "light" => {
            if let Some(app) = NSAppearance::appearanceNamed(NSAppearanceNameAqua) {
                wk_webview.setAppearance(Some(&app));
            }
        }
        _ => {
            wk_webview.setAppearance(None);
        }
    }
}

/// 仅设置 macOS 12+ 的弹性越界底色（underPageBackgroundColor），绝不关闭 drawsBackground 导致子 WebView 透明黑屏
unsafe fn apply_under_page_background_color(wk_webview: &WKWebView, r: u8, g: u8, b: u8) {
    if wk_webview.respondsToSelector(sel!(setUnderPageBackgroundColor:)) {
        let color = NSColor::colorWithSRGBRed_green_blue_alpha(
            r as f64 / 255.0,
            g as f64 / 255.0,
            b as f64 / 255.0,
            1.0,
        );
        wk_webview.setUnderPageBackgroundColor(Some(&color));
    }
}

/// 动态更新 macOS WKWebView 的外观深浅色（驱动 CSS prefers-color-scheme 与原生控件配色）
pub fn set_preferred_color_scheme(webview: &Webview, scheme: &str) {
    let scheme_owned = scheme.to_string();
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        apply_appearance(wk_webview, &scheme_owned);
    });
}

/// 动态更新 macOS WKWebView 的越界滚动底色（保持默认不透明画布 drawsBackground = YES）
pub fn set_under_page_background_color(webview: &Webview, r: u8, g: u8, b: u8) {
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        apply_under_page_background_color(wk_webview, r, g, b);
    });
}

/// 显式刷新 macOS 子 WKWebView 布局与重绘标记（防止切回显示后出现未合成黑帧）
pub fn refresh_layout(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        let ns_view: &NSView = &*(platform_wv.inner() as *const NSView);
        ns_view.setNeedsLayout(true);
        ns_view.layoutSubtreeIfNeeded();
        ns_view.setNeedsDisplay(true);
    });
}

/// 在规则变更或启动同步后，单次预热/编译并统一刷新全部已打开标签页的原生 WKContentRuleList
pub fn sync_native_adblock_rules_for_tabs(
    app: &AppHandle,
    state: &Arc<BrowserState>,
    labels: Vec<String>,
) {
    let payload_opt = state.adblock.macos_content_blocking_payload();

    if labels.is_empty() {
        let _ = app.run_on_main_thread(move || unsafe {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            ensure_rule_list_on_main_thread(mtm, None, payload_opt);
        });
        return;
    }

    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let payload_clone = payload_opt.clone();
            let _ = wv.with_webview(move |platform_wv| unsafe {
                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
                let controller = wk_webview.configuration().userContentController();
                ensure_rule_list_on_main_thread(mtm, Some(controller), payload_clone);
            });
        }
    }
}

pub fn go_back(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        if wk_webview.canGoBack() {
            let _ = wk_webview.goBack();
        }
    });
}

pub fn go_forward(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        if wk_webview.canGoForward() {
            let _ = wk_webview.goForward();
        }
    });
}

pub fn stop_loading(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        wk_webview.stopLoading();
    });
}

pub fn sync_history_state(
    webview: &Webview,
    app: &AppHandle,
    state: &Arc<BrowserState>,
    tab_id: &str,
) {
    let app_clone = app.clone();
    let state_clone = Arc::clone(state);
    let tab_id_owned = tab_id.to_string();
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        let can_back = wk_webview.canGoBack();
        let can_forward = wk_webview.canGoForward();
        state_clone.update_tab_history(&app_clone, &tab_id_owned, can_back, can_forward, None);
    });
}
