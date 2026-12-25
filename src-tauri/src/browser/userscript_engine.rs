use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::RwLock;

/// 前端同步到 Rust 的油猴脚本条目
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserscriptItem {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub namespace: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    pub code: String,
    pub enabled: bool,
    #[serde(default)]
    pub matches: Vec<String>,
    #[serde(default)]
    pub includes: Vec<String>,
    #[serde(default)]
    pub excludes: Vec<String>,
    #[serde(default = "default_run_at")]
    pub run_at: String,
    #[serde(default)]
    pub grants: Vec<String>,
    #[serde(default)]
    pub requires: Vec<String>,
}

fn default_run_at() -> String {
    "document-end".to_string()
}

/// 油猴脚本管理器（负责脚本同步、URL 匹配、@require 缓存与 GM_* 持久化键值存储）
pub struct UserscriptManager {
    enabled: RwLock<bool>,
    scripts: RwLock<Vec<UserscriptItem>>,
    storage_path: PathBuf,
    require_cache_dir: PathBuf,
    gm_storage: RwLock<HashMap<String, HashMap<String, serde_json::Value>>>,
}

impl UserscriptManager {
    // 创建油猴脚本管理器并加载持久化的 GM 键值存储
    pub fn new(config_dir: PathBuf) -> Self {
        let storage_path = config_dir.join("browser-gm-storage.json");
        let require_cache_dir = config_dir.join("userscript-requires");
        let _ = fs::create_dir_all(&require_cache_dir);

        let initial_storage = fs::read_to_string(&storage_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        Self {
            enabled: RwLock::new(true),
            scripts: RwLock::new(Vec::new()),
            storage_path,
            require_cache_dir,
            gm_storage: RwLock::new(initial_storage),
        }
    }

    // 同步全局油猴开关与脚本列表
    pub fn sync_scripts(&self, enabled: bool, scripts: Vec<UserscriptItem>) {
        if let Ok(mut g) = self.enabled.write() {
            *g = enabled;
        }
        if let Ok(mut g) = self.scripts.write() {
            *g = scripts;
        }
    }

    // 异步预取所有已启用脚本声明的 @require 依赖并落盘缓存
    pub async fn prefetch_requires(&self, client: &reqwest::Client) {
        let urls: Vec<String> = self
            .scripts
            .read()
            .map(|list| {
                list.iter()
                    .filter(|s| s.enabled)
                    .flat_map(|s| s.requires.iter().cloned())
                    .collect()
            })
            .unwrap_or_default();

        for req_url in urls {
            let trimmed = req_url.trim();
            if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
                continue;
            }
            let path = self.require_cache_path(trimmed);
            if path.exists() {
                continue;
            }
            if let Ok(resp) = client
                .get(trimmed)
                .timeout(std::time::Duration::from_secs(15))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(text) = resp.text().await {
                        let _ = fs::write(&path, text);
                    }
                }
            }
        }
    }

    // 查找当前 URL 命中的所有已启用油猴脚本（按 @run-at 过滤）
    pub fn matched_scripts_for_url(&self, page_url: &str, run_at_phase: &str) -> Vec<UserscriptItem> {
        if !self.enabled.read().map(|g| *g).unwrap_or(true) {
            return Vec::new();
        }
        let Ok(list) = self.scripts.read() else {
            return Vec::new();
        };
        list.iter()
            .filter(|s| s.enabled)
            .filter(|s| normalize_run_at(&s.run_at) == run_at_phase)
            .filter(|s| script_matches_url(s, page_url))
            .cloned()
            .collect()
    }

    // 读取脚本的 GM 存储全部键值（用于在注入时提供同步 GM_getValue 缓存）
    pub fn get_script_storage_snapshot(&self, script_id: &str) -> HashMap<String, serde_json::Value> {
        self.gm_storage
            .read()
            .ok()
            .and_then(|map| map.get(script_id).cloned())
            .unwrap_or_default()
    }

    // 写入单个 GM 键值并持久化落盘
    pub fn gm_set_value(&self, script_id: &str, key: String, value: serde_json::Value) {
        if let Ok(mut map) = self.gm_storage.write() {
            map.entry(script_id.to_string())
                .or_default()
                .insert(key, value);
        }
        self.flush_storage();
    }

    // 删除单个 GM 键并持久化落盘
    pub fn gm_delete_value(&self, script_id: &str, key: &str) {
        if let Ok(mut map) = self.gm_storage.write() {
            if let Some(bucket) = map.get_mut(script_id) {
                bucket.remove(key);
            }
        }
        self.flush_storage();
    }

    // 构造单个油猴脚本的完整可执行沙箱包裹代码（注入 GM_* / GM.* API 与 @require 代码）
    pub fn build_wrapped_script(&self, script: &UserscriptItem, bridge_token: &str) -> String {
        let storage_snapshot = self.get_script_storage_snapshot(&script.id);
        let storage_json =
            serde_json::to_string(&storage_snapshot).unwrap_or_else(|_| "{}".to_string());
        let meta_json = serde_json::json!({
            "script": {
                "name": script.name,
                "namespace": script.namespace.clone().unwrap_or_default(),
                "version": script.version.clone().unwrap_or_else(|| "1.0".to_string()),
                "description": script.description.clone().unwrap_or_default(),
                "author": script.author.clone().unwrap_or_default(),
                "matches": script.matches,
                "includes": script.includes,
                "excludes": script.excludes,
                "grant": script.grants,
                "runAt": script.run_at,
            },
            "scriptHandler": "TikClip Userscript",
            "version": "1.0.0"
        })
        .to_string();

        let mut require_bundle = String::new();
        for req_url in &script.requires {
            let cache_path = self.require_cache_path(req_url.trim());
            if let Ok(req_code) = fs::read_to_string(&cache_path) {
                require_bundle.push_str("\n/* @require ");
                require_bundle.push_str(&req_url.replace("*/", "* /"));
                require_bundle.push_str(" */\n");
                require_bundle.push_str(&req_code);
                require_bundle.push_str("\n;\n");
            }
        }

        let script_id_json = serde_json::to_string(&script.id).unwrap_or_else(|_| "\"\"".into());
        let script_name_json =
            serde_json::to_string(&script.name).unwrap_or_else(|_| "\"\"".into());
        let token_json = serde_json::to_string(bridge_token).unwrap_or_else(|_| "\"\"".into());

        format!(
            r#"(function() {{
  try {{
    var __rt = window['__tc_rt_' + {token_json}];
    if (!__rt) return;
    var __scriptId = {script_id_json};
    var __scriptName = {script_name_json};
    var __store = {storage_json};
    var GM_info = {meta_json};
    var unsafeWindow = window;

    function GM_addStyle(css) {{
      var style = document.createElement('style');
      style.setAttribute('data-tikclip-us', __scriptId);
      style.textContent = String(css || '');
      (document.head || document.documentElement).appendChild(style);
      return style;
    }}

    function GM_getValue(key, defaultValue) {{
      return Object.prototype.hasOwnProperty.call(__store, key) ? __store[key] : defaultValue;
    }}

    function GM_setValue(key, value) {{
      __store[key] = value;
      __rt.send({{ type: 'gmSetValue', scriptId: __scriptId, key: String(key), value: value }});
    }}

    function GM_deleteValue(key) {{
      delete __store[key];
      __rt.send({{ type: 'gmDeleteValue', scriptId: __scriptId, key: String(key) }});
    }}

    function GM_listValues() {{
      return Object.keys(__store);
    }}

    function GM_openInTab(url, options) {{
      var active = true;
      if (typeof options === 'boolean') active = !options;
      else if (options && typeof options === 'object' && typeof options.active === 'boolean') active = options.active;
      __rt.send({{ type: 'gmOpenInTab', url: String(url || ''), active: active }});
      return {{ closed: false, close: function() {{}} }};
    }}

    function GM_setClipboard(text) {{
      var str = String(text ?? '');
      if (navigator.clipboard && navigator.clipboard.writeText) {{
        navigator.clipboard.writeText(str).catch(function() {{}});
      }}
      __rt.send({{ type: 'gmSetClipboard', text: str }});
    }}

    function GM_registerMenuCommand(caption, callback) {{
      return __rt.registerMenu(__scriptId, __scriptName, String(caption || ''), callback);
    }}

    function GM_unregisterMenuCommand(menuId) {{
      __rt.unregisterMenu(menuId);
    }}

    function GM_notification(details, title, image, onclick) {{
      var text = typeof details === 'string' ? details : (details && details.text) || '';
      var hdr = typeof details === 'object' && details ? (details.title || __scriptName) : (title || __scriptName);
      console.info('[TikClip Userscript]', hdr, text);
      if (typeof onclick === 'function') onclick();
    }}

    function GM_xmlhttpRequest(details) {{
      if (!details || !details.url) return {{ abort: function() {{}} }};
      var req = {{
        method: (details.method || 'GET').toUpperCase(),
        url: String(details.url),
        headers: details.headers || {{}},
        data: typeof details.data === 'string' ? details.data : (details.data != null ? String(details.data) : null),
        timeout: typeof details.timeout === 'number' ? details.timeout : 20000,
        responseType: details.responseType || 'text'
      }};
      __rt.request('gmXhr', req).then(function(res) {{
        var responseText = res.body || '';
        var parsedResponse = responseText;
        if (req.responseType === 'json') {{
          try {{ parsedResponse = JSON.parse(responseText); }} catch (_) {{}}
        }}
        var payload = {{
          status: res.status || 200,
          statusText: res.statusText || 'OK',
          finalUrl: res.finalUrl || req.url,
          responseHeaders: res.headers || '',
          responseText: responseText,
          response: parsedResponse,
          readyState: 4,
          context: details.context
        }};
        if (typeof details.onload === 'function') details.onload(payload);
        if (typeof details.onloadend === 'function') details.onloadend(payload);
      }}).catch(function(err) {{
        var errPayload = {{
          status: 0,
          statusText: String(err || 'Network error'),
          finalUrl: req.url,
          responseText: '',
          response: null,
          readyState: 4,
          error: String(err || 'Network error'),
          context: details.context
        }};
        if (typeof details.onerror === 'function') details.onerror(errPayload);
        if (typeof details.onloadend === 'function') details.onloadend(errPayload);
      }});
      return {{ abort: function() {{}} }};
    }}

    var GM = {{
      info: GM_info,
      addStyle: function(css) {{ return Promise.resolve(GM_addStyle(css)); }},
      getValue: function(key, def) {{ return Promise.resolve(GM_getValue(key, def)); }},
      setValue: function(key, val) {{ GM_setValue(key, val); return Promise.resolve(); }},
      deleteValue: function(key) {{ GM_deleteValue(key); return Promise.resolve(); }},
      listValues: function() {{ return Promise.resolve(GM_listValues()); }},
      openInTab: GM_openInTab,
      setClipboard: GM_setClipboard,
      registerMenuCommand: GM_registerMenuCommand,
      unregisterMenuCommand: GM_unregisterMenuCommand,
      notification: GM_notification,
      xmlHttpRequest: GM_xmlhttpRequest
    }};

    {require_bundle}
    // --- User Script Body ---
    {user_code}
  }} catch (err) {{
    console.error('[TikClip Userscript Error]', {script_name_json}, err);
  }}
}})();"#,
            token_json = token_json,
            script_id_json = script_id_json,
            script_name_json = script_name_json,
            storage_json = storage_json,
            meta_json = meta_json,
            require_bundle = require_bundle,
            user_code = script.code,
        )
    }

    fn flush_storage(&self) {
        let Ok(map) = self.gm_storage.read() else {
            return;
        };
        let Ok(content) = serde_json::to_string_pretty(&*map) else {
            return;
        };
        if let Some(parent) = self.storage_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp = self.storage_path.with_extension("json.tmp");
        if let Ok(mut file) = File::create(&tmp) {
            if file.write_all(content.as_bytes()).is_ok() && file.sync_all().is_ok() {
                let _ = fs::rename(&tmp, &self.storage_path);
            }
        }
    }

    fn require_cache_path(&self, url: &str) -> PathBuf {
        let mut hash: u64 = 0xcbf29ce484222325;
        for b in url.as_bytes() {
            hash ^= *b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        self.require_cache_dir.join(format!("{:016x}.js", hash))
    }
}

