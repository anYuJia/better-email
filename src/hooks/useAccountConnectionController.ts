import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  authTypeChangeMessage,
  isAccountConnectionDirty,
} from '../app/accountConnectionSettings';
import {
  credentialVerificationPatch,
  providerVerificationRecordFor,
} from '../app/accountConnectionFlows';
import type {
  Account,
  AccountCreateInput,
  AccountScope,
  Attachment,
  ConnectionReport,
  CredentialStatus,
  CredentialVerificationReport,
  FilterMode,
  Folder,
  ImapMailboxState,
  ImapProbeReport,
  MessageSummary,
  ProviderVerificationRecord,
  SearchScope,
} from '../app/types';
import {
  incomingHostForProtocol,
  type AccountProviderPreset,
} from '../providerCatalog';
import { invoke } from '../tauriBridge';
import useAccountProvisioning from './useAccountProvisioning';
import useAccountSaveVerify from './useAccountSaveVerify';
import useAccountSyncOperations from './useAccountSyncOperations';
import { IPC } from '../ipc/commands';
import { errorText } from '../app/errorText';

type LoadMetaResult = {
  folderId: number | null;
  folders: Folder[];
};

type UseAccountConnectionControllerOptions = {
  accounts: Account[];
  accountForm: Account | null;
  newAccountForm: AccountCreateInput;
  providerVerifications: Record<string, ProviderVerificationRecord>;
  folderId: number | null;
  query: string;
  filter: FilterMode;
  setAccount: Dispatch<SetStateAction<Account | null>>;
  setAccounts: Dispatch<SetStateAction<Account[]>>;
  setAccountScope: Dispatch<SetStateAction<AccountScope>>;
  setAccountForm: Dispatch<SetStateAction<Account | null>>;
  setNewAccountForm: Dispatch<SetStateAction<AccountCreateInput>>;
  setFolderId: Dispatch<SetStateAction<number | null>>;
  setFolders: Dispatch<SetStateAction<Folder[]>>;
  setMessages: Dispatch<SetStateAction<MessageSummary[]>>;
  setSelectedId: Dispatch<SetStateAction<number | null>>;
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setProviderVerifications: Dispatch<SetStateAction<Record<string, ProviderVerificationRecord>>>;
  setConnectionReport: Dispatch<SetStateAction<ConnectionReport | null>>;
  setCredentialVerification: Dispatch<SetStateAction<CredentialVerificationReport | null>>;
  setCredentialStatus: Dispatch<SetStateAction<CredentialStatus | null>>;
  setImapProbe: Dispatch<SetStateAction<ImapProbeReport | null>>;
  setImapMailboxes: Dispatch<SetStateAction<ImapMailboxState[]>>;
  setStatus: Dispatch<SetStateAction<string>>;
  loadMeta: (nextFolderId?: number | null, nextScope?: AccountScope) => Promise<LoadMetaResult>;
  loadMessages: (
    nextFolderId?: number | null,
    nextQuery?: string,
    nextFilter?: FilterMode,
    nextScope?: AccountScope,
    refreshId?: number,
    nextLimit?: number,
    nextSearchScope?: SearchScope,
  ) => Promise<MessageSummary[]>;
  /** 凭据验证成功后回调（登录遮罩关闭，同步转入绑定账号的后台任务）。 */
  onAccountCreated?: (account: Account) => void;
};

export function connectionTestFeedbackForReport(
  report: Pick<ConnectionReport, 'ready_for_credentials'>,
): { tone: 'success' | 'error'; message: string } {
  return report.ready_for_credentials
    ? { tone: 'success', message: '服务器连接成功；账号是否可登录仍需点击“验证登录”' }
    : { tone: 'error', message: '服务器测试未通过，请查看网络结果' };
}

