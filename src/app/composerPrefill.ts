import type { DraftInput } from './types';

export type ComposerPrefillFields = {
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body?: string;
};

/** 预填字段里是否有任一非空值（用于决定是否替换当前已打开的写信草稿）。 */
export function hasComposerPrefill(fields: ComposerPrefillFields | undefined): boolean {
  return Boolean(fields && Object.values(fields).some((value) => value?.trim()));
}

/** 以空草稿为底，套用账号与预填字段生成新邮件草稿。 */
export function buildComposerPrefillDraft(
  baseDraft: DraftInput,
  accountId: number,
  fields: ComposerPrefillFields | undefined,
): DraftInput {
  return {
    ...baseDraft,
    account_id: accountId,
    to: fields?.to || '',
    cc: fields?.cc || '',
    bcc: fields?.bcc || '',
    subject: fields?.subject || '',
    body: fields?.body || '',
  };
}
