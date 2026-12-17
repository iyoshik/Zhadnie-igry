import type { PlayerState } from '../types/rpg';
import { isLikelyEmptyDefaultState } from './stateStorage';
import { PLAYER_STATE_SCHEMA_VERSION } from './storageGuard';

export type SupabaseProfileId = 'prod' | 'dev';

export type SupabaseEnvSource =
  | 'query'
  | 'hash'
  | 'override'
  | 'auto_dev'
  | 'auto_prod';

export interface ResolvedSupabaseEnv {
  profileId: SupabaseProfileId;
  source: SupabaseEnvSource;
  reason: string;
}

export interface SupabaseSyncInfo {
  profileId: SupabaseProfileId;
  envSource: SupabaseEnvSource;
  envReason: string;
  status: 'idle' | 'loading' | 'syncing' | 'synced' | 'offline' | 'error';
  initialPullDone: boolean;
  lastSyncedAt?: string;
  errorMessage?: string;
}

export interface SupabasePlayerStateRow {
  id: string;
  state: Partial<PlayerState>;
  updated_at?: string;
}

export interface SupabaseFetchResult {
  ok: boolean;
  row: SupabasePlayerStateRow | null;
  offline?: boolean;
  error?: string;
}

export interface SupabaseUpsertResult {
  ok: boolean;
  updatedAt?: string;
  skippedEmpty?: boolean;
  usedKeepalive?: boolean;
  offline?: boolean;
  error?: string;
}

export const SUPABASE_TABLE = 'player_states';
export const SUPABASE_ENV_OVERRIDE_KEY = 'rpg_os_supabase_env_override_v1';

const DEFAULT_SUPABASE_URL = 'https://tpkhadqlnpgxzatepxpy.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_Gwg1CI3-Wu2RE05E3lM38w_-hvpH8m_';
const KEEPALIVE_SAFE_MAX_BYTES = 60_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 12_000;

export function getSupabaseConfig(): { url: string; anonKey: string } {
  let envUrl = '';
  let envKey = '';
  try {
    envUrl = String(import.meta.env?.VITE_SUPABASE_URL ?? '').trim();
    envKey = String(import.meta.env?.VITE_SUPABASE_ANON_KEY ?? '').trim();
  } catch {
    // Non-Vite runtime (e.g., Node/tsx verification script)
  }
  if (!envUrl && typeof process !== 'undefined' && process.env) {
    envUrl = String(process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').trim();
  }
  if (!envKey && typeof process !== 'undefined' && process.env) {
    envKey = String(process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '').trim();
  }

  const rawUrl = (envUrl || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = envKey || DEFAULT_SUPABASE_ANON_KEY;
  return { url: rawUrl, anonKey };
}

function parseProfileToken(raw: string | null | undefined): SupabaseProfileId | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'dev' || norm === 'development' || norm === 'test' || norm === 'preview') {
    return 'dev';
  }
  if (norm === 'prod' || norm === 'production' || norm === 'live') {
    return 'prod';
  }
  return null;
}

export function getSupabaseEnvOverride(): SupabaseProfileId | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return parseProfileToken(localStorage.getItem(SUPABASE_ENV_OVERRIDE_KEY));
  } catch {
    return null;
  }
}

export function setSupabaseEnvOverride(profile: SupabaseProfileId | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!profile) {
      localStorage.removeItem(SUPABASE_ENV_OVERRIDE_KEY);
    } else {
      localStorage.setItem(SUPABASE_ENV_OVERRIDE_KEY, profile);
    }
  } catch {
    // Ignore storage privacy restrictions
  }
}

function detectDevHostnameReason(hostname: string): string | null {
  const host = hostname.trim().toLowerCase();
  if (!host) return null;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return `локальный хост (${host})`;
  }
  if (
    host === 'aistudio.google.com' ||
    host.endsWith('.aistudio.google.com') ||
    host.endsWith('.scf.usercontent.goog') ||
    host.endsWith('.usercontent.goog') ||
    /^ais-dev-/.test(host)
  ) {
    return `AI Studio / preview (${host})`;
  }
  if (
    host.endsWith('.webcontainer.io') ||
    host.endsWith('.stackblitz.io') ||
    host.endsWith('.csb.app') ||
    host.endsWith('.ngrok-free.app') ||
    host.endsWith('.ngrok.io') ||
    host.endsWith('.trycloudflare.com')
  ) {
    return `превью-туннель (${host})`;
  }
  return null;
}

