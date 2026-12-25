use adblock::engine::Engine;
use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;

/// 用户手动隐藏的元素规则
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementHideRule {
    pub id: String,
    pub host: String,
    pub selector: String,
    pub enabled: bool,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub created_at: i64,
}

/// 订阅的广告拦截规则列表配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterListConfig {
    pub id: String,
    pub name: String,
    pub url: String,
    pub enabled: bool,
    #[serde(default)]
    pub rule_count: Option<usize>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

/// 前端同步到后端的广告拦截配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdblockSyncConfig {
    pub enabled: bool,
    pub block_popups: bool,
    #[serde(default)]
    pub custom_rules: String,
    #[serde(default)]
    pub filter_lists: Vec<FilterListConfig>,
}

/// 单个规则列表更新结果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterListUpdateResult {
    pub id: String,
    pub ok: bool,
    pub rule_count: usize,
    pub updated_at: i64,
    pub error: Option<String>,
}

/// 广告拦截运行统计
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdblockStats {
    pub enabled: bool,
    pub block_popups: bool,
    pub total_blocked: u64,
    pub active_filter_count: usize,
    pub hide_rule_count: usize,
}

/// 内置开箱即用的轻量广告与弹窗拦截规则（未下载外部订阅时也立即生效）
const BUILTIN_STARTER_RULES: &str = r#"
! TikClip Built-in Starter Ad & Popup Rules
||doubleclick.net^
||googlesyndication.com^
||googleadservices.com^
||adservice.google.com^
||pagead2.googlesyndication.com^
||tpc.googlesyndication.com^
||amazon-adsystem.com^
||adnxs.com^
||criteo.com^
||criteo.net^
||outbrain.com^
||taboola.com^
||mgid.com^
||exoclick.com^
||exosrv.com^
||realsrv.com^
||juicyads.com^
||trafficjunky.net^
||trafficjunky.com^
||trafficfactory.biz^
||trafficstars.com^
||popads.net^
||popcash.net^
||propellerads.com^
||adsterra.com^
||hilltopads.net^
||clickadu.com^
||clickadilla.com^
||pushame.com^
||acscdn.com^
||ad-maven.com^
||tsyndicate.com^
||magsrv.com^
||pemsrv.com^
||bidgear.com^
||vidoomy.com^
||cpro.baidu.com^
||pos.baidu.com^
||eclick.baidu.com^
||dup.baidustatic.com^
||hm.baidu.com^
||tanx.com^
||mmstat.com^
||alimama.cn^
||gdt.qq.com^
||e.qq.com^
||l.qq.com^
||ad.qq.com^
||ads.youtube.com^
||doubleverify.com^
||scorecardresearch.com^
||quantserve.com^
||adform.net^
||rubiconproject.com^
||pubmatic.com^
||openx.net^
||smartadserver.com^
||revcontent.com^
||zemanta.com^
||zedo.com^
||adroll.com^
||serving-sys.com^
||moatads.com^
||adsafeprotected.com^
||2mdn.net^
||imasdk.googleapis.com^$third-party
||cdn.tsyndicate.com^
||a.realsrv.com^
||syndication.realsrv.com^
||syndication.exdynsrv.com^
||static.exosrv.com^
||a.magsrv.com^
||go.xlivrdr.com^
||go.rmhfrtnd.com^
||creative.xlivrdr.com^
||chaturbate.com^$popup
||stripchat.com^$popup
||bongacams.com^$popup
||livejasmin.com^$popup
||cam4.com^$popup
##.adsbygoogle
##ins.adsbygoogle
##[id^="google_ads_iframe"]
##iframe[src*="doubleclick.net"]
##iframe[src*="googlesyndication.com"]
##iframe[src*="exoclick.com"]
##iframe[src*="juicyads.com"]
##iframe[src*="trafficjunky"]
##.exo-native-widget
##.popunder-overlay
"#;

pub struct AdblockManager {
    cache_dir: PathBuf,
    enabled: RwLock<bool>,
    block_popups: RwLock<bool>,
    custom_rules: RwLock<String>,
    filter_lists: RwLock<Vec<FilterListConfig>>,
    hide_rules: RwLock<Vec<ElementHideRule>>,
    engine: RwLock<Engine>,
    active_rule_count: AtomicU64,
    total_blocked: AtomicU64,
    #[cfg(target_os = "macos")]
    macos_content_blocking_json: RwLock<Option<String>>,
}

