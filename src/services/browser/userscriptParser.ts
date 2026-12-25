import { BrowserUserscript, BrowserUserscriptRunAt } from '@/types/browser';

export interface ParsedUserscriptMeta {
  name: string;
  namespace?: string;
  version?: string;
  description?: string;
  author?: string;
  icon?: string;
  matches: string[];
  includes: string[];
  excludes: string[];
  runAt: BrowserUserscriptRunAt;
  grants: string[];
  requires: string[];
}

/**
 * 解析标准 Tampermonkey / Greasemonkey `.user.js` 头部元数据块
 * @param code 脚本源码字符串
 * @param fallbackName 当脚本未声明 @name 时的兜底名称
 */
export function parseUserscriptMetadata(
  code: string,
  fallbackName = 'Untitled Script'
): ParsedUserscriptMeta {
  const meta: ParsedUserscriptMeta = {
    name: fallbackName,
    matches: [],
    includes: [],
    excludes: [],
    runAt: 'document-end',
    grants: [],
    requires: [],
  };

  const blockMatch = code.match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/);
  if (!blockMatch) {
    return meta;
  }

  const lines = blockMatch[1].split(/\r?\n/);
  for (const rawLine of lines) {
    const lineMatch = rawLine.match(/^\s*\/\/\s*@([a-zA-Z0-9_-]+)(?::[a-zA-Z0-9_-]+)?\s*(.*)$/);
    if (!lineMatch) continue;
    const key = lineMatch[1].toLowerCase();
    const value = lineMatch[2].trim();
    if (!value) continue;

    switch (key) {
      case 'name':
        if (meta.name === fallbackName) meta.name = value;
        break;
      case 'namespace':
        meta.namespace = value;
        break;
      case 'version':
        meta.version = value;
        break;
      case 'description':
        if (!meta.description) meta.description = value;
        break;
      case 'author':
        meta.author = value;
        break;
      case 'icon':
      case 'iconurl':
      case 'icon64':
        if (!meta.icon) meta.icon = value;
        break;
      case 'match':
        if (!meta.matches.includes(value)) meta.matches.push(value);
        break;
      case 'include':
        if (!meta.includes.includes(value)) meta.includes.push(value);
        break;
      case 'exclude':
        if (!meta.excludes.includes(value)) meta.excludes.push(value);
        break;
      case 'run-at':
        if (value === 'document-start' || value === 'document-end' || value === 'document-idle') {
          meta.runAt = value;
        }
        break;
      case 'grant':
        if (!meta.grants.includes(value)) meta.grants.push(value);
        break;
      case 'require':
        if (!meta.requires.includes(value)) meta.requires.push(value);
        break;
    }
  }

  return meta;
}

/**
 * 根据源码与可选来源信息构建完整的 BrowserUserscript 存储对象
 * @param code 脚本文本内容
 * @param existing 已存在的脚本对象（更新时保留 ID 与创建时间）
 * @param sourceUrl 脚本安装来源 URL（可选）
 */
export function buildUserscriptRecord(
  code: string,
  existing?: Partial<BrowserUserscript>,
  sourceUrl?: string
): BrowserUserscript {
  const now = Date.now();
  const fallbackName = existing?.name || 'Untitled Script';
  const meta = parseUserscriptMetadata(code, fallbackName);

  return {
    id: existing?.id || `us_${now}_${Math.random().toString(36).slice(2, 8)}`,
    name: meta.name,
    namespace: meta.namespace,
    version: meta.version,
    description: meta.description,
    author: meta.author,
    icon: meta.icon,
    sourceUrl: sourceUrl ?? existing?.sourceUrl,
    code,
    enabled: existing?.enabled ?? true,
    matches: meta.matches,
    includes: meta.includes,
    excludes: meta.excludes,
    runAt: meta.runAt,
    grants: meta.grants,
    requires: meta.requires,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}
