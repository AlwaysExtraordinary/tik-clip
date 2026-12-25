/// 生成注入到每个浏览器子 Webview document-start 阶段的引导脚本
/// 通过闭包持有随机 bridge_token，挂载透明轨道自定义悬浮滚动条、上报 SPA 路由/标题/图标/加载完成事件，并提供受控的 GM 运行时
pub fn build_bootstrap_script(tab_id: &str, bridge_token: &str, color_scheme: &str) -> String {
    let tab_id_json = serde_json::to_string(tab_id).unwrap_or_else(|_| "\"\"".into());
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    let scheme_json = serde_json::to_string(color_scheme).unwrap_or_else(|_| "\"auto\"".into());

    format!(
        r#"(function() {{
  var __TOKEN = {token_json};
  var __TAB_ID = {tab_id_json};
  var __COLOR_SCHEME = {scheme_json};
  var __RT_KEY = '__tc_rt_' + __TOKEN;
  if (window[__RT_KEY]) return;

  function postToHost(payload) {{
    try {{
      var msg = JSON.stringify(Object.assign({{
        __tikclipBridge: true,
        token: __TOKEN,
        tabId: __TAB_ID
      }}, payload));
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {{
        window.chrome.webview.postMessage(msg);
      }} else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tikclipBridge) {{
        window.webkit.messageHandlers.tikclipBridge.postMessage(msg);
      }}
    }} catch (_) {{}}
  }}

  function isDarkScheme() {{
    if (__COLOR_SCHEME === 'dark') return true;
    if (__COLOR_SCHEME === 'light') return false;
    try {{
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }} catch (_) {{
      return false;
    }}
  }}

  // 注入透明轨道自定义滚动条样式（浅色采用清晰淡灰无亮边，深色采用中灰，隐藏根文档原生滚动条）
  function buildScrollbarCss() {{
    var dark = isDarkScheme();
    var thumb = dark ? '#5c5c64' : '#c6c6cc';
    var thumbHover = dark ? '#7c7c86' : '#a1a1aa';
    var rootHide = window === window.top
      ? 'html::-webkit-scrollbar,body::-webkit-scrollbar{{width:0!important;height:0!important;display:none!important;}}html{{scrollbar-width:none!important;}}'
      : '';
    return rootHide
      + '*::-webkit-scrollbar{{width:7px!important;height:7px!important;background:transparent!important;}}'
      + '*::-webkit-scrollbar-track,*::-webkit-scrollbar-track-piece,*::-webkit-scrollbar-corner{{background:transparent!important;}}'
      + '*::-webkit-scrollbar-button{{display:none!important;width:0!important;height:0!important;}}'
      + '*::-webkit-scrollbar-thumb{{background:' + thumb + '!important;border-radius:9999px!important;border:1.5px solid transparent!important;background-clip:padding-box!important;}}'
      + '*::-webkit-scrollbar-thumb:hover{{background:' + thumbHover + '!important;}}';
  }}

  function applyScrollbarStyle() {{
    try {{
      var id = '__tikclip_scrollbar_style__';
      var el = document.getElementById(id);
      if (!el) {{
        el = document.createElement('style');
        el.id = id;
        (document.head || document.documentElement).appendChild(el);
      }}
      el.textContent = buildScrollbarCss();
    }} catch (_) {{}}
  }}

  var __overlayScrollbarUpdateTheme = null;

  // 在顶层窗口挂载 Closed Shadow DOM 透明悬浮滚动条，不占用布局宽度且支持拖拽与点击跳转
  function mountOverlayScrollbar() {{
    if (window !== window.top) return;
    if (document.querySelector('[data-tikclip-scrollbar="1"]')) return;
    if (!document.documentElement) return;

    var host = document.createElement('div');
    host.setAttribute('data-tikclip-scrollbar', '1');
    host.style.cssText = 'position:fixed;top:0;right:0;bottom:0;width:14px;z-index:2147483640;pointer-events:none;';
    var shadow = host.attachShadow({{ mode: 'closed' }});

    shadow.innerHTML = ''
      + '<style>'
      + ':host{{all:initial;}}'
      + '.track{{position:fixed;top:4px;bottom:4px;right:2px;width:10px;background:transparent;pointer-events:none;opacity:0;transition:opacity 180ms ease;}}'
      + '.track.visible{{opacity:1;}}'
      + '.track.interactive{{pointer-events:auto;}}'
      + '.thumb{{position:absolute;right:1px;width:6px;min-height:30px;border-radius:9999px;pointer-events:auto;cursor:default;transition:width 140ms ease,background-color 140ms ease,opacity 180ms ease;box-sizing:border-box;}}'
      + '.track.hover .thumb,.track.dragging .thumb{{width:8px;}}'
      + '</style>'
      + '<div class="track" id="track"><div class="thumb" id="thumb"></div></div>';

    document.documentElement.appendChild(host);

    var track = shadow.getElementById('track');
    var thumb = shadow.getElementById('thumb');
    var hideTimer = null;
    var dragging = false;
    var hoverEdge = false;
    var dragStartY = 0;
    var dragStartScrollTop = 0;
    var rafPending = false;

    function updateThumbColors() {{
      var dark = isDarkScheme();
      var active = dragging || hoverEdge;
      thumb.style.boxShadow = 'none';
      if (dark) {{
        thumb.style.backgroundColor = active ? '#82828c' : '#5c5c64';
      }} else {{
        thumb.style.backgroundColor = active ? '#a1a1aa' : '#c6c6cc';
      }}
    }}
    __overlayScrollbarUpdateTheme = updateThumbColors;

    function getMetrics() {{
      var docEl = document.documentElement;
      var body = document.body;
      var viewH = window.innerHeight || docEl.clientHeight || 0;
      var scrollH = Math.max(
        docEl ? docEl.scrollHeight : 0,
        body ? body.scrollHeight : 0
      );
      var scrollTop = window.scrollY || docEl.scrollTop || (body ? body.scrollTop : 0) || 0;
      return {{ viewH: viewH, scrollH: scrollH, scrollTop: scrollTop }};
    }}

    function showBriefly() {{
      var m = getMetrics();
      if (document.fullscreenElement || m.scrollH <= m.viewH + 2) {{
        track.classList.remove('visible');
        return;
      }}
      track.classList.add('visible');
      if (hideTimer) clearTimeout(hideTimer);
      if (!dragging && !hoverEdge) {{
        hideTimer = setTimeout(function() {{
          if (!dragging && !hoverEdge) {{
            track.classList.remove('visible');
          }}
        }}, 1100);
      }}
    }}

    function syncThumb() {{
      rafPending = false;
      var m = getMetrics();
      if (document.fullscreenElement || m.scrollH <= m.viewH + 2) {{
        track.classList.remove('visible');
        thumb.style.display = 'none';
        return;
      }}
      thumb.style.display = 'block';
      var trackH = Math.max(m.viewH - 8, 1);
      var thumbH = Math.max(30, Math.min(trackH, (m.viewH / m.scrollH) * trackH));
      var maxScroll = Math.max(m.scrollH - m.viewH, 1);
      var ratio = Math.max(0, Math.min(1, m.scrollTop / maxScroll));
      var top = ratio * (trackH - thumbH);
      thumb.style.height = thumbH + 'px';
      thumb.style.transform = 'translate3d(0,' + top + 'px,0)';
    }}

    function scheduleSync(show) {{
      if (show) showBriefly();
      if (!rafPending) {{
        rafPending = true;
        requestAnimationFrame(syncThumb);
      }}
    }}

    thumb.addEventListener('pointerdown', function(e) {{
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      dragStartY = e.clientY;
      dragStartScrollTop = getMetrics().scrollTop;
      track.classList.add('dragging', 'visible', 'interactive');
      updateThumbColors();
      try {{ thumb.setPointerCapture(e.pointerId); }} catch (_) {{}}
    }});

    window.addEventListener('pointermove', function(e) {{
      if (dragging) {{
        var m = getMetrics();
        var trackH = Math.max(m.viewH - 8, 1);
        var thumbH = Math.max(30, Math.min(trackH, (m.viewH / m.scrollH) * trackH));
        var usableTrack = Math.max(trackH - thumbH, 1);
        var maxScroll = Math.max(m.scrollH - m.viewH, 1);
        var deltaY = e.clientY - dragStartY;
        var nextTop = dragStartScrollTop + (deltaY / usableTrack) * maxScroll;
        window.scrollTo(window.scrollX, Math.max(0, Math.min(maxScroll, nextTop)));
        scheduleSync(true);
        return;
      }}
      var nearRight = window.innerWidth - e.clientX <= 18;
      if (nearRight !== hoverEdge) {{
        hoverEdge = nearRight;
        track.classList.toggle('hover', hoverEdge);
        track.classList.toggle('interactive', hoverEdge);
        updateThumbColors();
        if (hoverEdge) {{
          scheduleSync(true);
        }} else {{
          showBriefly();
        }}
      }}
    }}, {{ passive: true }});

    window.addEventListener('pointerup', function() {{
      if (!dragging) return;
      dragging = false;
      track.classList.remove('dragging');
      if (!hoverEdge) track.classList.remove('interactive');
      updateThumbColors();
      showBriefly();
    }});

    track.addEventListener('pointerdown', function(e) {{
      if (e.target === thumb) return;
      var m = getMetrics();
      var trackH = Math.max(m.viewH - 8, 1);
      var ratio = Math.max(0, Math.min(1, (e.clientY - 4) / trackH));
      var maxScroll = Math.max(m.scrollH - m.viewH, 1);
      window.scrollTo({{ top: ratio * maxScroll, behavior: 'smooth' }});
      scheduleSync(true);
    }});

    window.addEventListener('scroll', function() {{ scheduleSync(true); }}, {{ passive: true }});
    window.addEventListener('resize', function() {{ scheduleSync(false); }}, {{ passive: true }});
    document.addEventListener('fullscreenchange', function() {{ scheduleSync(false); }});

    updateThumbColors();
    syncThumb();
  }}

  var __pending = Object.create(null);
  var __reqSeq = 1;
  var __menus = Object.create(null);
  var __menuSeq = 1;

  function notifyMenus() {{
    var list = [];
    for (var k in __menus) {{
      if (Object.prototype.hasOwnProperty.call(__menus, k)) {{
        var m = __menus[k];
        list.push({{ id: m.id, scriptId: m.scriptId, scriptName: m.scriptName, caption: m.caption }});
      }}
    }}
    postToHost({{ type: 'userscriptMenus', menus: list }});
  }}

  var runtime = {{
    send: function(payload) {{
      postToHost(payload);
    }},
    request: function(type, data) {{
      return new Promise(function(resolve, reject) {{
        var reqId = 'r' + (__reqSeq++);
        __pending[reqId] = {{ resolve: resolve, reject: reject }};
        postToHost({{ type: type, reqId: reqId, data: data }});
        setTimeout(function() {{
          if (__pending[reqId]) {{
            delete __pending[reqId];
            reject('Request timeout');
          }}
        }}, 30000);
      }});
    }},
    resolveRequest: function(reqId, ok, data) {{
      var entry = __pending[reqId];
      if (!entry) return;
      delete __pending[reqId];
      if (ok) entry.resolve(data);
      else entry.reject(data);
    }},
    registerMenu: function(scriptId, scriptName, caption, cb) {{
      var id = 'm' + (__menuSeq++);
      __menus[id] = {{ id: id, scriptId: scriptId, scriptName: scriptName, caption: caption, cb: cb }};
      notifyMenus();
      return id;
    }},
    unregisterMenu: function(id) {{
      if (__menus[id]) {{
        delete __menus[id];
        notifyMenus();
      }}
    }},
    triggerMenu: function(id) {{
      var m = __menus[id];
      if (m && typeof m.cb === 'function') {{
        try {{ m.cb(); }} catch (e) {{ console.error(e); }}
      }}
    }},
    applyCosmeticCss: function(css) {{
      try {{
        var id = '__tikclip_cosmetic_style__';
        var el = document.getElementById(id);
        if (!css) {{
          if (el) el.remove();
          return;
        }}
        if (!el) {{
          el = document.createElement('style');
          el.id = id;
          (document.head || document.documentElement).appendChild(el);
        }}
        if (el.textContent !== css) {{
          el.textContent = css;
        }}
      }} catch (_) {{}}
    }},
    setColorScheme: function(scheme) {{
      __COLOR_SCHEME = scheme || 'auto';
      applyScrollbarStyle();
      if (typeof __overlayScrollbarUpdateTheme === 'function') {{
        __overlayScrollbarUpdateTheme();
      }}
    }},
    stopPicker: function() {{
      if (typeof runtime._cleanupPicker === 'function') {{
        runtime._cleanupPicker();
      }}
    }}
  }};

  try {{
    Object.defineProperty(window, __RT_KEY, {{
      value: runtime,
      enumerable: false,
      configurable: false,
      writable: false
    }});
  }} catch (_) {{
    window[__RT_KEY] = runtime;
  }}

  applyScrollbarStyle();
  if (document.documentElement) {{
    mountOverlayScrollbar();
  }}

  // 仅在顶层窗口上报页面信息（地址、标题、Favicon）与准确加载完成信号
  if (window === window.top) {{
    var lastUrl = '';
    var lastTitle = '';
    var lastFavicon = '';
    var domReadyFallbackTimer = null;

    function scoreIconLink(el) {{
      var href = el && el.href ? String(el.href).trim() : '';
      if (!href) return -1;
      var rel = String(el.getAttribute('rel') || '').toLowerCase();
      var type = String(el.getAttribute('type') || '').toLowerCase();
      var sizes = String(el.getAttribute('sizes') || '').toLowerCase();
      var isSvg = type.indexOf('svg') !== -1 || /\.svg(\?|#|$)/i.test(href);
      if (isSvg) return 1000;
      if (sizes === 'any') return 900;
      var bestDim = 0;
      var matches = sizes.match(/\d+/g);
      if (matches) {{
        for (var i = 0; i < matches.length; i++) {{
          var n = parseInt(matches[i], 10);
          if (n > bestDim) bestDim = n;
        }}
      }}
      if (bestDim > 0) {{
        // 优先 128~256px 高清图标，避免过小 16/32px 拉伸模糊
        return bestDim >= 128 && bestDim <= 256 ? 500 + bestDim : bestDim > 256 ? 480 : bestDim;
      }}
      if (rel.indexOf('apple-touch-icon') !== -1) return 450;
      if (/\.png(\?|#|$)/i.test(href) || /\.webp(\?|#|$)/i.test(href)) return 120;
      if (/\.ico(\?|#|$)/i.test(href)) return 32;
      return 64;
    }}

    function resolveFavicon() {{
      try {{
        var links = document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]');
        var bestHref = '';
        var bestScore = -1;
        for (var i = 0; i < links.length; i++) {{
          var score = scoreIconLink(links[i]);
          if (score > bestScore) {{
            bestScore = score;
            bestHref = links[i].href;
          }}
        }}
        if (bestHref) return bestHref;
        if (location.origin && location.origin !== 'null') {{
          return location.origin + '/favicon.ico';
        }}
      }} catch (_) {{}}
      return '';
    }}

    function emitPageMeta(force) {{
      var url = location.href || '';
      if (!url || url === 'about:blank') return;
      var title = document.title || '';
      var favicon = resolveFavicon();
      if (!force && url === lastUrl && title === lastTitle && favicon === lastFavicon) return;
      lastUrl = url;
      lastTitle = title;
      lastFavicon = favicon;
      postToHost({{
        type: 'pageMeta',
        url: url,
        title: title,
        favicon: favicon
      }});
    }}

    // 劫持 SPA 路由变化，第一时间同步地址栏
    try {{
      var origPush = history.pushState;
      history.pushState = function() {{
        var r = origPush.apply(this, arguments);
        setTimeout(function() {{ emitPageMeta(false); }}, 30);
        return r;
      }};
      var origReplace = history.replaceState;
      history.replaceState = function() {{
        var r = origReplace.apply(this, arguments);
        setTimeout(function() {{ emitPageMeta(false); }}, 30);
        return r;
      }};
    }} catch (_) {{}}

    window.addEventListener('popstate', function() {{ emitPageMeta(false); }});
    window.addEventListener('hashchange', function() {{ emitPageMeta(false); }});

    function onDomReady() {{
      applyScrollbarStyle();
      mountOverlayScrollbar();
      emitPageMeta(true);
      postToHost({{ type: 'domReady', url: location.href }});
      // 若第三方广告/统计资源卡住导致 window.load 延迟或永不触发，1.2 秒后主动结束顶部加载转圈
      if (domReadyFallbackTimer) clearTimeout(domReadyFallbackTimer);
      domReadyFallbackTimer = setTimeout(function() {{
        postToHost({{ type: 'pageReady', url: location.href }});
      }}, 1200);
      try {{
        var titleEl = document.querySelector('title');
        if (titleEl) {{
          new MutationObserver(function() {{ emitPageMeta(false); }}).observe(titleEl, {{ childList: true, subtree: true, characterData: true }});
        }}
      }} catch (_) {{}}
    }}

    function onWindowLoad() {{
      if (domReadyFallbackTimer) {{
        clearTimeout(domReadyFallbackTimer);
        domReadyFallbackTimer = null;
      }}
      applyScrollbarStyle();
      mountOverlayScrollbar();
      emitPageMeta(true);
      postToHost({{ type: 'windowLoad', url: location.href }});
    }}

    if (document.readyState === 'interactive') {{
      onDomReady();
    }} else if (document.readyState === 'complete') {{
      onDomReady();
      onWindowLoad();
    }} else {{
      document.addEventListener('DOMContentLoaded', onDomReady);
    }}
    window.addEventListener('load', onWindowLoad);

    // 统一接管用户主动点击的 target="_blank" / Ctrl+点击 / 中键点击 <a> 链接，
    // 经由安全桥接稳定打开内置新标签或唤起外部协议，避免子 WebView2 丢弃跳转或被弹窗规则误杀
    function handleAnchorNewTab(e, isAuxMiddle) {{
      if (!e || !e.isTrusted || e.defaultPrevented) return;
      if (isAuxMiddle) {{
        if (e.button !== 1) return;
      }} else {{
        if (e.button !== 0) return;
      }}
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var anchor = target.closest('a[href]');
      if (!anchor) return;
      if (anchor.hasAttribute('download')) return;

      var rawHref = (anchor.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.charAt(0) === '#' || /^javascript:/i.test(rawHref)) return;

      var href = anchor.href || rawHref;
      var targetAttr = (anchor.getAttribute('target') || '').trim().toLowerCase();
      var wantsNewTab = isAuxMiddle || e.ctrlKey || e.metaKey || targetAttr === '_blank';

      if (/^https?:\/\//i.test(href)) {{
        if (!wantsNewTab) return;
        e.preventDefault();
        postToHost({{
          type: 'openNewTab',
          url: href,
          active: !(isAuxMiddle || e.ctrlKey || e.metaKey),
          fromUserClick: true
        }});
        return;
      }}

      // 非 http(s) 协议（如 magnet: / thunder: / ed2k:）交由宿主校验并唤起外部应用
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) && !/^(about|blob|data):/i.test(href)) {{
        e.preventDefault();
        postToHost({{
          type: 'externalProtocol',
          url: href
        }});
      }}
    }}

    document.addEventListener('click', function(e) {{ handleAnchorNewTab(e, false); }}, false);
    document.addEventListener('auxclick', function(e) {{ handleAnchorNewTab(e, true); }}, false);
  }}
}})();"#,
        token_json = token_json,
        tab_id_json = tab_id_json,
        scheme_json = scheme_json,
    )
}

