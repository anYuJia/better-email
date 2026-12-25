import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Copy,
  FileText,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wand2,
} from '../icons';
import type { ComposeTemplate } from '../../app/types/composer';
import type { Account } from '../../app/types/account';
import type { AccountScope } from '../../app/types';
import { invoke } from '../../tauriBridge';
import {
  TEMPLATE_VARIABLES,
  deleteTemplate,
  duplicateTemplate,
  loadTemplates,
  parseAiGeneratedTemplate,
  saveTemplate,
  templatesForAccount,
} from '../../app/templateStore';
import { aiErrorMessage, generateTemplate } from '../../app/aiService';
import { loadAiServiceConfig } from '../../app/aiServiceConfig';
import type { AiRequestError } from '../../app/types/ai';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import {
  SettingsBadge,
  SettingsButton,
  SettingsEmptyState,
  SettingsField,
  SettingsNotice,
  SettingsSection,
  SettingsSwitch,
} from './shared';
import { IPC } from '../../ipc/commands';
import type { MessageToast } from '../MessageToastStack';
import ConfirmDialog from '../ConfirmDialog';

type TemplateEditor = {
  id: string;
  name: string;
  subject: string;
  body: string;
  category: string;
  tags: string;
  account_id: number;
  is_favorite: boolean;
};

type TemplateSettingsProps = {
  accountScope?: AccountScope;
  accounts?: Account[];
  onNavigateToAi?: () => void;
  onNotify?: (message: string, tone?: MessageToast['tone']) => void;
};

const emptyEditor: TemplateEditor = {
  id: '',
  name: '',
  subject: '',
  body: '',
  category: '',
  tags: '',
  account_id: 0,
  is_favorite: false,
};

const PREVIEW_SAMPLES: Record<string, string> = {
  '{{contact.name}}': '示例联系人',
  '{{contact.email}}': 'contact@example.com',
  '{{account.email}}': 'me@example.com',
  '{{signature}}': '（此处插入你的签名）',
};

function renderTemplatePreview(text: string): string {
  let rendered = text;
  for (const [variable, sample] of Object.entries(PREVIEW_SAMPLES)) {
    rendered = rendered.split(variable).join(sample);
  }
  return rendered.split('{{today}}').join(new Date().toISOString().slice(0, 10));
}

function editorFromTemplate(template: ComposeTemplate): TemplateEditor {
  return {
    id: template.id,
    name: template.name,
    subject: template.subject,
    body: template.body,
    category: template.category,
    tags: template.tags.join(', '),
    account_id: template.account_id,
    is_favorite: template.is_favorite,
  };
}

