import { describe, expect, it } from 'vitest';
import { buildComposerPrefillDraft, hasComposerPrefill } from './composerPrefill';
import { emptyDraft } from './composerConfig';

describe('hasComposerPrefill', () => {
  it('is false for missing fields or only whitespace', () => {
    expect(hasComposerPrefill(undefined)).toBe(false);
    expect(hasComposerPrefill({})).toBe(false);
    expect(hasComposerPrefill({ to: '   ', subject: '' })).toBe(false);
  });

  it('is true when any field has visible text', () => {
    expect(hasComposerPrefill({ subject: '周报' })).toBe(true);
    expect(hasComposerPrefill({ bcc: ' a@b.com ' })).toBe(true);
  });
});

describe('buildComposerPrefillDraft', () => {
  it('applies the account and every prefill field onto the empty draft', () => {
    const draft = buildComposerPrefillDraft(emptyDraft, 7, {
      to: 'ada@example.com', cc: 'cc@example.com', subject: '主题', body: '正文',
    });
    expect(draft).toEqual({
      ...emptyDraft,
      account_id: 7,
      to: 'ada@example.com',
      cc: 'cc@example.com',
      bcc: '',
      subject: '主题',
      body: '正文',
    });
  });

  it('falls back to empty strings when fields are missing', () => {
    const draft = buildComposerPrefillDraft(emptyDraft, 3, undefined);
    expect(draft.account_id).toBe(3);
    expect(draft.to).toBe('');
    expect(draft.cc).toBe('');
    expect(draft.bcc).toBe('');
    expect(draft.subject).toBe('');
    expect(draft.body).toBe('');
  });
});
