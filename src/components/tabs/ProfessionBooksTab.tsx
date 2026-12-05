import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  Check,
  CheckCircle2,
  Cpu,
  Edit3,
  FileText,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Timer,
  TrendingUp,
} from 'lucide-react';
import type {
  BookItem,
  BookStatus,
  PlayerState,
  ProfessionSkill,
  StatKey,
} from '../../types/rpg';
import {
  BOOK_STATUS_META,
  calculateActionScore,
  calculateFocusAutoC,
  MIN_PROOF_LENGTH,
  resolveBookStatus,
  STAT_META,
  validateProofText,
} from '../../utils/engine';
import { buildSkillMentorAdvice } from '../../utils/advisors';

export interface BookUpdatePayload {
  status: BookStatus;
  progress: number;
  takeaway: string;
}

interface ProfessionBooksTabProps {
  state: PlayerState;
  onTrainSkill: (
    skill: ProfessionSkill,
    minutes: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onSaveBookState: (
    bookId: string,
    payload: BookUpdatePayload,
    coords: { x: number; y: number }
  ) => void;
  onAddBook: (book: Omit<BookItem, 'id' | 'status' | 'progress' | 'completed'>) => void;
}

const BOOK_STATUS_ORDER: BookStatus[] = ['not_started', 'summary', 'in_progress', 'completed'];

function getStatusBadgeClasses(status: BookStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-950/60 border-emerald-400/50 text-emerald-200';
    case 'in_progress':
      return 'bg-[#C88A3B]/15 border-[#C88A3B]/50 text-[#E6B566]';
    case 'summary':
      return 'bg-[#143528] border-[#E6B566]/50 text-[#E6B566]';
    default:
      return 'bg-[#0B2017]/80 border-[#5C4018] text-[#CFE2D7]';
  }
}

