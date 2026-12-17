import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Compass,
  Database,
  Edit3,
  ExternalLink,
  History,
  Link2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Target,
  Trash2,
  UserCheck,
  Youtube,
} from 'lucide-react';
import type {
  EventLogEntry,
  PersonalBeacon,
  PersonalProfile,
  PlayerState,
  StatKey,
} from '../../types/rpg';
import type { SupabaseSyncInfo } from '../../utils/supabaseSync';
import { getLocalDateKey } from '../../utils/pillarsCalendar';
import {
  findVerifiedProofForTarget,
  YOUTUBE_PROOF_CONTRACT,
} from '../../utils/proofContract';
import {
  evaluateSystemCascade,
  getLevelInfo,
  MIN_PROOF_LENGTH,
  STAT_META,
  validateProofText,
} from '../../utils/engine';
import { buildYoutubeProducerIdeas } from '../../utils/advisors';
import { computeEventLedgerSummary } from '../../utils/eventLedger';
import { evaluateEvidenceTier7d } from '../../utils/habitsAndBlindSpots';
import { PROOF_TIER_META } from '../../utils/proofTiers';
import {
  extractArtifactUrlFromText,
  formatArtifactLabel,
  normalizeArtifactUrl,
} from '../../utils/adaptiveSteps';

interface GoalsLoreTabProps {
  state: PlayerState;
  supabaseSyncInfo?: SupabaseSyncInfo;
  onOpenDataSettings: () => void;
  onUpdatePersonalProfile: (profile: PersonalProfile) => void;
  onUpdateYoutube: (
    subsDelta: number,
    hoursDelta: number,
    proofText: string,
    coords: { x: number; y: number },
    artifactUrl?: string
  ) => void;
  onAddGoalArtifact?: (payload: { url: string; title: string; goalRef?: string }) => void;
  onRemoveGoalArtifact?: (artifactId: string) => void;
}

type ChronicleFilter =
  | 'all'
  | 'pillars'
  | 'quick_actions'
  | 'quests'
  | 'field_tg'
  | 'relapse_recovery'
  | 'adjustments'
  | 'other';

const EVENT_TYPE_META: Record<EventLogEntry['type'], { label: string; toneClass: string }> = {
  quest: { label: 'Квест / Действие', toneClass: 'text-[#E6B566]' },
  pillar_completion: { label: '4 Столпа', toneClass: 'text-[#E6B566]' },
  quick_action: { label: 'Быстрый факт', toneClass: 'text-emerald-300' },
  stat: { label: 'Замер / Стат', toneClass: 'text-[#E6B566]' },
  item: { label: 'Экипировка', toneClass: 'text-[#E6B566]' },
  food: { label: 'Питание', toneClass: 'text-emerald-300' },
  finance: { label: 'Финансы', toneClass: 'text-amber-300' },
  thought: { label: 'Мысль / Фокус', toneClass: 'text-[#E6B566]' },
  relapse: { label: 'Срыв / Отвлечение', toneClass: 'text-rose-300' },
  recovery: { label: 'Возврат / Чистый день', toneClass: 'text-emerald-300' },
  adjustment: { label: 'Корректировка / Откат', toneClass: 'text-amber-300' },
  system: { label: 'Система', toneClass: 'text-[#CFE2D7]/75' },
};

