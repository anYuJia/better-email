import { describe, expect, it } from 'vitest';
import {
  filterSettingsSearchEntries,
  getSettingsNavigationContext,
  getSettingsDetailItems,
  getSettingsSectionPresentation,
  resolveSettingsNavigationSectionId,
  settingsAccountConfigurationItems,
  settingsAccountDetailItems,
  settingsNavigationGroups,
  settingsNavigationItems,
  settingsSearchEntries,
  settingsToolDetailItems,
  type SettingsSectionId,
} from './settingsNavigation';
import {
  ONBOARDING_SEND_DELAY_TITLE,
  SETTINGS_APPEARANCE_SECTION_TITLE,
  SETTINGS_NOTIFICATION_SECTION_TITLE,
  SETTINGS_THEME_ROW_TITLE,
  settingsThemeCopy,
} from './settingsVocabulary';

describe('settingsNavigation information architecture', () => {
  it('places technical account destinations behind the account hub', () => {
    expect(settingsAccountDetailItems.map((item) => item.id)).toEqual([
      'accounts',
      'providers',
      'auth',
      'identities',
      'sync',
      'privacy',
    ]);
    expect(settingsAccountConfigurationItems.map((item) => item.id)).toEqual([
      'providers',
      'auth',
      'identities',
      'sync',
      'privacy',
    ]);

    for (const section of ['providers', 'auth', 'identities', 'sync', 'privacy'] as SettingsSectionId[]) {
      expect(resolveSettingsNavigationSectionId(section)).toBe('accounts');
      expect(getSettingsNavigationContext(section).item.id).toBe('accounts');
    }
    expect(getSettingsDetailItems('accounts')).toEqual(settingsAccountDetailItems);
  });

  it('uses the same seven top-level destinations on desktop and mobile', () => {
    expect(settingsNavigationGroups.find((group) => group.label === '偏好')?.items.map((item) => item.id))
      .toEqual(['general', 'accounts']);
    expect(settingsNavigationGroups.find((group) => group.label === '智能与集成')?.items.map((item) => item.id))
      .toEqual(['ai', 'mcp']);
    expect(settingsNavigationGroups.find((group) => group.label === '工具与数据')?.items.map((item) => item.id))
      .toEqual(['tools', 'backup']);
    expect(settingsNavigationGroups.find((group) => group.label === '支持')?.items.map((item) => item.id))
      .toEqual(['about']);
    expect(settingsNavigationItems).toHaveLength(7);
  });

  it('removes the developer security preview destination', () => {
    expect(settingsNavigationGroups.some((group) => group.label === '开发者工具')).toBe(false);
    expect(settingsNavigationItems.some((item) => item.id === ('security-preview' as SettingsSectionId))).toBe(false);
  });

  it('uses explicit labels for the consolidated destinations', () => {
    expect(getSettingsSectionPresentation('general').label).toBe('通用');
    expect(getSettingsSectionPresentation('accounts').label).toBe('账号信息');
    expect(getSettingsSectionPresentation('identities').label).toBe('发件身份');
  });

  it('places contact template and automation management behind one tools hub', () => {
    expect(settingsToolDetailItems.map((item) => item.id)).toEqual(['contacts', 'templates', 'rules']);
    for (const section of settingsToolDetailItems.map((item) => item.id)) {
      expect(resolveSettingsNavigationSectionId(section)).toBe('tools');
      expect(getSettingsNavigationContext(section).item.id).toBe('tools');
    }
    expect(getSettingsDetailItems('tools')).toEqual(settingsToolDetailItems);
  });

  it('keeps AI and MCP as independent destinations', () => {
    const visible = settingsNavigationItems.map((item) => item.id);
    expect(visible).toContain('ai');
    expect(visible).toContain('mcp');
    expect(resolveSettingsNavigationSectionId('ai')).toBe('ai');
    expect(resolveSettingsNavigationSectionId('mcp')).toBe('mcp');
  });

  it('consolidates appearance sending and notifications into general', () => {
    expect(getSettingsNavigationContext('general').item.label).toBe('通用');
    expect(getSettingsSectionPresentation('general').description).toContain('发送');
  });

  it('keeps data and storage as the broad storage destination', () => {
    const backup = settingsNavigationItems.find((item) => item.id === 'backup');
    expect(backup?.label).toBe('数据与存储');
    expect(getSettingsSectionPresentation('backup').description).toContain('附件缓存');
  });
});

describe('settings search index — reuses the words the pages render', () => {
  it('answers the audit queries that used to return zero results', () => {
    const expectations: Array<[string, Partial<{ section: SettingsSectionId; target: string; focusControl: string }>]> = [
      ['通知', { section: 'general', target: 'notifications' }],
      ['深色', { section: 'general', target: 'appearance' }],
      ['浅色', { section: 'general', target: 'appearance' }],
      ['延迟发送', { section: 'general', target: 'sending', focusControl: 'undo-send-delay' }],
    ];
    for (const [query, expected] of expectations) {
      const results = filterSettingsSearchEntries(query);
      expect(results.length, `"${query}" should have a result`).toBeGreaterThan(0);
      expect(results[0], `"${query}" should land on its own destination`).toMatchObject(expected);
    }
  });

  it('indexes the visible appearance, notification and onboarding copy', () => {
    const appearance = settingsSearchEntries.find((entry) => entry.target === 'appearance');
    const haystack = `${appearance?.label} ${appearance?.keywords.join(' ')}`;
    expect(haystack).toContain(SETTINGS_APPEARANCE_SECTION_TITLE);
    expect(haystack).toContain(SETTINGS_THEME_ROW_TITLE);
    for (const option of Object.values(settingsThemeCopy)) {
      expect(haystack, option.label).toContain(option.label);
      expect(haystack, option.description).toContain(option.description);
    }

    const notification = settingsSearchEntries.find((entry) => (
      entry.label === SETTINGS_NOTIFICATION_SECTION_TITLE
    ));
    expect(notification?.target).toBe('notifications');
    expect(notification?.path).toBe('偏好 › 通用');

    const undo = settingsSearchEntries.find((entry) => entry.focusControl === 'undo-send-delay');
    expect(undo?.keywords).toContain(ONBOARDING_SEND_DELAY_TITLE);
  });

  it('keeps common destinations reachable from everyday wording', () => {
    for (const query of ['主题', '密码', '授权码', '备份', '附件', '模板', '自动化', '导入联系人', '版本']) {
      expect(filterSettingsSearchEntries(query).length, query).toBeGreaterThan(0);
    }
  });

  it('narrows by every typed term and stays empty for blank queries', () => {
    expect(filterSettingsSearchEntries('   ')).toEqual([]);
    const narrowed = filterSettingsSearchEntries('深色 主题');
    expect(narrowed.length).toBeGreaterThan(0);
    expect(narrowed.every((entry) => entry.target === 'appearance')).toBe(true);
    expect(filterSettingsSearchEntries('通知 深色')).toEqual([]);
  });

  it('caps the result list', () => {
    expect(filterSettingsSearchEntries('通用', 2)).toHaveLength(2);
  });
});
