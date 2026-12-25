#![cfg(target_os = "macos")]

use crate::browser::{handle_bridge_message, BrowserState};
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{define_class, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
};
use objc2_foundation::{NSError, NSObject, NSObjectProtocol, NSString};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKScriptMessage, WKScriptMessageHandler,
    WKUserContentController, WKWebView,
};
use std::sync::Arc;
use tauri::{AppHandle, Webview};

const BRIDGE_HANDLER_NAME: &str = "tikclipBridge";
const RULE_LIST_IDENTIFIER: &str = "com.alwaysub.tikclip.adblock";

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

/// 为 macOS WKWebView 挂载安全脚本消息通道（tikclipBridge）与原生 WKContentRuleList 广告拦截规则
pub fn attach_platform_hooks(
    webview: &Webview,
    app: AppHandle,
    state: Arc<BrowserState>,
    tab_id: String,
    bridge_token: String,
) {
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
    });

    sync_native_adblock_rules(webview, &state);
    set_preferred_color_scheme(webview, &state.get_color_scheme());
}

/// 动态更新 macOS WKWebView 的外观深浅色（驱动 CSS prefers-color-scheme 与原生控件配色）
pub fn set_preferred_color_scheme(webview: &Webview, scheme: &str) {
    let scheme_owned = scheme.to_string();
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        match scheme_owned.as_str() {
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
    });
}

/// 编译并更新当前 WKWebView 的原生 WKContentRuleList 广告拦截列表
pub fn sync_native_adblock_rules(webview: &Webview, state: &Arc<BrowserState>) {
    let json_opt = state.adblock.macos_content_blocking_json();
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let wk_webview: &WKWebView = &*(platform_wv.inner() as *const WKWebView);
        let controller = wk_webview.configuration().userContentController();
        controller.removeAllContentRuleLists();

        let Some(json) = json_opt else {
            return;
        };
        let Some(store) = WKContentRuleListStore::defaultStore(mtm) else {
            return;
        };

        let identifier = NSString::from_str(RULE_LIST_IDENTIFIER);
        let encoded = NSString::from_str(&json);
        let controller_retained = controller;
        let block = RcBlock::new(move |rule_list: *mut WKContentRuleList, err: *mut NSError| {
            if !err.is_null() || rule_list.is_null() {
                return;
            }
            let list_ref: &WKContentRuleList = &*rule_list;
            controller_retained.addContentRuleList(list_ref);
        });

        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&identifier),
            Some(&encoded),
            Some(&block),
        );
    });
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

pub fn sync_history_state(webview: &Webview, app: &AppHandle, state: &Arc<BrowserState>, tab_id: &str) {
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
