export const recipientEmailPattern = /^[^\s@,，;；<>]+@[^\s@,，;；<>]+\.[^\s@,，;；<>]+$/;

export type ParsedRecipientToken = {
  raw: string;
  email: string;
  normalized: string;
  valid: boolean;
};

export type RecipientParseResult = {
  tokens: ParsedRecipientToken[];
  valid: ParsedRecipientToken[];
  invalid: ParsedRecipientToken[];
  duplicates: ParsedRecipientToken[];
};

function extractEmail(token: string) {
  const trimmed = token.trim();
  const angleAddress = trimmed.match(/<([^<>]+)>/);
  return (angleAddress?.[1] ?? trimmed).trim();
}

export function splitRecipientTokens(value: string) {
  return value
    .split(/[,，;；\n\t]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

export function parseRecipientToken(raw: string): ParsedRecipientToken {
  const email = extractEmail(raw);
  const normalized = email.toLowerCase();
  return {
    raw: raw.trim(),
    email,
    normalized,
    valid: recipientEmailPattern.test(email),
  };
}

export function parseRecipientInput(value: string): RecipientParseResult {
  const tokens = splitRecipientTokens(value).map(parseRecipientToken);
  const seen = new Set<string>();
  const valid: ParsedRecipientToken[] = [];
  const invalid: ParsedRecipientToken[] = [];
  const duplicates: ParsedRecipientToken[] = [];

  for (const token of tokens) {
    if (!token.valid) {
      invalid.push(token);
      continue;
    }
    if (seen.has(token.normalized)) {
      duplicates.push(token);
      continue;
    }
    seen.add(token.normalized);
    valid.push(token);
  }

  return { tokens, valid, invalid, duplicates };
}

export function canonicalRecipientEmails(...values: string[]) {
  const seen = new Set<string>();
  for (const value of values) {
    for (const token of parseRecipientInput(value).valid) {
      seen.add(token.normalized);
    }
  }
  return seen;
}

export function uniqueRecipientEmails(values: string[], blocked = new Set<string>()) {
  const seen = new Set(blocked);
  const result: string[] = [];
  for (const value of values) {
    const token = parseRecipientToken(value);
    if (!token.valid || seen.has(token.normalized)) continue;
    seen.add(token.normalized);
    result.push(token.email);
  }
  return result;
}

/**
 * Incomplete or malformed entries stay visible and editable in the field (and
 * in drafts); the wording must never claim they were dropped.
 */
export function recipientErrorMessage(invalidCount: number, duplicateCount = 0) {
  const messages: string[] = [];
  if (invalidCount > 0) messages.push(`${invalidCount} 个地址格式不正确，请修改或删除`);
  if (duplicateCount > 0) messages.push(`${duplicateCount} 个重复地址已去掉`);
  return messages.join('；');
}

export type RecipientFieldKey = 'to' | 'cc' | 'bcc';

export const recipientFieldLabels: Record<RecipientFieldKey, string> = {
  to: '收件人',
  cc: '抄送',
  bcc: '密送',
};

const recipientFieldOrder: RecipientFieldKey[] = ['to', 'cc', 'bcc'];

export type RecipientFieldIssue = {
  field: RecipientFieldKey;
  label: string;
  invalid: ParsedRecipientToken[];
};

/** Invalid entries per recipient field; used for inline hints and send gates. */
export function recipientFieldIssues(input: Partial<Record<RecipientFieldKey, string>>): RecipientFieldIssue[] {
  return recipientFieldOrder
    .map((field) => {
      const parsed = parseRecipientInput(input[field] ?? '');
      return { field, label: recipientFieldLabels[field], invalid: parsed.invalid };
    })
    .filter((issue) => issue.invalid.length > 0);
}

/**
 * Blocks sending and scheduled sending while any recipient field still holds a
 * malformed address. Drafts may keep those entries; delivery never may.
 */
export function recipientSendBlockReason(input: Partial<Record<RecipientFieldKey, string>>) {
  const issues = recipientFieldIssues(input);
  if (issues.length > 0) {
    const labels = issues.map((issue) => issue.label).join('、');
    const count = issues.reduce((total, issue) => total + issue.invalid.length, 0);
    return `${labels}中有 ${count} 个地址格式不正确，请修改或删除后再发送。`;
  }
  if (!(input.to ?? '').trim()) return '请先填写收件人';
  if (parseRecipientInput(input.to ?? '').valid.length === 0) return '请先填写有效的收件人地址';
  return null;
}
