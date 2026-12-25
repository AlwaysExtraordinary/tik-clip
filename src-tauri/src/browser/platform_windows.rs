#![cfg(target_os = "windows")]

use crate::browser::{handle_bridge_message, BrowserState};
use std::sync::Arc;
use tauri::{AppHandle, Webview};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller2, ICoreWebView2_13, COREWEBVIEW2_COLOR,
    COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO, COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
    COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_CSP_VIOLATION_REPORT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST,
};
use webview2_com::{
    take_pwstr, HistoryChangedEventHandler, WebMessageReceivedEventHandler,
    WebResourceRequestedEventHandler,
};
use windows_core::{w, Interface, PWSTR};

// 将 WebView2 资源上下文映射为 adblock-rust 标准资源类型
fn map_resource_type(ctx: COREWEBVIEW2_WEB_RESOURCE_CONTEXT) -> &'static str {
    if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT {
        "document"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET {
        "stylesheet"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE {
        "image"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA {
        "media"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT {
        "font"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT {
        "script"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST {
        "xmlhttprequest"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH {
        "fetch"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING {
        "ping"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_CSP_VIOLATION_REPORT {
        "csp"
    } else if ctx == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET {
        "websocket"
    } else {
        "other"
    }
}

/// 为 Windows WebView2 子视图挂载网络广告拦截、安全桥接消息通道及前进/后退历史状态同步
pub fn attach_platform_hooks(
    webview: &Webview,
    app: AppHandle,
    state: Arc<BrowserState>,
    tab_id: String,
    bridge_token: String,
) {
    let _ = webview.with_webview(move |platform_wv| unsafe {
        let controller = platform_wv.controller();
        let environment = platform_wv.environment();
        let Ok(core) = controller.CoreWebView2() else {
            return;
        };

        // 1. 注册全局网络请求拦截器（命中广告规则直接返回 204 空响应）
        let _ = core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);

        let state_for_net = Arc::clone(&state);
        let app_for_net = app.clone();
        let tab_for_net = tab_id.clone();
        let env_for_net = environment.clone();
        let mut net_token: i64 = 0;

        let net_handler = WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
            let Some(args) = args else {
                return Ok(());
            };
            if !state_for_net.adblock.is_enabled() {
                return Ok(());
            }

            let Ok(request) = args.Request() else {
                return Ok(());
            };

            let mut uri_ptr = PWSTR::null();
            if request.Uri(&mut uri_ptr).is_err() {
                return Ok(());
            }
            let req_url = take_pwstr(uri_ptr);

            let mut ctx = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
            let _ = args.ResourceContext(&mut ctx);
            let res_type = map_resource_type(ctx);

            // 不拦截顶层主文档导航（避免正常打开网页时被过激规则白屏）
            if res_type == "document" {
                return Ok(());
            }

            let source_url = sender
                .and_then(|wv| {
                    let mut src_ptr = PWSTR::null();
                    wv.Source(&mut src_ptr).ok().map(|_| take_pwstr(src_ptr))
                })
                .unwrap_or_default();

            if state_for_net
                .adblock
                .should_block_request(&req_url, &source_url, res_type)
            {
                if let Ok(resp) =
                    env_for_net.CreateWebResourceResponse(None, 204, w!("No Content"), w!(""))
                {
                    let _ = args.SetResponse(&resp);
                    state_for_net.increment_tab_blocked(&app_for_net, &tab_for_net);
                }
            }

            Ok(())
        }));
        let _ = core.add_WebResourceRequested(&net_handler, &mut net_token);

        // 2. 注册原生 WebMessageReceived 桥接（严格校验随机 bridge_token）
        let state_for_msg = Arc::clone(&state);
        let app_for_msg = app.clone();
        let tab_for_msg = tab_id.clone();
        let expected_token = bridge_token.clone();
        let mut msg_token: i64 = 0;

        let msg_handler = WebMessageReceivedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut raw_ptr = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw_ptr).is_err() {
                return Ok(());
            }
            let raw = take_pwstr(raw_ptr);
            handle_bridge_message(
                &app_for_msg,
                &state_for_msg,
                &tab_for_msg,
                &expected_token,
                &raw,
            );
            Ok(())
        }));
        let _ = core.add_WebMessageReceived(&msg_handler, &mut msg_token);

        // 3. 监听浏览器历史栈变化，精准同步前进 / 后退按钮可用状态
        let state_for_hist = Arc::clone(&state);
        let app_for_hist = app.clone();
        let tab_for_hist = tab_id.clone();
        let mut hist_token: i64 = 0;

        let hist_handler = HistoryChangedEventHandler::create(Box::new(move |sender, _args| {
            let Some(wv) = sender else {
                return Ok(());
            };
            let mut can_back = windows_core::BOOL(0);
            let mut can_forward = windows_core::BOOL(0);
            let _ = wv.CanGoBack(&mut can_back);
            let _ = wv.CanGoForward(&mut can_forward);

            let mut src_ptr = PWSTR::null();
            let current_url = if wv.Source(&mut src_ptr).is_ok() {
                Some(take_pwstr(src_ptr))
            } else {
                None
            };

            state_for_hist.update_tab_history(
                &app_for_hist,
                &tab_for_hist,
                can_back.as_bool(),
                can_forward.as_bool(),
                current_url,
            );
            Ok(())
        }));
        let _ = core.add_HistoryChanged(&hist_handler, &mut hist_token);

        // 4. 应用当前首选深浅色模式与主题底色（避免侧边栏收起/窗口缩放时露出 WebView2 默认白底）
        apply_core_color_scheme(&core, &state.get_color_scheme());
        let (r, g, b) = state.get_bg_color();
        if let Ok(controller2) = controller.cast::<ICoreWebView2Controller2>() {
            let _ = controller2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                A: 255,
                R: r,
                G: g,
                B: b,
            });
        }
    });
}

/// 动态更新指定 WebView2 控制器的默认背景填充色（用于匹配应用主题底色，防止缩放闪白边）
pub fn set_background_color(webview: &Webview, r: u8, g: u8, b: u8) {
    let _ = webview.with_webview(move |platform_wv| unsafe {
        if let Ok(controller2) = platform_wv.controller().cast::<ICoreWebView2Controller2>() {
            let _ = controller2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                A: 255,
                R: r,
                G: g,
                B: b,
            });
        }
    });
}

unsafe fn apply_core_color_scheme(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    scheme: &str,
) {
    let target = match scheme {
        "dark" => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
        "light" => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
        _ => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO,
    };
    if let Ok(core13) = core.cast::<ICoreWebView2_13>() {
        if let Ok(profile) = core13.Profile() {
            let _ = profile.SetPreferredColorScheme(target);
        }
    }
}

/// 动态更新指定 WebView2 实例的首选深浅色模式
pub fn set_preferred_color_scheme(webview: &Webview, scheme: &str) {
    let scheme_owned = scheme.to_string();
    let _ = webview.with_webview(move |platform_wv| unsafe {
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            apply_core_color_scheme(&core, &scheme_owned);
        }
    });
}

// Windows WebView2 前进 / 后退 / 停止加载原生调用
pub fn go_back(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            let _ = core.GoBack();
        }
    });
}

pub fn go_forward(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            let _ = core.GoForward();
        }
    });
}

pub fn stop_loading(webview: &Webview) {
    let _ = webview.with_webview(|platform_wv| unsafe {
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            let _ = core.Stop();
        }
    });
}
