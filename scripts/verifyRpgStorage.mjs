#!/usr/bin/env node
/**
 * Лёгкий сквозной проверочный скрипт для «Жадные Игры — RPG OS».
 * Подходит как для локального запуска на Compaq Presario CQ57 (`npm run verify:rpg`),
 * так и для запуска в Google Colab (`!npx tsx scripts/verifyRpgStorage.mjs`).
 *
 * Проверяет:
 *  1. Различение missing / empty_string / valid_empty / null / 0 / false / corrupted_json / incompatible_schema
 *  2. Защиту от перезаписи битого JSON — сохранение сырого payload в карантин
 *  3. Версионирование схемы (v1 -> v2) и цикл Экспорт → Валидируемый импорт (имитация перезагрузки)
 *  4. Дубли и невалидные записи полевого моста (Telegram) → карантин с сохранением payload и причины
 *  5. Глубокий RPG-движок: недосып <6.5ч (0.78x, Mana cap 72, HP -10) и снятие при сне >=7.2ч,
 *     Босс «Чистый ноль» (Вода 200 / Магазин 250 / Сосед 600), срыв/замок сетов 0% и стабилизация 50%,
 *     Ворота уровней (overflowXp), активные баффы/дебаффы и Журнал причин (CauseLog).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialState, PROD_CLEAN_START_DATE } from '../src/data/initialState.ts';
import {
  extractValidNutritionEntries,
  getParseFoodFunctionUrl,
  requestParseFood,
} from '../src/utils/foodParser.ts';
import {
  BOT_TAGS_CHEATSHEET,
  buildBotHelpText,
  classifyTelegramMessage,
  isStandaloneProofTagMessage,
  mergeTagIntoVideoNoteRow,
  rowToBridgeRecord,
} from '../tgcloud-field-bot/tgcloud/lib/classifier.js';
import {
  calculateActionScore,
  clampTotalXpByLevelGates,
  evaluateLevelGate,
  evaluateSystemCascade,
  getLevelInfo,
  getXpRequiredForLevel,
} from '../src/utils/engine.ts';
import {
  evaluateWorkoutDayConfirmations,
  findVerifiedProofForTarget,
  parseTargetSetCount,
  validateWorkoutSetConfirmation,
} from '../src/utils/proofContract.ts';
import {
  appendEventToLog,
  canAdvanceToCalendarDay,
  createEventId,
} from '../src/utils/eventLedger.ts';
import {
  applyFieldInboxRecords,
  parseFieldBridgeInput,
} from '../src/utils/fieldBridge.ts';
import { deepMergePlayerStates } from '../src/utils/googleDrive.ts';
import {
  computeHabitCycleMetrics,
  evaluateSynergyCombos,
  shiftDateKey,
} from '../src/utils/habitsAndBlindSpots.ts';
import { getLocalDateKey } from '../src/utils/pillarsCalendar.ts';
import {
  flushPendingIdbWrite,
  isLikelyEmptyDefaultState,
  markHydrationComplete,
  readAllLocalRecoverySnapshots,
  resetHydrationLockForBoot,
  selectLiveBootSnapshots,
  setActiveStorageNamespace,
  writePlayerStateToIdb,
} from '../src/utils/stateStorage.ts';
import {
  fetchPlayerStateFromSupabase,
  resolveSupabaseEnv,
  upsertPlayerStateToSupabase,
} from '../src/utils/supabaseSync.ts';
import {
  buildCauseLog,
  evaluateActiveStatusEffects,
} from '../src/utils/statusEffects.ts';
import {
  classifyValuePresence,
  inspectSerializedStatePayload,
  PLAYER_STATE_SCHEMA_VERSION,
  validateAndMigrateBackupJson,
} from '../src/utils/storageGuard.ts';

async function runStep(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    console.error(`✕ ${name}:`, err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

console.log('=== Проверка хранилища, карантина и RPG-движка «Жадные Игры» ===');

// 1. Value presence & container kind differentiation
runStep('1. Различение undefined / null / "" / 0 / false и типов контейнеров', () => {
  assert.equal(classifyValuePresence(undefined), 'missing');
  assert.equal(classifyValuePresence(null), 'null');
  assert.equal(classifyValuePresence(''), 'empty_string');
  assert.equal(classifyValuePresence('   '), 'empty_string');
  assert.equal(classifyValuePresence(0), 'zero');
  assert.equal(classifyValuePresence(false), 'false');
  assert.equal(classifyValuePresence(75.3), 'present');

  assert.equal(inspectSerializedStatePayload(null).kind, 'missing');
  assert.equal(inspectSerializedStatePayload(undefined).kind, 'missing');
  assert.equal(inspectSerializedStatePayload('').kind, 'empty_string');
  assert.equal(inspectSerializedStatePayload('{}').kind, 'valid_empty');
  assert.equal(inspectSerializedStatePayload('[]').kind, 'valid_empty');
  assert.equal(inspectSerializedStatePayload('null').kind, 'incompatible_schema');
  assert.equal(inspectSerializedStatePayload('0').kind, 'incompatible_schema');
  assert.equal(inspectSerializedStatePayload('false').kind, 'incompatible_schema');
});

// 2. Corrupted JSON & future schema -> Quarantine without wiping state
runStep('2. Битый JSON и будущая схема уходят в карантин без затирания состояния', () => {
  const broken = '{"owner":{"name":"Владимир"}, BROKEN_JSON';
  const resBroken = validateAndMigrateBackupJson(broken, 'test_corrupt_storage');
  assert.equal(resBroken.ok, false);
  assert.equal(resBroken.kind, 'corrupted_json');
  assert.ok(resBroken.quarantineRecord, 'QuarantineRecord must be created');
  assert.equal(resBroken.quarantineRecord.category, 'corrupted_storage');
  assert.equal(resBroken.quarantineRecord.rawPayload, broken);

  const futureSchema = JSON.stringify({
    schemaVersion: PLAYER_STATE_SCHEMA_VERSION + 5,
    owner: { name: 'Владимир' },
    baseStats: { strength: 30 },
  });
  const resFuture = validateAndMigrateBackupJson(futureSchema, 'test_future_schema');
  assert.equal(resFuture.ok, false);
  assert.equal(resFuture.kind, 'incompatible_schema');
  assert.equal(resFuture.quarantineRecord?.category, 'incompatible_schema');
});

// 3. Schema migration (v1 -> v2) & Export/Import reload round-trip
runStep('3. Миграция схемы v1 → v2 и цикл экспорт/импорт (перезагрузка)', () => {
  const base = createInitialState();
  const legacyV1 = { ...base, totalXp: 640 };
  delete legacyV1.schemaVersion;

  const exportedJson = JSON.stringify(legacyV1);
  const imported = validateAndMigrateBackupJson(exportedJson, 'reload_roundtrip');
  assert.equal(imported.ok, true);
  assert.equal(imported.migratedFromVersion, 1);
  assert.equal(imported.state?.schemaVersion, PLAYER_STATE_SCHEMA_VERSION);
  assert.equal(imported.state?.totalXp, 640);
});

// 4. Field bridge duplicates & invalid records -> Quarantine with payload & reason
runStep('4. Дубли и невалидные записи полевого моста попадают в карантин (без тихого сброса)', () => {
  const base = createInitialState();
  const payload = JSON.stringify({
    schema: 'zhadnie-igry.field-bridge.v1',
    records: [
      {
        externalId: 'tg_test_1',
        kind: 'action',
        title: 'Турник 4х6',
        proofText: '4 подхода по 6 повт 25 мин на площадке',
        reps: 6,
        exercise: 'pullups',
      },
      {
        externalId: 'tg_test_bad_sleep',
        kind: 'sleep',
        title: 'Сон без часов',
        proofText: 'просто текст без поля sleepHours',
      },
    ],
  });

  const parsed = parseFieldBridgeInput(payload);
  assert.equal(parsed.records.length, 2);

  const pass1 = applyFieldInboxRecords(base, parsed.records);
  assert.equal(pass1.report.importedCount, 1);
  assert.equal(pass1.report.rejectedCount, 1);
  assert.equal(pass1.report.quarantinedCount, 1);
  assert.ok(
    pass1.nextState.quarantine?.some(
      (q) => q.externalId === 'tg_test_bad_sleep' && q.category === 'invalid_record'
    )
  );

  // Repeat same batch -> tg_test_1 must be deduplicated & quarantined as duplicate_record
  const pass2 = applyFieldInboxRecords(pass1.nextState, [parsed.records[0]]);
  assert.equal(pass2.report.importedCount, 0);
  assert.equal(pass2.report.skippedDuplicates, 1);
  assert.equal(pass2.report.totalXpDelta, 0);
  assert.ok(
    pass2.nextState.quarantine?.some(
      (q) => q.externalId === 'tg_test_1' && q.category === 'duplicate_record'
    )
  );
});

// 5. Deep RPG cascade: sleep debuff 0.78x -> normalization removes debuff
runStep('5. Каскад недосыпа (<6.5ч → 0.78×, потолок Mana 72) и снятие при сне 7.8ч', () => {
  const tired = createInitialState();
  tired.owner.blackoutMode = false;
  tired.owner.sleepHours = 5.5;
  tired.resources = { hp: 80, mana: 90, spirit: 75 };

  const cascadeTired = evaluateSystemCascade(tired);
  assert.equal(cascadeTired.sleepMult, 0.78);
  assert.equal(cascadeTired.effectiveMana, 68); // 90 - 22 (severe <6h) <= 72 cap
  assert.equal(cascadeTired.effectiveHp, 70); // 80 - 10
  const effectsTired = evaluateActiveStatusEffects(tired);
  assert.ok(effectsTired.debuffs.some((d) => d.id === 'debuff_sleep'));

  const rested = { ...tired, owner: { ...tired.owner, sleepHours: 7.8 } };
  const cascadeRested = evaluateSystemCascade(rested);
  assert.equal(cascadeRested.sleepMult, 1.0);
  assert.equal(cascadeRested.effectiveMana, 90);
  const effectsRested = evaluateActiveStatusEffects(rested);
  assert.ok(!effectsRested.debuffs.some((d) => d.id === 'debuff_sleep'));

  const scoreTired = calculateActionScore(tired, 30, 'sales_finance', 1.0, {
    title: 'Код RPG OS',
    proofText: '45 мин разработки хранилища и тестов',
  });
  const scoreRested = calculateActionScore(rested, 30, 'sales_finance', 1.0, {
    title: 'Код RPG OS',
    proofText: '45 мин разработки хранилища и тестов',
  });
  assert.ok(scoreRested.finalXp > scoreTired.finalXp, 'Rested XP must exceed sleep-deprived XP');
});

// 6. Boss «Чистый ноль», Relapse 0% Set Lock, Level Gates & CauseLog
runStep('6. Босс «Чистый ноль» (1050 грн), замок сетов 0% при срыве, Ворота и CauseLog', () => {
  const st = createInitialState();
  const debtSum = st.finance.debts.reduce((s, d) => s + d.remaining, 0);
  assert.equal(debtSum, 1050, 'Starter Boss «Чистый ноль» must be 200 + 250 + 600 = 1050 грн');

  // Relapse active -> 0% sets lock & Level Gate hard ceiling (no overflow above gate threshold)
  st.totalXp = 5000;
  st.relapseControl.debuffActive = true;
  const lvlBlocked = getLevelInfo(st.totalXp, st);
  assert.equal(lvlBlocked.gateBlocked, true);
  assert.equal(lvlBlocked.currentLevelXp, 1000, 'Gate-blocked XP must be hard-capped at 1000/1000');
  assert.equal(lvlBlocked.xpForNextLevel, 1000);
  assert.equal(lvlBlocked.overflowXp, 0, 'No XP overflow above current Gate ceiling');

  const combosLocked = evaluateSynergyCombos(st);
  assert.ok(combosLocked.every((c) => c.effectiveBonusXp === 0));

  // Level 5 gate requires Boss «Чистый ноль» = 0 грн
  const gateL5Before = evaluateLevelGate(5, st);
  const bossReqBefore = gateL5Before.requirements.find((r) => r.id === 'l5_boss_zero');
  assert.equal(bossReqBefore?.passed, false);

  const stDebtFree = {
    ...st,
    finance: {
      ...st.finance,
      debts: st.finance.debts.map((d) => ({ ...d, remaining: 0 })),
    },
  };
  const gateL5After = evaluateLevelGate(5, stDebtFree);
  const bossReqAfter = gateL5After.requirements.find((r) => r.id === 'l5_boss_zero');
  assert.equal(bossReqAfter?.passed, true);

  // CauseLog builds non-empty causal entries from EventLog
  const causeLog = buildCauseLog(st, 20);
  assert.ok(causeLog.length > 0);
  assert.ok(typeof causeLog[0].whatHappened === 'string' && causeLog[0].whatHappened.length > 0);
  assert.ok(typeof causeLog[0].whyFormula === 'string' && causeLog[0].whyFormula.length > 0);
});

// 7. Full multi-domain persistence across reload/update (sleep, food, workouts/walking, measurements, finance, habits, books, quests)
runStep('7. Несгораемая сохранность всех доменов данных (сон/еда/тело/финансы/привычки/книги/квесты) при перезагрузке', () => {
  const rich = createInitialState();
  rich.owner.sleepHours = 7.4;
  rich.owner.weightKg = 74.6;
  rich.sleepHistory = [
    ...(rich.sleepHistory ?? []),
    { id: 'slp_test', date: '2026-12-05', wakeDate: '2026-12-05', hours: 7.4, quality: 'good' },
  ];
  rich.foodLog = [
    ...(rich.foodLog ?? []),
    {
      id: 'food_test',
      date: '2026-12-05',
      name: 'Яйца 3 шт + овсянка',
      calories: 480,
      protein: 28,
      fat: 18,
      carbs: 48,
      timestamp: '2026-12-05T08:15:00.000Z',
    },
  ];
  rich.workoutLog = [
    ...(rich.workoutLog ?? []),
    {
      id: 'wrk_test',
      date: '2026-12-05',
      title: 'Подтягивания + негативы',
      type: 'strength',
      durationMinutes: 35,
      feeling: 'good',
      notes: '4x5 с резинкой #5',
    },
  ];
  rich.finance.debts = rich.finance.debts.map((d) =>
    d.id === 'debt_water' ? { ...d, remaining: 0 } : d
  );

  const snapshot = JSON.stringify(rich);
  const reloaded = validateAndMigrateBackupJson(snapshot, 'full_domain_reload');
  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.state?.schemaVersion, PLAYER_STATE_SCHEMA_VERSION);
  assert.equal(reloaded.state?.owner.sleepHours, 7.4);
  assert.equal(reloaded.state?.owner.weightKg, 74.6);
  assert.ok(reloaded.state?.sleepHistory?.some((s) => s.id === 'slp_test' && s.hours === 7.4));
  assert.ok(reloaded.state?.foodLog?.some((f) => f.id === 'food_test' && f.protein === 28));
  assert.ok(reloaded.state?.workoutLog?.some((w) => w.id === 'wrk_test' && w.durationMinutes === 35));
  assert.equal(
    reloaded.state?.finance.debts.find((d) => d.id === 'debt_water')?.remaining,
    0,
    'Paid debt must remain 0 and never reset to 200 on reload'
  );
});

// Helper: lightweight mock IndexedDB + localStorage simulating iOS Safari WebKit connection drops
function installMockBrowserStorage(options = {}) {
  const lsMap = new Map();
  const idbStore = new Map();
  let openCount = 0;
  let remainingInvalidStateThrows = options.throwInvalidStateTimes ?? 0;
  let remainingTxAborts = options.abortTxTimes ?? 0;
  let failAllTransactions = Boolean(options.failAllTransactions);

  const localStorageMock = {
    get length() {
      return lsMap.size;
    },
    key(i) {
      return Array.from(lsMap.keys())[i] ?? null;
    },
    getItem(k) {
      return lsMap.has(k) ? lsMap.get(k) : null;
    },
    setItem(k, v) {
      lsMap.set(String(k), String(v));
    },
    removeItem(k) {
      lsMap.delete(String(k));
    },
    clear() {
      lsMap.clear();
    },
  };

  const indexedDBMock = {
    open() {
      openCount += 1;
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        close() {},
        onclose: null,
        onversionchange: null,
        transaction(_storeName, mode) {
          if (failAllTransactions) {
            throw new DOMException('Connection to Indexed Database server lost', 'InvalidStateError');
          }
          if (mode === 'readwrite' && remainingInvalidStateThrows > 0) {
            remainingInvalidStateThrows -= 1;
            throw new DOMException('Connection to Indexed Database server lost', 'InvalidStateError');
          }
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                get(key) {
                  const getReq = { result: idbStore.get(key), onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (mode === 'readwrite' && remainingTxAborts > 0) {
                      remainingTxAborts -= 1;
                      tx.onabort?.();
                      return;
                    }
                    getReq.onsuccess?.();
                    if (mode === 'readwrite') {
                      queueMicrotask(() => tx.oncomplete?.());
                    }
                  });
                  return getReq;
                },
                put(val, key) {
                  idbStore.set(key, structuredClone(val));
                },
                delete(key) {
                  idbStore.delete(key);
                },
                getAllKeys() {
                  const keysReq = {
                    result: Array.from(idbStore.keys()),
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => keysReq.onsuccess?.());
                  return keysReq;
                },
              };
            },
          };
          return tx;
        },
      };
      req.result = db;
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  globalThis.localStorage = localStorageMock;
  globalThis.window = { indexedDB: indexedDBMock };

  return {
    lsMap,
    idbStore,
    getOpenCount: () => openCount,
    setFailAllTransactions(v) {
      failAllTransactions = Boolean(v);
    },
  };
}

// 8. IDB reconnect after InvalidStateError & AbortError (iOS Safari tab backgrounding)
await runStep(
  '8. Переподключение IndexedDB после InvalidStateError и AbortError + корректный isLikelyEmptyDefaultState',
  async () => {
    const todayKey = getLocalDateKey();

    // Early morning sleep-only or single-habit states must NOT be classified as empty starter
    const sleepOnly = createInitialState();
    sleepOnly.sleepByDate = { [todayKey]: 7.5 };
    assert.equal(isLikelyEmptyDefaultState(sleepOnly), false, 'sleepByDate must mark state non-empty');

    const oneHabitOnly = createInitialState();
    oneHabitOnly.totalXp = 15;
    oneHabitOnly.habits = oneHabitOnly.habits.map((h) =>
      h.id === 'hab_morning_body'
        ? { ...h, completedDates: [todayKey], totalCompletedAllTime: 1, bestStreak: 1 }
        : h
    );
    assert.equal(isLikelyEmptyDefaultState(oneHabitOnly), false, 'Single habit check-in must mark state non-empty');

    // Scenario A: stale Safari IDB handle throws InvalidStateError -> resets & retries cleanly
    const mockA = installMockBrowserStorage({ throwInvalidStateTimes: 1 });
    markHydrationComplete();
    const resA = await writePlayerStateToIdb(oneHabitOnly);
    assert.equal(resA.ok, true, 'Write must succeed after InvalidStateError retry');
    assert.equal(resA.backend, 'indexeddb');
    assert.equal(mockA.getOpenCount(), 2, 'IDB must reopen after InvalidStateError');
    assert.ok(mockA.idbStore.has('player_state'), 'player_state must be written to IDB');
    assert.ok(
      mockA.lsMap.has('greedy_games_rpg_os_emergency_mirror_v1'),
      'Synchronous localStorage mirror must be written'
    );

    // Scenario B: tx.onabort (AbortError) -> resets & retries cleanly
    const mockB = installMockBrowserStorage({ abortTxTimes: 1 });
    resetHydrationLockForBoot();
    markHydrationComplete();
    const resB = await writePlayerStateToIdb(sleepOnly);
    assert.equal(resB.ok, true, 'Write must succeed after AbortError retry');
    assert.equal(resB.backend, 'indexeddb');
    assert.equal(mockB.getOpenCount(), 2, 'IDB must reopen after AbortError');
    assert.ok(mockB.idbStore.has('player_state'), 'player_state must persist after AbortError retry');
  }
);

// 9. Multi-snapshot boot (yesterday -> today): streak +1 strictly once, no duplicate day_advance, morning habits preserved
await runStep(
  '9. Многократный бут с несколькими снимками за вчера/сегодня (серия +1 ровно 1 раз, утренние привычки не сбрасываются)',
  async () => {
    const todayKey = getLocalDateKey();
    const yesterdayKey = shiftDateKey(todayKey, -1);

    const makeYesterdaySnap = (source, label, savedIso) => {
      const st = createInitialState();
      st.lastActiveDate = yesterdayKey;
      st.streakDays = 4;
      st.totalXp = 320;
      st.lastSavedAt = savedIso;
      st.habits = st.habits.map((h) =>
        h.id === 'hab_morning_body'
          ? { ...h, completedDates: [yesterdayKey], totalCompletedAllTime: 1, bestStreak: 1 }
          : h
      );
      return { source, label, state: st };
    };

    const allYesterdaySnapshots = [
      makeYesterdaySnap('idb_primary', 'primary', `${yesterdayKey}T22:10:00.000Z`),
      makeYesterdaySnap('emergency_mirror', 'mirror', `${yesterdayKey}T22:10:00.000Z`),
      makeYesterdaySnap('idb_latest_good', 'latest_good', `${yesterdayKey}T22:05:00.000Z`),
    ];

    // Boot 1: consolidate live snapshots first (resetDaily=false), then advance day ONCE
    const liveBoot1 = selectLiveBootSnapshots(allYesterdaySnapshots);
    let hydrated1 = liveBoot1[0].state;
    for (let i = 1; i < liveBoot1.length; i += 1) {
      hydrated1 = deepMergePlayerStates(hydrated1, liveBoot1[i].state);
    }
    const check1 = canAdvanceToCalendarDay(hydrated1.lastActiveDate, todayKey, hydrated1.eventLog);
    assert.equal(check1.allowed, true);
    assert.equal(check1.isConsecutiveDay, true);
    hydrated1 = {
      ...hydrated1,
      lastActiveDate: todayKey,
      streakDays: hydrated1.streakDays + 1,
      eventLog: appendEventToLog(hydrated1.eventLog, {
        id: createEventId('ev_day'),
        timestamp: '08:00',
        isoDate: todayKey,
        actionKey: `day_advance:${todayKey}`,
        title: `Новый календарный день (${todayKey}) · Серия 5`,
        detail: 'Переход дня',
        type: 'system',
      }),
      lastSavedAt: new Date().toISOString(),
    };
    assert.equal(hydrated1.streakDays, 5, 'Streak must increment 4 -> 5 strictly once');

    // Also verify deepMergePlayerStates deduplicates two different day_advance IDs for the same date
    const twinToday = {
      ...hydrated1,
      eventLog: appendEventToLog(hydrated1.eventLog, {
        id: createEventId('ev_day'),
        timestamp: '08:01',
        isoDate: todayKey,
        actionKey: `day_advance:${todayKey}`,
        title: `Дубль перехода (${todayKey})`,
        detail: 'Дубль',
        type: 'system',
      }),
    };
    const dedupMerged = deepMergePlayerStates(hydrated1, twinToday);
    const dayAdvCount = dedupMerged.eventLog.filter(
      (ev) => ev.actionKey === `day_advance:${todayKey}` && !ev.isReversal
    ).length;
    assert.equal(dayAdvCount, 1, 'day_advance for the same date must be deduplicated to 1');

    // User checks morning habit today, then reboots with stale yesterday daily_backup still in IDB
    const afterMorningHabit = {
      ...dedupMerged,
      habits: dedupMerged.habits.map((h) =>
        h.id === 'hab_morning_body'
          ? {
              ...h,
              completedDates: [yesterdayKey, todayKey],
              totalCompletedAllTime: 2,
              bestStreak: 2,
            }
          : h
      ),
      lastSavedAt: new Date(Date.now() + 2000).toISOString(),
    };

    const boot2Snapshots = [
      { source: 'idb_primary', label: 'primary', state: afterMorningHabit },
      { source: 'emergency_mirror', label: 'mirror', state: afterMorningHabit },
      makeYesterdaySnap('idb_latest_good', 'stale_latest_good', `${yesterdayKey}T20:00:00.000Z`),
    ];
    const liveBoot2 = selectLiveBootSnapshots(boot2Snapshots);
    assert.equal(
      liveBoot2.every((s) => s.source !== 'idb_latest_good'),
      true,
      'Stale recovery backup must not be mixed into live heads on normal boot'
    );
    let hydrated2 = liveBoot2[0].state;
    for (let i = 1; i < liveBoot2.length; i += 1) {
      hydrated2 = deepMergePlayerStates(hydrated2, liveBoot2[i].state);
    }
    const check2 = canAdvanceToCalendarDay(hydrated2.lastActiveDate, todayKey, hydrated2.eventLog);
    assert.equal(check2.allowed, false, 'Second boot on same day must NOT advance day again');
    assert.equal(hydrated2.streakDays, 5, 'Streak must remain 5 without duplicate increment');

    const morningHabit = hydrated2.habits.find((h) => h.id === 'hab_morning_body');
    const metrics = computeHabitCycleMetrics(morningHabit, todayKey);
    assert.equal(metrics.completedToday, true, 'Morning habit must stay completed today');
    assert.equal(metrics.currentStreak, 2, 'Morning habit consecutive streak must be 2');
    assert.equal(morningHabit.totalCompletedAllTime, 2, 'Total check-ins must stay exact (2)');
  }
);

// 10. Full chain: morning habit -> sleep -> food -> pagehide (with suspended IDB) -> cold start
await runStep(
  '10. Цепочка: утренняя привычка → сон → еда → pagehide (при оборванной IDB) → холодный старт',
  async () => {
    const todayKey = getLocalDateKey();
    const mock = installMockBrowserStorage();
    resetHydrationLockForBoot();
    markHydrationComplete();

    // 1) Mark morning habit
    const s1 = createInitialState();
    s1.streakDays = 3;
    s1.lastActiveDate = todayKey;
    s1.totalXp = 15;
    s1.habits = s1.habits.map((h) =>
      h.id === 'hab_morning_body'
        ? { ...h, completedDates: [todayKey], totalCompletedAllTime: 1, bestStreak: 1 }
        : h
    );
    s1.lastSavedAt = new Date(Date.now() + 1000).toISOString();
    await writePlayerStateToIdb(s1);

    // 2) Log sleep (7.6h) on top of morning habit
    const s2 = {
      ...s1,
      owner: { ...s1.owner, sleepHours: 7.6, sleepWindow: '23:10 → 06:46' },
      sleepByDate: { [todayKey]: 7.6 },
      sleepLogByDate: {
        [todayKey]: { bedtime: '23:10', wakeTime: '06:46', hours: 7.6, recordedAt: new Date().toISOString() },
      },
      sleepManuallySetAt: new Date(Date.now() + 2000).toISOString(),
      lastSavedAt: new Date(Date.now() + 2000).toISOString(),
    };
    await writePlayerStateToIdb(s2);

    // 3) Simulate iOS Safari killing IDB connection right before food save + pagehide
    mock.setFailAllTransactions(true);
    const s3 = {
      ...s2,
      foodLog: [
        {
          id: `fd_${Date.now()}_oats`,
          name: 'Овсянка + 3 яйца',
          grams: 340,
          calories: 520,
          protein: 28,
          fat: 21,
          carbs: 54,
          timestamp: '08:30',
          isoDate: todayKey,
          recordedAt: new Date(Date.now() + 3000).toISOString(),
        },
      ],
      lastSavedAt: new Date(Date.now() + 3000).toISOString(),
    };
    // Food write + pagehide flush happen while Safari IDB is suspended
    void writePlayerStateToIdb(s3);
    flushPendingIdbWrite(s3);

    // 4) Cold start in a new Safari session (IDB comes back online, tab RAM is gone)
    mock.setFailAllTransactions(false);
    resetHydrationLockForBoot();
    const snaps = await readAllLocalRecoverySnapshots();
    const liveSnaps = selectLiveBootSnapshots(snaps);
    assert.ok(liveSnaps.length >= 1, 'Cold start must recover snapshots from IDB + localStorage mirror');

    let recovered = liveSnaps[0].state;
    for (let i = 1; i < liveSnaps.length; i += 1) {
      recovered = deepMergePlayerStates(recovered, liveSnaps[i].state);
    }

    const habitAfterBoot = recovered.habits.find((h) => h.id === 'hab_morning_body');
    assert.ok(habitAfterBoot?.completedDates.includes(todayKey), 'Morning habit must survive cold start');
    assert.equal(habitAfterBoot?.totalCompletedAllTime, 1, 'Habit total count must not duplicate');
    assert.equal(recovered.streakDays, 3, 'Streak must remain 3 without duplication');
    assert.equal(recovered.owner.sleepHours, 7.6, 'Sleep hours must survive cold start');
    assert.equal(recovered.sleepLogByDate?.[todayKey]?.hours, 7.6, 'Sleep log entry must survive cold start');
    assert.equal(recovered.foodLog.length, 1, 'Food entry saved right before pagehide must survive cold start');
    assert.equal(recovered.foodLog[0].calories, 520);
    assert.equal(recovered.foodLog[0].protein, 28);
  }
);

// 11. Supabase prod vs dev environment resolution & isolated local cache namespaces
await runStep(
  '11. Разделение окружений Supabase (prod vs dev) и изоляция локальных кэшей',
  async () => {
    assert.equal(
      resolveSupabaseEnv({ hostname: 'zhadnie-igry.app', isViteDev: false, storedOverride: null }).profileId,
      'prod'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'zhadnie-igry.app', search: '?env=dev', isViteDev: false }).profileId,
      'dev'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'zhadnie-igry.app', hash: '#dev', isViteDev: false }).profileId,
      'dev'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'localhost', isViteDev: true, storedOverride: null }).profileId,
      'dev'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'ais-dev-abc123.run.app', isViteDev: false, storedOverride: null }).profileId,
      'dev'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'preview.scf.usercontent.goog', isViteDev: false, storedOverride: null }).profileId,
      'dev'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'localhost', search: '?env=prod', isViteDev: true }).profileId,
      'prod'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'zhadnie-igry.app', isViteDev: false, storedOverride: 'dev' }).profileId,
      'dev'
    );

    // Local storage namespace isolation: writing to dev must NEVER touch prod keys
    const mock = installMockBrowserStorage();
    const todayKey = getLocalDateKey();

    setActiveStorageNamespace('prod');
    resetHydrationLockForBoot();
    markHydrationComplete();
    const prodState = createInitialState();
    prodState.totalXp = 999;
    prodState.streakDays = 7;
    prodState.sleepByDate = { [todayKey]: 8.0 };
    await writePlayerStateToIdb(prodState);

    setActiveStorageNamespace('dev');
    resetHydrationLockForBoot();
    markHydrationComplete();
    const devState = createInitialState();
    devState.totalXp = 250;
    devState.streakDays = 1;
    devState.sleepByDate = { [todayKey]: 5.5 };
    await writePlayerStateToIdb(devState);

    assert.equal(mock.idbStore.get('player_state')?.totalXp, 999, 'prod IDB state must stay isolated');
    assert.equal(mock.idbStore.get('dev__player_state')?.totalXp, 250, 'dev IDB state must use dev__ prefix');
    assert.ok(mock.lsMap.has('greedy_games_rpg_os_emergency_mirror_v1'));
    assert.ok(mock.lsMap.has('greedy_games_rpg_os_emergency_mirror_dev_v1'));

    // Reset namespace back to prod cleanly
    setActiveStorageNamespace('prod');
  }
);

// 12. Supabase PostgREST upsert/fetch, empty guard, keepalive pagehide flush & non-destructive cloud merge
await runStep(
  '12. Облачное автосохранение Supabase (upsert/fetch, keepalive на pagehide, защита от пустого стейта, merge без потерь)',
  async () => {
    const todayKey = getLocalDateKey();
    const cloudRows = new Map();
    const calls = [];

    const mockFetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', init });
      if ((init.method || 'GET') === 'POST') {
        const parsed = JSON.parse(String(init.body || '{}'));
        cloudRows.set(parsed.id, {
          id: parsed.id,
          state: parsed.state,
          updated_at: parsed.updated_at,
        });
        return { ok: true, status: 201, json: async () => [] };
      }
      const match = String(url).match(/id=eq\.([^&]+)/);
      const id = match ? decodeURIComponent(match[1]) : '';
      const row = cloudRows.get(id);
      return {
        ok: true,
        status: 200,
        json: async () => (row ? [row] : []),
      };
    };

    // 1) Empty starter state must NEVER overwrite cloud
    const emptyStarter = createInitialState();
    const blockedRes = await upsertPlayerStateToSupabase('prod', emptyStarter, {
      fetchImpl: mockFetch,
    });
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.skippedEmpty, true);
    assert.equal(calls.length, 0, 'Empty state must not send a POST to Supabase');

    // 2) Save real state with keepalive (pagehide) -> strips heavy base64 photo, writes to id='prod'
    const richProd = createInitialState();
    richProd.totalXp = 480;
    richProd.streakDays = 5;
    richProd.owner.sleepHours = 7.8;
    richProd.sleepByDate = { [todayKey]: 7.8 };
    richProd.sleepLogByDate = {
      [todayKey]: { bedtime: '23:00', wakeTime: '06:48', hours: 7.8, recordedAt: new Date().toISOString() },
    };
    richProd.sleepManuallySetAt = new Date().toISOString();
    richProd.habits = richProd.habits.map((h) =>
      h.id === 'hab_morning_body'
        ? { ...h, completedDates: [todayKey], totalCompletedAllTime: 1, bestStreak: 1 }
        : h
    );
    richProd.foodLog = [
      {
        id: `fd_${Date.now()}_supa`,
        name: 'Гречка + куриное филе',
        grams: 380,
        calories: 560,
        protein: 48,
        fat: 9,
        carbs: 68,
        timestamp: '13:15',
        isoDate: todayKey,
        photoDataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(20_000),
      },
    ];
    richProd.lastSavedAt = new Date().toISOString();

    const saveRes = await upsertPlayerStateToSupabase('prod', richProd, {
      keepalive: true,
      fetchImpl: mockFetch,
    });
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.usedKeepalive, true, 'Compact payload must use keepalive: true on pagehide');
    assert.equal(calls[0].init.keepalive, true);
    assert.equal(cloudRows.has('prod'), true);
    assert.equal(cloudRows.has('dev'), false, 'Saving prod must never touch dev row');
    assert.equal(
      cloudRows.get('prod').state.foodLog[0].photoDataUrl,
      undefined,
      'Base64 food photo must be stripped before cloud upsert'
    );

    // 3) Pull from Supabase into another device / cold browser and merge non-destructively
    const pullRes = await fetchPlayerStateFromSupabase('prod', { fetchImpl: mockFetch });
    assert.equal(pullRes.ok, true);
    assert.ok(pullRes.row, 'Must fetch saved prod row');
    assert.equal(calls[1].init.cache, 'no-store');

    const olderLocal = createInitialState();
    olderLocal.totalXp = 120;
    olderLocal.streakDays = 2;
    olderLocal.lastSavedAt = new Date(Date.now() - 3_600_000).toISOString();

    const merged = deepMergePlayerStates(olderLocal, pullRes.row.state);
    assert.equal(merged.totalXp, 480);
    assert.equal(merged.streakDays, 5);
    assert.equal(merged.owner.sleepHours, 7.8);
    assert.equal(merged.foodLog.length, 1);
    assert.equal(
      merged.habits.find((h) => h.id === 'hab_morning_body')?.completedDates.includes(todayKey),
      true
    );
  }
);

// 13. L2 XP progression (1000 XP for L1->2, strictly increasing upward) + hard Gate ceiling (Math.min)
await runStep('13. Шкала XP в стиле L2 (1000 XP на 1→2 и рост вверх) + жёсткий потолок на Воротах', () => {
  assert.equal(getXpRequiredForLevel(1), 1000, 'L1->2 must require 1000 XP');
  let prevReq = getXpRequiredForLevel(1);
  for (let lvl = 2; lvl <= 10; lvl += 1) {
    const nextReq = getXpRequiredForLevel(lvl);
    assert.ok(nextReq > prevReq, `L${lvl}->${lvl + 1} (${nextReq}) must exceed previous (${prevReq})`);
    prevReq = nextReq;
  }

  // Player at Level 1 with unpassed Gate 2 cannot accumulate XP past 1000
  const st = createInitialState();
  st.totalXp = 960;
  st.streakDays = 0;
  st.relapseControl.cleanDaysStreak = 0;
  const capRes = clampTotalXpByLevelGates(st.totalXp + 150, st);
  assert.equal(capRes.cappedByGate, true);
  assert.equal(capRes.blockedTargetLevel, 2);
  assert.equal(capRes.clampedTotalXp, 1000, 'totalXp must clamp with Math.min at 1000 while Gate 2 is open');

  const infoAtCap = getLevelInfo(capRes.clampedTotalXp, { ...st, totalXp: capRes.clampedTotalXp });
  assert.equal(infoAtCap.level, 1);
  assert.equal(infoAtCap.gateBlocked, true);
  assert.equal(infoAtCap.currentLevelXp, 1000);
  assert.equal(infoAtCap.xpForNextLevel, 1000);
  assert.equal(infoAtCap.overflowXp, 0);

  // Once Gate 2 requirements pass, Level 2 unlocks cleanly and next threshold is > 1000
  const gatePassedState = {
    ...st,
    totalXp: 1120,
    streakDays: 3,
    relapseControl: { ...st.relapseControl, debuffActive: false, cleanDaysStreak: 3 },
    resources: { hp: 80, mana: 80, spirit: 80 },
    owner: { ...st.owner, sleepHours: 8.0, blackoutMode: false },
    eventLog: [
      ...st.eventLog,
      { id: 'ev_g1', timestamp: '10:00', title: 'Факт 1', detail: 'd', proofText: 'Подтверждённый факт №1', xpDelta: 40, type: 'quest' },
      { id: 'ev_g2', timestamp: '11:00', title: 'Факт 2', detail: 'd', proofText: 'Подтверждённый факт №2', xpDelta: 40, type: 'quest' },
      { id: 'ev_g3', timestamp: '12:00', title: 'Факт 3', detail: 'd', proofText: 'Подтверждённый факт №3', xpDelta: 40, type: 'quest' },
    ],
  };
  const infoL2 = getLevelInfo(gatePassedState.totalXp, gatePassedState);
  assert.equal(infoL2.level, 2, 'Passing Gate 2 must unlock Level 2');
  assert.equal(infoL2.currentLevelXp, 120);
  assert.equal(infoL2.xpForNextLevel, getXpRequiredForLevel(2));
  assert.ok(infoL2.xpForNextLevel > 1000);
});

// 14. Strict Proof-of-Action contract: workout set cubes (>=45s), Telegram hashtags & zero empty clicks
await runStep('14. Строгий Proof-of-Action: кубики подходов (≥45с), Telegram-контракт и запрет пустых галочек', () => {
  const st = createInitialState();
  const todayKey = getLocalDateKey();
  const day = st.workoutProgram[0];
  assert.ok(day && day.exercises.length > 0);
  const firstEx = day.exercises[0];
  const expectedSets = parseTargetSetCount(firstEx.targetSets);
  assert.ok(expectedSets >= 1);

  // Initially 0 sets confirmed -> workout cannot be closed
  const prog0 = evaluateWorkoutDayConfirmations(day, todayKey, st.workoutSetConfirmations);
  assert.equal(prog0.confirmedSets, 0);
  assert.equal(prog0.allConfirmed, false);

  // Set #1 confirmed at T=0 via video_note
  const t0 = new Date('2026-12-17T10:00:00.000Z').toISOString();
  const s1 = validateWorkoutSetConfirmation({
    existingConfirmations: [],
    dateKey: todayKey,
    programId: day.id,
    exerciseId: firstEx.id,
    setIndex: 1,
    timestampIso: t0,
    proofType: 'video_note',
    proofRef: 'tg_1001',
    hashtag: '#set1',
    source: 'telegram',
  });
  assert.equal(s1.ok, true);
  assert.ok(s1.confirmation);

  // Set #2 at T+30s MUST be rejected (< 45s minimum interval)
  const t30 = new Date('2026-12-17T10:00:30.000Z').toISOString();
  const s2TooFast = validateWorkoutSetConfirmation({
    existingConfirmations: [s1.confirmation],
    dateKey: todayKey,
    programId: day.id,
    exerciseId: firstEx.id,
    setIndex: 2,
    timestampIso: t30,
    proofType: 'video_note',
    proofRef: 'tg_1002',
    hashtag: '#set2',
    source: 'telegram',
  });
  assert.equal(s2TooFast.ok, false, 'Set interval < 45s must be rejected');
  assert.equal(s2TooFast.waitSecondsRemaining, 15);

  // Set #2 at T+50s MUST succeed
  const t50 = new Date('2026-12-17T10:00:50.000Z').toISOString();
  const s2Ok = validateWorkoutSetConfirmation({
    existingConfirmations: [s1.confirmation],
    dateKey: todayKey,
    programId: day.id,
    exerciseId: firstEx.id,
    setIndex: 2,
    timestampIso: t50,
    proofType: 'video',
    proofRef: 'tg_1003',
    hashtag: '#set2',
    source: 'telegram',
  });
  assert.equal(s2Ok.ok, true);

  // Empty click check: main step / pillar / script draft without proof -> verified=false
  assert.equal(
    findVerifiedProofForTarget(st, { dateKey: todayKey, targetType: 'main_step', targetId: 'main_step' }).verified,
    false
  );
  assert.equal(
    findVerifiedProofForTarget(st, { dateKey: todayKey, targetType: 'pillar', targetId: 'vibe_coding' }).verified,
    false
  );

  // Telegram Field Bridge enforces photo for #script_draft and timing for #set1/#set2
  const tgRecords = [
    {
      externalId: 'tg_set_1',
      kind: 'action',
      title: 'Подход 1',
      proofText: 'Турник #set1',
      tags: ['#set1'],
      mediaType: 'video_note',
      hasVoiceOrVideo: true,
      recordedAt: t0,
      isoDate: todayKey,
    },
    {
      externalId: 'tg_set_2_fast',
      kind: 'action',
      title: 'Подход 2 слишком быстро',
      proofText: 'Турник #set2',
      tags: ['#set2'],
      mediaType: 'video_note',
      hasVoiceOrVideo: true,
      recordedAt: t30,
      isoDate: todayKey,
    },
    {
      externalId: 'tg_script_no_photo',
      kind: 'action',
      title: 'Черновик сценария без фото',
      proofText: 'Написал хук выпуска #script_draft',
      tags: ['#script_draft'],
      mediaType: 'text',
      recordedAt: t50,
      isoDate: todayKey,
    },
    {
      externalId: 'tg_script_photo',
      kind: 'action',
      title: 'Черновик сценария фото',
      proofText: 'Фото листа сценария #script_draft',
      tags: ['#script_draft'],
      mediaType: 'photo',
      hasPhoto: true,
      recordedAt: t50,
      isoDate: todayKey,
    },
    {
      externalId: 'tg_pillar_code',
      kind: 'action',
      title: 'Столп кода',
      proofText: 'Коммит в GitHub https://github.com/iyoshik/Zhadnie-igry/commit/abc1234 #столп_код',
      tags: ['#столп_код'],
      artifactUrl: 'https://github.com/iyoshik/Zhadnie-igry/commit/abc1234',
      recordedAt: t50,
      isoDate: todayKey,
    },
  ];
  const { nextState: afterTg, report } = applyFieldInboxRecords(st, tgRecords);
  assert.equal(report.items.find((i) => i.externalId === 'tg_set_1')?.status, 'imported');
  assert.equal(report.items.find((i) => i.externalId === 'tg_set_2_fast')?.status, 'rejected');
  assert.equal(report.items.find((i) => i.externalId === 'tg_script_no_photo')?.status, 'rejected');
  assert.equal(report.items.find((i) => i.externalId === 'tg_script_photo')?.status, 'imported');
  assert.equal(report.items.find((i) => i.externalId === 'tg_pillar_code')?.status, 'imported');

  assert.equal(
    findVerifiedProofForTarget(afterTg, { dateKey: todayKey, targetType: 'script_draft', targetId: 'script_draft' }).verified,
    true,
    'Photo #script_draft from Telegram must unlock script draft proof'
  );
  assert.equal(
    findVerifiedProofForTarget(afterTg, { dateKey: todayKey, targetType: 'pillar', targetId: 'vibe_coding' }).verified,
    true,
    '#столп_код with GitHub link from Telegram must unlock coding pillar'
  );
});

// 15. Clean PROD start 2026-12-18, Russian tags, both video_note pairing orders & bot cheatsheet
await runStep(
  '15. Чистый старт PROD (2026-12-18), русские теги, оба порядка кружочков и шпаргалка бота',
  () => {
    // Clean PROD starter state
    const clean = createInitialState();
    assert.equal(PROD_CLEAN_START_DATE, '2026-12-18');
    assert.equal(clean.owner.startDate, '2026-12-18');
    assert.equal(clean.totalXp, 0);
    assert.equal(clean.streakDays, 0);
    assert.equal(clean.weightHistory[0]?.date, '2026-12-18');
    assert.equal(clean.eventLog.length, 1);
    assert.equal(clean.eventLog[0]?.isoDate, '2026-12-18');
    assert.equal(
      clean.eventLog.some((e) => String(e.timestamp).includes('24.11') || e.isoDate === '2026-11-24'),
      false,
      'Starter state must not contain legacy 24.11 tails'
    );
    assert.equal(clean.finance.debts.reduce((s, d) => s + d.remaining, 0), 1050);

    // GitHub Pages prod vs AI Studio preview dev resolution
    assert.equal(
      resolveSupabaseEnv({ hostname: 'iyoshik.github.io', isViteDev: false, storedOverride: null }).profileId,
      'prod'
    );
    assert.equal(
      resolveSupabaseEnv({ hostname: 'ais-dev-abc.usercontent.goog', isViteDev: false, storedOverride: null }).profileId,
      'dev'
    );

    // Order 1: tag -> video_note (#подход1 -> кружочек)
    const tagMsg1 = { chat: { id: 1 }, message_id: 201, date: 1797580800, text: '#подход1' };
    const vnMsg1 = { chat: { id: 1 }, message_id: 202, date: 1797580815, video_note: { file_id: 'vn_1' } };
    const parsedTag1 = isStandaloneProofTagMessage(tagMsg1);
    assert.ok(parsedTag1 && parsedTag1.tags.includes('#подход1'));
    const vnRow1 = mergeTagIntoVideoNoteRow(
      classifyTelegramMessage(vnMsg1),
      parsedTag1.rawText,
      parsedTag1.tags
    );
    const bridge1 = rowToBridgeRecord(vnRow1);
    assert.equal(bridge1.mediaType, 'video_note');
    assert.ok(bridge1.tags?.includes('#подход1'));

    // Order 2: video_note -> tag (кружочек -> #подход2)
    const vnMsg2 = { chat: { id: 1 }, message_id: 203, date: 1797580875, video_note: { file_id: 'vn_2' } };
    const tagMsg2 = { chat: { id: 1 }, message_id: 204, date: 1797580885, text: '#подход2' };
    const untaggedVnRow2 = classifyTelegramMessage(vnMsg2);
    assert.equal(untaggedVnRow2.mediaType, 'video_note');
    const parsedTag2 = isStandaloneProofTagMessage(tagMsg2);
    assert.ok(parsedTag2 && parsedTag2.tags.includes('#подход2'));
    const vnRow2 = mergeTagIntoVideoNoteRow(untaggedVnRow2, parsedTag2.rawText, parsedTag2.tags);
    const bridge2 = rowToBridgeRecord(vnRow2);
    assert.equal(bridge2.mediaType, 'video_note');
    assert.ok(bridge2.tags?.includes('#подход2'));

    // Apply both paired records through fieldBridge -> both sets accepted (60s >= 45s)
    const todayKey = getLocalDateKey();
    const { nextState: afterPaired, report: pairedReport } = applyFieldInboxRecords(clean, [
      { ...bridge1, isoDate: todayKey },
      { ...bridge2, isoDate: todayKey },
      {
        externalId: 'tg_ru_body',
        kind: 'action',
        title: 'Тело',
        proofText: 'Разминка #тело',
        tags: ['#тело'],
        mediaType: 'video_note',
        hasVoiceOrVideo: true,
        isoDate: todayKey,
      },
      {
        externalId: 'tg_ru_video',
        kind: 'action',
        title: 'Монтаж',
        proofText: 'Выложил черновик https://youtu.be/dQw4w9WgXcQ #видео',
        tags: ['#видео'],
        artifactUrl: 'https://youtu.be/dQw4w9WgXcQ',
        isoDate: todayKey,
      },
    ]);
    assert.equal(pairedReport.importedCount, 4);
    assert.equal(afterPaired.workoutSetConfirmations?.length, 2);
    assert.equal(
      findVerifiedProofForTarget(afterPaired, { dateKey: todayKey, targetType: 'pillar', targetId: 'body_discipline' }).verified,
      true
    );
    assert.equal(
      findVerifiedProofForTarget(afterPaired, { dateKey: todayKey, targetType: 'youtube', targetId: 'youtube' }).verified,
      true
    );

    // Bot cheatsheet contains all required Russian tags and zero AI clichés
    for (const tag of [
      '#подход1',
      '#треня',
      '#главныйшаг',
      '#тело',
      '#англ',
      '#код',
      '#доход',
      '#сценарий',
      '#видео',
      '#мысль',
      '#еда',
      '#сон',
      '#замер',
    ]) {
      assert.ok(BOT_TAGS_CHEATSHEET.includes(tag), `Cheatsheet must include ${tag}`);
    }
    const helpText = buildBotHelpText('local');
    assert.ok(helpText.includes('/tags'));
    assert.equal(/в современном мире|давайте разберёмся/i.test(helpText), false);
  }
);

// 16. Food recognition via Supabase Edge Function (parse-food): text & photo, CORS/secret hygiene, 0-kcal guard
await runStep(
  '16. Распознавание еды через Supabase Edge Function parse-food (текст + фото, 0-ккал запрет, ошибки)',
  async () => {
    const endpoint = getParseFoodFunctionUrl();
    assert.ok(
      endpoint.endsWith('/functions/v1/parse-food'),
      `Expected Supabase Edge Function URL, got: ${endpoint}`
    );

    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, init });
      const body = JSON.parse(String(init.body || '{}'));
      if (body.mode === 'text' && body.text === 'zero_junk') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              items: [{ name: 'Непонятная котлета', grams: 100, calories: 0, protein: 0, fat: 0, carbs: 0 }],
            }),
        };
      }
      if (body.mode === 'text' && body.text === 'missing_secret') {
        return {
          ok: false,
          status: 503,
          text: async () =>
            JSON.stringify({
              code: 'MISSING_GEMINI_API_KEY',
              error: 'На сервере Supabase не настроен секрет GEMINI_API_KEY.',
            }),
        };
      }
      if (body.mode === 'text' && body.text === 'not_deployed') {
        return {
          ok: false,
          status: 404,
          text: async () => JSON.stringify({ code: 'NOT_FOUND', message: 'Requested function was not found' }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            items: [
              {
                name: body.mode === 'photo' ? 'Гречка с курицей (фото)' : 'Макароны с котлетами',
                grams: 350,
                calories: 620,
                protein: 42,
                fat: 18,
                carbs: 72,
                isEstimated: true,
                coachNote: 'Хороший белковый приём.',
              },
              {
                name: 'Сломанная запись',
                grams: 100,
                calories: 0,
                protein: 0,
                fat: 0,
                carbs: 0,
              },
            ],
            dayNote: 'Оценка через parse-food.',
            modelUsed: 'gemini-2.5-flash',
          }),
      };
    };

    // Text request -> Edge Function + 0-kcal junk item filtered out
    const textRes = await requestParseFood({
      payload: { mode: 'text', text: 'тарелка макарон с котлетами' },
      targetDateKey: '2026-12-18',
      fetchImpl: mockFetch,
    });
    assert.equal(calls[0].url, endpoint);
    assert.ok(calls[0].init.headers.apikey, 'Must send Supabase apikey header');
    assert.equal(
      JSON.stringify(calls[0].init).includes('GEMINI_API_KEY'),
      false,
      'Client must never send GEMINI_API_KEY'
    );
    assert.equal(textRes.entries.length, 1, '0-kcal junk item must be stripped');
    assert.equal(textRes.entries[0].calories, 620);

    // Photo request -> same Edge Function with imageBase64 + mimeType + caption
    const photoRes = await requestParseFood({
      payload: {
        mode: 'photo',
        imageBase64: 'AAAA'.repeat(20),
        mimeType: 'image/jpeg',
        caption: 'гречка и 200г филе',
      },
      targetDateKey: '2026-12-18',
      fetchImpl: mockFetch,
    });
    assert.equal(calls[1].url, endpoint);
    assert.equal(photoRes.entries[0].name, 'Гречка с курицей (фото)');

    // All-zero food payload -> MUST reject, never create 0-kcal entry
    await assert.rejects(
      () =>
        requestParseFood({
          payload: { mode: 'text', text: 'zero_junk' },
          targetDateKey: '2026-12-18',
          fetchImpl: mockFetch,
        }),
      /0 ккал/
    );

    // Explicit water (0 kcal) is allowed while 0-kcal food is blocked
    const mixed = extractValidNutritionEntries(
      {
        items: [
          { name: 'Вода без газа', grams: 300, calories: 0, protein: 0, fat: 0, carbs: 0 },
          { name: 'Котлета', grams: 120, calories: 0, protein: 0, fat: 0, carbs: 0 },
        ],
      },
      '2026-12-18'
    );
    assert.equal(mixed.length, 1);
    assert.equal(mixed[0].name, 'Вода без газа');

    // Missing secret error & 404 not-deployed error report clear reason + preset hint
    await assert.rejects(
      () =>
        requestParseFood({
          payload: { mode: 'text', text: 'missing_secret' },
          targetDateKey: '2026-12-18',
          fetchImpl: mockFetch,
        }),
      /GEMINI_API_KEY.*пресет/i
    );
    await assert.rejects(
      () =>
        requestParseFood({
          payload: { mode: 'text', text: 'not_deployed' },
          targetDateKey: '2026-12-18',
          fetchImpl: mockFetch,
        }),
      /parse-food.*404.*пресет/i
    );

    // Edge Function source checks: secret strictly via Deno.env.get, CORS allowlist, dynamic ListModels discovery without hardcoded guesses
    const fnPath = path.resolve(process.cwd(), 'supabase/functions/parse-food/index.ts');
    const fnSource = fs.readFileSync(fnPath, 'utf8');
    assert.ok(fnSource.includes("Deno.env.get('GEMINI_API_KEY')"), 'Edge Function must read GEMINI_API_KEY from Deno.env');
    assert.ok(fnSource.includes("Deno.env.get('GEMINI_MODEL')"), 'Edge Function must support GEMINI_MODEL override');
    assert.ok(
      fnSource.includes('https://generativelanguage.googleapis.com/v1beta/models?key='),
      'Edge Function must dynamically discover available Gemini models via ListModels'
    );
    assert.ok(fnSource.includes("methods.includes('generateContent')"), 'Edge Function must filter models supporting generateContent');
    assert.equal(fnSource.includes('FALLBACK_GEMINI_MODELS'), false, 'Edge Function must not guess hardcoded fallback model lists');
    assert.equal(fnSource.includes('gemini-2.0-flash'), false, 'Edge Function must not reference retired gemini-2.0-flash');
    assert.ok(fnSource.includes('https://iyoshik.github.io'), 'Edge Function must allow GitHub Pages origin in CORS');
    assert.ok(fnSource.includes('localhost'), 'Edge Function must allow localhost in CORS');
    assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(fnSource), false, 'Edge Function must never hardcode Gemini keys');
  }
);

console.log('=== ВСЕ 16 ПРОВЕРОК ПРОЙДЕНЫ УСПЕШНО ===');