export interface ResolveSupabaseEnvInput {
  search?: string;
  hash?: string;
  hostname?: string;
  isViteDev?: boolean;
  storedOverride?: SupabaseProfileId | null;
}

/**
 * Deterministically resolves active Supabase profile ('prod' vs 'dev'):
 * 1. Explicit URL query (?env=dev|prod or ?profile=dev|prod)
 * 2. Explicit URL hash (#dev|#prod|#env=dev|#env=prod)
 * 3. Stored user override in localStorage
 * 4. Automatic detection of Vite dev / localhost / AI Studio preview -> 'dev'
 * 5. Otherwise -> 'prod'
 */
export function resolveSupabaseEnv(input?: ResolveSupabaseEnvInput): ResolvedSupabaseEnv {
  const search =
    input?.search !== undefined
      ? input.search
      : typeof window !== 'undefined' && window.location
        ? window.location.search
        : '';
  const hash =
    input?.hash !== undefined
      ? input.hash
      : typeof window !== 'undefined' && window.location
        ? window.location.hash
        : '';
  const hostname =
    input?.hostname !== undefined
      ? input.hostname
      : typeof window !== 'undefined' && window.location
        ? window.location.hostname
        : '';

  let isViteDev = false;
  if (input?.isViteDev !== undefined) {
    isViteDev = Boolean(input.isViteDev);
  } else {
    try {
      isViteDev = Boolean(import.meta.env?.DEV);
    } catch {
      isViteDev = false;
    }
  }

  // 1. Query flag (?env=dev / ?env=prod / ?profile=...)
  if (search) {
    try {
      const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
      const fromQuery =
        parseProfileToken(params.get('env')) ?? parseProfileToken(params.get('profile'));
      if (fromQuery) {
        return {
          profileId: fromQuery,
          source: 'query',
          reason: `URL-флаг ?env=${fromQuery}`,
        };
      }
    } catch {
      // Ignore malformed query
    }
  }

  // 2. Hash flag (#dev / #prod / #env=dev / #env=prod)
  if (hash) {
    const cleanHash = hash.replace(/^#/, '').trim();
    const directHash = parseProfileToken(cleanHash);
    if (directHash) {
      return {
        profileId: directHash,
        source: 'hash',
        reason: `URL-хэш #${directHash}`,
      };
    }
    const envMatch = cleanHash.match(/(?:^|[&/?])env=([a-z]+)/i);
    const hashParam = parseProfileToken(envMatch?.[1]);
    if (hashParam) {
      return {
        profileId: hashParam,
        source: 'hash',
        reason: `URL-хэш #env=${hashParam}`,
      };
    }
  }

  // 3. Explicit manual override saved in localStorage
  const storedOverride =
    input?.storedOverride !== undefined ? input.storedOverride : getSupabaseEnvOverride();
  if (storedOverride) {
    return {
      profileId: storedOverride,
      source: 'override',
      reason: `ручной выбор (${storedOverride.toUpperCase()})`,
    };
  }

  // 4. Auto-detect local/preview/AI Studio dev context
  const devHostReason = detectDevHostnameReason(hostname);
  if (devHostReason) {
    return {
      profileId: 'dev',
      source: 'auto_dev',
      reason: devHostReason,
    };
  }
  if (isViteDev) {
    return {
      profileId: 'dev',
      source: 'auto_dev',
      reason: 'режим разработки (Vite DEV)',
    };
  }

  // 5. Production default
  return {
    profileId: 'prod',
    source: 'auto_prod',
    reason: hostname ? `боевой домен (${hostname})` : 'боевое окружение',
  };
}

/**
 * Prepares a compact, schema-versioned PlayerState JSON snapshot for Supabase jsonb storage:
 * strips heavy base64 photoDataUrl blobs while keeping 100% of gameplay, sleep, food,
 * habits, streaks, pillars, finance, and chronicle data intact.
 */
export function prepareStateForSupabase(state: PlayerState): PlayerState {
  return {
    ...state,
    schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
    foodLog: Array.isArray(state.foodLog)
      ? state.foodLog.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
    inventory: Array.isArray(state.inventory)
      ? state.inventory.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
    weightHistory: Array.isArray(state.weightHistory)
      ? state.weightHistory.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
  };
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function buildHeaders(anonKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    Accept: 'application/json',
    ...extra,
  };
}

function isValidCloudStatePayload(val: unknown): val is Partial<PlayerState> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return Boolean(obj.owner && typeof obj.owner === 'object');
}

