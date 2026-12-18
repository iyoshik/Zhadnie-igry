export type StatKey =
  | 'strength'
  | 'flexibility'
  | 'endurance'
  | 'intelligence'
  | 'focus'
  | 'discipline'
  | 'resilience'
  | 'charisma'
  | 'mastery';

export type ActionCategory =
  | 'strength_workout'
  | 'road_3km'
  | 'yoga_stretch'
  | 'meditation_thoughts'
  | 'english'
  | 'sales_finance'
  | 'youtube';

export type TabId =
  | 'day_season'
  | 'habits_streaks'
  | 'tree_stats'
  | 'inventory'
  | 'profession_books'
  | 'trainer_food'
  | 'finance'
  | 'goals_lore'
  | 'ai_hq'
  | 'flow_studio'
  | 'avatar_3d';

export type AiAdvisorRole = 'scenarist' | 'copywriter' | 'assistant' | 'researcher';

export type ItemRarity = 'gray' | 'green' | 'blue' | 'purple' | 'gold';

export type AvatarMode = 'starter' | 'equipped';

export type AvatarViewMode = 'classic_avatar' | 'progress_photo' | 'equipped_photo';

export type MoodState = 'elevated' | 'focused' | 'tired' | 'overloaded';

export type WorkoutFeeling = 'easy' | 'solid' | 'hard' | 'exhausted';

export type RelapseCategory =
  | 'distractions'
  | 'gambling'
  | 'substances'
  | 'sleep_routine'
  | 'other';

export interface StatMap {
  strength: number;
  flexibility: number;
  endurance: number;
  intelligence: number;
  focus: number;
  discipline: number;
  resilience: number;
  charisma: number;
  mastery: number;
}

export interface PersonalBeacon {
  id: string;
  horizon: string;
  title: string;
  detail: string;
}

export interface PersonalProfile {
  pointASummary: string;
  focusMission: string;
  constraints: string[];
  priorities: string[];
  interests: string[];
  beacons: PersonalBeacon[];
}

export interface RelapseRecoveryStepState {
  completed: boolean;
  proofText?: string;
  completedAt?: string;
  isoDate?: string;
}

export interface RelapseRecoveryAnchorStepState {
  targetDays: number;
  completedDates: string[]; // unique YYYY-MM-DD calendar days
  proofsByDate: Record<string, string>;
  completed: boolean;
  completedAt?: string;
}

export interface RelapseRecoveryQuestProgress {
  step1DigitalSilenceSleep: RelapseRecoveryStepState;
  step2RootCausePhysical: RelapseRecoveryStepState;
  step3AnchorStreak: RelapseRecoveryAnchorStepState;
}

export interface RelapseRecord {
  id: string;
  timestamp: string;
  isoDate: string;
  category: RelapseCategory;
  categoryLabel: string;
  whatHappened: string;
  whatLost: string;
  recoveryQuest: string;
  resolved: boolean;
  resolvedAt?: string;
  recoveryProof?: string;
  recoveryProgress?: RelapseRecoveryQuestProgress;
}

export interface RelapseControlState {
  debuffActive: boolean;
  penaltyMultiplier: number; // 0.75 when active
  activeRelapseId: string | null;
  cleanDaysStreak: number;
  lastCleanDayDate: string | null;
  totalRelapsesCount: number;
  history: RelapseRecord[];
}

export interface Quest {
  id: string;
  title: string;
  subtitle: string;
  category: ActionCategory;
  baseXp: number;
  completedCount: number;
  completedToday: boolean;
  isDaily: boolean;
  tag: string;
}

export interface ThoughtEntry {
  id: string;
  timestamp: string;
  mood: MoodState;
  text: string;
  xpEarned: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  rarity: ItemRarity;
  colorName: string;
  colorHex: string;
  description: string;
  owned: boolean;
  equipped: boolean;
  bonuses: Partial<StatMap>;
  photoDataUrl?: string;
}

export interface ProfessionSkill {
  id: string;
  name: string;
  level: number;
  xp: number;
  maxXp: number;
  description: string;
  category: ActionCategory;
}

export type BookStatus = 'not_started' | 'summary' | 'in_progress' | 'completed';

export interface BookItem {
  id: string;
  title: string;
  author: string;
  kind: 'book' | 'article';
  status: BookStatus;
  progress: number; // 0 to 100
  completed: boolean;
  bonuses: Partial<StatMap>;
  takeaway: string;
}

export interface FoodEntry {
  id: string;
  timestamp: string;
  isoDate?: string;
  recordedAt?: string; // ISO timestamp of exact fixation moment
  name: string;
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  isEstimated?: boolean;
  coachNote?: string;
  photoDataUrl?: string;
}

export interface DebtItem {
  id: string;
  creditor: string;
  total: number;
  remaining: number;
}

