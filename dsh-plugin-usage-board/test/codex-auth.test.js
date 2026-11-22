/**
 * Tests for the read-only Codex Connect credential reader.
 *
 * Everything here is local filesystem work in a temporary DSH home: no
 * network, no real credential, and no writes back to the document. The reader
 * is deliberately strict about the file it accepts, because it is the one
 * place the usage board touches another plugin's private credential.
 *
 * @module dsh-plugin-usage-board/test/codex-auth
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  OPENAI_CODEX_AUTH_FILENAME,
  OPENAI_CODEX_AUTH_MAX_BYTES,
  codexAuthPath,
  readCodexCredential,
  resolveDshHome,
} from '../src/host/codex-auth.js';

const ACCESS = 'codex-FAKE-ACCESS-TOKEN-0123456789abcdef';
const REFRESH = 'codex-FAKE-REFRESH-TOKEN-0123456789abcdef';
const ACCOUNT = '11111111-2222-3333-4444-555555555555';

/**
 * One document shaped like Codex Connect's v2 file.
 * @param {object} [overrides]
 * @returns {object}
 */
function document(overrides = {}) {
  return {
    version: 2,
    activeAccountId: ACCOUNT,
    credentials: [
      {
        type: 'oauth',
        access: ACCESS,
        refresh: REFRESH,
        expires: Date.now() + 10 * 24 * 60 * 60 * 1000,
        accountId: ACCOUNT,
      },
    ],
    ...overrides,
  };
}

/**
 * Create a temporary DSH home.
 * @param {import('node:test').TestContext} t
 * @returns {string}
 */
function homeFor(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-board-auth-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

/**
 * Write one owner-only document.
 * @param {string} home
 * @param {string} text
 * @returns {string} the file path
 */
function writeDocument(home, text) {
  const file = codexAuthPath(home);
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

describe('resolveDshHome', () => {
  it('prefers a non-empty trimmed DSH_HOME and falls back to ~/.dsh', () => {
    assert.equal(resolveDshHome({ DSH_HOME: '  /tmp/custom  ' }, '/home/me'), '/tmp/custom');
    assert.equal(resolveDshHome({ DSH_HOME: '   ' }, '/home/me'), path.join('/home/me', '.dsh'));
    assert.equal(resolveDshHome({}, '/home/me'), path.join('/home/me', '.dsh'));
    assert.equal(resolveDshHome(null, '/home/me'), path.join('/home/me', '.dsh'));
  });

  it('builds the document path under the home', () => {
    assert.equal(codexAuthPath('/tmp/dsh'), path.join('/tmp/dsh', OPENAI_CODEX_AUTH_FILENAME));
  });
});

describe('readCodexCredential', () => {
  it('reads the active v2 credential without returning the refresh token', async (t) => {
    const home = homeFor(t);
    const doc = document();
    writeDocument(home, JSON.stringify(doc, null, 2));
    const read = await readCodexCredential({ home });
    assert.equal(read.ok, true);
    assert.deepEqual(read.credential, {
      access: ACCESS,
      accountId: ACCOUNT,
      expires: doc.credentials[0].expires,
    });
    assert.equal('refresh' in read.credential, false, 'the refresh token must never leave the reader');
  });

  it('selects the active account when several are stored', async (t) => {
    const home = homeFor(t);
    const other = '99999999-9999-9999-9999-999999999999';
    writeDocument(
      home,
      JSON.stringify(
        document({
          activeAccountId: other,
          credentials: [
            document().credentials[0],
            {
              type: 'oauth',
              access: 'codex-OTHER-ACCESS-TOKEN-0123456789abcdef',
              refresh: 'codex-OTHER-REFRESH-TOKEN-0123456789abcdef',
              expires: Date.now() + 1000,
              accountId: other,
            },
          ],
        }),
        null,
        2,
      ),
    );
    const read = await readCodexCredential({ home });
    assert.equal(read.ok, true);
    assert.equal(read.credential.access, 'codex-OTHER-ACCESS-TOKEN-0123456789abcdef');
    assert.equal(read.credential.accountId, other);
  });

  it('reports a missing document or missing home as missing', async (t) => {
    const home = homeFor(t);
    assert.deepEqual(await readCodexCredential({ home }), { ok: false, reason: 'missing' });
    assert.deepEqual(await readCodexCredential({ home: '' }), { ok: false, reason: 'missing' });
    assert.deepEqual(await readCodexCredential({}), { ok: false, reason: 'missing' });
  });

  it('reports malformed JSON, an unsupported version and bad shapes as malformed', async (t) => {
    const cases = [
      '{not json',
      JSON.stringify({ ...document(), version: 1 }),
      JSON.stringify({ ...document(), activeAccountId: 'missing-account' }),
      JSON.stringify({ ...document(), credentials: [] }),
      JSON.stringify({ ...document(), credentials: [{ ...document().credentials[0], type: 'api_key' }] }),
      JSON.stringify({ ...document(), credentials: [{ ...document().credentials[0], access: '' }] }),
      JSON.stringify({ ...document(), credentials: [{ ...document().credentials[0], refresh: '' }] }),
      JSON.stringify({ ...document(), credentials: [{ ...document().credentials[0], expires: 0 }] }),
      JSON.stringify({ ...document(), credentials: [{ ...document().credentials[0], accountId: '' }] }),
      '[]',
      'null',
    ];
    for (const text of cases) {
      const home = homeFor(t);
      writeDocument(home, text);
      assert.deepEqual(await readCodexCredential({ home }), { ok: false, reason: 'malformed' }, text);
    }
  });

  it('rejects a document readable beyond its owner (POSIX)', async (t) => {
    if (process.platform === 'win32') return;
    const home = homeFor(t);
    const file = writeDocument(home, JSON.stringify(document(), null, 2));
    fs.chmodSync(file, 0o644);
    assert.deepEqual(await readCodexCredential({ home }), { ok: false, reason: 'insecure' });
  });

  it('rejects an oversized document and a non-file path', async (t) => {
    const oversized = homeFor(t);
    const big = writeDocument(oversized, JSON.stringify({ ...document(), padding: 'x'.repeat(OPENAI_CODEX_AUTH_MAX_BYTES) }));
    assert.equal(fs.statSync(big).size > OPENAI_CODEX_AUTH_MAX_BYTES, true);
    assert.deepEqual(await readCodexCredential({ home: oversized }), { ok: false, reason: 'malformed' });

    const directoryHome = homeFor(t);
    fs.mkdirSync(codexAuthPath(directoryHome));
    assert.deepEqual(await readCodexCredential({ home: directoryHome }), { ok: false, reason: 'unreadable' });
  });

  it('never writes the document it reads', async (t) => {
    const home = homeFor(t);
    const file = writeDocument(home, JSON.stringify(document(), null, 2));
    const before = { text: fs.readFileSync(file, 'utf8'), mtime: fs.statSync(file).mtimeMs, mode: fs.statSync(file).mode };
    await readCodexCredential({ home });
    const after = { text: fs.readFileSync(file, 'utf8'), mtime: fs.statSync(file).mtimeMs, mode: fs.statSync(file).mode };
    assert.deepEqual(after, before);
  });
});
