import { useState, useEffect } from 'react';

const getInitials = (name = '') => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const PALETTE = [
  'bg-primary-600',
  'bg-emerald-600',
  'bg-amber-600',
  'bg-rose-600',
  'bg-indigo-600',
  'bg-cyan-600',
];

const getBgColor = (label = '') => {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
};

function Avatar({ src, name = '', className = 'w-10 h-10', onClick, title }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !imgFailed;

  if (showImage) {
    return (
      <img
        src={src}
        alt={name || 'User avatar'}
        className={`${className} rounded-full object-cover flex-shrink-0`}
        onError={() => setImgFailed(true)}
        onClick={onClick}
        title={title}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={name || 'User avatar'}
      onClick={onClick}
      title={title}
      className={`${className} ${getBgColor(name)} rounded-full flex items-center justify-center text-white font-semibold select-none flex-shrink-0`}
    >
      <span className="text-[0.8em] leading-none">{getInitials(name)}</span>
    </div>
  );
}

export default Avatar;
