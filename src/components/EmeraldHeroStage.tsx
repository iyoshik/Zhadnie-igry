import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { SystemCascadeState } from '../utils/engine';
import type { ActiveStatusEffect } from '../utils/statusEffects';

export interface HudImpulseEvent {
  id: number;
  tone: 'gold' | 'emerald' | 'terracotta' | 'danger';
  label?: string;
}

interface EmeraldHeroStageProps {
  heroArtWebp: string;
  heroArtJpg: string;
  livePortraitVideoUrl?: string | null;
  level: number;
  sleepHours: number;
  cascade: SystemCascadeState;
  statusEffects: {
    effects: ActiveStatusEffect[];
    buffs: ActiveStatusEffect[];
    debuffs: ActiveStatusEffect[];
  };
  impulse?: HudImpulseEvent | null;
  onHeroTap?: () => void;
}

interface DustMote {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  duration: number;
  delay: number;
  driftX: number;
  opacity: number;
  kind: 'gold' | 'emerald' | 'ember';
}

const GOLDEN_MOTES: DustMote[] = [
  { id: 1, leftPct: 7, topPct: 82, size: 3.5, duration: 7.4, delay: 0.2, driftX: 16, opacity: 0.72, kind: 'gold' },
  { id: 2, leftPct: 14, topPct: 68, size: 2.5, duration: 8.8, delay: 1.5, driftX: -12, opacity: 0.58, kind: 'gold' },
  { id: 3, leftPct: 21, topPct: 90, size: 4.0, duration: 9.2, delay: 0.8, driftX: 18, opacity: 0.75, kind: 'emerald' },
  { id: 4, leftPct: 28, topPct: 74, size: 2.5, duration: 6.9, delay: 2.2, driftX: -10, opacity: 0.62, kind: 'gold' },
  { id: 5, leftPct: 35, topPct: 86, size: 3.0, duration: 8.1, delay: 0.4, driftX: 14, opacity: 0.68, kind: 'gold' },
  { id: 6, leftPct: 43, topPct: 78, size: 2.2, duration: 7.7, delay: 3.1, driftX: -8, opacity: 0.55, kind: 'gold' },
  { id: 7, leftPct: 52, topPct: 92, size: 3.8, duration: 8.5, delay: 1.1, driftX: 12, opacity: 0.78, kind: 'gold' },
  { id: 8, leftPct: 60, topPct: 80, size: 2.6, duration: 7.2, delay: 2.7, driftX: -14, opacity: 0.6, kind: 'emerald' },
  { id: 9, leftPct: 67, topPct: 88, size: 3.5, duration: 9.4, delay: 0.6, driftX: 16, opacity: 0.7, kind: 'gold' },
  { id: 10, leftPct: 74, topPct: 72, size: 2.8, duration: 7.8, delay: 1.9, driftX: -12, opacity: 0.65, kind: 'ember' },
  { id: 11, leftPct: 82, topPct: 84, size: 4.2, duration: 8.9, delay: 0.3, driftX: 15, opacity: 0.76, kind: 'gold' },
  { id: 12, leftPct: 89, topPct: 76, size: 2.4, duration: 6.7, delay: 2.5, driftX: -11, opacity: 0.55, kind: 'gold' },
  { id: 13, leftPct: 94, topPct: 89, size: 3.2, duration: 8.3, delay: 1.3, driftX: -14, opacity: 0.68, kind: 'emerald' },
  { id: 14, leftPct: 11, topPct: 46, size: 2.4, duration: 9.6, delay: 3.4, driftX: 10, opacity: 0.48, kind: 'gold' },
  { id: 15, leftPct: 24, topPct: 54, size: 3.0, duration: 7.9, delay: 2.0, driftX: -9, opacity: 0.52, kind: 'gold' },
  { id: 16, leftPct: 38, topPct: 48, size: 2.2, duration: 8.4, delay: 0.9, driftX: 12, opacity: 0.5, kind: 'ember' },
  { id: 17, leftPct: 63, topPct: 52, size: 2.8, duration: 7.5, delay: 2.9, driftX: -10, opacity: 0.54, kind: 'gold' },
  { id: 18, leftPct: 78, topPct: 44, size: 3.2, duration: 9.1, delay: 1.7, driftX: 14, opacity: 0.58, kind: 'gold' },
  { id: 19, leftPct: 91, topPct: 58, size: 2.6, duration: 8.0, delay: 3.6, driftX: -12, opacity: 0.5, kind: 'gold' },
  { id: 20, leftPct: 48, topPct: 62, size: 3.4, duration: 7.1, delay: 0.5, driftX: 9, opacity: 0.62, kind: 'gold' },
];

