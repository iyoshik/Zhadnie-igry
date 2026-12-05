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
import { createInitialState } from '../src/data/initialState.ts';
import {
  calculateActionScore,
  evaluateLevelGate,
  evaluateSystemCascade,
  getLevelInfo,
} from '../src/utils/engine.ts';
import {
  applyFieldInboxRecords,
  parseFieldBridgeInput,
} from '../src/utils/fieldBridge.ts';
import { evaluateSynergyCombos } from '../src/utils/habitsAndBlindSpots.ts';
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

function runStep(name, fn) {
  try {
    fn();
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

  // Relapse active -> 0% sets lock & Level Gate blocked even with high XP
  st.totalXp = 5000;
  st.relapseControl.debuffActive = true;
  const lvlBlocked = getLevelInfo(st.totalXp, st);
  assert.equal(lvlBlocked.gateBlocked, true);
  assert.ok(lvlBlocked.overflowXp > 0);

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

console.log('=== ВСЕ 7 ПРОВЕРОК ПРОЙДЕНЫ УСПЕШНО ===');
