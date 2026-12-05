import { api, db } from 'sdk';
import { and, desc, eq } from 'sdk/db';
import { fieldEvents } from '../schema.js';
import {
  buildBridgeEnvelope,
  classifyTelegramMessage,
} from '../lib/classifier.js';

const TIER_SHORT = {
  text_note: 'T1',
  log_timer: 'T2',
  photo_screen: 'T3',
  link_artifact: 'T4',
  video_voice_verified: 'T5',
};

function getEnv(name) {
  try {
    if (typeof globalThis.process !== 'undefined' && globalThis.process.env) {
      return String(globalThis.process.env[name] || '').trim();
    }
  } catch {
    // ignore in restricted V8 isolates
  }
  return '';
}

function isOwnerAllowed(chatId) {
  const ownerIdRaw = getEnv('OWNER_CHAT_ID');
  if (!ownerIdRaw) return true;
  return String(chatId) === ownerIdRaw;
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

/**
 * Основной обработчик входящих сообщений Telegram Serverless (tgcloud).
 * Принимает текст, фото, голосовые, видеокружки (video_note) и ссылки с iPhone SE 2020,
 * сохраняет их во встроенную SQLite и отдаёт пакеты zhadnie-igry.field-bridge.v1.
 */
export default async function handleMessage(message) {
  if (!message || !message.chat || typeof message.chat.id !== 'number') {
    return;
  }

  const chatId = message.chat.id;
  if (!isOwnerAllowed(chatId)) {
    await api.sendMessage({
      chat_id: chatId,
      text: 'Доступ закрыт: бот привязан к личному контуру владельца.',
    });
    return;
  }

  const text = String(message.text || '').trim();
  const cmd = text.startsWith('/') ? text.split(/\s+/)[0].toLowerCase() : '';

  if (cmd === '/start' || cmd === '/help') {
    await api.sendMessage({
      chat_id: chatId,
      text: [
        'Полевой пульт «Жадные Игры — RPG OS» (tgcloud v1)',
        '',
        'Отправляй прямо с iPhone SE:',
        '• Текст + цифры (T2): "Турник 4х6 повт 25 мин #турник"',
        '• Фото + подпись (T3) — замер, площадка, скрин',
        '• Ссылку (T4) — GitHub / Docs / демо #артефакт',
        '• Голосовое или кружок (T5) — полевой отчёт',
        '• Сон: "#сон 7.5 ч 23:10-06:40"',
        '• Еда: "#еда Курица 220г 320 ккал Б:52 Ж:6 У:2"',
        '• Вес: "#вес 75.8 кг утром натощак"',
        '',
        'Команды:',
        '/status — сколько записей ждут импорта',
        '/export — выдать JSON (zhadnie-igry.field-bridge.v1) для вставки в «Данные»',
        '/export_all — последние 20 записей (включая уже выгруженные)',
        '/ack — пометить несинхронизированные записи как принятые',
        '/push — отправить буфер на BRIDGE_INBOX_URL (если задан в env)',
      ].join('\n'),
    });
    return;
  }

  if (cmd === '/status') {
    const pending = await db
      .select()
      .from(fieldEvents)
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .run();
    const allRows = await db
      .select()
      .from(fieldEvents)
      .where(eq(fieldEvents.chatId, chatId))
      .run();

    await api.sendMessage({
      chat_id: chatId,
      text: `Полевой буфер (SQLite): ожидают импорта ${pending.length} · всего сохранено ${allRows.length}. Команда /export выдаст JSON для Zhadnie-igry.`,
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
            .run()
        : await db
            .select()
            .from(fieldEvents)
            .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
            .orderBy(fieldEvents.id)
            .limit(50)
            .run();

    if (!rows || rows.length === 0) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'Новых несинхронизированных записей нет. Для просмотра истории отправь /export_all.',
      });
      return;
    }

    const ordered = cmd === '/export_all' ? [...rows].reverse() : rows;
    const envelope = buildBridgeEnvelope(ordered);
    const json = JSON.stringify(envelope, null, 2);

    await sendChunkedText(chatId, json);
    await api.sendMessage({
      chat_id: chatId,
      text: `Выгружено записей: ${ordered.length}. Вставь JSON в «Жадные Игры → Данные → Полевой контур», затем отправь /ack.`,
    });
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

    const pending = await db
      .select()
      .from(fieldEvents)
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .run();

    await db
      .update(fieldEvents)
      .set({ synced: 1 })
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .run();

    await api.sendMessage({
      chat_id: chatId,
      text: `Помечено как принятые в Zhadnie-igry: ${pending.length}.`,
    });
    return;
  }

  if (cmd === '/push') {
    const inboxUrl = getEnv('BRIDGE_INBOX_URL');
    if (!inboxUrl) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'BRIDGE_INBOX_URL не задан в переменных окружения tgcloud. Используй /export для ручной вставки JSON.',
      });
      return;
    }

    const pending = await db
      .select()
      .from(fieldEvents)
      .where(and(eq(fieldEvents.chatId, chatId), eq(fieldEvents.synced, 0)))
      .orderBy(fieldEvents.id)
      .limit(100)
      .run();

    if (!pending || pending.length === 0) {
      await api.sendMessage({ chat_id: chatId, text: 'Очередь пуста — отправлять нечего.' });
      return;
    }

    const envelope = buildBridgeEnvelope(pending);
    const headers = { 'Content-Type': 'application/json' };
    const token = getEnv('FIELD_BRIDGE_TOKEN');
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
          text: `Ошибка доставки в ${inboxUrl}: HTTP ${resp.status}. Записи сохранены в SQLite, используй /export.`,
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
        text: `Доставлено в /api/field/inbox: ${pending.length} записей. Открой «Данные → Забрать из /api/field/inbox» в приложении.`,
      });
    } catch (err) {
      await api.sendMessage({
        chat_id: chatId,
        text: `Не удалось подключиться к BRIDGE_INBOX_URL (${err instanceof Error ? err.message : 'сеть'}). Используй /export.`,
      });
    }
    return;
  }

  // Сохранение обычной полевой записи (текст, фото, голосовое, кружок, видео, ссылка)
  const record = classifyTelegramMessage(message);

  await db
    .insert(fieldEvents)
    .values(record)
    .onConflictDoNothing({ target: fieldEvents.externalId })
    .run();

  const tierCode = TIER_SHORT[record.proofTierHint] || 'T1';
  await api.sendMessage({
    chat_id: chatId,
    text: `Записано [${record.externalId}] · ${record.kind} · ${tierCode} (${record.mediaType})\n${record.title}`,
  });
}
