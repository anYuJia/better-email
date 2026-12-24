import { useState, useRef, useEffect, useMemo, useCallback, Dispatch, SetStateAction } from 'react';
import { resolveCidInlineImages } from '../../app/inlineImages';
import { localFileAssetUrl, invoke } from '../../tauriBridge';
import type { Message, Attachment } from '../../app/types';
import { IPC } from '../../ipc/commands';
import { logError } from '../../app/logger';

/** Max attachment size allowed for Data URL fallback (2 MB). Larger files stay on asset URL path only. */
const INLINE_IMAGE_DATA_URL_FALLBACK_MAX_BYTES = 2 * 1024 * 1024;
const INLINE_IMAGE_DATA_URL_FALLBACK_MAX_COUNT = 8;
const INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_BYTES = 8 * 1024 * 1024;
const INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_CHARS = 12 * 1024 * 1024;

export function attachmentErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error:\s*/i, '').trim() || '附件下载失败，请重试。';
}

type UseInlineImagesOptions = {
  selected: Message | null;
  attachments: Attachment[];
  attachmentErrors: Record<number, string>;
  setAttachmentErrors: Dispatch<SetStateAction<Record<number, string>>>;
  onFetchBody: () => void | Promise<void>;
  handleAttachmentDownload: (attachment: Attachment) => Promise<Attachment | null>;
};

