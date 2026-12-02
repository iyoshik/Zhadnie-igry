import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clapperboard,
  ClipboardList,
  Copy,
  Download,
  FileEdit,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { AiAdvisorRole, AiHqFavoriteItem, PlayerState } from '../../types/rpg';
import { getLevelInfo } from '../../utils/engine';
import {
  DAILY_PILLARS,
  DEFAULT_MAIN_STEP_TEXT,
  getLocalDateKey,
  resolveFoodEntryDateKey,
} from '../../utils/pillarsCalendar';
import { soundEngine } from '../../utils/sound';

interface AiHqTabProps {
  /** Read-only snapshot of PlayerState — this tab never mutates XP, stats, or sleep. */
  readonly state: Readonly<PlayerState>;
  onSaveFavorite?: (payload: {
    role: AiAdvisorRole;
    promptPreview: string;
    text: string;
  }) => void;
  onRemoveFavorite?: (favoriteId: string) => void;
  onRestoreLatestData?: () => Promise<{ ok: boolean; message: string }>;
  isRestoringData?: boolean;
}

interface AdvisorRoleConfig {
  id: AiAdvisorRole;
  title: string;
  subtitle: string;
  formatHint: string;
  placeholder: string;
  filePrefix: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ADVISOR_ROLES: AdvisorRoleConfig[] = [
  {
    id: 'scenarist',
    title: 'Сценарист',
    subtitle: 'YouTube и Shorts «Усатый ЖИФ»',
    formatHint:
      'Формат ответа: рабочее название + 3 заголовка, формат/одна мысль/фактура (Факт / Оценка / Догадка), 3 варианта входа без «всем привет», раскадровка по таймкодам (речь + экран).',
    placeholder:
      'Опиши формат (YouTube или вертикалка до 60 сек), одну мысль и реальную фактуру: цифры, тренировка, шаг по «Жадным Играм» или True-Cut, сбой...',
    filePrefix: 'scenario',
    icon: Clapperboard,
  },
  {
    id: 'copywriter',
    title: 'Копирайтер',
    subtitle: 'Посты и описания без ИИ-штампов',
    formatHint:
      'Формат ответа: 2–3 варианта первой строки / крючка, готовый текст живым разговорным языком (без канцелярита и ИИ-клише), короткая проверка Факт / Оценка / Догадка.',
    placeholder:
      'Вставь черновик поста, описание видео или сырые тезисы — перепишем в живой прямой голос без воды и штампов...',
    filePrefix: 'copy',
    icon: FileEdit,
  },
  {
    id: 'assistant',
    title: 'Ассистент',
    subtitle: 'Из хаоса заметок — в действия',
    formatHint:
      'Формат ответа: Главное (2–4 тезиса), Факты vs Оценки/Догадки, Задачи (Сегодня: 1 главное + до 5 конкретных / На неделе / Ждут ответа) и Следующий шаг прямо сейчас.',
    placeholder:
      'Скинь сырые мысли, заметки, список дел или дневной отчёт — разберём на факты и конкретные шаги без перегруза...',
    filePrefix: 'plan',
    icon: ClipboardList,
  },
  {
    id: 'researcher',
    title: 'Ресерчер',
    subtitle: 'Факты, боли и проверка гипотез',
    formatHint:
      'Формат ответа: вопрос и рамки, короткий вывод, находки по 4 углам с тегами [Факт] / [Оценка] / [Догадка], боли/дыры для ролика или продукта, что проверить руками.',
    placeholder:
      'Напиши тему ролика, гипотезу или фичу для проверки: аудитория, платформа и что уже известно...',
    filePrefix: 'research',
    icon: Search,
  },
];

interface AdvisorResult {
  role: AiAdvisorRole;
  promptPreview: string;
  text: string;
  generatedAt: string;
}

/**
 * Builds a compact read-only snapshot of today's state strictly at click time.
 * Never mutates PlayerState or touches IndexedDB / localStorage / Drive.
 */
function buildReadOnlyDaySummary(state: Readonly<PlayerState>): string {
  const todayKey = getLocalDateKey();
  const levelInfo = getLevelInfo(state.totalXp);
  const lines: string[] = [
    `Дата: ${todayKey} · Серия дней: ${state.streakDays} · Ур. ${levelInfo.level} (${state.totalXp} XP)`,
  ];

  const mainStep = state.mainStepByDate?.[todayKey];
  if (mainStep && mainStep.text && mainStep.text !== DEFAULT_MAIN_STEP_TEXT) {
    lines.push(
      `Главный шаг дня: ${mainStep.completed ? '[выполнен] ' : '[в работе] '}${mainStep.text}`
    );
  }

  const todayPillars = state.dailyPillarsByDate?.[todayKey] ?? {};
  const donePillars = DAILY_PILLARS.filter((p) => Boolean(todayPillars[p.id])).map((p) => p.title);
  const openPillars = DAILY_PILLARS.filter((p) => !todayPillars[p.id]).map((p) => p.title);
  lines.push(
    `4 Столпа: выполнено ${donePillars.length}/${DAILY_PILLARS.length}${
      donePillars.length > 0 ? ` (${donePillars.join(', ')})` : ''
    }${openPillars.length > 0 ? ` · осталось: ${openPillars.join(', ')}` : ''}`
  );

  const todaySleep = state.sleepLogByDate?.[todayKey];
  if (todaySleep) {
    lines.push(`Сон: ${todaySleep.hours.toFixed(1)} ч (${todaySleep.bedtime} → ${todaySleep.wakeTime})`);
  } else {
    const hours = state.sleepByDate?.[todayKey] ?? state.owner.sleepHours;
    lines.push(`Сон: ${hours.toFixed(1)} ч`);
  }

  if (state.todayWalkingMinutes > 0) {
    lines.push(`Ходьба сегодня: ${state.todayWalkingMinutes} мин`);
  }

  const todayFoods = state.foodLog.filter((f) => resolveFoodEntryDateKey(f) === todayKey);
  if (todayFoods.length > 0) {
    const kcal = todayFoods.reduce((sum, f) => sum + f.calories, 0);
    const protein = todayFoods.reduce((sum, f) => sum + f.protein, 0);
    lines.push(`Питание сегодня: ${todayFoods.length} приём., ${kcal} ккал, белок ${protein} г`);
  }

  if (state.owner.blackoutMode) {
    lines.push('Режим: Блэкаут / без света');
  }

  const recentThoughts = state.thoughts.slice(0, 3);
  if (recentThoughts.length > 0) {
    lines.push(
      `Последние мысли: ${recentThoughts.map((t) => t.text.slice(0, 120)).join(' | ')}`
    );
  }

  const todayEvents = state.eventLog
    .filter((ev) => ev.isoDate === todayKey)
    .slice(0, 5)
    .map((ev) => ev.title);
  if (todayEvents.length > 0) {
    lines.push(`Хроника сегодня: ${todayEvents.join('; ')}`);
  }

  return lines.join('\n');
}

function formatGeneratedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatAdvisorHttpError(status: number, serverError?: string, rawText?: string): string {
  if (serverError && serverError.trim().length > 0) {
    return serverError.trim();
  }
  if (status === 503) {
    return 'Сервер ИИ сейчас перегружен (503). Каскад резервных моделей тоже занят — повторите через 15–30 секунд.';
  }
  if (status === 429) {
    return 'Достигнут временный лимит бесплатного API (429). Подождите 20–40 секунд и повторите запрос.';
  }
  if (status === 504 || status === 408) {
    return 'Превышено время ожидания ответа от ИИ. Проверьте интернет и повторите запрос.';
  }
  if (status === 502) {
    return 'Промежуточный сервер или провайдер ИИ вернул некорректный ответ (502). Повторите через несколько секунд.';
  }
  if (status === 401 || status === 403) {
    return 'Доступ к API отклонён (401/403). Проверьте ключ API на сервере.';
  }
  const trimmedRaw = (rawText ?? '').trim();
  if (trimmedRaw.startsWith('<')) {
    return `Сервер вернул HTML-страницу ошибки вместо JSON (HTTP ${status}). Проверьте, что backend запущен.`;
  }
  return `Ошибка сервера советников (HTTP ${status}). Повторите запрос чуть позже.`;
}

function formatDateTimeStamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AiHqTab: React.FC<AiHqTabProps> = ({
  state,
  onSaveFavorite,
  onRemoveFavorite,
  onRestoreLatestData,
  isRestoringData = false,
}) => {
  const [selectedRole, setSelectedRole] = useState<AiAdvisorRole>('scenarist');
  const [inputText, setInputText] = useState('');
  const [includeDaySummary, setIncludeDaySummary] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AdvisorResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedCurrentToFav, setSavedCurrentToFav] = useState(false);
  const [copiedFavId, setCopiedFavId] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Abort any in-flight manual request only on unmount (no automatic fetch on mount)
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const activeRoleMeta =
    ADVISOR_ROLES.find((item) => item.id === selectedRole) ?? ADVISOR_ROLES[0];

