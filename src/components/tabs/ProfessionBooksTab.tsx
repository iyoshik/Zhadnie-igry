import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Cpu,
  Plus,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { BookItem, PlayerState, ProfessionSkill, StatKey } from '../../types/rpg';
import {
  calculateActionScore,
  calculateFocusAutoC,
  MIN_PROOF_LENGTH,
  STAT_META,
  validateProofText,
} from '../../utils/engine';
import { buildSkillMentorAdvice } from '../../utils/advisors';

interface ProfessionBooksTabProps {
  state: PlayerState;
  onTrainSkill: (
    skill: ProfessionSkill,
    minutes: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onUpdateBookProgress: (
    bookId: string,
    progress: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onToggleBookCompleted: (
    bookId: string,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onAddBook: (book: Omit<BookItem, 'id' | 'progress' | 'completed'>) => void;
}

export const ProfessionBooksTab: React.FC<ProfessionBooksTabProps> = ({
  state,
  onTrainSkill,
  onUpdateBookProgress,
  onToggleBookCompleted,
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

  // Proof-of-action drafts for books/articles
  const [bookDraftProgress, setBookDraftProgress] = useState<Record<string, number>>({});
  const [bookProofs, setBookProofs] = useState<Record<string, string>>({});

  const completedBooks = state.books.filter((b) => b.completed).length;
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

  return (
    <div className="space-y-5">
      {/* Embedded «Наставник по навыкам» Advisor */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-2.5">
        <div className="text-sm font-bold text-[#f5d77f] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#d4af37] shrink-0" />
          <span>Наставник по навыкам · Фокус на артефакт и коммерческую пользу</span>
        </div>
        <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">{mentor.recommendation}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg bg-[#060a14]/80 border border-emerald-500/30 p-2.5 text-emerald-200 leading-relaxed">
            <span className="font-semibold text-emerald-300">Идея артефакта сегодня: </span>
            {mentor.artifactPrompt}
          </div>
          <div className="rounded-lg bg-[#060a14]/80 border border-slate-800 p-2.5 text-slate-300 leading-relaxed">
            <span className="font-semibold text-sky-300">Книги и баффы: </span>
            {mentor.booksNote}
          </div>
        </div>
      </div>

      {/* Profession Panel */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5 text-[#d4af37]" />
              <span>Основная ветка дохода · Сумма скиллов: {totalSkillLevels}</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-[#f5d77f] mt-0.5">
              {state.profession.title}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              {state.profession.rank} · Зачёт только по фактическим минутам и артефакту практики
            </p>
          </div>
          <div className="rounded-lg bg-[#060a14]/80 border border-[#d4af37]/30 px-3 py-2 text-right font-mono tabular-nums">
            <div className="text-[11px] text-slate-400 font-sans">Цель профессии</div>
            <div className="text-sm font-bold text-emerald-300">$1 000 / мес</div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {state.profession.skills.map((skill) => {
            const pct = Math.min(100, Math.round((skill.xp / skill.maxXp) * 100));
            const rawMinutes = skillMinutes[skill.id] ?? '';
            const parsedMinutes = rawMinutes.trim() === '' ? 0 : Math.max(0, Math.round(Number(rawMinutes) || 0));
            const proofText = skillProofs[skill.id] ?? '';
            const proofCheck = validateProofText(proofText);
            const autoResult = calculateFocusAutoC(parsedMinutes);
            const previewScore = calculateActionScore(state, 45, skill.category, autoResult.c);
            const canSubmit = parsedMinutes > 0 && proofCheck.valid;

            const missingReasons: string[] = [];
            if (parsedMinutes <= 0) missingReasons.push('введите минуты (> 0)');
            if (!proofCheck.valid) missingReasons.push(`факт/артефакт (ещё ${proofCheck.remaining} симв.)`);

            return (
              <div
                key={skill.id}
                className="rounded-lg bg-[#060a14]/75 border border-slate-800 p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                      <Cpu className="w-4 h-4 text-[#d4af37] shrink-0" />
                      <span>{skill.name}</span>
                    </h3>
                    <span className="font-mono text-xs font-bold text-[#f5d77f] tabular-nums">
                      Ур. {skill.level}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{skill.description}</p>
                  <div className="space-y-1 pt-0.5">
                    <div className="flex justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                      <span>Прогресс навыка</span>
                      <span>
                        {skill.xp}/{skill.maxXp} XP
                      </span>
                    </div>
                    <div className="h-2 rounded-sm bg-[#0f172a] border border-slate-700/80 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#b38b22] to-[#f5d77f] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Proof-of-Action Practice Form */}
                <div className="space-y-2 pt-2 border-t border-slate-800/80">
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
                      className="w-20 min-h-[40px] rounded-lg bg-[#0f172a] border border-slate-700 px-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
                      aria-label={`Фактические минуты практики ${skill.name}`}
                    />
                    <div className="flex-1 text-[11px] font-mono tabular-nums text-slate-400 leading-tight">
                      {parsedMinutes > 0 ? (
                        <>
                          <span className="text-[#f5d77f] font-bold">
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
                    className="w-full min-h-[40px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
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
                    className="btn-3d-navy w-full min-h-[42px] rounded-lg text-xs text-[#f5d77f] flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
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

      {/* Books & Articles Library */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#f5d77f] flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-[#d4af37]" />
              Книги и Статьи (Системные баффы)
            </h3>
            <p className="text-xs text-slate-400">
              Обновление прогресса и завершение источника требуют реального вывода или конспекта · Прочитано: {completedBooks}/{state.books.length}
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
            className="rounded-lg bg-[#060a14]/90 border border-[#d4af37]/35 p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Название книги или статьи (мин. 3 симв.)"
                className="min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
                required
              />
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Автор / источник"
                className="min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as 'book' | 'article')}
                className="min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100"
              >
                <option value="book">Книга</option>
                <option value="article">Статья / Конспект</option>
              </select>
              <select
                value={statA}
                onChange={(e) => setStatA(e.target.value as StatKey)}
                className="min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100"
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
                className="min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100"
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
              className="w-full min-h-[42px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              {!canSubmitNewBook ? (
                <span className="text-[11px] text-amber-300/90">
                  Укажите название и цель чтения (мин. {MIN_PROOF_LENGTH} симв.)
                </span>
              ) : (
                <span className="text-[11px] text-emerald-300">Готово к добавлению</span>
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

        <div className="divide-y divide-slate-800/80">
          {state.books.map((book) => {
            const bonusEntries = Object.entries(book.bonuses) as [StatKey, number][];
            const draftPct = bookDraftProgress[book.id] ?? book.progress;
            const proofVal = bookProofs[book.id] ?? '';
            const proofCheck = validateProofText(proofVal);
            const progressChanged = draftPct !== book.progress && draftPct > 0;
            const canSaveProgress = progressChanged && proofCheck.valid;
            const canCompleteBook = proofCheck.valid;

            return (
              <div key={book.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="text-[11px] text-slate-400">
                      {book.kind === 'book' ? 'Книга' : 'Статья'} · {book.author} ·{' '}
                      <span className={book.completed ? 'text-emerald-300 font-semibold' : 'text-slate-300'}>
                        {book.completed ? 'Бонус активен (100%)' : `Зафиксировано ${book.progress}%`}
                      </span>
                    </div>
                    <h4 className="text-sm sm:text-base font-bold text-slate-100">{book.title}</h4>
                    <p className="text-xs text-slate-400 leading-relaxed">{book.takeaway}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs font-mono tabular-nums text-sky-300 pt-0.5">
                      {bonusEntries.map(([st, val]) => (
                        <span key={st}>
                          {STAT_META[st].label} +{val}
                        </span>
                      ))}
                    </div>
                  </div>

                  {book.completed && (
                    <button
                      type="button"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        onToggleBookCompleted(book.id, '', {
                          x: rect.left + rect.width / 2,
                          y: rect.top,
                        });
                      }}
                      className="btn-3d-navy min-h-[40px] px-3 rounded-lg text-xs text-slate-300 flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Вернуть в чтение</span>
                    </button>
                  )}
                </div>

                {!book.completed && (
                  <div className="rounded-lg bg-[#060a14]/75 border border-slate-800/90 p-3 space-y-2.5">
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] text-slate-400 shrink-0">Новый %:</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={draftPct}
                        onChange={(e) =>
                          setBookDraftProgress((prev) => ({
                            ...prev,
                            [book.id]: Number(e.target.value),
                          }))
                        }
                        className="deco-slider flex-1"
                        aria-label={`Прогресс чтения ${book.title}`}
                      />
                      <span className="font-mono text-xs text-[#f5d77f] font-bold tabular-nums w-10 text-right">
                        {draftPct}%
                      </span>
                    </div>

                    <input
                      type="text"
                      value={proofVal}
                      onChange={(e) =>
                        setBookProofs((prev) => ({ ...prev, [book.id]: e.target.value }))
                      }
                      placeholder={`Ключевой тезис / что внедрю на практике (мин. ${MIN_PROOF_LENGTH} симв.)`}
                      className="w-full min-h-[40px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
                      aria-label={`Вывод по ${book.title}`}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canSaveProgress}
                        onClick={(e) => {
                          if (!canSaveProgress) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const coords = { x: rect.left + rect.width / 2, y: rect.top };
                          if (draftPct >= 100) {
                            onToggleBookCompleted(book.id, proofCheck.trimmed, coords);
                          } else {
                            onUpdateBookProgress(book.id, draftPct, proofCheck.trimmed, coords);
                          }
                          setBookProofs((prev) => ({ ...prev, [book.id]: '' }));
                        }}
                        className="btn-3d-navy min-h-[40px] px-3 rounded-lg text-xs text-slate-100 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        Сохранить прогресс ({draftPct}%)
                      </button>

                      <button
                        type="button"
                        disabled={!canCompleteBook}
                        onClick={(e) => {
                          if (!canCompleteBook) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          onToggleBookCompleted(book.id, proofCheck.trimmed, {
                            x: rect.left + rect.width / 2,
                            y: rect.top,
                          });
                          setBookProofs((prev) => ({ ...prev, [book.id]: '' }));
                          setBookDraftProgress((prev) => ({ ...prev, [book.id]: 100 }));
                        }}
                        className="btn-3d-gold min-h-[40px] px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Завершить и активировать бафф</span>
                      </button>
                    </div>

                    {!proofCheck.valid && (
                      <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{proofCheck.reason} — без вывода прогресс и бафф не засчитываются</span>
                      </div>
                    )}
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
