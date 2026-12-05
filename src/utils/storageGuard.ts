import type {
  PlayerState,
  QuarantineCategory,
  QuarantineRecord,
} from '../types/rpg';

export const PLAYER_STATE_SCHEMA_VERSION = 2;
export const QUARANTINE_LOCAL_STORAGE_KEY = 'rpg_os_quarantine_v1';
export const MAX_QUARANTINE_RECORDS = 200;
const MAX_QUARANTINE_PAYLOAD_CHARS = 80_000;

export type SerializedContainerKind =
  | 'missing'
  | 'empty_string'
  | 'valid_empty'
  | 'valid_state'
  | 'incompatible_schema'
  | 'corrupted_json';

export type ValuePresenceKind =
  | 'missing'
  | 'null'
  | 'empty_string'
  | 'zero'
  | 'false'
  | 'present';

/**
 * Strictly distinguishes absence of data, null, empty string, numeric 0, and boolean false
 * so real measurements/facts are never silently coerced to 0 or overwritten.
 */
export function classifyValuePresence(value: unknown): ValuePresenceKind {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (typeof value === 'string' && value.trim() === '') return 'empty_string';
  if (typeof value === 'number' && value === 0) return 'zero';
  if (value === false) return 'false';
  return 'present';
}

export interface SerializedInspectionResult {
  kind: SerializedContainerKind;
  parsed?: unknown;
  detectedSchemaVersion?: number;
  reason?: string;
  rawPayload?: string;
}

/**
 * Inspects a raw string from storage/import and strictly differentiates:
 * missing key, empty string, valid empty container ({} or []), valid PlayerState,
 * incompatible/future schema or primitive (null/0/false/string), and corrupted JSON.
 */
export function inspectSerializedStatePayload(
  rawText: string | null | undefined
): SerializedInspectionResult {
  if (rawText === null || rawText === undefined) {
    return { kind: 'missing', reason: 'Ключ отсутствует в хранилище.' };
  }
  if (typeof rawText !== 'string') {
    return {
      kind: 'incompatible_schema',
      reason: `Ожидалась JSON-строка, получен тип ${typeof rawText}.`,
      rawPayload: String(rawText),
    };
  }
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return {
      kind: 'empty_string',
      reason: 'Пустая строка в контейнере (не является нулём или валидным JSON).',
      rawPayload: rawText,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      kind: 'corrupted_json',
      reason: `Повреждённый JSON: ${err instanceof Error ? err.message : 'ошибка синтаксиса'}. Исходные данные сохранены в карантин.`,
      rawPayload: rawText,
    };
  }

  // Distinguish null, 0, false, primitives from objects
  if (parsed === null || typeof parsed !== 'object') {
    return {
      kind: 'incompatible_schema',
      parsed,
      reason: `Несовместимый JSON-примитив (${parsed === null ? 'null' : typeof parsed}: ${String(parsed)}).`,
      rawPayload: rawText,
    };
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return {
        kind: 'valid_empty',
        parsed,
        reason: 'Пустой валидный массив [] (не перезаписывает существующий прогресс).',
      };
    }
    return {
      kind: 'incompatible_schema',
      parsed,
      reason: 'Получен массив вместо объекта состояния PlayerState.',
      rawPayload: rawText,
    };
  }

  const obj = parsed as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 0) {
    return {
      kind: 'valid_empty',
      parsed,
      reason: 'Пустой валидный JSON-объект {} (не перезаписывает существующий прогресс).',
    };
  }

  const rawSchemaVer = obj.schemaVersion;
  const detectedSchemaVersion =
    typeof rawSchemaVer === 'number' && Number.isFinite(rawSchemaVer)
      ? Math.trunc(rawSchemaVer)
      : 1;

  if (detectedSchemaVersion > PLAYER_STATE_SCHEMA_VERSION) {
    return {
      kind: 'incompatible_schema',
      parsed,
      detectedSchemaVersion,
      reason: `Схема данных v${detectedSchemaVersion} новее поддерживаемой v${PLAYER_STATE_SCHEMA_VERSION}. Автоперезапись заблокирована.`,
      rawPayload: rawText,
    };
  }

  const hasCoreIdentity =
    Boolean(obj.owner && typeof obj.owner === 'object') &&
    Boolean(obj.baseStats && typeof obj.baseStats === 'object');

  if (!hasCoreIdentity) {
    return {
      kind: 'incompatible_schema',
      parsed,
      detectedSchemaVersion,
      reason: 'JSON не содержит обязательных разделов owner / baseStats состояния RPG OS.',
      rawPayload: rawText,
    };
  }

  return {
    kind: 'valid_state',
    parsed,
    detectedSchemaVersion,
  };
}

