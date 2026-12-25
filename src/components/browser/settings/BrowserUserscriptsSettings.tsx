/**
 * @file BrowserUserscriptsSettings.tsx
 * @description 浏览器 .user.js 油猴脚本管理：URL 安装、本地导入、代码编辑与启用控制
 */

import React, { useRef, useState } from 'react';
import { Button, Input, Surface, Switch, TextArea } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { useBrowserStore } from '@/stores/browserStore';
import { BrowserUserscript } from '@/types/browser';

const DEFAULT_SCRIPT_TEMPLATE = `// ==UserScript==
// @name         My Custom Script
// @namespace    tikclip
// @version      1.0.0
// @description  Custom userscript
// @match        https://*/*
// @run-at       document-end
// @grant        GM_addStyle
// ==/UserScript==

(function () {
  'use strict';
  // Your code here...
})();
`;

export const BrowserUserscriptsSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    settings,
    userscripts,
    updateSettings,
    saveUserscriptCode,
    installUserscriptFromUrl,
    toggleUserscript,
    removeUserscript,
  } = useBrowserStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [scriptUrlInput, setScriptUrlInput] = useState('');
  const [isInstallingUrl, setIsInstallingUrl] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [editingScriptId, setEditingScriptId] = useState<string | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editorCode, setEditorCode] = useState(DEFAULT_SCRIPT_TEMPLATE);

  const handleInstallFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scriptUrlInput.trim() || isInstallingUrl) return;
    setIsInstallingUrl(true);
    setScriptError(null);
    try {
      await installUserscriptFromUrl(scriptUrlInput.trim());
      setScriptUrlInput('');
    } catch (err) {
      setScriptError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsInstallingUrl(false);
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScriptError(null);
    try {
      const text = await file.text();
      await saveUserscriptCode(text);
    } catch (err) {
      setScriptError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenNewScript = () => {
    setEditingScriptId(null);
    setEditorCode(DEFAULT_SCRIPT_TEMPLATE);
    setIsEditorOpen(true);
  };

  const handleOpenEditScript = (script: BrowserUserscript) => {
    setEditingScriptId(script.id);
    setEditorCode(script.code);
    setIsEditorOpen(true);
  };

  const handleSaveScriptEditor = async () => {
    if (!editorCode.trim()) return;
    await saveUserscriptCode(editorCode, editingScriptId ?? undefined);
    setIsEditorOpen(false);
    setEditingScriptId(null);
  };

  return (
    <div className="space-y-4">
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-0.5 min-w-0">
            <div className="text-sm font-medium text-foreground">
              {t('browser.userscriptsTitle')}
            </div>
            <p className="text-xs text-foreground-muted">{t('browser.userscriptsDesc')}</p>
          </div>
          <Switch
            size="md"
            isSelected={settings.userscriptsEnabled}
            onChange={(checked) => updateSettings({ userscriptsEnabled: checked })}
            aria-label={t('browser.userscriptsTitle')}
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>

        <div className="px-4 py-3.5 space-y-3">
          <form onSubmit={handleInstallFromUrl} className="flex items-center gap-2">
            <Input
              value={scriptUrlInput}
              onChange={(e) => setScriptUrlInput(e.target.value)}
              placeholder={t('browser.installScriptUrlPlaceholder')}
              className="flex-1 min-w-0 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              isDisabled={!scriptUrlInput.trim() || isInstallingUrl}
            >
              {isInstallingUrl ? t('browser.installing') : t('browser.install')}
            </Button>
          </form>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".js,.user.js,text/javascript"
              onChange={handleImportFileChange}
              className="hidden"
            />
            <Button
              size="sm"
              variant="secondary"
              onPress={() => fileInputRef.current?.click()}
              className="gap-1.5"
            >
              <Icon icon="lucide:upload" className="size-3.5" aria-hidden="true" />
              <span>{t('browser.importScriptFile')}</span>
            </Button>
            <Button size="sm" variant="secondary" onPress={handleOpenNewScript} className="gap-1.5">
              <Icon icon="lucide:plus" className="size-3.5" aria-hidden="true" />
              <span>{t('browser.newScript')}</span>
            </Button>
          </div>

          {scriptError && <p className="text-xs text-danger break-all">{scriptError}</p>}

          {isEditorOpen && (
            <div className="rounded-xl border border-border bg-background/80 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-foreground">
                  {editingScriptId ? t('browser.editScript') : t('browser.newScript')}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setIsEditorOpen(false);
                      setEditingScriptId(null);
                    }}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button size="sm" variant="primary" onPress={handleSaveScriptEditor}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
              <TextArea
                value={editorCode}
                onChange={(e) => setEditorCode(e.target.value)}
                rows={11}
                className="w-full text-xs leading-relaxed"
              />
            </div>
          )}
        </div>
      </Surface>

      {/* 已安装脚本列表 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="px-4 py-3 text-sm font-medium text-foreground">
          {t('browser.installedScripts')} ({userscripts.length})
        </div>
        <div className="px-4 py-3.5">
          {userscripts.length === 0 ? (
            <p className="text-xs text-foreground-muted text-center py-6">
              {t('browser.noUserscripts')}
            </p>
          ) : (
            <div className="space-y-2">
              {userscripts.map((script) => (
                <div
                  key={script.id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-background/60 border border-border/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-foreground truncate">
                        {script.name}
                      </span>
                      {script.version && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-surface text-foreground-muted shrink-0">
                          v{script.version}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-foreground-muted truncate mt-0.5">
                      {script.description ||
                        (script.matches.length > 0 ? script.matches.join(', ') : script.runAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Switch
                      size="sm"
                      isSelected={script.enabled}
                      isDisabled={!settings.userscriptsEnabled}
                      onChange={(checked) => toggleUserscript(script.id, checked)}
                      aria-label={script.name}
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                      </Switch.Content>
                    </Switch>
                    <button
                      type="button"
                      aria-label={t('browser.editScript')}
                      onClick={() => handleOpenEditScript(script)}
                      className="size-6 rounded-md flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover cursor-pointer"
                    >
                      <Icon icon="lucide:pencil" className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('common.delete')}
                      onClick={() => removeUserscript(script.id)}
                      className="size-6 rounded-md flex items-center justify-center text-foreground-muted hover:text-danger hover:bg-danger/10 cursor-pointer"
                    >
                      <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Surface>
    </div>
  );
};
