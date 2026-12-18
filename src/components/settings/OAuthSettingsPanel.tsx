import {
  ExternalLink,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from '../icons';
import type {
  OAuthCallbackReport,
  OAuthRefreshReport,
  OAuthSession,
  OAuthStartReport,
  OAuthTokenExchangeReport,
} from '../../app/types';
import { formatDate } from '../../mailUtils';
import { AnimatedDisclosure, SettingsButton, SettingsSection } from './shared';

type OAuthSettingsPanelProps = {
  authType: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  callbackState: string;
  callbackCode: string;
  report: OAuthStartReport | null;
  callbackReport: OAuthCallbackReport | null;
  exchangeReport: OAuthTokenExchangeReport | null;
  refreshReport: OAuthRefreshReport | null;
  sessions: OAuthSession[];
  onClientIdChange: (value: string) => void;
  onClientSecretChange: (value: string) => void;
  onRedirectUriChange: (value: string) => void;
  onCallbackStateChange: (value: string) => void;
  onCallbackCodeChange: (value: string) => void;
  onStart: () => void;
  onRefresh: () => void;
  onCompleteCallback: () => void;
  onWaitForCallback: () => void;
  onExchange: (sessionId: number) => void;
};

export default function OAuthSettingsPanel({
  authType,
  clientId,
  clientSecret,
  redirectUri,
  callbackState,
  callbackCode,
  report,
  callbackReport,
  exchangeReport,
  refreshReport,
  sessions,
  onClientIdChange,
  onClientSecretChange,
  onRedirectUriChange,
  onCallbackStateChange,
  onCallbackCodeChange,
  onStart,
  onRefresh,
  onCompleteCallback,
  onWaitForCallback,
  onExchange,
}: OAuthSettingsPanelProps) {
  const latestSession = sessions[0] ?? null;
  const authorizationStatus = latestSession ? ({
    authorization_pending: '等待浏览器授权',
    code_received: '已收到授权，等待完成连接',
    token_stored: '授权已保存',
    token_exchange_failed: '授权未完成，请重试',
  }[latestSession.status] ?? '请检查授权状态') : '尚未授权';

  return (
    <>
      <section className="settings-auth-guide" data-settings-section="auth">
        <span>
          {authType === 'oauth2' ? <ShieldCheck size={17} /> : <KeyRound size={17} />}
        </span>
        <div>
          <strong>{authType === 'oauth2' ? '邮箱登录' : '授权码登录'}</strong>
          <p>
            {authType === 'oauth2'
              ? '通过 Gmail 或 Outlook 的官方登录页面，授权 Better Email 访问邮箱。'
              : '使用邮箱提供的授权码或应用专用密码登录。'}
          </p>
        </div>
      </section>

      {authType === 'oauth2' && (
        <>
          <section className="settings-oauth-primary" data-settings-section="auth">
            <span>
              <strong>浏览器授权</strong>
              <small>
                {latestSession
                  ? `${authorizationStatus} · 发起于 ${formatDate(latestSession.created_at)}`
                  : authorizationStatus}
              </small>
            </span>
            <SettingsButton
              variant="primary"
              icon={<ExternalLink size={14} />}
              onClick={onStart}
            >
              {latestSession ? '重新授权' : '开始授权'}
            </SettingsButton>
            {!clientId.trim() && <em>开始前需要在高级设置中填写 OAuth2 Client ID</em>}
          </section>
          <AnimatedDisclosure
            className="settings-provider-advanced settings-oauth-advanced"
            summary={(
              <>
                <span>
                  <strong>自带 OAuth 客户端（高级）</strong>
                  <em>Client ID 仅保留到本次应用运行结束，Client Secret 不会持久化</em>
                </span>
                <b>{clientId.trim() ? '已配置 Client ID' : '等待配置'}</b>
              </>
            )}
          >
            <div className="settings-provider-advanced-content">
              <SettingsSection
                title="OAuth2 连接流程"
                description="PKCE、回调、Token 交换与刷新"
                badge={<span className="st-badge st-badge-neutral">{sessions.length} 个会话</span>}
                dataSection="auth"
              >
                <div className="settings-oauth-grid">
                  <label>
                    OAuth2 Client ID
                    <input
                      value={clientId}
                      onChange={(event) => onClientIdChange(event.target.value)}
                      placeholder="Gmail / Outlook 应用 Client ID"
                    />
                  </label>
                  <label>
                    Redirect URI
                    <input
                      value={redirectUri}
                      onChange={(event) => onRedirectUriChange(event.target.value)}
                    />
                  </label>
                  <label>
                    Client Secret（可选）
                    <input
                      value={clientSecret}
                      onChange={(event) => onClientSecretChange(event.target.value)}
                      placeholder="桌面 PKCE 通常可留空"
                      type="password"
                    />
                  </label>
                </div>
                <div className="st-actions">
                  <SettingsButton icon={<RefreshCw size={14} />} onClick={onRefresh}>
                    刷新已保存 Token
                  </SettingsButton>
                </div>
                {report && (
                  <div className="settings-oauth-result">
                    <strong>{report.provider} · Session #{report.session_id}</strong>
                    <span>{report.code_verifier_hint}</span>
                    <small>Scopes: {report.scopes.join(', ')}</small>
                    <em>State: {report.state}</em>
                  </div>
                )}
                <div className="settings-oauth-callback">
                  <input
                    value={callbackState}
                    onChange={(event) => onCallbackStateChange(event.target.value)}
                    placeholder="回调 state"
                  />
                  <input
                    value={callbackCode}
                    onChange={(event) => onCallbackCodeChange(event.target.value)}
                    placeholder="授权码 code"
                    type="password"
                  />
                  <SettingsButton onClick={onCompleteCallback}>记录回调授权码</SettingsButton>
                  <SettingsButton onClick={onWaitForCallback}>监听本地回调</SettingsButton>
                </div>
                {callbackReport && (
                  <div className="settings-oauth-result">
                    <strong>{callbackReport.provider} · {callbackReport.status}</strong>
                    <span>Session #{callbackReport.session_id}</span>
                    <small>{callbackReport.message}</small>
                  </div>
                )}
                {exchangeReport && (
                  <div className="settings-oauth-result">
                    <strong>{exchangeReport.provider} · {exchangeReport.status}</strong>
                    <span>Session #{exchangeReport.session_id}</span>
                    <small>
                      {exchangeReport.expires_at
                        ? `Access token 过期时间：${formatDate(exchangeReport.expires_at)}`
                        : exchangeReport.message}
                    </small>
                  </div>
                )}
                {refreshReport && (
                  <div className="settings-oauth-result">
                    <strong>{refreshReport.provider} · {refreshReport.status}</strong>
                    <span>{refreshReport.message}</span>
                    <small>Access token 过期时间：{formatDate(refreshReport.expires_at)}</small>
                  </div>
                )}
                {sessions.length > 0 && (
                  <div className="settings-oauth-sessions">
                    {sessions.slice(0, 3).map((session) => (
                      <div key={session.id}>
                        <strong>{session.provider} · {session.status}</strong>
                        <span>{formatDate(session.created_at)} · {session.redirect_uri}</span>
                        <small>{session.scopes.join(', ')}</small>
                        {(session.status === 'code_received' || session.status === 'token_exchange_failed') && (
                          <button type="button" onClick={() => onExchange(session.id)}>
                            交换并保存 Token
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </SettingsSection>
            </div>
          </AnimatedDisclosure>
        </>
      )}
    </>
  );
}
