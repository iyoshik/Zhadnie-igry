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
  heroBlinkWebp: string;
  heroBlinkJpg: string;
  roomBackdropWebp: string;
  roomBackdropJpg: string;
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
  depth: 'back' | 'front';
}

const ROOM_SPARKS: DustMote[] = [
  { id: 1, leftPct: 6, topPct: 84, size: 3.4, duration: 7.4, delay: 0.2, driftX: 16, opacity: 0.72, kind: 'gold', depth: 'front' },
  { id: 2, leftPct: 12, topPct: 62, size: 2.6, duration: 8.8, delay: 1.5, driftX: -12, opacity: 0.62, kind: 'ember', depth: 'back' },
  { id: 3, leftPct: 19, topPct: 91, size: 4.0, duration: 9.2, delay: 0.8, driftX: 18, opacity: 0.76, kind: 'emerald', depth: 'front' },
  { id: 4, leftPct: 26, topPct: 72, size: 2.5, duration: 6.9, delay: 2.2, driftX: -10, opacity: 0.64, kind: 'gold', depth: 'back' },
  { id: 5, leftPct: 34, topPct: 86, size: 3.1, duration: 8.1, delay: 0.4, driftX: 14, opacity: 0.68, kind: 'gold', depth: 'front' },
  { id: 6, leftPct: 41, topPct: 76, size: 2.2, duration: 7.7, delay: 3.1, driftX: -8, opacity: 0.56, kind: 'gold', depth: 'back' },
  { id: 7, leftPct: 50, topPct: 92, size: 3.8, duration: 8.5, delay: 1.1, driftX: 12, opacity: 0.8, kind: 'gold', depth: 'front' },
  { id: 8, leftPct: 58, topPct: 80, size: 2.7, duration: 7.2, delay: 2.7, driftX: -14, opacity: 0.62, kind: 'emerald', depth: 'back' },
  { id: 9, leftPct: 66, topPct: 88, size: 3.5, duration: 9.4, delay: 0.6, driftX: 16, opacity: 0.72, kind: 'gold', depth: 'front' },
  { id: 10, leftPct: 74, topPct: 69, size: 2.8, duration: 7.8, delay: 1.9, driftX: -12, opacity: 0.66, kind: 'ember', depth: 'back' },
  { id: 11, leftPct: 82, topPct: 84, size: 4.2, duration: 8.9, delay: 0.3, driftX: 15, opacity: 0.78, kind: 'gold', depth: 'front' },
  { id: 12, leftPct: 89, topPct: 74, size: 2.5, duration: 6.7, delay: 2.5, driftX: -11, opacity: 0.58, kind: 'gold', depth: 'back' },
  { id: 13, leftPct: 94, topPct: 88, size: 3.3, duration: 8.3, delay: 1.3, driftX: -14, opacity: 0.7, kind: 'emerald', depth: 'front' },
  { id: 14, leftPct: 9, topPct: 40, size: 2.4, duration: 9.6, delay: 3.4, driftX: 10, opacity: 0.54, kind: 'ember', depth: 'back' },
  { id: 15, leftPct: 22, topPct: 52, size: 3.0, duration: 7.9, delay: 2.0, driftX: -9, opacity: 0.56, kind: 'gold', depth: 'back' },
  { id: 16, leftPct: 37, topPct: 46, size: 2.3, duration: 8.4, delay: 0.9, driftX: 12, opacity: 0.52, kind: 'ember', depth: 'back' },
  { id: 17, leftPct: 63, topPct: 50, size: 2.8, duration: 7.5, delay: 2.9, driftX: -10, opacity: 0.56, kind: 'gold', depth: 'back' },
  { id: 18, leftPct: 78, topPct: 42, size: 3.2, duration: 9.1, delay: 1.7, driftX: 14, opacity: 0.6, kind: 'gold', depth: 'front' },
  { id: 19, leftPct: 91, topPct: 48, size: 2.7, duration: 8.0, delay: 3.6, driftX: -12, opacity: 0.56, kind: 'ember', depth: 'back' },
  { id: 20, leftPct: 48, topPct: 60, size: 3.5, duration: 7.1, delay: 0.5, driftX: 9, opacity: 0.64, kind: 'gold', depth: 'front' },
  { id: 21, leftPct: 16, topPct: 28, size: 2.2, duration: 8.7, delay: 1.4, driftX: 11, opacity: 0.46, kind: 'gold', depth: 'back' },
  { id: 22, leftPct: 85, topPct: 30, size: 2.3, duration: 9.0, delay: 2.3, driftX: -11, opacity: 0.48, kind: 'gold', depth: 'back' },
];

