import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bridgeSource = readFileSync(join(repoRoot, 'src/tauriBridge.prod.ts'), 'utf8');
const rootSource = readFileSync(join(repoRoot, 'src/app/AppRoot.tsx'), 'utf8');
const standaloneSource = readFileSync(
  join(repoRoot, 'src/components/StandaloneSettingsApp.tsx'),
  'utf8',
);
const appSource = readFileSync(join(repoRoot, 'src/App.tsx'), 'utf8');
// 设置入口与原生窗口预热的实现已从 App.tsx 迁到独立 hook，契约断言跟随到新文件。
const settingsSurfaceNavSource = readFileSync(
  join(repoRoot, 'src/hooks/useSettingsSurfaceNavigation.ts'),
  'utf8',
);
const platformModesSource = readFileSync(join(repoRoot, 'src/hooks/useAppPlatformModes.ts'), 'utf8');
const nativePrewarmSource = readFileSync(join(repoRoot, 'src/hooks/useNativeSurfacePrewarm.ts'), 'utf8');
const onboardingSource = readFileSync(join(repoRoot, 'src/hooks/useOnboardingAccount.ts'), 'utf8');
const navigationSource = readFileSync(
  join(repoRoot, 'src/hooks/useMailboxNavigation.ts'),
  'utf8',
);
const rustAppSource = readFileSync(join(repoRoot, 'src-tauri/src/lib.rs'), 'utf8');
const capability = JSON.parse(
  readFileSync(join(repoRoot, 'src-tauri/capabilities/default.json'), 'utf8'),
);
const nativeWindowGeometry = JSON.parse(
  readFileSync(join(repoRoot, 'src/app/nativeWindowGeometry.json'), 'utf8'),
);
const tauriConf = JSON.parse(
  readFileSync(join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8'),
);

function exportedFunction(source, name) {
  const start = source.indexOf(`export async function ${name}`);
  expect(start, `${name} must exist`).toBeGreaterThanOrEqual(0);
  const nextExport = source.indexOf('\nexport ', start + 1);
  return source.slice(start, nextExport < 0 ? source.length : nextExport);
}

describe('standalone settings native-window lifecycle contract', () => {
  it('grants the reusable settings label access to the desktop capability', () => {
    expect(capability.windows).toContain('settings');
    expect(capability.permissions).toContain('core:webview:allow-create-webview-window');
    expect(capability.permissions).toContain('core:window:allow-destroy');
    expect(capability.permissions).toContain('core:window:allow-is-visible');
  });

  it('creates a hidden settings WebView and reveals it only after readiness', () => {
    expect(bridgeSource).toContain("settingsUrl.searchParams.set('window', 'settings')");
    expect(bridgeSource).toContain("settingsUrl.searchParams.set('section', request.section || DEFAULT_SETTINGS_SECTION)");
    expect(bridgeSource).toContain("settingsUrl.searchParams.set('scope', String(request.accountScope))");
    expect(bridgeSource).toMatch(/new WebviewWindow\(SETTINGS_WINDOW_LABEL,[\s\S]*?visible: false/);
    expect(bridgeSource).toMatch(/new WebviewWindow\(SETTINGS_WINDOW_LABEL,[\s\S]*?titleBarStyle: 'overlay'/);
    expect(bridgeSource).toMatch(/new WebviewWindow\(SETTINGS_WINDOW_LABEL,[\s\S]*?hiddenTitle: true/);
    expect(bridgeSource).toContain(
      'trafficLightPosition: new LogicalPosition(NATIVE_WINDOW_GEOMETRY.chrome.trafficLightX, NATIVE_WINDOW_GEOMETRY.chrome.trafficLightY)',
    );
    expect(bridgeSource).toContain('...NATIVE_WINDOW_GEOMETRY.settings');

    const openSettings = exportedFunction(bridgeSource, 'prodOpenSettingsWindow');
    expect(openSettings).toContain('waitForSettingsWindowReady(settingsWindow)');
    expect(openSettings).toContain('focusComposerWindow(settingsWindow)');
    expect(openSettings.match(/settingsWindow\.emit\(SETTINGS_OPEN_EVENT, normalizedRequest\)/g)).toHaveLength(2);

    const prewarmSettings = exportedFunction(bridgeSource, 'prodPrewarmSettingsWindow');
    expect(prewarmSettings).toContain('waitForSettingsWindowReady(await getSettingsWindow())');
  });

  it('mounts a dedicated settings renderer instead of mailbox chrome', () => {
    expect(rootSource).toContain('isStandaloneSettingsWindow()');
    expect(rootSource).toContain('<StandaloneSettingsApp />');
    expect(appSource).toContain('{standaloneSettingsWindow ? null : isMobileApp ? (');
    expect(appSource).toContain('standalone={standaloneSettingsWindow}');
    expect(appSource).toMatch(/const pendingOnboardingAccount = usePendingOnboardingAccount\(\s*account, standaloneSettingsWindow,/);
    expect(onboardingSource).toMatch(/export function usePendingOnboardingAccount[\s\S]*?!standaloneSettingsWindow && account/);
  });

  it('keeps the macOS traffic-light inset in one source shared with tauri.conf.json', () => {
    const { chrome } = nativeWindowGeometry;
    for (const window of tauriConf.app.windows) {
      expect(window.trafficLightPosition).toEqual({ x: chrome.trafficLightX, y: chrome.trafficLightY });
    }
    // Settings keeps a roomy workspace; composer defaults live in §17's range.
    expect(nativeWindowGeometry.settings).toEqual({ width: 980, height: 680, minWidth: 780, minHeight: 540 });
  });

  it('defaults every settings entry point to the general page', () => {
    expect(appSource).toContain("requestedSettingsSection = 'general'");
    expect(settingsSurfaceNavSource).toContain("useCallback((section: SettingsSectionId = 'general')");
    expect(settingsSurfaceNavSource).toContain("openDesktopSettingsWindow('general')");
    expect(platformModesSource).toContain('useNativeSurfacePrewarm');
    expect(nativePrewarmSource).toContain('prewarmSettingsWindow');
    expect(navigationSource).toContain('setActiveSettingsSection(DEFAULT_SETTINGS_SECTION)');
    expect(standaloneSource).toContain('return isSettingsSectionId(requested) ? requested : DEFAULT_SETTINGS_SECTION');
  });

  it('routes native close requests into the same dirty-state close flow', () => {
    const handlerStart = standaloneSource.indexOf('onCurrentWindowCloseRequested((event) =>');
    expect(handlerStart).toBeGreaterThanOrEqual(0);
    const handlerEnd = standaloneSource.indexOf('});', handlerStart);
    const handler = standaloneSource.slice(handlerStart, handlerEnd);
    expect(handler).toContain('event.preventDefault()');
    expect(handler).toContain('setNativeCloseRequestVersion');
    expect(rustAppSource).toContain('window.label() == "composer" || window.label() == "settings"');
  });

  it('waits for platform chrome resolution before revealing the renderer', () => {
    expect(standaloneSource).toContain('platformReadyRef.current = true');
    expect(standaloneSource).toContain("body.dataset.settingsWindowPlatform");
    expect(standaloneSource).toMatch(/!platformReadyRef\.current[\s\S]*?!surfaceReadyRef\.current/);
  });

  it('suppresses mailbox bootstrap and automatic background work in settings', () => {
    expect(appSource).toContain('enabled: !standaloneSettingsWindow');
    expect(appSource).toContain('automaticProcessingEnabled: !standaloneSettingsWindow');
    expect(appSource).toContain('useUnreadFocusSync(refreshUnreadIndicators, accountScope, !standaloneSettingsWindow)');
    expect(appSource).toContain('handleMailboxAccountScopeChange');
  });
});
