export type ModelCooldownKind = 'quota' | 'server' | 'model_missing' | 'rejected';

export interface ModelCooldown {
  isBlocked(model: string): boolean;
  block(model: string, untilMs: number): void;
  blockFor(model: string, durationMs: number): void;
  available(models: readonly string[]): string[];
  reset(): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PersistedModelCooldown extends ModelCooldown {
  activateApiKey(apiKey: string): void;
}

type Clock = () => number;

export function createModelCooldown(clock: Clock = () => Date.now()): ModelCooldown {
  const blockedUntil = new Map<string, number>();
  const isBlocked = (model: string) => (blockedUntil.get(model) ?? 0) > clock();
  return {
    isBlocked,
    block(model, untilMs) {
      blockedUntil.set(model, untilMs);
    },
    blockFor(model, durationMs) {
      blockedUntil.set(model, clock() + durationMs);
    },
    available(models) {
      return models.filter((model) => !isBlocked(model));
    },
    reset() {
      blockedUntil.clear();
    },
  };
}

const STORAGE_PREFIX = 'nova-gemini-model-cooldowns.v1';
const ACTIVE_KEY_STORAGE_KEY = 'nova-gemini-active-key-hash.v1';

function hashApiKey(apiKey: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < apiKey.length; index += 1) {
    hash ^= apiKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

interface PersistedCooldownData {
  blocks: Record<string, number>;
}

export function createPersistedModelCooldown(options: {
  storage: StorageLike;
  clock?: Clock;
}): PersistedModelCooldown {
  const clock = options.clock ?? (() => Date.now());
  const blockedUntil = new Map<string, number>();
  let currentKeyHash = '';

  const persist = () => {
    if (!currentKeyHash) return;
    const data: PersistedCooldownData = {
      blocks: Object.fromEntries(blockedUntil),
    };
    try {
      options.storage.setItem(`${STORAGE_PREFIX}:${currentKeyHash}`, JSON.stringify(data));
    } catch {
      // Storage can be unavailable; the in-memory cooldown still works.
    }
  };

  const load = () => {
    blockedUntil.clear();
    try {
      const raw = options.storage.getItem(`${STORAGE_PREFIX}:${currentKeyHash}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedCooldownData> | null;
      if (!parsed?.blocks) return;
      for (const [model, untilMs] of Object.entries(parsed.blocks)) {
        if (typeof untilMs === 'number' && Number.isFinite(untilMs)) {
          blockedUntil.set(model, untilMs);
        }
      }
    } catch {
      // Corrupt storage falls back to an empty in-memory store.
    }
  };

  try {
    const activeHash = options.storage.getItem(ACTIVE_KEY_STORAGE_KEY);
    if (activeHash && /^[0-9a-f]{8}$/u.test(activeHash)) {
      currentKeyHash = activeHash;
      load();
    }
  } catch {
    // Corrupt or unavailable active-key storage starts with an empty in-memory store.
  }

  const isBlocked = (model: string) => (blockedUntil.get(model) ?? 0) > clock();
  return {
    isBlocked,
    block(model, untilMs) {
      blockedUntil.set(model, untilMs);
      persist();
    },
    blockFor(model, durationMs) {
      blockedUntil.set(model, clock() + durationMs);
      persist();
    },
    available(models) {
      return models.filter((model) => !isBlocked(model));
    },
    reset() {
      blockedUntil.clear();
      persist();
    },
    activateApiKey(apiKey) {
      const nextHash = hashApiKey(apiKey);
      if (nextHash === currentKeyHash) return;
      currentKeyHash = nextHash;
      try {
        options.storage.setItem(ACTIVE_KEY_STORAGE_KEY, nextHash);
      } catch {
        // Storage can be unavailable; the in-memory key switch still works.
      }
      load();
    },
  };
}

const defaultStorage: StorageLike | undefined =
  typeof localStorage !== 'undefined'
    ? {
        getItem: (key) => localStorage.getItem(key),
        setItem: (key, value) => localStorage.setItem(key, value),
        removeItem: (key) => localStorage.removeItem(key),
      }
    : undefined;

export const sharedModelCooldown = createPersistedModelCooldown({
  storage:
    defaultStorage ??
    ({
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    } satisfies StorageLike),
});

const PACIFIC_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function pacificParts(ms: number): DateParts {
  const values: Partial<Record<keyof DateParts, number>> = {};
  for (const part of PACIFIC_FORMATTER.formatToParts(new Date(ms))) {
    if (part.type in values || part.type === 'literal') continue;
    const key = part.type as keyof DateParts;
    values[key] = Number(part.value);
  }
  return values as DateParts;
}

function pacificOffsetMs(ms: number): number {
  const parts = pacificParts(ms);
  const localAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return localAsUtc - ms;
}

/** Next 00:00 in America/Los_Angeles, with DST offset resolved at that midnight. */
export function nextPacificMidnight(nowMs: number): number {
  const parts = pacificParts(nowMs);
  const candidate = Date.UTC(parts.year, parts.month - 1, parts.day + 1);
  let target = candidate;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const adjusted = candidate - pacificOffsetMs(target);
    if (adjusted === target) return target;
    target = adjusted;
  }
  return target;
}

function detailsOf(error: unknown): unknown[] {
  if (!error) return [];
  const record =
    typeof error === 'object'
      ? (error as { details?: unknown; message?: unknown })
      : { message: String(error) };
  if (Array.isArray(record.details)) return record.details;
  if (typeof record.message === 'string') {
    try {
      const parsed = JSON.parse(record.message) as {
        details?: unknown;
        error?: { details?: unknown };
      };
      if (Array.isArray(parsed.details)) return parsed.details;
      if (Array.isArray(parsed.error?.details)) return parsed.error.details;
    } catch {
      // Unknown error shape: use the defensive quota fallback.
    }
    const quotaId = /nova_quota_id=([^\s]+)/u.exec(record.message)?.[1];
    const retryDelay = /nova_retry_delay=([^\s]+)/u.exec(record.message)?.[1];
    const metadata: unknown[] = [];
    if (quotaId) {
      metadata.push({
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        violations: [{ quotaId }],
      });
    }
    if (retryDelay) {
      metadata.push({
        '@type': 'type.googleapis.com/google.rpc.RetryInfo',
        retryDelay,
      });
    }
    if (metadata.length) return metadata;
  }
  return [];
}

function retryDelayMs(details: unknown[]): number | undefined {
  const retry = details.find(
    (detail) =>
      detail &&
      typeof detail === 'object' &&
      (detail as { '@type'?: unknown })['@type'] === 'type.googleapis.com/google.rpc.RetryInfo',
  ) as { retryDelay?: unknown } | undefined;
  if (typeof retry?.retryDelay !== 'string') return undefined;
  const match = /^(\d+(?:\.\d+)?)s$/u.exec(retry.retryDelay.trim());
  return match ? Number(match[1]) * 1_000 : undefined;
}

function quotaIds(details: unknown[]): string[] {
  const ids: string[] = [];
  for (const detail of details) {
    if (
      !detail ||
      typeof detail !== 'object' ||
      (detail as { '@type'?: unknown })['@type'] !== 'type.googleapis.com/google.rpc.QuotaFailure'
    ) {
      continue;
    }
    const violations = (detail as { violations?: unknown }).violations;
    if (!Array.isArray(violations)) continue;
    for (const violation of violations) {
      if (
        violation &&
        typeof violation === 'object' &&
        typeof (violation as { quotaId?: unknown }).quotaId === 'string'
      ) {
        ids.push((violation as { quotaId: string }).quotaId);
      }
    }
  }
  return ids;
}

/** Convert a Gemini error into a model-specific blocked-until timestamp. */
export function cooldownUntilForError(
  error: unknown,
  kind: ModelCooldownKind,
  nowMs: number = Date.now(),
): number {
  if (kind === 'server') return nowMs + 30_000;
  if (kind === 'model_missing') return nowMs + 600_000;
  if (kind === 'rejected') return nowMs + 60_000;
  const details = detailsOf(error);
  const ids = quotaIds(details);
  if (ids.some((id) => /PerDay|per.?day|daily/iu.test(id))) return nextPacificMidnight(nowMs);
  return nowMs + (retryDelayMs(details) ?? 60_000);
}