export interface SavingsFund {
  id: string;
  name: string;
  saved: number;
  target: number;
  currency: 'UAH' | 'USD';
}

export interface FinanceQuest {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  baseXp: number;
}

export type QuickActionDomain =
  | 'home_order'
  | 'recovery_body'
  | 'work_study_content'
  | 'proof_artifacts'
  | 'distractions_habits';

export type QuickActionPolarity = 'positive' | 'negative';

export interface ResourceDeltas {
  hp?: number;
  mana?: number;
  spirit?: number;
}

export interface QuickActionRecord {
  id: string;
  timestamp: string;
  isoDate: string;
  presetId: string;
  actionKey: string;
  title: string;
  note?: string;
  domain: QuickActionDomain;
  domainLabel: string;
  polarity: QuickActionPolarity;
  category: ActionCategory;
  manualOverride: boolean;
  classificationReason: string;
  xpDelta: number;
  statDeltas: Partial<Record<StatKey, number>>;
  resourceDeltas: ResourceDeltas;
  buffDebuffLabel: string;
  actionStreak: number;
  repeatTodayCount: number;
  antiFarmMultiplier: number;
  causalFormula: string;
  artifactUrl?: string;
}

export type ProofTierId =
  | 'text_note'
  | 'log_timer'
  | 'photo_screen'
  | 'link_artifact'
  | 'video_voice_verified';

export interface EventLogEntry {
  id: string;
  timestamp: string;
  isoDate?: string;
  recordedAt?: string;
  actionKey?: string;
  semanticActionTag?: string;
  reversesEventId?: string;
  isReversal?: boolean;
  title: string;
  detail: string;
  proofText?: string;
  proofTier?: ProofTierId;
  proofTierMultiplier?: number;
  artifactUrl?: string;
  artifactLabel?: string;
  formula?: string;
  classificationLabel?: string;
  xpDelta?: number;
  statDeltas?: Partial<Record<StatKey, number>>;
  resourceDeltas?: ResourceDeltas;
  type:
    | 'quest'
    | 'pillar_completion'
    | 'quick_action'
    | 'stat'
    | 'item'
    | 'food'
    | 'finance'
    | 'thought'
    | 'relapse'
    | 'recovery'
    | 'adjustment'
    | 'system';
}

export interface XpParticle {
  id: string;
  x: number;
  y: number;
  text: string;
  subtext?: string;
  tone: 'gold' | 'emerald' | 'sky' | 'boss';
}

export type StrengthExerciseType = 'pushups' | 'squats' | 'pullups';

export interface AutoDifficultyResult {
  c: number;
  tierLabel: string;
  factSummary: string;
  isRecord?: boolean;
}

export interface WeightMeasurement {
  id: string;
  date: string;
  weightKg: number;
  caloriesLogged?: number;
  note?: string;
  photoDataUrl?: string;
}

export interface WorkoutExercisePlan {
  id: string;
  name: string;
  targetSets: string;
  targetReps: string;
  equipment: string;
  note?: string;
}

export interface WorkoutProgramDay {
  id: string;
  title: string;
  gear: string;
  category: ActionCategory;
  baseXp: number;
  exercises: WorkoutExercisePlan[];
}

export type ActionProofMediaType = 'video_note' | 'video' | 'photo' | 'link';

export interface WorkoutSetConfirmation {
  id: string;
  dateKey: string; // YYYY-MM-DD
  programId: string;
  exerciseId: string;
  setIndex: number; // 1-based (#set1, #set2, #set3...)
  timestamp: string; // ISO timestamp
  proofType: ActionProofMediaType;
  proofRef: string;
  hashtag: string;
  source?: 'telegram' | 'manual_artifact';
}

export interface ActionProofConfirmation {
  id: string;
  dateKey: string; // YYYY-MM-DD
  targetType: 'pillar' | 'main_step' | 'quest' | 'youtube' | 'script_draft' | 'blackout';
  targetId: string;
  timestamp: string; // ISO timestamp
  proofType: ActionProofMediaType;
  proofRef: string;
  hashtag: string;
  source?: 'telegram' | 'manual_artifact';
}

export interface ActiveWorkoutSession {
  programId: string;
  programTitle: string;
  startedAt: string; // ISO timestamp
  dateKey: string; // YYYY-MM-DD
}

export interface WorkoutSessionRecord {
  id: string;
  timestamp: string;
  isoDate: string;
  programId: string;
  programTitle: string;
  plannedSummary: string;
  actualSummary: string;
  actualMinutes: number;
  missedDetails: string;
  feeling: WorkoutFeeling;
  proofText: string;
  coachRecommendation: string;
  xpEarned: number;
}

