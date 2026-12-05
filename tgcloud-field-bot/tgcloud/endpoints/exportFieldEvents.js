import { db, EndpointError } from 'sdk';
import { and, asc, desc, eq } from 'sdk/db';
import { fieldEvents } from '../schema.js';
import { buildBridgeEnvelope } from '../lib/classifier.js';

/**
 * Telegram Serverless endpoint: возвращает накопленные полевые записи
 * в формате zhadnie-igry.field-bridge.v1 (для Mini App или `npx @tgcloud/cli run`).
 */
export default async function exportFieldEvents(input = {}, ctx = {}) {
  const userId = ctx?.initData?.user?.id ?? input.chatId;
  if (typeof userId !== 'number') {
    throw new EndpointError('Не определён chatId / initData.user.id', { code: 'UNAUTHORIZED' });
  }

  const includeSynced = Boolean(input.includeSynced);
  const limit = Math.min(200, Math.max(1, Number(input.limit) || 50));

  const rows = includeSynced
    ? await db
        .select()
        .from(fieldEvents)
        .where(eq(fieldEvents.chatId, userId))
        .orderBy(desc(fieldEvents.id))
        .limit(limit)
        .all()
    : await db
        .select()
        .from(fieldEvents)
        .where(and(eq(fieldEvents.chatId, userId), eq(fieldEvents.synced, 0)))
        .orderBy(asc(fieldEvents.id))
        .limit(limit)
        .all();

  const ordered = includeSynced ? [...rows].reverse() : rows;
  return buildBridgeEnvelope(ordered);
}
