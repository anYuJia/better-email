import { Button } from '../ui/button';
import { ChevronDown } from '../icons';
import { useId, useLayoutEffect, useRef, useState } from 'react';

const CLAMPED_LINES = 3;

export default function ReaderSubject({ subject }: { subject: string }) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [canExpand, setCanExpand] = useState(false);
  const [expandedSubject, setExpandedSubject] = useState<string | null>(null);
  const expanded = canExpand && expandedSubject === subject;

  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) return;
    const measure = () => {
      // Measure the natural title height: a clamped box reports the clamped
      // height in some engines, so lift the clamp for the synchronous read and
      // restore it before the browser paints.
      const clampClass = 'reader-title-block--clamped';
      const wasClamped = title.classList.contains(clampClass);
      if (wasClamped) title.classList.remove(clampClass);
      const style = getComputedStyle(title);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.35;
      const overflowing = title.scrollHeight > lineHeight * CLAMPED_LINES + 1;
      if (wasClamped) title.classList.add(clampClass);
      setCanExpand(overflowing);
      if (!overflowing) setExpandedSubject(null);
    };
    if (typeof ResizeObserver === 'undefined') {
      measure();
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(title);
    return () => observer.disconnect();
  }, [subject]);

  return (
    <div className="reader-title">
      <h1
        id={titleId}
        ref={titleRef}
        className={expanded ? 'reader-title-block' : 'reader-title-block reader-title-block--clamped'}
      >
        {subject || '(无主题)'}
      </h1>
      {canExpand && (
        <Button variant="inherit" size="auto"
          type="button"
          className="reader-subject-toggle"
          aria-expanded={expanded}
          aria-controls={titleId}
          onClick={() => setExpandedSubject(expanded ? null : subject)}
        >
          <span>{expanded ? '收起完整主题' : '展开完整主题'}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
