import type {
  Account,
  OAuthCallbackReport,
  OAuthRefreshReport,
  OAuthSession,
  OAuthStartReport,
  OAuthTokenExchangeReport,
} from '../../../app/types';
import OAuthSettingsPanel from '../OAuthSettingsPanel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import { SettingsBadge, SettingsSection, SettingsField } from '../shared';

type AuthenticationSettingsPageProps = {
  accountForm: Account;
  authTypeChanged: boolean;
  authTypeChangeNotice: string | null;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthRedirectUri: string;
  oauthCallbackState: string;
  oauthCallbackCode: string;
  oauthReport: OAuthStartReport | null;
  oauthCallbackReport: OAuthCallbackReport | null;
  oauthExchangeReport: OAuthTokenExchangeReport | null;
  oauthRefreshReport: OAuthRefreshReport | null;
  oauthSessions: OAuthSession[];
  onAccountFormChange: (account: Account) => void;
  onOauthClientIdChange: (value: string) => void;
  onOauthClientSecretChange: (value: string) => void;
  onOauthRedirectUriChange: (value: string) => void;
  onOauthCallbackStateChange: (value: string) => void;
  onOauthCallbackCodeChange: (value: string) => void;
  onStartOAuth2Pkce: () => void;
  onRefreshOAuth2Token: () => void;
  onCompleteOAuth2Callback: () => void;
  onWaitForOAuth2Callback: () => void;
  onExchangeOAuth2Token: (sessionId: number) => void;
};

const authTypeItems = [
  { value: 'password', label: '应用专用密码 / 授权码' },
  { value: 'oauth2', label: 'OAuth2 Token' },
];

export default function AuthenticationSettingsPage({
  accountForm,
  authTypeChanged,
  authTypeChangeNotice,
  oauthClientId,
  oauthClientSecret,
  oauthRedirectUri,
  oauthCallbackState,
  oauthCallbackCode,
  oauthReport,
  oauthCallbackReport,
  oauthExchangeReport,
  oauthRefreshReport,
  oauthSessions,
  onAccountFormChange,
  onOauthClientIdChange,
  onOauthClientSecretChange,
  onOauthRedirectUriChange,
  onOauthCallbackStateChange,
  onOauthCallbackCodeChange,
  onStartOAuth2Pkce,
  onRefreshOAuth2Token,
  onCompleteOAuth2Callback,
  onWaitForOAuth2Callback,
  onExchangeOAuth2Token,
}: AuthenticationSettingsPageProps) {
  return (
    <>
      <SettingsSection
        title="登录方式"
        description="选择登录认证方式"
        badge={<SettingsBadge tone="info">{accountForm.auth_type === 'oauth2' ? 'OAuth2' : '密码/授权码'}</SettingsBadge>}
        dataSection="auth"
      >
        <SettingsField label="登录方式" labelMode="static">
          <Select
            items={authTypeItems}
            value={accountForm.auth_type}
            onValueChange={(nextAuthType) => {
              if (!nextAuthType) return;
              onAccountFormChange({ ...accountForm, auth_type: nextAuthType });
            }}
          >
            <SelectTrigger
              className="settings-select-trigger settings-select-trigger--wide"
              aria-label="登录方式"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              className="settings-select-content"
              alignItemWithTrigger={false}
            >
              {authTypeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsField>
        {authTypeChanged && authTypeChangeNotice && (
          <p className="settings-auth-change-notice" role="status">
            {authTypeChangeNotice}
          </p>
        )}
      </SettingsSection>

      <OAuthSettingsPanel
        authType={accountForm.auth_type}
        clientId={oauthClientId}
        clientSecret={oauthClientSecret}
        redirectUri={oauthRedirectUri}
        callbackState={oauthCallbackState}
        callbackCode={oauthCallbackCode}
        report={oauthReport}
        callbackReport={oauthCallbackReport}
        exchangeReport={oauthExchangeReport}
        refreshReport={oauthRefreshReport}
        sessions={oauthSessions}
        onClientIdChange={onOauthClientIdChange}
        onClientSecretChange={onOauthClientSecretChange}
        onRedirectUriChange={onOauthRedirectUriChange}
        onCallbackStateChange={onOauthCallbackStateChange}
        onCallbackCodeChange={onOauthCallbackCodeChange}
        onStart={onStartOAuth2Pkce}
        onRefresh={onRefreshOAuth2Token}
        onCompleteCallback={onCompleteOAuth2Callback}
        onWaitForCallback={onWaitForOAuth2Callback}
        onExchange={onExchangeOAuth2Token}
      />
    </>
  );
}
