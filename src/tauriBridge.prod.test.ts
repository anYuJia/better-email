import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPOSER_OPEN_EVENT,
  COMPOSER_READY_EVENT,
  COMPOSER_READY_QUERY_EVENT,
} from './app/composerWindow';
import {
  SETTINGS_OPEN_EVENT,
  SETTINGS_READY_EVENT,
  SETTINGS_READY_QUERY_EVENT,
} from './app/settingsWindow';

const mocks = vi.hoisted(() => ({
  coreInvoke: vi.fn(),
  destroy: vi.fn(),
  emit: vi.fn(),
  eventListen: vi.fn(),
  getByLabel: vi.fn(),
  getCurrentWindow: vi.fn(),
  hide: vi.fn(),
  isVisible: vi.fn(),
  setFocus: vi.fn(),
  show: vi.fn(),
  startDragging: vi.fn(),
  unlisten: vi.fn(),
  unminimize: vi.fn(),
  readyHandler: undefined as undefined | ((event: { payload: void }) => void),
  settingsReadyHandler: undefined as undefined | ((event: { payload: void }) => void),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.coreInvoke,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: mocks.eventListen,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: mocks.getCurrentWindow,
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  WebviewWindow: class WebviewWindowMock {
    static getByLabel(label: string) {
      return mocks.getByLabel(label);
    }
  },
}));

import {
  prodCloseCurrentWindow,
  prodOpenComposerWindow,
  prodOpenSettingsWindow,
  prodPrewarmComposerWindow,
  prodPrewarmSettingsWindow,
  prodReleaseHiddenComposerWindow,
  prodReleaseHiddenSettingsWindow,
  prodStartDraggingCurrentWindow,
  prodSyncSettingsWindowAccountScope,
} from './tauriBridge.prod';

const composerWindow = {
  emit: mocks.emit,
  show: mocks.show,
  unminimize: mocks.unminimize,
  setFocus: mocks.setFocus,
};