export const GoalsLoreTab: React.FC<GoalsLoreTabProps> = ({
  state,
  supabaseSyncInfo,
  onOpenDataSettings,
  onUpdatePersonalProfile,
  onUpdateYoutube,
  onAddGoalArtifact,
  onRemoveGoalArtifact,
}) => {
  const [visibleEventsLimit, setVisibleEventsLimit] = useState(50);
  const ledgerSummary = useMemo(() => computeEventLedgerSummary(state), [state]);
  const levelInfo = useMemo(() => getLevelInfo(state.totalXp, state), [state]);
  const systemCascade = useMemo(() => evaluateSystemCascade(state), [state]);
  const youtubeCascade = useMemo(
    () => systemCascade.getCategoryEffect('youtube', 1.0),
    [systemCascade]
  );
  const evidence7d = useMemo(() => evaluateEvidenceTier7d(state), [state]);

  // YouTube Proof-of-Action form (empty by default)
  const [ytSubsInput, setYtSubsInput] = useState('');
  const [ytHoursInput, setYtHoursInput] = useState('');
  const [ytProof, setYtProof] = useState('');
  const [ytArtifactUrl, setYtArtifactUrl] = useState('');
  const [ytProofHintOpen, setYtProofHintOpen] = useState(false);

  // Editable Personal Profile & Beacons
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState<PersonalProfile>(state.personalProfile);
  const [newPriority, setNewPriority] = useState('');
  const [newInterest, setNewInterest] = useState('');
  const [newConstraint, setNewConstraint] = useState('');
  const [newBeaconHorizon, setNewBeaconHorizon] = useState('2027–2028');
  const [newBeaconTitle, setNewBeaconTitle] = useState('');
  const [newBeaconDetail, setNewBeaconDetail] = useState('');

  // Chronicle Filter
  const [chronicleFilter, setChronicleFilter] = useState<ChronicleFilter>('all');

  // Goal Artifact Links form
  const [artifactTitle, setArtifactTitle] = useState('');
  const [artifactUrl, setArtifactUrl] = useState('');
  const [artifactGoalRef, setArtifactGoalRef] = useState('Продукт / GitHub');
  const [artifactFormError, setArtifactFormError] = useState<string | null>(null);

  const handleSubmitGoalArtifact = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeArtifactUrl(artifactUrl);
    if (!normalized) {
      setArtifactFormError('Укажите корректный URL (https://github.com/..., docs.google.com/...)');
      return;
    }
    const cleanTitle = artifactTitle.trim() || formatArtifactLabel(normalized);
    onAddGoalArtifact?.({
      url: normalized,
      title: cleanTitle,
      goalRef: artifactGoalRef.trim() || undefined,
    });
    setArtifactTitle('');
    setArtifactUrl('');
    setArtifactFormError(null);
  };

  const producer = buildYoutubeProducerIdeas(state);

  const subPct = Math.min(
    100,
    Math.round((state.youtube.subscribers / state.youtube.subscribersGoal) * 100)
  );
  const hoursPct = Math.min(
    100,
    Math.round((state.youtube.watchHours / state.youtube.watchHoursGoal) * 100)
  );
  const pullupsPct = Math.min(
    100,
    Math.round((state.benchmarks.pullups / state.benchmarks.pullupsGoal) * 100)
  );
  const incomePct = Math.min(
    100,
    Math.round((state.finance.monthlyIncomeUsd / state.finance.monthlyIncomeGoalUsd) * 100)
  );

  const fundsTotalSaved = state.finance.funds.reduce((s, f) => s + f.saved, 0);
  const fundsTotalTarget = state.finance.funds.reduce((s, f) => s + f.target, 0);
  const fundsPct =
    fundsTotalTarget > 0 ? Math.min(100, Math.round((fundsTotalSaved / fundsTotalTarget) * 100)) : 0;

  // Days until 01.02.2027
  const daysToDeadline = Math.max(
    0,
    Math.ceil((new Date('2027-02-01T00:00:00').getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  const todayKey = getLocalDateKey();
  const parsedSubs = ytSubsInput.trim() === '' ? 0 : Math.max(0, Math.round(Number(ytSubsInput) || 0));
  const parsedHours =
    ytHoursInput.trim() === '' ? 0 : Math.max(0, Math.round(Number(ytHoursInput) || 0));
  const ytProofCheck = validateProofText(ytProof);
  const ytVerifiedProof = findVerifiedProofForTarget(state, {
    dateKey: todayKey,
    targetType: 'youtube',
    targetId: 'youtube',
    artifactUrl: ytArtifactUrl,
    proofText: ytProof,
  });
  const canSubmitYt = (parsedSubs > 0 || parsedHours > 0) && ytProofCheck.valid && ytVerifiedProof.verified;

  const openProfileEditor = () => {
    setProfileDraft({
      ...state.personalProfile,
      constraints: [...state.personalProfile.constraints],
      priorities: [...state.personalProfile.priorities],
      interests: [...state.personalProfile.interests],
      beacons: state.personalProfile.beacons.map((b) => ({ ...b })),
    });
    setIsEditingProfile(true);
  };

  const handleSaveProfile = () => {
    const cleaned: PersonalProfile = {
      pointASummary: profileDraft.pointASummary.trim() || state.personalProfile.pointASummary,
      focusMission: profileDraft.focusMission.trim() || state.personalProfile.focusMission,
      constraints: profileDraft.constraints.filter((x) => x.trim().length > 0),
      priorities: profileDraft.priorities.filter((x) => x.trim().length > 0),
      interests: profileDraft.interests.filter((x) => x.trim().length > 0),
      beacons: profileDraft.beacons.filter((b) => b.title.trim().length > 0),
    };
    onUpdatePersonalProfile(cleaned);
    setIsEditingProfile(false);
  };

  const handleAddBeacon = () => {
    if (!newBeaconTitle.trim() || !newBeaconDetail.trim()) return;
    const next: PersonalBeacon = {
      id: `bc_${Date.now()}`,
      horizon: newBeaconHorizon.trim() || '2027–2028',
      title: newBeaconTitle.trim(),
      detail: newBeaconDetail.trim(),
    };
    setProfileDraft((prev) => ({ ...prev, beacons: [...prev.beacons, next] }));
    setNewBeaconTitle('');
    setNewBeaconDetail('');
  };

  const filteredEvents = state.eventLog.filter((ev) => {
    if (chronicleFilter === 'all') return true;
    if (chronicleFilter === 'pillars') return ev.type === 'pillar_completion';
    if (chronicleFilter === 'quick_actions') return ev.type === 'quick_action';
    if (chronicleFilter === 'quests') return ev.type === 'quest' || ev.type === 'thought';
    if (chronicleFilter === 'field_tg') {
      return typeof ev.actionKey === 'string' && ev.actionKey.startsWith('tg_field:');
    }
    if (chronicleFilter === 'relapse_recovery') {
      return ev.type === 'relapse' || ev.type === 'recovery';
    }
    if (chronicleFilter === 'adjustments') {
      return ev.type === 'adjustment' || Boolean(ev.isReversal);
    }
    return ev.type === 'finance' || ev.type === 'stat' || ev.type === 'item' || ev.type === 'food' || ev.type === 'system';
  });

  return (
    <div className="space-y-5">
      {/* Editable Personal Profile & Honest Point A */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566] flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-[#C88A3B]" />
              Личный профиль, Точка А и реальные ограничения
            </h2>
            <p className="text-xs text-[#CFE2D7]/75">
              Честный контекст Владимира без прикрас — можно редактировать приоритеты, интересы, ограничения и маяки 2027–2028
            </p>
          </div>
          {!isEditingProfile ? (
            <button
              type="button"
              onClick={openProfileEditor}
              className="btn-3d-navy min-h-[40px] px-3.5 rounded-lg text-xs text-[#E6B566] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Редактировать цели и профиль</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEditingProfile(false)}
                className="btn-3d-navy min-h-[40px] px-3 rounded-lg text-xs text-[#CFE2D7]"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleSaveProfile}
                className="btn-3d-gold min-h-[40px] px-4 rounded-lg text-xs flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Сохранить профиль</span>
              </button>
            </div>
          )}
        </div>

        {!isEditingProfile ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3.5 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#CFE2D7]/75">
                  Честная Точка А ({state.owner.startDate})
                </div>
                <p className="text-xs sm:text-sm text-[#F4EFE6]/90 leading-relaxed">
                  {state.personalProfile.pointASummary}
                </p>
              </div>
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/30 p-3.5 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#E6B566]">
                  Главная миссия контура
                </div>
                <p className="text-xs sm:text-sm text-[#F4EFE6]/90 leading-relaxed">
                  {state.personalProfile.focusMission}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3 space-y-1.5">
                <div className="font-semibold text-[#E6B566]">Приоритеты</div>
                <ul className="space-y-1 text-[#CFE2D7]">
                  {state.personalProfile.priorities.map((item, idx) => (
                    <li key={`pr_${idx}`} className="leading-snug">
                      · {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3 space-y-1.5">
                <div className="font-semibold text-[#E6B566]">Интересы и опоры</div>
                <ul className="space-y-1 text-[#CFE2D7]">
                  {state.personalProfile.interests.map((item, idx) => (
                    <li key={`in_${idx}`} className="leading-snug">
                      · {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg bg-[#0B2017]/75 border border-rose-500/25 p-3 space-y-1.5">
                <div className="font-semibold text-rose-300">Реальные ограничения</div>
                <ul className="space-y-1 text-[#CFE2D7]">
                  {state.personalProfile.constraints.map((item, idx) => (
                    <li key={`cn_${idx}`} className="leading-snug">
                      · {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/40 p-3.5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#CFE2D7]">Точка А (честный старт)</label>
                <textarea
                  rows={3}
                  value={profileDraft.pointASummary}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, pointASummary: e.target.value }))
                  }
                  className="w-full rounded-lg bg-[#143528] border border-[#5C4018] p-2.5 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#E6B566]">Главная миссия фокуса</label>
                <textarea
                  rows={3}
                  value={profileDraft.focusMission}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, focusMission: e.target.value }))
                  }
                  className="w-full rounded-lg bg-[#143528] border border-[#5C4018] p-2.5 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
                />
              </div>
            </div>

            {/* Editable Lists: Priorities, Interests, Constraints */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {/* Priorities */}
              <div className="space-y-2">
                <div className="font-semibold text-[#E6B566]">Приоритеты</div>
                <div className="space-y-1.5">
                  {profileDraft.priorities.map((item, idx) => (
                    <div key={`ep_${idx}`} className="flex items-center justify-between gap-1.5 bg-[#143528] rounded px-2 py-1.5 border border-[#5C4018]">
                      <span className="text-[#F4EFE6]/90 leading-snug">{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setProfileDraft((p) => ({
                            ...p,
                            priorities: p.priorities.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-[#CFE2D7]/75 hover:text-rose-300 shrink-0"
                        aria-label="Удалить приоритет"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    placeholder="Новый приоритет"
                    className="flex-1 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newPriority.trim()) return;
                      setProfileDraft((p) => ({
                        ...p,
                        priorities: [...p.priorities, newPriority.trim()],
                      }));
                      setNewPriority('');
                    }}
                    className="btn-3d-navy min-h-[36px] px-2.5 rounded text-xs"
                    aria-label="Добавить приоритет"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Interests */}
              <div className="space-y-2">
                <div className="font-semibold text-[#E6B566]">Интересы</div>
                <div className="space-y-1.5">
                  {profileDraft.interests.map((item, idx) => (
                    <div key={`ei_${idx}`} className="flex items-center justify-between gap-1.5 bg-[#143528] rounded px-2 py-1.5 border border-[#5C4018]">
                      <span className="text-[#F4EFE6]/90 leading-snug">{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setProfileDraft((p) => ({
                            ...p,
                            interests: p.interests.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-[#CFE2D7]/75 hover:text-rose-300 shrink-0"
                        aria-label="Удалить интерес"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newInterest}
                    onChange={(e) => setNewInterest(e.target.value)}
                    placeholder="Новый интерес"
                    className="flex-1 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newInterest.trim()) return;
                      setProfileDraft((p) => ({
                        ...p,
                        interests: [...p.interests, newInterest.trim()],
                      }));
                      setNewInterest('');
                    }}
                    className="btn-3d-navy min-h-[36px] px-2.5 rounded text-xs"
                    aria-label="Добавить интерес"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Constraints */}
              <div className="space-y-2">
                <div className="font-semibold text-rose-300">Ограничения</div>
                <div className="space-y-1.5">
                  {profileDraft.constraints.map((item, idx) => (
                    <div key={`ec_${idx}`} className="flex items-center justify-between gap-1.5 bg-[#143528] rounded px-2 py-1.5 border border-[#5C4018]">
                      <span className="text-[#F4EFE6]/90 leading-snug">{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setProfileDraft((p) => ({
                            ...p,
                            constraints: p.constraints.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-[#CFE2D7]/75 hover:text-rose-300 shrink-0"
                        aria-label="Удалить ограничение"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newConstraint}
                    onChange={(e) => setNewConstraint(e.target.value)}
                    placeholder="Новое ограничение"
                    className="flex-1 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newConstraint.trim()) return;
                      setProfileDraft((p) => ({
                        ...p,
                        constraints: [...p.constraints, newConstraint.trim()],
                      }));
                      setNewConstraint('');
                    }}
                    className="btn-3d-navy min-h-[36px] px-2.5 rounded text-xs"
                    aria-label="Добавить ограничение"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Editable Beacons */}
            <div className="space-y-2 pt-2 border-t border-[#5C4018]">
              <div className="text-xs font-semibold text-[#E6B566]">Маяки 2027–2028</div>
              <div className="space-y-2">
                {profileDraft.beacons.map((b, idx) => (
                  <div key={b.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start bg-[#143528]/70 p-2 rounded border border-[#5C4018]">
                    <input
                      type="text"
                      value={b.horizon}
                      onChange={(e) =>
                        setProfileDraft((p) => ({
                          ...p,
                          beacons: p.beacons.map((x, i) =>
                            i === idx ? { ...x, horizon: e.target.value } : x
                          ),
                        }))
                      }
                      className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs font-mono text-[#C88A3B]"
                    />
                    <input
                      type="text"
                      value={b.title}
                      onChange={(e) =>
                        setProfileDraft((p) => ({
                          ...p,
                          beacons: p.beacons.map((x, i) =>
                            i === idx ? { ...x, title: e.target.value } : x
                          ),
                        }))
                      }
                      className="sm:col-span-4 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                    />
                    <input
                      type="text"
                      value={b.detail}
                      onChange={(e) =>
                        setProfileDraft((p) => ({
                          ...p,
                          beacons: p.beacons.map((x, i) =>
                            i === idx ? { ...x, detail: e.target.value } : x
                          ),
                        }))
                      }
                      className="sm:col-span-5 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#CFE2D7]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setProfileDraft((p) => ({
                          ...p,
                          beacons: p.beacons.filter((_, i) => i !== idx),
                        }))
                      }
                      className="sm:col-span-1 min-h-[36px] rounded bg-rose-950/50 text-rose-300 flex items-center justify-center"
                      aria-label="Удалить маяк"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                <input
                  type="text"
                  value={newBeaconHorizon}
                  onChange={(e) => setNewBeaconHorizon(e.target.value)}
                  placeholder="2027"
                  className="sm:col-span-2 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6]"
                />
                <input
                  type="text"
                  value={newBeaconTitle}
                  onChange={(e) => setNewBeaconTitle(e.target.value)}
                  placeholder="Название нового маяка"
                  className="sm:col-span-4 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                />
                <input
                  type="text"
                  value={newBeaconDetail}
                  onChange={(e) => setNewBeaconDetail(e.target.value)}
                  placeholder="Конкретный измеримый критерий"
                  className="sm:col-span-4 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                />
                <button
                  type="button"
                  onClick={handleAddBeacon}
                  className="sm:col-span-2 btn-3d-navy min-h-[36px] rounded text-xs text-[#E6B566]"
                >
                  + Маяк
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Campaign Goals */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566] flex items-center gap-2">
              <Target className="w-5 h-5 text-[#C88A3B]" />
              Цели кампании и YouTube
            </h2>
            <p className="text-xs text-[#CFE2D7]/75">
              Точка А: {state.owner.startDate} → Рубеж YouTube: {state.youtube.deadline} (осталось {daysToDeadline} дн.)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <span className="px-2 py-0.5 rounded bg-[#0B2017] border border-[#C88A3B]/40 text-[#E6B566]">
              Ур. {levelInfo.level} → {levelInfo.level + 1} ({levelInfo.progressPct}%)
            </span>
            <span
              className={`px-2 py-0.5 rounded border ${
                youtubeCascade.multiplier < 1
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : youtubeCascade.multiplier > 1
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                    : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]'
              }`}
              title={youtubeCascade.reason}
            >
              YouTube каскад ×{youtubeCascade.multiplier.toFixed(2)}
            </span>
            <span className="px-2 py-0.5 rounded bg-[#0B2017] border border-[#C88A3B]/50 text-[#E6B566]">
              Доказательность 7д: {evidence7d.label} (×{evidence7d.multiplier.toFixed(2)})
            </span>
          </div>
        </div>

        {/* Live Level Gate Campaign Card */}
        {levelInfo.nextLevelGate && (
          <div
            className={`rounded-lg border p-3.5 space-y-2 ${
              levelInfo.gateBlocked
                ? 'bg-amber-950/40 border-amber-500/55 text-amber-100'
                : 'bg-[#0B2017]/80 border-[#5C4018] text-[#F4EFE6]/90'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-[#E6B566]">
                {levelInfo.gateBlocked
                  ? `Потолок XP на Воротах Ур. ${levelInfo.level + 1} (${levelInfo.currentLevelXp}/${levelInfo.xpForNextLevel} XP) — дальнейший опыт остановлен до прохождения Ворот`
                  : `Ворота перехода на Ур. ${levelInfo.level + 1}`}
              </div>
              <span className="font-mono text-[11px] text-[#CFE2D7] tabular-nums">
                Выполнено:{' '}
                {levelInfo.nextLevelGate.requirements.filter((r) => r.passed).length}/
                {levelInfo.nextLevelGate.requirements.length} · Контур: {systemCascade.contourLabel}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px]">
              {levelInfo.nextLevelGate.requirements.map((req) => (
                <div
                  key={req.id}
                  className={`rounded px-2.5 py-1.5 border flex items-center justify-between gap-2 ${
                    req.passed
                      ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                      : 'bg-[#0E291E]/90 border-[#5C4018] text-[#F4EFE6]/90'
                  }`}
                >
                  <span className="truncate">
                    {req.passed ? '✓' : '○'} {req.label}
                  </span>
                  <span className="font-mono text-[10px] text-[#CFE2D7]/75 shrink-0 tabular-nums">
                    {req.currentText} / {req.targetText}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* YouTube «Усатый.ЖиФ» Card — Strict Proof-of-Action */}
        <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/35 p-4 space-y-3.5">
          <div className="flex items-center gap-2">
            <Youtube className="w-5 h-5 text-rose-400 shrink-0" />
            <div>
              <h3 className="text-sm sm:text-base font-bold text-[#F4EFE6]">
                YouTube «{state.youtube.channelName}»
              </h3>
              <div className="text-[11px] text-[#CFE2D7]/75">
                Монетизация до {state.youtube.deadline} · Обновление метрик по реальным данным из YouTube Studio
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="font-sans text-[#CFE2D7]">Подписчики</span>
                <span className="text-[#E6B566] font-bold">
                  {state.youtube.subscribers} / {state.youtube.subscribersGoal}
                </span>
              </div>
              <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-rose-600 to-[#E6B566]"
                  style={{ width: `${Math.max(2, subPct)}%` }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="font-sans text-[#CFE2D7]">Часы просмотра</span>
                <span className="text-[#E6B566] font-bold">
                  {state.youtube.watchHours} / {state.youtube.watchHoursGoal} ч
                </span>
              </div>
              <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#B85A1E] to-[#E6B566]"
                  style={{ width: `${Math.max(2, hoursPct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Proof-of-Action YouTube Update Form */}
          <div className="pt-2 border-t border-[#5C4018] space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={ytSubsInput}
                onChange={(e) => setYtSubsInput(e.target.value)}
                placeholder="+Подп."
                className="sm:col-span-2 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-xs font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Прирост подписчиков"
              />
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={ytHoursInput}
                onChange={(e) => setYtHoursInput(e.target.value)}
                placeholder="+Часы"
                className="sm:col-span-2 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-xs font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Прирост часов просмотра"
              />
              <input
                type="text"
                value={ytProof}
                onChange={(e) => setYtProof(e.target.value)}
                placeholder={`Какой ролик/Shorts дал рост и данные из Studio (мин. ${MIN_PROOF_LENGTH} симв.)`}
                className="col-span-2 sm:col-span-5 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Подтверждение роста YouTube"
              />
              <input
                type="url"
                value={ytArtifactUrl}
                onChange={(e) => {
                  setYtArtifactUrl(e.target.value);
                  setYtProofHintOpen(false);
                }}
                placeholder="Ссылка на YouTube/Shorts/Studio (или подтвердите в TG: #yt_video / #yt_draft)"
                className="col-span-2 sm:col-span-9 min-h-[40px] rounded-lg bg-[#143528] border border-[#C88A3B]/45 px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                aria-label="Ссылка-артефакт на видео или YouTube Studio"
              />
              <button
                type="button"
                onClick={(e) => {
                  if (!canSubmitYt) {
                    setYtProofHintOpen(true);
                    return;
                  }
                  const r = e.currentTarget.getBoundingClientRect();
                  onUpdateYoutube(
                    parsedSubs,
                    parsedHours,
                    ytProofCheck.trimmed,
                    {
                      x: r.left + r.width / 2,
                      y: r.top,
                    },
                    ytVerifiedProof.proofRef
                  );
                  setYtSubsInput('');
                  setYtHoursInput('');
                  setYtProof('');
                  setYtArtifactUrl('');
                  setYtProofHintOpen(false);
                }}
                className={`col-span-2 sm:col-span-3 min-h-[40px] px-3 rounded-lg text-xs whitespace-nowrap ${
                  canSubmitYt
                    ? 'btn-3d-gold'
                    : 'bg-[#143528] border border-amber-500/50 text-amber-200 hover:border-amber-400'
                }`}
              >
                Зачесть рост
              </button>
            </div>
            {(!canSubmitYt || ytProofHintOpen) && (
              <div className="rounded-lg bg-amber-950/40 border border-amber-500/40 px-3 py-2 text-[11px] text-amber-200 space-y-1">
                <div className="flex items-center gap-1 font-semibold">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Нужно:{' '}
                    {[
                      parsedSubs <= 0 && parsedHours <= 0 ? 'прирост подписчиков или часов (> 0)' : null,
                      !ytProofCheck.valid ? `отчёт из Studio (ещё ${ytProofCheck.remaining} симв.)` : null,
                      !ytVerifiedProof.verified
                        ? `ссылка на видео/артефакт или подтверждение в Telegram (${YOUTUBE_PROOF_CONTRACT.primaryHashtag} / #yt_draft)`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                {!ytVerifiedProof.verified && (
                  <div className="text-[10.5px] text-amber-100/85">
                    {YOUTUBE_PROOF_CONTRACT.hintText}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 3 Core Synced Milestones */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
            <div className="text-xs font-sans text-[#CFE2D7]/75">Физика · Подтягивания</div>
            <div className="text-base font-bold text-[#E6B566]">
              {state.benchmarks.pullups} / {state.benchmarks.pullupsGoal}
            </div>
            <div className="h-1.5 rounded-sm bg-[#0B2017] overflow-hidden">
              <div className="h-full bg-[#C88A3B]" style={{ width: `${pullupsPct}%` }} />
            </div>
          </div>

          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
            <div className="text-xs font-sans text-[#CFE2D7]/75">Доход AI-профессии</div>
            <div className="text-base font-bold text-emerald-300">
              ${state.finance.monthlyIncomeUsd} / ${state.finance.monthlyIncomeGoalUsd}
            </div>
            <div className="h-1.5 rounded-sm bg-[#0B2017] overflow-hidden">
              <div className="h-full bg-emerald-400" style={{ width: `${incomePct}%` }} />
            </div>
          </div>

          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
            <div className="text-xs font-sans text-[#CFE2D7]/75">Фонд ПК + iPhone 14/15</div>
            <div className="text-base font-bold text-[#E6B566]">{fundsPct}%</div>
            <div className="h-1.5 rounded-sm bg-[#0B2017] overflow-hidden">
              <div className="h-full bg-[#C88A3B]" style={{ width: `${fundsPct}%` }} />
            </div>
          </div>
        </div>

        {/* Embedded «Продюсер Усатый.ЖиФ» Panel */}
        <div className="rounded-xl bg-[#0B2017]/90 border border-rose-500/35 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-[#E6B566] flex items-center gap-2">
              <Clapperboard className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Продюсер «Усатый.ЖиФ» · Хуки из реальных событий</span>
            </div>
            <span className="text-[11px] font-mono text-[#CFE2D7]/75">
              Без глянца · Из Хроники и ограничений
            </span>
          </div>
          <p className="text-xs text-[#CFE2D7]">{producer.headline}</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {producer.ideas.map((idea, idx) => (
              <div
                key={`prod_${idx}`}
                className="rounded-lg bg-[#143528]/75 border border-[#5C4018] p-3 space-y-1.5"
              >
                <div className="text-[10px] font-mono uppercase tracking-wider text-rose-300 font-bold">
                  {idea.format}
                </div>
                <div className="text-xs font-semibold text-[#F4EFE6] leading-snug">
                  {idea.hook}
                </div>
                <p className="text-[11px] text-[#CFE2D7]/75 leading-relaxed">{idea.angle}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Beacons of 2027–2028 */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
          <Compass className="w-5 h-5 text-[#C88A3B]" />
          Маяки 2027–2028 (Стратегический Лор)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {state.personalProfile.beacons.map((b, idx) => (
            <div
              key={b.id}
              className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3.5 space-y-1"
            >
              <div className="text-xs font-mono text-[#C88A3B]">
                0{idx + 1}. Горизонт {b.horizon}
              </div>
              <div className="text-sm font-bold text-[#F4EFE6]">{b.title}</div>
              <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">{b.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Saved Goal Proof Artifacts (GitHub repos, docs, demos) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5 border-[#C88A3B]/45">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Link2 className="w-5 h-5 text-[#E6B566]" />
              Артефакты и ссылки по целям
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Доказательства выполненных шагов: GitHub-репозитории, коммиты, Google Docs, демо — синхронизируются с Хроникой и Google Drive
            </p>
          </div>
          <span className="text-xs font-mono text-[#E6B566] tabular-nums">
            {(state.goalArtifacts ?? []).length} ссылок
          </span>
        </div>

        <form onSubmit={handleSubmitGoalArtifact} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="text"
            value={artifactTitle}
            onChange={(e) => setArtifactTitle(e.target.value)}
            placeholder="Что сделано (напр.: Пакет 3 коммит / Оффер v1)"
            className="sm:col-span-4 min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
          />
          <input
            type="url"
            value={artifactUrl}
            onChange={(e) => {
              setArtifactUrl(e.target.value);
              setArtifactFormError(null);
            }}
            placeholder="https://github.com/... или ссылка на документ"
            className="sm:col-span-4 min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
          />
          <select
            value={artifactGoalRef}
            onChange={(e) => setArtifactGoalRef(e.target.value)}
            className="sm:col-span-2 min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-2 text-xs text-[#F4EFE6]/90 focus:outline-none focus:border-[#E6B566]"
            aria-label="Цель или ветка артефакта"
          >
            <option value="Продукт / GitHub">Продукт / GitHub</option>
            <option value="Финансы / Оффер">Финансы / Оффер</option>
            <option value="Английский / Книги">Английский / Книги</option>
            <option value="YouTube «Усатый.ЖиФ»">YouTube</option>
            <option value="Тело / Форма">Тело / Форма</option>
          </select>
          <button
            type="submit"
            disabled={!artifactUrl.trim()}
            className="sm:col-span-2 btn-3d-gold min-h-[38px] px-3 rounded-lg text-xs font-bold whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
          >
            + Сохранить
          </button>
        </form>

        {artifactFormError && (
          <div className="text-[11px] text-rose-300">{artifactFormError}</div>
        )}

        {(state.goalArtifacts ?? []).length === 0 ? (
          <div className="rounded-lg bg-[#0B2017]/65 border border-[#5C4018] p-3 text-xs text-[#CFE2D7]/75">
            Пока нет сохранённых ссылок-артефактов. Прикрепите ссылку здесь, в карточке 4 Столпов или в «Быстрых действиях».
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {(state.goalArtifacts ?? []).slice(0, 20).map((art) => (
              <div
                key={art.id}
                className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-[#F4EFE6] truncate">{art.title}</span>
                    {art.goalRef && (
                      <span className="px-1.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/50 text-[10px] text-[#E6B566]">
                        {art.goalRef}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-[#CFE2D7]/60">{art.dateKey}</span>
                  </div>
                  <a
                    href={art.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[#E6B566] hover:text-[#F4EFE6] underline underline-offset-2 max-w-full"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{formatArtifactLabel(art.url)}</span>
                  </a>
                </div>
                {onRemoveGoalArtifact && (
                  <button
                    type="button"
                    onClick={() => onRemoveGoalArtifact(art.id)}
                    className="w-7 h-7 rounded bg-[#0B2017] hover:bg-rose-950/60 text-[#CFE2D7]/75 hover:text-rose-300 flex items-center justify-center shrink-0"
                    aria-label="Удалить ссылку-артефакт"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compact Unified Data, Backup & Sync Launcher */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 border-[#C88A3B]/35">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="font-display text-lg font-bold text-[#E6B566] flex items-center gap-2">
            <Database className="w-4 h-4 text-[#C88A3B] shrink-0" />
            <span>Данные, облако Supabase и JSON-бэкапы</span>
          </div>
          <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">
            Основное облако Supabase (prod/dev), локальный кэш IndexedDB, полевой мост Telegram и экспорт/импорт JSON · Сохранено:{' '}
            <span className="font-mono text-[#F4EFE6]/90">
              {new Date(state.lastSavedAt).toLocaleTimeString('ru-RU')}
            </span>{' '}
            ·{' '}
            <span className="font-mono text-emerald-300">
              {supabaseSyncInfo?.status === 'synced'
                ? `Supabase (${supabaseSyncInfo.profileId}) ✓`
                : 'Локальный кэш (IndexedDB)'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenDataSettings}
          className="btn-3d-gold min-h-[40px] px-4 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Database className="w-3.5 h-3.5" />
          <span>Открыть центр данных</span>
        </button>
      </div>

      {/* Full Uncapped Unified Event Chronicle (Single Source of Truth) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <History className="w-5 h-5 text-[#C88A3B]" />
              Единый журнал событий (Хроника)
            </h3>
            <p className="text-[11px] font-mono text-[#CFE2D7]/75 tabular-nums mt-0.5">
              Всего записей: {ledgerSummary.totalEvents} (без лимита 250) · Факты: {ledgerSummary.rewardEventsCount} · Корректировки/откаты: {ledgerSummary.reversalEventsCount} · Активных дней: {ledgerSummary.activeDaysCount}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'pillars', label: '4 Столпа' },
                { id: 'quick_actions', label: 'Быстрые факты' },
                { id: 'quests', label: 'Квесты' },
                { id: 'field_tg', label: 'Полевой / Telegram' },
                { id: 'relapse_recovery', label: 'Срывы / Возврат' },
                { id: 'adjustments', label: 'Корректировки' },
                { id: 'other', label: 'Финансы и прочее' },
              ] as { id: ChronicleFilter; label: string }[]
            ).map((tab) => {
              const isAct = chronicleFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setChronicleFilter(tab.id);
                    setVisibleEventsLimit(50);
                  }}
                  className={`relative min-h-[32px] px-2.5 rounded-md text-[11px] font-semibold border transition-colors ${
                    isAct
                      ? 'border-[#E6B566] text-[#081711] font-bold'
                      : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
                  }`}
                >
                  {isAct && (
                    <motion.span
                      layoutId="chronicle-filter-pill"
                      className="absolute inset-0 rounded-[5px] bg-[#C88A3B]"
                      transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
          {filteredEvents.length === 0 ? (
            <div className="rounded-lg bg-[#0B2017]/60 border border-[#5C4018] p-4 text-center text-xs text-[#CFE2D7]/75">
              В выбранной категории пока нет записей.
            </div>
          ) : (
            filteredEvents.slice(0, visibleEventsLimit).map((ev) => {
              const meta = EVENT_TYPE_META[ev.type] ?? EVENT_TYPE_META.system;
              const statEntries = ev.statDeltas
                ? (Object.entries(ev.statDeltas) as [StatKey, number][]).filter(
                    ([, v]) => typeof v === 'number' && v !== 0
                  )
                : [];
              const resParts: { text: string; positive: boolean }[] = [];
              if (ev.resourceDeltas) {
                if (typeof ev.resourceDeltas.hp === 'number' && ev.resourceDeltas.hp !== 0) {
                  resParts.push({
                    text: `HP ${ev.resourceDeltas.hp > 0 ? '+' : ''}${ev.resourceDeltas.hp}`,
                    positive: ev.resourceDeltas.hp > 0,
                  });
                }
                if (typeof ev.resourceDeltas.mana === 'number' && ev.resourceDeltas.mana !== 0) {
                  resParts.push({
                    text: `Mana ${ev.resourceDeltas.mana > 0 ? '+' : ''}${ev.resourceDeltas.mana}`,
                    positive: ev.resourceDeltas.mana > 0,
                  });
                }
                if (typeof ev.resourceDeltas.spirit === 'number' && ev.resourceDeltas.spirit !== 0) {
                  resParts.push({
                    text: `Дух ${ev.resourceDeltas.spirit > 0 ? '+' : ''}${ev.resourceDeltas.spirit}`,
                    positive: ev.resourceDeltas.spirit > 0,
                  });
                }
              }
              const isReversalEvent = Boolean(ev.isReversal) || ev.type === 'adjustment';
              const isNegativeEvent =
                ev.type === 'relapse' ||
                isReversalEvent ||
                (typeof ev.xpDelta === 'number' && ev.xpDelta < 0) ||
                statEntries.some(([, v]) => v < 0) ||
                resParts.some((r) => !r.positive);

              return (
                <div
                  key={ev.id}
                  className={`rounded-lg px-3 py-2.5 text-xs space-y-1.5 border ${
                    isReversalEvent
                      ? 'bg-amber-950/30 border-amber-500/40'
                      : isNegativeEvent
                        ? 'bg-rose-950/35 border-rose-500/40'
                        : ev.type === 'recovery'
                          ? 'bg-emerald-950/30 border-emerald-500/35'
                          : ev.type === 'pillar_completion'
                            ? 'bg-[#C88A3B]/10 border-[#C88A3B]/40'
                            : 'bg-[#0B2017]/75 border-[#5C4018]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex flex-wrap items-center gap-2 text-[#CFE2D7]/75">
                      <span>{ev.timestamp}</span>
                      <span>·</span>
                      <span
                        className={`font-sans font-semibold flex items-center gap-1 ${
                          isReversalEvent
                            ? 'text-amber-300'
                            : isNegativeEvent
                              ? 'text-rose-300'
                              : meta.toneClass
                        }`}
                      >
                        {isReversalEvent && <RotateCcw className="w-3 h-3" />}
                        {!isReversalEvent && (ev.type === 'relapse' || isNegativeEvent) && (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {ev.type === 'recovery' && <ShieldCheck className="w-3 h-3" />}
                        {ev.type === 'pillar_completion' && !isReversalEvent && (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        <span>{ev.classificationLabel ?? meta.label}</span>
                      </span>
                      {ev.proofTier && PROOF_TIER_META[ev.proofTier] && (
                        <span
                          className={`px-1.5 py-[1px] rounded border text-[9.5px] font-mono ${PROOF_TIER_META[ev.proofTier].badgeClass}`}
                        >
                          {PROOF_TIER_META[ev.proofTier].shortCode} ·{' '}
                          {PROOF_TIER_META[ev.proofTier].multiplier.toFixed(2)}×
                        </span>
                      )}
                      <span className="text-[10px] text-[#CFE2D7]/60">#{ev.id.slice(-8)}</span>
                    </div>
                    {typeof ev.xpDelta === 'number' && ev.xpDelta > 0 ? (
                      <span className="text-[#E6B566] font-bold">+{ev.xpDelta} XP</span>
                    ) : typeof ev.xpDelta === 'number' && ev.xpDelta < 0 ? (
                      <span className="text-amber-300 font-bold">{ev.xpDelta} XP</span>
                    ) : ev.type === 'quick_action' && ev.xpDelta === 0 ? (
                      <span className="text-rose-300 font-bold">0 XP</span>
                    ) : null}
                  </div>

                  <div className="font-semibold text-[#F4EFE6]">{ev.title}</div>
                  <div className="text-[#CFE2D7] leading-relaxed">{ev.detail}</div>

                  {ev.proofText && (
                    <div className="rounded bg-[#143528]/85 border border-[#5C4018] px-2.5 py-1.5 text-[11px] text-[#F4EFE6]/90 leading-relaxed">
                      <span className="text-[#C88A3B] font-semibold">Факт: </span>
                      {ev.proofText}
                    </div>
                  )}

                  {(() => {
                    const resolvedUrl =
                      ev.artifactUrl ?? extractArtifactUrlFromText(ev.proofText ?? ev.detail);
                    if (!resolvedUrl) return null;
                    return (
                      <div>
                        <a
                          href={resolvedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/55 text-[10px] text-[#E6B566] hover:border-[#E6B566] hover:text-white transition-colors max-w-full"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {ev.artifactLabel ?? formatArtifactLabel(resolvedUrl)}
                          </span>
                        </a>
                      </div>
                    );
                  })()}

                  {ev.formula && (
                    <div className="font-mono text-[10px] text-[#CFE2D7]/75 leading-snug break-words">
                      {ev.formula}
                    </div>
                  )}

                  {(statEntries.length > 0 || resParts.length > 0) && (
                    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
                      {statEntries.map(([k, v]) => (
                        <span key={k} className={v > 0 ? 'text-[#E6B566]' : 'text-rose-300'}>
                          {STAT_META[k].short} {v > 0 ? '+' : ''}
                          {v.toFixed(2)}
                        </span>
                      ))}
                      {resParts.map((r) => (
                        <span key={r.text} className={r.positive ? 'text-emerald-300' : 'text-rose-200'}>
                          {r.text}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {filteredEvents.length > visibleEventsLimit && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5C4018] text-xs">
            <span className="text-[#CFE2D7]/75 font-mono tabular-nums">
              Показано {Math.min(visibleEventsLimit, filteredEvents.length)} из {filteredEvents.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleEventsLimit((v) => v + 50)}
                className="btn-3d-navy min-h-[34px] px-3 rounded-lg text-xs text-[#E6B566]"
              >
                Показать ещё 50
              </button>
              <button
                type="button"
                onClick={() => setVisibleEventsLimit(filteredEvents.length)}
                className="btn-3d-navy min-h-[34px] px-3 rounded-lg text-xs text-[#CFE2D7]"
              >
                Показать все ({filteredEvents.length})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
