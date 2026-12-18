import { api, db, fetch, InputFile } from 'sdk';
import { and, asc, desc, eq } from 'sdk/db';
import { botConfig, fieldEvents } from '../schema.js';
import {
  BOT_TAGS_CHEATSHEET,
  buildBotHelpText,
  buildBridgeEnvelope,
  classifyTelegramMessage,
  isStandaloneProofTagMessage,
  mergeTagIntoVideoNoteRow,
  VIDEO_NOTE_PAIRING_WINDOW_MS,
} from '../lib/classifier.js';

const TIER_SHORT = {
  text_note: 'T1',
  log_timer: 'T2',
  photo_screen: 'T3',
  link_artifact: 'T4',
  video_voice_verified: 'T5',
};

async function getConfigValue(key) {
  const row = await db.select().from(botConfig).where(eq(botConfig.key, key)).get();
  return row ? String(row.value) : '';
}

async function setConfigValue(key, value) {
  const now = new Date().toISOString();
  await db
    .insert(botConfig)
    .values({ key, value: String(value), updatedAt: now })
    .onConflictDoUpdate({
      target: botConfig.key,
      set: { value: String(value), updatedAt: now },
    })
    .run();
}

async function ensureOwnerAccess(chatId) {
  const savedOwner = await getConfigValue('owner_chat_id');
  if (!savedOwner) {
    // Первый чат, запустивший личного бота, фиксируется владельцем в облачной SQLite
    await setConfigValue('owner_chat_id', String(chatId));
    return { allowed: true, claimedNow: true };
  }
  return { allowed: savedOwner === String(chatId), claimedNow: false };
}

