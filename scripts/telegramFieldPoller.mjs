#!/usr/bin/env node
/**
 * Лёгкий локальный приёмник полевых записей из Telegram Bot API (getUpdates)
 * для «Жадные Игры — RPG OS» (Node.js 18+, без сторонних npm-пакетов).
 *
 * Режимы:
 *   node scripts/telegramFieldPoller.mjs --once   (разовый забор, не держит процесс в ОЗУ)
 *   node scripts/telegramFieldPoller.mjs          (непрерывный long-polling до Ctrl+C)
 *
 * Секреты читаются только из локального .env.local (в .gitignore), никогда не логируются.
 */

import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOT_TAGS_CHEATSHEET,
  buildBotHelpText,
  classifyTelegramMessage,
  isStandaloneProofTagMessage,
  mergeTagIntoVideoNoteRow,
  rowToBridgeRecord,
  VIDEO_NOTE_PAIRING_WINDOW_MS,
} from '../tgcloud-field-bot/tgcloud/lib/classifier.js';
import {
  extractCommand as extractEnglishCommand,
  handleEnglishTrainerInput,
  isEnglishModeActive,
} from '../server/englishTrainer.ts';

// Предотвращаем IPv6/autoSelectFamily таймауты built-in fetch на Linux к api.telegram.org
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const INBOX_PATH = path.join(DATA_DIR, 'field-inbox.jsonl');
const STATE_PATH = path.join(DATA_DIR, 'tg-poller-state.json');

const TIER_SHORT = {
  text_note: 'T1',
  log_timer: 'T2',
  photo_screen: 'T3',
  link_artifact: 'T4',
  video_voice_verified: 'T5',
};

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function resolveBotToken() {
  loadEnvFile(path.join(ROOT_DIR, '.env.local'));
  loadEnvFile(path.join(ROOT_DIR, '.env'));

  const candidates = [
    process.env.TELEGRAM_BOT_TOKEN,
    process.env.TG_BOT_TOKEN,
    process.env.BOT_TOKEN,
    process.env.TG_FIELD_BOT_TOKEN,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().length >= 20) {
      return val.trim();
    }
  }
  return '';
}

function readPollerState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          lastUpdateId: Number.isInteger(parsed.lastUpdateId) ? parsed.lastUpdateId : 0,
          ownerChatId:
            typeof parsed.ownerChatId === 'number' && Number.isFinite(parsed.ownerChatId)
              ? parsed.ownerChatId
              : null,
          totalSaved: Number.isInteger(parsed.totalSaved) ? parsed.totalSaved : 0,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
          pendingTag: parsed.pendingTag && typeof parsed.pendingTag === 'object' ? parsed.pendingTag : null,
          pendingVideoNote:
            parsed.pendingVideoNote && typeof parsed.pendingVideoNote === 'object'
              ? parsed.pendingVideoNote
              : null,
        };
      }
    }
  } catch {
    // start fresh on corrupt state file
  }
  return {
    lastUpdateId: 0,
    ownerChatId: null,
    totalSaved: 0,
    updatedAt: null,
    pendingTag: null,
    pendingVideoNote: null,
  };
}

function writePollerState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const payload = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}

function readExistingInboxIds() {
  const ids = new Set();
  if (!fs.existsSync(INBOX_PATH)) return ids;
  const content = fs.readFileSync(INBOX_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      const extId = String(obj?.externalId ?? obj?.external_id ?? obj?.id ?? '').trim();
      if (extId) ids.add(extId);
    } catch {
      // skip malformed line
    }
  }
  return ids;
}

function appendInboxRecord(bridgeRecord) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const line = JSON.stringify({
    ...bridgeRecord,
    _receivedAt: new Date().toISOString(),
  });
  fs.appendFileSync(INBOX_PATH, `${line}\n`, 'utf8');
}

function replaceInboxRecordById(externalId, bridgeRecord) {
  if (!fs.existsSync(INBOX_PATH)) {
    appendInboxRecord(bridgeRecord);
    return;
  }
  const lines = fs.readFileSync(INBOX_PATH, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
  let replaced = false;
  const nextLines = lines.map((line) => {
    try {
      const obj = JSON.parse(line);
      if (String(obj?.externalId ?? '').trim() === externalId) {
        replaced = true;
        return JSON.stringify({ ...bridgeRecord, _receivedAt: new Date().toISOString() });
      }
    } catch {
      // keep raw line
    }
    return line;
  });
  if (!replaced) {
    nextLines.push(JSON.stringify({ ...bridgeRecord, _receivedAt: new Date().toISOString() }));
  }
  fs.writeFileSync(INBOX_PATH, `${nextLines.join('\n')}\n`, 'utf8');
}

const MAX_TELEGRAM_VOICE_BYTES = 8 * 1024 * 1024;

async function callTelegramApi(token, method, params = {}) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok !== true) {
    const desc = data?.description || `HTTP ${res.status}`;
    throw new Error(`Telegram API ${method} failed: ${desc}`);
  }
  return data.result;
}