impl AdblockManager {
    // 创建广告拦截管理器并加载内置默认规则与本地已缓存订阅
    pub fn new(config_dir: PathBuf) -> Self {
        let cache_dir = config_dir.join("adblock-lists");
        let _ = fs::create_dir_all(&cache_dir);

        let manager = Self {
            cache_dir,
            enabled: RwLock::new(true),
            block_popups: RwLock::new(true),
            custom_rules: RwLock::new(String::new()),
            filter_lists: RwLock::new(Vec::new()),
            hide_rules: RwLock::new(Vec::new()),
            engine: RwLock::new(Engine::default()),
            active_rule_count: AtomicU64::new(0),
            total_blocked: AtomicU64::new(0),
            #[cfg(target_os = "macos")]
            macos_content_blocking_json: RwLock::new(None),
        };
        manager.rebuild_engine();
        manager
    }

    // 同步前端广告拦截配置并重建匹配引擎
    pub fn sync_config(&self, config: AdblockSyncConfig) {
        if let Ok(mut g) = self.enabled.write() {
            *g = config.enabled;
        }
        if let Ok(mut g) = self.block_popups.write() {
            *g = config.block_popups;
        }
        if let Ok(mut g) = self.custom_rules.write() {
            *g = config.custom_rules;
        }
        if let Ok(mut g) = self.filter_lists.write() {
            *g = config.filter_lists;
        }
        self.rebuild_engine();
    }

    // 同步用户手动选择的元素隐藏规则
    pub fn sync_hide_rules(&self, rules: Vec<ElementHideRule>) {
        if let Ok(mut g) = self.hide_rules.write() {
            *g = rules;
        }
    }

    // 读取当前总开关状态
    pub fn is_enabled(&self) -> bool {
        self.enabled.read().map(|g| *g).unwrap_or(true)
    }

    // 读取弹窗拦截开关状态
    pub fn is_popup_blocking_enabled(&self) -> bool {
        self.is_enabled() && self.block_popups.read().map(|g| *g).unwrap_or(true)
    }

    // 累加全局拦截计数并返回最新总数
    pub fn record_blocked(&self) -> u64 {
        self.total_blocked.fetch_add(1, Ordering::Relaxed) + 1
    }

    // 获取当前拦截引擎统计信息
    pub fn stats(&self) -> AdblockStats {
        AdblockStats {
            enabled: self.is_enabled(),
            block_popups: self.is_popup_blocking_enabled(),
            total_blocked: self.total_blocked.load(Ordering::Relaxed),
            active_filter_count: self.active_rule_count.load(Ordering::Relaxed) as usize,
            hide_rule_count: self
                .hide_rules
                .read()
                .map(|g| g.iter().filter(|r| r.enabled).count())
                .unwrap_or(0),
        }
    }

    // 判定单次网络请求是否应当被拦截
    pub fn should_block_request(&self, url: &str, source_url: &str, resource_type: &str) -> bool {
        if !self.is_enabled() {
            return false;
        }
        if !url.starts_with("http://") && !url.starts_with("https://") {
            return false;
        }
        let Ok(req) = Request::new(url, source_url, resource_type, "get") else {
            return false;
        };
        let Ok(engine) = self.engine.read() else {
            return false;
        };
        engine.check_network_request(&req).should_block()
    }

    // 判定新窗口/弹窗请求是否为广告跳转（仅匹配明确的 $popup 规则，避免误杀用户主动点击的正常跨站链接）
    pub fn should_block_popup(&self, url: &str, source_url: &str) -> bool {
        if !self.is_popup_blocking_enabled() {
            return false;
        }
        if url.is_empty() || url == "about:blank" {
            return false;
        }
        let Ok(engine) = self.engine.read() else {
            return false;
        };
        if let Ok(req) = Request::new(url, source_url, "popup", "get") {
            if engine.check_network_request(&req).should_block() {
                return true;
            }
        }
        false
    }

