#!/usr/bin/env node
/**
 * Быстрая проверка модуля «Разговорный тренер английского» (без траты квоты Gemini API):
 * - изоляция обычных полевых сообщений в режиме idle
 * - команды /english (Фаза 1), /english_status, /english_reset
 * - хранилище english_state / english_profile / english_memory
 * - реальная озвучка edge-tts + конвертация ffmpeg в Telegram .ogg (Opus)
 * - совместимость записи XP с реальным движком «Жадные Игры» (fieldBridge.ts)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  handleEnglishTrainerInput,
  isEnglishModeActive,
} from '../server/englishTrainer.ts';
import {
  appendEnglishXpToFieldInbox,
  getEnglishChatBucket,
  mergeMistakesIntoMemory,
  mergeVocabularyIntoMemory,
  pickReviewItems,
  resolveFieldInboxPath,
  saveEnglishChatBucket,
} from '../server/englishTrainerStorage.ts';
import { synthesizeEnglishVoiceOgg } from '../server/englishTts.ts';
import { createInitialState } from '../src/data/initialState.ts';
import {
  applyFieldInboxRecords,
  parseFieldBridgeInput,
} from '../src/utils/fieldBridge.ts';

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'en-trainer-verify-'));
  process.env.ENGLISH_TRAINER_DATA_DIR = tmpDir;

  console.log('=== Проверка модуля «Разговорный тренер английского» ===');

  try {
    // 1. В режиме idle обычные полевые сообщения не перехватываются
    const ignored = await handleEnglishTrainerInput({
      chatId: 'smoke_user',
      text: 'Турник 4х6 #турник',
    });
    assert.equal(ignored.handled, false);
    assert.equal(isEnglishModeActive('smoke_user'), false);
    console.log('✓ 1. Обычные полевые сообщения не перехватываются в режиме idle');

    // 2. /english без профиля запускает Фазу 1 (знакомство/калибровка)
    const startCal = await handleEnglishTrainerInput({
      chatId: 'smoke_user',
      text: '/english',
    });
    assert.equal(startCal.handled, true);
    assert.equal(startCal.mode, 'calibrating');
    assert.equal(isEnglishModeActive('smoke_user'), true);
    assert.ok(startCal.textReply.includes('5–7'));
    console.log('✓ 2. /english без профиля запускает Фазу 1 (калибровка на 5–7 сообщений)');

    // 3. /english_status и /english_reset
    const statusRes = await handleEnglishTrainerInput({
      chatId: 'smoke_user',
      text: '/english_status',
    });
    assert.equal(statusRes.handled, true);
    assert.ok(statusRes.textReply.includes('калибровка'));

    const resetRes = await handleEnglishTrainerInput({
      chatId: 'smoke_user',
      text: '/english_reset',
    });
    assert.equal(resetRes.handled, true);
    assert.equal(resetRes.mode, 'idle');
    assert.equal(isEnglishModeActive('smoke_user'), false);
    console.log('✓ 3. /english_status и /english_reset сбрасывают профиль и состояние');

    // 4. Хранилище: english_state, english_profile, english_memory
    const bucket = getEnglishChatBucket('smoke_user');
    bucket.english_profile = {
      level: 'A2',
      interests: ['YouTube', 'AI-разработка', 'турник'],
      goals: ['разговорный без ступора'],
      correctionStyle: 'мягко, максимум одна правка за ход',
      starterTopic: 'Filming videos',
      summary: 'Тестовый профиль.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    bucket.english_memory.mistakes = mergeMistakesIntoMemory([], [
      { wrong: 'I go yesterday', right: 'I went yesterday', note: 'Past Simple' },
    ]).mistakes;
    bucket.english_memory.vocabulary = mergeVocabularyIntoMemory([], [
      { word: 'pull-ups', translation: 'подтягивания', example: 'I did 20 pull-ups today.' },
    ]).vocabulary;
    saveEnglishChatBucket('smoke_user', bucket);

    const reloaded = getEnglishChatBucket('smoke_user');
    assert.equal(reloaded.english_profile?.level, 'A2');
    const review = pickReviewItems(reloaded.english_memory);
    assert.equal(review.mistakes.length, 1);
    assert.equal(review.words.length, 1);
    console.log('✓ 4. JSON-хранилище (english_state / english_profile / english_memory) работает');

    // 5. Озвучка через бесплатный edge-tts + конвертация ffmpeg в .ogg (Opus)
    const voice = await synthesizeEnglishVoiceOgg(
      'Nice work! How was your workout on the pull-up bar today?'
    );
    assert.ok(voice && voice.buffer.length > 500, 'Ожидался непустой аудиобуфер');
    assert.equal(voice.mimeType, 'audio/ogg');
    assert.equal(voice.buffer.subarray(0, 4).toString('ascii'), 'OggS');
    console.log(
      `✓ 5. edge-tts + ffmpeg собрал валидный Telegram .ogg (Opus): ${voice.buffer.length} байт (${voice.engine})`
    );

    // 6. Начисление XP через полевой мост fieldBridge.ts в реальный движок «Жадных Игр»
    const xpRec = {
      externalId: 'en_session_smoke_1',
      recordedAt: new Date().toISOString(),
      isoDate: '2026-12-15',
      kind: 'action',
      title: 'Разговорный английский (A2 · 12 мин)',
      proofText:
        'Сессия тренера английского: 12 мин, 6 ходов · голосовых сообщений: 3 · новые слова: pull-ups, edit, deadline',
      category: 'english',
      tags: ['#english', '#английский', '#trainer'],
      source: 'english_trainer',
      mediaType: 'voice',
      hasVoiceOrVideo: true,
      proofTierHint: 'video_voice_verified',
      minutes: 12,
      baseXp: 38,
    };
    const queued = appendEnglishXpToFieldInbox(xpRec);
    assert.equal(queued.queued, true);

    const inboxText = fs.readFileSync(resolveFieldInboxPath(), 'utf8');
    const parsed = parseFieldBridgeInput(inboxText);
    assert.equal(parsed.records.length, 1);

    const applied = applyFieldInboxRecords(createInitialState(), parsed.records);
    assert.equal(applied.report.importedCount, 1);
    assert.ok(applied.report.totalXpDelta > 0);
    assert.equal(applied.report.items[0].proofTier, 'video_voice_verified');
    console.log(
      `✓ 6. Начисление XP через fieldBridge.ts работает: +${applied.report.totalXpDelta} XP (категория english, тир T5)`
    );

    console.log('=== ВСЕ 6 ПРОВЕРОК ТРЕНЕРА ПРОЙДЕНЫ УСПЕШНО ===');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[verify-english] Ошибка:', err);
  process.exit(1);
});
