interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export function Logo({ size = 'md', showWordmark = true }: LogoProps) {
  const iconSize = size === 'sm' ? 26 : size === 'lg' ? 40 : 32;
  const textClass =
    size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="findone-path-a" x1="4" y1="32" x2="22" y2="14" gradientUnits="userSpaceOnUse">
            <stop stopColor="#85869C" stopOpacity="0.4" />
            <stop offset="1" stopColor="#B9A4FA" />
          </linearGradient>
          <linearGradient id="findone-path-b" x1="36" y1="8" x2="18" y2="26" gradientUnits="userSpaceOnUse">
            <stop stopColor="#85869C" stopOpacity="0.4" />
            <stop offset="1" stopColor="#F4EFFF" />
          </linearGradient>
        </defs>
        {/* Two independent paths curving toward a shared connection point */}
        <path
          d="M6 31C10 21 15 18 20 20"
          stroke="url(#findone-path-a)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M34 9C30 19 25 22 20 20"
          stroke="url(#findone-path-b)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="20" cy="20" r="4" fill="#B9A4FA" />
        <circle cx="20" cy="20" r="7.5" stroke="#B9A4FA" strokeOpacity="0.28" strokeWidth="1.5" />
      </svg>
      {showWordmark && (
        <span className={`font-semibold tracking-tight ${textClass} text-[#10111A] dark:text-[#F4EFFF]`}>
          Find<span className="text-[#7C5DFA] dark:text-[#B9A4FA]">One</span>
        </span>
      )}
    </div>
  );
}
