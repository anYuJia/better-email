import { Button } from '../ui/button';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  ImageOff,
  LoaderCircle,
  X,
  ZoomIn,
  ZoomOut,
} from '../icons';
import type { PreviewImage } from './useImagePreview';

type Pan = { x: number; y: number };

type ImagePreviewOverlayProps = {
  imagePreview: PreviewImage;
  imagePreviewFit: boolean;
  imagePreviewZoom: number;
  imagePreviewScale: number;
  imagePreviewPan: Pan;
  isPanning: boolean;
  imagePreviewLoading: boolean;
  imagePreviewError: string | null;
  imagePreviewStageRef: MutableRefObject<HTMLDivElement | null>;
  imagePreviewImageRef: MutableRefObject<HTMLImageElement | null>;
  zoomIn: () => void;
  zoomOut: () => void;
  showOriginalSize: () => void;
  resetImagePreview: () => void;
  saveImageAs: (image: PreviewImage) => Promise<string | undefined>;
  downloadImage: (image: PreviewImage) => void;
  handleImageLoad: () => void;
  handleImagePreviewError: () => void;
  handleImagePreviewWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
  handleImagePreviewPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  handleImagePreviewPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  stopImagePreviewPanning: () => void;
  onClose: () => void;
  onBackgroundRestored: () => void;
};

