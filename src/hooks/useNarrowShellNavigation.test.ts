import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageSummary, ThreadSummary } from '../app/types';
import useNarrowShellNavigation, {
  NARROW_SHELL_MEDIA_QUERY,
  type UseNarrowShellNavigationOptions,
} from './useNarrowShellNavigation';

function makeOptions(overrides: Partial<UseNarrowShellNavigationOptions> = {}): UseNarrowShellNavigationOptions {
  return {
    isMobileApp: false,
    navigateMobileScreen: vi.fn(),
    backMobileScreen: vi.fn(),
    selectMessageForReading: vi.fn(),
    openThread: vi.fn(async () => []),
    ...overrides,
  };
}

const originalMatchMedia = window.matchMedia;
const originalRaf = window.requestAnimationFrame;

function stubMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === NARROW_SHELL_MEDIA_QUERY ? matches : false,
  })) as unknown as typeof window.matchMedia;
}

describe('useNarrowShellNavigation', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    stubMatchMedia(true);
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    }) as typeof window.requestAnimationFrame;
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    window.requestAnimationFrame = originalRaf;
    vi.restoreAllMocks();
  });

  it('starts in list view', () => {
    const { result } = renderHook(() => useNarrowShellNavigation(makeOptions()));
    expect(result.current.narrowView).toBe('list');
  });

  it('shows the sidebar and focuses its close control in narrow windows', () => {
    const closeButton = document.createElement('button');
    closeButton.setAttribute('data-narrow-sidebar-close', '');
    const focus = vi.spyOn(closeButton, 'focus');
    document.body.appendChild(closeButton);
    const options = makeOptions();
    const { result } = renderHook(() => useNarrowShellNavigation(options));

    act(() => result.current.showNarrowSidebar());
    expect(result.current.narrowView).toBe('sidebar');
    expect(focus).toHaveBeenCalledTimes(1);
    expect(options.navigateMobileScreen).not.toHaveBeenCalled();
  });

  it('skips focus handoff when the shell is not narrow', () => {
    stubMatchMedia(false);
    const openButton = document.createElement('button');
    openButton.setAttribute('data-narrow-sidebar-open', '');
    const focus = vi.spyOn(openButton, 'focus');
    document.body.appendChild(openButton);
    const { result } = renderHook(() => useNarrowShellNavigation(makeOptions()));

    act(() => result.current.showNarrowList());
    expect(result.current.narrowView).toBe('list');
    expect(focus).not.toHaveBeenCalled();
  });

  it('returns to the list and focuses the sidebar opener', () => {
    const openButton = document.createElement('button');
    openButton.setAttribute('data-narrow-sidebar-open', '');
    const focus = vi.spyOn(openButton, 'focus');
    document.body.appendChild(openButton);
    const { result } = renderHook(() => useNarrowShellNavigation(makeOptions()));

    act(() => result.current.showNarrowSidebar());
    act(() => result.current.showNarrowList());
    expect(result.current.narrowView).toBe('list');
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('opens a message in the reader and selects it', () => {
    const backButton = document.createElement('button');
    backButton.setAttribute('data-narrow-reader-back', '');
    const focus = vi.spyOn(backButton, 'focus');
    document.body.appendChild(backButton);
    const options = makeOptions();
    const { result } = renderHook(() => useNarrowShellNavigation(options));

    act(() => result.current.showMessageInNarrowReader(42));
    expect(result.current.narrowView).toBe('reader');
    expect(options.selectMessageForReading).toHaveBeenCalledWith(42);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('opens a thread in the reader and returns the opened messages', async () => {
    const openedMessages = [{ id: 9 }] as unknown as MessageSummary[];
    const options = makeOptions({ openThread: vi.fn(async () => openedMessages) });
    const { result } = renderHook(() => useNarrowShellNavigation(options));

    let opened: unknown;
    const thread = { id: 3 } as unknown as ThreadSummary;
    await act(async () => { opened = await result.current.showThreadInNarrowReader(thread); });
    expect(options.openThread).toHaveBeenCalledWith(thread);
    expect(opened).toEqual(openedMessages);
    expect(result.current.narrowView).toBe('reader');
  });

  it('delegates to mobile navigation instead of narrow views on the mobile app', () => {
    const options = makeOptions({ isMobileApp: true });
    const { result } = renderHook(() => useNarrowShellNavigation(options));

    act(() => result.current.showNarrowSidebar());
    expect(options.navigateMobileScreen).toHaveBeenCalledWith('mailbox');
    expect(result.current.narrowView).toBe('list');

    act(() => result.current.showNarrowList());
    expect(options.backMobileScreen).toHaveBeenCalled();

    act(() => result.current.showMessageInNarrowReader(7));
    expect(options.navigateMobileScreen).toHaveBeenCalledWith('reader');
    expect(options.selectMessageForReading).toHaveBeenCalledWith(7);
  });
});