/// 生成页面元素拾取器脚本（类似 uBlock Element Picker，支持 Closed Shadow DOM 隔离、滚轮/方向键缩放父子层级与稳健 CSS 选择器生成）
pub fn build_element_picker_script(bridge_token: &str) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());

    format!(
        r#"(function() {{
  if (window !== window.top) return;
  var __rt = window['__tc_rt_' + {token_json}];
  if (!__rt) return;
  if (typeof __rt._cleanupPicker === 'function') {{
    __rt._cleanupPicker();
  }}

  var host = document.createElement('div');
  host.setAttribute('data-tikclip-picker', '1');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  var shadow = host.attachShadow({{ mode: 'closed' }});

  shadow.innerHTML = ''
    + '<style>'
    + ':host{{all:initial;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}}'
    + '.box{{position:fixed;border:2px solid #ef4444;background:rgba(239,68,68,0.18);border-radius:6px;pointer-events:none;transition:all 60ms ease-out;box-sizing:border-box;display:none;}}'
    + '.tip{{position:fixed;background:#18181b;color:#fafafa;font-size:12px;line-height:1.4;padding:4px 8px;border-radius:6px;pointer-events:none;white-space:nowrap;max-width:380px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 20px rgba(0,0,0,0.4);border:1px solid rgba(255,255,255,0.12);display:none;}}'
    + '.bar{{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);pointer-events:auto;background:rgba(24,24,27,0.95);color:#fafafa;border:1px solid rgba(255,255,255,0.14);border-radius:14px;padding:10px 14px;box-shadow:0 12px 36px rgba(0,0,0,0.5);display:flex;flex-direction:column;gap:8px;min-width:340px;max-width:min(560px,calc(100vw - 32px));backdrop-filter:blur(12px);}}'
    + '.row{{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}}'
    + '.hint{{font-size:12px;color:#a1a1aa;flex:1;}}'
    + '.sel{{width:100%;box-sizing:border-box;background:#09090b;color:#f4f4f5;border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:6px 10px;font-size:12px;outline:none;}}'
    + '.sel:focus{{border-color:#ef4444;}}'
    + '.btn{{appearance:none;border:1px solid rgba(255,255,255,0.14);background:#27272a;color:#fafafa;border-radius:8px;padding:5px 10px;font-size:12px;cursor:pointer;line-height:1.2;}}'
    + '.btn:hover{{background:#3f3f46;}}'
    + '.btn.primary{{background:#ef4444;border-color:#ef4444;color:#fff;font-weight:600;}}'
    + '.btn.primary:hover{{background:#dc2626;}}'
    + '.btn:disabled{{opacity:0.45;cursor:not-allowed;}}'
    + '</style>'
    + '<div class="box" id="box"></div>'
    + '<div class="tip" id="tip"></div>'
    + '<div class="bar" id="bar">'
    + '  <div class="row"><span class="hint" id="hint">移动鼠标选择要隐藏的广告元素，滚轮/↑↓ 调整层级，点击锁定</span></div>'
    + '  <input class="sel" id="selInput" placeholder="CSS 选择器..." />'
    + '  <div class="row">'
    + '    <button class="btn" id="btnParent" disabled>↑ 外层</button>'
    + '    <button class="btn" id="btnChild" disabled>↓ 内层</button>'
    + '    <button class="btn" id="btnPreview" disabled>预览隐藏</button>'
    + '    <span style="flex:1"></span>'
    + '    <button class="btn" id="btnCancel">取消 (Esc)</button>'
    + '    <button class="btn primary" id="btnConfirm" disabled>确认隐藏</button>'
    + '  </div>'
    + '</div>';

  (document.documentElement || document.body).appendChild(host);

  var box = shadow.getElementById('box');
  var tip = shadow.getElementById('tip');
  var selInput = shadow.getElementById('selInput');
  var btnParent = shadow.getElementById('btnParent');
  var btnChild = shadow.getElementById('btnChild');
  var btnPreview = shadow.getElementById('btnPreview');
  var btnConfirm = shadow.getElementById('btnConfirm');
  var btnCancel = shadow.getElementById('btnCancel');
  var hint = shadow.getElementById('hint');

  var currentEl = null;
  var locked = false;
  var childStack = [];
  var previewStyle = null;
  var previewing = false;

  function isStableClass(cls) {{
    if (!cls || cls.length > 48) return false;
    if (/^[a-z0-9_-]*[0-9]{{5,}}/i.test(cls)) return false;
    if (/^(css|sc|jsx|svelte|tw)-[a-z0-9]{{5,}}/i.test(cls)) return false;
    return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(cls);
  }}

  function cssEscape(str) {{
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(str);
    return String(str).replace(/([^\w-])/g, '\\$1');
  }}

  function buildSelector(el) {{
    if (!el || el.nodeType !== 1) return '';
    if (el.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(el.id) && !/[0-9]{{6,}}/.test(el.id)) {{
      var byId = '#' + cssEscape(el.id);
      try {{ if (document.querySelectorAll(byId).length === 1) return byId; }} catch (_) {{}}
    }}
    var parts = [];
    var node = el;
    var depth = 0;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement && depth < 4) {{
      var tag = node.tagName.toLowerCase();
      var part = tag;
      if (node.id && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(node.id) && !/[0-9]{{6,}}/.test(node.id)) {{
        part = '#' + cssEscape(node.id);
        parts.unshift(part);
        break;
      }}
      var classes = Array.prototype.slice.call(node.classList || []).filter(isStableClass).slice(0, 2);
      if (classes.length > 0) {{
        part += '.' + classes.map(cssEscape).join('.');
      }} else if (node.parentElement) {{
        var siblings = Array.prototype.filter.call(node.parentElement.children, function(s) {{
          return s.tagName === node.tagName;
        }});
        if (siblings.length > 1) {{
          part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
        }}
      }}
      parts.unshift(part);
      var candidate = parts.join(' > ');
      try {{
        var count = document.querySelectorAll(candidate).length;
        if (count >= 1 && count <= 3) return candidate;
      }} catch (_) {{}}
      node = node.parentElement;
      depth++;
    }}
    return parts.join(' > ');
  }}

  function clearPreview() {{
    if (previewStyle) {{
      previewStyle.remove();
      previewStyle = null;
    }}
    previewing = false;
    btnPreview.textContent = '预览隐藏';
  }}

  function updateHighlight(el) {{
    currentEl = el;
    if (!el || el === document.body || el === document.documentElement) {{
      box.style.display = 'none';
      tip.style.display = 'none';
      return;
    }}
    var rect = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = rect.left + 'px';
    box.style.top = rect.top + 'px';
    box.style.width = Math.max(rect.width, 4) + 'px';
    box.style.height = Math.max(rect.height, 4) + 'px';

    var selector = buildSelector(el);
    selInput.value = selector;
    var label = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ' · ' + Math.round(rect.width) + '×' + Math.round(rect.height);
    tip.textContent = label;
    tip.style.display = 'block';
    var tipTop = rect.top > 34 ? rect.top - 30 : Math.min(window.innerHeight - 90, rect.bottom + 6);
    var tipLeft = Math.max(8, Math.min(window.innerWidth - 260, rect.left));
    tip.style.top = tipTop + 'px';
    tip.style.left = tipLeft + 'px';

    btnParent.disabled = !el.parentElement || el.parentElement === document.body || el.parentElement === document.documentElement;
    btnChild.disabled = childStack.length === 0;
    btnPreview.disabled = !selector;
    btnConfirm.disabled = !selector;
  }}

  function pickParent() {{
    if (!currentEl || !currentEl.parentElement) return;
    var p = currentEl.parentElement;
    if (p === document.body || p === document.documentElement) return;
    childStack.push(currentEl);
    clearPreview();
    updateHighlight(p);
  }}

  function pickChild() {{
    if (childStack.length === 0) return;
    var c = childStack.pop();
    clearPreview();
    updateHighlight(c);
  }}

  function onMouseMove(e) {{
    if (locked) return;
    var els = document.elementsFromPoint(e.clientX, e.clientY);
    for (var i = 0; i < els.length; i++) {{
      var candidate = els[i];
      if (candidate === host || host.contains(candidate)) continue;
      if (candidate === document.body || candidate === document.documentElement) continue;
      if (candidate !== currentEl) {{
        childStack = [];
        updateHighlight(candidate);
      }}
      break;
    }}
  }}

  function onClick(e) {{
    if (e.composedPath && e.composedPath().indexOf(host) !== -1) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!currentEl) return;
    locked = !locked;
    hint.textContent = locked ? '已锁定元素，可点「↑ 外层」微调范围或「确认隐藏」' : '移动鼠标重新选择要隐藏的广告元素';
    if (!locked) clearPreview();
  }}

  function onWheel(e) {{
    if (!currentEl) return;
    if (e.composedPath && e.composedPath().indexOf(host) !== -1) return;
    e.preventDefault();
    if (e.deltaY < 0) pickParent();
    else pickChild();
  }}

  function onKeyDown(e) {{
    if (e.key === 'Escape') {{
      e.preventDefault();
      cleanup(true);
    }} else if (e.key === 'ArrowUp' && document.activeElement !== selInput) {{
      e.preventDefault();
      pickParent();
    }} else if (e.key === 'ArrowDown' && document.activeElement !== selInput) {{
      e.preventDefault();
      pickChild();
    }}
  }}

  btnParent.addEventListener('click', pickParent);
  btnChild.addEventListener('click', pickChild);
  btnPreview.addEventListener('click', function() {{
    var sel = selInput.value.trim();
    if (!sel) return;
    if (previewing) {{
      clearPreview();
    }} else {{
      previewStyle = document.createElement('style');
      previewStyle.textContent = sel + ' {{ display: none !important; visibility: hidden !important; }}';
      (document.head || document.documentElement).appendChild(previewStyle);
      previewing = true;
      btnPreview.textContent = '取消预览';
    }}
  }});
  btnConfirm.addEventListener('click', function() {{
    var sel = selInput.value.trim();
    if (!sel) return;
    __rt.send({{
      type: 'elementPicked',
      host: location.hostname || '',
      selector: sel
    }});
    cleanup(true);
  }});
  btnCancel.addEventListener('click', function() {{ cleanup(true); }});
  selInput.addEventListener('input', function() {{
    var hasVal = selInput.value.trim().length > 0;
    btnPreview.disabled = !hasVal;
    btnConfirm.disabled = !hasVal;
  }});

  document.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('wheel', onWheel, {{ capture: true, passive: false }});
  document.addEventListener('keydown', onKeyDown, true);

  function cleanup(notifyHost) {{
    clearPreview();
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('wheel', onWheel, true);
    document.removeEventListener('keydown', onKeyDown, true);
    host.remove();
    delete __rt._cleanupPicker;
    if (notifyHost) {{
      __rt.send({{ type: 'pickerClosed' }});
    }}
  }}

  __rt._cleanupPicker = function() {{ cleanup(false); }};
}})();"#,
        token_json = token_json,
    )
}

