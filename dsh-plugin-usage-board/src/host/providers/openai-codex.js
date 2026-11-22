/**
 * OpenAI Codex (ChatGPT subscription) adapter.
 *
 * This is a **subscription** provider, not an API-key wallet. The credential is
 * the OAuth document Codex Connect keeps at
 * `$DSH_HOME/.openai-codex-auth.json`; the adapter reads it, never refreshes it
 * and never writes it. Codex Connect rotates the refresh token under its own
 * writer lock and atomically replaces the document, so a reader that re-reads
 * on every snapshot and retries once after a 401 whose access token changed
 * follows the rotation without ever holding the refresh token.
 *
 * Verified live 2026-11-20 against the active Codex Connect account:
 *
 * ```
 * GET https://chatgpt.com/backend-api/wham/usage
 * Authorization: Bearer <access>
 * chatgpt-account-id: <account id>
 * accept: application/json
 * ```
 *
 * ```json
 * {"plan_type":"plus",
 *  "rate_limit":{
 *    "primary_window":  {"used_percent":13,"limit_window_seconds":18000,"reset_at":1795125558},
 *    "secondary_window":{"used_percent":84,"limit_window_seconds":604800,"reset_at":1795315029}},
 *  "additional_rate_limits":null,
 *  "credits":{"has_credits":false,"unlimited":false,"balance":"0"},
 *  "spend_control":{"reached":false,"individual_limit":null}}
 * ```
 *
 * The endpoint belongs to the official Codex client rather than a documented
 * public API, so every shape failure degrades to a normal provider row. The
 * response also carries `email`, `user_id` and `account_id`; none of them ever
 * reaches this row — `account` is `null`, following the DeepSeek adapter's
 * rule that an identity chip is not usage data. `credits` and `spend_control`
 * are not displayed either: the wire protocol has no currency-neutral balance,
 * and both are absent on the account this was verified against.
 *
 * @module dsh-plugin-usage-board/host/providers/openai-codex
 */

import { makeProvider, makeWindow, round1 } from '../../shared/protocol.js';
import { readCodexCredential } from '../codex-auth.js';
import {
  REQUEST_TIMEOUT_MS,
  classifyTransport,
  clock,
  failureFromThrow,
  invalidResponse,
} from './common.js';

/** Provider id, a `PROVIDER_IDS` member. */
const ID = 'openai-codex';

/** Display name. */
const LABEL = 'OpenAI Codex';

/** Host the usage route lives on, for `meta.host` and diagnostics. */
const HOST = 'chatgpt.com';

/** The one route this adapter reads. */
const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';

/** `meta.source` value for every row this adapter emits. */
const SOURCE = 'wham-usage-api';

/** Bounded response body; the live reply is well under 16 KiB. */
const MAX_RESPONSE_BYTES = 128 * 1024;

/** Maximum length kept from an upstream plan/feature label. */
const MAX_LABEL_LENGTH = 64;

/** Largest `reset_at` a JavaScript Date can represent, in Unix seconds. */
const MAX_RESET_UNIX_SECONDS = Math.floor(864e10);

/** Display names for the plan values the endpoint is known to report. */
const PLAN_LABELS = new Map([
  ['plus', 'ChatGPT Plus'],
  ['pro', 'ChatGPT Pro'],
  ['team', 'ChatGPT Team'],
  ['business', 'ChatGPT Business'],
  ['enterprise', 'ChatGPT Enterprise'],
  ['edu', 'ChatGPT Edu'],
  ['free', 'ChatGPT Free'],
]);

/**
 * Whether a parsed JSON value is a plain object (not null, not an array).
 * @param {unknown} value
 * @returns {boolean}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Short machine tag for a server-declared window length. Known lengths get the
 * same tags the other providers use, so the panel's five-hour rule and the
 * locale dictionaries work without provider-specific branches.
 * @param {number} seconds
 * @returns {string}
 */
function windowTag(seconds) {
  if (seconds === 18_000) return '5h';
  if (seconds === 604_800) return 'weekly';
  if (seconds === 3_600) return 'hourly';
  if (seconds === 86_400) return 'daily';
  if (seconds === 2_592_000) return 'monthly';
  return `${seconds}s`;
}

