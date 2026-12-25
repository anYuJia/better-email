import { lazy, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsFrame from './SettingsFrame';
import { SettingsSearch } from './SettingsNavigationControls';
import MobileSettingsRoot from '../mobile/MobileSettingsRoot';
import type { SettingsSearchEntry, SettingsSectionId } from './settingsNavigation';

vi.mock('./settingsPageLoaders', () => ({ preloadSettingsSection: vi.fn() }));
const scrollIntoView = vi.fn();
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); scrollIntoView.mockClear();
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
});
function setup(initialSearchTarget?: SettingsSearchEntry, CustomContent?: () => React.JSX.Element) {
  let finish!: (value: { default: () => React.JSX.Element }) => void;
  const pending = new Promise<{ default: () => React.JSX.Element }>((resolve) => { finish = resolve; });
  const Content = () => <details data-settings-section="ai-advanced"><summary>高级连接</summary><input aria-label="API 地址" /></details>;
  const ColdAi = lazy(() => pending);
  function Harness() {
    const [section, setSection] = useState<SettingsSectionId>(initialSearchTarget?.section ?? 'general');
    return <SettingsFrame title="设置" activeSection={section} initialSearchTarget={initialSearchTarget} onNavigate={setSection} onTestConnection={() => undefined} onSave={() => undefined} onClose={() => undefined}>
      {section === 'ai' ? <ColdAi /> : <p>{section} 内容</p>}
    </SettingsFrame>;
  }
  const view = render(<Harness />);
  function search() {
    fireEvent.input(screen.getByRole('searchbox', { name: '搜索设置' }), { target: { value: 'AI 连接参数' } });
    fireEvent.click(screen.getByRole('button', { name: /AI 连接参数/ }));
  }
  return { ...view, search, finish: () => finish({ default: CustomContent ?? Content }) };
}

it('traverses desktop settings results with arrow keys and opens the first match from the search field', () => {
  const navigate = vi.fn();
  render(<SettingsSearch mobile={false} expanded={false} onExpandedChange={vi.fn()} onNavigate={navigate} />);
  const input = screen.getByRole('searchbox', { name: '搜索设置' });
  fireEvent.input(input, { target: { value: '邮件' } });
  const results = [...document.querySelectorAll('[data-settings-search-result]')];
  expect(results.length).toBeGreaterThan(1);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(results[0]);
  fireEvent.keyDown(results[0], { key: 'ArrowDown' });
  expect(document.activeElement).toBe(results[1]);
  fireEvent.keyDown(results[1], { key: 'Home' });
  fireEvent.keyDown(results[0], { key: 'ArrowUp' });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ label: expect.any(String) }));
  fireEvent.input(input, { target: { value: '邮件' } });
  const second = document.querySelectorAll('[data-settings-search-result]')[1];
  fireEvent.keyDown(second, { key: 'Enter' });
  expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ label: second.querySelector('strong')?.textContent }));
});

it('finds the theme, notification and delay destinations from the words the pages show', () => {
  const navigate = vi.fn();
  render(<SettingsSearch mobile={false} expanded={false} onExpandedChange={vi.fn()} onNavigate={navigate} />);
  const input = screen.getByRole('searchbox', { name: '搜索设置' });
  const cases: Array<[string, string, string, string | undefined]> = [
    ['深色', '界面外观', 'appearance', undefined],
    ['浅色', '界面外观', 'appearance', undefined],
    ['通知', '通知', 'notifications', undefined],
    ['延迟发送', '撤销发送', 'sending', 'undo-send-delay'],
  ];
  for (const [query, label, target, focusControl] of cases) {
    fireEvent.input(input, { target: { value: query } });
    const results = [...document.querySelectorAll<HTMLButtonElement>('[data-settings-search-result]')];
    expect(results.length, query).toBeGreaterThan(0);
    expect(results[0].querySelector('strong')?.textContent, query).toBe(label);
    fireEvent.click(results[0]);
    expect(navigate, query).toHaveBeenLastCalledWith(expect.objectContaining(
      focusControl ? { target, focusControl } : { target },
    ));
  }
});

