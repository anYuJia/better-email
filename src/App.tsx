import { useAccountLoginRepair } from './components/AccountLoginRecovery';
import PaneResizer from './components/PaneResizer';
import SettingsLoadingSurface from './components/settings/SettingsLoadingSurface';
import { LazySettingsOverlay as SettingsOverlay, preloadSettingsOverlay } from './components/settings/lazySettingsOverlay';
import useOnboardingAccount, { usePendingOnboardingAccount } from './hooks/useOnboardingAccount';
import useMobileVisualViewport from './hooks/useMobileVisualViewport';
import useMailFeedback from './hooks/useMailFeedback';
import useStatusFeedback from './hooks/useStatusFeedback';
import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Sidebar from './components/Sidebar';
import AppTitlebar from './components/AppTitlebar';
import MessageListPane, { type MessageContextAction, type BulkMessageAction } from './components/MessageListPane';
import ReaderPane from './components/ReaderPane';
import MobileInboxHeader from './components/mobile/MobileInboxHeader';
import MobileBottomNav from './components/mobile/MobileBottomNav';
import MobileMailboxSheet from './components/mobile/MobileMailboxSheet';
import MobileScreenSurface from './components/mobile/MobileScreenSurface';
import { backFromMobileDestination } from './app/mobileOverlayHistory';
import useMobileNavigation from './hooks/useMobileNavigation';
import useExitPresence from './hooks/useExitPresence';
import MobileSettingsRoot from './components/mobile/MobileSettingsRoot';
import AppModals from './components/AppModals';
import AppErrorBoundary from './components/AppErrorBoundary';
import type { SettingsSectionId } from './components/settings/SettingsFrame';
import type { SettingsSearchEntry } from './components/settings/settingsNavigation';
import type { PendingSendUndo } from './components/UndoSnackbarStack';
import useAppLayout from './hooks/useAppLayout';
import { logError } from './app/logger';
import useAppShortcuts from './hooks/useAppShortcuts';
import useAccountConnectionController from './hooks/useAccountConnectionController';
import useBackgroundTaskCoordinator from './hooks/useBackgroundTaskCoordinator';
import useContactManagement from './hooks/useContactManagement';
import useRecentContactSync from './hooks/useRecentContactSync';
import useMailboxData from './hooks/useMailboxData';
import useMailboxBootstrap from './hooks/useMailboxBootstrap';
import useBulkMessageActions from './hooks/useBulkMessageActions';
import useOAuthFlow from './hooks/useOAuthFlow';
import useMailboxUndoQueue from './hooks/useMailboxUndoQueue';
import useClearMobileThreadOnExit from './hooks/useClearMobileThreadOnExit';
import useReaderActions from './hooks/useReaderActions';
import useAppGlobalEffects from './hooks/useAppGlobalEffects';
import useAppMetaLoader from './hooks/useAppMetaLoader';
import useNativePlatform from './hooks/useNativePlatform';
import useUnreadFocusSync from './hooks/useUnreadFocusSync';
import useComposerController, { type OpenComposerOptions } from './hooks/useComposerController';
import useCredentialManagement from './hooks/useCredentialManagement';
import useMessageToastQueue from './hooks/useMessageToastQueue';
import useFolderManagement from './hooks/useFolderManagement';
import useIdentityManagement from './hooks/useIdentityManagement';
import useLabelManagement from './hooks/useLabelManagement';
import useMailboxSelectionController from './hooks/useMailboxSelectionController';
import useMailboxNavigation from './hooks/useMailboxNavigation';
import { accountScopeForMailboxSearch } from './hooks/mailboxDataRequests';
import { describeMailboxSearchView } from './app/searchScopePresentation';
import useMailboxIdentityLabels from './hooks/useMailboxIdentityLabels';
import useMobileInboxSelection from './hooks/useMobileInboxSelection';
import useMailboxSearchController, { type MailboxSearchLoaders } from './hooks/useMailboxSearchController';
import useMailboxSync from './hooks/useMailboxSync';
import useRuleManagement from './hooks/useRuleManagement';
import useSnoozeController from './hooks/useSnoozeController';
import useMessageUndoActions from './hooks/useMessageUndoActions';
import useMessageSelectionControls from './hooks/useMessageSelectionControls';
import useSelectedMessageActions from './hooks/useSelectedMessageActions';
import useSingleMessageActions from './hooks/useSingleMessageActions';
import usePermanentDeleteController from './hooks/usePermanentDeleteController';
import useStorageManagement from './hooks/useStorageManagement';
import useTrashController from './hooks/useTrashController';
import useThemeMode from './hooks/useThemeMode';
import useAutoHideScrollbars from './hooks/useAutoHideScrollbars';
import useSidebarActions from './hooks/useSidebarActions';
import useReaderActionHandlers from './hooks/useReaderActionHandlers';
import useNativeSurfacePrewarm from './hooks/useNativeSurfacePrewarm';
import MessageListNotice from './components/MessageListNotice';
import useFirstMessageRowPaint from './hooks/useFirstMessageRowPaint';
import useAccountScopedSettings from './hooks/useAccountScopedSettings';
import useSettingsAccountScope from './hooks/useSettingsAccountScope';
import useComposerQueuedHandoff from './hooks/useComposerQueuedHandoff';
import {
  type NotificationPolicy,
} from './mailUtils';
import {
  COMPOSER_CLOSED_EVENT,
  COMPOSER_CONTACTS_SETTINGS_EVENT,
  SETTINGS_CLOSED_EVENT,
  invoke,
  listen,
  mockMode,
  openComposerWindow,
  openSettingsWindow,
} from './tauriBridge';
import type {
  AccountScope,
  Account,
  AccountCreateInput,
  Folder,
  Label,
  Attachment,
  MessageSummary,
  RemoteImageTrust,
  MailIdentity,
  MailStats,
  ConnectionReport,
  CredentialVerificationReport,
  ImapProbeReport,
  ImapMailboxState,
  SyncSchedulePlan,
  MailRule,
  ThreadSummary,
  OutboxItem,
  CredentialStatus,
  ProviderVerificationRecord,
  BackgroundTask,
  DraftInput,
} from './app/types';
import {
  emptyDraft,
  loadNotificationPolicy,
  loadSendUndoDelaySeconds,
  loadProviderVerifications,
  loadAccountScope,
  isDraftEmpty,
  emptyAccountCreateForm,
} from './app/appConfig';
import type {
  SendUndoDelaySeconds,
} from './app/appConfig';
import { buildMailboxContextKey } from './app/mailboxContext';
import { snapshotMessageSummaries as snapshotMessages } from './app/messageActionState';
import { buildTitlebarViewSummary } from './app/titlebarSummary';
import { openUnreadInbox } from './app/trayActions';
import {
  ComposerWindow,
  SnoozePicker,
} from './app/lazyMailSurfaces';
import DeferredSurface from './components/DeferredSurface';
import useSettingsAccountSelection from './hooks/useSettingsAccountSelection';
import useStandaloneSettingsLifecycle from './hooks/useStandaloneSettingsLifecycle';
const NARROW_SHELL_MEDIA_QUERY = '(max-width: 1040px)';

import {
  buildMailboxListStateKey,
  loadMailboxListStates,
  saveMailboxListState,
} from './app/mailboxListState';
import { accountScopeStorageKey } from './app/storageConfig';
import { IPC } from './ipc/commands';

type AppProps = {
  standaloneSettingsWindow?: boolean;
  requestedSettingsSection?: SettingsSectionId;
  requestedSettingsAccountScope?: AccountScope;
  onSettingsScopeChange?: (scope: AccountScope) => void;
  nativeSettingsCloseRequestVersion?: number;
  onStandaloneSettingsReady?: () => void;
};

export default function App({
  standaloneSettingsWindow = false,
  requestedSettingsSection = 'general',
  requestedSettingsAccountScope,
  onSettingsScopeChange,
  nativeSettingsCloseRequestVersion = 0,
  onStandaloneSettingsReady,
}: AppProps) {
  return (
    <MailboxApp
      standaloneSettingsWindow={standaloneSettingsWindow}
      requestedSettingsSection={requestedSettingsSection}
      requestedSettingsAccountScope={requestedSettingsAccountScope}
      onSettingsScopeChange={onSettingsScopeChange}
      nativeSettingsCloseRequestVersion={nativeSettingsCloseRequestVersion}
      onStandaloneSettingsReady={onStandaloneSettingsReady}
    />
  );
}

