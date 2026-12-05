import type { ProofTierId } from '../types/rpg';
import { extractArtifactUrlFromText, normalizeArtifactUrl } from './adaptiveSteps';

export interface ProofTierMeta {
  id: ProofTierId;
  rank: 1 | 2 | 3 | 4 | 5;
  shortCode: 'T1' | 'T2' | 'T3' | 'T4' | 'T5';
  label: string;
  multiplier: number;
  description: string;
  badgeClass: string;
}

export const PROOF_TIER_META: Record<ProofTierId, ProofTierMeta> = {
  text_note: {
    id: 'text_note',
    rank: 1,
    shortCode: 'T1',
    label: 'Текст / заметка',
    multiplier: 0.9,
    description: 'Базовое текстовое описание факта без замеров, фото или внешней ссылки',
    badgeClass: 'bg-slate-900 border-slate-700 text-slate-300',
  },
  log_timer: {
    id: 'log_timer',
    rank: 2,
    shortCode: 'T2',
    label: 'Лог / таймер / цифры',
    multiplier: 1.0,
    description: 'Подтверждено таймером, структурированным логом или конкретными цифрами (мин/повт/грн/часы)',
    badgeClass: 'bg-sky-950/60 border-sky-500/45 text-sky-200',
  },
  photo_screen: {
    id: 'photo_screen',
    rank: 3,
    shortCode: 'T3',
    label: 'Фото / скриншот',
    multiplier: 1.12,
    description: 'Приложено реальное фото формы/вещи или подтверждение скриншотом',
    badgeClass: 'bg-emerald-950/60 border-emerald-500/45 text-emerald-200',
  },
  link_artifact: {
    id: 'link_artifact',
    rank: 4,
    shortCode: 'T4',
    label: 'Ссылка / артефакт',
    multiplier: 1.22,
    description: 'Подтверждено проверяемой внешней ссылкой (GitHub, коммит, Google Doc, демо)',
    badgeClass: 'bg-[#d4af37]/20 border-[#f5d77f]/60 text-[#f5d77f]',
  },
  video_voice_verified: {
    id: 'video_voice_verified',
    rank: 5,
    shortCode: 'T5',
    label: 'Видео / голос / подтв.',
    multiplier: 1.3,
    description: 'Подтверждено видео-ссылкой (YouTube/Shorts/Loom/Drive), голосовой диктовкой или двойной уликой',
    badgeClass: 'bg-purple-950/60 border-purple-400/60 text-purple-200',
  },
};

const VIDEO_URL_RE = /(youtube\.com|youtu\.be|vimeo\.com|loom\.com|tiktok\.com|instagram\.com\/reel|drive\.google\.com\/file)/i;
const IMAGE_URL_RE = /\.(png|jpe?g|webp|gif)(\?.*)?$|imgur\.com|prnt\.sc|ibb\.co/i;
const QUANTITATIVE_FACT_RE = /(\d+\s*(мин|ч|час|сек|раз|повт|подх|км|м|кг|г|грн|\$|%|ккал|стр|глав|шт|откл|касан|дн)|([01]?\d|2[0-3]):[0-5]\d|\d+\s*[x×х]\s*\d+)/i;
const FILLER_PHRASE_RE = /^(сделал|готово|выполнил|норм|ок|всё ок|все ок|пройдено|закрыл|ок норм|сделал сегодня)[.!?\s]*$/i;

export interface ProofEvaluationInput {
  proofText?: string;
  artifactUrl?: string;
  hasPhoto?: boolean;
  hasTimerOrStructuredLog?: boolean;
  hasVoiceInput?: boolean;
  minRequiredTier?: ProofTierId;
  minLength?: number;
}

export interface ProofEvaluationResult {
  tier: ProofTierId;
  meta: ProofTierMeta;
  resolvedArtifactUrl?: string;
  hasQuantitativeDetail: boolean;
  meetsRequirement: boolean;
  rejectionReason?: string;
}

/**
 * Deterministic Proof-of-Action tier classifier & anti-filler validator.
 * Used uniformly across quests, workouts, records, quick actions, recovery steps, and artifacts.
 */
export function evaluateProofEvidence(input: ProofEvaluationInput): ProofEvaluationResult {
  const cleanText = (input.proofText ?? '').trim();
  const minLength = input.minLength ?? 12;
  const resolvedArtifactUrl =
    normalizeArtifactUrl(input.artifactUrl) ?? extractArtifactUrlFromText(cleanText);
  const hasQuantitativeDetail = QUANTITATIVE_FACT_RE.test(cleanText);
  const hasVideoUrl = Boolean(resolvedArtifactUrl && VIDEO_URL_RE.test(resolvedArtifactUrl));
  const hasImageUrl = Boolean(resolvedArtifactUrl && IMAGE_URL_RE.test(resolvedArtifactUrl));

  // Determine highest achieved evidence tier
  let tier: ProofTierId = 'text_note';
  if (
    hasVideoUrl ||
    input.hasVoiceInput ||
    (resolvedArtifactUrl && (input.hasPhoto || input.hasTimerOrStructuredLog) && hasQuantitativeDetail)
  ) {
    tier = 'video_voice_verified';
  } else if (resolvedArtifactUrl && !hasImageUrl) {
    tier = 'link_artifact';
  } else if (input.hasPhoto || hasImageUrl) {
    tier = 'photo_screen';
  } else if (input.hasTimerOrStructuredLog || hasQuantitativeDetail) {
    tier = 'log_timer';
  }

  const meta = PROOF_TIER_META[tier];

  // Basic anti-filler check (verified media/voice/video-note or artifact URL satisfies evidence presence)
  const hasVerifiedMediaOrLink = Boolean(resolvedArtifactUrl || input.hasPhoto || input.hasVoiceInput);
  if (cleanText.length < minLength && !hasVerifiedMediaOrLink) {
    return {
      tier,
      meta,
      resolvedArtifactUrl,
      hasQuantitativeDetail,
      meetsRequirement: false,
      rejectionReason: `Опишите конкретный факт (ещё минимум ${Math.max(1, minLength - cleanText.length)} симв.)`,
    };
  }

  if (FILLER_PHRASE_RE.test(cleanText) && !hasVerifiedMediaOrLink) {
    return {
      tier,
      meta,
      resolvedArtifactUrl,
      hasQuantitativeDetail,
      meetsRequirement: false,
      rejectionReason: 'Формальная отписка не засчитывается — укажите конкретику (цифры, подходы, итог или ссылку).',
    };
  }

  if (input.minRequiredTier) {
    const requiredMeta = PROOF_TIER_META[input.minRequiredTier];
    if (meta.rank < requiredMeta.rank) {
      return {
        tier,
        meta,
        resolvedArtifactUrl,
        hasQuantitativeDetail,
        meetsRequirement: false,
        rejectionReason: `Нужен уровень доказательства не ниже ${requiredMeta.shortCode} (${requiredMeta.label}): добавьте конкретные цифры/замер, фото или ссылку-артефакт.`,
      };
    }
  }

  return {
    tier,
    meta,
    resolvedArtifactUrl,
    hasQuantitativeDetail,
    meetsRequirement: true,
  };
}