it('clears mobile settings search from the touch control or Escape and returns focus to the input', () => {
  render(<MobileSettingsRoot account={null} accounts={[]} onBack={vi.fn()} onOpenSection={vi.fn()} />);
  const input = screen.getByRole('searchbox', { name: '搜索设置' });
  fireEvent.change(input, { target: { value: '撤销发送' } });
  fireEvent.click(screen.getByRole('button', { name: '清空设置搜索' }));
  expect(input).toHaveProperty('value', '');
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: '撤销发送' } });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  const result = screen.getByRole('button', { name: /撤销发送/ });
  expect(document.activeElement).toBe(result);
  fireEvent.keyDown(result, { key: 'Escape' });
  expect(input).toHaveProperty('value', '');
  expect(document.activeElement).toBe(input);
});

describe('settings search waits for its own committed content', () => {
  it('focuses a detail opened directly from the mobile Settings root', async () => {
    const target: SettingsSearchEntry = {
      label: 'AI 连接参数', path: 'AI 服务 › 高级连接', section: 'ai',
      target: 'ai-advanced', keywords: [],
    };
    const view = setup(target);
    await act(async () => view.finish());
    const detail = document.querySelector<HTMLDetailsElement>('[data-settings-section="ai-advanced"]')!;
    expect(detail.open).toBe(true);
    expect(document.activeElement).toBe(detail);
  });

  it('opens and focuses a target after a cold chunk exceeds the previous delay without waiting for animation', async () => {
    const view = setup(); view.search();
    expect(screen.queryByLabelText('设置搜索结果')).toBeNull();
    expect(document.querySelector('[data-settings-loading]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(scrollIntoView).not.toHaveBeenCalled();
    await act(async () => view.finish());
    const target = document.querySelector<HTMLDetailsElement>('[data-settings-section="ai-advanced"]')!;
    expect(target.open).toBe(true);
    expect(document.activeElement).toBe(target);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    expect(target.classList.contains('settings-search-hit')).toBe(true);
    const input = screen.getByRole('textbox', { name: 'API 地址' }); input.focus();
    fireEvent.change(input, { target: { value: 'http://localhost' } });
    act(() => vi.advanceTimersByTime(1000));
    expect(document.activeElement).toBe(input);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target.classList.contains('settings-search-hit')).toBe(false);
  });

  it('cancels the old search when navigation leaves and returns before the chunk resolves', async () => {
    const view = setup(); view.search();
    fireEvent.click(screen.getByRole('button', { name: '关于设置' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI 接入设置' }));
    await act(async () => view.finish());
    expect(document.querySelector<HTMLDetailsElement>('[data-settings-section="ai-advanced"]')?.open).toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.querySelector('.settings-search-hit')).toBeNull();
  });

  it('cancels an outstanding target when Settings unmounts', async () => {
    const view = setup(); view.search(); view.unmount();
    await act(async () => view.finish());
    act(() => vi.advanceTimersByTime(1000));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('focuses the exact searchable control without changing its value', async () => {
    const target: SettingsSearchEntry = { label: '测试开关', path: 'AI', section: 'ai', target: 'ai-advanced', focusControl: 'second', keywords: [] };
    const view = setup(target, () => <details data-settings-section="ai-advanced">
      <summary>高级连接</summary>
      <label><input type="checkbox" data-settings-search-control="first" />第一个开关</label>
      <label className="st-switch"><input type="checkbox" data-settings-search-control="second" />第二个开关</label>
    </details>);
    await act(async () => view.finish());
    const second = screen.getByRole<HTMLInputElement>('checkbox', { name: '第二个开关' });
    expect(document.activeElement).toBe(second);
    expect(second.checked).toBe(false);
    expect(second.closest('.st-switch')?.classList.contains('settings-search-hit')).toBe(true);
  });

  it('falls back to the page heading if that account does not render the requested section', async () => {
    const target: SettingsSearchEntry = { label: '测试开关', path: 'AI', section: 'ai', target: 'not-supported', focusControl: 'second', keywords: [] };
    const view = setup(target);
    await act(async () => view.finish());
    expect(document.activeElement).toBe(document.querySelector('.settings-page-header'));
  });

  it('uses immediate scrolling with reduced motion and still focuses the ready target', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion') }));
    const view = setup(); view.search();
    await act(async () => view.finish());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe('ai-advanced');
  });
});