/**
 * Locale key for a window tag. Unknown durations fall back to a generic key;
 * the raw duration is carried in `note` by the caller.
 * @param {string} tag
 * @returns {string}
 */
function labelKeyForTag(tag) {
  if (tag === '5h') return 'openai-codex.5h';
  if (tag === 'weekly') return 'openai-codex.weekly';
  if (tag === 'hourly') return 'openai-codex.hourly';
  if (tag === 'daily') return 'openai-codex.daily';
  if (tag === 'monthly') return 'openai-codex.monthly';
  return 'openai-codex.window';
}

/**
 * Human-readable plan chip. Unknown values are shown verbatim, never guessed
 * into a plan tier the account may not have.
 * @param {unknown} value
 * @returns {string|null}
 */
function planLabel(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;
  const known = PLAN_LABELS.get(raw.toLowerCase());
  if (known !== undefined) return known;
  return raw.slice(0, MAX_LABEL_LENGTH);
}

/**
 * Convert `reset_at` (Unix seconds) to epoch milliseconds, or null.
 *
 * A bad reset time is not allowed to discard the quota numbers beside it: the
 * percentage is still true, so the window renders without a countdown.
 * @param {unknown} value
 * @returns {number|null}
 */
function resetAtMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_RESET_UNIX_SECONDS) {
    return null;
  }
  const milliseconds = Math.round(value * 1000);
  return Number.isFinite(new Date(milliseconds).getTime()) ? milliseconds : null;
}

/**
 * Normalize one server-reported window.
 * @param {unknown} value `primary_window` or `secondary_window`.
 * @param {{ idPrefix: string, note: string|null }} options
 * @returns {{ window: import('../../shared/protocol.js').UsageWindow }|{ bad: true }|null}
 *   null when the window is absent.
 */
function parseWindow(value, { idPrefix, note }) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return { bad: true };

  const used = value.used_percent;
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) return { bad: true };

  const seconds = value.limit_window_seconds;
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds <= 0) return { bad: true };

  const tag = windowTag(seconds);
  const knownDuration = tag !== `${seconds}s`;
  return {
    window: makeWindow({
      id: `${idPrefix}.${tag}`,
      labelKey: labelKeyForTag(tag),
      unit: tag,
      percent: round1(used),
      resetAt: resetAtMs(value.reset_at),
      note: knownDuration ? note : note ?? `${seconds}s window`,
    }),
  };
}

/**
 * Parse one rate-limit bucket (`rate_limit` or an additional bucket's own
 * `rate_limit`). A malformed window is reported to the caller so the primary
 * bucket can fail loudly and an additional bucket can be skipped.
 *
 * @param {unknown} value
 * @param {{ idPrefix: string, note: string|null }} options
 * @returns {{ windows: import('../../shared/protocol.js').UsageWindow[], malformed: boolean }}
 */
function parseRateLimit(value, options) {
  if (value === undefined || value === null) return { windows: [], malformed: false };
  if (!isRecord(value)) return { windows: [], malformed: true };

  /** @type {import('../../shared/protocol.js').UsageWindow[]} */
  const windows = [];
  let malformed = false;
  for (const key of ['primary_window', 'secondary_window']) {
    const parsed = parseWindow(value[key], options);
    if (parsed === null) continue;
    if ('bad' in parsed) {
      malformed = true;
      continue;
    }
    windows.push(parsed.window);
  }
  return { windows, malformed };
}

/**
 * Best-effort parsing of `additional_rate_limits`. A new or malformed metered
 * bucket must not hide the shared Codex windows, so entries that cannot be
 * understood are counted and skipped instead of failing the row.
 *
 * @param {unknown} value
 * @returns {{ windows: import('../../shared/protocol.js').UsageWindow[], skipped: number }}
 */