export const EmeraldHeroStage: React.FC<EmeraldHeroStageProps> = ({
  heroArtWebp,
  heroArtJpg,
  heroBlinkWebp,
  heroBlinkJpg,
  roomBackdropWebp,
  roomBackdropJpg,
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

  // Authentic organic blink cadence with occasional natural double-blink (heavier when sleep-deprived)
  useEffect(() => {
    if (prefersReducedMotion) return;
    let blinkTimer: number | null = null;
    let openTimer: number | null = null;
    let disposed = false;

    const scheduleNextBlink = () => {
      if (disposed) return;
      const baseGap = isSleepDeprived ? 2900 : 4100;
      const jitter = Math.round(Math.random() * 2300);
      blinkTimer = window.setTimeout(() => {
        if (disposed) return;
        setIsBlinking(true);
        openTimer = window.setTimeout(() => {
          if (disposed) return;
          setIsBlinking(false);
          scheduleNextBlink();
        }, isSleepDeprived ? 240 : 165);
      }, baseGap + jitter);
    };

    scheduleNextBlink();
    return () => {
      disposed = true;
      if (blinkTimer !== null) window.clearTimeout(blinkTimer);
      if (openTimer !== null) window.clearTimeout(openTimer);
    };
  }, [prefersReducedMotion, isSleepDeprived]);

  // State-reactive room illumination & hero aura
  const auraConfig = useMemo(() => {
    if (isRelapseLock) {
      return {
        primary: 'rgba(184, 90, 30, 0.36)',
        secondary: 'rgba(239, 68, 68, 0.22)',
        sconce: '#EF4444',
        rim: 'rgba(239, 68, 68, 0.44)',
        breathDuration: 5.6,
        brightness: 0.87,
        saturate: 0.85,
      };
    }
    if (isSleepDeprived) {
      return {
        primary: 'rgba(200, 138, 59, 0.24)',
        secondary: 'rgba(14, 41, 30, 0.56)',
        sconce: '#C88A3B',
        rim: 'rgba(251, 191, 36, 0.32)',
        breathDuration: 5.3,
        brightness: 0.88,
        saturate: 0.86,
      };
    }
    if (isBlackout) {
      return {
        primary: 'rgba(184, 90, 30, 0.36)',
        secondary: 'rgba(230, 181, 102, 0.24)',
        sconce: '#B85A1E',
        rim: 'rgba(230, 181, 102, 0.46)',
        breathDuration: 4.5,
        brightness: 0.94,
        saturate: 1.0,
      };
    }
    const levelBoost = Math.min(0.18, Math.max(0, (level - 1) * 0.03) + buffCount * 0.025);
    return {
      primary: `rgba(230, 181, 102, ${(0.28 + levelBoost).toFixed(2)})`,
      secondary: `rgba(52, 211, 153, ${(0.15 + Math.min(0.14, buffCount * 0.04)).toFixed(2)})`,
      sconce: '#E6B566',
      rim: 'rgba(230, 181, 102, 0.52)',
      breathDuration: buffCount > 0 ? 3.7 : 4.3,
      brightness: 1.0 + Math.min(0.08, buffCount * 0.02),
      saturate: 1.04 + Math.min(0.1, buffCount * 0.03),
    };
  }, [isRelapseLock, isSleepDeprived, isBlackout, level, buffCount]);

  const impulseGlowColor = useMemo(() => {
    if (!impulse) return null;
    if (impulse.tone === 'emerald') return 'rgba(52, 211, 153, 0.6)';
    if (impulse.tone === 'terracotta') return 'rgba(184, 90, 30, 0.68)';
    if (impulse.tone === 'danger') return 'rgba(239, 68, 68, 0.56)';
    return 'rgba(230, 181, 102, 0.66)';
  }, [impulse]);

  const handleHeroClick = () => {
    setTapPulseCount((c) => c + 1);
    if (!prefersReducedMotion) {
      setIsBlinking(true);
      window.setTimeout(() => setIsBlinking(false), 170);
    }
    onHeroTap?.();
  };

  const canRenderVideo = Boolean(livePortraitVideoUrl && !videoFailed && !prefersReducedMotion);

  const renderSparks = (depth: 'back' | 'front') =>
    ROOM_SPARKS.filter((m) => m.depth === depth).map((mote) => {
      const bg =
        mote.kind === 'emerald'
          ? '#34D399'
          : mote.kind === 'ember'
            ? '#B85A1E'
            : '#E6B566';
      const glow =
        mote.kind === 'emerald'
          ? 'rgba(52, 211, 153, 0.72)'
          : mote.kind === 'ember'
            ? 'rgba(184, 90, 30, 0.78)'
            : 'rgba(230, 181, 102, 0.88)';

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
              boxShadow: `0 0 ${Math.round(mote.size * 3.4)}px ${glow}`,
              opacity: isSleepDeprived ? mote.opacity * 0.55 : mote.opacity,
              animationDuration: `${isSleepDeprived ? mote.duration * 1.35 : mote.duration}s`,
              animationDelay: `${mote.delay}s`,
              '--mote-drift-x': `${mote.driftX}px`,
            } as React.CSSProperties
          }
        />
      );
    });

  return (
    <div
      className="absolute inset-0 z-0 w-full h-full overflow-hidden bg-[#081711]"
      aria-hidden="false"
    >
      {/* PLANE 0: TRUE PAINTERLY 16:9 3D ARCHITECTURAL EMERALD-BRONZE SANCTUARY ROOM (ZERO FLAT GREEN WALLS) */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full overflow-hidden"
        animate={
          prefersReducedMotion
            ? undefined
            : {
                scale: [1.0, 1.024, 1.0],
              }
        }
        transition={{ duration: 15, repeat: Infinity, ease: 'easeInOut' }}
      >
        <picture className="w-full h-full block">
          <source srcSet={roomBackdropWebp} type="image/webp" />
          <img
            src={roomBackdropJpg}
            alt=""
            aria-hidden="true"
            data-painterly-room="true"
            className="w-full h-full object-cover object-center brightness-[0.88] saturate-[1.06] select-none"
            decoding="async"
            fetchPriority="high"
          />
        </picture>
      </motion.div>

      {/* PLANE 1: ANIMATED VOLUMETRIC LANTERN FLICKER, GOLDEN LIGHT SHAFTS & BRONZE FLOOR RUNE */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="sconceWarmGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={auraConfig.sconce} stopOpacity="0.46" />
            <stop offset="44%" stopColor="#B85A1E" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="roomShaftLeft" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#E6B566" stopOpacity="0.2" />
            <stop offset="52%" stopColor="#C88A3B" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="roomShaftRight" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#34D399" stopOpacity="0.11" />
            <stop offset="52%" stopColor="#E6B566" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#081711" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Warm flickering ambient glows aligned to the painted wall lanterns on left & right */}
        <g className={prefersReducedMotion ? undefined : 'room-sconce-flicker'}>
          <circle cx="88" cy="415" r="140" fill="url(#sconceWarmGlow)" />
          <circle cx="242" cy="455" r="105" fill="url(#sconceWarmGlow)" opacity="0.72" />
          <circle cx="1352" cy="415" r="140" fill="url(#sconceWarmGlow)" />
          <circle cx="1198" cy="455" r="105" fill="url(#sconceWarmGlow)" opacity="0.72" />
        </g>

        {/* Gently breathing diagonal shafts of warm cathedral light */}
        <polygon
          points="160,0 510,0 1010,900 320,900"
          fill="url(#roomShaftLeft)"
          className={prefersReducedMotion ? undefined : 'hero-beam-sway'}
        />
        <polygon
          points="1280,0 930,0 430,900 1120,900"
          fill="url(#roomShaftRight)"
          className={prefersReducedMotion ? undefined : 'hero-beam-sway-alt'}
        />

        {/* Subtle Bronze Floor Medallion Ring Under Character Boots */}
        <g opacity="0.52">
          <ellipse cx="720" cy="792" rx="225" ry="32" fill="none" stroke="#E6B566" strokeWidth="1.6" strokeOpacity="0.5" />
          <ellipse cx="720" cy="792" rx="175" ry="22" fill="none" stroke="#C88A3B" strokeWidth="1" strokeDasharray="8 6" strokeOpacity="0.6" />
        </g>
      </svg>

      {/* BACK-DEPTH FLOATING SPARKS (BEHIND CHARACTER) */}
      {!prefersReducedMotion && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {renderSparks('back')}
        </div>
      )}

      {/* PLANE 2: DYNAMIC STATE-REACTIVE HERO AURA & ACTION IMPULSE SHOCKWAVE */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[46%] -translate-x-1/2 -translate-y-1/2 w-[94vw] max-w-[680px] aspect-square rounded-full"
        style={{
          background: `radial-gradient(circle, ${auraConfig.primary} 0%, ${auraConfig.secondary} 44%, transparent 72%)`,
          filter: 'blur(28px)',
        }}
        animate={
          prefersReducedMotion
            ? undefined
            : {
                scale: [0.96, 1.07, 0.96],
                opacity: [0.74, 1, 0.74],
              }
        }
        transition={{
          duration: auraConfig.breathDuration + 1.1,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />

      {(impulse || tapPulseCount > 0) && !prefersReducedMotion && (
        <motion.div
          key={`stage-impulse-${impulse?.id ?? 0}-${tapPulseCount}`}
          aria-hidden="true"
          initial={{ scale: 0.6, opacity: 0.88 }}
          animate={{ scale: 1.56, opacity: 0 }}
          transition={{ duration: 0.82, ease: [0.2, 0, 0, 1] }}
          className="pointer-events-none absolute left-1/2 top-[47%] -translate-x-1/2 -translate-y-1/2 w-[250px] sm:w-[390px] aspect-square rounded-full border-2"
          style={{
            borderColor: impulseGlowColor ?? auraConfig.rim,
            boxShadow: `0 0 46px ${impulseGlowColor ?? auraConfig.rim}`,
          }}
        />
      )}

      {/* PLANE 3: LIVING 2D HERO CHARACTER (BREATHING, STANCE SWAY, TRUE PIXEL-LOCKED PAINTERLY BLINK, TAP REACTION) */}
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
                  y: [0, isSleepDeprived ? -3.0 : -5.4, 0],
                  x: [0, 2.0, 0, -2.0, 0],
                  scaleY: [1, isSleepDeprived ? 1.01 : 1.018, 1],
                  scaleX: [1, isSleepDeprived ? 0.997 : 1.006, 1],
                  rotate: [0, 0.3, 0, -0.28, 0],
                }
          }
          whileTap={prefersReducedMotion ? undefined : { scale: 1.028, y: -5 }}
          transition={{
            y: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            scaleY: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            scaleX: { duration: auraConfig.breathDuration, repeat: Infinity, ease: 'easeInOut' },
            x: { duration: auraConfig.breathDuration * 2.2, repeat: Infinity, ease: 'easeInOut' },
            rotate: { duration: auraConfig.breathDuration * 2.2, repeat: Infinity, ease: 'easeInOut' },
          }}
        >
          <div className="relative h-full w-full sm:w-auto sm:h-full sm:pt-[108px] sm:pb-[82px] flex items-center justify-center">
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
                  className="hero-stage-feather h-full w-full object-cover object-top translate-y-[12%] scale-[1.03] sm:translate-y-0 sm:scale-[1.08] sm:object-contain sm:object-center select-none pointer-events-none"
                />
              ) : (
                <>
                  {/* Open-Eyes Primary Hero Frame */}
                  <picture className="h-full w-full flex items-center justify-center">
                    <source srcSet={heroArtWebp} type="image/webp" />
                    <img
                      src={heroArtJpg}
                      alt="Ян Драгинский — персонаж Усатый ЖИФ в тёмно-оливковой куртке с татуировкой на правом предплечье в объёмной изумрудно-бронзовой комнате"
                      className="hero-stage-feather h-full w-full object-cover object-top translate-y-[12%] scale-[1.03] sm:translate-y-0 sm:scale-[1.08] sm:object-contain sm:object-center select-none pointer-events-none"
                      decoding="async"
                      fetchPriority="high"
                    />
                  </picture>

                  {/* Pixel-Locked True Painterly Eye-Blink Frame (768x1376 exact match, zero shift!) */}
                  {!prefersReducedMotion && (
                    <picture
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 h-full w-full flex items-center justify-center transition-opacity duration-75 ease-in-out"
                      style={{ opacity: isBlinking ? 1 : 0 }}
                    >
                      <source srcSet={heroBlinkWebp} type="image/webp" />
                      <img
                        src={heroBlinkJpg}
                        alt=""
                        aria-hidden="true"
                        data-hero-blink-frame="true"
                        className="hero-stage-feather h-full w-full object-cover object-top translate-y-[12%] scale-[1.03] sm:translate-y-0 sm:scale-[1.08] sm:object-contain sm:object-center select-none pointer-events-none"
                        decoding="async"
                      />
                    </picture>
                  )}
                </>
              )}

              {/* Subtle Gaze Catchlight & Tap / Action Rim-Light Sweep */}
              {!canRenderVideo && !prefersReducedMotion && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 translate-y-[12%] scale-[1.03] sm:translate-y-0 sm:scale-[1.08]"
                >
                  {!isSleepDeprived && !isBlinking && (
                    <>
                      <span className="hero-eye-glint absolute left-[47.2%] top-[18.55%] w-[2px] h-[2px] rounded-full bg-[#FFF7E0]/85" />
                      <span className="hero-eye-glint absolute left-[51.8%] top-[18.55%] w-[2px] h-[2px] rounded-full bg-[#FFF7E0]/85" />
                    </>
                  )}

                  {(tapPulseCount > 0 || impulse) && (
                    <motion.div
                      key={`sheen-${tapPulseCount}-${impulse?.id ?? 0}`}
                      initial={{ opacity: 0, y: '18%' }}
                      animate={{ opacity: [0, 0.36, 0], y: ['18%', '-12%'] }}
                      transition={{ duration: 0.74, ease: [0.2, 0, 0, 1] }}
                      className="absolute inset-x-[18%] top-[15%] h-[58%] rounded-full"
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

      {/* PLANE 4: FOREGROUND FLOATING GOLDEN SPARKS */}
      {!prefersReducedMotion && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {renderSparks('front')}
        </div>
      )}

      {/* SLEEP-DEPRIVED / DEBUFF ATMOSPHERIC VIGNETTE */}
      {(isSleepDeprived || isRelapseLock || debuffCount > 0) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isRelapseLock
              ? 'radial-gradient(ellipse at 50% 45%, transparent 45%, rgba(127, 29, 29, 0.34) 100%)'
              : isSleepDeprived
                ? 'radial-gradient(ellipse at 50% 45%, transparent 42%, rgba(8, 23, 17, 0.52) 100%)'
                : 'radial-gradient(ellipse at 50% 45%, transparent 56%, rgba(184, 90, 30, 0.16) 100%)',
          }}
        />
      )}

      {/* GENTLE TOP & BOTTOM READABILITY SCRIMS ONLY (ZERO SIDEBARS) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#081711]/82 via-[#081711]/32 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#081711]/90 via-[#081711]/38 to-transparent"
      />
    </div>
  );
};
