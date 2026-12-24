import { memo, type ComponentProps } from 'react';
import AccountLoginRecovery from './AccountLoginRecovery';

type Props = {
  accounts: ComponentProps<typeof AccountLoginRecovery>['accounts'];
  accountScope: ComponentProps<typeof AccountLoginRecovery>['accountScope'];
  nativeSettings: ComponentProps<typeof AccountLoginRecovery>['nativeSettings'];
  changeAccountScope: ComponentProps<typeof AccountLoginRecovery>['changeAccountScope'];
  selectSettingsAccount: ComponentProps<typeof AccountLoginRecovery>['selectSettingsAccount'];
  openSection: ComponentProps<typeof AccountLoginRecovery>['openSection'];
  onRepairCredentials: ComponentProps<typeof AccountLoginRecovery>['onRepairCredentials'];
  repairError: ComponentProps<typeof AccountLoginRecovery>['repairError'];
  refreshError: string | null | undefined;
  isBackgroundSyncRunning: boolean;
  onRefreshRetry: () => void;
  deleteRefreshError: string | null | undefined;
  onDeleteRefreshRetry: () => void;
};

/** 独立的 memo 边界：输入写信/快速回复/搜索时，列表上方的提示不参与整页重渲染。 */
function MessageListNotice({
  accounts,
  accountScope,
  nativeSettings,
  changeAccountScope,
  selectSettingsAccount,
  openSection,
  onRepairCredentials,
  repairError,
  refreshError,
  isBackgroundSyncRunning,
  onRefreshRetry,
  deleteRefreshError,
  onDeleteRefreshRetry,
}: Props) {
  return (
    <>
      <AccountLoginRecovery
        accounts={accounts}
        accountScope={accountScope}
        nativeSettings={nativeSettings}
        changeAccountScope={changeAccountScope}
        selectSettingsAccount={selectSettingsAccount}
        openSection={openSection}
        onRepairCredentials={onRepairCredentials}
        repairError={repairError}
      />
      {refreshError && <div className="message-list-refresh-error" role="status">
        <span>同步未完成 · {refreshError}</span>
        <button type="button" disabled={isBackgroundSyncRunning} onClick={onRefreshRetry}>重试同步</button>
      </div>}
      {deleteRefreshError && <div className="message-list-refresh-error" role="alert">
        <span>{deleteRefreshError}</span>
        <button type="button" onClick={onDeleteRefreshRetry}>重试刷新</button>
      </div>}
    </>
  );
}

export default memo(MessageListNotice);