export default function useAccountConnectionController({
  accounts,
  accountForm,
  newAccountForm,
  providerVerifications,
  folderId,
  query,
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
  loadMeta,
  loadMessages,
  onAccountCreated,
}: UseAccountConnectionControllerOptions) {
  const persistedAccountForm = useMemo(
    () => accounts.find((item) => item.id === accountForm?.id) ?? null,
    [accounts, accountForm?.id],
  );
  const isDirty = useMemo(
    () => isAccountConnectionDirty(persistedAccountForm, accountForm),
    [persistedAccountForm, accountForm],
  );

  const authTypeChanged = useMemo(() => {
    if (!persistedAccountForm || !accountForm) return false;
    return (persistedAccountForm.auth_type ?? '').trim().toLowerCase() !== (accountForm.auth_type ?? '').trim().toLowerCase();
  }, [persistedAccountForm, accountForm]);
  const authTypeChangeNotice = useMemo(
    () => authTypeChangeMessage(persistedAccountForm?.auth_type, accountForm?.auth_type),
    [persistedAccountForm?.auth_type, accountForm?.auth_type],
  );

  const providerVerificationFor = useCallback(
    (providerName: string) => providerVerificationRecordFor(providerName, providerVerifications),
    [providerVerifications],
  );

  const updateProviderVerification = useCallback((
    providerName: string,
    patch: Partial<ProviderVerificationRecord>,
  ) => {
    const current = providerVerificationFor(providerName);
    setProviderVerifications((records) => ({
      ...records,
      [current.provider_key]: {
        ...current,
        ...patch,
        checked_at: patch.checked_at ?? current.checked_at,
      },
    }));
  }, [providerVerificationFor, setProviderVerifications]);

  const {
    saveAndVerifyReport,
    saveAndVerifyRunning,
    accountSettingsSaving,
    resetSaveAndVerifyReport,
    saveSettings,
    saveAndVerify,
  } = useAccountSaveVerify({
    accountForm,
    persistedAccountForm,
    authTypeChanged,
    updateProviderVerification,
    setAccount,
    setAccounts,
    setAccountForm,
    setConnectionReport,
    setCredentialStatus,
    setCredentialVerification,
    setStatus,
  });

  const {
    createNewAccount,
    removeCurrentAccount,
    setDefaultAccount,
  } = useAccountProvisioning({
    accounts,
    accountForm,
    newAccountForm,
    query,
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
    setCredentialStatus,
    setCredentialVerification,
    setStatus,
    onAccountCreated,
    loadMeta,
    loadMessages,
  });
  const {
    discoverImapFolders,
    mapImapMailbox,
    createAndMapImapMailbox,
    runSyncDryRun,
    syncImapHistoryPage,
  } = useAccountSyncOperations({
    accountForm,
    folderId,
    query,
    filter,
    setImapProbe,
    setImapMailboxes,
    setStatus,
    loadMeta,
    loadMessages,
  });

  const applyProviderPreset = useCallback((preset: AccountProviderPreset) => {
    setAccountForm((current) => (
      current
        ? {
            ...current,
            provider: preset.provider,
            imap_host: incomingHostForProtocol(preset, current.incoming_protocol),
            smtp_host: preset.smtp_host,
            auth_type: preset.auth_type,
          }
        : current
    ));
    setStatus(`${preset.label} 服务商预设已填入，可继续保存和测试连接`);
  }, [setAccountForm, setStatus]);

  const applyNewAccountPreset = useCallback((preset: AccountProviderPreset) => {
    setNewAccountForm((current) => ({
      ...current,
      provider: preset.provider,
      imap_host: incomingHostForProtocol(preset, current.incoming_protocol),
      smtp_host: preset.smtp_host,
      auth_type: preset.auth_type,
    }));
    setStatus(`${preset.label} 预设已填入新账号表单`);
  }, [setNewAccountForm, setStatus]);

  const [connectionTestRunning, setConnectionTestRunning] = useState(false);
  const [connectionTestFeedback, setConnectionTestFeedback] = useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);
  const connectionTestRequestRef = useRef(0);

  useEffect(() => {
    connectionTestRequestRef.current += 1;
    setConnectionTestRunning(false);
    setConnectionTestFeedback(null);
  }, [accountForm?.id]);

  const testConnection = useCallback(async () => {
    const requestId = connectionTestRequestRef.current + 1;
    connectionTestRequestRef.current = requestId;
    if (!accountForm) {
      const message = '请先添加邮箱账号';
      setConnectionTestFeedback({ tone: 'error', message });
      setStatus(message);
      return null;
    }
    setConnectionTestRunning(true);
    setConnectionTestFeedback(null);
    try {
      const report = await invoke<ConnectionReport>(IPC.TestConnection, { accountId: accountForm.id });
      if (requestId !== connectionTestRequestRef.current) return report;
      setConnectionReport(report);
      const feedback = connectionTestFeedbackForReport(report);
      setConnectionTestFeedback(feedback);
      setStatus(feedback.message);
      return report;
    } catch (error) {
      const message = `测试连接失败：${errorText(error)}`;
      if (requestId === connectionTestRequestRef.current) {
        setConnectionTestFeedback({ tone: 'error', message });
        setStatus(message);
      }
      throw error;
    } finally {
      if (requestId === connectionTestRequestRef.current) setConnectionTestRunning(false);
    }
  }, [accountForm, setConnectionReport, setStatus]);

  const verifyContextRef = useRef({ accountForm, generation: 0 });
  const verifyPromiseRef = useRef<Promise<CredentialVerificationReport> | null>(null);
  if (verifyContextRef.current.accountForm !== accountForm) {
    verifyContextRef.current = { accountForm, generation: verifyContextRef.current.generation + 1 };
    verifyPromiseRef.current = null;
  }
  useEffect(() => () => { verifyContextRef.current.generation += 1; }, []);
  const verifyAccountCredentials = useCallback((): Promise<CredentialVerificationReport> => {
    if (verifyPromiseRef.current) return verifyPromiseRef.current;
    if (!accountForm) return Promise.reject(new Error('请先选择要验证的邮箱账号。'));
    const target = accountForm;
    const generation = verifyContextRef.current.generation;
    const isCurrent = () => generation === verifyContextRef.current.generation;
    const pending = invoke<CredentialVerificationReport>(IPC.VerifyAccountCredentials, { accountId: target.id })
      .then((report) => {
        if (!isCurrent()) return report;
        if (report.account_email !== target.email) throw new Error('登录验证返回了不匹配的账号，请重新验证。');
        setCredentialVerification(report);
        if (!['credential_error', 'verification_stale'].includes(report.status)) {
          updateProviderVerification(target.provider, credentialVerificationPatch(report, target.auth_type));
        }
        setStatus(report.message);
        return report;
      }).catch((error): CredentialVerificationReport => {
        if (isCurrent()) throw error;
        return { account_email: target.email, authenticated: false, status: 'verification_stale',
          checked_at: new Date().toISOString(), checks: [], message: '已忽略过期的登录验证结果。' };
      }).finally(() => { if (isCurrent()) verifyPromiseRef.current = null; });
    verifyPromiseRef.current = pending;
    return pending;
  }, [accountForm, setCredentialVerification, setStatus, updateProviderVerification]);

  return {
    isDirty,
    authTypeChanged,
    authTypeChangeNotice,
    accountSettingsSaving,
    saveAndVerifyReport,
    saveAndVerifyRunning,
    resetSaveAndVerifyReport,
    updateProviderVerification,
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
    discoverImapFolders,
    mapImapMailbox,
    createAndMapImapMailbox,
    runSyncDryRun,
    syncImapHistoryPage,
  };
}