export const ProfessionBooksTab: React.FC<ProfessionBooksTabProps> = ({
  state,
  onTrainSkill,
  onSaveBookState,
  onAddBook,
}) => {
  const [showAddBook, setShowAddBook] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [kind, setKind] = useState<'book' | 'article'>('book');
  const [statA, setStatA] = useState<StatKey>('intelligence');
  const [statB, setStatB] = useState<StatKey>('mastery');
  const [takeaway, setTakeaway] = useState('');

  // Proof-of-action drafts for skills (always start empty — zero fake defaults)
  const [skillMinutes, setSkillMinutes] = useState<Record<string, string>>({});
  const [skillProofs, setSkillProofs] = useState<Record<string, string>>({});

  // Live Deep Work stopwatch (timestamp-safe, inserts exact minutes into any selected skill)
  const [deepWorkSkillId, setDeepWorkSkillId] = useState<string>(
    () => state.profession.skills[0]?.id ?? ''
  );
  const [deepWorkRunning, setDeepWorkRunning] = useState(false);
  const [deepWorkStartedAt, setDeepWorkStartedAt] = useState<number | null>(null);
  const [deepWorkAccumSec, setDeepWorkAccumSec] = useState(0);
  const [deepWorkNow, setDeepWorkNow] = useState(() => Date.now());

  useEffect(() => {
    if (!deepWorkRunning) return;
    const id = window.setInterval(() => setDeepWorkNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deepWorkRunning]);

  const deepWorkTotalSec =
    deepWorkAccumSec +
    (deepWorkRunning && deepWorkStartedAt !== null
      ? Math.max(0, Math.floor((deepWorkNow - deepWorkStartedAt) / 1000))
      : 0);
  const deepWorkFmt = `${String(Math.floor(deepWorkTotalSec / 60)).padStart(2, '0')}:${String(
    deepWorkTotalSec % 60
  ).padStart(2, '0')}`;
  const deepWorkComputedMinutes = deepWorkTotalSec > 0 ? Math.max(1, Math.round(deepWorkTotalSec / 60)) : 0;

  const toggleDeepWorkTimer = () => {
    if (deepWorkRunning) {
      if (deepWorkStartedAt !== null) {
        setDeepWorkAccumSec((prev) => prev + Math.max(0, Math.floor((Date.now() - deepWorkStartedAt) / 1000)));
      }
      setDeepWorkStartedAt(null);
      setDeepWorkRunning(false);
    } else {
      const now = Date.now();
      setDeepWorkNow(now);
      setDeepWorkStartedAt(now);
      setDeepWorkRunning(true);
    }
  };

  const resetDeepWorkTimer = () => {
    setDeepWorkRunning(false);
    setDeepWorkStartedAt(null);
    setDeepWorkAccumSec(0);
  };

  const applyDeepWorkMinutesToSkill = () => {
    const targetId = deepWorkSkillId || state.profession.skills[0]?.id;
    if (!targetId || deepWorkComputedMinutes <= 0) return;
    setSkillMinutes((prev) => ({ ...prev, [targetId]: String(deepWorkComputedMinutes) }));
    resetDeepWorkTimer();
  };

  // Honest drafts for books/articles (status, progress, takeaway)
  const [bookDraftStatus, setBookDraftStatus] = useState<Record<string, BookStatus>>({});
  const [bookDraftProgress, setBookDraftProgress] = useState<Record<string, number>>({});
  const [bookDraftTakeaway, setBookDraftTakeaway] = useState<Record<string, string>>({});
  const [editingCompletedId, setEditingCompletedId] = useState<Record<string, boolean>>({});
  const [savedNoticeId, setSavedNoticeId] = useState<string | null>(null);

  const completedBooks = state.books.filter((b) => resolveBookStatus(b) === 'completed').length;
  const summaryBooks = state.books.filter((b) => resolveBookStatus(b) === 'summary').length;
  const totalSkillLevels = state.profession.skills.reduce((sum, s) => sum + s.level, 0);
  const mentor = buildSkillMentorAdvice(state);

  const takeawayValidation = validateProofText(takeaway);
  const canSubmitNewBook = title.trim().length >= 3 && takeawayValidation.valid;

  const handleSubmitBook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitNewBook) return;
    const bonuses: Partial<Record<StatKey, number>> = { [statA]: 2 };
    if (statB !== statA) bonuses[statB] = 2;
    else bonuses[statA] = 3;

    onAddBook({
      title: title.trim(),
      author: author.trim() || 'Личная подборка',
      kind,
      bonuses,
      takeaway: takeawayValidation.trimmed,
    });
    setTitle('');
    setAuthor('');
    setTakeaway('');
    setShowAddBook(false);
  };

  const handleSelectBookStatus = (book: BookItem, nextStatus: BookStatus) => {
    const currentProgress = bookDraftProgress[book.id] ?? book.progress;
    setBookDraftStatus((prev) => ({ ...prev, [book.id]: nextStatus }));

    if (nextStatus === 'not_started') {
      setBookDraftProgress((prev) => ({ ...prev, [book.id]: 0 }));
    } else if (nextStatus === 'completed') {
      setBookDraftProgress((prev) => ({ ...prev, [book.id]: 100 }));
    } else if (nextStatus === 'summary') {
      // Listening to a summary or reading notes NEVER inflates full-book progress to 60% or 100%
      const safeFullProgress = currentProgress >= 100 ? 0 : currentProgress;
      setBookDraftProgress((prev) => ({ ...prev, [book.id]: safeFullProgress }));
    } else if (nextStatus === 'in_progress') {
      const safeInProgress = currentProgress >= 100 ? 0 : currentProgress;
      setBookDraftProgress((prev) => ({ ...prev, [book.id]: safeInProgress }));
    }
  };

  const triggerSavedNotice = (bookId: string) => {
    setSavedNoticeId(bookId);
    window.setTimeout(() => {
      setSavedNoticeId((curr) => (curr === bookId ? null : curr));
    }, 2500);
  };

  return (
    <div className="space-y-5">
      {/* Embedded «Наставник по навыкам» Advisor */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-2.5">
        <div className="text-sm font-bold text-[#E6B566] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#C88A3B] shrink-0" />
          <span>Наставник по навыкам · Фокус на артефакт и коммерческую пользу</span>
        </div>
        <p className="text-xs sm:text-sm text-[#F4EFE6] leading-relaxed">{mentor.recommendation}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#0B2017]/80 border border-emerald-500/30 p-2.5 text-emerald-200 leading-relaxed">
            <span className="font-semibold text-emerald-300">Идея артефакта сегодня: </span>
            {mentor.artifactPrompt}
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-2.5 text-[#CFE2D7] leading-relaxed">
            <span className="font-semibold text-[#E6B566]">Книги и баффы: </span>
            {mentor.booksNote}
          </div>
        </div>
      </div>

      {/* Profession Panel */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xs text-[#CFE2D7]/75 flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5 text-[#C88A3B]" />
              <span>Основная ветка дохода · Сумма скиллов: {totalSkillLevels}</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566] mt-0.5">
              {state.profession.title}
            </h2>
            <p className="text-xs text-[#CFE2D7] mt-0.5">
              {state.profession.rank} · Зачёт только по фактическим минутам и артефакту практики
            </p>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/30 px-3 py-2 text-right font-mono tabular-nums">
            <div className="text-[11px] text-[#CFE2D7]/75 font-sans">Цель профессии</div>
            <div className="text-sm font-bold text-emerald-300">$1 000 / мес</div>
          </div>
        </div>

        {/* Stitch Deep Work Live Timer (feeds real minutes directly into skill proof form) */}
        <div className="rounded-xl bg-[#0B2017]/90 border border-[#C88A3B]/45 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#143528] border border-[#C88A3B]/55 flex items-center justify-center shrink-0">
              <Timer className={`w-4 h-4 ${deepWorkRunning ? 'text-emerald-400 animate-pulse' : 'text-[#E6B566]'}`} />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#E6B566] flex items-center gap-2">
                <span>Deep Work таймер</span>
                <span className="font-mono text-sm text-[#F4EFE6] tabular-nums">{deepWorkFmt}</span>
              </div>
              <p className="text-[11px] text-[#CFE2D7]/80 truncate">
                Таймер не начисляет XP сам — переносит реальные минуты в карточку навыка (нужен артефакт/URL)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <select
              value={deepWorkSkillId}
              onChange={(e) => setDeepWorkSkillId(e.target.value)}
              aria-label="Навык для Deep Work таймера"
              className="min-h-[34px] max-w-[160px] rounded-lg bg-[#081711] border border-[#5C4018] px-2 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#E6B566]"
            >
              {state.profession.skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleDeepWorkTimer}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1 border ${
                deepWorkRunning
                  ? 'bg-amber-600/90 text-[#081711] border-amber-300'
                  : 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
              }`}
            >
              {deepWorkRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{deepWorkRunning ? 'Пауза' : 'Старт'}</span>
            </button>
            <button
              type="button"
              disabled={deepWorkComputedMinutes <= 0}
              onClick={applyDeepWorkMinutesToSkill}
              className="min-h-[34px] px-2.5 rounded-lg bg-emerald-900/75 border border-emerald-400/50 text-emerald-100 text-xs font-semibold disabled:opacity-40"
            >
              Вставить {deepWorkComputedMinutes > 0 ? `(${deepWorkComputedMinutes}м)` : ''}
            </button>
            {deepWorkTotalSec > 0 && (
              <button
                type="button"
                onClick={resetDeepWorkTimer}
                className="w-8 h-8 rounded-lg bg-[#081711] border border-[#5C4018] text-[#CFE2D7] flex items-center justify-center"
                title="Сбросить таймер"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {state.profession.skills.map((skill) => {
            const pct = Math.min(100, Math.round((skill.xp / skill.maxXp) * 100));
            const rawMinutes = skillMinutes[skill.id] ?? '';
            const parsedMinutes =
              rawMinutes.trim() === '' ? 0 : Math.max(0, Math.round(Number(rawMinutes) || 0));
            const proofText = skillProofs[skill.id] ?? '';
            const proofCheck = validateProofText(proofText);
            const autoResult = calculateFocusAutoC(parsedMinutes);
            const previewScore = calculateActionScore(state, 45, skill.category, autoResult.c);
            const canSubmit = parsedMinutes > 0 && proofCheck.valid;

            const missingReasons: string[] = [];
            if (parsedMinutes <= 0) missingReasons.push('введите минуты (> 0)');
            if (!proofCheck.valid)
              missingReasons.push(`факт/артефакт (ещё ${proofCheck.remaining} симв.)`);

            return (
              <div
                key={skill.id}
                className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#F4EFE6] flex items-center gap-1.5">
                      <Cpu className="w-4 h-4 text-[#C88A3B] shrink-0" />
                      <span>{skill.name}</span>
                    </h3>
                    <span className="font-mono text-xs font-bold text-[#E6B566] tabular-nums">
                      Ур. {skill.level}
                    </span>
                  </div>
                  <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">{skill.description}</p>
                  <div className="space-y-1 pt-0.5">
                    <div className="flex justify-between text-[11px] font-mono text-[#CFE2D7]/75 tabular-nums">
                      <span>Прогресс навыка</span>
                      <span>
                        {skill.xp}/{skill.maxXp} XP
                      </span>
                    </div>
                    <div className="h-2 rounded-sm bg-[#143528] border border-[#5C4018] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#5C4018] to-[#E6B566] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Proof-of-Action Practice Form */}
                <div className="space-y-2 pt-2 border-t border-[#5C4018]">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={480}
                      inputMode="numeric"
                      value={rawMinutes}
                      onChange={(e) =>
                        setSkillMinutes((prev) => ({ ...prev, [skill.id]: e.target.value }))
                      }
                      placeholder="Мин"
                      className="w-20 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-sm font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                      aria-label={`Фактические минуты практики ${skill.name}`}
                    />
                    <div className="flex-1 text-[11px] font-mono tabular-nums text-[#CFE2D7]/75 leading-tight">
                      {parsedMinutes > 0 ? (
                        <>
                          <span className="text-[#E6B566] font-bold">
                            Авто-C {autoResult.c.toFixed(1)}× ({autoResult.tierLabel})
                          </span>
                          <div>Ожидаемо: +{previewScore.finalXp} XP</div>
                        </>
                      ) : (
                        <span>0 мин = 0 XP · введите факт</span>
                      )}
                    </div>
                  </div>

                  <input
                    type="text"
                    value={proofText}
                    onChange={(e) =>
                      setSkillProofs((prev) => ({ ...prev, [skill.id]: e.target.value }))
                    }
                    placeholder={`Что сделано / ссылка / артефакт (мин. ${MIN_PROOF_LENGTH} симв.)`}
                    className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    aria-label={`Подтверждение практики ${skill.name}`}
                  />

                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={(e) => {
                      if (!canSubmit) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      onTrainSkill(skill, parsedMinutes, proofCheck.trimmed, {
                        x: rect.left + rect.width / 2,
                        y: rect.top,
                      });
                      setSkillMinutes((prev) => ({ ...prev, [skill.id]: '' }));
                      setSkillProofs((prev) => ({ ...prev, [skill.id]: '' }));
                    }}
                    className="btn-3d-navy w-full min-h-[42px] rounded-lg text-xs text-[#E6B566] flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>
                      {canSubmit
                        ? `Зачесть ${parsedMinutes} мин (+${previewScore.finalXp} XP)`
                        : 'Зачесть практику по факту'}
                    </span>
                  </button>

                  {!canSubmit && (
                    <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Нужно: {missingReasons.join(' · ')}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Books & Articles Library — Honest Tracking */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-[#C88A3B]" />
              Книги и Статьи (Честный учёт и баффы)
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Прочитано полностью: {completedBooks}/{state.books.length}
              {summaryBooks > 0 ? ` · Конспектов: ${summaryBooks}` : ''} · Конспект даёт XP, а постоянные баффы статов открываются только после полного прочтения
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddBook((v) => !v)}
            className="btn-3d-gold min-h-[42px] px-3.5 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Добавить книгу/статью</span>
          </button>
        </div>

        {showAddBook && (
          <form
            onSubmit={handleSubmitBook}
            className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/35 p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Название книги или статьи (мин. 3 симв.)"
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                required
              />
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Автор / источник"
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as 'book' | 'article')}
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6]"
              >
                <option value="book">Книга</option>
                <option value="article">Статья / Методичка</option>
              </select>
              <select
                value={statA}
                onChange={(e) => setStatA(e.target.value as StatKey)}
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6]"
              >
                {(Object.keys(STAT_META) as StatKey[]).map((k) => (
                  <option key={k} value={k}>
                    Бонус 1: {STAT_META[k].label} (+2)
                  </option>
                ))}
              </select>
              <select
                value={statB}
                onChange={(e) => setStatB(e.target.value as StatKey)}
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6]"
              >
                {(Object.keys(STAT_META) as StatKey[]).map((k) => (
                  <option key={k} value={k}>
                    Бонус 2: {STAT_META[k].label} (+2)
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              value={takeaway}
              onChange={(e) => setTakeaway(e.target.value)}
              placeholder={`Зачем читаю / какую задачу решает (мин. ${MIN_PROOF_LENGTH} симв.)`}
              className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              {!canSubmitNewBook ? (
                <span className="text-[11px] text-amber-300/90">
                  Укажите название и цель чтения (мин. {MIN_PROOF_LENGTH} симв.)
                </span>
              ) : (
                <span className="text-[11px] text-emerald-300">
                  Добавится со статусом «Не начато» и прогрессом 0%
                </span>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddBook(false)}
                  className="btn-3d-navy rounded-lg px-3.5 min-h-[40px] text-xs"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={!canSubmitNewBook}
                  className="btn-3d-gold rounded-lg px-4 min-h-[40px] text-xs disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  Сохранить
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#5C4018]">
          {state.books.map((book) => {
            const savedStatus = resolveBookStatus(book);
            const bonusEntries = Object.entries(book.bonuses) as [StatKey, number][];
            const draftStatus = bookDraftStatus[book.id] ?? savedStatus;
            const draftPct =
              draftStatus === 'not_started'
                ? 0
                : draftStatus === 'completed'
                  ? 100
                  : (bookDraftProgress[book.id] ?? book.progress);
            const draftTakeaway = bookDraftTakeaway[book.id] ?? book.takeaway;
            const proofCheck = validateProofText(draftTakeaway);

            const hasChanges =
              draftStatus !== savedStatus ||
              draftPct !== book.progress ||
              draftTakeaway.trim() !== book.takeaway.trim();

            const needsTakeawayValidation = draftStatus !== 'not_started';
            const canSave = hasChanges && (!needsTakeawayValidation || proofCheck.valid);

            const isCompletedCollapsed =
              savedStatus === 'completed' && !editingCompletedId[book.id];
            const showSavedBadge = savedNoticeId === book.id;

            return (
              <div key={book.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#CFE2D7]/75">
                      <span>
                        {book.kind === 'book' ? 'Книга' : 'Статья'} · {book.author}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${getStatusBadgeClasses(
                          savedStatus
                        )}`}
                      >
                        {BOOK_STATUS_META[savedStatus].label}
                        {savedStatus === 'in_progress' ? ` · ${book.progress}%` : ''}
                        {savedStatus === 'completed' ? ' · 100%' : ''}
                        {savedStatus === 'not_started' ? ' · 0%' : ''}
                        {savedStatus === 'summary' && book.progress > 0
                          ? ` · оригинал ${book.progress}%`
                          : ''}
                      </span>
                      {showSavedBadge && (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                          <Check className="w-3.5 h-3.5" />
                          <span>Сохранено</span>
                        </span>
                      )}
                    </div>

                    <h4 className="text-sm sm:text-base font-bold text-[#F4EFE6]">{book.title}</h4>
                    <p className="text-xs text-[#CFE2D7] leading-relaxed">{book.takeaway}</p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums pt-0.5">
                      {bonusEntries.map(([st, val]) => (
                        <span
                          key={st}
                          className={
                            savedStatus === 'completed'
                              ? 'text-emerald-300 font-semibold'
                              : 'text-[#CFE2D7]/75'
                          }
                        >
                          {STAT_META[st].label} +{val}
                        </span>
                      ))}
                      <span className="font-sans text-[11px] text-[#CFE2D7]/75">
                        {savedStatus === 'completed'
                          ? '· Бафф активен'
                          : savedStatus === 'summary'
                            ? '· Конспект (только XP; бафф откроется при полном прочтении)'
                            : '· Бафф откроется при статусе «Прочитано полностью»'}
                      </span>
                    </div>
                  </div>

                  {savedStatus === 'completed' && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingCompletedId((prev) => ({
                          ...prev,
                          [book.id]: !prev[book.id],
                        }))
                      }
                      className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-[#F4EFE6]/90 flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{isCompletedCollapsed ? 'Изменить статус' : 'Свернуть'}</span>
                    </button>
                  )}
                </div>

                {!isCompletedCollapsed && (
                  <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3 space-y-3">
                    {/* Explicit 4-Format / Status Selector */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-[#CFE2D7]/75 font-medium">
                        Формат / статус изучения:
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {BOOK_STATUS_ORDER.map((statusOption) => {
                          const active = draftStatus === statusOption;
                          return (
                            <button
                              key={statusOption}
                              type="button"
                              onClick={() => handleSelectBookStatus(book, statusOption)}
                              className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-[11px] font-medium text-left sm:text-center transition-colors ${
                                active
                                  ? statusOption === 'completed'
                                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200 font-semibold'
                                    : statusOption === 'summary'
                                      ? 'bg-[#C88A3B]/20 border-[#E6B566]/70 text-[#E6B566] font-semibold'
                                      : statusOption === 'in_progress'
                                        ? 'bg-[#C88A3B]/20 border-[#E6B566]/70 text-[#E6B566] font-semibold'
                                        : 'bg-[#143528] border-[#C88A3B]/60 text-[#F4EFE6] font-semibold'
                                  : 'bg-[#0E291E]/70 border-[#5C4018] text-[#CFE2D7]/75 hover:text-[#F4EFE6]'
                              }`}
                            >
                              {BOOK_STATUS_META[statusOption].shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Progress Slider — strictly honest per format */}
                    {draftStatus === 'in_progress' && (
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-[#CFE2D7]/75 shrink-0">
                          Прогресс чтения:
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={95}
                          step={5}
                          value={Math.min(95, draftPct)}
                          onChange={(e) =>
                            setBookDraftProgress((prev) => ({
                              ...prev,
                              [book.id]: Number(e.target.value),
                            }))
                          }
                          className="deco-slider flex-1"
                          aria-label={`Прогресс чтения ${book.title}`}
                        />
                        <span className="font-mono text-xs text-[#E6B566] font-bold tabular-nums w-10 text-right">
                          {Math.min(95, draftPct)}%
                        </span>
                      </div>
                    )}

                    {draftStatus === 'summary' && (
                      <div className="rounded-md bg-[#143528] border border-[#C88A3B]/45 px-2.5 py-2 text-[11px] text-[#E6B566] flex items-start gap-2">
                        <FileText className="w-3.5 h-3.5 text-[#E6B566] shrink-0 mt-0.5" />
                        <span>
                          Краткое содержание / конспект учитывается отдельно (прогресс полного текста остаётся{' '}
                          <strong className="font-mono">{draftPct}%</strong>). При сохранении вывода начисляется XP, а баффы статов откроются после полного прочтения.
                        </span>
                      </div>
                    )}

                    {/* Takeaway / Practical Proof Input */}
                    <div className="space-y-1">
                      <label
                        htmlFor={`book-takeaway-${book.id}`}
                        className="text-[11px] text-[#CFE2D7]/75 block"
                      >
                        Практический вывод / конспект:
                      </label>
                      <input
                        id={`book-takeaway-${book.id}`}
                        type="text"
                        value={draftTakeaway}
                        onChange={(e) =>
                          setBookDraftTakeaway((prev) => ({
                            ...prev,
                            [book.id]: e.target.value,
                          }))
                        }
                        placeholder={`Ключевой тезис / что внедрю на практике (мин. ${MIN_PROOF_LENGTH} симв.)`}
                        className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] text-[#CFE2D7]/75">
                        {needsTakeawayValidation && !proofCheck.valid ? (
                          <span className="text-amber-300/90 inline-flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{proofCheck.reason}</span>
                          </span>
                        ) : !hasChanges ? (
                          <span>Измените статус, прогресс или вывод, чтобы сохранить</span>
                        ) : draftStatus === 'completed' ? (
                          <span className="text-emerald-300">
                            Зафиксирует 100%, начислит XP и активирует постоянный бафф статов
                          </span>
                        ) : draftStatus === 'summary' ? (
                          <span className="text-[#E6B566]">
                            Сохранит формат «Конспект» (без накрутки %) и начислит XP
                          </span>
                        ) : draftStatus === 'not_started' ? (
                          <span>Сбросит источник в «Не начато» (0%)</span>
                        ) : (
                          <span className="text-[#E6B566]">
                            Сохранит прогресс {draftPct}% и обновит вывод
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={!canSave}
                        onClick={(e) => {
                          if (!canSave) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const coords = { x: rect.left + rect.width / 2, y: rect.top };
                          const finalProgress =
                            draftStatus === 'not_started'
                              ? 0
                              : draftStatus === 'completed'
                                ? 100
                                : Math.min(95, Math.max(0, draftPct));

                          onSaveBookState(
                            book.id,
                            {
                              status: draftStatus,
                              progress: finalProgress,
                              takeaway: draftTakeaway.trim(),
                            },
                            coords
                          );

                          // Clear local draft overrides so the card reflects persisted state directly
                          setBookDraftStatus((prev) => {
                            const next = { ...prev };
                            delete next[book.id];
                            return next;
                          });
                          setBookDraftProgress((prev) => {
                            const next = { ...prev };
                            delete next[book.id];
                            return next;
                          });
                          setBookDraftTakeaway((prev) => {
                            const next = { ...prev };
                            delete next[book.id];
                            return next;
                          });
                          if (draftStatus === 'completed') {
                            setEditingCompletedId((prev) => ({ ...prev, [book.id]: false }));
                          }
                          triggerSavedNotice(book.id);
                        }}
                        className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed ${
                          draftStatus === 'completed' ? 'btn-3d-gold' : 'btn-3d-navy text-[#E6B566]'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {draftStatus === 'completed'
                            ? 'Сохранить (100% + бафф)'
                            : 'Сохранить статус и вывод'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
