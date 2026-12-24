import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Account, MailIdentity, Message } from '../app/types';
import { invoke } from '../tauriBridge';
import useComposeFromMessage from './useComposeFromMessage';

vi.mock('../tauriBridge', () => ({ invoke: vi.fn() }));

const message: Message = {
  id: 7,
  account_id: 1,
  account_email: 'me@example.com',
  folder_id: 10,
  folder_role: 'inbox',
  sender_name: 'Ada',
  sender_email: 'ada@example.com',
  recipients: 'me@example.com',
  cc: '',
  bcc: '',
  subject: 'Roadmap',
  snippet: 'Original',
  body: 'Original body',
  sanitized_html: '',
  security_warnings: [],
  received_at: '2026-08-23T12:00:00.000Z',
  is_read: true,
  is_starred: false,
  has_attachments: false,
  snoozed_until: '',
  labels: [],
  attachment_count: 0,
  remote_mailbox: 'INBOX',
  remote_uid: 42,
  message_id_header: '<roadmap@example.com>',
};

describe('useComposeFromMessage quick-reply handoff', () => {
  it.each(['reply', 'replyAll'] as const)('uses the resolver for an implicit %s and lets an explicit empty body override it', async (mode) => {
    const openComposer = vi.fn();
    const resolveReplyPrefill = vi.fn(() => '已有快速回复');
    const { result } = renderHook(() => useComposeFromMessage({
      account: null, openComposer, resolveReplyPrefill, setStatus: vi.fn(),
    }));
    await act(async () => { await result.current.composeFromMessage(message, mode); });
    expect(openComposer.mock.calls[0][0].body).toMatch(/^已有快速回复\n\n/);
    expect(resolveReplyPrefill).toHaveBeenCalledWith(message);
    resolveReplyPrefill.mockClear();
    await act(async () => { await result.current.composeFromMessage(message, mode, ''); });
    expect(openComposer.mock.calls[1][0].body).not.toContain('已有快速回复');
    expect(resolveReplyPrefill).not.toHaveBeenCalled();
    await act(async () => { await result.current.composeFromMessage(message, mode, '显式内容'); });
    expect(openComposer.mock.calls[2][0].body).toMatch(/^显式内容\n\n/);
    expect(resolveReplyPrefill).not.toHaveBeenCalled();
  });

  it('preserves named mailboxes when replying to all recipients', async () => {
    const openComposer = vi.fn();
    const { result } = renderHook(() => useComposeFromMessage({
      account: null, openComposer, setStatus: vi.fn(),
    }));
    const recipients = '"Doe, Jane" <jane@example.com>;lead@example.com';
    await act(async () => { await result.current.composeFromMessage({ ...message, recipients }, 'replyAll'); });
    expect(openComposer.mock.calls[0][0].cc).toBe('"Doe, Jane" <jane@example.com>, lead@example.com');
  });

  it('retains original Cc and other accounts while excluding the sender, the source mailbox and its aliases', async () => {
    const openComposer = vi.fn();
    const account = { id: 2, email: 'other@example.com' } as Account;
    vi.mocked(invoke).mockResolvedValueOnce([{ account_id: 1, email: 'alias@example.com' }]);
    const { result } = renderHook(() => useComposeFromMessage({
      account, identities: [{ account_id: 2, email: account.email } as MailIdentity], openComposer, setStatus: vi.fn(),
    }));
    const original = {
      ...message, recipients: 'Me <ME@example.com>, Ada <ADA@example.com>, "Doe, Jane" <jane@example.com>',
      cc: 'Review <review@example.com>; JANE@example.com; ALIAS@example.com; other@example.com; malformed',
      bcc: 'hidden@example.com',
    };
    await act(async () => { await result.current.composeFromMessage(original, 'replyAll', '已填写的回复'); });
    expect(invoke).toHaveBeenCalledWith('list_identities', { accountId: 1 });
    expect(openComposer.mock.calls[0][0]).toMatchObject({
      account_id: 1, to: original.sender_email, bcc: '',
      cc: '"Doe, Jane" <jane@example.com>, Review <review@example.com>, other@example.com, malformed',
      body: expect.stringMatching(/^已填写的回复/),
    });
  });

  it('lets a newer forward supersede a reply-all waiting for another account’s identities', async () => {
    let release!: (value: MailIdentity[]) => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<MailIdentity[]>((resolve) => { release = resolve; }));
    const openComposer = vi.fn();
    const { result } = renderHook(() => useComposeFromMessage({
      account: { id: 2 } as Account, openComposer, setStatus: vi.fn(),
    }));
    let pending!: Promise<boolean>;
    act(() => { pending = result.current.composeFromMessage(message, 'replyAll'); });
    await act(async () => { await result.current.composeFromMessage(message, 'forward'); });
    await act(async () => { release([]); expect(await pending).toBe(false); });
    expect(openComposer).toHaveBeenCalledTimes(1);
    expect(openComposer.mock.calls[0][0]).toMatchObject({ to: '', cc: '', bcc: '', subject: 'Fwd: Roadmap' });
  });

  it.each([
    ['reply', ''],
    ['replyAll', 'Review <review@example.com>'],
  ] as const)('addresses a %s on a sent message to its original correspondents', async (mode, cc) => {
    const openComposer = vi.fn();
    const { result } = renderHook(() => useComposeFromMessage({
      account: null, openComposer, setStatus: vi.fn(),
    }));
    const sent = {
      ...message, folder_role: 'sent' as const, sender_email: message.account_email,
      recipients: '"Doe, Jane" <jane@example.com>; jane@example.com',
      cc: 'Review <review@example.com>, me@example.com, JANE@example.com', bcc: 'hidden@example.com',
    };
    await act(async () => { await result.current.composeFromMessage(sent, mode); });
    expect(openComposer.mock.calls[0][0]).toMatchObject({ to: '"Doe, Jane" <jane@example.com>', cc, bcc: '' });
  });

  it('never resolves or includes reply text in a forward', async () => {
    const openComposer = vi.fn();
    const resolveReplyPrefill = vi.fn(() => '不应转发的快速回复');
    const { result } = renderHook(() => useComposeFromMessage({
      account: null, openComposer, resolveReplyPrefill, setStatus: vi.fn(),
    }));
    await act(async () => { await result.current.composeFromMessage(message, 'forward'); });
    await act(async () => { await result.current.composeFromMessage(message, 'forward', '也不应带入'); });
    expect(resolveReplyPrefill).not.toHaveBeenCalled();
    for (const [draft] of openComposer.mock.calls) {
      expect(draft.body).not.toContain('不应');
      expect(draft.body).toContain('> Original body');
    }
  });

  it('places the existing quick reply before the quoted message and explains that the source remains', async () => {
    const openComposer = vi.fn();
    const setStatus = vi.fn();
    const { result } = renderHook(() => useComposeFromMessage({
      account: null,
      openComposer,
      setStatus,
    }));

    await act(async () => {
      await result.current.composeFromMessage(message, 'reply', '转到写信窗口\n');
    });

    const draft = openComposer.mock.calls[0]?.[0];
    expect(draft.body).toMatch(/^转到写信窗口\n\n/);
    expect(draft.body).toContain('> Original body');
    expect(openComposer.mock.calls[0]?.[1]).toEqual({ replaceExisting: true });
    expect(setStatus).toHaveBeenLastCalledWith('已在写信窗口继续回复');
  });
});
