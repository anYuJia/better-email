import { describe, expect, it } from 'vitest';
import {
  defaultNotificationPolicy,
  formatBytes,
  formatDate,
  formatListDate,
  messageDateGroup,
  localDateKey,
  messageMatchesLocalDateRange,
  messageMatchesLocalDateTimeRange,
  resolveLocalDateTimeRange,
  mailboxListPreview,
  newMailNotificationDecision,
  newMailNotificationBody,
  notificationThreadScopeKey,
  prefixedSubject,
  plainTextPreview,
  quoteMessage,
  replyThreadingHeaders,
  remoteImageTrustInput,
  senderDomain,
  syncIntervalMs,
  syncStatusLabel,
  bodyLooksLikeHtml,
  htmlHasRenderableContent,
  htmlHasRemoteVisualContent,
  isMessageBodyCorrupted,
  parseMailtoUrl,
  compareDomains,
} from './mailUtils';
import { providerCompatibilityMatrix, providerPresets } from './providerCatalog';

describe('mail UI utilities', () => {
  it('uses calendar boundaries for compact list dates and preserves cross-year context', () => {
    const now = new Date(2026, 0, 1, 10, 30);
    expect(formatListDate(new Date(2026, 0, 1, 9, 5).toISOString(), now)).toBe('09:05');
    expect(formatListDate(new Date(2025, 11, 31, 0, 1).toISOString(), now)).toBe('昨天');
    expect(formatListDate(new Date(2025, 11, 30, 23, 59).toISOString(), now)).toBe('2025/12/30');
    expect(formatListDate(new Date(2026, 0, 2, 0, 1).toISOString(), now)).toBe('1/2');
    expect(formatListDate('unknown', now)).toBe('unknown');
  });
  it('formats invalid dates without destroying the source value', () => {
    expect(formatDate('not-a-date')).toBe('not-a-date');
  });

  it('shows the year only for dates outside the current year', () => {
    const now = new Date();
    const thisYear = new Date(now.getFullYear(), 6, 11, 14, 30, 0).toString();
    const lastYear = new Date(now.getFullYear() - 1, 6, 11, 14, 30, 0).toString();
    const nextYear = new Date(now.getFullYear() + 1, 6, 11, 14, 30, 0).toString();

    expect(formatDate(thisYear)).not.toContain(`/${now.getFullYear()}`);
    expect(formatDate(lastYear)).toContain(String(now.getFullYear() - 1));
    expect(formatDate(nextYear)).toContain(String(now.getFullYear() + 1));
  });

  it('groups message dates into stable mailbox sections', () => {
    const now = new Date(2026, 6, 11, 14, 30, 0);

    expect(messageDateGroup(new Date(2026, 6, 11, 1, 0, 0).toString(), now)).toEqual({ id: 'today', label: '今天' });
    expect(messageDateGroup(new Date(2026, 6, 10, 23, 59, 0).toString(), now)).toEqual({ id: 'yesterday', label: '昨天' });
    expect(messageDateGroup(new Date(2026, 6, 8, 12, 0, 0).toString(), now)).toEqual({
      id: 'this-week',
      label: '本周早些时候',
    });
    expect(messageDateGroup(new Date(2026, 5, 30, 12, 0, 0).toString(), now)).toEqual({ id: 'earlier', label: '更早' });
    expect(messageDateGroup('not-a-date', now)).toEqual({ id: 'unknown', label: '时间未知' });
  });

  it('compares date ranges by local calendar dates, including both boundaries', () => {
    const start = new Date(2026, 6, 11, 0, 5).toISOString();
    const end = new Date(2026, 6, 12, 23, 55).toISOString();
    expect(localDateKey(start)).toBe('2026-07-11');
    expect(messageMatchesLocalDateRange(start, '2026-07-11', '2026-07-12')).toBe(true);
    expect(messageMatchesLocalDateRange(end, '2026-07-11', '2026-07-12')).toBe(true);
    expect(messageMatchesLocalDateRange(new Date(2026, 6, 10, 23, 59).toISOString(), '2026-07-11', '2026-07-12')).toBe(false);
    expect(messageMatchesLocalDateRange('not-a-date', '2026-07-11', '2026-07-12')).toBe(false);
  });

  it('validates local date-time ranges, supports 24:00:00, and includes seconds', () => {
    const range = {
      startDate: '2026-12-31',
      startTime: '24:00:00',
      endDate: '2027-01-01',
      endTime: '00:00:00',
    };
    expect(resolveLocalDateTimeRange(range).valid).toBe(true);
    expect(messageMatchesLocalDateTimeRange(new Date(2026, 11, 31, 23, 59, 59).toISOString(), range)).toBe(false);
    expect(messageMatchesLocalDateTimeRange(new Date(2027, 0, 1, 0, 0, 0).toISOString(), range)).toBe(true);
    expect(messageMatchesLocalDateTimeRange(new Date(2027, 0, 1, 0, 0, 1).toISOString(), range)).toBe(false);
    expect(resolveLocalDateTimeRange({ ...range, startTime: '24:00:01' }).valid).toBe(false);
    expect(resolveLocalDateTimeRange({ ...range, startDate: '2026-02-30' }).valid).toBe(false);
    expect(resolveLocalDateTimeRange({ ...range, startDate: '2027-01-02' }).valid).toBe(false);
  });

  it('formats attachment sizes for common mail UI ranges', () => {
    expect(formatBytes(42)).toBe('42 B');
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });

  it('detects cached full RFC822 messages so the reader can refetch clean text', () => {
    const rawMessage = [
      'Received: from ucmail53.sendcloud.io (ucmail53.sendcloud.io [120.132.55.96])',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<p>正文</p>',
    ].join('\r\n');

    expect(isMessageBodyCorrupted(rawMessage)).toBe(true);
    expect(isMessageBodyCorrupted('Received: from a trusted sender\n正文内容')).toBe(false);
    expect(isMessageBodyCorrupted('<p>Content-Type: text/html</p>')).toBe(false);
  });

  it('adds reply and forward prefixes only when needed', () => {
    expect(prefixedSubject('Quarterly update', 'Re')).toBe('Re: Quarterly update');
    expect(prefixedSubject('回复: Quarterly update', 'Re')).toBe('回复: Quarterly update');
    expect(prefixedSubject('Fwd: Quarterly update', 'Fwd')).toBe('Fwd: Quarterly update');
    expect(prefixedSubject('', 'Fwd')).toBe('Fwd: (无主题)');
  });

  it('cleans raw and escaped HTML from mailbox list previews', () => {
    expect(plainTextPreview('<!doctype html><html><body><div style="font-family: system-ui;">你好&nbsp;世界</div></body></html>'))
      .toBe('你好 世界');
    expect(plainTextPreview('&lt;div style=&quot;font-family: system-ui;&quot;&gt;周雪莹王欣答辩PPT&lt;/div&gt;'))
      .toBe('周雪莹王欣答辩PPT');
    expect(plainTextPreview('<script>alert(1)</script><p>正文</p>')).toBe('正文');
  });

  it('builds mailbox previews without showing remote-header placeholders', () => {
    expect(mailboxListPreview({
      body: '<p>完整正文</p>',
      sanitized_html: '',
      snippet: '短摘要',
    })).toBe('完整正文');
    expect(mailboxListPreview({
      body: '',
      sanitized_html: '&lt;p&gt;安全正文&lt;/p&gt;',
      snippet: '短摘要',
    })).toBe('安全正文');
    expect(mailboxListPreview({
      body: '',
      sanitized_html: '',
      snippet: '远端邮件头已同步，打开邮件后自动获取正文。',
    })).toBe('');
    expect(mailboxListPreview({
      body: '',
      sanitized_html: '',
      snippet: '普通摘要',
    })).toBe('普通摘要');
    expect(mailboxListPreview({
      body: '',
      sanitized_html: '',
      snippet: '!doctype html',
    })).toBe('');
    expect(mailboxListPreview({
      body: '',
      sanitized_html: '',
      snippet: 'div style="font-family: -apple-system, system-ui;"',
    })).toBe('');
  });

  it('does not cache the header-only empty preview and refreshes once the body arrives', () => {
    const headerOnly = mailboxListPreview({
      id: 6001,
      body: '',
      sanitized_html: '',
      snippet: '远端邮件头已同步，打开邮件后自动获取正文。',
    });
    expect(headerOnly).toBe('');
    // 正文到达后同一 id 必须立即返回正文预览，而不是旧空预览。
    const withBody = mailboxListPreview({
      id: 6001,
      body: '<p>完整正文</p>',
      sanitized_html: '',
      snippet: '远端邮件头已同步，打开邮件后自动获取正文。',
    });
    expect(withBody).toBe('完整正文');
  });

  it('invalidates the cached preview when snippet or body changes', () => {
    expect(mailboxListPreview({
      id: 6002,
      body: '',
      sanitized_html: '',
      snippet: '第一版摘要',
    })).toBe('第一版摘要');
    expect(mailboxListPreview({
      id: 6002,
      body: '',
      sanitized_html: '',
      snippet: '第二版摘要',
    })).toBe('第二版摘要');
    expect(mailboxListPreview({
      id: 6002,
      body: '<p>正文</p>',
      sanitized_html: '',
      snippet: '第二版摘要',
    })).toBe('正文');
  });

  it('reuses the cached preview when the preview inputs are unchanged', () => {
    const first = mailboxListPreview({
      id: 6003,
      body: '<p>正文</p>',
      sanitized_html: '',
      snippet: '摘要',
    });
    const second = mailboxListPreview({
      id: 6003,
      body: '<p>正文</p>',
      sanitized_html: '',
      snippet: '摘要',
    });
    expect(first).toBe('正文');
    expect(second).toBe(first);
  });

  it('quotes message bodies for reply and forward drafts', () => {
    const quoted = quoteMessage({
      sender_name: 'Ada',
      sender_email: 'ada@example.com',
      received_at: 'bad-date',
      subject: '',
      body: 'Line one\nLine two',
      snippet: 'Fallback snippet',
    });

    expect(quoted).toContain('发件人：Ada <ada@example.com>');
    expect(quoted).toContain('时间：bad-date');
    expect(quoted).toContain('主题：(无主题)');
    expect(quoted).toContain('> Line one\n> Line two');

    const htmlQuoted = quoteMessage({
      sender_name: 'Security',
      sender_email: 'security@example.com',
      received_at: 'bad-date',
      subject: 'HTML message',
      body: '<p>Rendered body</p><p>Original ending &lt;draft&gt;.</p><img src="https://example.com/open.png">',
      snippet: 'Rendered body',
    });
    expect(htmlQuoted).toContain('> Rendered body');
    expect(htmlQuoted).toContain('> Original ending <draft>.');
    expect(htmlQuoted).not.toContain('<img');

    const plainMarkupSample = quoteMessage({
      sender_name: 'Dev',
      sender_email: 'dev@example.com',
      received_at: 'bad-date',
      subject: 'Code sample',
      body: 'Use <a href="x">link</a> and <span>tag</span> literally.',
      snippet: 'snippet',
    });
    expect(plainMarkupSample).toContain('> Use <a href="x">link</a> and <span>tag</span> literally.');
  });

  it('builds and deduplicates standards-compatible reply threading headers', () => {
    expect(
      replyThreadingHeaders({
        message_id_header: '<latest@example.com>',
        in_reply_to_header: '<parent@example.com>',
        references_header: '<root@example.com> <parent@example.com>',
      }),
    ).toEqual({
      in_reply_to: '<latest@example.com>',
      references: '<root@example.com> <parent@example.com> <latest@example.com>',
    });
    expect(replyThreadingHeaders({ message_id_header: 'imap-42' })).toBeNull();
  });

  it('maps sync modes to conservative background intervals', () => {
    expect(syncIntervalMs('manual')).toBeNull();
    expect(syncIntervalMs('1min')).toBe(60 * 1000);
    expect(syncIntervalMs('5min')).toBe(5 * 60 * 1000);
    expect(syncIntervalMs('15min')).toBe(15 * 60 * 1000);
    expect(syncIntervalMs('30min')).toBe(30 * 60 * 1000);
    expect(syncIntervalMs('60min')).toBe(60 * 60 * 1000);
    expect(syncIntervalMs('push')).toBe(5 * 60 * 1000);
    expect(syncIntervalMs('2min')).toBeNull();
  });

  it('summarizes sync runs for background status and notifications', () => {
    const run = {
      imported_messages: 3,
      finished_at: 'not-a-date',
      message: 'IMAP 邮件头同步完成：INBOX 扫描 10 封，新增 3 封。',
    };

    expect(syncStatusLabel(run)).toBe('not-a-date · IMAP 邮件头同步完成：INBOX 扫描 10 封，新增 3 封。');
    expect(newMailNotificationBody(run)).toBe('已同步 3 封新邮件');
    expect(newMailNotificationBody({ ...run, imported_messages: 0 })).toBeNull();
    // 历史补同步（有导入但无新邮件）不应触发新邮件提醒。
    expect(newMailNotificationBody({ ...run, new_messages: 0 })).toBeNull();
  });

  it('shows sender and content when only one new message arrives', () => {
    const run = {
      imported_messages: 5,
      new_messages: 1,
      finished_at: 'not-a-date',
      message: '同步完成',
    };
    const messages = [
      {
        sender_name: 'Ada',
        sender_email: 'ada@example.com',
        subject: 'Review',
        snippet: '项目已经完成，详情见附件。',
      },
    ];

    expect(newMailNotificationDecision(run, defaultNotificationPolicy, messages))
      .toMatchObject({ reason: 'send', body: 'Ada · 项目已经完成，详情见附件。' });
  });

  it('falls back to subject when a single message has no usable content preview', () => {
    const run = {
      imported_messages: 1,
      new_messages: 1,
      finished_at: 'not-a-date',
      message: '同步完成',
    };
    const messages = [{
      sender_name: 'Ada',
      sender_email: 'ada@example.com',
      subject: 'Review',
      snippet: '远端邮件头已同步',
    }];

    expect(newMailNotificationDecision(run, defaultNotificationPolicy, messages))
      .toMatchObject({ reason: 'send', body: 'Ada · Review' });
  });

  it('does not notify when only history backfill is imported', () => {
    const run = {
      imported_messages: 25,
      new_messages: 0,
      finished_at: 'not-a-date',
      message: '同步完成',
    };
    const messages = Array.from({ length: 25 }, (_, index) => ({
      sender_name: `Sender ${index}`,
      sender_email: `sender${index}@example.com`,
      subject: `Message ${index}`,
    }));

    expect(newMailNotificationDecision(run, defaultNotificationPolicy, messages))
      .toMatchObject({ body: null, reason: 'no-new-mail' });
  });

  it('applies quiet hours and VIP notification policy', () => {
    const run = {
      imported_messages: 2,
      finished_at: 'not-a-date',
      message: '同步完成',
    };
    const messages = [
      { sender_name: 'Ada', sender_email: 'ada@example.com', subject: 'Review' },
      { sender_name: 'Grace', sender_email: 'grace@example.com', subject: 'FYI' },
    ];

    expect(
      newMailNotificationDecision(
        run,
        {
          quietHoursEnabled: true,
          quietStart: '22:00',
          quietEnd: '08:00',
          vipOnly: false,
          vipSenders: '',
          mutedAccounts: '',
          priorityAccounts: '',
        },
        messages,
        new Date('2026-07-09T23:30:00'),
      ),
    ).toMatchObject({ body: null, reason: 'quiet-hours' });

    expect(
      newMailNotificationDecision(
        run,
        {
          quietHoursEnabled: true,
          quietStart: '22:00',
          quietEnd: '08:00',
          vipOnly: false,
          vipSenders: 'ada@example.com',
          mutedAccounts: '',
          priorityAccounts: '',
        },
        messages,
        new Date('2026-07-09T23:30:00'),
      ),
    ).toMatchObject({ reason: 'send', vipMatches: 1 });

    expect(
      newMailNotificationDecision(
        run,
        {
          quietHoursEnabled: false,
          quietStart: '22:00',
          quietEnd: '08:00',
          vipOnly: true,
          vipSenders: 'boss@example.com',
          mutedAccounts: '',
          priorityAccounts: '',
        },
        messages,
      ),
    ).toMatchObject({ body: null, reason: 'vip-only-no-match' });
  });

  it('applies per-account notification routing for multi-account mailboxes', () => {
    const run = {
      imported_messages: 3,
      finished_at: 'not-a-date',
      message: '统一同步完成',
    };
    const messages = [
      { account_id: 1, account_email: 'work@example.com', sender_name: 'PM', sender_email: 'pm@example.com', subject: 'Roadmap' },
      { account_id: 2, account_email: 'archive@example.com', sender_name: 'Robot', sender_email: 'bot@example.com', subject: 'Digest' },
      { account_id: 3, account_email: 'ops@example.com', sender_name: 'Ops', sender_email: 'ops@example.com', subject: 'Alert' },
    ];

    expect(
      newMailNotificationDecision(
        run,
        {
          quietHoursEnabled: true,
          quietStart: '22:00',
          quietEnd: '08:00',
          vipOnly: false,
          vipSenders: '',
          mutedAccounts: 'archive@example.com',
          priorityAccounts: 'ops@example.com',
        },
        messages,
        new Date('2026-07-09T23:30:00'),
      ),
    ).toMatchObject({ reason: 'send', priorityMatches: 1, mutedMatches: 1 });

    expect(
      newMailNotificationDecision(
        { ...run, imported_messages: 1 },
        {
          quietHoursEnabled: false,
          quietStart: '22:00',
          quietEnd: '08:00',
          vipOnly: false,
          vipSenders: '',
          mutedAccounts: 'work@example.com',
          priorityAccounts: '',
        },
        messages,
      ),
    ).toMatchObject({ body: null, reason: 'account-muted', mutedMatches: 1 });
  });

  it('filters muted threads by account and reports only active notification mail', () => {
    const run = {
      imported_messages: 2,
      finished_at: 'not-a-date',
      message: '统一同步完成',
    };
    const messages = [
      {
        account_id: 1,
        account_email: 'work@example.com',
        thread_key: 'msgid:<shared@example.com>',
        sender_name: 'Work Robot',
        sender_email: 'robot@example.com',
        subject: 'Muted work digest',
      },
      {
        account_id: 2,
        account_email: 'personal@example.com',
        thread_key: 'msgid:<shared@example.com>',
        sender_name: 'Personal Robot',
        sender_email: 'robot@example.com',
        subject: 'Visible personal digest',
      },
    ];
    const mutedScope = notificationThreadScopeKey(messages[0]);

    expect(mutedScope).toBe('1:msgid:<shared@example.com>');
    expect(
      newMailNotificationDecision(
        run,
        undefined,
        messages,
        new Date('2026-07-11T10:00:00'),
        [mutedScope],
      ),
    ).toMatchObject({
      body: 'Personal Robot · Visible personal digest',
      reason: 'send',
      threadMutedMatches: 1,
    });
    expect(
      newMailNotificationDecision(
        { ...run, imported_messages: 1 },
        undefined,
        messages,
        new Date('2026-07-11T10:00:00'),
        [mutedScope],
      ),
    ).toMatchObject({
      body: null,
      reason: 'thread-muted',
      threadMutedMatches: 1,
    });
  });

  it('keeps provider presets aligned with the compatibility matrix', () => {
    expect(providerCompatibilityMatrix).toHaveLength(4);
    expect(providerPresets).toHaveLength(providerCompatibilityMatrix.length);
    expect(providerCompatibilityMatrix.every((provider) => provider.imap_host.includes(':'))).toBe(true);
    expect(providerCompatibilityMatrix.every((provider) => provider.smtp_host.includes(':'))).toBe(true);
    expect(providerCompatibilityMatrix.filter((provider) => provider.auth_type === 'oauth2').map((provider) => provider.id)).toEqual([
      'gmail',
      'outlook',
    ]);
    expect(providerCompatibilityMatrix.filter((provider) => provider.auth_type === 'password').map((provider) => provider.id)).toEqual([
      'qq',
      'netease',
    ]);
    expect(providerCompatibilityMatrix.find((provider) => provider.id === 'netease')?.tested_status).toBe('verified');
  });

  it('builds remote image trust inputs for senders and domains', () => {
    expect(senderDomain('Ada@Example.COM')).toBe('example.com');
    expect(remoteImageTrustInput(7, 'Ada@Example.COM', 'sender')).toEqual({
      account_id: 7,
      scope: 'sender',
      value: 'ada@example.com',
    });
    expect(remoteImageTrustInput(7, 'Ada@Example.COM', 'domain')).toEqual({
      account_id: 7,
      scope: 'domain',
      value: 'example.com',
    });
  });

  describe('HTML and remote image visual content detection', () => {
    it('detects if body looks like HTML', () => {
      expect(bodyLooksLikeHtml('plain text')).toBe(false);
      expect(bodyLooksLikeHtml('<p>html paragraph</p>')).toBe(true);
      expect(bodyLooksLikeHtml('<!DOCTYPE html><html>')).toBe(true);
    });

    it('detects if HTML has renderable content', () => {
      expect(htmlHasRenderableContent('<img src="cid:abc">')).toBe(true);
      expect(htmlHasRenderableContent('   ')).toBe(false);
      expect(htmlHasRenderableContent('some text')).toBe(true);
      expect(htmlHasRenderableContent('<div>   </div>')).toBe(false);
    });

    it('detects if HTML has remote visual content like td background or css background-image', () => {
      // img src
      expect(htmlHasRemoteVisualContent('<img src="https://example.com/a.png">')).toBe(true);
      // source src
      expect(htmlHasRemoteVisualContent('<source src="https://example.com/a.png">')).toBe(true);
      // td background
      expect(htmlHasRemoteVisualContent('<td background="https://example.com/bg.png"></td>')).toBe(true);
      // inline css background-image
      expect(htmlHasRemoteVisualContent('<div style="background-image: url(\'https://example.com/bg.png\')"></div>')).toBe(true);
      // inline css background
      expect(htmlHasRemoteVisualContent('<div style="background: url(\'https://example.com/bg.png\')"></div>')).toBe(true);
      // negative cases
      expect(htmlHasRemoteVisualContent('<img src="cid:local.png">')).toBe(false);
      expect(htmlHasRemoteVisualContent('<img src="/local/path.png">')).toBe(false);
      // 协议相对远程图片也必须识别为远程视觉内容
      expect(htmlHasRemoteVisualContent('<img src="//tracker.example/a.png">')).toBe(true);
      expect(htmlHasRemoteVisualContent('<td background="//cdn.example.com/bg.png"></td>')).toBe(true);
      expect(htmlHasRemoteVisualContent('<div style="background: url(\'//cdn.example.com/bg.png\')"></div>')).toBe(true);
    });
  });

  describe('parseMailtoUrl and compareDomains tests', () => {
    it('parses mailto urls correctly handling multiple query params', () => {
      const parsed = parseMailtoUrl('mailto:alice@example.com?to=bob@example.com&cc=charlie@example.com&bcc=david@example.com&subject=Hello%20World&body=Hello%20body');
      expect(parsed.to).toBe('alice@example.com,bob@example.com');
      expect(parsed.cc).toBe('charlie@example.com');
      expect(parsed.bcc).toBe('david@example.com');
      expect(parsed.subject).toBe('Hello World');
      expect(parsed.body).toBe('Hello body');
    });

    it('ignores case for mailto scheme', () => {
      const parsed = parseMailtoUrl('MAILTO:alice@example.com?CC=team@example.com&SUBJECT=Hello+Team&BODY=First%20line');
      expect(parsed.to).toBe('alice@example.com');
      expect(parsed.cc).toBe('team@example.com');
      expect(parsed.subject).toBe('Hello Team');
      expect(parsed.body).toBe('First line');
    });

    it('clears raw and decoded control characters and tolerates encoding errors', () => {
      const parsed = parseMailtoUrl('mailto:alice@example.com\x00\x1f?subject=%C2&body=Hello%0D%0ABcc%3Aevil%40example.com');
      expect(parsed.to).toBe('alice@example.com');
      expect(parsed.subject).toBe('%C2');
      expect(parsed.body).toBe('Hello Bcc:evil@example.com');
    });

    it('compares domains ignoring www differences and avoiding partial matching issues', () => {
      expect(compareDomains('www.paypal.com', 'paypal.com')).toBe(true);
      expect(compareDomains('paypal.com', 'paypal.com.evil.example')).toBe(false);
      expect(compareDomains('paypal.com', 'PAYPAL.COM')).toBe(true);
    });
  });
});

describe('plainTextPreview entity decoding', () => {
  it('decodes astral-plane numeric entities without mojibake', () => {
    expect(plainTextPreview('前缀 &#128512; 后缀')).toContain('😀');
    expect(plainTextPreview('前缀 &#x1F600; 后缀')).toContain('😀');
    expect(plainTextPreview('&#128512;')).not.toMatch(/[\uFFFD\uE000-\uF8FF]/);
  });

  it('keeps chinese text intact', () => {
    expect(plainTextPreview('这是一封中文草稿，用于测试乱码问题。')).toContain('这是一封中文草稿');
  });

  it('rejects out-of-range entity values', () => {
    expect(plainTextPreview('&#0;')).not.toContain('\u0000');
    expect(plainTextPreview('&#999999999;')).not.toContain('\uFFFD');
  });
});
