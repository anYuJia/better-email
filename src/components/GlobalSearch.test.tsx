import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import GlobalSearch, { type GlobalSearchProps } from './GlobalSearch';

const globalStyles = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/global.css'), 'utf8');

afterEach(() => { cleanup(); vi.useRealTimers(); });

function SearchHarness(props: Partial<GlobalSearchProps> = {}) {
  const [query, setQuery] = useState('季度报告');
  return <GlobalSearch
    searchInputRef={null} query={query} appliedQuery="" searchScope="folder"
    messages={[]} shortcutLabel="⌘ K" onSearchSubmit={(event) => event.preventDefault()}
    onQueryChange={setQuery} onSearchScopeChange={vi.fn()}
    onClearSearch={() => setQuery('')} onApplySearchShortcut={setQuery} {...props}
  />;
}

describe('GlobalSearch keyboard and focus continuity', () => {
  it('shows the actual named inbox or the effective all-account fallback', () => {
    const view = render(<SearchHarness searchScope="account" searchAccountEmail="work@example.com" />);
    expect(screen.getByLabelText('搜索范围：work@example.com').textContent).toContain('work@example.com');
    view.rerender(<SearchHarness searchScope="account" searchAccountEmail={null} />);
    const scope = screen.getByLabelText('搜索范围：全部已同步邮箱');
    fireEvent.click(scope);
    expect(screen.getByRole('menuitemradio', { name: '全部账号' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('menuitemradio', { name: '当前账号' })).toBeNull();
  });

  it('does not replace the typed search when the pointer rests over a suggestion', () => {
    const applyShortcut = vi.fn();
    render(<SearchHarness onApplySearchShortcut={applyShortcut} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.mouseEnter(screen.getByRole('option', { name: '未读' }));
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true);
    expect(applyShortcut).not.toHaveBeenCalled();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('keeps Home/End available for text editing until suggestion navigation starts', () => {
    render(<SearchHarness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    expect(fireEvent.keyDown(input, { key: 'Home' })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'End' })).toBe(true);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.mouseEnter(screen.getByRole('option', { name: '发件人' }));
    expect(fireEvent.keyDown(input, { key: 'Home' })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'End' })).toBe(true);
    fireEvent.change(input, { target: { value: '年度报告' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('全部');
    fireEvent.keyDown(input, { key: 'End' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('星标');
    expect(document.querySelectorAll('.search-suggestion-panel .active')).toHaveLength(1);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((input as HTMLInputElement).value).toBe('is:starred 年度报告');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('clears stale selection semantics when the list closes on submit or blur', () => {
    vi.useFakeTimers();
    render(<SearchHarness />);
    const input = screen.getByRole('combobox');
    for (const dismiss of ['submit', 'blur']) {
      fireEvent.focus(input);
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input.hasAttribute('aria-activedescendant')).toBe(true);
      if (dismiss === 'submit') fireEvent.submit(screen.getByRole('search'));
      else { fireEvent.blur(input); act(() => vi.advanceTimersByTime(120)); }
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(input.getAttribute('aria-expanded')).toBe('false');
      expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    }
  });

  it('returns focus to the input after clearing, with object and callback refs', () => {
    const objectRef = createRef<HTMLInputElement>();
    const callbackRef = vi.fn();
    for (const searchInputRef of [objectRef, callbackRef]) {
      const view = render(<SearchHarness searchInputRef={searchInputRef} />);
      const input = screen.getByRole('combobox');
      const clear = screen.getByRole('button', { name: '清空搜索' });
      clear.focus();
      fireEvent.click(clear);
      expect(document.activeElement).toBe(input);
      expect((input as HTMLInputElement).value).toBe('');
      expect(screen.queryByRole('button', { name: '清空搜索' })).toBeNull();
      if (searchInputRef === objectRef) expect(objectRef.current).toBe(input);
      else expect(callbackRef).toHaveBeenCalledWith(input);
      view.unmount();
    }
    expect(objectRef.current).toBeNull();
    expect(callbackRef).toHaveBeenLastCalledWith(null);
  });

  it('does not intercept suggestion keys during Chinese composition or show partial counts as search totals', () => {
    render(<SearchHarness />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.compositionStart(input);
    for (const key of ['ArrowDown', 'Enter', 'Escape']) expect(fireEvent.keyDown(input, { key })).toBe(true);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(screen.getByRole('listbox').textContent).toContain('搜索方式');
    expect(screen.getByRole('listbox').textContent).not.toContain('0 封');
  });

  it('displays quick filter chips when focusing an empty query and applies syntax on click', () => {
    const applyShortcut = vi.fn();
    render(<SearchHarness query="" onApplySearchShortcut={applyShortcut} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    expect(screen.getByRole('region', { name: '快速筛选' })).toBeDefined();
    const unreadChip = screen.getByRole('button', { name: /未读邮件/ });
    expect(unreadChip.tabIndex).toBe(0);
    unreadChip.focus();
    expect(document.activeElement).toBe(unreadChip);
    fireEvent.click(unreadChip);
    expect(applyShortcut).toHaveBeenCalledWith('is:unread ');
  });

  it('navigates, announces and dismisses the empty-query quick chips from the keyboard', () => {
    render(<SearchHarness query="" />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    const chipsPanel = screen.getByRole('region', { name: '快速筛选' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(chipsPanel.id);
    const chips = screen.getAllByRole('button').filter((node) => node.classList.contains('search-quick-chip'));
    expect(chips).toHaveLength(4);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(chips[0]);
    fireEvent.keyDown(chips[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(chips[1]);
    fireEvent.keyDown(chips[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(chips[2]);
    fireEvent.keyDown(chips[2], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(chips[1]);
    fireEvent.keyDown(chips[1], { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(chips[0]);
    fireEvent.keyDown(chips[0], { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(chips[3]);
    fireEvent.keyDown(chips[3], { key: 'Home' });
    expect(document.activeElement).toBe(chips[0]);
    fireEvent.keyDown(chips[0], { key: 'End' });
    expect(document.activeElement).toBe(chips[3]);

    // Focus stays in the search area while on a chip; the panel stays expanded.
    expect(screen.getByRole('region', { name: '快速筛选' })).toBeDefined();
    expect(input.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(chips[3], { key: 'Escape' });
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('region', { name: '快速筛选' })).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-controls')).toBe(false);
  });

  it('focuses the first or last quick chip with ArrowDown or ArrowUp and closes with Escape', () => {
    render(<SearchHarness query="" />);
    const input = screen.getByRole('combobox');
    const chips = () => screen.getAllByRole('button').filter((node) => node.classList.contains('search-quick-chip'));
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(chips()[3]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: '快速筛选' })).toBeNull();
    expect(document.activeElement).toBe(input);
    // Escape in the empty input closes the chips without changing focus.
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: '快速筛选' })).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('keeps chips open when focus tabs to the scope control and closes after leaving the search box', () => {
    vi.useFakeTimers();
    render(<SearchHarness query="" />);
    const input = screen.getByRole('combobox');
    const scopeTrigger = screen.getByLabelText('搜索范围：当前文件夹');
    fireEvent.focus(input);
    expect(screen.getByRole('region', { name: '快速筛选' })).toBeDefined();

    fireEvent.blur(input, { relatedTarget: scopeTrigger });
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole('region', { name: '快速筛选' })).toBeDefined();
    expect(input.getAttribute('aria-expanded')).toBe('true');

    const outside = document.createElement('button');
    document.body.append(outside);
    fireEvent.blur(scopeTrigger, { relatedTarget: outside });
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('region', { name: '快速筛选' })).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    outside.remove();
  });
});

describe('GlobalSearch cold-start accessibility styles', () => {
  it('keeps the search scope description out of the layout before any composer is loaded', () => {
    const style = document.createElement('style');
    style.textContent = globalStyles;
    document.head.append(style);
    try {
      render(<GlobalSearch
        searchInputRef={null}
        query=""
        appliedQuery=""
        searchScope="folder"
        messages={[]}
        shortcutLabel="⌘ K"
        onSearchSubmit={vi.fn()}
        onQueryChange={vi.fn()}
        onSearchScopeChange={vi.fn()}
        onClearSearch={vi.fn()}
        onApplySearchShortcut={vi.fn()}
      />);
      const input = screen.getByRole('combobox');
      const description = document.getElementById(input.getAttribute('aria-describedby') ?? '') as HTMLElement;
      expect(description.textContent).toContain('仅搜索已同步到本机的邮件');
      const computed = window.getComputedStyle(description);
      expect(computed.position).toBe('absolute');
      expect(computed.width).toBe('1px');
      expect(computed.height).toBe('1px');
      expect(computed.overflow).toBe('hidden');
    } finally {
      style.remove();
    }
  });
});
