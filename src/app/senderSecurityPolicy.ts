import type { Account } from './types';

export type SenderSecurityInput = {
  account: Account | null;
  senderDomain: string;
  senderTrusted: boolean;
  securityWarnings: string[] | undefined;
};

export type SenderSecurityFlags = {
  hasRemoteImageWarning: boolean;
  senderIsExternal: boolean;
  externalBlocked: boolean;
  warnExternalSender: boolean;
  interceptsHttps: boolean;
};

/**
 * 发件人域名与当前账号域名不同即视为外部发件人；大小写与首尾空白不敏感。
 */
export function isExternalSender(accountEmail: string | null | undefined, senderDomain: string): boolean {
  const accountDomain = (accountEmail?.split('@')[1] ?? '').trim().toLowerCase();
  const senderDomainValue = senderDomain.trim().toLowerCase();
  return Boolean(accountDomain && senderDomainValue && senderDomainValue !== accountDomain);
}

/**
 * 阅读区针对当前邮件的发件人安全判定：远程图片警告、外部发件人拦截/提醒、
 * HTTPS 链接拦截开关。逻辑自 App.tsx 原样迁出。
 */
export function resolveSenderSecurityFlags({
  account,
  senderDomain,
  senderTrusted,
  securityWarnings,
}: SenderSecurityInput): SenderSecurityFlags {
  const hasRemoteImageWarning = Boolean(
    securityWarnings?.some((warning) => warning.includes('远程图片')),
  ) && !senderTrusted;
  const senderIsExternal = isExternalSender(account?.email, senderDomain);
  const externalBlocked = Boolean(
    account?.block_external_mailboxes && senderIsExternal,
  );
  const warnExternalSender = Boolean(
    account?.warn_external_senders && senderIsExternal && !externalBlocked,
  );
  const interceptsHttps = account?.intercept_https_links !== false;
  return {
    hasRemoteImageWarning,
    senderIsExternal,
    externalBlocked,
    warnExternalSender,
    interceptsHttps,
  };
}
