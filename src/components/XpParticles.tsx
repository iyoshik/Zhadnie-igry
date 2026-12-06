import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Flame, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import type { XpParticle } from '../types/rpg';

interface XpParticlesProps {
  particles: XpParticle[];
}

export const XpParticles: React.FC<XpParticlesProps> = ({ particles }) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden="true">
      <AnimatePresence>
        {particles.map((p) => {
          const isBoss = p.tone === 'boss';
          const isEmerald = p.tone === 'emerald';
          const isSky = p.tone === 'sky';

          const pillClass = isBoss
            ? 'bg-gradient-to-b from-[#B85A1E]/95 to-[#6E260A]/95 border-[#FBBF24] text-[#F4EFE6] shadow-[0_8px_28px_rgba(184,90,30,0.65)]'
            : isEmerald
              ? 'bg-gradient-to-b from-[#143528]/95 to-[#081711]/95 border-[#34D399] text-[#34D399] shadow-[0_8px_24px_rgba(52,211,153,0.45)]'
              : isSky
                ? 'bg-gradient-to-b from-[#143528]/92 to-[#0B2017]/95 border-[#C88A3B]/80 text-[#F4EFE6] shadow-[0_6px_20px_rgba(8,23,17,0.75)]'
                : 'bg-gradient-to-b from-[#1B3F30]/95 to-[#0E291E]/95 border-[#E6B566] text-[#E6B566] shadow-[0_8px_26px_rgba(200,138,59,0.52)]';

          return (
            <motion.div
              key={p.id}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 12, scale: isBoss ? 0.72 : 0.84, x: '-50%' }
              }
              animate={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : {
                      opacity: [0, 1, 1, 0],
                      y: [12, -22, -52, -88],
                      scale: isBoss ? [0.72, 1.16, 1.04, 0.96] : [0.84, 1.08, 1.0, 0.94],
                      x: '-50%',
                    }
              }
              exit={{ opacity: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0.2 : isBoss ? 1.45 : 1.25,
                ease: [0.2, 0, 0, 1],
                times: prefersReducedMotion ? undefined : [0, 0.18, 0.72, 1],
              }}
              className="fixed select-none"
              style={{ left: p.x, top: p.y }}
            >
              <div
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border-2 backdrop-blur-sm ${pillClass}`}
              >
                {isBoss ? (
                  <ShieldAlert className="w-4 h-4 text-[#FBBF24] shrink-0" />
                ) : isEmerald ? (
                  <Flame className="w-4 h-4 text-[#34D399] shrink-0" />
                ) : isSky ? (
                  <Zap className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 text-[#E6B566] shrink-0" />
                )}
                <div className="text-left leading-tight">
                  <div className="text-sm sm:text-base font-bold tabular-nums tracking-tight whitespace-nowrap">
                    {p.text}
                  </div>
                  {p.subtext && (
                    <div className="text-[11px] font-sans font-semibold text-[#F4EFE6]/92 whitespace-nowrap">
                      {p.subtext}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
