import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type {
  Account,
  AccountScope,
  DraftInput,
  FilterMode,
  Folder,
  MessageSummary,
  ThreadSummary,
} from '../app/types';
import type { SettingsSectionId } from '../components/settings/SettingsFrame';
import { emptyDraft } from '../app/appConfig';
import { logError } from '../app/logger';
import { openUnreadInbox } from '../app/trayActions';
import {
  COMPOSER_CLOSED_EVENT,
  COMPOSER_CONTACTS_SETTINGS_EVENT,
  SETTINGS_CLOSED_EVENT,
  invoke,
  listen,
} from '../tauriBridge';
import { IPC } from '../ipc/commands';
import type { LoadMetaResult } from './useAppMetaLoader';
import type { MailboxDataController } from './useMailboxData';
import type { OpenComposerOptions } from './useComposerController';
import { errorText } from '../app/errorText';

export type UseAppTrayListenersOptions = {
  standaloneSettingsWindow: boolean;
  isModalGateActive: boolean;
  setRichComposer: Dispatch<SetStateAction<boolean>>;
  openComposer: (nextDraft?: DraftInput, options?: OpenComposerOptions) => void;
  setStatus: Dispatch<SetStateAction<string>>;
  refreshAll: () => Promise<unknown>;
  openMobileSettingsSection: (section: SettingsSectionId) => void;
  accountScope: AccountScope;
  setAccountScope: Dispatch<SetStateAction<AccountScope>>;
  mailboxRefreshRef: MutableRefObject<number>;
  loadMeta: (
    nextFolderId?: number | null,
    nextScope?: AccountScope,
    options?: { mode?: 'mailbox' | 'full' },
  ) => Promise<LoadMetaResult>;
  loadMessages: MailboxDataController['loadMessages'];
  appliedQuery: string;
  filter: FilterMode;
  enqueueManualSync: () => Promise<unknown>;
  folders: Folder[];
  resetSearch: () => void;
  setFilter: Dispatch<SetStateAction<FilterMode>>;
  setFolderId: Dispatch<SetStateAction<number | null>>;
  setActiveThread: Dispatch<SetStateAction<ThreadSummary | null>>;
  setThreadMessages: Dispatch<SetStateAction<MessageSummary[]>>;
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setSelectedMessageIds: Dispatch<SetStateAction<number[]>>;
  openMobileSettings: () => void;
};

/**
 * 注册托盘/原生命令监听（写邮件、设置、同步、未读、写信窗关闭等）。
 * 从 App.tsx 原样迁出：行为、事件名与依赖数组保持不变。
 */
export default function useAppTrayListeners({
  standaloneSettingsWindow,
  isModalGateActive,
  setRichComposer,
  openComposer,
  setStatus,
  refreshAll,
  openMobileSettingsSection,
  accountScope,
  setAccountScope,
  mailboxRefreshRef,
  loadMeta,
  loadMessages,
  appliedQuery,
  filter,
  enqueueManualSync,
  folders,
  resetSearch,
  setFilter,
  setFolderId,
  setActiveThread,
  setThreadMessages,
  setSelectedId,
  setSelectedMessageIds,
  openMobileSettings,
}: UseAppTrayListenersOptions) {
  useEffect(() => {
    if (standaloneSettingsWindow) return undefined;
    let active = true;
    const unlisteners: Array<() => void> = [];

    async function registerTrayListeners() {
      try {
        const unlistenCompose = await listen('tray://compose', () => {
          if (!active || isModalGateActive) return;
          setRichComposer(true);
          openComposer(emptyDraft);
          setStatus('已打开新邮件');
        });
        unlisteners.push(unlistenCompose);

        const unlistenComposerClosed = await listen(COMPOSER_CLOSED_EVENT, () => {
          if (!active) return;
          refreshAll().catch((error) => setStatus(errorText(error)));
        });
        unlisteners.push(unlistenComposerClosed);

        const unlistenComposerContactsSettings = await listen(COMPOSER_CONTACTS_SETTINGS_EVENT, () => {
          if (!active || isModalGateActive) return;
          openMobileSettingsSection('contacts');
        });
        unlisteners.push(unlistenComposerContactsSettings);

        const unlistenSettingsClosed = await listen(SETTINGS_CLOSED_EVENT, () => {
          if (!active) return;
          void (async () => {
            const latestAccounts = await invoke<Account[]>(IPC.ListAccounts);
            const nextScope = accountScope === 'all' || latestAccounts.some((item) => item.id === accountScope)
              ? accountScope
              : latestAccounts.find((item) => item.is_default)?.id ?? latestAccounts[0]?.id ?? 'all';
            if (nextScope !== accountScope) setAccountScope(nextScope);
            mailboxRefreshRef.current += 1;
            const refreshId = mailboxRefreshRef.current;
            const meta = await loadMeta(null, nextScope, { mode: 'full' });
            await loadMessages(
              meta.folderId,
              appliedQuery,
              filter,
              nextScope,
              refreshId,
            );
            if (active) setStatus('设置已更新');
          })().catch((error) => {
            if (active) setStatus(`设置已保存，但主界面刷新失败：${errorText(error)}`);
          });
        });
        unlisteners.push(unlistenSettingsClosed);

        const unlistenSync = await listen('tray://sync', () => {
          if (!active || isModalGateActive) return;
          enqueueManualSync().catch((error) => setStatus(errorText(error)));
        });
        unlisteners.push(unlistenSync);

        const unlistenUnread = await listen('tray://open-unread', () => {
          if (!active || isModalGateActive) return;
          // 统一导航入口：清空搜索词、恢复 folder 范围、清空线程/选择状态，
          // 再切到收件箱未读视图，确保真正加载收件箱未读结果而非残留搜索。
          openUnreadInbox({
            folders,
            resetSearch,
            setFilter,
            setFolderId,
            setActiveThread,
            setThreadMessages,
            setSelectedId,
            setSelectedMessageIds,
          });
        });
        unlisteners.push(unlistenUnread);

        const unlistenSettings = await listen('tray://settings', () => {
          if (!active || isModalGateActive) return;
          openMobileSettings();
        });
        unlisteners.push(unlistenSettings);
      } catch (error) {
        logError('Failed to register tray listeners:', error);
      }
    }

    void registerTrayListeners();

    return () => {
      active = false;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [accountScope, appliedQuery, enqueueManualSync, filter, folders, isModalGateActive, loadMessages, loadMeta, openComposer, openMobileSettings, openMobileSettingsSection, refreshAll, resetSearch, setActiveThread, setFilter, setFolderId, setRichComposer, setSelectedId, setSelectedMessageIds, setStatus, setThreadMessages, standaloneSettingsWindow]);
}