function parseAdditionalRateLimits(value) {
  if (value === undefined || value === null) return { windows: [], skipped: 0 };
  if (!Array.isArray(value)) return { windows: [], skipped: 1 };

  /** @type {import('../../shared/protocol.js').UsageWindow[]} */
  const windows = [];
  let skipped = 0;

  for (const entry of value) {
    if (!isRecord(entry)) {
      skipped += 1;
      continue;
    }
    const feature = entry.metered_feature;
    if (typeof feature !== 'string' || feature.trim() === '') {
      skipped += 1;
      continue;
    }
    const name = typeof entry.limit_name === 'string' ? entry.limit_name.trim().slice(0, MAX_LABEL_LENGTH) : '';
    const idFeature = feature
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .slice(0, MAX_LABEL_LENGTH);
    const parsed = parseRateLimit(entry.rate_limit, {
      idPrefix: `openai-codex.${idFeature}`,
      note: name === '' ? null : name,
    });
    if (parsed.malformed) skipped += 1;
    windows.push(...parsed.windows);
  }

  return { windows, skipped };
}

/**
 * Parse the usage reply into display data.
 * @param {unknown} json Parsed body.
 * @param {string} rawBody
 * @returns {{ plan: string|null, windows: import('../../shared/protocol.js').UsageWindow[], skipped: number }|{ failure: import('./common.js').AdapterFailure }}
 */
function parseUsage(json, rawBody) {
  if (!isRecord(json)) {
    return { failure: invalidResponse('The OpenAI Codex usage API returned an unexpected body.', rawBody) };
  }
  // A body with neither field is not an empty quota, it is an unknown body.
  if (!Object.hasOwn(json, 'rate_limit') && !Object.hasOwn(json, 'additional_rate_limits')) {
    return { failure: invalidResponse('The OpenAI Codex usage API returned no rate-limit data.', rawBody) };
  }

  const primary = parseRateLimit(json.rate_limit, { idPrefix: 'openai-codex', note: null });
  if (primary.malformed) {
    return { failure: invalidResponse('The OpenAI Codex usage API returned a malformed rate-limit window.', rawBody) };
  }
  const additional = parseAdditionalRateLimits(json.additional_rate_limits);

  return {
    plan: planLabel(json.plan_type),
    windows: [...primary.windows, ...additional.windows],
    skipped: additional.skipped,
  };
}

/**
 * Headers the official Codex client uses for this route. `originator` and the
 * user agent identify the harness; neither is a credential.
 * @param {{ access: string, accountId: string }} credential
 * @returns {Record<string,string>}
 */
function headersFor(credential) {
  return {
    Authorization: `Bearer ${credential.access}`,
    'chatgpt-account-id': credential.accountId,
    Accept: 'application/json',
    'cache-control': 'no-store',
    originator: 'deepseek-harness',
    'user-agent': 'dsh-plugin-usage-board',
  };
}

/**
 * Evidence a malformed or insecure OAuth document produces. The browser-facing
 * message is localized through `message.codexAuthFile`; `code` stays specific
 * for diagnostics.
 *
 * @param {import('../../shared/protocol.js').ProviderSnapshot} row Row builder.
 * @param {'unreadable'|'insecure'|'malformed'} reason
 * @param {Record<string,string>} meta
 * @returns {import('../../shared/protocol.js').ProviderSnapshot}
 */
function authFileRow(row, reason, meta) {
  if (reason === 'insecure') {
    return row({
      status: 'upstream-error',
      code: 'E_CODEX_AUTH_INSECURE',
      messageKey: 'codexAuthFile',
      message: 'The Codex Connect credential file is readable by other users; run chmod 600 on it.',
      meta,
    });
  }
  if (reason === 'unreadable') {
    return row({
      status: 'upstream-error',
      code: 'E_CODEX_AUTH_READ',
      messageKey: 'codexAuthFile',
      message: 'The Codex Connect credential file could not be read.',
      meta,
    });
  }
  return row({
    status: 'upstream-error',
    code: 'E_CODEX_AUTH_FORMAT',
    messageKey: 'codexAuthFile',
    message: 'The Codex Connect credential file has an unsupported format.',
    meta,
  });
}

/**
 * OpenAI Codex adapter.
 *
 * @type {import('./common.js').ProviderAdapter}
 */
