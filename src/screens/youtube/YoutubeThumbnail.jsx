import { memo, useEffect, useState } from 'react';
import { resolveYoutubeThumbnailUrl } from './model.js';

const SIZE_CLASSES = {
  sm: 'h-[36px] w-[64px]',
  md: 'h-[50px] w-[88px]',
};

/**
 * 16:9 YouTube video thumbnail with safe HTTPS host validation,
 * offline/error placeholder fallback, and optional duration overlay badge.
 */
export const YoutubeThumbnail = memo(function YoutubeThumbnail({ url = null, videoId = null, alt = '', size = 'md', duration = null }) {
  const resolved = resolveYoutubeThumbnailUrl(url, videoId);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const showImage = Boolean(resolved && !failed);

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-lg bg-[var(--gd-surface-hover)] ${sizeClass}`}
    >
      {showImage ? (
        <img
          src={resolved}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[var(--gd-text-secondary)]">
          <svg className="h-5 w-5 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
            <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
            <path d="M10 9.5L15 12l-5 2.5z" fill="currentColor" stroke="none" />
          </svg>
        </div>
      )}
      {duration ? (
        <span className="pointer-events-none absolute right-1 bottom-1 rounded bg-black/75 px-1 py-0.5 text-[10px] font-medium leading-none text-white tabular-nums">
          {duration}
        </span>
      ) : null}
    </div>
  );
});