function MailboxApp({
  standaloneSettingsWindow,
  requestedSettingsSection,
  requestedSettingsAccountScope,
  onSettingsScopeChange,
  nativeSettingsCloseRequestVersion,
  onStandaloneSettingsReady,
}: AppProps & { standaloneSettingsWindow: boolean; requestedSettingsSection: SettingsSectionId }) {
  const [account, setAccount] = useState<Account | null>(null);
  const readerScrollPositions = useRef(new Map<string, number>());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountScope, setAccountScope] = useState<AccountScope>(
    () => requestedSettingsAccountScope ?? loadAccountScope(),
  );
  const { accountSourceLabels, mobileAccountScopeLabel } = useMailboxIdentityLabels({ accounts, accountScope });
  const scopedAccountId = accountScope === 'all' ? null : accountScope;
  const [accountForm, setAccountForm] = useState<Account | null>(null);
  const [newAccountForm, setNewAccountForm] = useState<AccountCreateInput>(emptyAccountCreateForm);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [stats, setStats] = useState<MailStats | null>(null);
  const [, setConnectionReport] = useState<ConnectionReport | null>(null);
  const [, setCredentialVerification] = useState<CredentialVerificationReport | null>(null);
  const [identities, setIdentities] = useState<MailIdentity[]>([]);
  const [rules, setRules] = useState<MailRule[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [credentialStatus, setCredentialStatus] = useState<CredentialStatus | null>(null);
  const [providerVerifications, setProviderVerifications] = useState<Record<string, ProviderVerificationRecord>>(loadProviderVerifications);
  const [, setImapProbe] = useState<ImapProbeReport | null>(null);
  const [imapMailboxes, setImapMailboxes] = useState<ImapMailboxState[]>([]);
  const [folderId, setFolderId] = useState<number | null>(null);
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [messageResultCount, setMessageResultCount] = useState<number | null>(null);
  useFirstMessageRowPaint(messages.length);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [selectedMessageIds, setSelectedMessageIds] = useState<number[]>([]);
  const skipNextFolderEffectLoadRef = useRef(false);
  // 导航负责的账号加载不可被 refreshMailbox 覆盖。
  const navigationScopeClaimRef = useRef<number | 'all' | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [threadMessages, setThreadMessages] = useState<MessageSummary[]>([]);
  const [isSettingsOpen, setSettingsOpen] = useState(standaloneSettingsWindow);
  const [isShortcutsOpen, setShortcutsOpen] = useState(false);
  const [narrowView, setNarrowView] = useState<'sidebar' | 'list' | 'reader'>('list');
  const { nativePlatform, nativePlatformResolved } = useNativePlatform();
  const [isViewportMobile, setIsViewportMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches,
  );
  const themeMode = useThemeMode();
  useAutoHideScrollbars();
  const [activeSettingsSection, setActiveSettingsSection] = useState<SettingsSectionId>(requestedSettingsSection);
  const [initialSettingsSearchTarget, setInitialSettingsSearchTarget] = useState<SettingsSearchEntry | null>(null);
  const [status, setStatus] = useState('本地原型已就绪');
  const { toasts: messageToasts, showToast: showMessageToast } = useMessageToastQueue();
  const [composerSendProgress, setComposerSendProgress] = useState<number | null>(null);
  const [composerSendProgressMessage, setComposerSendProgressMessage] = useState<string | null>(null);
  const [composerAttachmentProgress, setComposerAttachmentProgress] = useState<number | null>(null);
  const [initialAccountListLoaded, setInitialAccountListLoaded] = useState(false);
  const [isAccountLoginProvisioning, setAccountLoginProvisioning] = useState(false);
  const completedOnboardingAccountIdsRef = useRef<Set<number>>(new Set());
  const needsAccountLogin = initialAccountListLoaded && accounts.length === 0;
  const isAccountLoginActive = needsAccountLogin || isAccountLoginProvisioning;
  const pendingOnboardingAccount = usePendingOnboardingAccount(
    account, standaloneSettingsWindow, completedOnboardingAccountIdsRef,
  );
  // 登录遮罩或首次引导期间，应用整体进入门禁状态：
  // 快捷键、托盘命令、写邮件、切换账号、设置都不能穿透。
  const isModalGateActive = isAccountLoginActive || Boolean(pendingOnboardingAccount);
  const isMobileApp = nativePlatform === 'android'
    || nativePlatform === 'ios'
    || (nativePlatform === 'web' && isViewportMobile);
  useMobileVisualViewport(isMobileApp);
  const useNativeComposerWindow = !mockMode && nativePlatform === 'desktop';
  const useNativeSettingsWindow = !mockMode
    && nativePlatform === 'desktop'
    && !standaloneSettingsWindow;

  const {
    onComposeIntent: handleComposeIntent,
    onSettingsIntent: handleSettingsIntent,
    onSettingsPressIntent: handleSettingsPressIntent,
  } = useNativeSurfacePrewarm({
    useNativeComposerWindow,
    useNativeSettingsWindow,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const media = window.matchMedia('(max-width: 720px)');
    const update = () => setIsViewportMobile(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  const { mobileScreen, setMobileScreen, mobileSearchOpen, navigateMobileScreen, backMobileScreen, openMobileSearch, closeMobileSearch } = useMobileNavigation({
    isMobileApp, isSettingsOpen, activeSettingsSection, setActiveSettingsSection, setSettingsOpen,
  });
  useClearMobileThreadOnExit({ isMobileApp, mobileScreen, setActiveThread, setThreadMessages });

  useEffect(() => {
    if (isMobileApp && isSettingsOpen && mobileScreen !== 'settings') {
      setMobileScreen('settings');
    }
  }, [isMobileApp, isSettingsOpen, mobileScreen]);

  const mailboxRefreshRef = useRef(0);
  // 单封/批量操作与撤销共享世代：撤销会立即作废仍在途的旧刷新提交。
  const messageActionEpochRef = useRef(0);
  const searchLoadersRef = useRef<MailboxSearchLoaders | null>(null);
  const {
    queryDraft,
    appliedQuery,
    searchScope,
    filter,
    setFilter,
    listMode,
    listSort,
    setListSort,
    savedSearches,
    savedSearchName,
    setSavedSearchName,
    messageLimit,
    setMessageLimit,
    hasMoreMessages,
    setHasMoreMessages,
    loadMoreStatus,
    loadAllMessages,
    searchInputRef,
    runSearch,
    loadMoreMessages,
    runSavedSearch,
    saveCurrentSearch,
    deleteSavedSearch,
    resetSearch,
    handleQueryChange,
    handleSearchScopeChange,
    handleClearSearchAndFilter,
    handleClearSearch,
    onExpandSearch,
    handleApplySearchShortcut,
    handleShowMessages: showMessagesMode,
    handleShowThreads: showThreadsMode,
  } = useMailboxSearchController({
    account,
    accountScope,
    folderId,
    folders,
    imapMailboxes,
    messages,
    mailboxRefreshRef,
    loadersRef: searchLoadersRef,
    setActiveThread,
    setThreadMessages,
    setSelectedMessageIds,
    setStatus,
  });
  const searchAccountEmail = account?.email ?? null;
  const { currentViewLabel, searchResultScope, searchingAllAccounts, showAccountSource } = describeMailboxSearchView(
    searchScope, searchAccountEmail, accountScope, appliedQuery, folders.find(({ id }) => id === folderId)?.name,
  );
  const [isSelectingAllMessages, setIsSelectingAllMessages] = useState(false);
  const [, setBackgroundSyncStatus] = useState('后台同步待机');
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTask[]>([]);
  const [, setSyncSchedulePlan] = useState<SyncSchedulePlan | null>(null);
  const [remoteImageTrusts, setRemoteImageTrusts] = useState<RemoteImageTrust[]>([]);
  const [, setLastNewMailNotice] = useState<string | null>(null);
  const [, setNotificationStatus] = useState('系统提醒未检查');
  const [, setAppBadgeStatus] = useState('应用角标未同步');
  const [notificationPolicy, setNotificationPolicy] = useState<NotificationPolicy>(loadNotificationPolicy);
  const [sendUndoDelaySeconds, setSendUndoDelaySeconds] = useState<SendUndoDelaySeconds>(loadSendUndoDelaySeconds);
  const {
    setContacts,
    editingContactId,
    setEditingContactId,
    contactEditName,
    setContactEditName,
    contactEditAliases,
    setContactEditAliases,
    contactForm,
    setContactForm,
    contactFormAliases,
    setContactFormAliases,
    contactTransferBusy,
    managedContacts,
    filteredContacts,
    contactQuery,
    setContactQuery,
    startEditContact,
    createManagedContact,
    saveContactOverride,
    toggleContactVip,
    deleteManagedContact,
    exportContactsVcard,
    refreshManagedContacts,
    confirmDeleteContact: contactToDeleteFromHook,
    setConfirmDeleteContact: setContactToDeleteFromHook,
  } = useContactManagement({ setStatus, setNotificationPolicy, accountId: scopedAccountId });
  const {
    scanBusy: contactScanBusy,
    scanRecentContacts,
  } = useRecentContactSync({
    accountsLength: accounts.length,
    accountId: scopedAccountId,
    initialAccountListLoaded,
    gateActive: isAccountLoginActive || standaloneSettingsWindow,
    onboardingActive: Boolean(pendingOnboardingAccount),
    refreshContacts: refreshManagedContacts,
    setStatus,
    showToast: showMessageToast,
  });
  const {
    oauthClientId,
    setOauthClientId,
    oauthClientSecret,
    setOauthClientSecret,
    oauthRedirectUri,
    setOauthRedirectUri,
    oauthReport,
    oauthSessions,
    setOauthSessions,
    oauthCallbackState,
    setOauthCallbackState,
    oauthCallbackCode,
    setOauthCallbackCode,
    oauthCallbackReport,
    oauthExchangeReport,
    oauthRefreshReport,
    startOAuth2Pkce,
    completeOAuth2Callback,
    waitForOAuth2Callback,
    exchangeOAuth2Token,
    refreshOAuth2Token,
  } = useOAuthFlow({ accountForm, setStatus });
  const {
    appLayout,
    isSidebarCollapsed,
    toggleSidebarCollapse,
    beginLayoutResize,
    beginLayoutMouseResize,
    moveLayoutResize,
    moveLayoutMouseResize,
    endLayoutResize,
    endLayoutMouseResize,
    adjustAppLayout,
    resetAppLayoutPane,
  } = useAppLayout();
  const {
    undoAction,
    clearUndoAction,
    consumeUndoAction,
    retryUndoAction,
    queueUndoAction,
  } = useMailboxUndoQueue({ accountScope, folderId, mailboxRefreshRef });
  const [pendingSendUndo, setPendingSendUndo] = useState<PendingSendUndo | null>(null);
  useComposerQueuedHandoff(!standaloneSettingsWindow, setOutbox, setPendingSendUndo, setStatus);
  const {
    loadMeta,
    releaseDueSnoozedMessages,
    refreshUnreadIndicators,
    maybeRunBenchmarkSync,
  } = useAppMetaLoader({
    currentAccount: account,
    folderId,
    accountScope,
    mailboxRefreshRef,
    completedOnboardingAccountIdsRef,
    setAccounts,
    setAccount,
    setAccountForm,
    setFolders,
    setLabels,
    setStats,
    setIdentities,
    setOutbox,
    setBackgroundTasks,
    setSyncSchedulePlan,
    setRemoteImageTrusts,
    setImapMailboxes,
    setContacts,
    setRules,
    setOauthSessions,
    setFolderId,
    setStatus,
    setAppBadgeStatus,
    onAccountListLoaded: () => setInitialAccountListLoaded(true),
  });
  const mailboxContextKey = useMemo(
    () => buildMailboxContextKey({ accountScope, folderId, query: appliedQuery, filter }),
    [accountScope, folderId, appliedQuery, filter],
  );
  const {
    selectedId,
    setSelectedId,
    readerSelectedDetail,
    readerDisplayedId,
    readerSelectionRevision,
    explicitlySelectedMessageId,
    detailLoadState,
    retrySelectedDetail,
    selected,
    selectedDetail,
    setSelectedDetail,
    selectedSenderDomain,
    selectedSenderTrusted,
    selectMessageForReading,
    patchSelectedDetailMetadata,
    invalidateSelectedDetail,
    clearSelectedDetailIf,
    rememberManualReadState,
    markMessageReadAfterReading,
    updateDetailCache,
    attachmentsLoaded,
    bodyFetchFailedRef,
    bodyFetchInFlightRef,
    bodyFetchState,
    markBodyFetchStarted,
    markBodyFetchSucceeded,
    markBodyFetchFailed,
  } = useMailboxSelectionController({
    messages,
    threadMessages,
    threads,
    activeThread,
    folders,
    stats,
    mailboxContextKey,
    remoteImageTrusts,
    setMessages,
    setThreadMessages,
    setThreads,
    setActiveThread,
    setStats,
    setFolders,
    setAttachments,
    setStatus,
  });
  const {
    loadMessages,
    loadMessagesWithVisibleFallback,
    loadThreads,
    refreshMailbox,
    mailboxView,
    retryMailbox,
  } = useMailboxData({
    accountScope,
    currentAccountId: account?.id ?? null,
    folderId,
    searchScope,
    query: appliedQuery,
    filter,
    listMode,
    listSort,
    folders,
    imapMailboxes,
    messages,
    setMessages,
    setMessageCount: setMessageResultCount,
    setThreads,
    setMessageLimit,
    setHasMoreMessages,
    setSelectedId,
    setSelectedMessageIds,
    setFilter,
    setStatus,
    mailboxRefreshRef,
    loadMeta,
    maybeRunBenchmarkSync: () => maybeRunBenchmarkSync(runSyncDryRun),
  });
  const mailboxListStateKey = useMemo(
    () => buildMailboxListStateKey({
      accountScope,
      folderId,
      query: appliedQuery,
      filter,
      searchScope,
      listSort,
    }),
    [accountScope, folderId, appliedQuery, filter, searchScope, listSort],
  );
  useAppGlobalEffects({
    notificationPolicy,
    sendUndoDelaySeconds,
    providerVerifications,
    folderId,
    mailboxListStateKey,
    messageLimit,
  });
  const {
    enqueueBackgroundTask,
    enqueueManualSync,
    enqueueManualSyncAndWait,
    enqueueAccountInitialSync,
  } = useBackgroundTaskCoordinator({
    automaticProcessingEnabled: !standaloneSettingsWindow,
    account,
    accountScope,
    mailboxRefreshRef,
    folderId,
    query: appliedQuery,
    filter,
    messages,
    outbox,
    notificationPolicy,
    setOutbox,
    setBackgroundTasks,
    setBackgroundSyncStatus,
    setSyncSchedulePlan,
    setLastNewMailNotice,
    setNotificationStatus,
    setPendingSendUndo,
    setStatus,
    showToast: showMessageToast,
    loadMeta,
    loadMessages,
    releaseDueSnoozedMessages,
  });
  const {
    isDirty: accountSettingsDirty,
    authTypeChanged,
    authTypeChangeNotice,
    accountSettingsSaving,
    saveAndVerifyRunning,
    resetSaveAndVerifyReport,
    saveSettings,
    saveAndVerify,
    createNewAccount,
    removeCurrentAccount,
    setDefaultAccount,
    applyProviderPreset,
    applyNewAccountPreset,
    testConnection,
    connectionTestRunning,
    connectionTestFeedback,
    verifyAccountCredentials,
    mapImapMailbox,
    createAndMapImapMailbox,
    runSyncDryRun,
    syncImapHistoryPage,
  } = useAccountConnectionController({
    accounts,
    accountForm,
    newAccountForm,
    providerVerifications,
    folderId,
    query: appliedQuery,
    filter,
    setAccount,
    setAccounts,
    setAccountScope,
    setAccountForm,
    setNewAccountForm,
    setFolderId,
    setFolders,
    setMessages,
    setSelectedId,
    setAttachments,
    setSettingsOpen,
    setProviderVerifications,
    setConnectionReport,
    setCredentialVerification,
    setCredentialStatus,
    setImapProbe,
    setImapMailboxes,
    setStatus,
    onAccountCreated: (created) => {
      enqueueAccountInitialSync(created.id).catch((error) => {
        setStatus(`首次同步入队失败：${String(error)}，可在侧边栏手动同步`);
      });
    },
    loadMeta,
    loadMessages,
  });
  searchLoadersRef.current = {
    loadMessagesWithVisibleFallback,
    loadMessages,
    loadThreads,
    loadMeta,
    syncImapHistoryPage,
  };
  const {
    scrollSettingsSection,
    openSettingsHome,
    focusMailboxRole,
    scopeRevision,
    folderRevision,
    currentFolderAccountId,
    visibleFolderIdForRole,
    openThread, loadThreadMessages, threadReaderProps,
    invalidateThreadRequest,
    changeAccountScope,
    selectFolder,
  } = useMailboxNavigation({
    account,
    accounts,
    accountScope,
    threadAccountScope: accountScopeForMailboxSearch(accountScope, account?.id ?? null, searchScope, appliedQuery),
    folderId,
    folders,
    mailboxRefreshRef,
    skipNextFolderEffectLoadRef,
    resetSearch,
    loadMeta,
    loadMessagesWithVisibleFallback,
    setActiveSettingsSection,
    setActiveThread,
    setAccountScope,
    setAttachments,
    setFolderId,
    setMessages,
    setSelectedId,
    setSelectedMessageIds,
    setSettingsOpen,
    setStatus,
    setThreadMessages,
    navigationScopeClaimRef,
  });

  const handleShowMessages = useCallback(() => {
    invalidateThreadRequest();
    showMessagesMode();
  }, [invalidateThreadRequest, showMessagesMode]);
  const handleShowThreads = useCallback(() => {
    invalidateThreadRequest();
    showThreadsMode();
  }, [invalidateThreadRequest, showThreadsMode]);
  useEffect(() => invalidateThreadRequest(), [listMode, invalidateThreadRequest]);

  const openDesktopSettingsWindow = useCallback((section: SettingsSectionId = 'general') => {
    setStatus('正在打开设置窗口…');
    void openSettingsWindow({ section, accountScope })
      .then(() => setStatus('设置窗口已就绪'))
      .catch((error) => setStatus(`无法打开独立设置窗口：${String(error)}`));
  }, [accountScope]);

  const openMobileSettings = useCallback(() => {
    if (!useNativeSettingsWindow) preloadSettingsOverlay();
    if (isMobileApp) {
      navigateMobileScreen('settings');
      return;
    }
    if (useNativeSettingsWindow) {
      openDesktopSettingsWindow('general');
      return;
    }
    openSettingsHome();
  }, [isMobileApp, navigateMobileScreen, openDesktopSettingsWindow, openSettingsHome, useNativeSettingsWindow]);

  const openMobileSettingsSection = useCallback((section: SettingsSectionId) => {
    setInitialSettingsSearchTarget(null);
    if (!useNativeSettingsWindow) preloadSettingsOverlay(section);
    if (useNativeSettingsWindow) {
      openDesktopSettingsWindow(section);
      return;
    }
    if (isMobileApp && window.history.state?.betterEmailSettingsSection !== section) {
      const currentState = window.history.state ?? {};
      const enteringFromSettingsPage = typeof currentState.betterEmailSettingsSection === 'string';
      if (enteringFromSettingsPage) {
        window.history.replaceState(
          { ...currentState, betterEmailSettingsDirection: 'backward' },
          '',
        );
      }
      const { betterEmailSearch: _search, ...baseState } = window.history.state ?? {};
      window.history.pushState(
        {
          ...baseState,
          betterEmailScreen: 'settings',
          betterEmailSettingsSection: section,
          betterEmailSettingsDirection: enteringFromSettingsPage ? 'forward' : 'none',
        },
        '',
      );
    }
    setActiveSettingsSection(section);
    setSettingsOpen(true);
    if (!isSettingsOpen) loadMeta(folderId, accountScope, { mode: 'full' }).catch((error) => setStatus(String(error)));
  }, [accountScope, folderId, isMobileApp, isSettingsOpen, loadMeta, openDesktopSettingsWindow, setStatus, setInitialSettingsSearchTarget, useNativeSettingsWindow]);

  const openMobileSettingsSearchResult = useCallback((section: SettingsSectionId, target?: SettingsSearchEntry) => {
    openMobileSettingsSection(section);
    setInitialSettingsSearchTarget(target ?? null);
  }, [openMobileSettingsSection]);

  const closeSettingsSurface = useCallback(() => {
    setInitialSettingsSearchTarget(null);
    resetSaveAndVerifyReport();
    if (isMobileApp && window.history.state?.betterEmailSettingsSection) {
      backFromMobileDestination();
      return;
    }
    setSettingsOpen(false);
    if (isMobileApp) setMobileScreen('settings');
  }, [isMobileApp, resetSaveAndVerifyReport]);

  useStandaloneSettingsLifecycle({
    standalone: standaloneSettingsWindow,
    isOpen: isSettingsOpen,
    requestedSection: requestedSettingsSection,
    folderId,
    accountScope,
    loadMeta,
    setSection: setActiveSettingsSection,
    setStatus,
  });

  useMailboxBootstrap({
    enabled: !standaloneSettingsWindow,
    accountScope,
    scopeRevision,
    folderRevision,
    folderId,
    appliedQuery,
    filter,
    listSort,
    mailboxListStateKey,
    mailboxRefreshRef,
    navigationScopeClaimRef,
    skipNextFolderEffectLoadRef,
    refreshMailbox,
    loadMessages,
    setAccountScope,
    setStatus,
  });

  useEffect(() => {
    window.localStorage.setItem(accountScopeStorageKey, String(accountScope));
  }, [accountScope]);

  // 焦点监听：只在挂载与账号 scope 切换时订阅，聚焦时刷新未读角标/托盘。
  // refreshUnreadIndicators 是稳定 useCallback，任何无关渲染都不会重新订阅或触发 GetStats。
  useUnreadFocusSync(refreshUnreadIndicators, accountScope, !standaloneSettingsWindow);

  const messageListSummary = `${threads.length} 个会话`;
  const visibleListSummary = messageResultCount !== null
    ? `${messageResultCount} 封`
    : hasMoreMessages
      ? `${messages.length}+ 封`
      : `${messages.length} 封`;
  const titlebarViewSummary = buildTitlebarViewSummary(
    listMode,
    stats,
    threads.length,
    messageResultCount,
  ) ?? (listMode === 'messages' ? visibleListSummary : undefined);
  const visibleMailboxListKey = mailboxView.committedKey ?? mailboxListStateKey;
  const mailboxListScrollTop = useMemo(
    () => Math.max(0, loadMailboxListStates()[visibleMailboxListKey]?.scrollTop ?? 0),
    [visibleMailboxListKey],
  );
  const handleMailboxListScrollTopChange = useCallback((scrollTop: number) => {
    saveMailboxListState(visibleMailboxListKey, { scrollTop });
  }, [visibleMailboxListKey]);
  const activeThreadSelected = readerSelectedDetail;
  const selectedHasRemoteImageWarning = Boolean(
    readerSelectedDetail?.security_warnings.some((warning) => warning.includes('远程图片')),
  ) && !selectedSenderTrusted;
  const selectedAccount = useMemo(
    () => accounts.find((item) => item.id === readerSelectedDetail?.account_id) ?? null,
    [accounts, readerSelectedDetail?.account_id],
  );
  const selectedSenderIsExternal = useMemo(() => {
    const accountDomain = (selectedAccount?.email.split('@')[1] ?? '').trim().toLowerCase();
    const senderDomainValue = selectedSenderDomain.trim().toLowerCase();
    return Boolean(accountDomain && senderDomainValue && senderDomainValue !== accountDomain);
  }, [selectedAccount?.email, selectedSenderDomain]);
  const selectedExternalBlocked = Boolean(
    selectedAccount?.block_external_mailboxes && selectedSenderIsExternal,
  );
  const selectedWarnExternalSender = Boolean(
    selectedAccount?.warn_external_senders && selectedSenderIsExternal && !selectedExternalBlocked,
  );
  const selectedInterceptsHttps = selectedAccount?.intercept_https_links !== false;

  const {
    fetchSelectedBody,
    renderSelectedWithRemoteImagePolicy,
    allowRemoteImagesForSelectedOnce,
    trustRemoteImagesForSelected,
    blockSelectedSender,
    downloadAttachment,
    openAttachment,
    refreshMessageAttachments,
    saveAttachmentAs,
    exportSelectedMessage,
  } = useReaderActions({
    selected,
    selectedDetail,
    setSelectedDetail,
    onUpdateCache: updateDetailCache,
    activeThread,
    folderId,
    setMessages,
    setThreadMessages,
    setAttachments,
    setRemoteImageTrusts,
    setRules,
    setSelectedId,
    setStatus,
    visibleFolderIdForRole,
    loadMeta: (fid) => loadMeta(fid, accountScope, { mode: 'mailbox' }),
    loadMessages: (fid) => loadMessages(fid),
    bodyFetchFailedRef,
    bodyFetchInFlightRef,
    onBodyFetchStart: markBodyFetchStarted,
    onBodyFetchSuccess: markBodyFetchSucceeded,
    onBodyFetchError: markBodyFetchFailed,
  });

  useEffect(() => {
    if (!isSettingsOpen || activeSettingsSection !== 'backup') return;
    refreshStorageUsage(false).catch((error) => setStatus(String(error)));
    refreshAppSettings().catch((error) => setStatus(String(error)));
  }, [isSettingsOpen, activeSettingsSection]);

  const {
    isRefreshing,
    refreshNotice,
    refreshAll,
  } = useMailboxSync({
    folderId,
    accountScope,
    searchScope,
    query: appliedQuery,
    filter,
    messageLimit,
    mailboxListStateKey,
    activeThread,
    mailboxRefreshRef,
    loadMeta: (nextFolderId, nextScope, options) => loadMeta(nextFolderId, nextScope, options),
    loadMessagesWithVisibleFallback,
    openThread,
    setStatus,
  });

  const isBackgroundSyncRunning = backgroundTasks.some((task) => (
    task.kind === 'sync' && (task.status === 'queued' || task.status === 'running')
  ));

  const openExternalComposer = useCallback((nextDraft?: DraftInput, options: OpenComposerOptions = {}) => {
    setStatus('正在打开写信窗口…');
    void openComposerWindow({
      draft: nextDraft,
      ...options,
    })
      .then(() => setStatus('写信窗口已就绪'))
      .catch((error) => {
        setStatus(`无法打开独立写信窗口：${String(error)}`);
      });
  }, []);

  const {
    draft,
    setDraft,
    editorFlushRef,
    getDraftSnapshot,
    quickReplyBody,
    readerReplyRef,
    quickReplyComposerActive,
    setQuickReplyBody,
    quickReplySaveError,
    quickReplySendIssue,
    retryQuickReplySave,
    isSubmitting,
    isRichComposer,
    setRichComposer,
    composeTemplates,
    templateName,
    setTemplateName,
    composerAutosave,
    isComposerOpen,
    isComposerMinimized,
    setComposerMinimized,
    composerFocusRequest,
    isComposerDropActive,
    attachmentImports,
    isImportingAttachments,
    retryAttachmentImport,
    dismissAttachmentImport,
    sendIssue,
    composerCloseConfirmOpen,
    setComposerCloseConfirmOpen,
    openComposer,
    closeComposer,
    forceCloseComposer,
    clearComposerAutosave,
    retryComposerAutosave,
    insertSignatureIntoDraft,
    applyComposeTemplate,
    saveDraftAsTemplate,
    deleteComposeTemplate,
    pickDraftAttachments,
    buildInlineImageAttachments,
    addInlineImages,
    handleComposerAttachmentDrop,
    handleComposerAttachmentPaste,
    handleComposerAttachmentDragOver,
    handleComposerAttachmentDragEnter,
    handleComposerAttachmentDragLeave,
    removeDraftAttachment,
    addContactsToDraft,
    composeFromMessage,
    editDraftMessage,
    saveDraft,
    requestSend,
    confirmSendRisk,
    sendRiskConfirm,
    setSendRiskConfirm,
    crossAccountRisks,
    sendQuickReply,
    queueDraft,
    cancelOutboxItem,
    undoPendingSend,
    composeToContact,
  } = useComposerController({
    account,
    accounts,
    identities,
    selectedId,
    quickReplyAccountId: selected?.account_id ?? null,
    pendingSendUndo,
    sendUndoDelaySeconds,
    setOutbox,
    setPendingSendUndo,
    setSelectedId,
    setStatus,
    showToast: showMessageToast,
    loadMeta: (nextFolderId?: number | null) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    refreshAll,
    refreshContacts: refreshManagedContacts,
    focusMailboxRole,
    openExternalComposer: useNativeComposerWindow ? openExternalComposer : undefined,
    setSendProgress: setComposerSendProgress,
    setSendProgressMessage: setComposerSendProgressMessage,
    setAttachmentProgress: setComposerAttachmentProgress,
  });
  const composerPresent = useExitPresence(isComposerOpen);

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
          refreshAll().catch((error) => setStatus(String(error)));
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
            if (active) setStatus(`设置已保存，但主界面刷新失败：${String(error)}`);
          });
        });
        unlisteners.push(unlistenSettingsClosed);

        const unlistenSync = await listen('tray://sync', () => {
          if (!active || isModalGateActive) return;
          enqueueManualSync().catch((error) => setStatus(String(error)));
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

  const {
    toggleGroup,
    groupSyncBusy,
    selectDateRange,
    selectedMessages,
    clearSelection,
    isAllMessagesSelected,
    toggleMessageSelection,
    toggleAllMessages,
  } = useMessageSelectionControls(
    messages,
    setSelectedMessageIds,
    setStatus,
    loadAllMessages,
    mailboxRefreshRef,
    selectedMessageIds,
    mailboxListStateKey,
    setIsSelectingAllMessages,
  );
  const { mobileSelectionMode, headerSelectionProps, listSelectionProps, selectionShortcutsProps } = useMobileInboxSelection({
    isMobileApp, mobileScreen, mobileSearchOpen, listMode, mailboxUnavailable: mailboxView.unavailable,
    mailboxListStateKey, selectedMessageIds, messageCount: messages.length, clearSelection,
  });

  const {
    snoozeTarget,
    setSnoozeTarget,
    requestSnooze,
    confirmSnooze,
    snoozeSelected,
  } = useSnoozeController({
    selected,
    selectedId,
    threadMessages,
    snapshotMessages,
    setSelectedId,
    setSelectedMessageIds,
    setActiveThread,
    setThreadMessages,
    setStatus,
    clearSelectedDetailIf,
    invalidateSelectedDetail,
    refreshAll,
    queueUndoAction,
  });

  const {
    confirmPermanentlyDelete,
    deleteRefreshError,
    retryDeleteRefresh,
    setConfirmPermanentlyDelete,
    requestPermanentlyDeleteMessages,
    handlePermanentlyDelete,
    permanentlyDeleteMessageConfirmed,
  } = usePermanentDeleteController({
    mailboxContextKey: `${accountScope}:${folderId}`,
    selected,
    messages,
    threadMessages,
    folderId,
    loadMeta: (nextFolderId) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    loadMessages,
    setSelectedId,
    setSelectedMessageIds,
    setActiveThread,
    setThreadMessages,
    setStatus,
    clearSelectedDetailIf,
  });

  const {
    bulkActionIssue,
    bulkActionProgress,
    retryBulkAction,
    refreshBulkResult,
    dismissBulkActionIssue,
    runBulkAction,
    runThreadAction,
    moveSelectedMessagesToFolder,
    moveThreadToFolder,
    toggleBulkLabel,
    toggleThreadLabel,
    toggleThreadMuted,
  } = useBulkMessageActions({
    viewKey: mailboxListStateKey,
    navigationGeneration: mailboxRefreshRef,
    folders,
    selectedMessages,
    refreshAll,
    setActiveThread,
    setSelectedMessageIds,
    setStatus,
    onRequestPermanentDelete: requestPermanentlyDeleteMessages,
    snapshotMessages,
    queueUndoAction,
    onReadStateChange: rememberManualReadState,
  });
  const visibleBulkIssue = (!isMobileApp || mobileScreen === 'mail')
    && !isComposerOpen && !isSettingsOpen && !mailboxView.unavailable ? bulkActionIssue : null;
  useStatusFeedback(status, showMessageToast, {
    visible: isComposerOpen && !isComposerMinimized, sendIssue, imports: attachmentImports,
  }, visibleBulkIssue ?? (selected && !quickReplyComposerActive && !isSettingsOpen && (!isMobileApp || mobileScreen === 'reader')
    ? quickReplySendIssue?.message : null));
  const {
    restoreUndoAction,
    moveMessagesToFolderByIds,
  } = useMessageUndoActions({
    folders,
    messages,
    onReadStateChange: rememberManualReadState,
    folderId,
    refreshAll,
    loadMeta: (nextFolderId) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    loadMessages: (nextFolderId, refreshId) => loadMessages(
      nextFolderId,
      undefined,
      undefined,
      accountScope,
      refreshId ?? mailboxRefreshRef.current,
    ),
    setSelectedMessageIds,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    consumeUndoAction,
    retryUndoAction,
    visibleFolderIdForRole,
    accountScope,
    mailboxRefreshRef,
    actionEpochRef: messageActionEpochRef,
  });
  const {
    runMessageAction,
    moveMessageToFolder,
    toggleMessageLabel,
    toggleRead,
    toggleStar,
  } = useSingleMessageActions({
    folders,
    selected,
    refreshAll,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    onReadStateChange: rememberManualReadState,
    clearSelectedDetailIf,
    patchSelectedDetailMetadata,
    onRequestSnooze: requestSnooze,
    onRequestPermanentDelete: requestPermanentlyDeleteMessages,
    actionEpochRef: messageActionEpochRef,
  });
  const {
    moveSelected,
    moveSelectedToFolder,
    markSelectedAsSpam,
    markSelectedNotSpam,
    restoreSelectedFromTrash,
    unsnoozeSelected,
    toggleLabel,
  } = useSelectedMessageActions({
    selected,
    messages,
    folderId,
    refreshAll,
    loadMeta: (nextFolderId) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    loadMessages,
    setSelectedId,
    setStatus,
    snapshotMessages,
    queueUndoAction,
    clearSelectedDetailIf,
    patchSelectedDetailMetadata,
    actionEpochRef: messageActionEpochRef,
    inThreadView: Boolean(activeThread),
  });

  const {
    confirmDeleteLabel,
    setConfirmDeleteLabel,
    handleCreateLabel,
    handleUpdateLabel,
    handleDeleteLabelConfirmed,
    handleDeleteLabel,
  } = useLabelManagement({ labels, setLabels, setStatus });
  const {
    customFolderName,
    setCustomFolderName,
    renamingFolderId,
    setRenamingFolderId,
    renamingFolderName,
    setRenamingFolderName,
    confirmDeleteFolder,
    setConfirmDeleteFolder,
    createCustomFolder,
    startRenameCustomFolder,
    renameCustomFolder,
    deleteCustomFolderConfirmed,
    deleteCustomFolder,
    markFolderRead,
  } = useFolderManagement({
    folderId,
    currentFolderAccountId,
    visibleFolderIdForRole,
    loadMeta: (nextFolderId) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    loadMessages,
    refreshAll,
    setStatus,
  });
  const {
    confirmEmptyTrashState,
    setConfirmEmptyTrashState,
    emptyCurrentTrash,
    emptyCurrentTrashConfirmed,
  } = useTrashController({
    accounts,
    accountScope,
    setStatus,
    refreshAll,
  });
  const {
    identityForm,
    setIdentityForm,
    confirmDeleteIdentity,
    setConfirmDeleteIdentity,
    saveIdentity,
    editIdentity,
    deleteIdentityConfirmed,
    deleteIdentity,
  } = useIdentityManagement({
    accountForm,
    identities,
    setIdentities,
    setStatus,
  });
  const {
    ruleForm,
    setRuleForm,
    ruleBuilderField,
    ruleBuilderNeedle,
    editingRuleId,
    confirmDeleteRule,
    setConfirmDeleteRule,
    saveRule,
    toggleRule,
    editRule,
    removeRuleConfirmed,
    removeRule,
    updateRuleConditionField,
    updateRuleConditionValue,
    toggleRuleAction,
    updateRuleLabelAction,
  } = useRuleManagement({ rules, setRules, setStatus, accountId: scopedAccountId });
  const {
    credentialSecret,
    credentialBusy,
    setCredentialSecret,
    storeAndVerifyCredential,
    deleteCredential,
  } = useCredentialManagement({
    account: accountForm,
    credentialStatus,
    setCredentialStatus,
    setCredentialVerification,
    setStatus,
    verifyAccountCredentials,
  });
  const selectSettingsAccount = useSettingsAccountSelection({
    setAccountForm,
    setIdentityForm,
    setCredentialSecret,
    setCredentialStatus,
    setCredentialVerification,
    setRemoteImageTrusts,
    setIdentities,
    setFolders,
    setStatus,
  });
  const accountScopedPreferences = useAccountScopedSettings({
    accountScope,
    accounts,
    setAccount,
    setAccounts,
    setAccountForm,
    setStatus,
  });
  const {
    localBackupSummary,
    storageUsage,
    storageBusy,
    appSettings,
    downloadDirBusy,
    downloadDirError,
    exportLocalBackup,
    importLocalBackup,
    refreshStorageUsage,
    clearAttachmentCache,
    refreshAppSettings,
    pickDownloadDir,
    resetDownloadDir,
  } = useStorageManagement({
    selected,
    setAttachments,
    loadMeta: (nextFolderId) => loadMeta(nextFolderId, accountScope, { mode: 'mailbox' }),
    loadMessages,
    setStatus,
  });

  async function deleteRemoteImageTrust(trust: RemoteImageTrust) {
    await invoke(IPC.DeleteRemoteImageTrust, { trustId: trust.id });
    setRemoteImageTrusts((current) => current.filter((item) => item.id !== trust.id));
    if (selected?.account_id === trust.account_id) {
      await renderSelectedWithRemoteImagePolicy(selected.id);
    }
    setStatus(`已移除远程图片信任：${trust.value}`);
  }

  useAppShortcuts({
    ...selectionShortcutsProps,
    searchInputRef,
    messages: mailboxView.unavailable ? [] : messages,
    selected: mailboxView.unavailable ? null : selected,
    selectedId,
    selectedMessages: mailboxView.unavailable ? [] : selectedMessages,
    selectedMessageIds: mailboxView.unavailable ? [] : selectedMessageIds,
    listMode,
    undoAction,
    isComposerOpen,
    isComposerMinimized,
    isComposerModal: isMobileApp,
    isSettingsOpen,
    isShortcutsOpen,
    isAccountLoginRequired: isModalGateActive,
    closeOverlays: () => {
      closeComposer();
      setSettingsOpen(false);
      setShortcutsOpen(false);
    },
    setStatus,
    restoreUndoAction,
    toggleAllVisibleMessages: toggleAllMessages,
    openShortcuts: () => setShortcutsOpen(true),
    composeNew: () => {
      openComposer(emptyDraft);
      setStatus('已打开新邮件');
    },
    setSelectedId: selectMessageForReading,
    runBulkAction,
    composeFromMessage,
    toggleStar,
    toggleRead,
    moveSelected,
    toggleSidebarCollapse,
    threads: mailboxView.unavailable ? [] : threads,
    activeThread: mailboxView.unavailable ? null : activeThread,
    onOpenThread: openThread,
    loadThreadMessages, runThreadAction, threadMessages,
    threadReaderAvailable: !isMobileApp || mobileScreen === 'reader',
  });

  const { handleRefresh, handleRefreshAction, resolveDelivery } = useMailFeedback({
    enqueueManualSyncAndWait, refreshAll, setStatus, setOutbox,
  });

  const { handleOnboardingAccountPatch, completeOnboarding } = useOnboardingAccount({
    account,
    accounts,
    setAccount,
    setAccountForm,
    setAccounts,
    setStatus,
    mailboxRefreshRef,
    completedOnboardingAccountIdsRef,
  });

  const handleMoveBulkToFolder = useCallback((folder: Folder) => {
    moveSelectedMessagesToFolder(folder).catch((error) => setStatus(String(error)));
  }, [moveSelectedMessagesToFolder, setStatus]);

  const handleRunBulkAction = useCallback((action: BulkMessageAction) => {
    runBulkAction(action).catch((error) => setStatus(String(error)));
  }, [runBulkAction, setStatus]);

  const handleToggleBulkLabel = useCallback((label: Label) => {
    toggleBulkLabel(label).catch((error) => setStatus(String(error)));
  }, [toggleBulkLabel, setStatus]);

  const handleRunMessageAction = useCallback((message: MessageSummary, action: MessageContextAction) => {
    runMessageAction(message, action).catch((error) => setStatus(String(error)));
  }, [runMessageAction, setStatus]);

  const handleMoveMessageToFolder = useCallback((message: MessageSummary, folder: Folder) => {
    moveMessageToFolder(message, folder).catch((error) => setStatus(String(error)));
  }, [moveMessageToFolder, setStatus]);

  const handleToggleMessageLabel = useCallback((message: MessageSummary, label: Label) => {
    toggleMessageLabel(message, label).catch((error) => setStatus(String(error)));
  }, [toggleMessageLabel, setStatus]);

  const handleRunThreadAction = useCallback((thread: ThreadSummary, items: MessageSummary[], action: BulkMessageAction) => {
    runThreadAction(thread, items, action).catch((error) => setStatus(String(error)));
  }, [runThreadAction, setStatus]);

  const handleMoveThreadToFolder = useCallback((thread: ThreadSummary, items: MessageSummary[], folder: Folder) => {
    moveThreadToFolder(thread, items, folder).catch((error) => setStatus(String(error)));
  }, [moveThreadToFolder, setStatus]);

  const handleToggleThreadLabel = useCallback((thread: ThreadSummary, items: MessageSummary[], label: Label) => {
    toggleThreadLabel(thread, items, label).catch((error) => setStatus(String(error)));
  }, [toggleThreadLabel, setStatus]);

  const handleToggleThreadMute = useCallback((thread: ThreadSummary, items: MessageSummary[]) => {
    toggleThreadMuted(thread, items).catch((error) => setStatus(String(error)));
  }, [toggleThreadMuted, setStatus]);

  const handleLoadMore = useCallback(() => {
    return loadMoreMessages().catch((error) => {
      setStatus(String(error));
      return [];
    });
  }, [loadMoreMessages, setStatus]);

  const handleOpenHttpsLink = useCallback((href: string) => {
    invoke(IPC.OpenUrl, { url: href }).catch((error) => setStatus(String(error)));
  }, [setStatus]);

  const handleComposeNew = useCallback((fields: { to?: string; cc?: string; bcc?: string; subject?: string; body?: string } | undefined) => {
    const hasPrefill = Boolean(fields && Object.values(fields).some((value) => value?.trim()));
    openComposer({
      ...emptyDraft,
      account_id: account?.id ?? accounts[0]?.id ?? 0,
      to: fields?.to || '',
      cc: fields?.cc || '',
      bcc: fields?.bcc || '',
      subject: fields?.subject || '',
      body: fields?.body || '',
    }, { replaceExisting: hasPrefill });
    setStatus('已打开新邮件');
  }, [account, accounts, openComposer, setStatus]);

  const openComposerContactsSettings = useCallback(() => {
    const openContactsSettings = () => openMobileSettingsSection('contacts');
    if (isDraftEmpty(getDraftSnapshot().draft) && !attachmentImports.some(item => item.status !== 'ready')) {
      forceCloseComposer();
      openContactsSettings();
      return;
    }
    saveDraft()
      .then((result) => { if (result.status === 'saved') openContactsSettings(); })
      .catch((error) => setStatus(String(error)));
  }, [attachmentImports, getDraftSnapshot, forceCloseComposer, openMobileSettingsSection, saveDraft, setStatus]);

  const {
    handleRunActiveThreadAction,
    handleMoveActiveThreadToFolder,
    handleToggleActiveThreadLabel,
    handleToggleActiveThreadMute,
    handleMoveArchive,
    handleMoveTrash,
    handleAllowRemoteImagesOnce,
    handleMoveToFolder,
  } = useReaderActionHandlers({
    activeThread,
    threadMessages,
    runThreadAction,
    moveThreadToFolder,
    toggleThreadLabel,
    toggleThreadMuted,
    moveSelected,
    moveSelectedToFolder,
    allowRemoteImagesForSelectedOnce,
    setStatus,
  });

  const focusNarrowNavigationControl = useCallback((selector: string) => {
    if (!window.matchMedia(NARROW_SHELL_MEDIA_QUERY).matches) return;
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(selector)?.focus();
    });
  }, []);

  const showNarrowSidebar = useCallback(() => {
    if (isMobileApp) {
      navigateMobileScreen('mailbox');
      return;
    }
    setNarrowView('sidebar');
    focusNarrowNavigationControl('[data-narrow-sidebar-close]');
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen]);

  const showNarrowList = useCallback(() => {
    if (isMobileApp) {
      backMobileScreen();
      return;
    }
    setNarrowView('list');
    focusNarrowNavigationControl('[data-narrow-sidebar-open]');
  }, [backMobileScreen, focusNarrowNavigationControl, isMobileApp]);

  const {
    handleSettingsAccountScopeChange,
    handleMailboxAccountScopeChange,
  } = useSettingsAccountScope({
    accountScope,
    accounts,
    requestedAccountScope: requestedSettingsAccountScope,
    accountsLoaded: initialAccountListLoaded,
    standaloneSettingsWindow,
    useNativeSettingsWindow,
    onSettingsScopeChange,
    setAccount,
    setAccounts,
    setAccountForm,
    changeAccountScope,
    selectSettingsAccount,
    showNarrowList,
  });

  const showMessageInNarrowReader = useCallback((messageId: number) => {
    if (isMobileApp) navigateMobileScreen('reader');
    setNarrowView('reader');
    selectMessageForReading(messageId);
    focusNarrowNavigationControl('[data-narrow-reader-back]');
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen, selectMessageForReading]);

  const showThreadInNarrowReader = useCallback((thread: ThreadSummary) => {
    if (isMobileApp) navigateMobileScreen('reader');
    setNarrowView('reader');
    focusNarrowNavigationControl('[data-narrow-reader-back]');
    return openThread(thread);
  }, [focusNarrowNavigationControl, isMobileApp, navigateMobileScreen, openThread]);

  const { repairCredentials, repairError } = useAccountLoginRepair({
    accounts, accountScope, nativeSettings: useNativeSettingsWindow,
    changeAccountScope, selectSettingsAccount, openSection: openMobileSettingsSection,
  });
  const handleRetryMailboxAction = useCallback(() => {
    void retryMailbox().catch(() => undefined);
  }, [retryMailbox]);
  const handleRetryDeleteRefreshAction = useCallback(() => {
    void retryDeleteRefresh();
  }, [retryDeleteRefresh]);
  const handleComposeFromList = useCallback(() => handleComposeNew(undefined), [handleComposeNew]);
  const handleReaderAiError = useCallback((message: string) => showMessageToast(message, 'error'), [showMessageToast]);
  const {
    handleSetDefaultAccount: handleSidebarSetDefaultAccount,
    handleRunSavedSearch: handleSidebarSavedSearch,
    handleSaveCurrentSearch: handleSidebarSaveCurrentSearch,
    handleCreateFolder: handleSidebarCreateFolder,
    handleSelectFolder: handleSidebarSelectFolder,
    handleDropMessages: handleSidebarDropMessages,
    handleFavoriteChange: handleSidebarFavoriteChange,
    handleRenameFolder: handleSidebarRenameFolder,
    handleCancelRename: handleSidebarCancelRename,
    handleDeleteFolder: handleSidebarDeleteFolder,
    handleMarkRead: handleSidebarMarkRead,
    handleEmptyTrash: handleSidebarEmptyTrash,
    handleOpenShortcuts,
  } = useSidebarActions({
    queryDraft,
    filter,
    searchScope,
    setStatus,
    setRenamingFolderId,
    setShortcutsOpen,
    setDefaultAccount,
    showNarrowList,
    selectFolder,
    saveCurrentSearch,
    runSavedSearch,
    createCustomFolder,
    moveMessagesToFolderByIds,
    renameCustomFolder,
    deleteCustomFolder,
    markFolderRead,
    emptyCurrentTrash,
  });

  const confirmationDialogsOpen = Boolean(
    confirmDeleteFolder
    || confirmDeleteIdentity
    || confirmDeleteRule
    || contactToDeleteFromHook
    || confirmDeleteLabel
    || confirmEmptyTrashState
    || confirmPermanentlyDelete,
  );

  const messageListContent = (
    <AppErrorBoundary>
      <MessageListPane
        bulkActionIssue={visibleBulkIssue}
        bulkActionProgress={bulkActionProgress}
        onRetryBulkAction={retryBulkAction}
        onRefreshBulkResult={refreshBulkResult}
        onDismissBulkActionIssue={dismissBulkActionIssue}
        mailboxPending={mailboxView.pending} mailboxUnavailable={mailboxView.unavailable}
        mailboxError={mailboxView.error} onRetryMailbox={handleRetryMailboxAction}
        notice={<MessageListNotice
          accounts={accounts}
          accountScope={accountScope}
          nativeSettings={useNativeSettingsWindow}
          changeAccountScope={changeAccountScope}
          selectSettingsAccount={selectSettingsAccount}
          openSection={openMobileSettingsSection}
          onRepairCredentials={repairCredentials}
          repairError={repairError}
          deleteRefreshError={deleteRefreshError}
          onDeleteRefreshRetry={handleRetryDeleteRefreshAction}
        />}
        mobile={isMobileApp}
        {...listSelectionProps}
        showAccountSource={showAccountSource}
        alwaysShowAccountSource={searchingAllAccounts}
        accountSourceLabels={accountSourceLabels}
        appliedQuery={appliedQuery}
        mailboxScopeLabel={mobileAccountScopeLabel}
        searchResultScope={searchResultScope}
        onOpenNavigation={isMobileApp ? undefined : showNarrowSidebar}
        onCompose={isMobileApp ? undefined : handleComposeFromList}
        filter={filter}
        listMode={listMode}
        listSort={listSort}
        selectedMessageIds={selectedMessageIds}
        selectedMessages={selectedMessages}
        folders={folders}
        labels={labels}
        threads={threads}
        activeThread={activeThread}
        messages={messages}
        selectedId={selectedId}
        hasMoreMessages={hasMoreMessages}
        currentViewLabel={currentViewLabel}
        visibleListSummary={visibleListSummary}
        messageListSummary={messageListSummary}
        listStateKey={visibleMailboxListKey}
        initialScrollTop={mailboxListScrollTop}
        onScrollTopChange={handleMailboxListScrollTopChange}
        onClearSearchAndFilter={handleClearSearchAndFilter}
        onExpandSearch={searchingAllAccounts ? undefined : onExpandSearch}
        onRefresh={handleRefresh}
        onShowMessages={handleShowMessages}
        onShowThreads={handleShowThreads}
        onFilterChange={setFilter}
        onSortChange={setListSort}
        onToggleAllVisible={toggleAllMessages}
        isSelectingAll={isSelectingAllMessages}
        isAllMessagesSelected={isAllMessagesSelected}
        onRunBulkAction={handleRunBulkAction}
        onRequestSnooze={requestSnooze}
        onMoveBulkToFolder={handleMoveBulkToFolder}
        onToggleBulkLabel={handleToggleBulkLabel}
        onRunMessageAction={handleRunMessageAction}
        onMoveMessageToFolder={handleMoveMessageToFolder}
        onToggleMessageLabel={handleToggleMessageLabel}
        onComposeFromMessage={composeFromMessage}
        onOpenThread={showThreadInNarrowReader}
        onLoadThreadMessages={loadThreadMessages}
        onRunThreadAction={handleRunThreadAction}
        onMoveThreadToFolder={handleMoveThreadToFolder}
        onToggleThreadLabel={handleToggleThreadLabel}
        onToggleThreadMute={handleToggleThreadMute}
        onSelectMessage={showMessageInNarrowReader}
        onToggleMessageSelection={toggleMessageSelection}
        onToggleMessageGroup={toggleGroup}
        isSelectingMessageGroup={groupSyncBusy}
        onSelectMessageDateRange={selectDateRange}
        onLoadMore={handleLoadMore}
        loadMoreStatus={loadMoreStatus}
      />
    </AppErrorBoundary>
  );

  const readerContent = (
    <AppErrorBoundary>
      <ReaderPane
        {...threadReaderProps}
        mailboxPending={mailboxView.unavailable} mailboxError={mailboxView.error} selectedSummary={selected}
        onRepairCredentials={repairCredentials}
        scrollPositions={readerScrollPositions.current}
        deliveryStatus={outbox.find((item) => item.message_id === selected?.id)}
        onResolveDelivery={resolveDelivery}
        onCancelDelivery={cancelOutboxItem}
        activeThread={activeThread}
        threadMessages={threadMessages}
        activeThreadSelected={activeThreadSelected}
        selected={readerSelectedDetail}
        selectedId={readerDisplayedId}
        activeSelectedId={selectedId}
        canAutomaticallyMarkRead={explicitlySelectedMessageId === selectedId}
        detailLoadState={detailLoadState}
        onRetryDetail={retrySelectedDetail}
        attachmentsLoaded={attachmentsLoaded}
        readTriggerKey={readerSelectionRevision}
        accountScope={accountScope}
        showAccountSource={showAccountSource}
        folders={folders}
        labels={labels}
        attachments={attachments}
        selectedSenderTrusted={selectedSenderTrusted}
        selectedSenderDomain={selectedSenderDomain}
        selectedHasRemoteImageWarning={selectedHasRemoteImageWarning}
        selectedSenderIsExternal={selectedSenderIsExternal}
        selectedExternalBlocked={selectedExternalBlocked}
        selectedWarnExternalSender={selectedWarnExternalSender}
        selectedInterceptsHttps={selectedInterceptsHttps}
        onOpenHttpsLink={handleOpenHttpsLink}
        onAiError={handleReaderAiError}
        quickReplyBody={quickReplyBody}
        readerReplyRef={readerReplyRef}
        quickReplyComposerActive={quickReplyComposerActive}
        quickReplySaveError={quickReplySaveError}
        quickReplySendIssue={quickReplySendIssue}
        onRetryQuickReplySave={retryQuickReplySave}
        submissionPending={isSubmitting}
        onSelectMessage={selectMessageForReading}
        onComposeNew={handleComposeNew}
        onComposeFromMessage={composeFromMessage}
        onRunThreadAction={handleRunActiveThreadAction}
        onRequestSnooze={requestSnooze}
        onMoveThreadToFolder={handleMoveActiveThreadToFolder}
        onToggleThreadLabel={handleToggleActiveThreadLabel}
        onToggleThreadMute={handleToggleActiveThreadMute}
        onToggleStar={toggleStar}
        onEditDraft={editDraftMessage}
        onRestoreFromTrash={restoreSelectedFromTrash}
        onMoveArchive={handleMoveArchive}
        onMoveTrash={handleMoveTrash}
        onToggleRead={toggleRead}
        onReadComplete={markMessageReadAfterReading}
        onUnsnooze={unsnoozeSelected}
        onSnooze={snoozeSelected}
        onExportMessage={exportSelectedMessage}
        onFetchBody={fetchSelectedBody}
        bodyFetchState={bodyFetchState}
        onMarkNotSpam={markSelectedNotSpam}
        onMarkAsSpam={markSelectedAsSpam}
        onAllowRemoteImagesOnce={handleAllowRemoteImagesOnce}
        onTrustRemoteImages={trustRemoteImagesForSelected}
        onBlockSender={blockSelectedSender}
        onPermanentlyDelete={handlePermanentlyDelete}
        onEmptyTrash={emptyCurrentTrash}
        onMoveToFolder={handleMoveToFolder}
        onToggleLabel={toggleLabel}
        onCreateLabel={handleCreateLabel}
        onUpdateLabel={handleUpdateLabel}
        onDeleteLabel={handleDeleteLabel}
        onOpenAttachment={openAttachment}
        onRefreshAttachments={refreshMessageAttachments}
        onDownloadAttachment={downloadAttachment}
        onSaveAttachmentAs={saveAttachmentAs}
        onQuickReplyChange={setQuickReplyBody}
        onSendQuickReply={sendQuickReply}
        onBackToList={showNarrowList}
        onStatus={setStatus}
      />
    </AppErrorBoundary>
  );

  return (
    <main
      className={`app-shell narrow-view-${narrowView}${isSidebarCollapsed && !isMobileApp ? ' sidebar-collapsed' : ''}${isMobileApp ? ' is-mobile-app' : ''}${standaloneSettingsWindow ? ' standalone-settings-window' : ''}`}
      style={{
        '--app-sidebar-width-preferred': `${appLayout.sidebar}px`,
        '--app-list-width-preferred': `${appLayout.list}px`,
      } as React.CSSProperties}
      onPointerMove={moveLayoutResize}
      onPointerUp={endLayoutResize}
      onPointerCancel={endLayoutResize}
      onMouseMove={moveLayoutMouseResize}
      onMouseUp={endLayoutMouseResize}
      onMouseLeave={endLayoutMouseResize}
    >
      {standaloneSettingsWindow ? null : isMobileApp ? (
        <div className={`mobile-app-surface mobile-screen-${mobileScreen}`}>
          <MobileScreenSurface kind="mail" active={mobileScreen === 'mail' || mobileScreen === 'mailbox'} persistent>
              <MobileInboxHeader
                accountScopeLabel={searchResultScope ?? mobileAccountScopeLabel}
                currentViewLabel={currentViewLabel}
                visibleListSummary={listMode === 'threads' ? messageListSummary : visibleListSummary}
                mailboxPending={mailboxView.pending}
                mailboxUnavailable={mailboxView.unavailable}
                {...headerSelectionProps}
                appliedQuery={appliedQuery}
                searchScope={searchScope}
                searchAccountEmail={searchAccountEmail}
                query={queryDraft}
                filter={filter}
                listMode={listMode}
                isRefreshing={isRefreshing || isBackgroundSyncRunning}
                refreshNotice={refreshNotice}
                sendStatus={backgroundTasks.find(task => task.kind === 'outbox-smtp' && (task.status === 'queued' || task.status === 'running'))?.message || null}
                onOpenMailbox={showNarrowSidebar}
                onOpenSearch={openMobileSearch}
                onCloseSearch={closeMobileSearch}
                onRefresh={handleRefreshAction}
                onSearchSubmit={runSearch}
                onQueryChange={handleQueryChange}
                onClearSearch={handleClearSearch}
                onSearchScopeChange={handleSearchScopeChange}
                onFilterChange={setFilter}
                onShowMessages={handleShowMessages}
                onShowThreads={handleShowThreads}
                searchOpen={mobileSearchOpen}
              />
              {messageListContent}
              {!mobileSelectionMode && <MobileBottomNav
                onComposeIntent={handleComposeIntent}
                onCompose={() => handleComposeNew(undefined)}
              />}
          </MobileScreenSurface>
          <MobileScreenSurface kind="reader" active={mobileScreen === 'reader'}>
            <div className="mobile-reader-surface">
              {readerContent}
            </div>
          </MobileScreenSurface>
          <MobileScreenSurface kind="mailbox" active={mobileScreen === 'mailbox'}>
            <MobileMailboxSheet
              active={mobileScreen === 'mailbox'}
              accountScope={accountScope}
              accounts={accounts}
              folders={folders}
              folderId={folderId}
              onClose={backMobileScreen}
              onAccountScopeChange={changeAccountScope}
              onSelectFolder={selectFolder}
              onCompose={() => handleComposeNew(undefined)}
              onOpenSettings={openMobileSettings}
            />
          </MobileScreenSurface>
          <MobileScreenSurface kind="settings" active={mobileScreen === 'settings'}>
            <MobileSettingsRoot
              account={account}
              accounts={accounts}
              accountScope={accountScope}
              onBack={backMobileScreen}
              onOpenSection={openMobileSettingsSearchResult}
            />
          </MobileScreenSurface>
        </div>
      ) : (
        <>
          <AppTitlebar
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebarCollapse={toggleSidebarCollapse}
        searchInputRef={searchInputRef}
        query={queryDraft}
        appliedQuery={appliedQuery}
        searchScope={searchScope}
        searchAccountEmail={searchAccountEmail}
        messages={messages}
        onSearchSubmit={runSearch}
        onQueryChange={handleQueryChange}
        onSearchScopeChange={handleSearchScopeChange}
        onClearSearch={handleClearSearch}
        onApplySearchShortcut={handleApplySearchShortcut}
        currentViewLabel={currentViewLabel}
        viewSummary={titlebarViewSummary}
        isRefreshing={isRefreshing || isBackgroundSyncRunning}
        refreshNotice={refreshNotice}
        onRefresh={handleRefreshAction}
      />
      <Sidebar
        onComposeIntent={handleComposeIntent}
        accountScope={accountScope}
        accounts={accounts}
        folders={folders}
        folderId={folderId}
        renamingFolderId={renamingFolderId}
        renamingFolderName={renamingFolderName}
        backgroundTasks={backgroundTasks}
        savedSearchName={savedSearchName}
        savedSearches={savedSearches}
        customFolderName={customFolderName}
        onAccountScopeChange={handleMailboxAccountScopeChange}
        onSetDefaultAccount={handleSidebarSetDefaultAccount}
        onCompose={() => {
          if (isDraftEmpty(draft) && composerAutosave) {
            openComposer(undefined, { restoreAutosave: true });
          } else {
            setRichComposer(true);
            openComposer(emptyDraft);
            setStatus('已打开新邮件');
          }
        }}
        onSavedSearchNameChange={setSavedSearchName}
        onSaveCurrentSearch={handleSidebarSaveCurrentSearch}
        onRunSavedSearch={handleSidebarSavedSearch}
        onDeleteSavedSearch={deleteSavedSearch}
        onCustomFolderNameChange={setCustomFolderName}
        onCreateCustomFolder={handleSidebarCreateFolder}
        onSelectFolder={handleSidebarSelectFolder}
        onDropMessagesToFolder={handleSidebarDropMessages}
        onFolderFavoriteChange={handleSidebarFavoriteChange}
        onRenamingFolderNameChange={setRenamingFolderName}
        onRenameFolder={handleSidebarRenameFolder}
        onCancelRename={handleSidebarCancelRename}
        onStartRename={startRenameCustomFolder}
        onDeleteFolder={handleSidebarDeleteFolder}
        onMarkFolderRead={handleSidebarMarkRead}
        onEmptyTrash={handleSidebarEmptyTrash}
        onOpenSettings={openMobileSettings}
        onSettingsIntent={handleSettingsIntent}
        onSettingsPressIntent={handleSettingsPressIntent}
        onOpenShortcuts={handleOpenShortcuts}
        onCloseNavigation={showNarrowList}
      />

      <PaneResizer pane="sidebar" width={appLayout.sidebar}
        onAdjust={adjustAppLayout} onReset={resetAppLayoutPane}
        onPointerDown={beginLayoutResize} onMouseDown={beginLayoutMouseResize} />

      {messageListContent}

      <PaneResizer pane="list" width={appLayout.list}
        onAdjust={adjustAppLayout} onReset={resetAppLayoutPane}
        onPointerDown={beginLayoutResize} onMouseDown={beginLayoutMouseResize} />

      {readerContent}
        </>
      )}

      {!isAccountLoginActive && !useNativeComposerWindow && composerPresent && (
        <DeferredSurface compose={isComposerOpen && closeComposer} mobile={isMobileApp}>
          <AppErrorBoundary>
            <ComposerWindow
              editorFlushRef={editorFlushRef}
              open={isComposerOpen}
              submissionPending={isSubmitting}
              mobile={isMobileApp}
              minimized={isComposerMinimized}
              focusRequest={composerFocusRequest}
              draft={draft}
              accounts={accounts}
              identities={identities}
              fallbackAccountId={account?.id ?? accounts[0]?.id ?? 0}
              contacts={managedContacts}
              onAddContacts={addContactsToDraft}
              onOpenContactsSettings={openComposerContactsSettings}
              onScanRecentContacts={scanRecentContacts}
              templates={composeTemplates}
              templateName={templateName}
              richComposer={isRichComposer}
              dropActive={isComposerDropActive}
              autosave={composerAutosave}
            onRetryAutosave={retryComposerAutosave}
              onMinimize={() => setComposerMinimized(true)}
              onRestore={() => setComposerMinimized(false)}
              onClose={closeComposer}
              onDraftChange={setDraft}
              onApplyTemplate={applyComposeTemplate}
              onDeleteTemplate={deleteComposeTemplate}
              onTemplateNameChange={setTemplateName}
              onSaveTemplate={saveDraftAsTemplate}
              onInsertSignature={insertSignatureIntoDraft}
              onPickAttachments={() => {
                pickDraftAttachments().catch((error) => setStatus(String(error)));
              }}
              onRemoveAttachment={removeDraftAttachment}
              onAttachmentDrop={handleComposerAttachmentDrop}
              onAttachmentDragEnter={handleComposerAttachmentDragEnter}
              onAttachmentDragLeave={handleComposerAttachmentDragLeave}
              onAttachmentDragOver={handleComposerAttachmentDragOver}
              onAttachmentPaste={handleComposerAttachmentPaste}
              buildInlineImageAttachments={buildInlineImageAttachments}
              onInlineImagesAdded={addInlineImages}
              onSaveDraft={saveDraft}
              onQueueDraft={() => { queueDraft().catch((error) => setStatus(String(error))); }}
              onSendDraft={() => { requestSend().catch((error) => setStatus(String(error))); }}
              onSendRiskConfirm={confirmSendRisk}
              onSendRiskCancel={() => setSendRiskConfirm(null)}
              sendRiskConfirm={sendRiskConfirm}
              sendProgress={composerSendProgress}
              sendProgressMessage={composerSendProgressMessage}
              attachmentProgress={composerAttachmentProgress}
              attachmentImports={attachmentImports}
              isImportingAttachments={isImportingAttachments}
              onRetryAttachmentImport={(id) => { void retryAttachmentImport(id); }}
              onDismissAttachmentImport={dismissAttachmentImport}
              sendIssue={sendIssue}
              crossAccountRisks={crossAccountRisks}
            />
          </AppErrorBoundary>
        </DeferredSurface>
      )}

      {!isAccountLoginActive && snoozeTarget && (
        <Suspense fallback={<DeferredSurface label="正在打开稍后处理" />}>
          <SnoozePicker
            targetCount={snoozeTarget.messages.length}
            targetLabel={snoozeTarget.label}
            onConfirm={confirmSnooze}
            onClose={() => setSnoozeTarget(null)}
          />
        </Suspense>
      )}

      {!isAccountLoginActive && isSettingsOpen && (
        <Suspense fallback={<SettingsLoadingSurface onClose={() => setSettingsOpen(false)} />}>
          <AppErrorBoundary
            title="设置界面渲染失败"
            description="设置窗口发生渲染错误，但账号与草稿数据并未丢失。你可以先关闭设置窗口；如果问题持续，尝试刷新应用。"
            primaryLabel="返回主视图"
            secondaryLabel="刷新应用"
            onPrimaryAction={() => {
              closeSettingsSurface();
            }}
          >
            <SettingsOverlay
            standalone={standaloneSettingsWindow}
            nativeCloseRequestVersion={nativeSettingsCloseRequestVersion}
            onReady={onStandaloneSettingsReady}
            accountForm={accountForm}
            accounts={accounts}
            accountScope={accountScope}
            accountValues={accountScopedPreferences.values}
            unifiedAccountSettingsDirty={accountScopedPreferences.isDirty}
            unifiedAccountSettingsSaving={accountScopedPreferences.saving}
            newAccountForm={newAccountForm}
            themeMode={themeMode.mode}
            onThemeModeChange={themeMode.setMode}
            activeSettingsSection={activeSettingsSection}
            initialSearchTarget={initialSettingsSearchTarget}
            accountSettingsDirty={accountSettingsDirty}
            accountSettingsSaving={accountSettingsSaving}
            saveAndVerifyRunning={saveAndVerifyRunning}
            connectionTestRunning={connectionTestRunning}
            connectionTestFeedback={connectionTestFeedback}
            oauthClientId={oauthClientId}
            oauthClientSecret={oauthClientSecret}
            oauthRedirectUri={oauthRedirectUri}
            oauthCallbackState={oauthCallbackState}
            oauthCallbackCode={oauthCallbackCode}
            oauthReport={oauthReport}
            oauthCallbackReport={oauthCallbackReport}
            oauthExchangeReport={oauthExchangeReport}
            oauthRefreshReport={oauthRefreshReport}
            oauthSessions={oauthSessions}
            authTypeChanged={authTypeChanged}
            authTypeChangeNotice={authTypeChangeNotice}
            credentialBusy={credentialBusy}
            credentialSecret={credentialSecret}
            credentialStatus={credentialStatus}
            notificationPolicy={notificationPolicy}
            sendUndoDelaySeconds={sendUndoDelaySeconds}
            remoteImageTrusts={remoteImageTrusts}
            identities={identities}
            identityForm={identityForm}
            localBackupSummary={localBackupSummary}
            storageUsage={storageUsage}
            storageBusy={storageBusy}
            appSettings={appSettings}
            downloadDirBusy={downloadDirBusy}
            downloadDirError={downloadDirError}
            imapMailboxes={imapMailboxes}
            folders={folders}
            labels={labels}
            rules={rules}
            ruleForm={ruleForm}
            ruleBuilderField={ruleBuilderField}
            ruleBuilderNeedle={ruleBuilderNeedle}
            editingRuleId={editingRuleId}
            contactForm={contactForm}
            contactFormAliases={contactFormAliases}
            contacts={managedContacts}
            editingContactId={editingContactId}
            contactEditName={contactEditName}
            contactEditAliases={contactEditAliases}
            contactTransferBusy={contactTransferBusy}
            setStatus={setStatus}
            onNotify={showMessageToast}
            onNavigate={isMobileApp ? openMobileSettingsSection : scrollSettingsSection}
            onClose={closeSettingsSurface}
            onTestConnection={() => {
              testConnection().catch(() => undefined);
            }}
            onSave={() => {
              if (accountScope === 'all') {
                accountScopedPreferences.save().catch((error) => setStatus(String(error)));
                return;
              }
              if (!accountForm) {
                setStatus('请先添加邮箱账号');
                return;
              }
              saveSettings()
                .then((saved) => {
                  if (saved && selected && selected.account_id === saved.id) {
                    renderSelectedWithRemoteImagePolicy(selected.id).catch(() => undefined);
                  }
                })
                .catch((error) => setStatus(String(error)));
            }}
            onDiscardUnifiedSettings={accountScopedPreferences.discardChanges}
            onSaveAndVerify={accountForm ? () => {
              saveAndVerify().catch((error) => setStatus(String(error)));
            } : undefined}
            onAccountFormChange={setAccountForm}
            onAccountValueChange={accountScopedPreferences.updateSetting}
            onAccountScopeChange={handleSettingsAccountScopeChange}
            onSetDefaultAccount={(accountId) => { setDefaultAccount(accountId).catch((error) => setStatus(String(error))); }}
            onNewAccountFormChange={setNewAccountForm}
            onApplyProviderPreset={applyProviderPreset}
            onApplyNewAccountPreset={applyNewAccountPreset}
            onCreateNewAccount={async (secret, onProgress) => {
              try {
                await createNewAccount(secret, onProgress);
              } catch (error) {
                setStatus(String(error));
                throw error;
              }
            }}
            onRemoveAccount={(deleteSecret) => removeCurrentAccount(deleteSecret)}
            onSaveAccountSettings={async (updatedAccount) => {
              const updated = await invoke<Account>(IPC.UpdateAccountSettings, {
                accountId: updatedAccount.id,
                input: updatedAccount,
              });
              setAccount((current) => (
                current === null || current.id === updated.id ? updated : current
              ));
              setAccountForm(updated);
              setAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
              setStatus('账号配置已保存');
            }}
            onOauthClientIdChange={setOauthClientId}
            onOauthClientSecretChange={setOauthClientSecret}
            onOauthRedirectUriChange={setOauthRedirectUri}
            onOauthCallbackStateChange={setOauthCallbackState}
            onOauthCallbackCodeChange={setOauthCallbackCode}
            onStartOAuth2Pkce={() => { startOAuth2Pkce().catch((error) => setStatus(String(error))); }}
            onRefreshOAuth2Token={() => { refreshOAuth2Token().catch((error) => setStatus(String(error))); }}
            onCompleteOAuth2Callback={() => { completeOAuth2Callback().catch((error) => setStatus(String(error))); }}
            onWaitForOAuth2Callback={() => { waitForOAuth2Callback().catch((error) => setStatus(String(error))); }}
            onExchangeOAuth2Token={(sessionId) => { exchangeOAuth2Token(sessionId).catch((error) => setStatus(String(error))); }}
            onCredentialSecretChange={setCredentialSecret}
            onVerifyCredential={() => { verifyAccountCredentials().catch((error) => setStatus(String(error))); }}
            onDeleteCredential={() => { deleteCredential().catch((error) => setStatus(String(error))); }}
            onStoreAndVerifyCredential={() => {
              storeAndVerifyCredential().catch((error) => setStatus(String(error)));
            }}
            onNotificationPolicyChange={setNotificationPolicy}
            onSendUndoDelayChange={setSendUndoDelaySeconds}
            onDeleteRemoteImageTrust={deleteRemoteImageTrust}
            onIdentityFormChange={setIdentityForm}
            onEditIdentity={editIdentity}
            onDeleteIdentity={deleteIdentity}
            onSaveIdentity={() => saveIdentity()}
            onImportBackup={() => { importLocalBackup().catch((error) => setStatus(String(error))); }}
            onExportBackup={() => { exportLocalBackup().catch((error) => setStatus(String(error))); }}
            onClearAttachmentCache={() => clearAttachmentCache()}
            onPickDownloadDir={() => pickDownloadDir()}
            onResetDownloadDir={() => resetDownloadDir()}
            onMapImapMailbox={(mailbox, targetFolderId) => {
              mapImapMailbox(mailbox, targetFolderId).catch((error) => setStatus(String(error)));
            }}
            onCreateAndMapImapMailbox={(mailbox) => {
              createAndMapImapMailbox(mailbox).catch((error) => setStatus(String(error)));
            }}
            onEnqueueBackgroundTask={(kind, source) => { enqueueBackgroundTask(kind, source).catch((error) => setStatus(String(error))); }}
            onContactFormChange={setContactForm}
            onContactFormAliasesChange={setContactFormAliases}
            filteredContacts={filteredContacts}
            contactQuery={contactQuery}
            onContactQueryChange={setContactQuery}
            onCreateContact={createManagedContact}
            onEditNameChange={setContactEditName}
            onEditAliasesChange={setContactEditAliases}
            onSaveContactOverride={async (contact) => {
              try {
                await saveContactOverride(contact);
              } catch (error) {
                setStatus(String(error));
                throw error;
              }
            }}
            onCancelEdit={() => setEditingContactId(null)}
            onComposeToContact={composeToContact}
            onStartEditContact={startEditContact}
            onToggleContactVip={(contact) => { toggleContactVip(contact).catch((error) => setStatus(String(error))); }}
            onDeleteContact={(contact) => { setContactToDeleteFromHook(contact); }}
            onExportContacts={() => { exportContactsVcard().catch((error) => setStatus(String(error))); }}
            onRefreshContacts={refreshManagedContacts}
            onStatus={setStatus}
            onRuleFormChange={setRuleForm}
            onRuleConditionFieldChange={updateRuleConditionField}
            onRuleConditionValueChange={updateRuleConditionValue}
            onRuleLabelActionChange={updateRuleLabelAction}
            onToggleRuleAction={toggleRuleAction}
            onSaveRule={saveRule}
            onToggleRule={(rule) => { toggleRule(rule).catch((error) => setStatus(String(error))); }}
            onEditRule={editRule}
            onRemoveRule={(rule) => { removeRule(rule); }}
            />
          </AppErrorBoundary>
        </Suspense>
      )}
      <AppModals
        isAccountLoginActive={isAccountLoginActive}
        isShortcutsOpen={isShortcutsOpen}
        onCloseShortcuts={() => setShortcutsOpen(false)}
        undoAction={undoAction}
        onUndoAction={restoreUndoAction}
        onDismissUndoAction={clearUndoAction}
        messageToasts={messageToasts}
        pendingSendUndo={pendingSendUndo}
        onUndoSend={undoPendingSend}
        onDismissSendUndo={() => setPendingSendUndo(null)}
        standaloneSettingsWindow={standaloneSettingsWindow}
        nativePlatform={nativePlatform}
        nativePlatformResolved={nativePlatformResolved}
        isMobileApp={isMobileApp}
        onNotifyUpdate={showMessageToast}
        contactScanBusy={contactScanBusy}
        onDismissContactScan={() => setStatus('联系人同步已转入后台运行')}
        composerCloseConfirmOpen={composerCloseConfirmOpen}
        setComposerCloseConfirmOpen={setComposerCloseConfirmOpen}
        onDiscardComposer={() => {
          setDraft(emptyDraft);
          clearComposerAutosave();
          forceCloseComposer();
        }}
        onSaveComposerDraft={saveDraft}
        confirmationDialogsOpen={confirmationDialogsOpen}
        confirmDeleteFolder={confirmDeleteFolder}
        confirmDeleteIdentity={confirmDeleteIdentity}
        confirmDeleteRule={confirmDeleteRule}
        confirmDeleteContact={contactToDeleteFromHook}
        confirmDeleteLabel={confirmDeleteLabel}
        confirmEmptyTrashState={confirmEmptyTrashState}
        confirmPermanentlyDelete={confirmPermanentlyDelete}
        setConfirmDeleteFolder={setConfirmDeleteFolder}
        setConfirmDeleteIdentity={setConfirmDeleteIdentity}
        setConfirmDeleteRule={setConfirmDeleteRule}
        setConfirmDeleteContact={setContactToDeleteFromHook}
        setConfirmDeleteLabel={setConfirmDeleteLabel}
        setConfirmEmptyTrashState={setConfirmEmptyTrashState}
        setConfirmPermanentlyDelete={setConfirmPermanentlyDelete}
        onDeleteFolderConfirmed={deleteCustomFolderConfirmed}
        onDeleteIdentityConfirmed={deleteIdentityConfirmed}
        onDeleteRuleConfirmed={removeRuleConfirmed}
        onDeleteContactConfirmed={deleteManagedContact}
        onDeleteLabelConfirmed={handleDeleteLabelConfirmed}
        onEmptyTrashConfirmed={emptyCurrentTrashConfirmed}
        onPermanentlyDeleteConfirmed={permanentlyDeleteMessageConfirmed}
        newAccountForm={newAccountForm}
        onNewAccountFormChange={setNewAccountForm}
        onSubmitNewAccount={async (secret, onProgress) => {
          setSettingsOpen(false);
          setAccountLoginProvisioning(true);
          try {
            return await createNewAccount(secret, onProgress);
          } finally {
            setAccountLoginProvisioning(false);
          }
        }}
        pendingOnboardingAccount={pendingOnboardingAccount}
        sendUndoDelaySeconds={sendUndoDelaySeconds}
        onOnboardingAccountPatch={handleOnboardingAccountPatch}
        onSendUndoDelayChange={setSendUndoDelaySeconds}
        onCompleteOnboarding={completeOnboarding}
        onStatus={setStatus}
      />
      <div className="status-line status-live-region" role="status" aria-live="polite">{status}</div>
    </main>
  );
}
