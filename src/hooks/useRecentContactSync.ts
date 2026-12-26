import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { logError } from '../app/logger';
import type { RecentContactSyncReport } from '../app/types';
import { IPC } from '../ipc/commands';
import { invoke } from '../tauriBridge';
import { errorText } from '../app/errorText';

type RecentContactSyncOptions = {
  accountsLength: number;
  accountId?: number | null;
  initialAccountListLoaded: boolean;
  gateActive: boolean;
  onboardingActive: boolean;
  refreshContacts: () => Promise<unknown>;
  setStatus: Dispatch<SetStateAction<string>>;
  showToast?: (text: string) => void;
};

export default function useRecentContactSync({
  accountsLength,
  accountId,
  initialAccountListLoaded,
  gateActive,
  onboardingActive,
  refreshContacts,
  setStatus,
  showToast,
}: RecentContactSyncOptions) {
  const [scanBusy, setScanBusy] = useState(false);
  const scanBusyRef = useRef(false);
  const initialScanCheckedRef = useRef(false);

  const scanRecentContacts = useCallback(async () => {
    if (scanBusyRef.current) return;
    scanBusyRef.current = true;
    setScanBusy(true);
    setStatus('正在扫描所有邮件头并同步联系人…');
    try {
      const scanArgs = accountId === undefined
        ? { initialOnly: false }
        : { initialOnly: false, accountId };
      const report = await invoke<RecentContactSyncReport>(IPC.ScanRecentContacts, scanArgs);
      await refreshContacts();
      setStatus(`最近联系人同步完成：发现 ${report.discovered_contacts} 位，新增 ${report.created} 位`);
      showToast?.(`最近联系人同步成功：新增 ${report.created} 位`);
    } catch (error) {
      logError(error);
      setStatus(`最近联系人同步失败：${errorText(error)}`);
    } finally {
      scanBusyRef.current = false;
      setScanBusy(false);
    }
  }, [accountId, refreshContacts, setStatus, showToast]);

  useEffect(() => {
    if (
      initialScanCheckedRef.current
      || !initialAccountListLoaded
      || accountsLength === 0
      || gateActive
      || onboardingActive
    ) return;
    initialScanCheckedRef.current = true;
    let active = true;
    void invoke<boolean>(IPC.ShouldAutoScanRecentContacts)
      .then(async (needed) => {
        if (!active || !needed) return;
        if (scanBusyRef.current) return;
        scanBusyRef.current = true;
        setScanBusy(true);
        try {
          // The first pass is intentionally global: a newly logged-in user
          // should get contacts from every mailbox/account, not only the
          // currently selected account or Sent folder.
          await invoke<RecentContactSyncReport>(IPC.ScanRecentContacts, { initialOnly: true });
          if (active) await refreshContacts();
        } catch (error) {
          logError(error);
          if (active) setStatus(`首次联系人同步失败：${errorText(error)}`);
        } finally {
          scanBusyRef.current = false;
          setScanBusy(false);
        }
      })
      .catch((error) => {
        logError(error);
        if (active) setStatus(`无法检查首次联系人同步状态：${errorText(error)}`);
      });
    return () => { active = false; };
  }, [accountId, accountsLength, gateActive, initialAccountListLoaded, onboardingActive, refreshContacts, setStatus]);

  return { scanBusy, initialScanBusy: scanBusy, scanRecentContacts };
}
