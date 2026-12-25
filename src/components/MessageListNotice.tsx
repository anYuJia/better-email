import { Button } from './ui/button';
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
      {deleteRefreshError && <div className="message-list-refresh-error" role="alert">
        <span>{deleteRefreshError}</span>
        <Button variant="inherit" size="auto" type="button" onClick={onDeleteRefreshRetry}>重试刷新</Button>
      </div>}
    </>
  );
}

export default memo(MessageListNotice);
