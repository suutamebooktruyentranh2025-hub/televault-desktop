import { useEffect, useState } from 'react';
import { toTvLocalUrl } from '../utils/localMediaUrl';
import { vaultAvatarColorClass, vaultAvatarInitial } from '../utils/vaultAvatar';

const SIZE_CLASSES = {
  sm: 'h-5 w-5 text-[10px]',
  md: 'h-6 w-6 text-xs',
};

export function VaultAvatar({ title, chatId, photoPath, size = 'sm', className = '' }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoPath]);

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.sm;
  const src = photoPath ? toTvLocalUrl(photoPath) : '';

  if (src && !imgFailed) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} shrink-0 rounded-full object-cover ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} ${vaultAvatarColorClass(chatId, title)} inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none leading-none ${className}`}
    >
      {vaultAvatarInitial(title)}
    </span>
  );
}
