import {
  ContactRound,
  HardDrive,
  Info,
  KeyRound,
  LayoutTemplate,
  PlugZap,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  Signature,
  Sparkles,
  UserRound,
  Workflow,
  type IconComponent,
} from '../icons';
import {
  ONBOARDING_SEND_DELAY_TITLE,
  SETTINGS_APPEARANCE_SECTION_TITLE,
  SETTINGS_NOTIFICATION_SECTION_TITLE,
  SETTINGS_THEME_ROW_TITLE,
  settingsThemeCopy,
} from './settingsVocabulary';

export type SettingsSectionId =
  | 'general'
  | 'accounts'
  | 'providers'
  | 'auth'
  | 'privacy'
  | 'identities'
  | 'backup'
  | 'sync'
  | 'tools'
  | 'contacts'
  | 'rules'
  | 'ai'
  | 'mcp'
  | 'templates'
  | 'about';

export type SettingsNavigationItem = {
  id: SettingsSectionId;
  label: string;
  description: string;
  keywords?: string[];
  icon: IconComponent;
};

export type SettingsNavigationGroup = {
  label: string;
  items: SettingsNavigationItem[];
};

export type SettingsSearchEntry = {
  label: string;
  path: string;
  section: SettingsSectionId;
  keywords: string[];
  target?: string;
  focusControl?: string;
};

export const accountScopedSections = new Set<SettingsSectionId>([
  'accounts',
  'providers',
  'auth',
  'identities',
  'sync',
  'privacy',
  'contacts',
  'rules',
  'templates',
]);

export const bulkEditableAccountSettingsSections = new Set<SettingsSectionId>(['accounts', 'sync', 'privacy']);

const sectionPresentation: Record<SettingsSectionId, Pick<SettingsNavigationItem, 'label' | 'description'>> = {
  general: {
    label: '通用',
    description: '管理界面、发送、通知与全局偏好。',
  },
  accounts: {
    label: '账号信息',
    description: '查看账号信息、添加或移除邮箱账号。',
  },
  providers: {
    label: '服务器与协议',
    description: '配置收信与发信服务器。',
  },
  auth: {
    label: '登录与安全',
    description: '管理授权码、OAuth2 与登录凭据。',
  },
  identities: {
    label: '发件身份',
    description: '管理发件身份、别名、回复地址与签名。',
  },
  sync: {
    label: '同步',
    description: '管理同步状态、文件夹映射与后台同步。',
  },
  privacy: {
    label: '隐私与安全',
    description: '控制远程图片、外部发件人提示与账号安全策略。',
  },
  ai: {
    label: 'AI 接入',
    description: '配置 AI 服务、模型与隐私授权。',
  },
  mcp: {
    label: 'MCP',
    description: '连接 MCP 服务，为 AI 功能提供外部工具。',
  },
  tools: {
    label: '效率工具',
    description: '管理联系人、写信模板与邮件自动化。',
  },
  contacts: {
    label: '联系人',
    description: '管理联系人、VIP、别名与导入导出。',
  },
  templates: {
    label: '模板',
    description: '管理写信模板、分类与变量。',
  },
  rules: {
    label: '自动化',
    description: '按条件自动处理新邮件。',
  },
  backup: {
    label: '数据与存储',
    description: '管理本地占用、附件缓存、下载位置与备份。',
  },
  about: {
    label: '关于',
    description: '查看版本、更新、开源许可与项目信息。',
  },
};

export function getSettingsSectionPresentation(section: SettingsSectionId) {
  return sectionPresentation[section];
}

export function isSettingsSectionId(value: unknown): value is SettingsSectionId {
  return typeof value === 'string' && value in sectionPresentation;
}

