import { index, integer, real, table, text } from 'sdk/db';

/**
 * Встроенная SQLite-схема Telegram Serverless (tgcloud) для полевого пульта iPhone SE 2020.
 * Деплой: npx @tgcloud/cli push && npx @tgcloud/cli migrate
 */
export const fieldEvents = table(
  'field_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    externalId: text('external_id').unique().notNull(),
    chatId: integer('chat_id').notNull(),
    recordedAt: text('recorded_at').notNull(),
    isoDate: text('iso_date').notNull(),
    kind: text('kind').notNull(), // action | quick_fact | artifact | food | sleep | thought | metric
    title: text('title').notNull(),
    proofText: text('proof_text').notNull(),
    category: text('category'),
    tagsJson: text('tags_json').notNull(), // JSON-массив строк тегов
    artifactUrl: text('artifact_url'),
    mediaType: text('media_type').notNull(), // text | photo | voice | video_note | video | document
    hasPhoto: integer('has_photo').notNull(), // 0 | 1
    hasVoiceOrVideo: integer('has_voice_or_video').notNull(), // 0 | 1
    proofTierHint: text('proof_tier_hint').notNull(), // text_note | log_timer | photo_screen | link_artifact | video_voice_verified
    minutes: integer('minutes'),
    reps: integer('reps'),
    exercise: text('exercise'),
    sleepHours: real('sleep_hours'),
    bedtime: text('bedtime'),
    wakeTime: text('wake_time'),
    weightKg: real('weight_kg'),
    grams: integer('grams'),
    calories: integer('calories'),
    protein: integer('protein'),
    fat: integer('fat'),
    carbs: integer('carbs'),
    mood: text('mood'),
    synced: integer('synced').notNull().default(0), // 0 = ждёт импорта, 1 = принято в Zhadnie-igry
    source: text('source').notNull(),
  },
  (t) => ({
    chatSyncedIdx: index('idx_field_events_chat_synced').on(t.chatId, t.synced),
  })
);

/**
 * Приватные настройки бота в облачной SQLite (без зашивания ID/URL/секретов в репозиторий).
 * Ключи: owner_chat_id, bridge_inbox_url, field_bridge_token
 */
export const botConfig = table('bot_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});
