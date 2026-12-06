import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Box,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  Video,
  Workflow,
} from 'lucide-react';
import type {
  FlowPipelineTarget,
  FlowPromptTemplate,
  FlowRunRecord,
  FlowRunStatus,
  FlowStudioState,
  PlayerState,
} from '../../types/rpg';
import { soundEngine } from '../../utils/sound';

interface FlowStudioTabProps {
  state: PlayerState;
  onSaveFlowPrompt: (payload: {
    title: string;
    target: FlowPipelineTarget;
    prompt: string;
    negativePrompt?: string;
    referenceNote?: string;
  }) => void;
  onDeleteFlowPrompt: (promptId: string) => void;
  onAddFlowRun: (payload: {
    title: string;
    target: FlowPipelineTarget;
    status: FlowRunStatus;
    artifactPathOrUrl?: string;
    notes: string;
  }) => void;
  onCycleFlowRunStatus: (runId: string) => void;
  onDeleteFlowRun: (runId: string) => void;
  onSetLivePortraitVideoPath: (path: string) => void;
}

const TARGET_META: Record<
  FlowPipelineTarget,
  { label: string; short: string; badgeClass: string }
> = {
  liveportrait_2d: {
    label: 'LivePortrait 2D',
    short: '2D-Оживление',
    badgeClass: 'bg-[#143528] border-[#34D399]/55 text-[#34D399]',
  },
  trellis2_3d: {
    label: 'TRELLIS.2 (.glb)',
    short: '3D GPU',
    badgeClass: 'bg-[#143528] border-[#E6B566]/65 text-[#E6B566]',
  },
  stitch_ui: {
    label: 'Stitch UI',
    short: 'Интерфейс',
    badgeClass: 'bg-[#143528] border-[#C88A3B]/65 text-[#F4EFE6]',
  },
  flow_scene: {
    label: 'Flow Сцена / Видео',
    short: 'Flow',
    badgeClass: 'bg-[#B85A1E]/25 border-[#B85A1E] text-[#F4EFE6]',
  },
};

const STATUS_META: Record<FlowRunStatus, { label: string; className: string }> = {
  draft: {
    label: 'Черновик',
    className: 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]',
  },
  in_colab: {
    label: 'В Colab / Flow',
    className: 'bg-[#B85A1E]/25 border-[#E6B566]/70 text-[#E6B566]',
  },
  accepted: {
    label: 'Принято в проект',
    className: 'bg-[#143528] border-[#34D399]/70 text-[#34D399]',
  },
};