export function createQuarantineRecord(params: {
  source: string;
  category: QuarantineCategory;
  reason: string;
  rawPayload: unknown;
  externalId?: string;
}): QuarantineRecord {
  const serialized =
    typeof params.rawPayload === 'string'
      ? params.rawPayload
      : (() => {
          try {
            return JSON.stringify(params.rawPayload);
          } catch {
            return String(params.rawPayload);
          }
        })();

  const safePayload =
    serialized.length > MAX_QUARANTINE_PAYLOAD_CHARS
      ? `${serialized.slice(0, MAX_QUARANTINE_PAYLOAD_CHARS)}...[truncated ${serialized.length} chars]`
      : serialized;

  return {
    id: `qr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    recordedAt: new Date().toISOString(),
    source: params.source,
    category: params.category,
    reason: params.reason,
    rawPayload: safePayload,
    ...(params.externalId ? { externalId: params.externalId } : {}),
  };
}

export function appendQuarantineRecords(
  existing: QuarantineRecord[] | undefined,
  incoming: QuarantineRecord | QuarantineRecord[]
): QuarantineRecord[] {
  const list = Array.isArray(incoming) ? incoming : [incoming];
  const base = Array.isArray(existing) ? existing : [];
  if (list.length === 0) return base;

  const seen = new Set<string>();
  const merged: QuarantineRecord[] = [];
  for (const item of [...list, ...base]) {
    if (!item || typeof item !== 'object') continue;
    const dedupeKey = item.id || `${item.source}|${item.externalId ?? ''}|${item.recordedAt}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    merged.push(item);
    if (merged.length >= MAX_QUARANTINE_RECORDS) break;
  }
  return merged;
}

export function readQuarantineFromLocalMirror(): QuarantineRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUARANTINE_LOCAL_STORAGE_KEY);
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is QuarantineRecord =>
        Boolean(x && typeof x === 'object' && typeof (x as QuarantineRecord).id === 'string')
    );
  } catch {
    return [];
  }
}

export function saveQuarantineToLocalMirror(
  incoming: QuarantineRecord | QuarantineRecord[]
): QuarantineRecord[] {
  const existing = readQuarantineFromLocalMirror();
  const next = appendQuarantineRecords(existing, incoming);
  if (typeof localStorage !== 'undefined') {
    try {
      // Keep localStorage mirror compact (latest 30 entries) so quota is never exceeded
      const compact = next.slice(0, 30).map((item) => ({
        ...item,
        rawPayload:
          item.rawPayload.length > 16_000
            ? `${item.rawPayload.slice(0, 16_000)}...[truncated]`
            : item.rawPayload,
      }));
      localStorage.setItem(QUARANTINE_LOCAL_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota restriction on fallback mirror
    }
  }
  return next;
}

export function clearQuarantineLocalMirror(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(QUARANTINE_LOCAL_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface BackupValidationResult {
  ok: boolean;
  kind: SerializedContainerKind;
  migratedFromVersion?: number;
  state?: Partial<PlayerState>;
  quarantineRecord?: QuarantineRecord;
  error?: string;
}

/**
 * Validates and migrates an imported JSON backup or storage payload.
 * Never silently discards corrupted or incompatible payloads — produces a QuarantineRecord.
 */
export function validateAndMigrateBackupJson(
  rawText: string | null | undefined,
  source = 'json_import'
): BackupValidationResult {
  const inspection = inspectSerializedStatePayload(rawText);

  if (inspection.kind !== 'valid_state') {
    const category: QuarantineCategory =
      inspection.kind === 'corrupted_json' ? 'corrupted_storage' : 'incompatible_schema';
    const quarantineRecord =
      inspection.kind === 'missing'
        ? undefined
        : createQuarantineRecord({
            source,
            category,
            reason: inspection.reason ?? `Невалидный контейнер (${inspection.kind}).`,
            rawPayload: inspection.rawPayload ?? String(rawText ?? ''),
          });

    return {
      ok: false,
      kind: inspection.kind,
      quarantineRecord,
      error: inspection.reason ?? 'Файл не является валидным бэкапом «Жадные Игры — RPG OS».',
    };
  }

  const parsed = inspection.parsed as Partial<PlayerState>;
  const fromVer = inspection.detectedSchemaVersion ?? 1;

  // Non-destructive forward migration (v1 -> v2) preserving all existing data verbatim
  const migrated: Partial<PlayerState> = {
    ...parsed,
    schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
    ...(Array.isArray(parsed.quarantine) ? { quarantine: parsed.quarantine } : {}),
  };

  return {
    ok: true,
    kind: 'valid_state',
    migratedFromVersion: fromVer,
    state: migrated,
  };
}
