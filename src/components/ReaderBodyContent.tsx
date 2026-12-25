import { Button } from './ui/button';
import { memo, useState } from 'react';
import { EmailBodySkeleton } from './EmailReaderSkeleton';
import { readableBodyError, readerBodyErrorKind } from '../hooks/readerBodyState';
import EmailShadowView from './reader/EmailShadowView';
import PlainMessageBody, { EmptyMessageBody } from './reader/PlainMessageBody';
import type { MessageTranslationFormat } from '../hooks/useMessageTranslation';
import { htmlHasRenderableContent, parseMailtoUrl } from '../mailUtils';
import { logWarn } from '../app/logger';
import { MAX_AUTO_RENDER_BODY_LENGTH } from '../app/messageBodyPolicy';

export type ReaderTranslationContent = {
  format: MessageTranslationFormat;
  content: string;
};

type ReaderBodyContentProps = {
  isBodyRenderReady: boolean;
  showPlaceholder: boolean;
  hasRenderableHtml: boolean;
  shouldOfferRemoteContent: boolean;
  readerHtml: string;
  plainBodyForReader: string;
  linksHidden: boolean;
  handleReaderHtmlClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  handleReaderHtmlContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void;
  onAllowRemoteImagesOnce: () => void;
  onOpenLink: (href: string) => void;
  onComposeNew: (fields?: { to?: string; cc?: string; bcc?: string; subject?: string; body?: string }) => void;
  translation?: ReaderTranslationContent | null;
  bodyFetchStatus?: 'loading' | 'error' | null;
  bodyFetchError?: string | null;
  onRetryBodyFetch?: () => void | Promise<void>;
  bodyErrorKind?: 'credentials' | 'network' | 'invalid-content';
  onRepairCredentials?: () => void;
  onExportMessage?: () => void;
  largeBodyApproved?: boolean;
};

function ReaderBodyContent({
  isBodyRenderReady,
  showPlaceholder,
  hasRenderableHtml,
  shouldOfferRemoteContent,
  readerHtml,
  plainBodyForReader,
  linksHidden,
  handleReaderHtmlClick,
  handleReaderHtmlContextMenu,
  onAllowRemoteImagesOnce,
  onOpenLink,
  onComposeNew,
  translation = null,
  bodyFetchStatus = null,
  bodyFetchError = null,
  onRetryBodyFetch,
  bodyErrorKind,
  onRepairCredentials,
  onExportMessage,
  largeBodyApproved = false,
}: ReaderBodyContentProps) {
  const [expandedBody, setExpandedBody] = useState<string | null>(null);
  const translatedHtml = translation?.format === 'html' ? translation.content : '';
  const translatedPlain = translation?.format === 'plain' ? translation.content : '';
  const translatedHtmlReady = Boolean(
    translatedHtml.trim() && htmlHasRenderableContent(translatedHtml),
  );
  const translatedPlainReady = Boolean(translatedPlain.trim());
  const useTranslation = translatedHtmlReady || translatedPlainReady;
  const activeHasRenderableHtml = useTranslation ? translatedHtmlReady : hasRenderableHtml;
  const activeReaderHtml = useTranslation && translatedHtmlReady ? translatedHtml : readerHtml;
  const activePlainBody = useTranslation && translatedPlainReady ? translatedPlain : plainBodyForReader;
  const activeBody = activeHasRenderableHtml ? activeReaderHtml : activePlainBody;
  const requiresExplicitRender = (!largeBodyApproved || useTranslation)
    && activeBody.length > MAX_AUTO_RENDER_BODY_LENGTH && expandedBody !== activeBody;
  // While the next message's body is being prepared, show the loading skeleton
  // instead of stale content from the previously rendered message.
  if (bodyFetchStatus === 'loading') {
    return <EmailBodySkeleton />;
  }
  if (bodyFetchStatus === 'error') {
    const kind = bodyErrorKind ?? readerBodyErrorKind(bodyFetchError ?? '');
    const needsLogin = kind === 'credentials';
    return (
      <EmptyMessageBody
        role="alert"
        title={needsLogin ? '重新登录后即可加载正文' : kind === 'invalid-content' ? '无法解析邮件正文' : '无法加载邮件正文'}
        detail={kind === 'invalid-content' ? bodyFetchError ?? undefined : needsLogin
          ? '这封邮件的正文尚未下载。请重新登录该账号；已缓存的邮件和附件不受影响。'
          : `${readableBodyError(bodyFetchError || '与邮件服务器的连接失败')}。请检查连接后重试。`}
        action={needsLogin && onRepairCredentials ? <Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={onRepairCredentials}>重新登录账号</Button> : onRetryBodyFetch ? (
          <Button variant="inherit" size="auto"
            type="button"
            className="reader-warning-primary-action"
            onClick={() => {
              Promise.resolve(onRetryBodyFetch()).catch(() => undefined);
            }}
          >
            重新获取正文
          </Button>
        ) : kind === 'invalid-content' && onExportMessage
          ? <Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={onExportMessage}>导出邮件副本</Button> : undefined}
      />
    );
  }
  if (!isBodyRenderReady) {
    return showPlaceholder ? <EmailBodySkeleton /> : <EmptyMessageBody title="正在准备邮件正文" />;
  }
  if (requiresExplicitRender) {
    return (
      <EmptyMessageBody
        title="邮件内容较长，暂未完整显示"
        detail="完整内容已保存在本地，加载可能需要一点时间。"
        action={<Button variant="inherit" size="auto" type="button" className="reader-warning-primary-action" onClick={() => setExpandedBody(activeBody)}>加载完整邮件</Button>}
      />
    );
  }
  if (activeHasRenderableHtml) {
    return (
      <div className="reader-html-container">
        <EmailShadowView
          className="reader-html"
          html={activeReaderHtml}
          linksHidden={linksHidden}
          onClick={handleReaderHtmlClick}
          onContextMenuCapture={handleReaderHtmlContextMenu}
          onContextMenu={handleReaderHtmlContextMenu}
          onLinkClick={(href) => {
            const lowerHref = href.toLowerCase();
            if (lowerHref.startsWith('mailto:')) {
              try {
                onComposeNew(parseMailtoUrl(href));
              } catch (error) {
                const fallbackTo = href.slice(7).split('?')[0];
                let fallbackAddress = fallbackTo;

                try {
                  if (fallbackTo) {
                    fallbackAddress = decodeURIComponent(fallbackTo);
                  }
                } catch (decodeError) {
                  logWarn('Failed to decode mailto recipient, using raw value', fallbackTo, decodeError);
                }

                onComposeNew(fallbackAddress ? { to: fallbackAddress } : undefined);
                logWarn('Failed to parse mailto URL, using fallback recipient:', href, error);
              }
            } else if (lowerHref.startsWith('http://') || lowerHref.startsWith('https://')) {
              onOpenLink(href);
            } else {
              logWarn('Blocked navigation to unsafe/unknown protocol:', href);
            }
          }}
        />
      </div>
    );
  }
  if (!useTranslation && shouldOfferRemoteContent) {
    return (
      <EmptyMessageBody
        title="正文主要由远程图片组成"
        detail="已先阻止自动加载，点击后会显示本邮件中的 HTTPS 图片；正文链接保持「已隐藏链接」，可在安全提示中查看后打开。"
        action={(
          <Button variant="inherit" size="auto"
            type="button"
            className="reader-warning-primary-action"
            onClick={onAllowRemoteImagesOnce}
          >
            查看内容
          </Button>
        )}
      />
    );
  }
  return <PlainMessageBody body={activePlainBody} linksHidden={linksHidden} />;
}

export default memo(ReaderBodyContent);