async function sendChunkedText(chatId, text) {
  const MAX_LEN = 3800;
  for (let i = 0; i < text.length; i += MAX_LEN) {
    await api.sendMessage({
      chat_id: chatId,
      text: text.slice(i, i + MAX_LEN),
    });
  }
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function deriveEnglishApiUrl(bridgeInboxUrl) {
  if (!bridgeInboxUrl) return '';
  if (/\/api\/field\/inbox\/?$/i.test(bridgeInboxUrl)) {
    return bridgeInboxUrl.replace(/\/api\/field\/inbox\/?$/i, '/api/english/message');
  }
  return `${bridgeInboxUrl.replace(/\/+$/, '')}/api/english/message`;
}

async function resolveTelegramVoiceBase64(message) {
  const voiceObj = message.voice || message.audio;
  if (!voiceObj?.file_id) return null;
  if (typeof api.downloadFile === 'function') {
    const raw = await api.downloadFile(voiceObj.file_id);
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    return {
      audioBase64: bytesToBase64(bytes),
      audioMimeType: voiceObj.mime_type || 'audio/ogg',
    };
  }
  return null;
}

async function forwardToEnglishBridge(chatId, message) {
  const bridgeUrl = await getConfigValue('bridge_inbox_url');
  const englishUrl = deriveEnglishApiUrl(bridgeUrl);
  if (!englishUrl) {
    await api.sendMessage({
      chat_id: chatId,
      text: [
        'Для разговорного тренера английского (Gemini + edge-tts) нужен локальный сервер Zhadnie-igry.',
        'Вариант 1 (без туннеля): запусти на ноутбуке `npm run bot:poll` — команды /english и /english_reset заработают сразу с голосом.',
        'Вариант 2 (через tgcloud): привяжи HTTPS-адрес сервера командой `/set_bridge https://<host>/api/field/inbox [токен]`.',
      ].join('\n'),
    });
    return;
  }

  const token = await getConfigValue('field_bridge_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Field-Token'] = token;

  const payload = {
    chatId,
    text: String(message.text || message.caption || '').trim(),
    withVoice: true,
  };

  try {
    const voiceData = await resolveTelegramVoiceBase64(message);
    if (voiceData) {
      payload.audioBase64 = voiceData.audioBase64;
      payload.audioMimeType = voiceData.audioMimeType;
    }
  } catch (voiceErr) {
    await api.sendMessage({
      chat_id: chatId,
      text: `Не удалось передать голосовое на сервер (${voiceErr instanceof Error ? voiceErr.message : 'ошибка'}). Попробуй ответить текстом или через локальный npm run bot:poll.`,
    });
    return;
  }

  try {
    const resp = await fetch(englishUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      await api.sendMessage({
        chat_id: chatId,
        text: `Сервер тренера английского вернул ошибку: ${data?.error || `HTTP ${resp.status}`}`,
      });
      return;
    }

    const activeFlag = data.mode && data.mode !== 'idle' ? '1' : '0';
    await setConfigValue(`english_active_${chatId}`, activeFlag);

    if (data.textReply) {
      await sendChunkedText(chatId, data.textReply);
    }

    if (data.voiceBase64) {
      const bytes = base64ToBytes(data.voiceBase64);
      const mimeType = data.voiceMimeType || 'audio/ogg';
      const filename = data.voiceFilename || 'english-reply.ogg';
      if (mimeType === 'audio/ogg' && typeof api.sendVoice === 'function') {
        await api.sendVoice({
          chat_id: chatId,
          voice: new InputFile(bytes, filename, { type: mimeType }),
        });
      } else if (typeof api.sendAudio === 'function') {
        await api.sendAudio({
          chat_id: chatId,
          audio: new InputFile(bytes, filename, { type: mimeType }),
        });
      }
    }
  } catch (err) {
    await api.sendMessage({
      chat_id: chatId,
      text: `Нет связи с сервером тренера английского (${err instanceof Error ? err.message : 'сеть'}).`,
    });
  }
}

/**
 * Основной обработчик входящих сообщений Telegram Serverless (@tgcloud/cli 0.2.0).
 * Принимает текст, фото, голосовые, видеокружки (video_note) и ссылки с iPhone SE 2020,
 * сохраняет во встроенную SQLite и отдаёт пакеты zhadnie-igry.field-bridge.v1 (файлом и текстом).
 */
export default async function handleMessage(message) {
  if (!message || !message.chat || typeof message.chat.id !== 'number') {
    return;
  }

  const chatId = message.chat.id;
  const access = await ensureOwnerAccess(chatId);
  if (!access.allowed) {
    await api.sendMessage({
      chat_id: chatId,
      text: 'Доступ закрыт: бот закреплён за личным контуром владельца.',
    });
    return;
  }

  const text = String(message.text || '').trim();
  const cmd = text.startsWith('/') ? text.split(/\s+/)[0].toLowerCase().split('@')[0] : '';

  if (cmd === '/start' || cmd === '/help') {
    const ownerNote = access.claimedNow
      ? `Чат ${chatId} закреплён как владелец в облачной SQLite.\n\n`
      : '';
    await api.sendMessage({
      chat_id: chatId,
      text: ownerNote + buildBotHelpText('tgcloud'),
    });
    return;
  }

  if (cmd === '/tags') {
    await api.sendMessage({
      chat_id: chatId,
      text: BOT_TAGS_CHEATSHEET,
    });
    return;
  }

  if (cmd === '/status') {
    const pendingCount = await db.$count(
      fieldEvents,
      and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0))
    );
    const totalCount = await db.$count(fieldEvents, eq(fieldEvents.chatId, chatId));
    const bridgeUrl = await getConfigValue('bridge_inbox_url');

    await api.sendMessage({
      chat_id: chatId,
      text: [
        `Полевой буфер (SQLite): ожидают импорта ${pendingCount} · всего ${totalCount}.`,
        bridgeUrl ? `Мост /push: ${bridgeUrl}` : 'Мост /push: не задан (используй /export → .json файл).',
      ].join('\n'),
    });
    return;
  }

  if (cmd === '/set_bridge') {
    const parts = text.split(/\s+/).slice(1);
    const url = (parts[0] || '').trim();
    const token = (parts[1] || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Формат: /set_bridge https://<host>/api/field/inbox [опциональный_токен]',
      });
      return;
    }
    await setConfigValue('bridge_inbox_url', url);
    if (token) {
      await setConfigValue('field_bridge_token', token);
    }
    await api.sendMessage({
      chat_id: chatId,
      text: `Адрес /api/field/inbox сохранён в облачной SQLite${token ? ' (с токеном)' : ''}. Команда /push отправит очередь.`,
    });
    return;
  }

  if (cmd === '/export' || cmd === '/export_all') {
    const rows =
      cmd === '/export_all'
        ? await db
            .select()
            .from(fieldEvents)
            .where(eq(fieldEvents.chatId, chatId))
            .orderBy(desc(fieldEvents.id))
            .limit(20)
            .all()
        : await db
            .select()
            .from(fieldEvents)
            .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
            .orderBy(asc(fieldEvents.id))
            .limit(50)
            .all();

    if (!rows || rows.length === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Новых несинхронизированных записей нет. Для последних 20 записей отправь /export_all.',
      });
      return;
    }

    const ordered = cmd === '/export_all' ? [...rows].reverse() : rows;
    const envelope = buildBridgeEnvelope(ordered);
    const json = JSON.stringify(envelope, null, 2);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `tgcloud-field-${dateStamp}.json`;

    // 1. Отправляем готовый .json файл (удобно сохранить в Telegram Desktop и загрузить в DataSettingsModal)
    const bytes = new TextEncoder().encode(json);
    await api.sendDocument({
      chat_id: chatId,
      document: new InputFile(bytes, filename, { type: 'application/json' }),
      caption: `Выгружено записей: ${ordered.length} (${envelope.schema}). Загрузи файл в «Жадные Игры → Данные → Импорт .json / .jsonl», затем отправь /ack.`,
    });

    // 2. Если пакет компактный — дублируем текстом для быстрой вставки с iPhone SE
    if (json.length <= 3600) {
      await sendChunkedText(chatId, json);
    }
    return;
  }

  if (cmd === '/ack') {
    const specificId = text.split(/\s+/)[1];
    if (specificId) {
      await db
        .update(fieldEvents)
        .set({ synced: 1 })
        .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.externalId, specificId)))
        .run();
      await api.sendMessage({
        chat_id: chatId,
        text: `Запись ${specificId} помечена как синхронизированная.`,
      });
      return;
    }

    const pendingCount = await db.$count(
      fieldEvents,
      and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0))
    );

    await db
      .update(fieldEvents)
      .set({ synced: 1 })
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .run();

    await api.sendMessage({
      chat_id: chatId,
      text: `Помечено как принятые в Zhadnie-igry: ${pendingCount}.`,
    });
    return;
  }

  if (cmd === '/push') {
    const inboxUrl = await getConfigValue('bridge_inbox_url');
    if (!inboxUrl) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'URL не задан. Настрой через /set_bridge https://<host>/api/field/inbox или используй /export (пришлёт готовый .json файл).',
      });
      return;
    }

    const pending = await db
      .select()
      .from(fieldEvents)
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .orderBy(asc(fieldEvents.id))
      .limit(100)
      .all();

    if (!pending || pending.length === 0) {
      await api.sendMessage({ chat_id: chatId, text: 'Очередь пуста — отправлять нечего.' });
      return;
    }

    const envelope = buildBridgeEnvelope(pending);
    const headers = { 'Content-Type': 'application/json' };
    const token = await getConfigValue('field_bridge_token');
    if (token) headers['X-Field-Token'] = token;

    try {
      const resp = await fetch(inboxUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(envelope),
      });
      if (!resp.ok) {
        await api.sendMessage({
          chat_id: chatId,
          text: `Ошибка доставки в ${inboxUrl}: HTTP ${resp.status}. Записи остались в SQLite — используй /export.`,
        });
        return;
      }
      await db
        .update(fieldEvents)
        .set({ synced: 1 })
        .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
        .run();
      await api.sendMessage({
        chat_id: chatId,
        text: `Доставлено в /api/field/inbox: ${pending.length} записей. Открой «Данные → Забрать из /api/field/inbox» в Zhadnie-igry.`,
      });
    } catch (err) {
      await api.sendMessage({
        chat_id: chatId,
        text: `Нет соединения с ${inboxUrl} (${err instanceof Error ? err.message : 'сеть'}). Используй /export.`,
      });
    }
    return;
  }

  // Маршрутизация модуля «Разговорный тренер английского» через мост server.ts (/api/english/message)
  const isEnglishCmd =
    cmd === '/english' ||
    cmd === '/english_reset' ||
    cmd === '/english_status' ||
    cmd === '/english_finish';
  const isEnglishActive = (await getConfigValue(`english_active_${chatId}`)) === '1';
  if (isEnglishCmd || (isEnglishActive && (!cmd || cmd === '/finish'))) {
    await forwardToEnglishBridge(chatId, message);
    return;
  }

  const msgMs =
    typeof message.date === 'number' && message.date > 0 ? message.date * 1000 : Date.now();
  const standaloneTag = isStandaloneProofTagMessage(message);
  const pendingTagKey = `pending_tag_${chatId}`;
  const pendingVideoKey = `pending_video_${chatId}`;

  // Порядок 2 (кружочек → тег): прикрепляем тег к недавнему кружочку без тега
  if (standaloneTag) {
    const rawPendingVideo = await getConfigValue(pendingVideoKey);
    if (rawPendingVideo) {
      try {
        const pv = JSON.parse(rawPendingVideo);
        if (pv?.externalId && msgMs - Number(pv.atMs || 0) <= VIDEO_NOTE_PAIRING_WINDOW_MS) {
          const existingRow = await db
            .select()
            .from(fieldEvents)
            .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.externalId, pv.externalId)))
            .get();
          if (existingRow) {
            const merged = mergeTagIntoVideoNoteRow(
              existingRow,
              standaloneTag.rawText,
              standaloneTag.tags
            );
            await db
              .update(fieldEvents)
              .set({
                kind: merged.kind,
                category: merged.category,
                title: merged.title,
                proofText: merged.proofText,
                tagsJson: merged.tagsJson,
                minutes: merged.minutes,
                reps: merged.reps,
                exercise: merged.exercise,
              })
              .where(eq(fieldEvents.id, existingRow.id))
              .run();
            await setConfigValue(pendingVideoKey, '');
            await setConfigValue(pendingTagKey, '');
            await api.sendMessage({
              chat_id: chatId,
              text: `Склеено с кружочком [${existingRow.externalId}] · ${standaloneTag.tags.join(' ')} · T5 (video_note)\n${merged.title}`,
            });
            return;
          }
        }
      } catch {
        // ignore malformed pending video JSON
      }
    }

    // Порядок 1 (тег → кружочек): сохраняем тег на 5 минут для следующего кружочка
    await setConfigValue(
      pendingTagKey,
      JSON.stringify({ rawText: standaloneTag.rawText, tags: standaloneTag.tags, atMs: msgMs })
    );
    await api.sendMessage({
      chat_id: chatId,
      text: `Тег ${standaloneTag.tags.join(' ')} принят. Отправь кружочек в течение 5 мин — я прикреплю тег автоматически.`,
    });
    return;
  }

  // Сохранение обычной полевой записи (текст, фото, голосовое, кружок video_note, видео, ссылка)
  let record = classifyTelegramMessage(message);

  if (record.mediaType === 'video_note') {
    const rawPendingTag = await getConfigValue(pendingTagKey);
    let paired = false;
    if (rawPendingTag) {
      try {
        const pt = JSON.parse(rawPendingTag);
        if (pt?.rawText && msgMs - Number(pt.atMs || 0) <= VIDEO_NOTE_PAIRING_WINDOW_MS) {
          record = mergeTagIntoVideoNoteRow(record, pt.rawText, pt.tags || []);
          await setConfigValue(pendingTagKey, '');
          await setConfigValue(pendingVideoKey, '');
          paired = true;
        }
      } catch {
        // ignore malformed pending tag JSON
      }
    }
    if (!paired && (!record.tagsJson || record.tagsJson === '[]')) {
      await setConfigValue(
        pendingVideoKey,
        JSON.stringify({ externalId: record.externalId, atMs: msgMs })
      );
    }
  }

  await db
    .insert(fieldEvents)
    .values(record)
    .onConflictDoNothing({ target: fieldEvents.externalId })
    .run();

  const tierCode = TIER_SHORT[record.proofTierHint] || 'T1';
  const untaggedHint =
    record.mediaType === 'video_note' && (!record.tagsJson || record.tagsJson === '[]')
      ? '\nЕсли нужен тег — отправь его следующим сообщением в течение 5 мин (например: #подход1, #треня или #тело).'
      : '';
  await api.sendMessage({
    chat_id: chatId,
    text: `Записано [${record.externalId}] · ${record.kind} · ${tierCode} (${record.mediaType})\n${record.title}${untaggedHint}`,
  });
}