async function safeSendChatAction(token, chatId, action = 'typing') {
  try {
    await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action });
  } catch {
    // ignore transient typing indicator error
  }
}

async function downloadTelegramVoice(token, fileId, mimeTypeHint) {
  const fileMeta = await callTelegramApi(token, 'getFile', { file_id: fileId });
  if (!fileMeta?.file_path) {
    throw new Error('Telegram getFile не вернул file_path.');
  }
  if (typeof fileMeta.file_size === 'number' && fileMeta.file_size > MAX_TELEGRAM_VOICE_BYTES) {
    throw new Error('Голосовое слишком большое (максимум 8 МБ). Запиши ответ покороче.');
  }
  const fileUrl = `https://api.telegram.org/file/bot${token}/${fileMeta.file_path}`;
  const resp = await fetch(fileUrl);
  if (!resp.ok) {
    throw new Error(`Не удалось скачать голосовое из Telegram (HTTP ${resp.status}).`);
  }
  const arrBuf = await resp.arrayBuffer();
  const buf = Buffer.from(arrBuf);
  if (buf.length > MAX_TELEGRAM_VOICE_BYTES) {
    throw new Error('Голосовое превышает лимит 8 МБ.');
  }
  return {
    mimeType: mimeTypeHint || 'audio/ogg',
    data: buf.toString('base64'),
  };
}

async function safeSendVoice(token, chatId, voice) {
  if (!voice?.buffer || voice.buffer.length === 0) return;
  try {
    const method = voice.mimeType === 'audio/ogg' ? 'sendVoice' : 'sendAudio';
    const fieldName = voice.mimeType === 'audio/ogg' ? 'voice' : 'audio';
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append(
      fieldName,
      new Blob([voice.buffer], { type: voice.mimeType }),
      voice.filename || (voice.mimeType === 'audio/ogg' ? 'english-reply.ogg' : 'english-reply.mp3')
    );

    const url = `https://api.telegram.org/bot${token}/${method}`;
    const res = await fetch(url, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok !== true) {
      throw new Error(data?.description || `HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[tg-poller] Не удалось отправить голосовое в чат ${chatId}: ${err.message}`);
  }
}

async function safeSendMessage(token, chatId, text) {
  try {
    const MAX_LEN = 3900;
    const str = String(text || '');
    for (let i = 0; i < str.length; i += MAX_LEN) {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: str.slice(i, i + MAX_LEN),
      });
    }
  } catch (err) {
    console.warn(`[tg-poller] Не удалось отправить ответ в чат ${chatId}: ${err.message}`);
  }
}

