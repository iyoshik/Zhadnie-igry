import React from 'react';
import { useReducedMotion } from 'motion/react';

interface SpinningEmblemBadgeProps {
  src: string;
  size?: 'sm' | 'md';
  onClick?: () => void;
  title?: string;
  ariaLabel?: string;
}

export const SpinningEmblemBadge: React.FC<SpinningEmblemBadgeProps> = ({
  src,
  size = 'md',
  onClick,
  title = 'Жадные Игры — Усатый. ЖИФ',
  ariaLabel = 'Эмблема Жадные Игры',
}) => {
  const prefersReducedMotion = useReducedMotion();

  const dims =
    size === 'sm'
      ? 'w-10 h-10 sm:w-11 sm:h-11'
      : 'w-12 h-12 sm:w-14 sm:h-14';

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      data-spinning-emblem="true"
      className={`group relative shrink-0 ${dims} flex items-center justify-center rounded-full focus:outline-none active:scale-95 transition-transform duration-150`}
    >
      {/* Pulsing Golden Halo Aura Behind Coin */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-1.5 rounded-full ${
          prefersReducedMotion ? '' : 'emblem-aura-pulse'
        }`}
        style={{
          background:
            'radial-gradient(circle, rgba(230, 181, 102, 0.42) 0%, rgba(200, 138, 59, 0.16) 52%, transparent 74%)',
        }}
      />

      {/* Orbiting Micro-Sparks Ring */}
      {!prefersReducedMotion && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-full emblem-sparks-orbit"
        >
          <span className="absolute top-0 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#E6B566] shadow-[0_0_8px_#E6B566]" />
          <span className="absolute bottom-0.5 right-0.5 w-1 h-1 rounded-full bg-[#34D399] shadow-[0_0_6px_#34D399]" />
          <span className="absolute top-1/2 -left-0.5 -translate-y-1/2 w-1 h-1 rounded-full bg-[#FBBF24] shadow-[0_0_6px_#FBBF24]" />
        </span>
      )}

      {/* 3D Perspective Container for Smooth Axial Coin Spin */}
      <span
        className="relative w-full h-full block"
        style={{ perspective: '420px' }}
      >
        <span
          className={`relative block w-full h-full rounded-full ${
            prefersReducedMotion ? '' : 'emblem-coin-spin'
          }`}
          style={{ transformStyle: 'preserve-3d' }}
        >
          {/* Front Coin Face */}
          <span
            className="absolute inset-0 rounded-full border-2 border-[#E6B566] overflow-hidden bg-[#0B2017] shadow-[inset_0_1px_2px_rgba(255,255,255,0.35),0_4px_14px_rgba(8,23,17,0.85)]"
            style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
          >
            <img
              src={src}
              alt="Эмблема Жадные Игры"
              className="w-full h-full object-cover"
              draggable={false}
            />
            {!prefersReducedMotion && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 emblem-specular-sheen"
              />
            )}
          </span>

          {/* Back Coin Face (Mirrored Bronze-Gold Crest so 360° axial spin has zero blank flicker) */}
          <span
            className="absolute inset-0 rounded-full border-2 border-[#C88A3B] overflow-hidden bg-gradient-to-br from-[#2B1D0C] via-[#143528] to-[#081711] shadow-inner"
            style={{
              transform: 'rotateY(180deg)',
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
            }}
          >
            <img
              src={src}
              alt=""
              aria-hidden="true"
              className="w-full h-full object-cover opacity-90 brightness-110 saturate-125"
              draggable={false}
            />
          </span>
        </span>
      </span>
    </button>
  );
};
