import type { MessageSummary } from './types';
import { canonicalRecipientEmails, parseRecipientInput } from '../components/composer/recipientAddresses';

function collectRecipients(fields: string[], seen = new Set<string>()) {
  const recipients: string[] = [];
  for (const field of fields) {
    for (const token of parseRecipientInput(field || '').tokens) {
      if (seen.has(token.normalized)) continue;
      seen.add(token.normalized);
      recipients.push(token.raw);
    }
  }
  return recipients.join(', ');
}

export function replyRecipients(
  message: MessageSummary,
  mode: 'reply' | 'replyAll' = 'reply',
  ownAddresses: string[] = [],
) {
  const outgoing = message.folder_role === 'sent';
  // The visible correspondents on a sent message are its original recipients.
  // A blind-only message requires choosing an address explicitly in the composer.
  const to = outgoing
    ? collectRecipients([message.recipients?.trim() || message.cc])
    : message.sender_email;
  const parsed = parseRecipientInput(to || '');
  const outgoingLabel = parsed.valid.length > 1 ? `${parsed.valid.length} 位收件人（${to}）` : to;
  const label = outgoing ? outgoingLabel : message.sender_name || to;
  const needsAddress = parsed.valid.length === 0 || parsed.invalid.length > 0;
  if (mode === 'reply') return { to, cc: '', label, needsAddress };

  const seen = canonicalRecipientEmails(to, message.sender_email, message.account_email || '', ...ownAddresses);
  const cc = collectRecipients(outgoing ? [message.cc] : [message.recipients, message.cc], seen);
  return { to, cc, label, needsAddress };
}
