import { describe, expect, it } from 'vitest';
import {
  canonicalRecipientEmails,
  parseRecipientInput,
  recipientErrorMessage,
  recipientFieldIssues,
  recipientSendBlockReason,
  uniqueRecipientEmails,
} from './recipientAddresses';

describe('recipientAddresses', () => {
  it('parses mixed separators and display names', () => {
    const result = parseRecipientInput('Ada <ADA@example.com>， grace@example.com;\nlin@example.com\t');
    expect(result.valid.map((token) => token.email)).toEqual([
      'ADA@example.com',
      'grace@example.com',
      'lin@example.com',
    ]);
    expect(result.invalid).toHaveLength(0);
  });

  it('deduplicates case-insensitively and reports invalid tokens', () => {
    const result = parseRecipientInput('ada@example.com, ADA@example.com, broken-address');
    expect(result.valid.map((token) => token.normalized)).toEqual(['ada@example.com']);
    expect(result.duplicates).toHaveLength(1);
    expect(result.invalid).toHaveLength(1);
    expect(recipientErrorMessage(result.invalid.length, result.duplicates.length)).toBe('1 个地址格式不正确，请修改或删除；1 个重复地址已去掉');
  });

  it('removes addresses already used by another recipient field', () => {
    const blocked = canonicalRecipientEmails('to@example.com', 'cc@example.com');
    expect(uniqueRecipientEmails(['CC@example.com', 'bcc@example.com'], blocked)).toEqual(['bcc@example.com']);
  });

  it('collects malformed entries for every recipient field', () => {
    const issues = recipientFieldIssues({
      to: 'lead@example.com，broken-address，',
      cc: 'ok@example.com',
      bcc: '密送坏地址; 另一个坏地址',
    });
    expect(issues.map((issue) => [issue.field, issue.label, issue.invalid.map((token) => token.raw)])).toEqual([
      ['to', '收件人', ['broken-address']],
      ['bcc', '密送', ['密送坏地址', '另一个坏地址']],
    ]);
  });

  it('blocks sending and scheduling while any recipient field holds a malformed entry', () => {
    expect(recipientSendBlockReason({ to: 'lead@example.com, broken-address', cc: '', bcc: '' }))
      .toBe('收件人中有 1 个地址格式不正确，请修改或删除后再发送。');
    expect(recipientSendBlockReason({ to: 'lead@example.com', cc: '', bcc: 'nope' }))
      .toBe('密送中有 1 个地址格式不正确，请修改或删除后再发送。');
    expect(recipientSendBlockReason({ to: 'lead@example.com', cc: 'c@broken', bcc: 'x@,y@' }))
      .toBe('抄送、密送中有 3 个地址格式不正确，请修改或删除后再发送。');
  });

  it('requires a deliverable recipient when fields are otherwise well formed', () => {
    expect(recipientSendBlockReason({ to: '   ', cc: '', bcc: '' })).toBe('请先填写收件人');
    expect(recipientSendBlockReason({ to: 'lead@example.com', cc: '', bcc: '' })).toBeNull();
    expect(recipientSendBlockReason({ to: 'Ada <ada@example.com>, grace@example.com', cc: 'cc@example.com', bcc: '' })).toBeNull();
  });
});
