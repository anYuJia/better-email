import { Button } from '../ui/button';
import {
  Archive,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Languages,
  Loader2,
  MailOpen,
  MoreHorizontal,
  RefreshCw,
  Reply,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
} from '../icons';
import { canSnoozeRole } from '../../app/snooze';
import {
  canArchiveMessageRole,
  canReplyToMessageRole,
} from '../../app/messageActionState';
import type { Folder, Message } from '../../app/types';
import SenderIdentity from './SenderIdentity';
import ReaderSubject from './ReaderSubject';
import ReaderAiContextActions from './ReaderAiContextActions';
import { useDetailsMenu } from '../../hooks/useDetailsMenu';
import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  buildSingleMessageContextItems,
  type MessageContextAction,
} from '../messageContextMenu';
import { ContextMenuContent, type ContextMenuItem } from '../ContextMenu';

export type ComposeMode = 'reply' | 'replyAll' | 'forward';

type ReaderToolbarProps = {
  selected: Message;
  folders: Folder[];
  selectedSenderTrusted: boolean;
  selectedSenderDomain: string;
  selectedExternalBlocked: boolean;
  onTrustRemoteImages: (scope: 'sender' | 'domain') => void;
  onBlockSender: () => void;
  needsTranslation: boolean;
  translationActive: boolean;
  translationCompleted: boolean;
  translationLoading: boolean;
  onTranslateMessage: () => void;
  onToggleTranslation: () => void;
  onToggleStar: (message: Message) => void;
  onEditDraft: (message: Message) => void;
  onComposeNew?: (fields: { to: string }) => void;
  onComposeFromMessage: (message: Message, mode: ComposeMode, prefillBody?: string) => void;
  onReply?: () => void;
  metadata?: ReactNode;
  labelsMenu?: ReactNode;
  onRestoreFromTrash: () => void;
  onMoveArchive: () => void;
  onToggleRead: (message: Message) => void;
  onMoveTrash: () => void;
  onUnsnooze: () => void;
  onSnooze: () => void;
  onExportMessage: () => void;
  onFetchBody: () => void;
  onMarkNotSpam: () => void;
  onMarkAsSpam: () => void;
  onPermanentlyDelete: () => void;
  onEmptyTrash: () => void;
  onMoveToFolder: (folder: Folder) => void;
};

function ReaderMoreMenu({ items }: { items: ContextMenuItem[] }) {
  const moreMenuRef = useRef<HTMLDetailsElement>(null);
  const moreMenu = useDetailsMenu(moreMenuRef, { floating: true });
  return (
    <details
      className="reader-more-menu compact-menu"
      ref={moreMenuRef}
      data-floating-menu="true"
 >
      <summary className="icon-only-summary" title="更多操作" aria-label="更多操作">
        <MoreHorizontal size={18} aria-hidden="true" />
      </summary>
      <div
        className="context-menu-surface context-menu--anchored reader-more-menu-panel"
        data-floating-menu-panel="true"
 >
        <ContextMenuContent items={items} onClose={moreMenu.closeMenu} ariaLabel="邮件操作" />
      </div>
    </details>
  );
}

