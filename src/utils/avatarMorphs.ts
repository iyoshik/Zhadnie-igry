import type {
  Avatar3DMorphKey,
  Avatar3DMorphValues,
  Avatar3DSettings,
  PlayerState,
} from '../types/rpg';
import {
  evaluateSystemCascade,
  getLevelInfo,
  getRecoveryQuestProgressSummary,
  type SystemContourMode,
} from './engine';

export function resolveDefaultAvatarGlbPath(): string {
  const rawBase =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${normalizedBase}models/yoshik_avatar.glb`;
}

export const DEFAULT_AVATAR_GLB_PATH = resolveDefaultAvatarGlbPath();

export const AVATAR_MORPH_KEYS: readonly Avatar3DMorphKey[] = [
  'weight_mass',
  'body_fat',
  'training_progress',
  'muscle_chest',
  'muscle_back',
  'muscle_shoulders',
  'muscle_arms',
  'muscle_core',
  'muscle_legs',
] as const;

export interface AvatarMorphMeta {
  key: Avatar3DMorphKey;
  label: string;
  shortLabel: string;
  group: 'body' | 'muscle';
  hint: string;
}

export const AVATAR_MORPH_META: Record<Avatar3DMorphKey, AvatarMorphMeta> = {
  weight_mass: {
    key: 'weight_mass',
    label: 'Масса тела',
    shortLabel: 'Масса',
    group: 'body',
    hint: 'Зависит от текущего веса тела и роста',
  },
  body_fat: {
    key: 'body_fat',
    label: 'Процент жира',
    shortLabel: 'Жир',
    group: 'body',
    hint: 'Зависит от процента жира тела (и обхвата талии)',
  },
  training_progress: {
    key: 'training_progress',
    label: 'Прогресс тренировок',
    shortLabel: 'Прогресс',
    group: 'body',
    hint: 'Учитывает тренировки, рекорды (турник/отжимания/присед) и физические статы',
  },
  muscle_chest: {
    key: 'muscle_chest',
    label: 'Грудь',
    shortLabel: 'Грудь',
    group: 'muscle',
    hint: 'Отжимания, брусья, жимы, обхват груди',
  },
  muscle_back: {
    key: 'muscle_back',
    label: 'Спина',
    shortLabel: 'Спина',
    group: 'muscle',
    hint: 'Подтягивания, турник, активный вис, тяги резинкой',
  },
  muscle_shoulders: {
    key: 'muscle_shoulders',
    label: 'Плечи',
    shortLabel: 'Плечи',
    group: 'muscle',
    hint: 'Махи с гантелями, отжимания, брусья, растяжка плеч',
  },
  muscle_arms: {
    key: 'muscle_arms',
    label: 'Руки',
    shortLabel: 'Руки',
    group: 'muscle',
    hint: 'Турник, брусья, отжимания, хват и работа с гантелями',
  },
  muscle_core: {
    key: 'muscle_core',
    label: 'Кор / Пресс',
    shortLabel: 'Кор',
    group: 'muscle',
    hint: 'Планка, стабилизация на турнике, растяжка и йога',
  },
  muscle_legs: {
    key: 'muscle_legs',
    label: 'Ноги',
    shortLabel: 'Ноги',
    group: 'muscle',
    hint: 'Приседания, маршруты 3 км, прогулки и выносливость',
  },
};

export const DEFAULT_AVATAR_3D_SETTINGS: Avatar3DSettings = {
  sourceType: 'asset',
  assetPath: DEFAULT_AVATAR_GLB_PATH,
  autoRotate: true,
  rotationSpeed: 0.55,
  controlMode: 'tracker',
};

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function normalizeAvatar3DSettings(
  raw?: Partial<Avatar3DSettings> | null
): Avatar3DSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_AVATAR_3D_SETTINGS };
  }

  const sourceType =
    raw.sourceType === 'local_file' || raw.sourceType === 'drive' || raw.sourceType === 'asset'
      ? raw.sourceType
      : 'asset';

  const rawAssetPath =
    typeof raw.assetPath === 'string' && raw.assetPath.trim().length > 0
      ? raw.assetPath.trim()
      : DEFAULT_AVATAR_GLB_PATH;
  const assetPath =
    rawAssetPath === '/models/yoshik_avatar.glb' || rawAssetPath === 'models/yoshik_avatar.glb'
      ? DEFAULT_AVATAR_GLB_PATH
      : rawAssetPath;

  const rotationSpeed =
    typeof raw.rotationSpeed === 'number' && Number.isFinite(raw.rotationSpeed)
      ? Math.max(0, Math.min(2, Number(raw.rotationSpeed.toFixed(2))))
      : DEFAULT_AVATAR_3D_SETTINGS.rotationSpeed;

  const controlMode = raw.controlMode === 'manual' ? 'manual' : 'tracker';

  const manualMorphs: Partial<Avatar3DMorphValues> = {};
  if (raw.manualMorphs && typeof raw.manualMorphs === 'object') {
    for (const key of AVATAR_MORPH_KEYS) {
      const val = raw.manualMorphs[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        manualMorphs[key] = Number(clamp01(val).toFixed(3));
      }
    }
  }

  const previewWeightKg =
    typeof raw.previewWeightKg === 'number' && Number.isFinite(raw.previewWeightKg)
      ? Number(Math.max(45, Math.min(140, raw.previewWeightKg)).toFixed(1))
      : undefined;

  const previewBodyFatPct =
    typeof raw.previewBodyFatPct === 'number' && Number.isFinite(raw.previewBodyFatPct)
      ? Number(Math.max(5, Math.min(45, raw.previewBodyFatPct)).toFixed(1))
      : undefined;

  return {
    sourceType,
    assetPath,
    ...(typeof raw.localFileName === 'string' && raw.localFileName.trim()
      ? { localFileName: raw.localFileName.trim() }
      : {}),
    ...(typeof raw.localFileSize === 'number' && Number.isFinite(raw.localFileSize) && raw.localFileSize > 0
      ? { localFileSize: Math.round(raw.localFileSize) }
      : {}),
    ...(typeof raw.driveFileId === 'string' && raw.driveFileId.trim()
      ? { driveFileId: raw.driveFileId.trim() }
      : {}),
    ...(typeof raw.driveFileName === 'string' && raw.driveFileName.trim()
      ? { driveFileName: raw.driveFileName.trim() }
      : {}),
    autoRotate: typeof raw.autoRotate === 'boolean' ? raw.autoRotate : true,
    rotationSpeed,
    controlMode,
    ...(previewWeightKg !== undefined ? { previewWeightKg } : {}),
    ...(previewBodyFatPct !== undefined ? { previewBodyFatPct } : {}),
    ...(Object.keys(manualMorphs).length > 0 ? { manualMorphs } : {}),
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function estimateBodyFatPct(owner: PlayerState['owner']): number {
  if (
    typeof owner.bodyFatPct === 'number' &&
    Number.isFinite(owner.bodyFatPct) &&
    owner.bodyFatPct >= 5 &&
    owner.bodyFatPct <= 45
  ) {
    return Number(owner.bodyFatPct.toFixed(1));
  }

  const heightM = Math.max(1.4, (owner.heightCm || 183) / 100);
  const bmi = (owner.weightKg || 75.3) / (heightM * heightM);
  const age = owner.age || 35;
  // Standard Deurenberg approximation for adult male, adjusted if waist is recorded
  let est = 1.2 * bmi + 0.23 * age - 16.2;
  if (typeof owner.waistCm === 'number' && owner.waistCm > 50 && owner.waistCm < 160) {
    const waistRatio = owner.waistCm / (owner.heightCm || 183);
    est = est * 0.5 + (waistRatio * 68 - 14) * 0.5;
  }
  return Number(Math.max(7, Math.min(38, est)).toFixed(1));
}

export function weightKgToMorphValue(weightKg: number, heightCm = 183): number {
  const heightM = Math.max(1.4, heightCm / 100);
  // Reference BMI 18.5 -> 0.0, BMI 30.0 -> 1.0 (for 183cm: ~62kg -> 0.0, ~75.3kg -> 0.35, ~100kg -> 1.0)
  const bmi = weightKg / (heightM * heightM);
  return Number(clamp01((bmi - 18.5) / 11.5).toFixed(3));
}

export function bodyFatPctToMorphValue(bodyFatPct: number): number {
  // 8% -> 0.0 (сухая форма), 32% -> 1.0
  return Number(clamp01((bodyFatPct - 8) / 24).toFixed(3));
}

const MUSCLE_PATTERNS: Record<
  'muscle_chest' | 'muscle_back' | 'muscle_shoulders' | 'muscle_arms' | 'muscle_core' | 'muscle_legs',
  RegExp
> = {
  muscle_chest: /(отжиман|брусь|груд|жим|pushup|push-up|dip|chest|bench)/i,
  muscle_back: /(подтягив|турник|вис|тяг|спин|лопат|широчайш|pullup|pull-up|row|back|hang)/i,
  muscle_shoulders: /(плеч|мах[иа]|дельт|отжиман|брусь|shoulder|delt|overhead|press)/i,
  muscle_arms: /(подтягив|отжиман|брусь|гантел|бицепс|трицепс|рук|хват|arm|bicep|tricep|curl|dip)/i,
  muscle_core: /(планк|пресс|кор\b|скруч|турник|йог|растяж|мобильн|plank|core|abs|yoga)/i,
  muscle_legs: /(присед|ног|ходьб|шаг|бег|маршрут|3\s*км|прогулк|выпад|площадк|squat|leg|walk|run|lunge)/i,
};

const FEELING_LOAD_WEIGHT: Record<string, number> = {
  easy: 0.75,
  solid: 1.0,
  hard: 1.25,
  exhausted: 1.15,
};

export interface TrackerMorphComputation {
  morphs: Avatar3DMorphValues;
  effectiveWeightKg: number;
  effectiveBodyFatPct: number;
  workoutSessionsCount: number;
  muscleSessionHits: Record<
    'muscle_chest' | 'muscle_back' | 'muscle_shoulders' | 'muscle_arms' | 'muscle_core' | 'muscle_legs',
    number
  >;
}

export function computeTrackerAvatarMorphs(state: PlayerState): TrackerMorphComputation {
  const heightCm = state.owner.heightCm || 183;
  const rawWeightKg = state.owner.weightKg || 75.3;
  const rawBodyFatPct = estimateBodyFatPct(state.owner);

  const effectiveWeightKg = state.goalPreviewStr75 ? Math.max(rawWeightKg, 81.0) : rawWeightKg;
  const effectiveBodyFatPct = state.goalPreviewStr75
    ? Math.min(rawBodyFatPct, 12.5)
    : rawBodyFatPct;

  const weight_mass = weightKgToMorphValue(effectiveWeightKg, heightCm);
  const body_fat = bodyFatPctToMorphValue(effectiveBodyFatPct);

  const muscleLoads = {
    muscle_chest: 0,
    muscle_back: 0,
    muscle_shoulders: 0,
    muscle_arms: 0,
    muscle_core: 0,
    muscle_legs: 0,
  };
  const muscleSessionHits = {
    muscle_chest: 0,
    muscle_back: 0,
    muscle_shoulders: 0,
    muscle_arms: 0,
    muscle_core: 0,
    muscle_legs: 0,
  };

  // 1. Structured workout history
  const workouts = Array.isArray(state.workoutHistory) ? state.workoutHistory : [];
  for (const session of workouts) {
    const text = `${session.programId} ${session.programTitle} ${session.plannedSummary} ${session.actualSummary} ${session.proofText}`;
    const minutesFactor = Math.max(0.5, Math.min(1.6, (session.actualMinutes || 25) / 30));
    const feelingFactor = FEELING_LOAD_WEIGHT[session.feeling] ?? 1.0;
    const sessionScore = 0.08 * minutesFactor * feelingFactor;

    let matchedAny = false;
    (Object.keys(MUSCLE_PATTERNS) as Array<keyof typeof MUSCLE_PATTERNS>).forEach((key) => {
      if (MUSCLE_PATTERNS[key].test(text)) {
        muscleLoads[key] += sessionScore;
        muscleSessionHits[key] += 1;
        matchedAny = true;
      }
    });

    if (!matchedAny) {
      muscleLoads.muscle_core += sessionScore * 0.5;
      muscleLoads.muscle_legs += sessionScore * 0.5;
    }
  }

  // 2. Completed quests (physical categories)
  const quests = Array.isArray(state.quests) ? state.quests : [];
  let physicalQuestCompletions = 0;
  for (const q of quests) {
    const count = Math.max(0, Number(q.completedCount) || 0);
    if (count === 0) continue;
    if (
      q.category === 'strength_workout' ||
      q.category === 'road_3km' ||
      q.category === 'yoga_stretch'
    ) {
      physicalQuestCompletions += count;
      const text = `${q.title} ${q.subtitle} ${q.tag}`;
      const capped = Math.min(12, count) * 0.035;
      (Object.keys(MUSCLE_PATTERNS) as Array<keyof typeof MUSCLE_PATTERNS>).forEach((key) => {
        if (MUSCLE_PATTERNS[key].test(text)) {
          muscleLoads[key] += capped;
          muscleSessionHits[key] += count;
        }
      });
    }
  }

  // 3. Quick actions (positive recovery_body / strength / road_3km / yoga)
  const quickLog = Array.isArray(state.quickActionLog) ? state.quickActionLog : [];
  let physicalQuickCount = 0;
  for (const qa of quickLog) {
    if (qa.polarity !== 'positive') continue;
    if (
      qa.category === 'strength_workout' ||
      qa.category === 'road_3km' ||
      qa.category === 'yoga_stretch'
    ) {
      physicalQuickCount += 1;
      const text = `${qa.title} ${qa.note ?? ''}`;
      (Object.keys(MUSCLE_PATTERNS) as Array<keyof typeof MUSCLE_PATTERNS>).forEach((key) => {
        if (MUSCLE_PATTERNS[key].test(text)) {
          muscleLoads[key] += 0.03;
          muscleSessionHits[key] += 1;
        }
      });
    }
  }

  // 4. Benchmarks (pullups, pushups, squats60s) + today's walking minutes
  const pullups = Math.max(0, state.benchmarks?.pullups ?? 0);
  const pullupsGoal = Math.max(1, state.benchmarks?.pullupsGoal ?? 5);
  const pushups = Math.max(0, state.benchmarks?.pushups ?? 8);
  const squats60s = Math.max(0, state.benchmarks?.squats60s ?? 25);
  const walkingMinutes = Math.max(0, state.todayWalkingMinutes ?? 0);

  const pullupsProgress = clamp01(pullups / Math.max(5, pullupsGoal));
  const pushupsProgress = clamp01((pushups - 8) / 32);
  const squatsProgress = clamp01((squats60s - 25) / 35);
  const walkProgress = clamp01(walkingMinutes / 90);

  // 5. Physical stats progression above Point A (strength 28, endurance 32, flexibility 34)
  const strStat = state.goalPreviewStr75 ? 75 : (state.baseStats?.strength ?? 28);
  const endStat = state.goalPreviewStr75 ? 72 : (state.baseStats?.endurance ?? 32);
  const flexStat = state.goalPreviewStr75 ? 64 : (state.baseStats?.flexibility ?? 34);

  const strProgress = clamp01((strStat - 28) / 47);
  const endProgress = clamp01((endStat - 32) / 45);
  const flexProgress = clamp01((flexStat - 34) / 40);

  // Optional body tape measurements gentle refinement
  const chestTapeBonus =
    typeof state.owner.chestCm === 'number' && state.owner.chestCm > 85
      ? clamp01((state.owner.chestCm - 94) / 20) * 0.25
      : 0;
  const armTapeBonus =
    typeof state.owner.armCm === 'number' && state.owner.armCm > 25
      ? clamp01((state.owner.armCm - 32) / 10) * 0.25
      : 0;

  const sessionProgress = clamp01((workouts.length + physicalQuestCompletions * 0.5 + physicalQuickCount * 0.25) / 20);
  const benchmarkComposite = pullupsProgress * 0.45 + pushupsProgress * 0.3 + squatsProgress * 0.25;

  const training_progress = Number(
    clamp01(
      state.goalPreviewStr75
        ? Math.max(0.78, strProgress * 0.5 + sessionProgress * 0.25 + benchmarkComposite * 0.25)
        : strProgress * 0.38 +
            endProgress * 0.14 +
            sessionProgress * 0.26 +
            benchmarkComposite * 0.22
    ).toFixed(3)
  );

  const goalMuscleFloor = state.goalPreviewStr75 ? 0.72 : 0;

  const muscle_chest = Number(
    clamp01(
      Math.max(
        goalMuscleFloor,
        0.08 + muscleLoads.muscle_chest + pushupsProgress * 0.42 + strProgress * 0.24 + chestTapeBonus
      )
    ).toFixed(3)
  );

  const muscle_back = Number(
    clamp01(
      Math.max(
        goalMuscleFloor,
        0.08 + muscleLoads.muscle_back + pullupsProgress * 0.48 + strProgress * 0.25
      )
    ).toFixed(3)
  );

  const muscle_shoulders = Number(
    clamp01(
      Math.max(
        goalMuscleFloor * 0.95,
        0.08 +
          muscleLoads.muscle_shoulders +
          pushupsProgress * 0.25 +
          pullupsProgress * 0.2 +
          strProgress * 0.24
      )
    ).toFixed(3)
  );

  const muscle_arms = Number(
    clamp01(
      Math.max(
        goalMuscleFloor,
        0.08 +
          muscleLoads.muscle_arms +
          pullupsProgress * 0.32 +
          pushupsProgress * 0.22 +
          strProgress * 0.22 +
          armTapeBonus
      )
    ).toFixed(3)
  );

  const muscle_core = Number(
    clamp01(
      Math.max(
        goalMuscleFloor * 0.9,
        0.1 +
          muscleLoads.muscle_core +
          pullupsProgress * 0.2 +
          flexProgress * 0.22 +
          endProgress * 0.18 +
          (1 - body_fat) * 0.12
      )
    ).toFixed(3)
  );

  const muscle_legs = Number(
    clamp01(
      Math.max(
        goalMuscleFloor * 0.95,
        0.1 +
          muscleLoads.muscle_legs +
          squatsProgress * 0.42 +
          endProgress * 0.26 +
          walkProgress * 0.12
      )
    ).toFixed(3)
  );

  return {
    morphs: {
      weight_mass,
      body_fat,
      training_progress,
      muscle_chest,
      muscle_back,
      muscle_shoulders,
      muscle_arms,
      muscle_core,
      muscle_legs,
    },
    effectiveWeightKg,
    effectiveBodyFatPct,
    workoutSessionsCount: workouts.length,
    muscleSessionHits,
  };
}

export function resolveEffectiveAvatarMorphs(
  state: PlayerState,
  settings: Avatar3DSettings
): {
  tracker: TrackerMorphComputation;
  activeMorphs: Avatar3DMorphValues;
  displayWeightKg: number;
  displayBodyFatPct: number;
} {
  const tracker = computeTrackerAvatarMorphs(state);
  if (settings.controlMode !== 'manual') {
    return {
      tracker,
      activeMorphs: tracker.morphs,
      displayWeightKg: tracker.effectiveWeightKg,
      displayBodyFatPct: tracker.effectiveBodyFatPct,
    };
  }

  const heightCm = state.owner.heightCm || 183;
  const displayWeightKg = settings.previewWeightKg ?? tracker.effectiveWeightKg;
  const displayBodyFatPct = settings.previewBodyFatPct ?? tracker.effectiveBodyFatPct;
  const overrides = settings.manualMorphs ?? {};

  const activeMorphs: Avatar3DMorphValues = {
    weight_mass:
      overrides.weight_mass !== undefined
        ? clamp01(overrides.weight_mass)
        : weightKgToMorphValue(displayWeightKg, heightCm),
    body_fat:
      overrides.body_fat !== undefined
        ? clamp01(overrides.body_fat)
        : bodyFatPctToMorphValue(displayBodyFatPct),
    training_progress:
      overrides.training_progress !== undefined
        ? clamp01(overrides.training_progress)
        : tracker.morphs.training_progress,
    muscle_chest:
      overrides.muscle_chest !== undefined
        ? clamp01(overrides.muscle_chest)
        : tracker.morphs.muscle_chest,
    muscle_back:
      overrides.muscle_back !== undefined
        ? clamp01(overrides.muscle_back)
        : tracker.morphs.muscle_back,
    muscle_shoulders:
      overrides.muscle_shoulders !== undefined
        ? clamp01(overrides.muscle_shoulders)
        : tracker.morphs.muscle_shoulders,
    muscle_arms:
      overrides.muscle_arms !== undefined
        ? clamp01(overrides.muscle_arms)
        : tracker.morphs.muscle_arms,
    muscle_core:
      overrides.muscle_core !== undefined
        ? clamp01(overrides.muscle_core)
        : tracker.morphs.muscle_core,
    muscle_legs:
      overrides.muscle_legs !== undefined
        ? clamp01(overrides.muscle_legs)
        : tracker.morphs.muscle_legs,
  };

  return {
    tracker,
    activeMorphs,
    displayWeightKg,
    displayBodyFatPct,
  };
}

export interface AvatarEngineTelemetry {
  level: number;
  gateBlocked: boolean;
  overflowXp: number;
  missingGatesCount: number;
  contourMode: SystemContourMode;
  contourLabel: string;
  contourSummary: string;
  effectiveHp: number;
  effectiveMana: number;
  effectiveSpirit: number;
  bodyTrainingMult: number;
  bodyHighStrainRestricted: boolean;
  isStabilizing: boolean;
  synergyRampFactor: 0 | 0.5 | 1;
  recoveryStepsDone: number | null;
  stageBorderClass: string;
  badgeToneClass: string;
}

/**
 * Derives live visual contour telemetry for the 3D Avatar tab strictly from real engine math
 * (evaluateSystemCascade + getLevelInfo + 3-step Recovery Quest) — zero decorative drift.
 */
export function computeAvatarEngineTelemetry(state: PlayerState): AvatarEngineTelemetry {
  const cascade = evaluateSystemCascade(state);
  const levelInfo = getLevelInfo(state.totalXp, state);
  const bodyEffect = cascade.getCategoryEffect('strength_workout', 1.5);
  const activeRelapse = state.relapseControl?.history?.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  const recoveryStepsDone = activeRelapse
    ? getRecoveryQuestProgressSummary(activeRelapse).completedSteps
    : null;

  const stageBorderClass =
    cascade.contourMode === 'relapse_lock'
      ? 'ring-1 ring-rose-500/55'
      : cascade.contourMode === 'plan_b_blackout'
        ? 'ring-1 ring-amber-400/55'
        : cascade.contourMode === 'sleep_deprived'
          ? 'ring-1 ring-[#B85A1E]/70'
          : cascade.isStabilizing
            ? 'ring-1 ring-amber-300/45'
            : levelInfo.gateBlocked
              ? 'ring-1 ring-[#E6B566]/60'
              : '';

  const badgeToneClass =
    cascade.contourMode === 'relapse_lock'
      ? 'bg-rose-950/60 border-rose-500/50 text-rose-200'
      : cascade.contourMode === 'plan_b_blackout'
        ? 'bg-amber-950/60 border-amber-500/50 text-amber-200'
        : cascade.contourMode === 'sleep_deprived'
          ? 'bg-[#B85A1E]/25 border-[#B85A1E] text-[#F4EFE6]'
          : cascade.isStabilizing
            ? 'bg-amber-950/45 border-amber-400/45 text-amber-100'
            : 'bg-emerald-950/50 border-emerald-500/45 text-emerald-200';

  return {
    level: levelInfo.level,
    gateBlocked: levelInfo.gateBlocked,
    overflowXp: levelInfo.overflowXp,
    missingGatesCount: levelInfo.nextLevelGate?.missingRequirements.length ?? 0,
    contourMode: cascade.contourMode,
    contourLabel: cascade.contourLabel,
    contourSummary: cascade.contourSummary,
    effectiveHp: cascade.effectiveHp,
    effectiveMana: cascade.effectiveMana,
    effectiveSpirit: cascade.effectiveSpirit,
    bodyTrainingMult: bodyEffect.multiplier,
    bodyHighStrainRestricted: bodyEffect.highStrainRestricted,
    isStabilizing: cascade.isStabilizing,
    synergyRampFactor: cascade.synergyRampFactor,
    recoveryStepsDone,
    stageBorderClass,
    badgeToneClass,
  };
}