    // 组装指定页面 URL 需要注入的完整隐藏样式（广告引擎 Cosmetic 规则 + 用户手动隐藏规则）
    pub fn build_cosmetic_css_for_url(&self, page_url: &str) -> String {
        let mut selectors: Vec<String> = Vec::new();
        let mut seen = HashSet::new();

        // 1. 广告拦截引擎针对当前 URL 的元素隐藏规则
        if self.is_enabled() {
            if let Ok(engine) = self.engine.read() {
                let cosmetic = engine.url_cosmetic_resources(page_url);
                for sel in cosmetic.hide_selectors {
                    if !cosmetic.exceptions.contains(&sel) && seen.insert(sel.clone()) {
                        selectors.push(sel);
                    }
                }
            }
        }

        // 2. 用户手动点选隐藏的域名规则（无论总广告拦截是否开启均优先尊重用户手动隐藏规则）
        if let Ok(parsed) = url::Url::parse(page_url) {
            if let Some(host) = parsed.host_str() {
                let host_lower = host.to_lowercase();
                if let Ok(rules) = self.hide_rules.read() {
                    for rule in rules.iter() {
                        if !rule.enabled {
                            continue;
                        }
                        if host_matches(&host_lower, &rule.host) {
                            let sel = rule.selector.trim();
                            if !sel.is_empty() && seen.insert(sel.to_string()) {
                                selectors.push(sel.to_string());
                            }
                        }
                    }
                }
            }
        }

        if selectors.is_empty() {
            return String::new();
        }

        // 分块生成 CSS 规则，避免单条超长选择器因个别不兼容语法导致整块失效
        let mut css = String::new();
        for chunk in selectors.chunks(40) {
            css.push_str(&chunk.join(", "));
            css.push_str(" { display: none !important; visibility: hidden !important; }\n");
        }
        css
    }

    // 返回已编译好的 macOS WKContentRuleList JSON 字符串
    #[cfg(target_os = "macos")]
    pub fn macos_content_blocking_json(&self) -> Option<String> {
        if !self.is_enabled() {
            return None;
        }
        self.macos_content_blocking_json
            .read()
            .ok()
            .and_then(|g| g.clone())
    }

    // 下载并缓存单个或多个规则订阅列表，然后重建引擎
    pub async fn update_filter_lists(
        &self,
        client: &reqwest::Client,
        lists: Vec<FilterListConfig>,
    ) -> Vec<FilterListUpdateResult> {
        let mut results = Vec::with_capacity(lists.len());
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        for list in lists {
            let trimmed_url = list.url.trim().to_string();
            if trimmed_url.is_empty() {
                results.push(FilterListUpdateResult {
                    id: list.id,
                    ok: false,
                    rule_count: 0,
                    updated_at: now_ms,
                    error: Some("Empty filter list URL".to_string()),
                });
                continue;
            }

            match client
                .get(&trimmed_url)
                .header(
                    reqwest::header::USER_AGENT,
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TikClipBrowser/1.0",
                )
                .timeout(std::time::Duration::from_secs(25))
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => match resp.text().await {
                    Ok(body) => {
                        let rule_count = count_effective_rules(&body);
                        let cache_file = self.list_cache_path(&list.id);
                        if let Err(err) = fs::write(&cache_file, &body) {
                            results.push(FilterListUpdateResult {
                                id: list.id,
                                ok: false,
                                rule_count: 0,
                                updated_at: now_ms,
                                error: Some(format!("Cache write error: {}", err)),
                            });
                        } else {
                            results.push(FilterListUpdateResult {
                                id: list.id,
                                ok: true,
                                rule_count,
                                updated_at: now_ms,
                                error: None,
                            });
                        }
                    }
                    Err(err) => results.push(FilterListUpdateResult {
                        id: list.id,
                        ok: false,
                        rule_count: 0,
                        updated_at: now_ms,
                        error: Some(err.to_string()),
                    }),
                },
                Ok(resp) => results.push(FilterListUpdateResult {
                    id: list.id,
                    ok: false,
                    rule_count: 0,
                    updated_at: now_ms,
                    error: Some(format!("HTTP {}", resp.status())),
                }),
                Err(err) => results.push(FilterListUpdateResult {
                    id: list.id,
                    ok: false,
                    rule_count: 0,
                    updated_at: now_ms,
                    error: Some(err.to_string()),
                }),
            }
        }

