/**
 * @file ReleaseNotesContent.tsx
 * @description 轻量级 Markdown 更新说明渲染组件（支持标题、列表、加粗、行内代码与安全外链）
 */

import React from 'react';
import { openExternalLink } from '@/stores/updaterStore';

interface ReleaseNotesContentProps {
  content: string;
}

const INLINE_TOKEN_REGEX = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;

/**
 * 解析单行文本中的行内 Markdown 语法（加粗、行内代码、HTTP(S) 链接）
 * @param text 原始单行文本
 * @returns React 节点数组
 */
function renderInlineText(text: string): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN_REGEX);

  return parts.map((part, index) => {
    if (!part) return null;

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={index}
          className="px-1 py-0.5 rounded bg-surface-secondary text-foreground text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      return (
        <button
          key={index}
          type="button"
          onClick={() => openExternalLink(href)}
          className="text-accent hover:underline cursor-pointer"
        >
          {label}
        </button>
      );
    }

    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

// 将 GitHub Release Markdown 说明渲染为结构化排版内容
export const ReleaseNotesContent: React.FC<ReleaseNotesContentProps> = ({ content }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];

  // 提交已累积的无序列表项
  const flushList = (keySuffix: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`list-${keySuffix}`} className="space-y-1 pl-3.5 list-disc marker:text-foreground-muted/60">
        {listItems}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();

    if (!line) {
      flushList(index);
      return;
    }

    const listMatch = line.match(/^[-*•]\s+(.+)$/);
    if (listMatch) {
      listItems.push(
        <li key={`item-${index}`} className="leading-relaxed">
          {renderInlineText(listMatch[1])}
        </li>
      );
      return;
    }

    flushList(index);

    if (/^(-{3,}|\*{3,})$/.test(line)) {
      blocks.push(<hr key={`hr-${index}`} className="border-border/60 my-2" />);
      return;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingClass =
        level === 1
          ? 'text-[13px] font-semibold text-foreground'
          : 'text-xs font-semibold text-foreground pt-1';
      blocks.push(
        <div key={`heading-${index}`} className={headingClass}>
          {renderInlineText(headingMatch[2])}
        </div>
      );
      return;
    }

    blocks.push(
      <p key={`p-${index}`} className="leading-relaxed">
        {renderInlineText(line)}
      </p>
    );
  });

  flushList(lines.length);

  return <div className="space-y-2 text-xs text-foreground-muted break-words">{blocks}</div>;
};
