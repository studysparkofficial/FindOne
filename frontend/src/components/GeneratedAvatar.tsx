import { useState } from 'react';

interface GeneratedAvatarProps {
  name: string;
  avatarUrl?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

function hashName(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const SIZE_CLASSES = {
  sm: 'h-9 w-9 text-xs',
  md: 'h-12 w-12 text-base',
  lg: 'h-20 w-20 text-2xl',
  xl: 'h-28 w-28 text-4xl',
};

export function getFirstNameInitial(name: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'F';
  const firstWord = cleaned.split(/\s+/)[0] || '';
  const firstChar = Array.from(firstWord)[0];
  return firstChar ? firstChar.toUpperCase() : 'F';
}

export function GeneratedAvatar({
  name,
  avatarUrl,
  size = 'md',
  className = '',
}: GeneratedAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass = SIZE_CLASSES[size];

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover ring-2 ring-[#B9A4FA]/30 ${className}`}
      />
    );
  }

  const h = hashName(name || 'FindOne');
  const angle = h % 360;
  const initial = getFirstNameInitial(name);

  return (
    <div
      aria-label={name}
      className={`${sizeClass} relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-[#F4EFFF] ring-2 ring-[#B9A4FA]/30 ${className}`}
      style={{
        background: `linear-gradient(${angle}deg, #1E1B3A 0%, #3E3175 55%, #7C5DFA 100%)`,
      }}
    >
      <svg
        viewBox="0 0 80 80"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        aria-hidden="true"
      >
        <circle cx={(h % 50) + 15} cy={((h >> 3) % 50) + 15} r="18" fill="#B9A4FA" fillOpacity="0.25" />
        <circle cx={((h >> 6) % 50) + 15} cy={((h >> 9) % 50) + 15} r="10" fill="#F4EFFF" fillOpacity="0.25" />
      </svg>
      <span className="relative z-10 tracking-wide">{initial}</span>
    </div>
  );
}
