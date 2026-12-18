-- Чистый старт PROD в Supabase на 2026-12-18 («Жадные Игры — RPG OS»).
-- ВАЖНО: Запрос затрагивает СТРОГО строку id = 'prod'.
-- Строка id = 'dev' НЕ изменяется и НЕ удаляется.

BEGIN;

INSERT INTO public.player_states (id, state, updated_at)
VALUES (
  'prod',
  '{
    "version": 1,
    "schemaVersion": 2,
    "owner": {
      "name": "Владимир",
      "age": 35,
      "startDate": "2026-12-18",
      "heightCm": 183,
      "weightKg": 75.3,
      "sleepHours": 7.5,
      "sleepWindow": "23:30 → 07:30",
      "blackoutMode": false
    },
    "totalXp": 0,
    "streakDays": 0,
    "todayWalkingMinutes": 0,
    "moraleBoostActive": false,
    "lastActiveDate": "2026-12-18",
    "resources": { "hp": 80, "mana": 80, "spirit": 75 },
    "benchmarks": {
      "pullups": 0,
      "pullupsGoal": 5,
      "pushups": 8,
      "squats60s": 25
    },
    "weightHistory": [
      {
        "id": "w_point_a",
        "date": "2026-12-18",
        "weightKg": 75.3,
        "note": "Точка А · чистый старт сезона"
      }
    ],
    "foodLog": [],
    "workoutHistory": [],
    "activeWorkoutSession": null,
    "workoutSetConfirmations": [],
    "actionProofConfirmations": [],
    "thoughts": [],
    "dailyPillarsByDate": {},
    "mainStepByDate": {},
    "customPillarTasks": {},
    "sleepByDate": {},
    "sleepLogByDate": {},
    "quickActionLog": [],
    "quickActionStreaks": {},
    "quickActionTodayCounts": {},
    "relapseControl": {
      "debuffActive": false,
      "penaltyMultiplier": 0.75,
      "activeRelapseId": null,
      "cleanDaysStreak": 0,
      "lastCleanDayDate": null,
      "totalRelapsesCount": 0,
      "history": []
    },
    "finance": {
      "cashUah": 0,
      "monthlyIncomeUsd": 0,
      "monthlyIncomeGoalUsd": 1000,
      "debts": [
        { "id": "debt_water", "creditor": "Вода", "total": 200, "remaining": 200 },
        { "id": "debt_shop", "creditor": "Магазин", "total": 250, "remaining": 250 },
        { "id": "debt_neighbor", "creditor": "Сосед", "total": 600, "remaining": 600 }
      ],
      "funds": [
        { "id": "fund_pc", "name": "Фонд: Рабочий ПК / Ноутбук", "saved": 0, "target": 25000, "currency": "UAH" },
        { "id": "fund_iphone", "name": "Фонд: iPhone для съёмки", "saved": 0, "target": 20000, "currency": "UAH" },
        { "id": "fund_pillow", "name": "Подушка безопасности", "saved": 0, "target": 500, "currency": "USD" }
      ],
      "quests": [
        {
          "id": "fq_zero_boss",
          "title": "Победить Босса «Чистый ноль» (1 050 грн)",
          "description": "Погасить все три стартовых долга (Вода 200 / Магазин 250 / Сосед 600).",
          "completed": false,
          "baseXp": 150
        },
        {
          "id": "fq_first_demo",
          "title": "Собрать первое коммерческое AI-демо",
          "description": "Готовый рабочий прототип, который можно показать клиенту ссылкой или скрином.",
          "completed": false,
          "baseXp": 80
        },
        {
          "id": "fq_first_client",
          "title": "Первая оплата за AI-внедрение",
          "description": "Закрыть первый реальный чек и зафиксировать факт оплаты.",
          "completed": false,
          "baseXp": 120
        }
      ]
    },
    "youtube": {
      "channelName": "Усатый.ЖиФ",
      "subscribers": 0,
      "subscribersGoal": 1000,
      "watchHours": 0,
      "watchHoursGoal": 4000,
      "deadline": "2027-06-01"
    },
    "eventLog": [
      {
        "id": "ev_point_a_init",
        "timestamp": "18.12, 00:00",
        "isoDate": "2026-12-18",
        "recordedAt": "2026-12-18T00:00:00.000Z",
        "title": "Точка А зафиксирована (18.12.2026)",
        "detail": "Чистый старт: 75.3 кг, 0 подтягиваний, Босс «Чистый ноль» 1 050 грн (Вода 200 / Магазин 250 / Сосед 600). Цели и 4 Столпа активны.",
        "formula": "Чистый старт PROD «Жадные Игры — RPG OS» (0 XP, без тестовых хвостов)",
        "xpDelta": 0,
        "type": "system"
      }
    ],
    "dec1SleepAndFoodApplied": true,
    "booksHonestResetDone": true,
    "quarantine": [],
    "lastSavedAt": "2026-12-18T00:00:00.000Z"
  }'::jsonb,
  TIMESTAMPTZ '2026-12-18T00:00:00Z'
)
ON CONFLICT (id) DO UPDATE
SET
  state = EXCLUDED.state,
  updated_at = EXCLUDED.updated_at
WHERE public.player_states.id = 'prod';

COMMIT;

-- Проверка после выполнения (dev должен остаться нетронутым):
SELECT
  id,
  state->'owner'->>'startDate' AS start_date,
  state->>'lastActiveDate' AS last_active_date,
  (state->>'totalXp')::int AS total_xp,
  (state->>'streakDays')::int AS streak_days,
  jsonb_array_length(COALESCE(state->'eventLog', '[]'::jsonb)) AS events_count,
  updated_at
FROM public.player_states
WHERE id IN ('prod', 'dev')
ORDER BY id;