        self.rebuild_engine();
        results
    }

    // 汇总内置规则、缓存的订阅列表和用户自定义规则并重建 adblock Engine
    fn rebuild_engine(&self) {
        let mut all_lines: Vec<String> = Vec::new();
        for line in BUILTIN_STARTER_RULES.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() && !trimmed.starts_with('!') {
                all_lines.push(trimmed.to_string());
            }
        }

        if let Ok(lists) = self.filter_lists.read() {
            for list in lists.iter() {
                if !list.enabled {
                    continue;
                }
                let cache_path = self.list_cache_path(&list.id);
                if let Ok(content) = fs::read_to_string(&cache_path) {
                    for line in content.lines() {
                        let trimmed = line.trim();
                        if !trimmed.is_empty()
                            && !trimmed.starts_with('!')
                            && !trimmed.starts_with('[')
                        {
                            all_lines.push(trimmed.to_string());
                        }
                    }
                }
            }
        }

        if let Ok(custom) = self.custom_rules.read() {
            for line in custom.lines() {
                let trimmed = line.trim();
                if !trimmed.is_empty() && !trimmed.starts_with('!') {
                    all_lines.push(trimmed.to_string());
                }
            }
        }

        self.active_rule_count
            .store(all_lines.len() as u64, Ordering::Relaxed);

        let joined_rules = all_lines.join("\n");
        let mut filter_set = FilterSet::new(false);
        #[cfg(target_os = "macos")]
        let macos_rules = joined_rules.clone();
        filter_set.add_filter_list(joined_rules, ParseOptions::default());
        let new_engine = Engine::new_with_filter_set(filter_set);
        if let Ok(mut guard) = self.engine.write() {
            *guard = new_engine;
        }

        #[cfg(target_os = "macos")]
        {
            let mut cb_set = FilterSet::new(true);
            cb_set.add_filter_list(macos_rules, ParseOptions::default());
            if let Ok((mut rules, _)) = cb_set.into_content_blocking() {
                // WKContentRuleList 单列表上限约 150,000 条，保留安全余量
                if rules.len() > 140_000 {
                    rules.truncate(140_000);
                }
                rules.push(adblock::content_blocking::ignore_previous_fp_documents());
                if let Ok(json) = serde_json::to_string(&rules) {
                    if let Ok(mut guard) = self.macos_content_blocking_json.write() {
                        *guard = Some(json);
                    }
                }
            }
        }
    }

    fn list_cache_path(&self, id: &str) -> PathBuf {
        let safe: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        self.cache_dir.join(format!("{}.txt", safe))
    }
}

// 统计有效规则行数
fn count_effective_rules(text: &str) -> usize {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('!') && !l.starts_with('['))
        .count()
}

// 域名匹配：支持精确匹配与子域名后缀匹配（如 example.com 匹配 www.example.com）
pub fn host_matches(current_host: &str, rule_host: &str) -> bool {
    let target = rule_host.trim().to_lowercase();
    if target.is_empty() || target == "*" {
        return true;
    }
    let clean_target = target.strip_prefix("*.").unwrap_or(&target);
    current_host == clean_target || current_host.ends_with(&format!(".{}", clean_target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_matching_supports_exact_and_subdomains() {
        assert!(host_matches("example.com", "example.com"));
        assert!(host_matches("sub.example.com", "example.com"));
        assert!(host_matches("a.b.example.com", "*.example.com"));
        assert!(!host_matches("notexample.com", "example.com"));
        assert!(host_matches("anything.org", "*"));
    }

    #[test]
    fn starter_rules_block_known_ad_domains() {
        let dir = std::env::temp_dir().join("tikclip_adblock_test");
        let manager = AdblockManager::new(dir);
        assert!(manager.should_block_request(
            "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js",
            "https://video.example.com/watch",
            "script"
        ));
        assert!(!manager.should_block_request(
            "https://video.example.com/assets/player.js",
            "https://video.example.com/watch",
            "script"
        ));
    }
}
