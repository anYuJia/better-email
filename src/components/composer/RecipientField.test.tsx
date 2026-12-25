import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react';
import RecipientField from './RecipientField';
import type { ContactSearchEntry } from './contactSuggestions';

afterEach(() => {
  cleanup();
});

const contacts: ContactSearchEntry[] = [
  { contact: { id: 1, account_id: 1, name: 'Ada Chen', email: 'ada@example.com', aliases: [], vip: false, message_count: 0, last_seen_at: '' }, searchText: 'ada@example.com ada chen' },
  { contact: { id: 2, account_id: 1, name: 'Bob Lin', email: 'bob@example.com', aliases: [], vip: false, message_count: 0, last_seen_at: '' }, searchText: 'bob@example.com bob lin' },
  { contact: { id: 3, account_id: 1, name: 'Carol Wu', email: 'carol@example.com', aliases: [], vip: false, message_count: 0, last_seen_at: '' }, searchText: 'carol@example.com carol wu' },
];

function renderField(onChange = vi.fn()) {
  return render(
    <div>
      <RecipientField
        label="收件人"
        placeholder="输入收件人"
        value=""
        contactSearchEntries={contacts}
        onChange={onChange}
      />
      <input aria-label="下一个输入框" />
    </div>,
  );
}

function recipientInput(): HTMLInputElement {
  return screen.getByLabelText('收件人') as HTMLInputElement;
}

async function openSuggestions(input: HTMLInputElement) {
  input.focus();
  fireEvent.change(input, { target: { value: 'ada' } });
  await act(async () => {});
}

describe('RecipientField keyboard', () => {
  it('exposes the input as an owned list autocomplete combobox', () => {
    renderField();
    const input = screen.getByRole('combobox', { name: '收件人' });
    expect(input.getAttribute('aria-haspopup')).toBe('listbox');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('autocorrect')).toBe('off');
  });

  it('does not open contacts until the user types a query', async () => {
    renderField();
    const input = recipientInput();
    fireEvent.focus(input);
    await act(async () => {});
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('exposes ARIA combobox/listbox state while suggestions are open', async () => {
    renderField();
    const input = recipientInput();
    await openSuggestions(input);
    const listbox = screen.getByRole('listbox');
    expect(listbox).toBeDefined();
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(listbox.id);
  });

  it('commits the visible suggestion on Tab without cancelling native focus traversal', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    await openSuggestions(input);
    expect(screen.getByRole('option').tabIndex).toBe(-1);
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    await act(async () => {});
    expect(onChange).toHaveBeenCalledWith('ada@example.com');
    expect(input.value).toBe('');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('leaves Shift+Tab free without choosing a suggestion or modifying text', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    await openSuggestions(input);
    expect(fireEvent.keyDown(input, { key: 'Tab', shiftKey: true })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('ada');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('commits a valid unmatched email on Tab but preserves incomplete input', () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'new@example.com' } });
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith('new@example.com');
    onChange.mockClear();
    fireEvent.change(input, { target: { value: 'unfinished@' } });
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    expect(input.value).toBe('unfinished@');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps focus in the field when Escape closes the suggestions', async () => {
    renderField();
    const input = recipientInput();
    await openSuggestions(input);
    expect(screen.getByRole('listbox')).toBeDefined();

    fireEvent.keyDown(input, { key: 'Escape' });
    await act(async () => {});
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(input);
  });

  it('uses ArrowDown and Enter to accept a suggestion', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    await openSuggestions(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(expect.stringContaining('ada@example.com'));
  });

  it('never commits a dismissed contact on Enter or Tab', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    await openSuggestions(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('ada');
    expect(screen.getByRole('status').textContent).toContain('完整邮箱地址');
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not confirm a contact while IME owns Tab', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    await openSuggestions(input);
    fireEvent.compositionStart(input);
    expect(fireEvent.keyDown(input, { key: 'Tab', isComposing: true, keyCode: 229 })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('ada');
  });

  it.each(['Tab', 'Enter'])('preserves a complete typed address over the fuzzy default match on %s', async (key) => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    input.focus();
    fireEvent.change(input, { target: { value: 'a@example.com' } });
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
    fireEvent.keyDown(input, { key });
    expect(onChange).toHaveBeenLastCalledWith('a@example.com');
  });

  it('honors a deliberately highlighted contact over a complete typed address', () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    input.focus();
    fireEvent.change(input, { target: { value: 'a@example.com' } });
    expect(screen.getByRole('option').textContent).toContain('ada@example.com');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onChange).toHaveBeenLastCalledWith('ada@example.com');
  });

  it('does not treat IME Enter as recipient confirmation', async () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'hanhan' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.compositionEnd(input, { data: '涵涵', target: { value: '涵涵' } });
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('涵涵');
  });
});