export default function ImagePreviewOverlay({
  imagePreview,
  imagePreviewFit,
  imagePreviewZoom,
  imagePreviewScale,
  imagePreviewPan,
  isPanning,
  imagePreviewLoading,
  imagePreviewError,
  imagePreviewStageRef,
  imagePreviewImageRef,
  zoomIn,
  zoomOut,
  showOriginalSize,
  resetImagePreview,
  saveImageAs,
  downloadImage,
  handleImageLoad,
  handleImagePreviewError,
  handleImagePreviewWheel,
  handleImagePreviewPointerDown,
  handleImagePreviewPointerMove,
  stopImagePreviewPanning,
  onClose,
  onBackgroundRestored,
}: ImagePreviewOverlayProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const onBackgroundRestoredRef = useRef(onBackgroundRestored);
  const saveInProgress = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();
  const controlsDisabled = imagePreviewLoading || Boolean(imagePreviewError);

  async function handleSaveAs() {
    if (saveInProgress.current || controlsDisabled) return;
    saveInProgress.current = true;
    setSaving(true);
    setSaveError(undefined);
    try {
      setSaveError(await saveImageAs(imagePreview));
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    onBackgroundRestoredRef.current = onBackgroundRestored;
  }, [onBackgroundRestored]);

 // 打开后焦点进入弹窗；Escape 由 useImagePreview 的全局监听关闭。
  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

 // 模态期间底层不可交互、快捷键不穿透。
 // 焦点恢复由 useImagePreview.closeImagePreview 负责（恢复到原点击图片）。
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

 // 模态期间底层应用 inert + aria-hidden，杜绝 Tab 逃逸与阅读器交互。
 // WindowChrome 是 App shell 的直接子节点，不能把 React 管理的节点移到
 // body。只隔离它的兄弟节点，窗口的关闭控件保持原位置、事件委托也不丢失。
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) {
      return () => onBackgroundRestoredRef.current();
    }
    const chromeNode = root.querySelector<HTMLElement>('[data-window-chrome]');
    const backgroundTargets = chromeNode?.parentElement
      ? [
        ...Array.from(chromeNode.parentElement.children).filter((element) => element !== chromeNode),
        ...chromeNode.querySelectorAll('.titlebar-sidebar-toggle, .titlebar-center, .titlebar-refresh, .titlebar-sync-status'),
      ]
      : [root];
    const previousAccessibilityState = new Map<Element, {
      inert: boolean;
      ariaHidden: string | null;
    }>();

    for (const target of backgroundTargets) {
      previousAccessibilityState.set(target, {
        inert: target.hasAttribute('inert'),
        ariaHidden: target.getAttribute('aria-hidden'),
      });
      target.setAttribute('inert', '');
      target.setAttribute('aria-hidden', 'true');
    }

    return () => {
      for (const target of backgroundTargets) {
        const previousState = previousAccessibilityState.get(target);
        if (!previousState) continue;
        if (previousState.inert) {
          target.setAttribute('inert', '');
        } else {
          target.removeAttribute('inert');
        }
        if (previousState.ariaHidden === null) {
          target.removeAttribute('aria-hidden');
        } else {
          target.setAttribute('aria-hidden', previousState.ariaHidden);
        }
      }
      onBackgroundRestoredRef.current();
    };
  }, []);

 // Tab / Shift+Tab 焦点循环：焦点只能在弹窗内的可交互元素之间移动。
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const focusableSelector = 'button, [tabindex]:not([tabindex="-1"])';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => (
          !element.hasAttribute('disabled')
          && !element.hidden
          && element.getAttribute('aria-hidden') !== 'true'
        ));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!dialog.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
 // 用 capture 监听 document，确保用户刚操作过窗口关闭按钮时按 Tab 也会
 // 回到预览弹窗，而不是逃到未被 inert 的 WindowChrome。
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  const content = (
    <div
      className="reader-image-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onClick={onClose}
 >
      <figure
        ref={dialogRef}
        className={`reader-image-preview ${imagePreviewFit ? 'is-fit' : 'is-zoomed'}${imagePreviewError ? ' has-error' : ''}`}
        onClick={(event) => event.stopPropagation()}
 >
        <div className="reader-image-preview-toolbar" role="group" aria-label="图片预览工具">
          <strong className="reader-image-preview-title" title={imagePreview.alt}>
            {imagePreview.alt || '图片预览'}
          </strong>
          <div className="reader-image-preview-toolbar-actions">
            <Button variant="inherit" size="auto"
              type="button"
              aria-label="缩小"
              title="缩小"
              onClick={zoomOut}
              disabled={controlsDisabled}
 >
              <ZoomOut size={18} />
            </Button>
            <span className="reader-image-preview-zoom">
              {controlsDisabled ? '–' : `${Math.round(imagePreviewZoom * 100)}%`}
            </span>
            <Button variant="inherit" size="auto"
              type="button"
              aria-label="放大"
              title="放大"
              onClick={zoomIn}
              disabled={controlsDisabled}
 >
              <ZoomIn size={18} />
            </Button>
            <Button variant="inherit" size="auto"
              type="button"
              onClick={resetImagePreview}
              disabled={controlsDisabled}
 >
              适配
            </Button>
            <Button variant="inherit" size="auto"
              type="button"
              onClick={showOriginalSize}
              disabled={controlsDisabled}
 >
              原始
            </Button>
            <Button variant="inherit" size="auto"
              type="button"
              onClick={() => { void handleSaveAs(); }}
              disabled={controlsDisabled}
              aria-disabled={saving || undefined}
              aria-busy={saving || undefined}
 >
              另存为
            </Button>
            <Button variant="inherit" size="auto"
              type="button"
              aria-label="下载图片"
              title="下载图片"
              onClick={() => downloadImage(imagePreview)}
              disabled={controlsDisabled}
 >
              <Download size={18} />
            </Button>
          </div>
          <Button variant="inherit" size="auto"
            ref={closeButtonRef}
            type="button"
            className="reader-image-preview-close"
            aria-label="关闭图片预览"
            title="关闭"
            onClick={onClose}
 >
            <X size={18} />
          </Button>
        </div>
        {saveError && <p className="reader-image-preview-save-error" role="alert">另存为失败：{saveError}</p>}
        {imagePreviewError ? (
          <div className="reader-image-preview-error" role="alert">
            <ImageOff size={20} aria-hidden="true" />
            <strong>无法显示这张图片</strong>
            <p>{imagePreviewError}</p>
            <Button variant="inherit" size="auto"
              type="button"
              className="reader-image-preview-error-close"
              onClick={onClose}
 >
              关闭
            </Button>
          </div>
        ) : (
          <div
            className={`reader-image-preview-stage${isPanning ? ' is-panning' : ''}`}
            ref={imagePreviewStageRef}
            onWheel={handleImagePreviewWheel}
            onPointerDown={handleImagePreviewPointerDown}
            onPointerMove={handleImagePreviewPointerMove}
            onPointerUp={stopImagePreviewPanning}
            onPointerCancel={stopImagePreviewPanning}
            onPointerLeave={stopImagePreviewPanning}
 >
            {imagePreviewLoading && (
              <span className="reader-image-preview-loading" aria-live="polite">
                <LoaderCircle className="spinning" size={18} />
                正在加载图片…
              </span>
            )}
            <img
              ref={imagePreviewImageRef}
              src={imagePreview.src}
              alt={imagePreview.alt}
              onLoad={handleImageLoad}
              onError={handleImagePreviewError}
              style={{
                transform: imagePreviewFit
                  ? undefined
                  : `translate(${imagePreviewPan.x}px, ${imagePreviewPan.y}px) scale(${imagePreviewScale})`,
              }}
              draggable={false}
 />
          </div>
        )}
      </figure>
    </div>
  );

  return createPortal(content, document.body);
}
