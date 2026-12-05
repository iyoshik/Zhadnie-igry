import React from 'react';

interface UsatyyZhifLogoProps {
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight pure SVG/CSS Art Deco emblem for «Усатый ЖИФ» (zero heavy raster assets).
 */
export const UsatyyZhifLogo: React.FC<UsatyyZhifLogoProps> = ({
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-xl border border-[#d4af37]/45 bg-gradient-to-br from-[#0c1428] via-[#070c18] to-[#11192e] px-3 py-2 shadow-[0_0_20px_rgba(212,175,55,0.12)] select-none ${className}`}
      aria-label="Эмблема Усатый ЖИФ"
    >
      <svg
        viewBox="0 0 64 64"
        className={compact ? 'w-9 h-9 shrink-0' : 'w-11 h-11 shrink-0'}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="uzGold" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#fff1b8" />
            <stop offset="50%" stopColor="#d4af37" />
            <stop offset="100%" stopColor="#8f6b00" />
          </linearGradient>
        </defs>
        {/* Art Deco Octagon Shield */}
        <polygon
          points="20,4 44,4 60,20 60,44 44,60 20,60 4,44 4,20"
          fill="#060a14"
          stroke="url(#uzGold)"
          strokeWidth="2.4"
        />
        <polygon
          points="22,9 42,9 55,22 55,42 42,55 22,55 9,42 9,22"
          fill="none"
          stroke="#d4af37"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        {/* Crown / Spark Top Accent */}
        <path
          d="M32 13L35.2 21L32 19.4L28.8 21L32 13Z"
          fill="url(#uzGold)"
        />
        {/* Stylized Handlebar Mustache */}
        <path
          d="M32 34C28.5 29 22 28.5 17.5 32.5C15 34.8 12.8 34.5 12 32.3C11.4 35.8 14.5 39.5 19.5 39.2C24.5 38.9 28.8 36.8 32 35.2C35.2 36.8 39.5 38.9 44.5 39.2C49.5 39.5 52.6 35.8 52 32.3C51.2 34.5 49 34.8 46.5 32.5C42 28.5 35.5 29 32 34Z"
          fill="url(#uzGold)"
        />
        {/* Bottom Art Deco Chevron */}
        <path
          d="M23 45.5L32 50L41 45.5"
          stroke="#f5d77f"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <div className="min-w-0 leading-tight">
        <div className="font-display text-sm sm:text-base font-bold tracking-wider text-[#f5d77f] uppercase whitespace-nowrap">
          Усатый ЖИФ
        </div>
        {!compact && (
          <div className="text-[10px] font-mono tracking-widest text-slate-400 uppercase whitespace-nowrap">
            Жадные Игры · RPG OS
          </div>
        )}
      </div>
    </div>
  );
};