export interface ActionOutcomeCard {
  id: string;
  timestamp: string;
  kind: 'quest' | 'workout' | 'relapse' | 'recovery' | 'finance' | 'stat' | 'quick_action';
  title: string;
  factSummary: string;
  proofText: string;
  xpDelta: number;
  multiplierText?: string;
  statDeltas?: Partial<Record<StatKey, number>>;
  resourceDeltas?: ResourceDeltas;
  formulaText?: string;
  proofTierLabel?: string;
  highlightText?: string;
  artifactUrl?: string;
  beforeAfter?: { label: string; before: string; after: string }[];
}

export interface SleepLogEntry {
  bedtime: string; // HH:MM
  wakeTime: string; // HH:MM
  hours: number; // rounded to 0.1h
  recordedAt?: string; // ISO timestamp of exact fixation moment
}

export interface AiHqFavoriteItem {
  id: string;
  role: AiAdvisorRole;
  promptPreview: string;
  text: string;
  isoDate: string; // YYYY-MM-DD
  recordedAt: string; // ISO timestamp
}

export interface GoalArtifact {
  id: string;
  url: string;
  title: string;
  pillarId?: string;
  goalRef?: string;
  dateKey: string;
  timestamp: string;
}

export type HabitBranch =
  | 'finance_ai'
  | 'body_regime'
  | 'youtube'
  | 'focus_english_antirelapse';

export type HabitStatus = 'active' | 'maintenance' | 'archived';

export interface HabitItem {
  id: string;
  title: string;
  description: string;
  branch: HabitBranch;
  category: ActionCategory;
  targetStats: StatKey[];
  resourceBonus?: ResourceDeltas;
  status: HabitStatus;
  cycleNumber: number;
  cycleStartDate: string; // YYYY-MM-DD
  completedDates: string[]; // unique sorted YYYY-MM-DD in current cycle
  totalCompletedAllTime: number;
  bestStreak: number;
  streakBonusWeeksAwarded: number[]; // milestones 1 (7d), 2 (14d), 3 (21d)
  isCustom?: boolean;
  createdAt: string;
}

export type TaskImportance = 'must_today' | 'important' | 'background';

export interface DeferredTaskItem {
  id: string;
  targetId: string;
  title: string;
  reason: string;
  deferredOnDate: string; // YYYY-MM-DD
  deferUntilDate?: string; // YYYY-MM-DD
  timestamp: string;
}

export interface MediaPermissionsState {
  cameraConfirmed: boolean;
  micConfirmed: boolean;
  cameraConfirmedAt?: string;
  micConfirmedAt?: string;
}

export interface EveningReviewSummary {
  moved: string;
  trigger: string;
  tomorrowStep: string;
  tomorrowDateKey: string;
}

export interface FinanceWeeklyFunnelEntry {
  id: string;
  kind: 'touch' | 'demo';
  text: string;
  time: string;
}

export interface FinanceWeeklyFunnelState {
  weekStart: string;
  touches: number;
  demos: number;
  entries: FinanceWeeklyFunnelEntry[];
}

export type Avatar3DMorphKey =
  | 'weight_mass'
  | 'body_fat'
  | 'training_progress'
  | 'muscle_chest'
  | 'muscle_back'
  | 'muscle_shoulders'
  | 'muscle_arms'
  | 'muscle_core'
  | 'muscle_legs';

export type Avatar3DSourceType = 'asset' | 'local_file' | 'drive';

export type Avatar3DControlMode = 'tracker' | 'manual';

export type Avatar3DMorphValues = Record<Avatar3DMorphKey, number>;

export interface Avatar3DSettings {
  sourceType: Avatar3DSourceType;
  assetPath: string;
  localFileName?: string;
  localFileSize?: number;
  driveFileId?: string;
  driveFileName?: string;
  autoRotate: boolean;
  rotationSpeed: number; // 0 to 2, default 0.55
  controlMode: Avatar3DControlMode;
  previewWeightKg?: number;
  previewBodyFatPct?: number;
  manualMorphs?: Partial<Avatar3DMorphValues>;
  updatedAt?: string;
}

export type FlowPipelineTarget = 'liveportrait_2d' | 'trellis2_3d' | 'stitch_ui' | 'flow_scene';
export type FlowRunStatus = 'draft' | 'in_colab' | 'accepted';

export interface FlowPromptTemplate {
  id: string;
  title: string;
  target: FlowPipelineTarget;
  prompt: string;
  negativePrompt?: string;
  referenceNote?: string;
  updatedAt: string;
  isCustom?: boolean;
}

export interface FlowRunRecord {
  id: string;
  timestamp: string;
  isoDate: string;
  target: FlowPipelineTarget;
  title: string;
  status: FlowRunStatus;
  artifactPathOrUrl?: string;
  notes: string;
}

export interface FlowStudioState {
  customPrompts: FlowPromptTemplate[];
  runs: FlowRunRecord[];
  livePortraitVideoPath?: string;
}