function ControlledField({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <RecipientField
        label="收件人"
        placeholder="输入收件人"
        value={value}
        contactSearchEntries={contacts}
        onChange={setValue}
      />
      <span data-testid="field-value">{value}</span>
    </div>
  );
}

describe('RecipientField keeps malformed entries editable', () => {
  it('keeps the invalid part of a mixed paste instead of filtering it out', () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'lead@example.com,broken-address,' } });

    expect(onChange).toHaveBeenLastCalledWith('lead@example.com, broken-address');
    expect(input.value).toBe('');
    expect(screen.getByRole('status').textContent).toBe('1 个地址格式不正确，请修改或删除');
    expect(screen.getByRole('button', { name: '移除 lead@example.com' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '移除 broken-address' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '修改 broken-address' })).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the invalid part when the batch is pasted from the clipboard', () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'lead@example.com,broken-address,' },
    });

    expect(onChange).toHaveBeenLastCalledWith('lead@example.com, broken-address');
    expect(screen.getByRole('button', { name: '修改 broken-address' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('1 个地址格式不正确，请修改或删除');
  });

  it('handles Chinese separators, newlines, tabs and a trailing separator', () => {
    const onChange = vi.fn();
    renderField(onChange);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.paste(input, {
      clipboardData: { getData: () => '甲 <a@example.com>；b@example.com\nbroken-one\tcarol@example.com，' },
    });

    expect(onChange).toHaveBeenLastCalledWith('甲 <a@example.com>, b@example.com, broken-one, carol@example.com');
    expect(screen.getByRole('status').textContent).toContain('1 个地址格式不正确');

    fireEvent.change(input, { target: { value: 'c@example.com;' } });
    expect(onChange).toHaveBeenLastCalledWith('甲 <a@example.com>, b@example.com, broken-one, carol@example.com, c@example.com');
    expect(input.value).toBe('');
  });

  it('lets the user delete an invalid entry and clears the field error', () => {
    render(<ControlledField initial="lead@example.com, broken-address" />);
    expect(screen.getByRole('status').textContent).toBe('1 个地址格式不正确，请修改或删除');
    fireEvent.click(screen.getByRole('button', { name: '移除 broken-address' }));
    expect(screen.getByTestId('field-value').textContent).toBe('lead@example.com');
    expect(screen.queryByRole('status')).toBeNull();
    expect(recipientInput().getAttribute('aria-invalid')).toBeNull();
  });

  it('moves an invalid chip back into the input so it can be corrected in place', async () => {
    render(<ControlledField initial="lead@example.com, broken-address" />);
    fireEvent.click(screen.getByRole('button', { name: '修改 broken-address' }));
    const input = recipientInput();
    expect(input.value).toBe('broken-address');
    await act(async () => {});
    fireEvent.change(input, { target: { value: 'broken@example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('field-value').textContent).toBe('lead@example.com, broken@example.com');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps an unfinished entry as an editable chip when focus leaves the field', () => {
    render(<ControlledField initial="" />);
    const input = recipientInput();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'unfinished@' } });
    fireEvent.blur(input);
    expect(screen.getByTestId('field-value').textContent).toBe('unfinished@');
    expect(screen.getByRole('status').textContent).toBe('1 个地址格式不正确，请修改或删除');
    expect(screen.getByRole('button', { name: '修改 unfinished@' })).toBeTruthy();
  });
});