export default function TemplateSettings({
  accountScope = 'all',
  accounts: accountOptions,
  onNavigateToAi,
  onNotify = () => undefined,
}: TemplateSettingsProps) {
  const [templates, setTemplates] = useState<ComposeTemplate[]>(() => loadTemplates());
  const [loadedAccounts, setLoadedAccounts] = useState<Account[]>([]);
  const [query, setQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [editor, setEditor] = useState<TemplateEditor>(emptyEditor);
  const [editing, setEditing] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<{ subject: string; body: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeVariableField, setActiveVariableField] = useState<'subject' | 'body'>('body');
  const [aiEnabled] = useState(() => loadAiServiceConfig().enabled);

  useEffect(() => {
    if (accountOptions) return;
    void invoke<Account[]>(IPC.ListAccounts).then(setLoadedAccounts).catch(() => undefined);
  }, [accountOptions]);

  const accounts = accountOptions ?? loadedAccounts;
  const accountScopeItems = [
    { value: '0', label: '全局（所有账号）' },
    ...accounts.map((entry) => ({
      value: String(entry.id),
      label: `仅 ${entry.display_name || entry.email}（${entry.email}）`,
    })),
  ];
  const visibleTemplates = useMemo(
    () => templatesForAccount(templates, accountScope === 'all' ? null : accountScope),
    [accountScope, templates],
  );

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const candidates = favoritesOnly
      ? visibleTemplates.filter((template) => template.is_favorite)
      : visibleTemplates;
    if (!term) return candidates;
    return candidates.filter((template) => (
      [template.name, template.subject, template.category, template.tags.join(' ')]
        .join(' ')
        .toLowerCase()
        .includes(term)
    ));
  }, [query, favoritesOnly, visibleTemplates]);

  const isEmptyList = visibleTemplates.length === 0 && !query && !favoritesOnly;

  function refresh(next: ComposeTemplate[]) {
    setTemplates(next);
  }

  function startCreate() {
    setEditor({ ...emptyEditor, account_id: accountScope === 'all' ? 0 : accountScope });
    setEditing(true);
  }

  function startEdit(template: ComposeTemplate) {
    setEditor(editorFromTemplate(template));
    setEditing(true);
  }

  function saveEditor() {
    if (!editor.name.trim()) {
      onNotify('请填写模板名称。', 'error');
      return;
    }
    const existing = editor.id ? loadTemplates().find((template) => template.id === editor.id) : null;
    const templateAccountId = editor.id
      ? editor.account_id
      : accountScope === 'all'
        ? 0
        : accountScope;
    const next = saveTemplate({
      id: editor.id || crypto.randomUUID(),
      name: editor.name,
      subject: editor.subject,
      body: editor.body,
      html_body: existing?.html_body ?? '',
      category: editor.category.trim(),
      tags: editor.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
      account_id: templateAccountId,
      is_favorite: editor.is_favorite,
      created_at: existing?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    refresh(next);
    setEditing(false);
    setEditor(emptyEditor);
    onNotify(`模板已保存：${editor.name}`, 'success');
  }

  function duplicate(template: ComposeTemplate) {
    const copy = duplicateTemplate(template.id);
    if (copy) {
      refresh(loadTemplates());
      onNotify(`已复制模板：${copy.name}`, 'success');
    }
  }

  function removeTemplate() {
    if (!confirmDeleteId) return;
    const target = templates.find((template) => template.id === confirmDeleteId);
    refresh(deleteTemplate(confirmDeleteId));
    setConfirmDeleteId(null);
    if (target) onNotify(`模板已删除：${target.name}`, 'success');
  }

  function openAiGenerator() {
    setAiOpen(true);
  }

  async function runAiGenerate() {
    setAiBusy(true);
    setAiPreview(null);
    try {
      const result = await generateTemplate(aiPrompt);
      setAiPreview(parseAiGeneratedTemplate(result.content));
      onNotify('AI 已生成模板，请确认后保存。', 'info');
    } catch (error) {
      onNotify(aiErrorMessage(error as AiRequestError), 'error');
    } finally {
      setAiBusy(false);
    }
  }

  function saveAiPreview() {
    if (!aiPreview) return;
    const next = saveTemplate({
      id: crypto.randomUUID(),
      name: editor.name.trim() || (aiPrompt.trim() ? `${aiPrompt.trim().slice(0, 20)}模板` : 'AI 生成模板'),
      subject: aiPreview.subject,
      body: aiPreview.body,
      html_body: '',
      category: editor.category.trim(),
      tags: editor.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
      account_id: editor.account_id || (accountScope === 'all' ? 0 : accountScope),
      is_favorite: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    refresh(next);
    setAiPreview(null);
    setAiPrompt('');
    onNotify('AI 生成的模板已保存。', 'success');
  }

  function insertVariable(variableName: string) {
    setEditor((current) => ({
      ...current,
      [activeVariableField]: `${current[activeVariableField]}${current[activeVariableField] ? ' ' : ''}${variableName}`,
    }));
  }

  function accountLabel(accountId: number): string {
    if (accountId === 0) return '所有账号';
    const account = accounts.find((entry) => entry.id === accountId);
    if (!account) return `账号 #${accountId}`;
    const displayName = account.display_name.trim();
    return displayName && displayName !== account.email
      ? `${displayName} · ${account.email}`
      : account.email;
  }

  useEffect(() => {
    setEditing(false);
    setEditor(emptyEditor);
    setConfirmDeleteId(null);
  }, [accountScope]);

  return (
    <SettingsSection
      title="模板管理"
      description="维护常用写信模板，支持变量与 AI 辅助生成。"
      badge={<SettingsBadge tone="neutral">{visibleTemplates.length} 个模板</SettingsBadge>}
      dataSection="templates"
 >
      <div className="template-toolbar">
        <div className="template-search">
          <Search size={16} aria-hidden="true" />
          <Input
            type="text"
            placeholder="搜索模板名称、主题或标签"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
 />
        </div>
        <SettingsButton
          className={`template-filter-button${favoritesOnly ? ' active' : ''}`}
          aria-pressed={favoritesOnly}
          icon={<Star size={16} />}
          onClick={() => setFavoritesOnly((current) => !current)}
 >
          常用
        </SettingsButton>
        <SettingsButton icon={<Sparkles size={16} />} onClick={openAiGenerator}>
          AI 生成
        </SettingsButton>
        <SettingsButton variant="primary" icon={<Plus size={16} />} onClick={startCreate}>
          新建模板
        </SettingsButton>
      </div>

      <div className={`template-ai-generator${aiOpen ? '' : ' is-collapsed'}`}>
        <Button variant="inherit" size="auto"
          type="button"
          className="template-ai-toggle"
          aria-label="AI 辅助生成模板"
          aria-expanded={aiOpen}
          onClick={() => setAiOpen((current) => !current)}
 >
          <Wand2 size={16} aria-hidden="true" />
          <strong>AI 辅助生成模板</strong>
          <small>描述用途后自动生成主题与正文，可编辑后保存。</small>
          <ChevronDown size={16} className="template-ai-chevron" aria-hidden="true" />
        </Button>
        {aiOpen && (
          <div className="template-ai-body">
            {!aiEnabled && (
              <SettingsNotice tone="warning" title="提示：AI 接入尚未开启" action={
                onNavigateToAi ? (
                  <SettingsButton size="sm" onClick={onNavigateToAi}>前往 AI 接入设置</SettingsButton>
                ) : undefined
              }>
                <p>请先在「AI 接入」设置中配置并开启，才能使用模板生成。</p>
              </SettingsNotice>
            )}
            <div className="template-ai-row">
              <Input
                className="settings-text-input"
                type="text"
                placeholder="描述模板用途，如：给新客户发送产品介绍与报价"
                value={aiPrompt}
                onChange={(event) => setAiPrompt(event.target.value)}
 />
              <SettingsButton
                variant="primary"
                disabled={aiBusy || !aiPrompt.trim()}
                icon={<Sparkles size={16} />}
                onClick={runAiGenerate}
 >
                {aiBusy ? '生成中…' : 'AI 生成'}
              </SettingsButton>
            </div>
            {aiPreview && (
              <div className="template-ai-preview">
                <SettingsField label="生成的主题">
                  <Input
                    className="settings-text-input"
                    type="text"
                    value={aiPreview.subject}
                    onChange={(event) => setAiPreview({ ...aiPreview, subject: event.target.value })}
 />
                </SettingsField>
                <SettingsField label="生成的正文">
                  <Textarea
                    className="settings-textarea"
                    rows={6}
                    value={aiPreview.body}
                    onChange={(event) => setAiPreview({ ...aiPreview, body: event.target.value })}
 />
                </SettingsField>
                <div className="st-actions">
                  <SettingsButton onClick={() => setAiPreview(null)}>放弃</SettingsButton>
                  <SettingsButton variant="primary" icon={<Pencil size={16} />} onClick={saveAiPreview}>
                    保存为模板
                  </SettingsButton>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="template-editor">
          <div className="template-editor-header">
            <h3>{editor.id ? '编辑模板' : '新建模板'}</h3>
            <SettingsButton size="sm" icon={<Sparkles size={16} />} onClick={openAiGenerator}>
              用 AI 生成
            </SettingsButton>
          </div>
          <SettingsField label="名称">
            <Input
              className="settings-text-input"
              type="text"
              aria-label="模板名称"
              placeholder="模板名称"
              value={editor.name}
              onChange={(event) => setEditor({ ...editor, name: event.target.value })}
 />
          </SettingsField>
          <SettingsField label="邮件主题">
            <Input
              className="settings-text-input"
              type="text"
              aria-label="邮件主题"
              placeholder="邮件主题（可插入 {{contact.name}} 等变量）"
              value={editor.subject}
              onFocus={() => setActiveVariableField('subject')}
              onChange={(event) => setEditor({ ...editor, subject: event.target.value })}
 />
          </SettingsField>
          <SettingsField label="正文">
            <Textarea
              className="settings-textarea"
              rows={7}
              aria-label="正文"
              placeholder="邮件正文（可插入 {{today}}、{{contact.name}} 等变量）"
              value={editor.body}
              onFocus={() => setActiveVariableField('body')}
              onChange={(event) => setEditor({ ...editor, body: event.target.value })}
 />
          </SettingsField>
          <SettingsField label="分类">
            <Input
              className="settings-text-input"
              type="text"
              aria-label="分类"
              placeholder="如：商务 / 跟进 / 感谢（留空为未分类）"
              value={editor.category}
              onChange={(event) => setEditor({ ...editor, category: event.target.value })}
 />
          </SettingsField>
          <SettingsField label="标签（逗号分隔）">
            <Input
              className="settings-text-input"
              type="text"
              aria-label="标签"
              placeholder="如：销售, 客户"
              value={editor.tags}
              onChange={(event) => setEditor({ ...editor, tags: event.target.value })}
 />
          </SettingsField>
          <SettingsField label="适用账号" labelMode="static">
            <Select
              items={accountScopeItems}
              value={String(editor.account_id)}
              onValueChange={(nextValue) => {
                if (nextValue === null) return;
                setEditor({ ...editor, account_id: Number(nextValue) || 0 });
              }}
            >
              <SelectTrigger
                className="settings-select-trigger settings-select-trigger--wide"
                aria-label="适用账号"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
              className="settings-select-content"
              alignItemWithTrigger={false}
            >
                {accountScopeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsField>
          <SettingsSwitch
            label="设为常用模板"
            description="在写信时优先展示，并可通过「常用」筛选快速查找。"
            checked={editor.is_favorite}
            onChange={(checked) => setEditor({ ...editor, is_favorite: checked })}
 />

          <div className="template-variable-hints">
            <strong>变量（点击插入到{activeVariableField === 'subject' ? '主题' : '正文'}）</strong>
            {TEMPLATE_VARIABLES.map((variable) => (
              <Button variant="inherit" size="auto"
                type="button"
                key={variable.name}
                className="template-variable-chip"
                title={variable.description}
                onClick={() => insertVariable(variable.name)}
 >
                <code>{variable.name}</code>
                <small>{variable.label}</small>
              </Button>
            ))}
            <small>无法解析的变量会按原文保留。</small>
          </div>

          {(editor.subject.trim() || editor.body.trim()) && (
            <div className="template-preview">
              <strong>预览（使用示例联系人）</strong>
              {editor.subject.trim() && (
                <p className="template-preview-subject">{renderTemplatePreview(editor.subject)}</p>
              )}
              {editor.body.trim() && (
                <pre className="template-preview-body">{renderTemplatePreview(editor.body)}</pre>
              )}
              <small>实际发送时按真实联系人、日期与签名渲染。</small>
            </div>
          )}

          <div className="st-actions">
            <SettingsButton onClick={() => setEditing(false)}>取消</SettingsButton>
            <SettingsButton variant="primary" icon={<Pencil size={16} />} onClick={saveEditor}>
              保存模板
            </SettingsButton>
          </div>
        </div>
      )}

      {isEmptyList ? (
        <SettingsEmptyState
          actions={
            <div className="st-actions">
              <SettingsButton variant="primary" icon={<Plus size={16} />} onClick={startCreate}>
                新建模板
              </SettingsButton>
              <SettingsButton icon={<Sparkles size={16} />} onClick={openAiGenerator}>
                AI 生成
              </SettingsButton>
            </div>
          }
 >
          <span className="template-empty-icon" aria-hidden="true"><FileText size={20} /></span>
          <strong>暂无模板</strong>
          <small>新建一个模板，或使用 AI 辅助生成。</small>
        </SettingsEmptyState>
      ) : (
        <div className="template-list">
          {filtered.length === 0 && (
            <p className="settings-empty-hint">没有符合条件的模板。</p>
          )}
          {filtered.map((template) => (
            <div className="template-row" key={template.id}>
              <div className="template-row-main">
                <strong>
                  {template.is_favorite && <Star size={16} className="template-favorite" />}
                  {template.name}
                </strong>
                <small>{template.subject || '（无主题）'}</small>
                {template.category && <em className="template-category">{template.category}</em>}
                {template.tags.map((tag) => <em key={tag} className="template-tag">{tag}</em>)}
                <SettingsBadge tone="neutral">适用：{accountLabel(template.account_id)}</SettingsBadge>
                <span className="template-updated">更新于 {new Date(template.updated_at).toLocaleDateString()}</span>
              </div>
              <div className="template-row-actions">
                <SettingsButton size="sm" variant="ghost" title="编辑" aria-label={`编辑 ${template.name}`} icon={<Pencil size={16} />} onClick={() => startEdit(template)} />
                <SettingsButton size="sm" variant="ghost" title="复制" aria-label={`复制 ${template.name}`} icon={<Copy size={16} />} onClick={() => duplicate(template)} />
                <SettingsButton
                  size="sm"
                  variant="danger-secondary"
                  title="删除"
                  aria-label={`删除 ${template.name}`}
                  icon={<Trash2 size={16} />}
                  onClick={() => setConfirmDeleteId(template.id)}
 />
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="删除模板"
        description="删除后无法恢复此模板。"
        summaryText={templates.find((template) => template.id === confirmDeleteId)?.name}
        confirmText="删除模板"
        onCancel={() => setConfirmDeleteId(null)}
        onConfirm={removeTemplate}
 />
    </SettingsSection>
  );
}