export default function useInlineImages({
  selected,
  attachments,
  attachmentErrors,
  setAttachmentErrors,
  onFetchBody,
  handleAttachmentDownload,
}: UseInlineImagesOptions) {
  const [inlineImageRefreshError, setInlineImageRefreshError] = useState('');
  const [inlineImageDataUrls, setInlineImageDataUrls] = useState<Record<number, string>>({});
  const [inlineImageAssetUrls, setInlineImageAssetUrls] = useState<Record<number, string>>({});
  const [isDownloadingInlineImages, setIsDownloadingInlineImages] = useState(false);
  const [isRefreshingInlineImages, setIsRefreshingInlineImages] = useState(false);

  const inlineImageRefreshAttemptsRef = useRef<Set<number>>(new Set());
  // 递增 token 与 selected.id 绑定，令旧邮件的正文请求不能回写当前邮件的状态。
  const inlineImageRefreshGenerationRef = useRef(0);
  const inlineImageDownloadAttemptsRef = useRef<Set<number>>(new Set());
  /** Attachments already attempted via Data URL fallback (success or failure) — avoid re-trigger. */
  const inlineImageDataUrlAttemptsRef = useRef<Set<number>>(new Set());
  const inlineImageUrlInFlightRef = useRef<Set<number>>(new Set());
  const inlineImageDataUrlBytesRef = useRef(0);
  const inlineImageDataUrlCharsRef = useRef(0);
  const pendingInlinePatchesRef = useRef<{
    assets: Record<number, string>;
    data: Record<number, string>;
    errors: Record<number, string>;
  }>({ assets: {}, data: {}, errors: {} });
  const pendingInlineFlushRef = useRef(false);
  const onFetchBodyRef = useRef(onFetchBody);

  useEffect(() => {
    onFetchBodyRef.current = onFetchBody;
  }, [onFetchBody]);

  // Reset states on selection change
  useEffect(() => {
    inlineImageRefreshGenerationRef.current += 1;
    setInlineImageRefreshError('');
    setInlineImageDataUrls({});
    setInlineImageAssetUrls({});
    setIsDownloadingInlineImages(false);
    setIsRefreshingInlineImages(false);
    inlineImageRefreshAttemptsRef.current = new Set();
    inlineImageDownloadAttemptsRef.current = new Set();
    inlineImageDataUrlAttemptsRef.current = new Set();
    inlineImageUrlInFlightRef.current = new Set();
    inlineImageDataUrlBytesRef.current = 0;
    inlineImageDataUrlCharsRef.current = 0;
    pendingInlinePatchesRef.current = { assets: {}, data: {}, errors: {} };
    pendingInlineFlushRef.current = false;

    return () => {
      // Also invalidate requests when the hook unmounts. For a normal rerender
      // with the same message this cleanup does not run, so the in-flight
      // request remains authoritative for that message.
      inlineImageRefreshGenerationRef.current += 1;
    };
  }, [selected?.account_id, selected?.id]);

  const inlineImageResolution = useMemo(
    () => resolveCidInlineImages(
      selected?.sanitized_html ?? '',
      attachments,
      (attachment) => inlineImageAssetUrls[attachment.id] ?? inlineImageDataUrls[attachment.id] ?? '',
    ),
    [attachments, inlineImageAssetUrls, inlineImageDataUrls, selected?.id, selected?.sanitized_html],
  );

  const inlineImageError = useMemo(
    () => inlineImageResolution.pendingAttachments
      .map((attachment) => attachmentErrors[attachment.id])
      .filter(Boolean)
      .join('; '),
    [attachmentErrors, inlineImageResolution.pendingAttachments],
  );

  // Effect: Resolve Asset URLs when inline images are downloaded; Data URL is a last-resort fallback
  // only when asset URL fails/returns empty AND the attachment is small enough.
  useEffect(() => {
    if (!selected) return;
    const readyInlineImages = attachments.filter((attachment) =>
      attachment.is_inline
      && attachment.is_downloaded
      && Boolean(attachment.local_path.trim())
      && Boolean(attachment.content_id.trim())
      && !inlineImageDataUrls[attachment.id]
      && !inlineImageAssetUrls[attachment.id]
      && !inlineImageUrlInFlightRef.current.has(attachment.id)
      && !inlineImageDataUrlAttemptsRef.current.has(attachment.id));
    if (readyInlineImages.length === 0) return;

    // URL-map updates from a sibling image are normal same-message renders.
    // Only selection changes or unmount invalidate these requests. Capture
    // the set as well so an old completion cannot remove a new request's ID.
    const generation = inlineImageRefreshGenerationRef.current;
    const inFlight = inlineImageUrlInFlightRef.current;
    const isCurrent = () => generation === inlineImageRefreshGenerationRef.current;
    const scheduleInlinePatch = (patch: {
      assets?: Record<number, string>;
      data?: Record<number, string>;
      errors?: Record<number, string>;
    }) => {
      const pending = pendingInlinePatchesRef.current;
      Object.assign(pending.assets, patch.assets ?? {});
      Object.assign(pending.data, patch.data ?? {});
      Object.assign(pending.errors, patch.errors ?? {});
      if (pendingInlineFlushRef.current) return;
      pendingInlineFlushRef.current = true;
      // 同一 tick 内完成的图片合并为一次 React 提交；跨异步完成的图片仍可渐进显示。
      queueMicrotask(() => {
        pendingInlineFlushRef.current = false;
        if (generation !== inlineImageRefreshGenerationRef.current) return;
        const next = pendingInlinePatchesRef.current;
        pendingInlinePatchesRef.current = { assets: {}, data: {}, errors: {} };
        if (Object.keys(next.assets).length > 0) {
          setInlineImageAssetUrls((current) => ({ ...current, ...next.assets }));
        }
        if (Object.keys(next.data).length > 0) {
          setInlineImageDataUrls((current) => ({ ...current, ...next.data }));
        }
        if (Object.keys(next.errors).length > 0) {
          setAttachmentErrors((current) => ({ ...current, ...next.errors }));
        }
      });
    };
    readyInlineImages.forEach(async (attachment) => {
      inFlight.add(attachment.id);
      try {
        let needsFallback = false;
        try {
          const assetUrl = await localFileAssetUrl(attachment.local_path);
          if (!isCurrent()) return;
          const validAssetUrl = assetUrl?.trim() ?? '';
          if (validAssetUrl) {
            scheduleInlinePatch({ assets: { [attachment.id]: validAssetUrl } });
            return;
          }
          needsFallback = true;
        } catch (error) {
          if (!isCurrent()) return;
          logError('Failed to get local asset URL, falling back to data URL if size allows', error);
          needsFallback = true;
        }
        if (!needsFallback || !isCurrent()) return;

        const dataUrlAttempts = inlineImageDataUrlAttemptsRef.current;
        const sizeBytes = typeof attachment.size_bytes === 'number' && attachment.size_bytes > 0
          ? attachment.size_bytes : 0;
        const estimatedChars = sizeBytes > 0
          ? Math.min(INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_CHARS, Math.ceil(sizeBytes * 1.5) + 1024)
          : 2_800_000;
        if (
          (typeof attachment.size_bytes === 'number'
            && attachment.size_bytes > INLINE_IMAGE_DATA_URL_FALLBACK_MAX_BYTES)
          || dataUrlAttempts.size >= INLINE_IMAGE_DATA_URL_FALLBACK_MAX_COUNT
          || inlineImageDataUrlBytesRef.current + sizeBytes > INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_BYTES
          || inlineImageDataUrlCharsRef.current + estimatedChars > INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_CHARS
        ) {
          dataUrlAttempts.add(attachment.id);
          scheduleInlinePatch({
            errors: { [attachment.id]: '内嵌图片资源地址不可用，且备用预览超出单张/整封大小限制。' },
          });
          return;
        }
        // 同步预留整封预算：并发 IPC 返回先后不同也不会突破总量上限。
        inlineImageDataUrlBytesRef.current += sizeBytes;
        inlineImageDataUrlCharsRef.current += estimatedChars;
        dataUrlAttempts.add(attachment.id);
        try {
          const dataUrl = await invoke<string>(IPC.ReadAttachmentDataUrl, { attachmentId: attachment.id });
          if (!isCurrent()) return;
          if (!dataUrl.trim()) {
            inlineImageDataUrlCharsRef.current = Math.max(0, inlineImageDataUrlCharsRef.current - estimatedChars);
            return;
          }
          if (dataUrl.length > 2_800_000
            || inlineImageDataUrlCharsRef.current - estimatedChars + dataUrl.length > INLINE_IMAGE_DATA_URL_FALLBACK_TOTAL_CHARS) {
            inlineImageDataUrlCharsRef.current = Math.max(0, inlineImageDataUrlCharsRef.current - estimatedChars);
            scheduleInlinePatch({
              errors: { [attachment.id]: '内嵌图片备用预览总量已达上限，请重新下载附件或使用资源地址查看。' },
            });
            return;
          }
          inlineImageDataUrlCharsRef.current += dataUrl.length - estimatedChars;
          scheduleInlinePatch({ data: { [attachment.id]: dataUrl } });
        } catch (error) {
          if (!isCurrent()) return;
          inlineImageDataUrlCharsRef.current = Math.max(0, inlineImageDataUrlCharsRef.current - estimatedChars);
          scheduleInlinePatch({ errors: { [attachment.id]: attachmentErrorMessage(error) } });
        }
      } finally {
        inFlight.delete(attachment.id);
      }
    });
  }, [attachments, inlineImageAssetUrls, inlineImageDataUrls, selected?.account_id, selected?.id, setAttachmentErrors]);

  // Effect: Auto-refresh body if inline images have missing content IDs
  useEffect(() => {
    if (!selected
      || inlineImageResolution.missingContentIds.length === 0
      || inlineImageResolution.pendingAttachments.length > 0
      || selected.remote_uid <= 0
      || selected.body.trim()
      || selected.sanitized_html.trim()) {
      // A response can make the missing-CID condition disappear while its
      // request effect is being replaced. Do not leave the old spinner stuck.
      setIsRefreshingInlineImages(false);
      return undefined;
    }
    if (inlineImageRefreshAttemptsRef.current.has(selected.id)) return undefined;

    inlineImageRefreshAttemptsRef.current.add(selected.id);
    setInlineImageRefreshError('');
    setIsRefreshingInlineImages(true);
    const requestGeneration = inlineImageRefreshGenerationRef.current;
    const requestMessageId = selected.id;
    const isCurrentRequest = () => (
      inlineImageRefreshGenerationRef.current === requestGeneration
      && selected?.id === requestMessageId
    );

    Promise.resolve(onFetchBodyRef.current())
      .catch((error) => {
        if (!isCurrentRequest()) return;
        setInlineImageRefreshError(attachmentErrorMessage(error));
      })
      .finally(() => {
        if (!isCurrentRequest()) return;
        setIsRefreshingInlineImages(false);
      });
    return undefined;
  }, [
    inlineImageResolution.missingContentIds.length,
    inlineImageResolution.pendingAttachments.length,
    selected,
  ]);

  const handleLoadInlineImages = useCallback(async () => {
    if (isDownloadingInlineImages || inlineImageResolution.pendingAttachments.length === 0) {
      return;
    }
    setIsDownloadingInlineImages(true);
    try {
      for (const attachment of inlineImageResolution.pendingAttachments) {
        await handleAttachmentDownload(attachment);
      }
    } finally {
      setIsDownloadingInlineImages(false);
    }
  }, [isDownloadingInlineImages, inlineImageResolution.pendingAttachments, handleAttachmentDownload]);

  // Effect: Auto-load inline images when pending
  useEffect(() => {
    if (!selected) return;
    if (inlineImageResolution.pendingAttachments.length === 0) return;
    if (inlineImageError) return;
    if (isDownloadingInlineImages) return;
    if (inlineImageDownloadAttemptsRef.current.has(selected.id)) return;

    inlineImageDownloadAttemptsRef.current.add(selected.id);
    void handleLoadInlineImages();
  }, [
    selected,
    inlineImageError,
    inlineImageResolution.pendingAttachments.length,
    isDownloadingInlineImages,
    handleLoadInlineImages,
  ]);

  return {
    inlineImageResolution,
    inlineImageError,
    inlineImageRefreshError,
    setInlineImageRefreshError,
    isDownloadingInlineImages,
    isRefreshingInlineImages,
    handleLoadInlineImages,
  };
}

export { INLINE_IMAGE_DATA_URL_FALLBACK_MAX_BYTES };
