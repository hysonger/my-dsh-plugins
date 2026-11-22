/**
 * Read-only access to the OpenAI Codex OAuth document owned by Codex Connect.
 *
 * The usage board deliberately does **not** refresh this credential. Codex
 * Connect owns the file, rotates the refresh token under its own writer lock,
 * and atomically replaces the document; a reader here only ever sees a complete
 * old or a complete new file. The adapter re-reads on every snapshot read and
 * retries once after a 401 whose token changed, which is enough to follow a
 * rotation without touching the refresh token.
 *
 * Everything in this module is total: it answers a discriminated result and
 * never throws. It never returns the refresh token, and it never writes.
 *
 * @module dsh-plugin-usage-board/host/codex-auth
 */

import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Basename of the OAuth document Codex Connect keeps in the DSH home. */
export const OPENAI_CODEX_AUTH_FILENAME = '.openai-codex-auth.json';

/**
 * Upper bound for the complete OAuth document. Codex Connect enforces the same
 * 512 KiB cap; a larger file is not a document we understand.
 */
export const OPENAI_CODEX_AUTH_MAX_BYTES = 512 * 1024;

/** Document format this reader understands. */
const SUPPORTED_VERSION = 2;

/**
 * Resolve the DSH home the same way the rest of the host does: an explicit
 * `DSH_HOME` wins, `~/.dsh` is the fallback.
 *
 * @param {Record<string, string|undefined>} [env] Environment to read.
 * @param {string} [home] User home directory.
 * @returns {string}
 */
export function resolveDshHome(env = process.env, home = homedir()) {
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '';
  return configured === '' ? join(home, '.dsh') : configured;
}

/**
 * Absolute path of the Codex Connect OAuth document for one DSH home.
 * @param {string} home DSH home directory.
 * @returns {string}
 */
export function codexAuthPath(home) {
  return join(home, OPENAI_CODEX_AUTH_FILENAME);
}

/**
 * @typedef {object} CodexCredential
 * @property {string} access OAuth access token, the only secret this plugin uses.
 * @property {string} accountId ChatGPT account id sent as `chatgpt-account-id`.
 * @property {number} expires Epoch ms the access token expires at.
 */

/**
 * @typedef {object} CodexCredentialRead
 * @property {boolean} ok
 * @property {CodexCredential} [credential] Present when `ok` is true.
 * @property {'missing'|'unreadable'|'insecure'|'malformed'} [reason] Machine reason when `ok` is false.
 */

/**
 * Read the active Codex Connect credential without writing anything.
 *
 * `reason` is deliberately coarse and secret-free:
 * - `missing`    — no document, or no DSH home to look in;
 * - `unreadable` — the path exists but cannot be read as a regular file;
 * - `insecure`   — the document is readable by another POSIX user;
 * - `malformed`  — not the supported version/shape, or beyond the size cap.
 *
 * @param {{ home?: string }} [options]
 * @returns {Promise<CodexCredentialRead>}
 */
export async function readCodexCredential({ home } = {}) {
  if (typeof home !== 'string' || home.trim() === '') return { ok: false, reason: 'missing' };
  const filename = codexAuthPath(home);

  /** @type {import('node:fs').Stats} */
  let info;
  try {
    info = await stat(filename);
  } catch (error) {
    return { ok: false, reason: error?.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  if (!info.isFile()) return { ok: false, reason: 'unreadable' };
  if (info.size <= 0 || info.size > OPENAI_CODEX_AUTH_MAX_BYTES) return { ok: false, reason: 'malformed' };
  // Codex Connect refuses a document readable beyond its owner; matching that
  // rule keeps this reader from turning a misconfigured install into a leak.
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) return { ok: false, reason: 'insecure' };

  let text;
  try {
    text = await readFile(filename, 'utf8');
  } catch {
    return { ok: false, reason: 'unreadable' };
  }

  /** @type {unknown} */
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!isRecord(document)) return { ok: false, reason: 'malformed' };
  if (document.version !== SUPPORTED_VERSION) return { ok: false, reason: 'malformed' };
  if (typeof document.activeAccountId !== 'string' || document.activeAccountId === '') {
    return { ok: false, reason: 'malformed' };
  }
  if (!Array.isArray(document.credentials) || document.credentials.length === 0) {
    return { ok: false, reason: 'malformed' };
  }

  const active = document.credentials.find(
    (candidate) => isRecord(candidate) && candidate.accountId === document.activeAccountId,
  );
  if (!isRecord(active)) return { ok: false, reason: 'malformed' };
  if (active.type !== 'oauth') return { ok: false, reason: 'malformed' };
  if (typeof active.access !== 'string' || active.access === '') return { ok: false, reason: 'malformed' };
  if (typeof active.refresh !== 'string' || active.refresh === '') return { ok: false, reason: 'malformed' };
  if (typeof active.accountId !== 'string' || active.accountId === '') return { ok: false, reason: 'malformed' };
  if (typeof active.expires !== 'number' || !Number.isFinite(active.expires) || active.expires <= 0) {
    return { ok: false, reason: 'malformed' };
  }

  return {
    ok: true,
    credential: {
      access: active.access,
      accountId: active.accountId,
      expires: active.expires,
    },
  };
}

/**
 * Whether a parsed JSON value is a plain object (not null, not an array).
 * @param {unknown} value
 * @returns {boolean}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export default readCodexCredential;