export const settingsAccountConfigurationItems: SettingsNavigationItem[] = [
  {
    id: 'providers',
    label: '服务器与协议',
    description: 'IMAP、POP3 与 SMTP 连接',
    keywords: ['服务商', '服务器', 'imap', 'pop3', 'smtp', '端口', 'tls', 'ssl'],
    icon: Server,
  },
  {
    id: 'auth',
    label: '登录与安全',
    description: '授权码、OAuth2 与登录凭据',
    keywords: ['登录', '密码', '授权码', 'oauth', 'oauth2', 'token'],
    icon: KeyRound,
  },
  {
    id: 'identities',
    label: '发件身份',
    description: '发件身份、别名、回复地址与签名',
    keywords: ['身份', '别名', '签名', 'reply-to', '回复地址'],
    icon: Signature,
  },
  {
    id: 'sync',
    label: '同步',
    description: '同步策略、文件夹映射与后台任务',
    keywords: ['同步', '文件夹', '映射', '后台', 'sync'],
    icon: RefreshCw,
  },
  {
    id: 'privacy',
    label: '隐私与安全',
    description: '远程图片、外部发件人提示与账号安全策略',
    keywords: ['隐私', '远程图片', '信任', '外部发件人'],
    icon: ShieldCheck,
  },
];

export const settingsAccountDetailItems: SettingsNavigationItem[] = [
  {
    id: 'accounts',
    label: '账号信息',
    description: '查看、添加与移除邮箱账号',
    keywords: ['账号', '邮箱', '添加账号', '切换账号', '移除账号'],
    icon: UserRound,
  },
  ...settingsAccountConfigurationItems,
];

export const settingsToolDetailItems: SettingsNavigationItem[] = [
  {
    id: 'contacts',
    label: '联系人',
    description: '联系人、VIP、别名与导入导出',
    keywords: ['联系人', '通讯录', '别名', 'vip', '合并', '导入', '导出', 'contact'],
    icon: ContactRound,
  },
  {
    id: 'templates',
    label: '模板',
    description: '写信模板、变量与常用模板',
    keywords: ['模板', '写信', '变量', '常用', '分类', '标签', 'template'],
    icon: LayoutTemplate,
  },
  {
    id: 'rules',
    label: '自动化',
    description: '邮件规则与自动处理',
    keywords: ['规则', '自动化', '过滤', '标签', '发件人', '主题', 'rule'],
    icon: Workflow,
  },
];

const nestedSettingsParents = new Map<SettingsSectionId, SettingsSectionId>([
  ...settingsAccountDetailItems.map((item) => [item.id, 'accounts'] as const),
  ...settingsToolDetailItems.map((item) => [item.id, 'tools'] as const),
]);

const settingsDetailItemsByParent = new Map<SettingsSectionId, SettingsNavigationItem[]>([
  ['accounts', settingsAccountDetailItems],
  ['tools', settingsToolDetailItems],
]);

export function getSettingsDetailItems(section: SettingsSectionId): SettingsNavigationItem[] {
  return settingsDetailItemsByParent.get(section) ?? [];
}

export function resolveSettingsNavigationSectionId(section: SettingsSectionId): SettingsSectionId {
  return nestedSettingsParents.get(section) ?? section;
}

export const settingsNavigationGroups: SettingsNavigationGroup[] = [
  {
    label: '偏好',
    items: [
      {
        id: 'general',
        label: '通用',
        description: '界面外观、发送偏好与通知。',
        keywords: ['通用', '外观', '主题', '发送', '通知', 'general', 'appearance'],
        icon: Settings2,
      },
      {
        id: 'accounts',
        label: '邮箱账号',
        description: '账号信息、发件身份与同步设置。',
        keywords: ['账号', '邮箱', '添加账号', '切换账号', 'account'],
        icon: UserRound,
      },
    ],
  },
  {
    label: '工具与数据',
    items: [
      {
        id: 'tools',
        label: '效率工具',
        description: '联系人、模板与自动化规则。',
        keywords: ['工具', '联系人', '模板', '自动化', 'tools'],
        icon: Workflow,
      },
      {
        id: 'backup',
        label: '数据与存储',
        description: '本地存储、缓存清理与数据备份。',
        keywords: ['数据', '存储', '缓存', '下载', '附件', '备份', '恢复', '导入', '导出', 'backup', 'storage'],
        icon: HardDrive,
      },
    ],
  },
  {
    label: '智能与集成',
    items: [
      {
        id: 'ai',
        label: 'AI 接入',
        description: 'AI 服务模型与密钥接入。',
        keywords: ['ai', '人工智能', '翻译', '摘要', 'api', 'openai', '模型', 'key', '接入'],
        icon: Sparkles,
      },
      {
        id: 'mcp',
        label: 'MCP',
        description: 'MCP 服务端点与工具连接。',
        keywords: ['mcp', '工具', 'json-rpc', '端点', 'token', '连接'],
        icon: PlugZap,
      },
    ],
  },
  {
    label: '支持',
    items: [
      {
        id: 'about',
        label: '关于',
        description: '版本信息、项目与开源许可。',
        keywords: ['关于', '版本', 'github', '开源', '许可', '更新', 'about', 'release'],
        icon: Info,
      },
    ],
  },
];