describe('production composer window bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readyHandler = undefined;
    mocks.settingsReadyHandler = undefined;
    mocks.coreInvoke.mockResolvedValue(undefined);
    mocks.isVisible.mockResolvedValue(false);
    mocks.getByLabel.mockResolvedValue(composerWindow);
    mocks.eventListen.mockImplementation(async (event, handler) => {
      if (event === COMPOSER_READY_EVENT) mocks.readyHandler = handler;
      if (event === SETTINGS_READY_EVENT) mocks.settingsReadyHandler = handler;
      return mocks.unlisten;
    });
    mocks.emit.mockImplementation(async (event) => {
      if (event === COMPOSER_READY_QUERY_EVENT) {
        mocks.readyHandler?.({ payload: undefined });
      }
      if (event === SETTINGS_READY_QUERY_EVENT) {
        mocks.settingsReadyHandler?.({ payload: undefined });
      }
    });
  });

  it('prewarms the renderer and reuses readiness without exposing a blank window', async () => {
    await prodPrewarmComposerWindow();
    await prodOpenComposerWindow({ restoreAutosave: true });

    expect(mocks.emit.mock.calls.map(([event]) => event)).toEqual([
      COMPOSER_READY_QUERY_EVENT,
      COMPOSER_OPEN_EVENT,
      COMPOSER_OPEN_EVENT,
    ]);
    expect(mocks.unlisten).toHaveBeenCalledOnce();
    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.unminimize).not.toHaveBeenCalled();
    expect(mocks.setFocus).not.toHaveBeenCalled();
  });

  it('destroys the composer on the first close when hide is unavailable', async () => {
    mocks.hide.mockRejectedValueOnce(new Error('hide denied'));
    mocks.destroy.mockResolvedValueOnce(undefined);
    mocks.getCurrentWindow.mockReturnValue({
      label: 'composer',
      hide: mocks.hide,
      destroy: mocks.destroy,
    });

    await expect(prodCloseCurrentWindow()).resolves.toBeUndefined();
    expect(mocks.hide).toHaveBeenCalledOnce();
    expect(mocks.destroy).toHaveBeenCalledOnce();
  });

  it('shows and focuses settings only after its renderer is ready', async () => {
    await prodOpenSettingsWindow({ section: 'mcp' });

    expect(mocks.emit.mock.calls.map(([event]) => event)).toEqual([
      SETTINGS_OPEN_EVENT,
      SETTINGS_READY_QUERY_EVENT,
      SETTINGS_OPEN_EVENT,
    ]);
    expect(mocks.emit.mock.calls[0]?.[1]).toEqual({ section: 'mcp' });
    expect(mocks.emit.mock.calls[2]?.[1]).toEqual({ section: 'mcp' });
    expect(mocks.unlisten).toHaveBeenCalledOnce();
    expect(mocks.show).toHaveBeenCalledOnce();
    expect(mocks.unminimize).toHaveBeenCalledOnce();
    expect(mocks.setFocus).toHaveBeenCalledOnce();
  });

  it('opens the general settings page when no destination is provided', async () => {
    await prodOpenSettingsWindow();

    expect(mocks.emit).toHaveBeenCalledWith(SETTINGS_OPEN_EVENT, { section: 'general' });
  });

  it('keeps the prewarmed settings window hidden', async () => {
    await prodPrewarmSettingsWindow();

    expect(mocks.show).not.toHaveBeenCalled();
    expect(mocks.unminimize).not.toHaveBeenCalled();
    expect(mocks.setFocus).not.toHaveBeenCalled();
  });

  it('updates an already-open settings window when the mailbox scope changes', async () => {
    await prodSyncSettingsWindowAccountScope(2);

    expect(mocks.emit).toHaveBeenCalledWith(SETTINGS_OPEN_EVENT, { accountScope: 2 });
  });

  it('destroys settings instead of retaining hidden stale state', async () => {
    mocks.destroy.mockResolvedValueOnce(undefined);
    mocks.getCurrentWindow.mockReturnValue({
      label: 'settings',
      hide: mocks.hide,
      destroy: mocks.destroy,
    });

    await expect(prodCloseCurrentWindow()).resolves.toBeUndefined();
    expect(mocks.hide).not.toHaveBeenCalled();
    expect(mocks.destroy).toHaveBeenCalledOnce();
  });

  it('destroys only hidden prewarmed WebViews and keeps visible windows', async () => {
    mocks.destroy.mockResolvedValueOnce(undefined);
    mocks.getByLabel.mockResolvedValue({
      isVisible: mocks.isVisible,
      destroy: mocks.destroy,
    });

    await expect(prodReleaseHiddenComposerWindow()).resolves.toBe(true);
    expect(mocks.destroy).toHaveBeenCalledOnce();
    mocks.isVisible.mockResolvedValueOnce(true);
    await expect(prodReleaseHiddenComposerWindow()).resolves.toBe(false);
    mocks.isVisible.mockResolvedValueOnce(true);
    await expect(prodReleaseHiddenSettingsWindow()).resolves.toBe(false);
    expect(mocks.destroy).toHaveBeenCalledOnce();
    mocks.isVisible.mockResolvedValueOnce(false);
    mocks.destroy.mockResolvedValueOnce(undefined);
    await expect(prodReleaseHiddenSettingsWindow()).resolves.toBe(true);
    expect(mocks.destroy).toHaveBeenCalledTimes(2);
  });

  it('delegates dragging to the native current window', async () => {
    mocks.startDragging.mockResolvedValueOnce(undefined);
    mocks.getCurrentWindow.mockReturnValue({
      startDragging: mocks.startDragging,
    });

    await expect(prodStartDraggingCurrentWindow()).resolves.toBeUndefined();
    expect(mocks.startDragging).toHaveBeenCalledOnce();
  });
});
