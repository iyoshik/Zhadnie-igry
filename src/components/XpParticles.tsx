import React from 'react';
import type { XpParticle } from '../types/rpg';

interface XpParticlesProps {
  particles: XpParticle[];
}

export const XpParticles: React.FC<XpParticlesProps> = ({ particles }) => {
  if (particles.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
      {particles.map((p) => {
        const toneClasses =
          p.tone === 'emerald'
            ? 'text-[#34D399] drop-shadow-[0_2px_10px_rgba(52,211,153,0.75)]'
            : p.tone === 'sky'
              ? 'text-[#F4EFE6] drop-shadow-[0_2px_10px_rgba(230,181,102,0.65)]'
              : 'text-[#E6B566] drop-shadow-[0_2px_12px_rgba(200,138,59,0.85)]';

        return (
          <div
            key={p.id}
            className={`animate-xp-float fixed select-none text-center font-mono font-bold ${toneClasses}`}
            style={{ left: p.x, top: p.y }}
          >
            <div className="text-base sm:text-lg tracking-tight whitespace-nowrap">{p.text}</div>
            {p.subtext && (
              <div className="text-[11px] font-sans font-semibold text-[#F4EFE6]/95 whitespace-nowrap">
                {p.subtext}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