export const settingsNavigationItems = settingsNavigationGroups.flatMap((group) => (
  group.items.map((item) => ({ ...item, groupLabel: group.label }))
));

export const settingsSearchEntries: SettingsSearchEntry[] = [
  {
    label: '界面外观',
    path: '偏好 › 通用',
    section: 'general',
    target: 'appearance',
    keywords: [
      SETTINGS_APPEARANCE_SECTION_TITLE,
      SETTINGS_THEME_ROW_TITLE,
      ...Object.values(settingsThemeCopy).flatMap((option) => [option.label, option.description]),
      '主题', '外观', '亮色', '暗色', '模式', 'theme',
    ],
  },
  {
    label: '撤销发送',
    path: '偏好 › 通用',
    section: 'general',
    target: 'sending',
    focusControl: 'undo-send-delay',
    keywords: [
      ONBOARDING_SEND_DELAY_TITLE,
      '延迟发送', '发送延迟', '撤销发送延迟', '撤销', '撤回', 'undo', '5秒', '10秒',
    ],
  },
  {
    label: SETTINGS_NOTIFICATION_SECTION_TITLE,
    path: '偏好 › 通用',
    section: 'general',
    target: 'notifications',
    keywords: ['通知', '提醒', '通知设置', 'notification'],
  },
  {
    label: '只提醒 VIP',
    path: '偏好 › 通用',
    section: 'general',
    target: 'notifications',
    focusControl: 'vip-only',
    keywords: ['通知', 'vip', '只提醒', '重点联系人', '提醒'],
  },
  {
    label: '免打扰时段',
    path: '偏好 › 通用',
    section: 'general',
    target: 'notifications',
    focusControl: 'quiet-hours',
    keywords: ['通知', '免打扰', '静音', '时间', 'dnd'],
  },
  {
    label: '账号信息',
    path: '偏好 › 邮箱账号',
    section: 'accounts',
    target: 'account-overview',
    keywords: ['添加账号', '添加邮箱', '删除账号', '移除账号', '邮箱', 'display name'],
  },
  {
    label: '同步频率',
    path: '邮箱账号 › 同步',
    section: 'sync',
    target: 'sync-preferences',
    focusControl: 'sync-frequency',
    keywords: ['检查新邮件频率', '获取新邮件', '后台检查', 'sync'],
  },
  {
    label: '自动下载附件',
    path: '邮箱账号 › 同步',
    section: 'sync',
    target: 'sync-preferences',
    focusControl: 'auto-download',
    keywords: ['自动下载新邮件附件', '附件', '自动下载', 'download'],
  },
  {
    label: '跨邮箱发送提醒',
    path: '邮箱账号 › 账号信息',
    section: 'accounts',
    target: 'account-preferences',
    keywords: ['跨邮箱', '发送提醒', '跨账号', 'risk'],
  },
  {
    label: '收信与发信服务器',
    path: '邮箱账号 › 服务器与协议',
    section: 'providers',
    keywords: ['收信服务器', '发信服务器', 'imap', 'pop3', 'smtp', '端口', 'ssl', 'tls'],
  },
  {
    label: '登录凭据与授权码',
    path: '邮箱账号 › 登录与安全',
    section: 'auth',
    keywords: ['登录方式', '密码', '授权码', 'oauth', 'oauth2', 'token', '登录'],
  },
  {
    label: '发件身份',
    path: '邮箱账号 › 发件身份',
    section: 'identities',
    keywords: ['身份', '别名', '签名', 'reply-to', '回复地址', '显示名'],
  },
  {
    label: '同步与文件夹映射',
    path: '邮箱账号 › 同步',
    section: 'sync',
    target: 'sync-mailboxes',
    keywords: ['文件夹', '同步', '映射', 'imap folder'],
  },
  {
    label: '远程图片与账号安全',
    path: '邮箱账号 › 隐私与安全',
    section: 'privacy',
    keywords: ['隐藏远程图片', '隐藏邮件中的链接', '图片', '隐私', '信任', '外部发件人', '安全'],
  },
  {
    label: 'AI 功能',
    path: '智能与集成 › AI 接入',
    section: 'ai',
    target: 'ai',
    keywords: ['翻译', '摘要', '模板生成', '人工智能', 'ai 服务'],
  },
  {
    label: 'AI 服务与模型',
    path: '智能与集成 › AI 接入',
    section: 'ai',
    target: 'ai-llm-provider',
    keywords: ['openai', '模型', 'api', 'llm'],
  },
  {
    label: 'AI 连接参数',
    path: '智能与集成 › AI 接入 › 高级连接',
    section: 'ai',
    target: 'ai-advanced',
    keywords: ['endpoint', 'api key', 'token', 'timeout', '端点'],
  },
  {
    label: 'MCP 服务',
    path: '智能与集成 › MCP',
    section: 'mcp',
    target: 'mcp',
    keywords: ['mcp', '工具', 'json-rpc'],
  },
  {
    label: 'MCP 连接参数',
    path: '智能与集成 › MCP › 连接参数',
    section: 'mcp',
    target: 'mcp-connection',
    keywords: ['mcp', 'endpoint', 'token', '端点', '访问密钥'],
  },
  {
    label: '联系人与 VIP',
    path: '效率工具 › 联系人',
    section: 'contacts',
    keywords: ['联系人', '通讯录', '别名', 'vip', '导入联系人', '导入'],
  },
  {
    label: '写信模板',
    path: '效率工具 › 模板',
    section: 'templates',
    keywords: ['模板', '变量', '常用模板'],
  },
  {
    label: '邮件自动化规则',
    path: '效率工具 › 自动化',
    section: 'rules',
    keywords: ['规则', '过滤', '自动处理'],
  },
  {
    label: '附件缓存与下载位置',
    path: '工具与数据 › 数据与存储',
    section: 'backup',
    keywords: ['缓存', '附件', '下载目录', '下载位置', '存储占用', '存储'],
  },
  {
    label: '备份与恢复',
    path: '工具与数据 › 数据与存储',
    section: 'backup',
    keywords: ['备份', '恢复', '导入', '导出'],
  },
  {
    label: '版本与更新',
    path: '支持 › 关于',
    section: 'about',
    keywords: ['版本', '更新', 'github', 'license', '关于'],
  },
];