export const EmeraldHeroStage: React.FC<EmeraldHeroStageProps> = ({
  heroArtWebp,
  heroArtJpg,
  livePortraitVideoUrl,
  level,
  sleepHours,
  cascade,
  statusEffects,
  impulse,
  onHeroTap,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [tapPulseCount, setTapPulseCount] = useState(0);
  const [isBlinking, setIsBlinking] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  const isSleepDeprived = cascade.contourMode === 'sleep_deprived' || sleepHours < 6.5;
  const isRelapseLock = cascade.contourMode === 'relapse_lock';
  const isBlackout = cascade.contourMode === 'plan_b_blackout';
  const buffCount = statusEffects.buffs.length;
  const debuffCount = statusEffects.debuffs.length;

  useEffect(() => {
    setVideoFailed(false);
  }, [livePortraitVideoUrl]);

  // Natural organic periodic blink cadence (heavier/slower when sleep-deprived)
  useEffect(() => {
    if (prefersReducedMotion) return;
    let blinkTimer: number | null = null;
    let openTimer: number | null = null;
    let disposed = false;

    const scheduleNextBlink = () => {
      if (disposed) return;
      const baseGap = isSleepDeprived ? 3100 : 4400;
      const jitter = Math.round(Math.random() * 2100);
      blinkTimer = window.setTimeout(() => {
        if (disposed) return;
        setIsBlinking(true);
        openTimer = window.setTimeout(() => {
          if (disposed) return;
          setIsBlinking(false);
          scheduleNextBlink();
        }, isSleepDeprived ? 220 : 145);
      }, baseGap + jitter);
    };

    scheduleNextBlink();
    return () => {
      disposed = true;
      if (blinkTimer !== null) window.clearTimeout(blinkTimer);
      if (openTimer !== null) window.clearTimeout(openTimer);
    };
  }, [prefersReducedMotion, isSleepDeprived]);

  // Aura palette reacts to real player state (level, buffs, sleep deprivation, Plan B, relapse)
  const auraConfig = useMemo(() => {
    if (isRelapseLock) {
      return {
        primary: 'rgba(184, 90, 30, 0.36)',
        secondary: 'rgba(239, 68, 68, 0.24)',
        rim: 'rgba(239, 68, 68, 0.4)',
        breathDuration: 5.6,
        brightness: 0.86,
        saturate: 0.84,
      };
    }
    if (isSleepDeprived) {
      return {
        primary: 'rgba(200, 138, 59, 0.24)',
        secondary: 'rgba(14, 41, 30, 0.56)',
        rim: 'rgba(251, 191, 36, 0.3)',
        breathDuration: 5.3,
        brightness: 0.87,
        saturate: 0.86,
      };
    }
    if (isBlackout) {
      return {
        primary: 'rgba(184, 90, 30, 0.36)',
        secondary: 'rgba(230, 181, 102, 0.25)',
        rim: 'rgba(230, 181, 102, 0.44)',
        breathDuration: 4.5,
        brightness: 0.94,
        saturate: 1.0,
      };
    }
    const levelBoost = Math.min(0.18, Math.max(0, (level - 1) * 0.03) + buffCount * 0.025);
    return {
      primary: `rgba(230, 181, 102, ${(0.28 + levelBoost).toFixed(2)})`,
      secondary: `rgba(52, 211, 153, ${(0.15 + Math.min(0.14, buffCount * 0.04)).toFixed(2)})`,
      rim: 'rgba(230, 181, 102, 0.5)',
      breathDuration: buffCount > 0 ? 3.7 : 4.3,
      brightness: 1.0 + Math.min(0.08, buffCount * 0.02),
      saturate: 1.04 + Math.min(0.1, buffCount * 0.03),
    };
  }, [isRelapseLock, isSleepDeprived, isBlackout, level, buffCount]);

  const impulseGlowColor = useMemo(() => {
    if (!impulse) return null;
    if (impulse.tone === 'emerald') return 'rgba(52, 211, 153, 0.58)';
    if (impulse.tone === 'terracotta') return 'rgba(184, 90, 30, 0.65)';
    if (impulse.tone === 'danger') return 'rgba(239, 68, 68, 0.54)';
    return 'rgba(230, 181, 102, 0.65)';
  }, [impulse]);

  const handleHeroClick = () => {
    setTapPulseCount((c) => c + 1);
    if (!prefersReducedMotion) {
      setIsBlinking(true);
      window.setTimeout(() => setIsBlinking(false), 150);
    }
    onHeroTap?.();
  };

  const canRenderVideo = Boolean(livePortraitVideoUrl && !videoFailed && !prefersReducedMotion);

  return (
    <div
      className="absolute inset-0 z-0 w-full h-full overflow-hidden bg-[#081711]"
      aria-hidden="false"
    >
      {/* LAYER 1: 100% FULL-BLEED EXTENDED EMERALD HALL BACKDROP (ZERO EMPTY SIDEBARS ON ANY ASPECT RATIO) */}
      <picture className="pointer-events-none absolute inset-0 w-full h-full overflow-hidden">
        <source srcSet={heroArtWebp} type="image/webp" />
        <img
          src={heroArtJpg}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover object-center scale-110 blur-2xl opacity-60 brightness-[0.68] saturate-[1.18] select-none"
          decoding="async"
        />
      </picture>

      {/* LAYER 2: FULL-VIEWPORT ARCHITECTURAL EMERALD-BRONZE HALL RIBS, ARCHES & VOLUMETRIC LIGHT */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 w-full h-full opacity-90"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="hallCenterGlow" cx="50%" cy="38%" r="58%">
            <stop offset="0%" stopColor={auraConfig.primary} />
            <stop offset="48%" stopColor={auraConfig.secondary} />
            <stop offset="100%" stopColor="#081711" stopOpacity="0.92" />
          </radialGradient>
          <linearGradient id="hallBronzeRib" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#E6B566" stopOpacity="0.52" />
            <stop offset="45%" stopColor="#C88A3B" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#5C4018" stopOpacity="0.14" />
          </linearGradient>
          <linearGradient id="hallLightBeamLeft" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#E6B566" stopOpacity="0.24" />
            <stop offset="55%" stopColor="#C88A3B" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hallLightBeamRight" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#34D399" stopOpacity="0.14" />
            <stop offset="55%" stopColor="#E6B566" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hallFloorReflect" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor="#143528" stopOpacity="0.05" />
            <stop offset="65%" stopColor="#0E291E" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0.95" />
          </linearGradient>
        </defs>

        <rect width="1440" height="900" fill="url(#hallCenterGlow)" />

        {/* Left & Right Gothic-Art-Deco Side Nave Arches spanning 100% screen width */}
        <g fill="none" stroke="url(#hallBronzeRib)">
          <path d="M -20 900 L -20 260 Q 110 70 260 220 L 260 900" strokeWidth="3.5" />
          <path d="M 30 900 L 30 285 Q 140 120 245 250 L 245 900" strokeWidth="1.6" strokeOpacity="0.65" />
          <line x1="120" y1="0" x2="120" y2="900" strokeWidth="1.2" strokeOpacity="0.24" />
          <path d="M 240 900 L 240 210 Q 430 15 620 190 L 620 900" strokeWidth="2.8" strokeOpacity="0.72" />
          <path d="M 380 900 L 380 185 Q 720 -55 1060 185 L 1060 900" strokeWidth="3.6" strokeOpacity="0.78" />
          <path d="M 425 900 L 425 210 Q 720 0 1015 210 L 1015 900" strokeWidth="1.5" strokeOpacity="0.45" />
          <path d="M 820 900 L 820 190 Q 1010 15 1200 210 L 1200 900" strokeWidth="2.8" strokeOpacity="0.72" />
          <path d="M 1180 900 L 1180 220 Q 1330 70 1460 260 L 1460 900" strokeWidth="3.5" />
          <path d="M 1195 900 L 1195 250 Q 1300 120 1410 285 L 1410 900" strokeWidth="1.6" strokeOpacity="0.65" />
          <line x1="1320" y1="0" x2="1320" y2="900" strokeWidth="1.2" strokeOpacity="0.24" />
          <path d="M 0 140 L 1440 140" strokeWidth="1" strokeOpacity="0.22" />
          <path d="M 180 260 L 310 260 M 1130 260 L 1260 260" strokeWidth="2" strokeOpacity="0.45" />
        </g>

        {/* Gently breathing diagonal volumetric light beams */}
        <polygon
          points="0,40 420,0 920,900 240,900"
          fill="url(#hallLightBeamLeft)"
          className={prefersReducedMotion ? undefined : 'hero-beam-sway'}
        />
        <polygon
          points="1440,60 1020,0 560,900 1240,900"
          fill="url(#hallLightBeamRight)"
          className={prefersReducedMotion ? undefined : 'hero-beam-sway-alt'}
        />

        {/* Stone Floor Perspective Grid */}
        <rect x="0" y="680" width="1440" height="220" fill="url(#hallFloorReflect)" />
        <g stroke="#C88A3B" strokeOpacity="0.16" strokeWidth="1">
          <line x1="0" y1="740" x2="1440" y2="740" />
          <line x1="0" y1="815" x2="1440" y2="815" />
          <line x1="720" y1="680" x2="720" y2="900" />
          <line x1="560" y1="680" x2="360" y2="900" />
          <line x1="880" y1="680" x2="1080" y2="900" />
          <line x1="390" y1="680" x2="80" y2="900" />
          <line x1="1050" y1="680" x2="1360" y2="900" />
        </g>
      </svg>

      {/* LAYER 3: DYNAMIC REACTIVE HERO AURA (LEVEL / BUFFS / SLEEP / ACTION IMPULSE) */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-[680px] aspect-square rounded-full"
        style={{
          background: `radial-gradient(circle, ${auraConfig.primary} 0%, ${auraConfig.secondary} 44%, transparent 72%)`,
          filter: 'blur(26px)',
        }}
        animate={
          prefersReducedMotion
            ? undefined
            : {
                scale: [0.97, 1.06, 0.97],
                opacity: [0.76, 1, 0.76],
              }
        }
        transition={{
          duration: auraConfig.breathDuration + 1.1,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />

      {/* Action / Boss-Hit / XP / Tap Radiant Impulse Ring */}
      {(impulse || tapPulseCount > 0) && !prefersReducedMotion && (
        <motion.div
          key={`stage-impulse-${impulse?.id ?? 0}-${tapPulseCount}`}
          aria-hidden="true"
          initial={{ scale: 0.62, opacity: 0.85 }}
          animate={{ scale: 1.5, opacity: 0 }}
          transition={{ duration: 0.8, ease: [0.2, 0, 0, 1] }}
          className="pointer-events-none absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2 w-[260px] sm:w-[380px] aspect-square rounded-full border-2"
          style={{
            borderColor: impulseGlowColor ?? auraConfig.rim,
            boxShadow: `0 0 42px ${impulseGlowColor ?? auraConfig.rim}`,
          }}
        />
      )}

      {/* LAYER 4: LIVING 2D HERO CHARACTER (BREATHING, WEIGHT SHIFT, BLINK, TAP REACTION, OPTIONAL LIVEPORTRAIT VIDEO) */}
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
        <motion.div
          role="button"
          tabIndex={0}
          onClick={handleHeroClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleHeroClick();
            }
          }}
          aria-label="Персонаж Ян Драгинский — нажмите для реакции и статуса"
          className="relative h-full w-full sm:w-auto flex items-center justify-center cursor-pointer focus:outline-none origin-bottom"
          style={{
            filter: `brightness(${auraConfig.brightness}) saturate(${auraConfig.saturate})`,
          }}
          animate={
            prefersReducedMotion
              ? undefined
              : {
                  y: [0, isSleepDeprived ? -2.8 : -5.0, 0],
                  x: [0, 1.8, 0, -1.8, 0],
                  scaleY: [1, isSleepDeprived ? 1.009 : 1.017, 1],
                  scaleX: [1, isSleepDeprived ? 0.997 : 1.005, 1],
                  rotate: [0, 0.28, 0, -0.26, 0],
                }
          }
          whileTap={prefersReducedMotion ? undefined : { scale: 1.024, y: -4 }}
          transition={{
            y: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            scaleY: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            scaleX: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            x: { duration: auraConfig.breathDuration * 2.2, repeat: Infinity, ease: 'easeInOut' },
            rotate: { duration: auraConfig.breathDuration * 2.2, repeat: Infinity, ease: 'easeInOut' },
          }}
        >
          {/* Proportional 9:16 Stage Wrapper so Blink & Light Sheen stay pixel-aligned on both 375px and desktop */}
          <div className="relative h-full w-full sm:w-auto sm:h-full sm:pt-[116px] sm:pb-[74px] flex items-center justify-center">
            <div className="relative h-full w-full sm:h-full sm:w-auto sm:aspect-[9/16] flex items-center justify-center">
              {canRenderVideo ? (
                <video
                  src={livePortraitVideoUrl ?? undefined}
                  poster={heroArtWebp}
                  autoPlay
                  loop
                  muted
                  playsInline
                  onError={() => setVideoFailed(true)}
                  className="hero-stage-feather h-full w-full object-cover object-top translate-y-[16.5%] scale-[1.04] sm:translate-y-0 sm:scale-[1.08] sm:object-contain sm:object-center select-none pointer-events-none"
                />
              ) : (
                <picture className="h-full w-full flex items-center justify-center">
                  <source srcSet={heroArtWebp} type="image/webp" />
                  <img
                    src={heroArtJpg}
                    alt="Ян Драгинский — персонаж Усатый ЖИФ в тёмно-оливковой куртке с татуировкой на правом предплечье в изумрудно-бронзовом зале"
                    className="hero-stage-feather h-full w-full object-cover object-top translate-y-[16.5%] scale-[1.04] sm:translate-y-0 sm:scale-[1.08] sm:object-contain sm:object-center select-none pointer-events-none"
                    decoding="async"
                    fetchPriority="high"
                  />
                </picture>
              )}

              {/* Subtle Organic Eye Blink & Living Catchlight Overlay (matches portrait eye coordinates) */}
              {!canRenderVideo && !prefersReducedMotion && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 translate-y-[16.5%] scale-[1.04] sm:translate-y-0 sm:scale-[1.08]"
                >
                  {/* Soft Eyelid Shadow Blink (left & right eyes) */}
                  <div
                    className="absolute left-[46.1%] top-[18.2%] w-[2.9%] h-[1.15%] rounded-full bg-[#1C140E]/82 transition-transform duration-100 origin-top"
                    style={{
                      transform: isBlinking ? 'scaleY(1.05)' : 'scaleY(0)',
                      opacity: isBlinking ? 0.92 : 0,
                      filter: 'blur(0.6px)',
                    }}
                  />
                  <div
                    className="absolute left-[50.7%] top-[18.2%] w-[2.9%] h-[1.15%] rounded-full bg-[#1C140E]/82 transition-transform duration-100 origin-top"
                    style={{
                      transform: isBlinking ? 'scaleY(1.05)' : 'scaleY(0)',
                      opacity: isBlinking ? 0.92 : 0,
                      filter: 'blur(0.6px)',
                    }}
                  />

                  {/* Subtle Warm Gaze Catchlight Glint when Rested/Buffed */}
                  {!isSleepDeprived && !isBlinking && (
                    <>
                      <span className="hero-eye-glint absolute left-[47.2%] top-[18.55%] w-[2px] h-[2px] rounded-full bg-[#FFF7E0]/85" />
                      <span className="hero-eye-glint absolute left-[51.8%] top-[18.55%] w-[2px] h-[2px] rounded-full bg-[#FFF7E0]/85" />
                    </>
                  )}

                  {/* Brief Golden Light Sheen Sweep on Hero Tap / Action Impulse */}
                  {(tapPulseCount > 0 || impulse) && (
                    <motion.div
                      key={`sheen-${tapPulseCount}-${impulse?.id ?? 0}`}
                      initial={{ opacity: 0, y: '16%' }}
                      animate={{ opacity: [0, 0.34, 0], y: ['16%', '-12%'] }}
                      transition={{ duration: 0.72, ease: [0.2, 0, 0, 1] }}
                      className="absolute inset-x-[18%] top-[16%] h-[58%] rounded-full"
                      style={{
                        background: `radial-gradient(ellipse at 50% 45%, ${impulseGlowColor ?? auraConfig.rim}, transparent 70%)`,
                        mixBlendMode: 'screen',
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      </div>

      {/* LAYER 5: LIGHTWEIGHT GOLDEN FLOATING PARTICLES ACROSS 100% WIDTH & HEIGHT */}
      {!prefersReducedMotion && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {GOLDEN_MOTES.map((mote) => {
            const bg =
              mote.kind === 'emerald'
                ? '#34D399'
                : mote.kind === 'ember'
                  ? '#B85A1E'
                  : '#E6B566';
            const glow =
              mote.kind === 'emerald'
                ? 'rgba(52, 211, 153, 0.7)'
                : mote.kind === 'ember'
                  ? 'rgba(184, 90, 30, 0.7)'
                  : 'rgba(230, 181, 102, 0.85)';

            return (
              <span
                key={mote.id}
                className="hero-golden-mote absolute rounded-full"
                style={
                  {
                    left: `${mote.leftPct}%`,
                    top: `${mote.topPct}%`,
                    width: `${mote.size}px`,
                    height: `${mote.size}px`,
                    backgroundColor: bg,
                    boxShadow: `0 0 ${Math.round(mote.size * 3.2)}px ${glow}`,
                    opacity: isSleepDeprived ? mote.opacity * 0.55 : mote.opacity,
                    animationDuration: `${isSleepDeprived ? mote.duration * 1.35 : mote.duration}s`,
                    animationDelay: `${mote.delay}s`,
                    '--mote-drift-x': `${mote.driftX}px`,
                  } as React.CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {/* SLEEP-DEPRIVED / DEBUFF ATMOSPHERIC MIST OVERLAY */}
      {(isSleepDeprived || isRelapseLock || debuffCount > 0) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isRelapseLock
              ? 'radial-gradient(ellipse at 50% 45%, transparent 45%, rgba(127, 29, 29, 0.34) 100%)'
              : isSleepDeprived
                ? 'radial-gradient(ellipse at 50% 45%, transparent 42%, rgba(8, 23, 17, 0.54) 100%)'
                : 'radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(184, 90, 30, 0.16) 100%)',
          }}
        />
      )}

      {/* SOFT TOP & BOTTOM READABILITY SCRIMS ONLY (NO SIDE BARS!) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#081711]/86 via-[#081711]/40 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-[#081711]/92 via-[#081711]/45 to-transparent"
      />
    </div>
  );
};
