import { db, EndpointError } from 'sdk';
import { and, eq, inArray } from 'sdk/db';
import { fieldEvents } from '../schema.js';

/**
 * Telegram Serverless endpoint: подтверждает приём externalIds в Zhadnie-igry (synced = 1).
 */
export default async function ackFieldEvents(input = {}, ctx = {}) {
  const userId = ctx?.initData?.user?.id ?? input.chatId;
  if (typeof userId !== 'number') {
    throw new EndpointError('Не определён chatId / initData.user.id', { code: 'UNAUTHORIZED' });
  }

  const externalIds = Array.isArray(input.externalIds)
    ? input.externalIds.map((v) => String(v).trim()).filter(Boolean).slice(0, 200)
    : [];

  if (externalIds.length === 0) {
    return { ok: true, acknowledged: 0 };
  }

  await db
    .update(fieldEvents)
    .set({ synced: 1 })
    .where(and(eq(fieldEvents.chatId, userId), inArray(fieldEvents.externalId, externalIds)))
    .run();

  return { ok: true, acknowledged: externalIds.length };
}