function resolveEnvOwnerChatId() {
  const raw = (process.env.TG_OWNER_CHAT_ID || process.env.OWNER_CHAT_ID || '').trim();
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

async function processUpdates(token, updates, state, existingIds) {
  let savedCount = 0;
  let skippedDupes = 0;
  let commandsHandled = 0;
  const envOwner = resolveEnvOwnerChatId();

  for (const update of updates) {
    if (typeof update?.update_id === 'number' && update.update_id >= state.lastUpdateId) {
      state.lastUpdateId = update.update_id + 1;
    }

    const message = update?.message;
    if (!message || !message.chat || typeof message.chat.id !== 'number') {
      continue;
    }

    const chatId = message.chat.id;
    const allowedOwner = envOwner ?? state.ownerChatId;
    if (allowedOwner !== null && chatId !== allowedOwner) {
      await safeSendMessage(
        token,
        chatId,
        'Доступ закрыт: бот закреплён за личным контуром владельца.'
      );
      continue;
    }

    if (allowedOwner === null) {
      state.ownerChatId = chatId;
    }

    const text = String(message.text || '').trim();
    const cmd = text.startsWith('/') ? text.split(/\s+/)[0].toLowerCase().split('@')[0] : '';

    if (cmd === '/start' || cmd === '/help') {
      commandsHandled += 1;
      await safeSendMessage(token, chatId, buildBotHelpText('local'));
      continue;
    }

    if (cmd === '/tags') {
      commandsHandled += 1;
      await safeSendMessage(token, chatId, BOT_TAGS_CHEATSHEET);
      continue;
    }

    if (cmd === '/status') {
      commandsHandled += 1;
      const pendingLines = readExistingInboxIds().size;
      await safeSendMessage(
        token,
        chatId,
        `Локальный буфер (data/field-inbox.jsonl): ожидают забора ${pendingLines} · всего принято ботом: ${state.totalSaved}.`
      );
      continue;
    }

    // Модуль «Разговорный тренер английского» (/english, /english_reset, активная сессия)
    const englishCmd = extractEnglishCommand(text);
    const isEnglishCmd =
      englishCmd === '/english' ||
      englishCmd === '/english_reset' ||
      englishCmd === '/english_status' ||
      englishCmd === '/english_finish';
    const englishActive = isEnglishModeActive(chatId);
    const shouldRouteToEnglish =
      isEnglishCmd || (englishActive && (!cmd || cmd === '/finish'));

    if (shouldRouteToEnglish) {
      commandsHandled += 1;
      await safeSendChatAction(token, chatId, 'typing');
      try {
        let audioPayload;
        const voiceObj = message.voice || message.audio;
        if (voiceObj?.file_id) {
          audioPayload = await downloadTelegramVoice(
            token,
            voiceObj.file_id,
            voiceObj.mime_type || 'audio/ogg'
          );
        }

        const trainerText = String(message.text || message.caption || '').trim();
        if (!trainerText && !audioPayload) {
          await safeSendMessage(
            token,
            chatId,
            'В режиме тренера английского отправь текст или голосовое сообщение (или напиши «Закончили» / «Finish» для выхода).'
          );
          continue;
        }

        const result = await handleEnglishTrainerInput({
          chatId,
          text: trainerText,
          audio: audioPayload,
          withVoice: true,
        });

        if (result.handled) {
          if (result.textReply) {
            await safeSendMessage(token, chatId, result.textReply);
          }
          if (result.voice) {
            await safeSendChatAction(token, chatId, 'record_voice');
            await safeSendVoice(token, chatId, result.voice);
          }
          if (result.xpRecord?.externalId) {
            existingIds.add(result.xpRecord.externalId);
          }
          continue;
        }
      } catch (err) {
        console.error(`[tg-poller][english] Ошибка тренера: ${err.message}`);
        await safeSendMessage(
          token,
          chatId,
          `⚠️ Тренер английского временно не ответил: ${err.message}\nСессия сохранена — попробуй повторить сообщение или напиши /english_status.`
        );
        continue;
      }
    }

    const msgMs =
      typeof message.date === 'number' && message.date > 0 ? message.date * 1000 : Date.now();
    const standaloneTag = isStandaloneProofTagMessage(message);

    // Порядок 2 (кружочек → тег): если недавно пришёл кружочек без тега — склеиваем тег с ним
    if (
      standaloneTag &&
      state.pendingVideoNote &&
      state.pendingVideoNote.chatId === chatId &&
      msgMs - state.pendingVideoNote.atMs <= VIDEO_NOTE_PAIRING_WINDOW_MS
    ) {
      const mergedRow = mergeTagIntoVideoNoteRow(
        state.pendingVideoNote.row,
        standaloneTag.rawText,
        standaloneTag.tags
      );
      const mergedBridge = rowToBridgeRecord({ ...mergedRow, source: 'telegram_bot_api' });
      replaceInboxRecordById(mergedBridge.externalId, mergedBridge);
      state.pendingVideoNote = null;
      state.pendingTag = null;
      savedCount += 1;
      await safeSendMessage(
        token,
        chatId,
        `Склеено с кружочком [${mergedBridge.externalId}] · ${standaloneTag.tags.join(' ')} · T5 (video_note)\n${mergedBridge.title}`
      );
      continue;
    }

    // Порядок 1 (тег → кружочек): сохраняем тег в ожидание кружочка (5 мин)
    if (standaloneTag) {
      state.pendingTag = {
        chatId,
        rawText: standaloneTag.rawText,
        tags: standaloneTag.tags,
        atMs: msgMs,
      };
      await safeSendMessage(
        token,
        chatId,
        `Тег ${standaloneTag.tags.join(' ')} принят. Отправь кружочек в течение 5 мин — я прикреплю тег автоматически.`
      );
      continue;
    }

    let row = classifyTelegramMessage(message);

    // Если пришёл кружочек и перед ним был отправлен тег — склеиваем сразу
    if (
      row.mediaType === 'video_note' &&
      state.pendingTag &&
      state.pendingTag.chatId === chatId &&
      msgMs - state.pendingTag.atMs <= VIDEO_NOTE_PAIRING_WINDOW_MS
    ) {
      row = mergeTagIntoVideoNoteRow(row, state.pendingTag.rawText, state.pendingTag.tags);
      state.pendingTag = null;
      state.pendingVideoNote = null;
    } else if (row.mediaType === 'video_note' && (!row.tagsJson || row.tagsJson === '[]')) {
      // Кружочек без тега — запоминаем на 5 мин для склейки с последующим тегом
      state.pendingVideoNote = { chatId, row, atMs: msgMs };
    }

    const bridgeRecord = rowToBridgeRecord({
      ...row,
      source: 'telegram_bot_api',
    });

    if (existingIds.has(bridgeRecord.externalId)) {
      skippedDupes += 1;
      continue;
    }

    appendInboxRecord(bridgeRecord);
    existingIds.add(bridgeRecord.externalId);
    state.totalSaved += 1;
    savedCount += 1;

    const tierCode = TIER_SHORT[bridgeRecord.proofTierHint] || 'T1';
    const untaggedHint =
      row.mediaType === 'video_note' && (!row.tagsJson || row.tagsJson === '[]')
        ? '\nЕсли нужен тег — отправь его следующим сообщением в течение 5 мин (например: #подход1, #треня или #тело).'
        : '';
    await safeSendMessage(
      token,
      chatId,
      `Принято [${bridgeRecord.externalId}] · ${bridgeRecord.kind} · ${tierCode} (${bridgeRecord.mediaType})\n${bridgeRecord.title}${untaggedHint}`
    );
  }

  writePollerState(state);
  return { savedCount, skippedDupes, commandsHandled };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const onceMode = args.has('--once');

  const token = resolveBotToken();
  if (!token) {
    console.error(
      '[tg-poller] Ошибка: токен не найден. Укажите TELEGRAM_BOT_TOKEN в .env.local (в корне проекта).'
    );
    process.exit(1);
  }

  const me = await callTelegramApi(token, 'getMe');
  const botTag = me?.username ? `@${me.username}` : `id:${me?.id ?? 'unknown'}`;
  const state = readPollerState();
  const existingIds = readExistingInboxIds();

  if (onceMode) {
    const updates = await callTelegramApi(token, 'getUpdates', {
      offset: state.lastUpdateId > 0 ? state.lastUpdateId : undefined,
      limit: 100,
      timeout: 0,
      allowed_updates: ['message'],
    });

    const list = Array.isArray(updates) ? updates : [];
    const res = await processUpdates(token, list, state, existingIds);
    console.log(
      `[tg-poller] ${botTag} (--once): получено обновлений ${list.length}, записано в data/field-inbox.jsonl: ${res.savedCount}, дублей: ${res.skippedDupes}, команд: ${res.commandsHandled}, очередь сейчас: ${existingIds.size}.`
    );
    return;
  }

  let running = true;
  const stop = () => {
    running = false;
    console.log('\n[tg-poller] Остановка по сигналу...');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  console.log(
    `[tg-poller] Запущен long-polling для ${botTag} (offset=${state.lastUpdateId}, очередь=${existingIds.size}). Ctrl+C для выхода.`
  );

  while (running) {
    try {
      const updates = await callTelegramApi(token, 'getUpdates', {
        offset: state.lastUpdateId > 0 ? state.lastUpdateId : undefined,
        limit: 50,
        timeout: 20,
        allowed_updates: ['message'],
      });
      const list = Array.isArray(updates) ? updates : [];
      if (list.length > 0) {
        const res = await processUpdates(token, list, state, existingIds);
        console.log(
          `[tg-poller] Получено ${list.length}: записано ${res.savedCount}, дублей ${res.skippedDupes}, команд ${res.commandsHandled}, очередь ${existingIds.size}.`
        );
      }
    } catch (err) {
      if (!running) break;
      console.error(`[tg-poller] Ошибка опроса: ${err.message}. Пауза 4с...`);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
}

main().catch((err) => {
  console.error(`[tg-poller] Критическая ошибка: ${err.message}`);
  process.exit(1);
});