fn normalize_run_at(raw: &str) -> &'static str {
    match raw.trim().to_lowercase().as_str() {
        "document-start" => "document-start",
        "document-idle" => "document-idle",
        _ => "document-end",
    }
}

// 检查脚本的 @match / @include / @exclude 是否命中当前 URL
pub fn script_matches_url(script: &UserscriptItem, page_url: &str) -> bool {
    if !page_url.starts_with("http://") && !page_url.starts_with("https://") {
        return false;
    }

    for ex in &script.excludes {
        if pattern_matches_url(ex, page_url) {
            return false;
        }
    }

    if script.matches.is_empty() && script.includes.is_empty() {
        return false;
    }

    for pat in &script.matches {
        if match_pattern_url(pat, page_url) {
            return true;
        }
    }

    for inc in &script.includes {
        if pattern_matches_url(inc, page_url) {
            return true;
        }
    }

    false
}

// Chrome / Tampermonkey @match 规则匹配（支持 <all_urls>、*://*.domain.com/*）
fn match_pattern_url(pattern: &str, page_url: &str) -> bool {
    let pat = pattern.trim();
    if pat == "<all_urls>" || pat == "*" || pat == "*://*/*" {
        return true;
    }

    let Some(scheme_sep) = pat.find("://") else {
        return wildcard_match(pat, page_url);
    };
    let pat_scheme = &pat[..scheme_sep];
    let rest = &pat[scheme_sep + 3..];
    let (pat_host, pat_path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/*"),
    };

    let Ok(parsed) = url::Url::parse(page_url) else {
        return false;
    };

    // Scheme 检查
    let scheme_ok = match pat_scheme {
        "*" => parsed.scheme() == "http" || parsed.scheme() == "https",
        s => parsed.scheme().eq_ignore_ascii_case(s),
    };
    if !scheme_ok {
        return false;
    }

    // Host 检查
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host_lower = host.to_lowercase();
    let pat_host_lower = pat_host.to_lowercase();
    let host_ok = if pat_host_lower == "*" {
        true
    } else if let Some(suffix) = pat_host_lower.strip_prefix("*.") {
        host_lower == suffix || host_lower.ends_with(&format!(".{}", suffix))
    } else {
        host_lower == pat_host_lower
    };
    if !host_ok {
        return false;
    }

    // Path + Query 检查
    let mut full_path = parsed.path().to_string();
    if let Some(q) = parsed.query() {
        full_path.push('?');
        full_path.push_str(q);
    }
    wildcard_match(pat_path, &full_path)
}

// @include / @exclude 通配符匹配（兼容 Tampermonkey 的 `*://*.domain*` 同时匹配裸域名与子域名）
fn pattern_matches_url(pattern: &str, page_url: &str) -> bool {
    let pat = pattern.trim();
    if pat == "*" || pat == "<all_urls>" {
        return true;
    }
    if wildcard_match(pat, page_url) {
        return true;
    }
    // 兼容 `*://*.javdb*.com/*` 匹配 `https://javdb584.com/...`（无子域名前缀）
    let stripped = pat.replace("://*.", "://");
    if stripped != pat && wildcard_match(&stripped, page_url) {
        return true;
    }
    false
}

// 高效通配符 * 匹配（避免在热点路径编译正则）
fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_idx, mut match_idx) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(s) = star_idx {
            pi = s + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_script(matches: Vec<&str>, excludes: Vec<&str>) -> UserscriptItem {
        UserscriptItem {
            id: "test".to_string(),
            name: "Test".to_string(),
            namespace: None,
            version: None,
            description: None,
            author: None,
            code: String::new(),
            enabled: true,
            matches: matches.into_iter().map(String::from).collect(),
            includes: Vec::new(),
            excludes: excludes.into_iter().map(String::from).collect(),
            run_at: "document-end".to_string(),
            grants: Vec::new(),
            requires: Vec::new(),
        }
    }

    #[test]
    fn matches_standard_userscript_patterns() {
        let s = sample_script(vec!["*://*.example.com/watch*"], vec!["*://*.example.com/watch?skip=1"]);
        assert!(script_matches_url(&s, "https://www.example.com/watch?v=123"));
        assert!(script_matches_url(&s, "http://example.com/watch/456"));
        assert!(!script_matches_url(&s, "https://www.example.com/watch?skip=1"));
        assert!(!script_matches_url(&s, "https://other.org/watch?v=123"));
    }

    #[test]
    fn include_wildcard_matches_bare_and_subdomain() {
        let mut s = sample_script(vec![], vec![]);
        s.includes = vec!["*://*.javdb*.com/*".to_string(), "*://*.missav*/*".to_string()];
        assert!(script_matches_url(&s, "https://javdb586.com/v/abc"));
        assert!(script_matches_url(&s, "https://www.javdb586.com/v/abc"));
        assert!(script_matches_url(&s, "https://missav.ws/SSIS-001/"));
    }
}