const CANONICAL_PROMPTS: FlowPromptTemplate[] = [
  {
    id: 'builtin_hero_2d',
    title: 'Каноничный 2D-герой (Хаб · Stitch Emerald-Bronze)',
    target: 'stitch_ui',
    prompt:
      'Stylized painterly Art-Deco MMORPG hero portrait, lean 30s European man with short dark hair, distinctive curled dark mustache and neat short beard, wearing a dark olive-green utility jacket with rolled sleeves over dark t-shirt, strictly ONE dark tattoo on top of right forearm only, clean left arm, calm confident standing stance in a grand dark-emerald #081711 and antique bronze #C88A3B architectural hall, warm terracotta rim light #B85A1E, full body centered with dark headroom above, no pedestal, no text, no watermark.',
    negativePrompt:
      'pedestal, podium, sci-fi box, neon blue, slate gray, tattoo on left arm, multiple tattoos, text, watermark, blurry',
    referenceNote: 'Референс: public/hero-stage-emerald.webp · Палитра #081711 / #0E291E / #C88A3B / #E6B566',
    updatedAt: 'Канон Stitch',
  },
  {
    id: 'builtin_liveportrait',
    title: 'LivePortrait · Спокойный цикл дыхания, моргания и взгляда',
    target: 'liveportrait_2d',
    prompt:
      'python /content/LivePortrait/inference.py -s /content/Zhadnie-igry/public/hero-stage-emerald.jpg -d /content/LivePortrait/assets/examples/driving/d0.mp4 -o /content/liveportrait_out --flag_relative_motion --flag_pasteback --driving_multiplier 0.45',
    referenceNote:
      'После прогона перекодировать в public/hero-idle-liveportrait.webm (720p, 24fps, без звука) — секция 5 блокнота Colab.',
    updatedAt: 'Colab GPU T4/L4',
  },
  {
    id: 'builtin_trellis2',
    title: 'TRELLIS.2-4B · Реконструкция 3D-аватара .glb из референса',
    target: 'trellis2_3d',
    prompt:
      "from trellis2.pipelines import Trellis2ImageTo3DPipeline; pipe = Trellis2ImageTo3DPipeline.from_pretrained('microsoft/TRELLIS.2-4B').cuda(); mesh = pipe.run(Image.open('public/hero-stage-emerald.jpg'))[0]",
    referenceNote:
      'Экспорт в public/models/yoshik_avatar.trellis2.glb + проверка бинарной сигнатуры glTF + сжатие gltf-transform Draco/WebP (секция 6 Colab).',
    updatedAt: 'Colab GPU L4/A100',
  },
  {
    id: 'builtin_flow_scene',
    title: 'Flow · Короткая документальная заставка «Усатый ЖИФ» (9:16)',
    target: 'flow_scene',
    prompt:
      'Subtle slow camera push-in inside a quiet dark-emerald #081711 cathedral hall with antique bronze #C88A3B arches and drifting golden dust particles, lean man with curled dark mustache in dark olive utility jacket (single tattoo on top of right forearm only), steady calm breathing, natural blink, warm bronze rim lighting, realistic documentary mood, no theatrical effects, no text.',
    negativePrompt: 'flashy particles, anime, neon cyan, fast camera cuts, extra tattoos, text overlays',
    referenceNote: 'Для Google Flow / Veo с референсом public/hero-stage-emerald.jpg (вертикаль 9:16).',
    updatedAt: 'Flow 9:16',
  },
];

const REPO_CARDS = [
  {
    id: 'liveportrait',
    title: 'KlingAIResearch / LivePortrait',
    url: 'https://github.com/KlingAIResearch/LivePortrait',
    badge: '2D-портрет · Мимика и взгляд',
    summary:
      'Оживление 2D-персонажа по шаблону движения: естественное моргание, дыхание и микродвижение головы без потери черт и татуировки.',
    colabSection: 'Секция 5 в colab/zhadnie_igry_asset_studio.ipynb',
    command:
      'git clone --depth 1 https://github.com/KlingAIResearch/LivePortrait.git /content/LivePortrait',
  },
  {
    id: 'trellis2',
    title: 'microsoft / TRELLIS.2 (TRELLIS.2-4B)',
    url: 'https://github.com/microsoft/TRELLIS.2',
    badge: 'Image → 3D .glb + PBR',
    summary:
      'Реконструкция 3D-аватара и текстур из изображения в бинарный .glb на GPU Colab, если нужно пересобрать или починить yoshik_avatar.glb.',
    colabSection: 'Секция 6 в colab/zhadnie_igry_asset_studio.ipynb',
    command:
      'git clone --recursive https://github.com/microsoft/TRELLIS.2.git /content/TRELLIS.2',
  },
];

