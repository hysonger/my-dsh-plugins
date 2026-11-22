/**
 * Provider registry for the usage board.
 *
 * The host's `SnapshotService` imports {@link PROVIDERS} and calls each
 * adapter's `read()` with the shared context. The order here is the order the
 * dashboard renders, and matches `PROVIDER_IDS` in the frozen protocol:
 * deepseek-account, zai-coding-cn, kimi-coding, opencode-go, openai-codex.
 *
 * Each adapter is `{ id, label, credentialRefs, read(context) }` and is total —
 * `read()` always resolves a `ProviderSnapshot` and never rejects, so one
 * broken provider can never take the whole board down. `credentialRefs` may be
 * empty for a file-backed provider whose credential is owned by another plugin
 * (OpenAI Codex).
 *
 * @module dsh-plugin-usage-board/host/providers
 */

import { deepseekAdapter } from './deepseek.js';
import { glmAdapter } from './glm.js';
import { kimiAdapter } from './kimi.js';
import { opencodeGoAdapter } from './opencode-go.js';
import { openaiCodexAdapter } from './openai-codex.js';

/**
 * Every adapter the dashboard knows, in display order.
 *
 * @type {import('./common.js').ProviderAdapter[]}
 */
export const PROVIDERS = [deepseekAdapter, glmAdapter, kimiAdapter, opencodeGoAdapter, openaiCodexAdapter];

export { deepseekAdapter, glmAdapter, kimiAdapter, opencodeGoAdapter, openaiCodexAdapter };

/**
 * Look up one adapter by provider id.
 *
 * @param {string} id A `PROVIDER_IDS` member.
 * @returns {import('./common.js').ProviderAdapter|undefined}
 */
export function providerById(id) {
  return PROVIDERS.find((adapter) => adapter.id === id);
}

export default PROVIDERS;