/// 生成更新当前页面隐藏样式表的调用脚本
pub fn build_apply_cosmetic_css_script(bridge_token: &str, css: &str) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    let css_json = serde_json::to_string(css).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(function(){{var rt=window['__tc_rt_'+{token_json}];if(rt)rt.applyCosmeticCss({css_json});}})();"
    )
}

/// 生成同步网页深浅色模式（更新自定义滚动条配色）的调用脚本
pub fn build_set_color_scheme_script(bridge_token: &str, scheme: &str) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    let scheme_json = serde_json::to_string(scheme).unwrap_or_else(|_| "\"auto\"".into());
    format!(
        "(function(){{var rt=window['__tc_rt_'+{token_json}];if(rt&&rt.setColorScheme)rt.setColorScheme({scheme_json});}})();"
    )
}

/// 生成关闭元素拾取器的调用脚本
pub fn build_stop_picker_script(bridge_token: &str) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    format!("(function(){{var rt=window['__tc_rt_'+{token_json}];if(rt)rt.stopPicker();}})();")
}

/// 生成触发油猴注册菜单回调的调用脚本
pub fn build_trigger_menu_script(bridge_token: &str, menu_id: &str) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    let menu_json = serde_json::to_string(menu_id).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(function(){{var rt=window['__tc_rt_'+{token_json}];if(rt)rt.triggerMenu({menu_json});}})();"
    )
}

/// 生成回传 GM 异步请求结果的调用脚本
pub fn build_gm_response_script(
    bridge_token: &str,
    req_id: &str,
    ok: bool,
    payload_json: &str,
) -> String {
    let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());
    let req_json = serde_json::to_string(req_id).unwrap_or_else(|_| "\"\"".into());
    let ok_lit = if ok { "true" } else { "false" };
    format!(
        "(function(){{var rt=window['__tc_rt_'+{token_json}];if(rt)rt.resolveRequest({req_json},{ok_lit},{payload_json});}})();"
    )
}