export const FlowStudioTab: React.FC<FlowStudioTabProps> = ({
  state,
  onSaveFlowPrompt,
  onDeleteFlowPrompt,
  onAddFlowRun,
  onCycleFlowRunStatus,
  onDeleteFlowRun,
  onSetLivePortraitVideoPath,
}) => {
  const flowState: FlowStudioState = state.flowStudio ?? {
    customPrompts: [],
    runs: [],
    livePortraitVideoPath: '',
  };

  const [targetFilter, setTargetFilter] = useState<'all' | FlowPipelineTarget>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add custom prompt state
  const [showPromptForm, setShowPromptForm] = useState(false);
  const [promptTitle, setPromptTitle] = useState('');
  const [promptTarget, setPromptTarget] = useState<FlowPipelineTarget>('flow_scene');
  const [promptText, setPromptText] = useState('');
  const [promptNeg, setPromptNeg] = useState('');
  const [promptRefNote, setPromptRefNote] = useState('');

  // Add Flow run result state
  const [runTitle, setRunTitle] = useState('');
  const [runTarget, setRunTarget] = useState<FlowPipelineTarget>('liveportrait_2d');
  const [runStatus, setRunStatus] = useState<FlowRunStatus>('in_colab');
  const [runArtifact, setRunArtifact] = useState('');
  const [runNotes, setRunNotes] = useState('');

  // Optional LivePortrait video path binding for 2D Hub
  const [videoPathInput, setVideoPathInput] = useState(flowState.livePortraitVideoPath ?? '');

  const allPrompts = useMemo(
    () => [...flowState.customPrompts, ...CANONICAL_PROMPTS],
    [flowState.customPrompts]
  );

  const visiblePrompts = useMemo(
    () =>
      targetFilter === 'all'
        ? allPrompts
        : allPrompts.filter((p) => p.target === targetFilter),
    [allPrompts, targetFilter]
  );

  const handleCopy = (id: string, text: string) => {
    soundEngine.playClick();
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === id ? null : curr));
    }, 1800);
  };

  const handleSubmitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptTitle.trim() || !promptText.trim()) return;
    soundEngine.playXpGain();
    onSaveFlowPrompt({
      title: promptTitle.trim(),
      target: promptTarget,
      prompt: promptText.trim(),
      negativePrompt: promptNeg.trim() || undefined,
      referenceNote: promptRefNote.trim() || undefined,
    });
    setPromptTitle('');
    setPromptText('');
    setPromptNeg('');
    setPromptRefNote('');
    setShowPromptForm(false);
  };

  const handleSubmitRun = (e: React.FormEvent) => {
    e.preventDefault();
    if (!runTitle.trim()) return;
    soundEngine.playXpGain();
    onAddFlowRun({
      title: runTitle.trim(),
      target: runTarget,
      status: runStatus,
      artifactPathOrUrl: runArtifact.trim() || undefined,
      notes: runNotes.trim() || 'Зафиксировано в студии Flow',
    });
    setRunTitle('');
    setRunArtifact('');
    setRunNotes('');
  };

  const acceptedRunsCount = flowState.runs.filter((r) => r.status === 'accepted').length;

  return (
    <div className="space-y-5">
      {/* Header & Stitch Brandbook Swatches */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Workflow className="w-5 h-5 text-[#E6B566] shrink-0" />
              <h2 className="font-display text-2xl font-bold text-[#E6B566] leading-tight">
                Flow · Потоки, Промпты и Colab GPU
              </h2>
            </div>
            <p className="text-xs text-[#CFE2D7]/80 leading-relaxed">
              Единая рабочая доска для вкладок Falkon (Google Colab, Stitch и Flow): готовые GPU-репозитории, промпты под брендбук и фиксация результатов в хранилище RPG OS.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold tabular-nums shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-[#143528] border border-[#C88A3B]/60 text-[#E6B566]">
              Промпты: {allPrompts.length}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#143528] border border-[#34D399]/50 text-[#34D399]">
              Принято: {acceptedRunsCount}/{flowState.runs.length}
            </span>
          </div>
        </div>

        {/* Brandbook Swatches Reference */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-mono tabular-nums">
          {[
            { hex: '#081711', name: 'Изумруд-фон' },
            { hex: '#0E291E', name: 'HUD' },
            { hex: '#C88A3B', name: 'Бронза' },
            { hex: '#E6B566', name: 'Золото' },
            { hex: '#B85A1E', name: 'Терракота' },
            { hex: '#F4EFE6', name: 'Пергамент' },
          ].map((sw) => (
            <button
              key={sw.hex}
              type="button"
              onClick={() => handleCopy(`hex-${sw.hex}`, sw.hex)}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#0B2017] border border-[#5C4018] hover:border-[#E6B566] text-[#CFE2D7] transition-colors"
              title={`Скопировать ${sw.hex}`}
            >
              <span
                className="w-3 h-3 rounded-full border border-[#F4EFE6]/35 shrink-0"
                style={{ backgroundColor: sw.hex }}
              />
              <span>{sw.hex}</span>
              {copiedId === `hex-${sw.hex}` && <Check className="w-3 h-3 text-[#34D399]" />}
            </button>
          ))}
        </div>
      </div>

      {/* Section 1: Verified GPU Repositories for Open Colab Tab in Falkon */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#C88A3B]" />
            GPU-репозитории под открытый Colab (Falkon)
          </h3>
          <span className="text-[11px] font-mono text-[#CFE2D7]/75">
            colab/zhadnie_igry_asset_studio.ipynb
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {REPO_CARDS.map((repo) => (
            <div
              key={repo.id}
              className="rounded-xl bg-[#0B2017]/90 border border-[#C88A3B]/45 p-3.5 space-y-2.5 flex flex-col justify-between"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-display text-lg font-bold text-[#E6B566] hover:text-[#F4EFE6] inline-flex items-center gap-1.5 leading-tight"
                  >
                    <span>{repo.title}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                  <span className="px-2 py-0.5 rounded bg-[#143528] border border-[#5C4018] text-[10.5px] font-semibold text-[#34D399] whitespace-nowrap">
                    {repo.badge}
                  </span>
                </div>
                <p className="text-xs text-[#CFE2D7]/85 leading-relaxed">{repo.summary}</p>
                <div className="text-[11px] text-[#E6B566]/90 font-semibold">
                  {repo.colabSection}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded bg-[#081711] border border-[#5C4018] text-[11px] text-[#CFE2D7]">
                  {repo.command}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(`cmd-${repo.id}`, repo.command)}
                  className="btn-3d-surface min-h-[34px] px-2.5 rounded-md text-xs text-[#E6B566] flex items-center gap-1 shrink-0"
                >
                  {copiedId === `cmd-${repo.id}` ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Копировать</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Quick Transfer Guide for Open Falkon Tabs (Colab / Stitch / Flow) */}
        <div className="rounded-lg bg-[#081711]/90 border border-[#C88A3B]/35 px-3 py-2.5 text-[11.5px] text-[#CFE2D7]/90 leading-relaxed">
          <strong className="text-[#E6B566]">Быстрый перенос из Falkon (Colab / Stitch / Flow):</strong>{' '}
          готовый WebM из <span className="font-mono text-[#34D399]">LivePortrait</span> клади в{' '}
          <span className="font-mono text-[#F4EFE6]">public/hero-idle-liveportrait.webm</span>, а сжатый или пересобранный{' '}
          <span className="font-mono text-[#E6B566]">.glb</span> из <span className="font-mono text-[#E6B566]">TRELLIS.2</span> — в{' '}
          <span className="font-mono text-[#F4EFE6]">public/models/yoshik_avatar.glb</span> (либо загружай с Google Диска во вкладке «3D-Аватар»).
        </div>

        {/* LivePortrait Optional WebM Slot for 2D Hub */}
        <div className="rounded-xl bg-[#0E291E]/85 border border-[#5C4018] p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#E6B566]">
              <Video className="w-4 h-4 text-[#34D399] shrink-0" />
              <span>Видео-цикл LivePortrait для 2D-Хаба (опционально)</span>
            </div>
            <span className="text-[11px] text-[#CFE2D7]/75">
              По умолчанию работает встроенный живой 2D-герой (дыхание + моргание)
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={videoPathInput}
              onChange={(e) => setVideoPathInput(e.target.value)}
              placeholder="/hero-idle-liveportrait.webm (положи файл из Colab в public/)"
              className="flex-1 min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/45"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onSetLivePortraitVideoPath(videoPathInput.trim());
                }}
                className="btn-3d-gold min-h-[38px] px-3.5 rounded-lg text-xs font-bold"
              >
                Подключить
              </button>
              {flowState.livePortraitVideoPath && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setVideoPathInput('');
                    onSetLivePortraitVideoPath('');
                  }}
                  className="btn-3d-surface min-h-[38px] px-3 rounded-lg text-xs text-[#CFE2D7]"
                >
                  Сбросить на 2D-арт
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Prompts & References Library */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#E6B566]" />
            Библиотека промптов и референсов (Stitch · Colab · Flow)
          </h3>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              setShowPromptForm((v) => !v);
            }}
            className="btn-3d-gold min-h-[36px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showPromptForm ? 'Скрыть форму' : 'Новый промпт'}</span>
          </button>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'all', label: 'Все' },
              { id: 'liveportrait_2d', label: 'LivePortrait 2D' },
              { id: 'trellis2_3d', label: 'TRELLIS.2 .glb' },
              { id: 'stitch_ui', label: 'Stitch UI' },
              { id: 'flow_scene', label: 'Flow Сцены' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setTargetFilter(f.id);
              }}
              className={`shrink-0 min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                targetFilter === f.id
                  ? 'bg-[#C88A3B] border-[#E6B566] text-[#081711] font-bold'
                  : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Custom Prompt Form */}
        {showPromptForm && (
          <motion.form
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            onSubmit={handleSubmitPrompt}
            className="rounded-xl bg-[#0B2017] border border-[#C88A3B]/60 p-3.5 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={promptTitle}
                onChange={(e) => setPromptTitle(e.target.value)}
                placeholder="Название сценария / промпта"
                className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
              />
              <select
                value={promptTarget}
                onChange={(e) => setPromptTarget(e.target.value as FlowPipelineTarget)}
                className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
              >
                <option value="flow_scene">Flow Сцена / Видео</option>
                <option value="liveportrait_2d">LivePortrait 2D</option>
                <option value="trellis2_3d">TRELLIS.2 (.glb)</option>
                <option value="stitch_ui">Stitch UI</option>
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="Текст промпта или команда Colab..."
              className="w-full p-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={promptNeg}
                onChange={(e) => setPromptNeg(e.target.value)}
                placeholder="Negative prompt (опционально)"
                className="min-h-[36px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
              />
              <input
                type="text"
                value={promptRefNote}
                onChange={(e) => setPromptRefNote(e.target.value)}
                placeholder="Референс / заметка (файл, кадр, сид)"
                className="min-h-[36px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="btn-3d-gold min-h-[38px] px-4 rounded-lg text-xs font-bold"
              >
                Сохранить промпт в Flow
              </button>
            </div>
          </motion.form>
        )}

        {/* Prompt Cards */}
        <div className="space-y-2.5">
          {visiblePrompts.map((tpl) => {
            const meta = TARGET_META[tpl.target];
            return (
              <div
                key={tpl.id}
                className="rounded-xl bg-[#0B2017]/88 border border-[#5C4018] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-[#CFE2D7]/65 tabular-nums">
                        {tpl.updatedAt}
                      </span>
                    </div>
                    <h4 className="font-display text-lg font-bold text-[#F4EFE6] leading-tight">
                      {tpl.title}
                    </h4>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopy(tpl.id, tpl.prompt)}
                      className="btn-3d-surface min-h-[34px] px-2.5 rounded-md text-xs text-[#E6B566] flex items-center gap-1"
                    >
                      {copiedId === tpl.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          <span>Готово</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Промпт</span>
                        </>
                      )}
                    </button>
                    {tpl.isCustom && (
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          onDeleteFlowPrompt(tpl.id);
                        }}
                        className="w-8 h-8 rounded-md bg-[#081711] border border-[#5C4018] hover:border-[#B85A1E] text-[#CFE2D7]/70 hover:text-[#FBBF24] flex items-center justify-center"
                        aria-label="Удалить промпт"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs font-mono text-[#CFE2D7]/90 bg-[#081711]/90 border border-[#5C4018]/75 rounded-lg p-2.5 leading-relaxed break-words">
                  {tpl.prompt}
                </p>

                {tpl.negativePrompt && (
                  <div className="text-[11px] text-[#CFE2D7]/75">
                    <strong className="text-[#B85A1E]">Negative:</strong> {tpl.negativePrompt}
                  </div>
                )}
                {tpl.referenceNote && (
                  <div className="text-[11px] text-[#E6B566]/90">{tpl.referenceNote}</div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 3: Flow Results / Generations Log (Persisted) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
          <Film className="w-4 h-4 text-[#34D399]" />
          Журнал результатов Flow / Colab / Stitch
        </h3>

        <form
          onSubmit={handleSubmitRun}
          className="rounded-xl bg-[#0B2017]/90 border border-[#5C4018] p-3.5 space-y-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={runTitle}
              onChange={(e) => setRunTitle(e.target.value)}
              placeholder="Результат (напр. LivePortrait idle v1)"
              className="sm:col-span-1 min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            />
            <select
              value={runTarget}
              onChange={(e) => setRunTarget(e.target.value as FlowPipelineTarget)}
              className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            >
              <option value="liveportrait_2d">LivePortrait 2D</option>
              <option value="trellis2_3d">TRELLIS.2 (.glb)</option>
              <option value="stitch_ui">Stitch UI</option>
              <option value="flow_scene">Flow Сцена / Видео</option>
            </select>
            <select
              value={runStatus}
              onChange={(e) => setRunStatus(e.target.value as FlowRunStatus)}
              className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            >
              <option value="draft">Черновик</option>
              <option value="in_colab">В Colab / Flow</option>
              <option value="accepted">Принято в проект</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={runArtifact}
              onChange={(e) => setRunArtifact(e.target.value)}
              placeholder="Путь / ссылка (public/hero-idle-liveportrait.webm)"
              className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            />
            <input
              type="text"
              value={runNotes}
              onChange={(e) => setRunNotes(e.target.value)}
              placeholder="Короткий итог (качество, вес файла, сид)"
              className="min-h-[38px] px-3 rounded-lg bg-[#081711] border border-[#5C4018] focus:border-[#E6B566] focus:outline-none text-xs text-[#F4EFE6]"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="btn-3d-gold min-h-[38px] px-4 rounded-lg text-xs font-bold flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Зафиксировать результат</span>
            </button>
          </div>
        </form>

        {flowState.runs.length === 0 ? (
          <div className="rounded-lg bg-[#0B2017]/65 border border-[#5C4018]/65 p-4 text-center text-xs text-[#CFE2D7]/75">
            Пока нет записей генераций. Зафиксируйте первый прогон из Colab, Stitch или Flow — он сохранится в IndexedDB и в бэкапе JSON/Drive.
          </div>
        ) : (
          <div className="space-y-2">
            {flowState.runs.map((run) => {
              const tMeta = TARGET_META[run.target];
              const sMeta = STATUS_META[run.status];
              return (
                <div
                  key={run.id}
                  className="rounded-xl bg-[#0B2017]/88 border border-[#5C4018] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold ${tMeta.badgeClass}`}
                      >
                        {tMeta.short}
                      </span>
                      <span className="text-[11px] text-[#CFE2D7]/65 tabular-nums">
                        {run.timestamp}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[#F4EFE6] truncate">{run.title}</div>
                    <div className="text-xs text-[#CFE2D7]/80">{run.notes}</div>
                    {run.artifactPathOrUrl && (
                      <div className="text-[11px] font-mono text-[#E6B566] truncate">
                        <Box className="w-3 h-3 inline mr-1" />
                        {run.artifactPathOrUrl}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onCycleFlowRunStatus(run.id);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md border text-[11px] font-bold transition-colors ${sMeta.className}`}
                      title="Нажмите, чтобы переключить статус"
                    >
                      {sMeta.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onDeleteFlowRun(run.id);
                      }}
                      className="w-8 h-8 rounded-md bg-[#081711] border border-[#5C4018] hover:border-[#B85A1E] text-[#CFE2D7]/70 hover:text-[#FBBF24] flex items-center justify-center"
                      aria-label="Удалить запись результата"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