  const handleCancelRequest = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightRef.current = false;
    setIsLoading(false);
  };

  const handleRunAdvisor = async () => {
    if (inFlightRef.current || isLoading) return;

    const trimmed = inputText.trim();
    if (!trimmed) {
      soundEngine.playError();
      setErrorMessage('Введите задачу, заметку или тему перед отправкой советнику.');
      return;
    }

    inFlightRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);
    setCopied(false);
    soundEngine.playClick();

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 65_000);

    try {
      const contextSummary = includeDaySummary ? buildReadOnlyDaySummary(state) : undefined;
      const response = await fetch('/api/advisors/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: selectedRole,
          input: trimmed,
          ...(contextSummary ? { contextSummary } : {}),
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let payload: {
        text?: unknown;
        role?: unknown;
        generatedAt?: unknown;
        error?: unknown;
      } | null = null;
      if (rawText.trim()) {
        try {
          payload = JSON.parse(rawText) as {
            text?: unknown;
            role?: unknown;
            generatedAt?: unknown;
            error?: unknown;
          };
        } catch {
          payload = null;
        }
      }

      if (!response.ok) {
        soundEngine.playError();
        setErrorMessage(
          formatAdvisorHttpError(
            response.status,
            typeof payload?.error === 'string' ? payload.error : undefined,
            rawText
          )
        );
        return;
      }

      if (!payload) {
        soundEngine.playError();
        setErrorMessage(
          'Сервер вернул некорректный ответ (не JSON). Проверьте соединение и повторите запрос.'
        );
        return;
      }

      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!text) {
        soundEngine.playError();
        setErrorMessage(
          typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : 'Провайдер ИИ завершил запрос без текста ответа. Повторите попытку чуть позже.'
        );
        return;
      }

      setResult({
        role: selectedRole,
        promptPreview: trimmed.slice(0, 140),
        text,
        generatedAt:
          typeof payload.generatedAt === 'string'
            ? payload.generatedAt
            : new Date().toISOString(),
      });
      setSavedCurrentToFav(false);
      soundEngine.playXpGain();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          soundEngine.playError();
          setErrorMessage(
            'Превышено время ожидания ответа от ИИ (65 сек). Сервер перегружен или пропала сеть — попробуйте повторить.'
          );
        }
        return;
      }
      soundEngine.playError();
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setErrorMessage(
        offline
          ? 'Нет подключения к интернету. Проверьте сеть и повторите запрос.'
          : err instanceof Error && err.message
            ? `Сбой сети при обращении к серверу: ${err.message}`
            : 'Не удалось связаться с сервером советников. Проверьте подключение.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const handleCopyResult = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      soundEngine.playClick();
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMessage('Не удалось скопировать в буфер обмена — выделите текст вручную.');
    }
  };

  const handleDownloadMd = () => {
    if (!result?.text) return;
    soundEngine.playClick();
    const roleCfg = ADVISOR_ROLES.find((r) => r.id === result.role) ?? activeRoleMeta;
    const dateKey = getLocalDateKey();
    const filename = `${roleCfg.filePrefix}-${dateKey}.md`;
    const blob = new Blob([result.text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    soundEngine.playClick();
    setResult(null);
    setErrorMessage(null);
    setCopied(false);
    setSavedCurrentToFav(false);
  };

  const handleSaveCurrentFavorite = () => {
    if (!result || !onSaveFavorite || savedCurrentToFav) return;
    onSaveFavorite({
      role: result.role,
      promptPreview: result.promptPreview,
      text: result.text,
    });
    setSavedCurrentToFav(true);
  };

  const handleCopyFavorite = async (fav: AiHqFavoriteItem) => {
    try {
      await navigator.clipboard.writeText(fav.text);
      soundEngine.playClick();
      setCopiedFavId(fav.id);
      window.setTimeout(() => setCopiedFavId((prev) => (prev === fav.id ? null : prev)), 2000);
    } catch {
      setErrorMessage('Не удалось скопировать избранное — выделите текст вручную.');
    }
  };

  const favorites = state.aiHqFavorites ?? [];

  const resultRoleMeta = result
    ? ADVISOR_ROLES.find((item) => item.id === result.role) ?? activeRoleMeta
    : null;

  return (
    <div className="space-y-5">
      {/* Header & Role Selector */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#f5d77f] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#d4af37] shrink-0" />
              <span>AI-Штаб / Советники</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Запросы уходят только по клику · XP и статы не меняются · Избранное автосохраняется с датой и временем
            </p>
          </div>
          {onRestoreLatestData && (
            <button
              type="button"
              disabled={isRestoringData}
              onClick={() => void onRestoreLatestData()}
              className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-xs text-emerald-200 hover:text-emerald-100 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              title="Восстановить избранное и данные из IndexedDB / Google Диска"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-emerald-300 ${isRestoringData ? 'animate-spin' : ''}`}
              />
              <span>{isRestoringData ? 'Восстанавливаем...' : 'Восстановить данные'}</span>
            </button>
          )}
        </div>

        {/* 4 Role Switchers */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {ADVISOR_ROLES.map((role) => {
            const Icon = role.icon;
            const isActive = selectedRole === role.id;
            return (
              <button
                key={role.id}
                type="button"
                disabled={isLoading}
                onClick={() => {
                  soundEngine.playClick();
                  setSelectedRole(role.id);
                  setErrorMessage(null);
                }}
                className={`text-left rounded-lg border px-3 py-2.5 transition-all disabled:opacity-60 ${
                  isActive
                    ? 'bg-[#d4af37]/18 border-[#f5d77f] text-[#f5d77f] shadow-[0_0_16px_rgba(212,175,55,0.16)]'
                    : 'bg-[#060a14]/80 border-slate-800 text-slate-300 hover:border-[#d4af37]/50 hover:text-slate-100'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{role.title}</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1 leading-snug">{role.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Role Format Hint */}
        <div className="rounded-lg bg-[#060a14]/85 border border-[#d4af37]/25 px-3 py-2.5 text-xs text-slate-300 leading-relaxed">
          <span className="font-semibold text-[#f5d77f]">{activeRoleMeta.title}:</span>{' '}
          {activeRoleMeta.formatHint}
        </div>

        {/* Input & Optional Day Context Checkbox */}
        <div className="space-y-3">
          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={activeRoleMeta.placeholder}
            rows={5}
            maxLength={12000}
            disabled={isLoading}
            className="w-full rounded-lg bg-[#060a14] border border-slate-700/90 focus:border-[#d4af37] focus:outline-none px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 resize-y disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeDaySummary}
                onChange={(e) => setIncludeDaySummary(e.target.checked)}
                disabled={isLoading}
                className="accent-[#d4af37] w-4 h-4 rounded"
              />
              <span>Подставить краткую сводку дня (read-only)</span>
            </label>

            <div className="flex items-center gap-2">
              {isLoading && (
                <button
                  type="button"
                  onClick={handleCancelRequest}
                  className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-slate-200 flex items-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Отменить</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleRunAdvisor()}
                disabled={isLoading || inputText.trim().length === 0}
                className="btn-3d-gold min-h-[38px] px-4 rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Готовим разбор...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Спросить: {activeRoleMeta.title}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Error Notice */}
        {errorMessage && (
          <div className="rounded-lg bg-rose-950/45 border border-rose-500/50 px-3 py-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
        )}
      </div>

      {/* Advisor Output (ephemeral local state only — never persisted) */}
      {result && resultRoleMeta && (
        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3 border-[#d4af37]/45">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-display text-base font-bold text-[#f5d77f]">
                Ответ: {resultRoleMeta.title}
              </span>
              {result.generatedAt && (
                <span className="font-mono text-[11px] text-slate-400">
                  · {formatGeneratedAt(result.generatedAt)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {onSaveFavorite && (
                <button
                  type="button"
                  disabled={savedCurrentToFav}
                  onClick={handleSaveCurrentFavorite}
                  className={
                    savedCurrentToFav
                      ? 'min-h-[34px] px-2.5 rounded-md text-xs bg-emerald-950/50 border border-emerald-500/45 text-emerald-300 flex items-center gap-1.5 cursor-default'
                      : 'btn-3d-gold min-h-[34px] px-2.5 rounded-md text-xs font-bold flex items-center gap-1.5'
                  }
                >
                  <Star className="w-3.5 h-3.5" />
                  <span>{savedCurrentToFav ? 'В избранном' : 'В избранное'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyResult()}
                className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-xs text-slate-200 flex items-center gap-1.5"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                    <span className="text-emerald-300">Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#d4af37]" />
                    <span>Копировать текст</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadMd}
                className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-xs text-[#f5d77f] flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать .md</span>
              </button>

              <button
                type="button"
                onClick={handleClear}
                className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-xs text-slate-300 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Очистить</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-[#060a14]/90 border border-slate-800 p-3.5 text-xs sm:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed font-sans select-text">
            {result.text}
          </div>

          <p className="text-[11px] text-slate-500">
            Текущий ответ хранится в памяти вкладки; нажмите «В избранное», чтобы сохранить его с датой и временем в IndexedDB и Google Диск.
          </p>
        </div>
      )}

      {/* Saved Favorites with Local Date & Timestamp (persisted in IndexedDB + Google Drive) */}
      {favorites.length > 0 && (
        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3 border-[#d4af37]/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#f5d77f]">
              <Star className="w-4 h-4 text-[#d4af37]" />
              <span>Избранное AI-Штаба ({favorites.length})</span>
            </div>
            <span className="text-[10px] font-mono text-emerald-300/80">
              Автосохранено в IndexedDB + Drive
            </span>
          </div>

          <div className="space-y-2">
            {favorites.map((fav) => {
              const roleMeta = ADVISOR_ROLES.find((r) => r.id === fav.role) ?? ADVISOR_ROLES[0];
              return (
                <div
                  key={fav.id}
                  className="rounded-lg bg-[#060a14]/85 border border-slate-800 p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-[#f5d77f]">{roleMeta.title}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          · {fav.isoDate} ({formatDateTimeStamp(fav.recordedAt)})
                        </span>
                      </div>
                      {fav.promptPreview && (
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">
                          {fav.promptPreview}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          setSelectedRole(fav.role);
                          setResult({
                            role: fav.role,
                            promptPreview: fav.promptPreview,
                            text: fav.text,
                            generatedAt: fav.recordedAt,
                          });
                          setSavedCurrentToFav(true);
                        }}
                        className="btn-3d-navy min-h-[30px] px-2 rounded-md text-[11px] text-[#f5d77f]"
                      >
                        Открыть
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyFavorite(fav)}
                        className="btn-3d-navy min-h-[30px] px-2 rounded-md text-[11px] text-slate-200 flex items-center gap-1"
                      >
                        {copiedFavId === fav.id ? (
                          <Check className="w-3 h-3 text-emerald-300" />
                        ) : (
                          <Copy className="w-3 h-3 text-[#d4af37]" />
                        )}
                      </button>
                      {onRemoveFavorite && (
                        <button
                          type="button"
                          onClick={() => onRemoveFavorite(fav.id)}
                          className="min-w-[30px] min-h-[30px] rounded-md bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 flex items-center justify-center"
                          aria-label="Удалить из избранного"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