export const SETTINGS_SEARCH_RESULT_LIMIT = 10;

/** Single definition of the text a settings entry answers to. */
export function settingsSearchHaystack(entry: SettingsSearchEntry) {
  return [entry.label, entry.path, ...entry.keywords].join(' ').toLowerCase();
}

/**
 * Header search matching. Every whitespace-separated term must appear, so a
 * second word narrows the result list instead of widening it.
 */
export function filterSettingsSearchEntries(
  query: string,
  limit = SETTINGS_SEARCH_RESULT_LIMIT,
): SettingsSearchEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return settingsSearchEntries
    .filter((entry) => {
      const haystack = settingsSearchHaystack(entry);
      return terms.every((term) => haystack.includes(term));
    })
    .slice(0, limit);
}

export const connectionSettingsSections = new Set<SettingsSectionId>([
  'providers',
  'auth',
]);

export function getSettingsNavigationContext(activeSection: SettingsSectionId) {
  const resolvedSection = resolveSettingsNavigationSectionId(activeSection);
  const group = settingsNavigationGroups.find((candidate) => (
    candidate.items.some((item) => item.id === resolvedSection)
  )) ?? settingsNavigationGroups[0];
  const item = group.items.find((candidate) => candidate.id === resolvedSection) ?? group.items[0];

  return {
    group,
    item,
    index: Math.max(0, settingsNavigationItems.findIndex((candidate) => candidate.id === resolvedSection)),
  };
}