function ReaderToolbar({
  selected,
  folders,
  selectedSenderTrusted,
  selectedSenderDomain,
  selectedExternalBlocked,
  onTrustRemoteImages,
  onBlockSender,
  needsTranslation,
  translationActive,
  translationCompleted,
  translationLoading,
  onTranslateMessage,
  onToggleTranslation,
  onToggleStar,
  onEditDraft,
  onComposeNew,
  onComposeFromMessage,
  onReply,
  metadata,
  labelsMenu,
  onRestoreFromTrash,
  onMoveArchive,
  onToggleRead,
  onMoveTrash,
  onUnsnooze,
  onSnooze,
  onExportMessage,
  onFetchBody,
  onMarkNotSpam,
  onMarkAsSpam,
  onPermanentlyDelete,
  onEmptyTrash,
  onMoveToFolder,
}: ReaderToolbarProps) {
  const isDraft = selected.folder_role === 'drafts';
  const isTrash = selected.folder_role === 'trash';
  const canReply = canReplyToMessageRole(selected.folder_role);
  const canArchive = canArchiveMessageRole(selected.folder_role);
  const canSnooze = canSnoozeRole(selected.folder_role);
  const isSnoozed = selected.folder_role === 'snoozed';
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.innerWidth <= 720);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [aiMenuActions, setAiMenuActions] = useState<ContextMenuItem[]>([]);
  const detailsId = useId();
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 720px)');
    if (!media) return undefined;
    const update = () => setIsMobileViewport(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => setDetailsOpen(false), [selected.id, isMobileViewport]);
  const runContextAction = (action: MessageContextAction) => {
    switch (action) {
      case 'read':
      case 'unread':
        onToggleRead(selected);
        break;
      case 'star':
      case 'unstar':
        onToggleStar(selected);
        break;
      case 'archive':
        onMoveArchive();
        break;
      case 'trash':
        onMoveTrash();
        break;
      case 'restore':
        onRestoreFromTrash();
        break;
      case 'snooze':
        onSnooze();
        break;
      case 'unsnooze':
        onUnsnooze();
        break;
      case 'spam':
        onMarkAsSpam();
        break;
      case 'not-spam':
        onMarkNotSpam();
        break;
      case 'permanent-delete':
        onPermanentlyDelete();
        break;
      case 'copy-sender':
      case 'copy-subject':
        break;
    }
  };
  const singleItems = buildSingleMessageContextItems({
    message: selected,
    folders,
    labels: [],
    onSelectMessage: () => {},
    onComposeFromMessage: (_message, mode) => mode === 'reply' && onReply
      ? onReply() : onComposeFromMessage(selected, mode),
    onRunMessageAction: (_message, action) => runContextAction(action),
    onMoveMessageToFolder: (_message, folder) => onMoveToFolder(folder),
    onToggleMessageLabel: () => {},
  });
  const copyInfoItem = singleItems.find((item) => item.id === 'copy-message-info');
  const readerMenuItems = singleItems.filter((item) => ![
    'open',
    ...(!isTrash ? ['reply'] : []),
    'snooze',
    'unsnooze',
    'archive',
    'restore',
    'copy-message-info',
  ].includes(item.id));
  const canToggleTranslation = translationCompleted;
  const translationActionLabel = translationActive
    ? '显示原文'
    : translationCompleted
      ? '显示译文'
      : '翻译邮件';
  const showTranslationAction = !isDraft && needsTranslation && !isMobileViewport;
  const hasDetailsDisclosure = Boolean(metadata) && isMobileViewport;
  const hasContextRow = Boolean(metadata || labelsMenu || showTranslationAction);
  const extraItems: ContextMenuItem[] = [
    {
      id: 'export-eml',
      label: '导出 EML',
      icon: <Download size={18} />,
      separatorBefore: true,
      onSelect: onExportMessage,
    },
    ...(isMobileViewport && !isDraft && needsTranslation
      ? [{
          id: 'menu-translate',
          label: translationActionLabel,
          icon: <Languages size={18} />,
          onSelect: canToggleTranslation ? onToggleTranslation : onTranslateMessage,
        }]
      : []),
    ...(selected.remote_uid > 0 && !selected.body.trim()
      ? [{
          id: 'fetch-body',
          label: '重新获取正文',
          icon: <RefreshCw size={18} />,
          onSelect: onFetchBody,
        }]
      : []),
    ...(!isDraft && selected.sender_email.trim()
      ? [{
          id: 'sender-safety',
          label: '发件人安全',
          icon: <ShieldCheck size={18} />,
          separatorBefore: true,
          children: [
            ...(!selectedSenderTrusted && !selectedExternalBlocked
              ? [{
                  id: 'trust-sender',
                  label: '信任发件人',
                  icon: <ShieldCheck size={18} />,
                  onSelect: () => onTrustRemoteImages('sender'),
                }]
              : []),
            ...(selectedSenderDomain && !selectedSenderTrusted && !selectedExternalBlocked
              ? [{
                  id: 'trust-domain',
                  label: `信任 ${selectedSenderDomain}`,
                  icon: <ShieldCheck size={18} />,
                  onSelect: () => onTrustRemoteImages('domain'),
                }]
              : []),
            {
              id: 'block-sender',
              label: '阻止该发件人',
              icon: <ShieldOff size={18} />,
              onSelect: onBlockSender,
            },
          ],
        }]
      : []),
  ];
  const dangerIndex = readerMenuItems.findIndex((item) => item.danger);
  readerMenuItems.splice(dangerIndex < 0 ? readerMenuItems.length : dangerIndex, 0, ...extraItems);
  if (isTrash) {
    readerMenuItems.push({
      id: 'empty-trash',
      label: '清空废纸篓',
      icon: <Trash2 size={18} />,
      danger: true,
      onSelect: onEmptyTrash,
    });
  }

  // Touch layout: the primary commands live in the bottom bar
  // (回复／归档／稍后处理), so the More menu carries the secondary work and
  // groups copy/export and AI into clearly named submenus.
  const touchMenuItems: ContextMenuItem[] | null = isMobileViewport ? (() => {
    const items = readerMenuItems.filter((item) => item.id !== 'export-eml');
    const danger = items.filter((item) => item.danger).map((item) => ({ ...item, separatorBefore: true }));
    const grouped: ContextMenuItem[] = items.filter((item) => !item.danger);
    if (aiMenuActions.length > 0) {
      grouped.push({
        id: 'reader-ai-tools',
        label: 'AI 工具',
        detail: '外部 AI 遵循隐私确认设置',
        icon: <Sparkles size={18} />,
        separatorBefore: true,
        children: aiMenuActions,
      });
    }
    grouped.push({
      id: 'copy-export',
      label: '复制与导出',
      icon: <Copy size={18} />,
      separatorBefore: true,
      children: [
        ...(copyInfoItem?.children ?? []).map(({ separatorBefore: _separatorBefore, ...child }) => child),
        {
          id: 'export-eml',
          label: '导出 EML',
          icon: <Download size={18} />,
          separatorBefore: true,
          onSelect: onExportMessage,
        },
      ],
    });
    return [...grouped, ...danger];
  })() : null;

  const renderDesktopAiMenu = (aiActions: ContextMenuItem[]) => {
    const items = [...readerMenuItems];
    const danger = items.findIndex((item) => item.danger);
    items.splice(danger < 0 ? items.length : danger, 0, {
      id: 'reader-ai-tools',
      label: 'AI 邮件工具',
      detail: '外部 AI 遵循隐私确认设置',
      icon: <Sparkles size={18} />,
      separatorBefore: true,
      children: aiActions,
    });
    return <ReaderMoreMenu items={items} />;
  };

  return (
    <header className="reader-header">
      <ReaderSubject subject={selected.subject} />
      <div className="reader-identity-row">
        <SenderIdentity message={selected} onComposeNew={onComposeNew} />
        {hasDetailsDisclosure && (
          <Button variant="inherit" size="auto"
            type="button"
            className="reader-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={() => setDetailsOpen((current) => !current)}
          >
            <span>{detailsOpen ? '收起' : '详情'}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
        )}
      </div>
      <div className="reader-actions" aria-label="邮件操作">
        {isTrash ? (
          <div className="reader-action-group reader-response-actions" role="group" aria-label="废纸篓操作">
            <Button variant="inherit" size="auto" type="button" className="primary-action reader-restore-action"
              title="恢复到收件箱" aria-label="恢复到收件箱" onClick={onRestoreFromTrash}>
              <RotateCcw size={18} />
              <span>恢复</span>
            </Button>
          </div>
        ) : isDraft ? (
          <div className="reader-action-group reader-response-actions" role="group" aria-label="草稿操作">
            <Button variant="inherit" size="auto" className="primary-action" title="继续编辑草稿" onClick={() => onEditDraft(selected)}>
              <MailOpen size={18} />
              <span>继续编辑</span>
            </Button>
          </div>
        ) : canReply ? (
          <div className="reader-action-group reader-response-actions" role="group" aria-label="回复操作">
            <Button variant="inherit" size="auto" type="button" className="primary-action reader-reply-action" title="回复" onClick={onReply ?? (() => onComposeFromMessage(selected, 'reply'))}>
              <Reply size={18} />
              <span>回复</span>
            </Button>
          </div>
        ) : null}
        {!isTrash && (canArchive || canSnooze || isSnoozed) && <div className="reader-action-group reader-message-actions" role="group" aria-label="整理操作">
          {canArchive && (
            <Button variant="inherit" size="auto" className="icon-only-action reader-archive-action" aria-label="归档" title="归档" onClick={onMoveArchive}>
              <Archive size={18} aria-hidden="true" />
            </Button>
          )}
          {isSnoozed ? (
            <Button variant="inherit" size="auto"
              className="icon-only-action reader-snooze-action"
              aria-label="取消稍后处理"
              title="取消稍后处理"
              onClick={onUnsnooze}
 >
              <Clock size={18} aria-hidden="true" />
            </Button>
          ) : canSnooze && (
            <Button variant="inherit" size="auto"
              className="icon-only-action reader-snooze-action"
              aria-label="稍后处理"
              title="稍后处理"
              onClick={onSnooze}
 >
              <Clock size={18} aria-hidden="true" />
            </Button>
          )}
        </div>}
        {!isDraft && (
          <div className="reader-ai-context-actions">
            <ReaderAiContextActions
              key={`reader-ai:${selected.account_id}:${selected.id}`}
              message={selected}
              renderMenu={isMobileViewport ? undefined : renderDesktopAiMenu}
              hideTrigger={isMobileViewport}
              onMenuActions={isMobileViewport ? setAiMenuActions : undefined}
              onComposeFromMessage={onComposeFromMessage}
 />
          </div>
        )}
        {(isDraft || isMobileViewport) && <ReaderMoreMenu items={isMobileViewport && touchMenuItems ? touchMenuItems : readerMenuItems} />}
      </div>
      {hasDetailsDisclosure && (
        <div
          className="reader-context-row reader-details-panel"
          id={detailsId}
          hidden={!detailsOpen}
        >
          {metadata}
          <div className="reader-meta reader-meta-recipients">
            {selected.recipients.trim() && <span>收件人：{selected.recipients}</span>}
            {selected.cc.trim() && <span>抄送：{selected.cc}</span>}
            {selected.bcc.trim() && <span>密送：{selected.bcc}</span>}
          </div>
        </div>
      )}
      {((hasContextRow && !isMobileViewport) || Boolean(labelsMenu)) && <div className="reader-context-row">
        {!isMobileViewport && metadata}
        {labelsMenu}
        {showTranslationAction && (
          <Button variant="inherit" size="auto"
            type="button"
            className={`reader-translate-action${translationActive ? ' active' : ''}`}
            title="检测到外语邮件，点击翻译为中文"
            aria-label={translationActionLabel === '翻译邮件' ? '翻译为中文' : translationActionLabel}
            onClick={canToggleTranslation ? onToggleTranslation : onTranslateMessage}
            disabled={translationLoading}
 >
            {translationLoading ? (
              <Loader2 size={16} className="reader-translation-spinner" />
            ) : (
              <Languages size={16} />
            )}
            <span>{translationActive ? '显示原文' : translationCompleted ? '显示译文' : '翻译为中文'}</span>
          </Button>
        )}
      </div>}
    </header>
  );
}

export default memo(ReaderToolbar);