export interface PlayerState {
  version: number;
  owner: {
    name: string;
    age: number;
    startDate: string;
    heightCm: number;
    weightKg: number;
    bodyFatPct?: number;
    chestCm?: number;
    waistCm?: number;
    armCm?: number;
    sleepHours: number;
    sleepWindow: string;
    blackoutMode: boolean;
  };
  personalProfile: PersonalProfile;
  relapseControl: RelapseControlState;
  avatarMode: AvatarMode;
  avatarViewMode: AvatarViewMode;
  activeEquippedItemId?: string | null;
  recordingMode: boolean;
  goalPreviewStr75: boolean;
  soundEnabled: boolean;
  lastAutoDifficulty: {
    factSummary: string;
    c: number;
    tierLabel: string;
    category: ActionCategory;
    formulaText?: string;
  };
  todayWalkingMinutes: number;
  moraleBoostActive: boolean;
  streakDays: number;
  totalXp: number;
  resources: {
    hp: number;
    mana: number;
    spirit: number;
  };
  baseStats: StatMap;
  todayCategoryCounts: Record<ActionCategory, number>;
  lastActiveDate: string;
  benchmarks: {
    pullups: number;
    pullupsGoal: number;
    pushups: number;
    squats60s: number;
  };
  weightHistory: WeightMeasurement[];
  workoutProgram: WorkoutProgramDay[];
  workoutHistory: WorkoutSessionRecord[];
  activeWorkoutSession?: ActiveWorkoutSession | null;
  workoutSetConfirmations?: WorkoutSetConfirmation[];
  actionProofConfirmations?: ActionProofConfirmation[];
  lastOutcomeCard: ActionOutcomeCard | null;
  quests: Quest[];
  thoughts: ThoughtEntry[];
  inventory: InventoryItem[];
  profession: {
    title: string;
    rank: string;
    skills: ProfessionSkill[];
  };
  books: BookItem[];
  foodLog: FoodEntry[];
  finance: {
    cashUah: number;
    monthlyIncomeUsd: number;
    monthlyIncomeGoalUsd: number;
    debts: DebtItem[];
    funds: SavingsFund[];
    quests: FinanceQuest[];
  };
  youtube: {
    channelName: string;
    subscribers: number;
    subscribersGoal: number;
    watchHours: number;
    watchHoursGoal: number;
    deadline: string;
  };
  eventLog: EventLogEntry[];
  dailyPillarsByDate?: Record<string, Record<string, boolean>>;
  dailyRecordedAtByDate?: Record<string, string>;
  mainStepByDate?: Record<
    string,
    { text: string; completed: boolean; artifactUrl?: string; recordedAt?: string }
  >;
  customPillarTasks?: Record<string, string>;
  pillarVariantsByDate?: Record<string, Record<string, number>>;
  pillarMicroModeByDate?: Record<string, Record<string, boolean>>;
  pillarArtifactsByDate?: Record<string, Record<string, string>>;
  goalArtifacts?: GoalArtifact[];
  sleepByDate?: Record<string, number>;
  sleepLogByDate?: Record<string, SleepLogEntry>;
  sleepManuallySetAt?: string;
  dec1SleepAndFoodApplied?: boolean;
  booksHonestResetDone?: boolean;
  quickActionLog?: QuickActionRecord[];
  quickActionStreaks?: Record<string, { count: number; lastDate: string }>;
  quickActionTodayCounts?: Record<string, { date: string; count: number }>;
  eveningReviewByDate?: Record<string, EveningReviewSummary>;
  financeWeeklyFunnel?: FinanceWeeklyFunnelState;
  habits?: HabitItem[];
  habitComboClaims?: Record<string, string>;
  habitComboPriorityOrder?: string[];
  taskImportanceById?: Record<string, TaskImportance>;
  deferredItems?: DeferredTaskItem[];
  mediaPermissions?: MediaPermissionsState;
  aiHqFavorites?: AiHqFavoriteItem[];
  flowStudio?: FlowStudioState;
  avatar3d?: Avatar3DSettings;
  schemaVersion?: number;
  quarantine?: QuarantineRecord[];
  lastSavedAt: string;
}

export interface DriveAutoSyncInfo {
  confirmedInSession: boolean;
  initialSyncComplete?: boolean;
  status: 'idle' | 'checking' | 'syncing' | 'synced' | 'error' | 'needs_reauth';
  lastSyncedAt?: string;
  errorMessage?: string;
}

export type QuarantineCategory =
  | 'corrupted_storage'
  | 'incompatible_schema'
  | 'duplicate_record'
  | 'invalid_record';

export interface QuarantineRecord {
  id: string;
  recordedAt: string;
  source: string;
  category: QuarantineCategory;
  reason: string;
  rawPayload: string;
  externalId?: string;
}