export async function fetchPlayerStateFromSupabase(
  profileId: SupabaseProfileId,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<SupabaseFetchResult> {
  if (isBrowserOffline()) {
    return { ok: false, row: null, offline: true, error: 'Нет подключения к сети.' };
  }
  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { ok: false, row: null, error: 'Fetch API недоступен.' };
  }

  const { url, anonKey } = getSupabaseConfig();
  const endpoint = `${url}/rest/v1/${SUPABASE_TABLE}?id=eq.${encodeURIComponent(profileId)}&select=id,state,updated_at&limit=1`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS)
      : null;

  try {
    const res = await fetchFn(endpoint, {
      method: 'GET',
      headers: buildHeaders(anonKey),
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!res.ok) {
      let detail = `Supabase HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { message?: string; error?: string };
        if (errBody?.message || errBody?.error) {
          detail = `${detail}: ${errBody.message ?? errBody.error}`;
        }
      } catch {
        // Ignore non-JSON error body
      }
      return { ok: false, row: null, error: detail };
    }

    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: true, row: null };
    }

    const first = rows[0] as Record<string, unknown> | null;
    if (!first || typeof first !== 'object' || !isValidCloudStatePayload(first.state)) {
      return { ok: true, row: null };
    }

    return {
      ok: true,
      row: {
        id: typeof first.id === 'string' ? first.id : profileId,
        state: first.state,
        updated_at: typeof first.updated_at === 'string' ? first.updated_at : undefined,
      },
    };
  } catch (err) {
    const offline = isBrowserOffline();
    return {
      ok: false,
      row: null,
      offline,
      error: offline
        ? 'Нет сети — используется локальный кэш.'
        : err instanceof Error
          ? err.message
          : 'Ошибка чтения состояния из Supabase.',
    };
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}

export async function upsertPlayerStateToSupabase(
  profileId: SupabaseProfileId,
  state: PlayerState,
  options?: {
    keepalive?: boolean;
    allowEmptyReset?: boolean;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<SupabaseUpsertResult> {
  if (!options?.allowEmptyReset && isLikelyEmptyDefaultState(state)) {
    return {
      ok: false,
      skippedEmpty: true,
      error: 'Защита облака: пустое стартовое состояние не отправлено в Supabase.',
    };
  }

  if (isBrowserOffline()) {
    return { ok: false, offline: true, error: 'Нет сети — изменения сохранены в локальный буфер.' };
  }

  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { ok: false, error: 'Fetch API недоступен.' };
  }

  const { url, anonKey } = getSupabaseConfig();
  const endpoint = `${url}/rest/v1/${SUPABASE_TABLE}?on_conflict=id`;
  const updatedAt =
    typeof state.lastSavedAt === 'string' && state.lastSavedAt.trim()
      ? state.lastSavedAt
      : new Date().toISOString();

  const preparedState = prepareStateForSupabase(state);
  const body = JSON.stringify({
    id: profileId,
    state: preparedState,
    updated_at: updatedAt,
  });

  // Browsers enforce a hard ~64 KiB cap on keepalive request bodies; only attach keepalive when safely under cap.
  const byteLength =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(body).length
      : body.length * 2;
  const useKeepalive = Boolean(options?.keepalive) && byteLength <= KEEPALIVE_SAFE_MAX_BYTES;

  const controller =
    !useKeepalive && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS)
      : null;

  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: buildHeaders(anonKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body,
      ...(useKeepalive ? { keepalive: true } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!res.ok) {
      let detail = `Supabase HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { message?: string; error?: string };
        if (errBody?.message || errBody?.error) {
          detail = `${detail}: ${errBody.message ?? errBody.error}`;
        }
      } catch {
        // Ignore non-JSON error body
      }
      return { ok: false, usedKeepalive: useKeepalive, error: detail };
    }

    return {
      ok: true,
      updatedAt,
      usedKeepalive: useKeepalive,
    };
  } catch (err) {
    const offline = isBrowserOffline();
    return {
      ok: false,
      offline,
      usedKeepalive: useKeepalive,
      error: offline
        ? 'Нет сети — изменения сохранены в локальный буфер.'
        : err instanceof Error
          ? err.message
          : 'Ошибка записи состояния в Supabase.',
    };
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}