export const openaiCodexAdapter = {
  id: ID,
  label: LABEL,
  // File-backed credential: there is no environment-variable reference to
  // resolve. The host passes `codexHome` through SnapshotService extras.
  credentialRefs: [],

  /**
   * Read ChatGPT subscription quota without issuing a model request.
   *
   * @param {import('./common.js').AdapterReadContext & { codexHome?: string }} context
   * @returns {Promise<import('../../shared/protocol.js').ProviderSnapshot>}
   */
  async read({ fetchJson, signal, now, timeoutMs, codexHome } = {}) {
    const startedAt = Date.now();
    const row = (seed) =>
      makeProvider({ id: ID, label: LABEL, fetchedAt: clock(now), latencyMs: Date.now() - startedAt, ...seed });
    const meta = { host: HOST, source: SOURCE };

    if (typeof codexHome !== 'string' || codexHome === '') {
      return row({
        status: 'not-configured',
        message: 'OpenAI Codex is not signed in; sign in through Codex Connect to show its usage.',
        meta,
      });
    }

    const first = await readCodexCredential({ home: codexHome });
    if (!first.ok) {
      if (first.reason === 'missing') {
        return row({
          status: 'not-configured',
          message: 'OpenAI Codex is not signed in; sign in through Codex Connect to show its usage.',
          meta,
        });
      }
      return authFileRow(row, first.reason, meta);
    }

    if (signal?.aborted) {
      return row({ status: 'network-error', code: 'ABORTED', message: 'The read was cancelled.', meta });
    }

    const request = (credential) =>
      fetchJson(USAGE_URL, {
        method: 'GET',
        headers: headersFor(credential),
        signal,
        timeoutMs: typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : REQUEST_TIMEOUT_MS,
        redirect: 'error',
        maxBodyBytes: MAX_RESPONSE_BYTES,
      });

    /** @type {import('./common.js').FetchJsonResult} */
    let result;
    try {
      result = await request(first.credential);
    } catch (error) {
      return row({ ...failureFromThrow(error), meta });
    }

    // A 401/403 right after a rotation is a race, not necessarily a rejected
    // credential: Codex Connect may have replaced the access token after this
    // read captured it. Re-read once and retry only when the token changed.
    if (result.status === 401 || result.status === 403) {
      const second = await readCodexCredential({ home: codexHome });
      if (!second.ok) {
        if (second.reason === 'missing') {
          return row({
            status: 'not-configured',
            message: 'OpenAI Codex is not signed in; sign in through Codex Connect to show its usage.',
            meta,
          });
        }
        return authFileRow(row, second.reason, meta);
      }
      if (second.credential.access === first.credential.access) {
        return row({
          status: 'unauthorized',
          code: `HTTP ${result.status}`,
          messageKey: 'codexReauth',
          message: 'The OpenAI Codex session expired or was rejected; renew it in Codex Connect and try again.',
          meta,
        });
      }
      if (signal?.aborted) {
        return row({ status: 'network-error', code: 'ABORTED', message: 'The read was cancelled.', meta });
      }
      try {
        result = await request(second.credential);
      } catch (error) {
        return row({ ...failureFromThrow(error), meta });
      }
      if (result.status === 401 || result.status === 403) {
        return row({
          status: 'unauthorized',
          code: `HTTP ${result.status}`,
          messageKey: 'codexReauth',
          message: 'The OpenAI Codex session expired or was rejected; renew it in Codex Connect and try again.',
          meta,
        });
      }
    }

    const transportFailure = classifyTransport(result);
    if (transportFailure) return row({ ...transportFailure, meta });

    const parsed = parseUsage(result.json, result.text);
    if ('failure' in parsed) {
      return row({
        ...parsed.failure,
        meta: {
          ...meta,
          ...(parsed.failure.rawSnippet ? { rawSnippet: parsed.failure.rawSnippet } : {}),
        },
      });
    }

    return row({
      status: 'ok',
      plan: parsed.plan,
      windows: parsed.windows,
      balances: [],
      account: null,
      meta: {
        ...meta,
        ...(parsed.skipped > 0 ? { skippedAdditional: parsed.skipped } : {}),
      },
    });
  },
};

export default openaiCodexAdapter;
