import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import type { Account } from '../../app/types';
import SettingsFrame from './SettingsFrame';
import { backFromMobileDestination, installMobileOverlayHistory } from '../../app/mobileOverlayHistory';

describe('SettingsFrame application shell', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return this.parentElement;
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function renderFrame({
    standalone = false,
    nativeCloseRequestVersion = 0,
    onClose = () => undefined,
    activeSection = 'general',
    canSaveAndVerify = false,
    canSave,
    isDirty = false,
    isTestingConnection = false,
    connectionTestFeedback = null,
    onSave = () => undefined,
    onTestConnection = () => undefined,
    onNavigate = () => undefined,
    accounts = [],
    accountScope = 'all',
    onAccountScopeChange = () => undefined,
    onDiscardChanges = () => undefined,
    accountOptions = [],
    activeAccountId = null,
    onSelectAccountId = () => undefined,
  }: {
    standalone?: boolean;
    nativeCloseRequestVersion?: number;
    onClose?: () => void;
    activeSection?: Parameters<typeof SettingsFrame>[0]['activeSection'];
    canSaveAndVerify?: boolean;
    canSave?: boolean;
    isDirty?: boolean;
    isTestingConnection?: boolean;
    connectionTestFeedback?: { tone: 'success' | 'error'; message: string } | null;
    onSave?: () => void;
    onTestConnection?: () => void;
    onNavigate?: (section: Parameters<typeof SettingsFrame>[0]['activeSection']) => void;
    accounts?: Account[];
    accountScope?: Account['id'] | 'all';
    onAccountScopeChange?: (value: string) => void;
    onDiscardChanges?: () => void;
    accountOptions?: Array<{ id: number; label: string; email: string }>;
    activeAccountId?: number | null;
    onSelectAccountId?: (accountId: number) => void;
  } = {}) {
    return render(
      <div data-testid="app-shell">
        <button type="button">后台按钮</button>
        <SettingsFrame
          standalone={standalone}
          nativeCloseRequestVersion={nativeCloseRequestVersion}
          title="设置"
          activeSection={activeSection}
          onNavigate={onNavigate}
          onTestConnection={onTestConnection}
          onSave={onSave}
          canSaveAndVerify={canSaveAndVerify}
          canSave={canSave}
          isDirty={isDirty}
          isTestingConnection={isTestingConnection}
          connectionTestFeedback={connectionTestFeedback}
          accounts={accounts}
          accountScope={accountScope}
          onAccountScopeChange={onAccountScopeChange}
          onDiscardChanges={onDiscardChanges}
          accountOptions={accountOptions}
          activeAccountId={activeAccountId}
          onSelectAccountId={onSelectAccountId}
          onClose={onClose}
        >
          <input placeholder="设置内输入框" />
        </SettingsFrame>
      </div>,
    );
  }

  it('renders an application-level settings surface instead of a modal backdrop', () => {
    const { container } = renderFrame();
    expect(screen.getByRole('region', { name: '设置' })).not.toBeNull();
    expect(container.querySelector('.settings-workspace')).not.toBeNull();
    expect(container.querySelector('.settings-backdrop')).toBeNull();
    expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull();
    // The window-level title is the single visible "设置" label; the sidebar
    // starts directly with its first group while the h1 stays screen-reader only.
    const navHeading = container.querySelector('.settings-nav-heading');
    expect(navHeading?.classList.contains('sr-only')).toBe(true);
    expect(navHeading?.textContent).toBe('设置');
    expect(container.querySelector('.settings-title-copy .settings-desktop-title')?.textContent).toBe('设置');
  });

  it('fills a standalone native window without modal entrance state', () => {
    const { container } = renderFrame({ standalone: true });
    expect(container.querySelector('.settings-workspace')?.classList.contains('is-standalone')).toBe(true);
    expect(screen.getByRole('region', { name: '设置' }).getAttribute('data-standalone')).toBe('true');
    expect(screen.queryByRole('button', { name: '关闭设置' })).toBeNull();
    expect(container.querySelector('.settings-titlebar-drag-region')?.hasAttribute('data-tauri-drag-region')).toBe(true);
  });

  it('keeps top-level navigation compact and exposes sibling destinations on nested account pages', () => {
    const onNavigate = vi.fn();
    renderFrame({ activeSection: 'privacy', canSaveAndVerify: true, onNavigate });
    const navigation = screen.getByRole('navigation', { name: '设置分类' });
    expect(screen.getByText('偏好')).not.toBeNull();
    expect(screen.getByText('工具与数据')).not.toBeNull();
    expect(navigation.querySelectorAll('.settings-nav-parent')).toHaveLength(7);
    expect(navigation.querySelectorAll('.settings-nav-subsection.is-open .settings-nav-subitem')).toHaveLength(6);
    const accountParent = screen.getByRole('button', { name: '邮箱账号设置' });
    expect(accountParent.getAttribute('aria-current')).toBeNull();
    expect(accountParent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('group', { name: '邮箱账号详细设置' })).not.toBeNull();
    expect(screen.getByRole('button', { name: '隐私与安全设置' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: '服务器与协议设置' })).not.toBeNull();
    expect(screen.getByRole('button', { name: '发件身份设置' })).not.toBeNull();
    expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '服务器与协议设置' }));
    expect(onNavigate).toHaveBeenCalledWith('providers');
    fireEvent.click(accountParent);
    expect(screen.queryByRole('group', { name: '邮箱账号详细设置' })).toBeNull();
    expect(accountParent.getAttribute('aria-expanded')).toBe('false');
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalledWith('accounts');
  });

  it('uses the account parent only as a disclosure and exposes account management as a child page', () => {
    const onNavigate = vi.fn();
    renderFrame({ activeSection: 'general', canSaveAndVerify: true, onNavigate });
    const navigation = screen.getByRole('navigation', { name: '设置分类' });
    const accountParent = screen.getByRole('button', { name: '邮箱账号设置' });
    expect(accountParent.getAttribute('aria-current')).toBeNull();
    expect(accountParent.getAttribute('aria-expanded')).toBe('false');
    expect(navigation.querySelectorAll('.settings-nav-subsection.is-open .settings-nav-subitem')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: '通用' })).not.toBeNull();
    expect(navigation.querySelectorAll('[aria-current="page"]')).toHaveLength(1);

    fireEvent.click(accountParent);
    expect(navigation.querySelectorAll('.settings-nav-subsection.is-open .settings-nav-subitem')).toHaveLength(6);
    expect(accountParent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: '账号信息设置' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('heading', { name: '通用' })).not.toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '账号信息设置' }));
    expect(onNavigate).toHaveBeenCalledWith('accounts');
    fireEvent.click(accountParent);
    expect(navigation.querySelectorAll('.settings-nav-subsection.is-open .settings-nav-subitem')).toHaveLength(0);
    expect(accountParent.getAttribute('aria-expanded')).toBe('false');
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('exposes tool siblings and marks only the current nested tool page', () => {
    const onNavigate = vi.fn();
    renderFrame({ activeSection: 'templates', onNavigate });
    const toolsParent = screen.getByRole('button', { name: '效率工具设置' });
    expect(toolsParent.getAttribute('aria-current')).toBeNull();
    expect(toolsParent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('group', { name: '效率工具详细设置' })).not.toBeNull();
    expect(screen.getByRole('button', { name: '模板设置' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: '联系人设置' }).getAttribute('aria-current')).toBeNull();
    fireEvent.click(toolsParent);
    expect(screen.queryByRole('group', { name: '效率工具详细设置' })).toBeNull();
    expect(toolsParent.getAttribute('aria-expanded')).toBe('false');
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('opens and closes account and tool detail groups independently without route sync reopening them', () => {
    function InteractiveFrame() {
      const [activeSection, setActiveSection] = useState<Parameters<typeof SettingsFrame>[0]['activeSection']>('privacy');
      return (
          <SettingsFrame
            title="设置"
            activeSection={activeSection}
          onNavigate={setActiveSection}
          canSaveAndVerify
          onTestConnection={() => undefined}
          onSave={() => undefined}
          onClose={() => undefined}
        >
          <input placeholder="设置内输入框" />
        </SettingsFrame>
      );
    }

    const { container } = render(<InteractiveFrame />);
    const accountParent = screen.getByRole('button', { name: '邮箱账号设置' });
    const toolsParent = screen.getByRole('button', { name: '效率工具设置' });

    expect(accountParent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('heading', { name: '隐私与安全' })).not.toBeNull();
    fireEvent.click(toolsParent);
    expect(screen.getByRole('group', { name: '邮箱账号详细设置' })).not.toBeNull();
    expect(screen.getByRole('group', { name: '效率工具详细设置' })).not.toBeNull();
    expect(container.querySelectorAll('.settings-nav-subsection.is-open')).toHaveLength(2);

    fireEvent.click(accountParent);
    expect(accountParent.getAttribute('aria-current')).toBeNull();
    expect(accountParent.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('group', { name: '邮箱账号详细设置' })).toBeNull();
    expect(screen.getByRole('group', { name: '效率工具详细设置' })).not.toBeNull();
    expect(container.querySelectorAll('.settings-nav-subsection.is-open')).toHaveLength(1);

    fireEvent.click(toolsParent);
    expect(toolsParent.getAttribute('aria-current')).toBeNull();
    expect(toolsParent.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('.settings-nav-subsection.is-open')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: '隐私与安全' })).not.toBeNull();
  });

  it('uses the shared account scope picker in the settings header', () => {
    const { container } = renderFrame({ activeSection: 'privacy' });
    const scope = screen.getByRole('region', { name: '账号范围' });
    expect(scope).not.toBeNull();
    expect(scope.getAttribute('data-account-scope')).toBe('all');
    expect(container.querySelector('.settings-account-tabs')).toBeNull();
    expect(container.querySelector('.settings-page-header .settings-account-context')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /统一邮箱/ }));
    expect(screen.getByRole('menu', { name: '账号范围选择' })).not.toBeNull();
    const unifiedItem = screen.getByRole('menuitemradio', { name: '统一邮箱' });
    const unifiedDescription = document.getElementById(unifiedItem.getAttribute('aria-describedby') ?? '');
    expect(unifiedDescription?.textContent).toContain('所有邮箱账号');
  });

  it.each(['general', 'about', 'backup', 'tools', 'ai', 'mcp'] as const)(
    'does not imply that global %s preferences belong to the current mailbox', (activeSection) => {
      const { container } = renderFrame({ activeSection, accountScope: 1 });
      expect(screen.queryByRole('region', { name: '账号范围' })).toBeNull();
      expect(container.querySelector('[data-settings-account-context]')).toBeNull();
      expect(container.querySelector('.settings-shell')?.getAttribute('data-account-scoped')).toBe('false');
    },
  );

  it.each(['accounts', 'providers', 'contacts', 'rules', 'templates'] as const)(
    'identifies the mailbox range for %s on mobile', (activeSection) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 720px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
      }));
      const { container } = renderFrame({
        activeSection, accountScope: 1,
        accounts: [{ id: 1, display_name: '工作邮箱', email: 'work@example.com', provider: 'imap' } as Account],
      });
      expect(screen.getByRole('region', { name: '账号范围' }).getAttribute('data-account-scope')).toBe('1');
      expect(container.querySelector('[data-settings-account-context]')?.textContent).toBe('仅此账号：工作邮箱 · work@example.com');
      expect(container.querySelector('.settings-shell')?.getAttribute('data-account-scoped')).toBe('true');
    },
  );

  it('lets mobile search cancel and Escape return to the page before leaving Settings', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 720px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const onClose = vi.fn();
    renderFrame({ onClose });
    fireEvent.click(screen.getByRole('button', { name: '打开设置搜索' }));
    const input = screen.getByRole('searchbox', { name: '搜索设置' });
    expect(document.activeElement).toBe(input);
    fireEvent.input(input, { target: { value: '主题' } });
    expect(screen.getByLabelText('设置搜索结果')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取消设置搜索' }));
    expect(screen.queryByRole('searchbox', { name: '搜索设置' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '打开设置搜索' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '打开设置搜索' }));
    expect((screen.getByRole('searchbox', { name: '搜索设置' }) as HTMLInputElement).value).toBe('');
    fireEvent.keyDown(screen.getByRole('searchbox', { name: '搜索设置' }), { key: 'Escape' });
    expect(screen.queryByRole('searchbox', { name: '搜索设置' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('opens mobile search via Cmd+F and lets Back close the search first', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 720px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const onClose = vi.fn();
    const { container } = renderFrame({ onClose });
    fireEvent.keyDown(window, { key: 'f', metaKey: true });
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: '搜索设置' }));
    fireEvent.click(container.querySelector('.settings-mobile-back')!);
    expect(screen.queryByRole('searchbox', { name: '搜索设置' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses system Back to protect account edits, then returns exactly one page after discard', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width') || query.includes('reduced-motion'),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    window.history.replaceState({ betterEmailScreen: 'settings' }, '');
    window.history.pushState({ betterEmailScreen: 'settings', betterEmailSettingsSection: 'accounts' }, '');
    const releaseHistory = installMobileOverlayHistory();
    function EditableAccount() {
      const [dirty, setDirty] = useState(true);
      return <SettingsFrame title="设置" activeSection="accounts" isDirty={dirty}
        onNavigate={vi.fn()} onTestConnection={vi.fn()} onSave={vi.fn()}
        onDiscardChanges={() => setDirty(false)} onClose={backFromMobileDestination}>
        <input aria-label="账号名称" defaultValue="编辑中" />
      </SettingsFrame>;
    }
    const frame = render(<EditableAccount />);
    try {
      act(() => window.history.back());
      await screen.findByRole('alertdialog', { name: '放弃未保存的修改' });
      expect(window.history.state.betterEmailSettingsSection).toBe('accounts');
      act(() => window.history.back());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: '账号名称' }).value).toBe('编辑中');
      act(() => window.history.back());
      fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
      await waitFor(() => expect(window.history.state).toEqual({ betterEmailScreen: 'settings' }));
    } finally {
      frame.unmount();
      releaseHistory();
    }
  });

  it('keeps composition Escape inside search and clears desktop results without closing Settings', () => {
    const onClose = vi.fn();
    renderFrame({ onClose });
    const input = screen.getByRole('searchbox', { name: '搜索设置' });
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: '主题' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByLabelText('设置搜索结果')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 100);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(document.activeElement?.classList.contains('settings-search-result')).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByLabelText('设置搜索结果')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['sync', 'accounts'] as const)('guards a scope change while %s settings are dirty', (activeSection) => {
    if (activeSection === 'accounts') {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 720px)',
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      }));
    }
    const onScopeChange = vi.fn();
    const onDiscardChanges = vi.fn();
    const accounts = [
      { id: 1, email: 'one@example.com', display_name: '账号一', provider: 'imap' } as Account,
      { id: 2, email: 'two@example.com', display_name: '账号二', provider: 'imap' } as Account,
    ];
    const { container } = renderFrame({
      activeSection,
      accounts,
      isDirty: true,
      onAccountScopeChange: onScopeChange,
      onDiscardChanges,
    });
    expect(container.querySelector('.settings-shell')?.getAttribute('data-settings-section')).toBe(activeSection);

    fireEvent.click(screen.getByRole('button', { name: /统一邮箱/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /账号二/ }));
    expect(screen.getByRole('alertdialog', { name: '切换账号范围前处理未保存修改' })).not.toBeNull();
    expect(onScopeChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '放弃并切换' }));
    expect(onDiscardChanges).toHaveBeenCalledOnce();
    expect(onScopeChange).toHaveBeenCalledWith('2');
  });

  it('keeps the account hub reachable when no account exists', () => {
    renderFrame({ activeSection: 'accounts', canSaveAndVerify: false });
    const accountParent = screen.getByRole('button', { name: '邮箱账号设置' }) as HTMLButtonElement;
    expect(accountParent.disabled).toBe(false);
    expect(accountParent.getAttribute('aria-current')).toBeNull();
    fireEvent.click(accountParent);
    expect((screen.getByRole('button', { name: '账号信息设置' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: '账号信息设置' }).getAttribute('aria-current')).toBe('page');
    expect((screen.getByRole('button', { name: '服务器与协议设置' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the mail workspace inaccessible while settings owns the application surface', () => {
    const { container, unmount } = renderFrame();
    const backgroundButton = container.querySelector<HTMLButtonElement>('[data-testid="app-shell"] > button')!;
    expect(backgroundButton.hasAttribute('inert')).toBe(true);
    expect(backgroundButton.getAttribute('aria-hidden')).toBe('true');
    unmount();
    expect(backgroundButton.hasAttribute('inert')).toBe(false);
    expect(backgroundButton.getAttribute('aria-hidden')).toBeNull();
  });

  it('restores focus to the previously focused opener when settings closes', () => {
    const backgroundButton = document.createElement('button');
    backgroundButton.textContent = '设置入口';
    document.body.appendChild(backgroundButton);
    backgroundButton.focus();
    const { unmount } = renderFrame();
    expect(document.activeElement).not.toBe(backgroundButton);
    unmount();
    expect(document.activeElement).toBe(backgroundButton);
    document.body.removeChild(backgroundButton);
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    renderFrame({ onClose });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('routes a native titlebar close through the unsaved-changes confirmation', () => {
    const onClose = vi.fn();
    renderFrame({
      standalone: true,
      nativeCloseRequestVersion: 1,
      isDirty: true,
      onClose,
    });

    expect(screen.getByRole('alertdialog', { name: '放弃未保存的修改' })).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '放弃修改' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes a clean standalone window immediately without overlay exit animation', () => {
    const onClose = vi.fn();
    const { container } = renderFrame({
      standalone: true,
      nativeCloseRequestVersion: 1,
      onClose,
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.settings-workspace')?.classList.contains('is-closing')).toBe(false);
  });

  it('uses the mobile back action instead of a category dropdown', () => {
    const onClose = vi.fn();
    const { container } = renderFrame({ activeSection: 'general', onClose });
    expect(container.querySelector('.settings-page-picker')).toBeNull();
    const mobileBack = container.querySelector<HTMLButtonElement>('.settings-mobile-back');
    expect(mobileBack).not.toBeNull();
    fireEvent.click(mobileBack!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('delegates nested mobile back navigation to the history-aware close handler', () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    const { container } = renderFrame({ activeSection: 'providers', onClose, onNavigate });
    const mobileBack = container.querySelector<HTMLButtonElement>('.settings-mobile-back');
    expect(mobileBack?.getAttribute('aria-label')).toBe('返回账号信息');
    fireEvent.click(mobileBack!);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('keeps Tab focus inside the settings surface', () => {
    renderFrame();
    const search = screen.getByRole('searchbox', { name: '搜索设置' });
    const pageInput = screen.getByPlaceholderText('设置内输入框');

    pageInput.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(search);

    search.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(pageInput);
  });

  it('does not close when the workspace background is clicked', () => {
    const onClose = vi.fn();
    const { container } = renderFrame({ onClose });
    fireEvent.click(container.querySelector('.settings-workspace')!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows save only for a dirty account editing section', () => {
    const onSave = vi.fn();
    renderFrame({
      activeSection: 'providers',
      accountScope: 1,
      canSaveAndVerify: true,
      isDirty: true,
      onSave,
    });
    const save = screen.getByRole('button', { name: '保存此账号' });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '测试连接' })).not.toBeNull();
  });

  it('distinguishes bulk edits to existing accounts from app preferences and account-only sections', () => {
    const accounts = [{ id: 1, display_name: '工作邮箱', email: 'work@example.com', provider: 'imap' } as Account];
    const onSave = vi.fn();
    const { container, unmount } = renderFrame({ activeSection: 'sync', accountScope: 'all', accounts, isDirty: true, canSave: true, onSave });
    expect(container.querySelector('[data-settings-account-context="batch"]')?.textContent)
      .toContain('不会设置新账号的默认值');
    fireEvent.click(screen.getByRole('button', { name: '应用到所有账号' }));
    expect(onSave).toHaveBeenCalledOnce();
    unmount();

    const general = renderFrame({ activeSection: 'general', accounts, accountScope: 1 });
    expect(general.container.querySelector('[data-settings-global-context]')?.textContent)
      .toBe('适用于所有账号');
    expect(general.container.querySelector('#settings-page-description-general')?.textContent)
      .toBe('界面、发送与通知偏好。');
    general.unmount();

    const readOnly = renderFrame({ activeSection: 'providers', accounts, accountScope: 'all' });
    expect(readOnly.container.querySelector('[data-settings-account-context="overview"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: '应用到所有账号' })).toBeNull();
  });

  it('offers connection testing on connection pages', () => {
    const onTestConnection = vi.fn();
    renderFrame({
      activeSection: 'auth',
      canSaveAndVerify: true,
      onTestConnection,
    });
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    expect(onTestConnection).toHaveBeenCalledTimes(1);
  });

  it('shows connection test progress and result in the settings surface', () => {
    renderFrame({
      activeSection: 'auth',
      canSaveAndVerify: true,
      isTestingConnection: true,
    });
    const button = screen.getByRole('button', { name: '测试连接' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('测试中…');

    cleanup();
    renderFrame({
      activeSection: 'auth',
      canSaveAndVerify: true,
      connectionTestFeedback: { tone: 'success', message: '服务器连接成功' },
    });
    expect(screen.getByRole('status').textContent).toContain('服务器连接成功');
  });

  it('hides connection testing from overview and sync pages', () => {
    const { rerender } = renderFrame({ activeSection: 'accounts', canSaveAndVerify: true });
    expect(screen.queryByRole('button', { name: '测试连接' })).toBeNull();
    rerender(
      <SettingsFrame
        title="设置"
        activeSection="sync"
        onNavigate={() => undefined}
        onTestConnection={() => undefined}
        onSave={() => undefined}
        canSaveAndVerify
        onClose={() => undefined}
      >
        <input placeholder="设置内输入框" />
      </SettingsFrame>,
    );
    expect(screen.queryByRole('button', { name: '测试连接' })).toBeNull();
  });

  it('finishes the exit motion before closing when motion is enabled', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    const onClose = vi.fn();
    const { container } = renderFrame({ onClose });

    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    expect(container.querySelector('.settings-workspace')?.classList.contains('is-closing')).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(180));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('accepts its own exit animation completion once and ignores child animation events', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
    const onClose = vi.fn();
    const { container } = renderFrame({ onClose });
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    const exitEvent = (name: string) => {
      const event = new Event(name, { bubbles: true });
      Object.defineProperty(event, 'animationName', { value: 'settings-shell-exit' });
      return event;
    };
    // React uses the prefixed event in jsdom, which has no AnimationEvent API.
    for (const name of ['animationend', 'webkitAnimationEnd']) {
      fireEvent(screen.getByPlaceholderText('设置内输入框'), exitEvent(name));
    }
    expect(onClose).not.toHaveBeenCalled();
    for (const name of ['animationend', 'webkitAnimationEnd']) {
      fireEvent(container.querySelector('.settings-shell')!, exitEvent(name));
    }
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(500));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
