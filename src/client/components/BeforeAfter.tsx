import { useState } from 'react';
import { useI18n } from '../lib/i18n';

interface Props {
  src: string;
  alt: string;
  /** Real "before" image when available; otherwise the "after" image is shown with a flat, ungraded filter. */
  beforeSrc?: string;
  className?: string;
}

/** Before/after comparison. A native range input does the work, so keyboard and touch both work. */
export function BeforeAfter({ src, alt, beforeSrc, className = '' }: Props) {
  const { t } = useI18n();
  const [pos, setPos] = useState(50);

  return (
    <div className={`relative overflow-hidden rounded-2xl bg-ink-2 select-none ${className}`}>
      {/* Before (full width, underneath) */}
      <img
        src={beforeSrc ?? src}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={`block h-full w-full object-cover ${beforeSrc ? '' : 'ungraded'}`}
      />
      {/* After (clipped from the left) */}
      <img
        src={src}
        alt={alt}
        draggable={false}
        className="absolute inset-0 block h-full w-full object-cover"
        style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
      />

      {/* Divider + handle */}
      <div className="pointer-events-none absolute inset-y-0" style={{ left: `${pos}%` }}>
        <div className="absolute inset-y-0 -left-px w-0.5 bg-paper/90 shadow-[0_0_12px_rgba(0,0,0,0.5)]" />
        <div className="absolute top-1/2 left-0 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-paper/80 bg-ink/60 backdrop-blur">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M7 5 2 10l5 5M13 5l5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </div>

      <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-ink/70 px-3 py-1 text-xs backdrop-blur">
        {t('product.before')}
      </span>
      <span className="pointer-events-none absolute top-3 right-3 rounded-full bg-ink/70 px-3 py-1 text-xs backdrop-blur">
        {t('product.after')}
      </span>

      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label={t('product.sliderLabel')}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}
