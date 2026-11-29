import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { buildBundleText } from "../scripts/build-client.mjs";
import pluginHost, { Config, apply as applyHost, inject as hostInject } from "../lib/index.js";
import { CHANGES_PATH, COMMITS_PATH, OVERVIEW_PATH } from "../src/shared/protocol.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

test("manifest, locale metadata, cordis patch, icon, and generated client bundle stay in sync", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "dsh-plugin-git-log");
  assert.equal(pkg.dsh?.client?.platform, "web");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.exports?.["."]?.default, "./lib/index.js");
  assert.equal(pkg.exports?.["./client"]?.default, "./lib/client.js");

  const zhMeta = JSON.parse(read("locale/zh.json"));
  const enMeta = JSON.parse(read("locale/en.json"));
  assert.ok(zhMeta.meta?.title && zhMeta.meta?.description);
  assert.ok(enMeta.meta?.title && enMeta.meta?.description);

  const patchText = read("cordis.patch.yml");
  assert.match(patchText, /name:\s*'dsh-plugin-git-log'/);
  assert.match(read("icon.svg"), /<svg[^>]+viewBox="0 0 64 64"/);

  const { protocolCopy, bundle } = buildBundleText();
  assert.equal(read("src/client/protocol-copy.js"), protocolCopy, "src/client/protocol-copy.js drifted; run npm run build");
  assert.equal(read("lib/client.js"), bundle, "lib/client.js drifted; run npm run build");
});

test("host Config schema validates defaults and bounds, and apply registers web routes", () => {
  assert.deepEqual(Config(undefined), {
    allowRemote: false,
    maxPageSize: 50,
    maxDiffBytes: 262144,
    commandTimeoutMs: 10000,
  });
  assert.equal(Config["~standard"].validate({ maxPageSize: 25 }).value.maxPageSize, 25);
  assert.ok(Config["~standard"].validate({ maxPageSize: 999 }).issues?.length > 0);
  assert.ok(Config["~standard"].validate({ allowRemote: "yes" }).issues?.length > 0);
  assert.deepEqual(hostInject, ["webServer"]);
  assert.equal(pluginHost.name, "git-log");

  const registeredPaths = [];
  const cleanups = [];
  const mockCtx = {
    webServer: {
      register(spec) {
        registeredPaths.push(spec.path);
        return () => {};
      },
    },
    logger: () => ({ info() {} }),
    effect(fn) {
      cleanups.push(fn());
    },
  };
  applyHost(mockCtx, {});
  assert.ok(registeredPaths.includes(OVERVIEW_PATH));
  assert.ok(registeredPaths.includes(CHANGES_PATH));
  assert.ok(registeredPaths.includes(COMMITS_PATH));
  for (const dispose of cleanups) dispose?.();
});

function createMinimalReactMock() {
  const hookValues = [];
  const pendingEffects = [];
  const focusCalls = [];
  let cursor = 0;
  return {
    focusCalls,
    createElement(type, props, ...children) {
      const node = { type, props: { ...(props ?? {}), children } };
      if (props?.ref && typeof props.ref === "object" && props["data-change-filter"] === "all") {
        props.ref.current = {
          focus() {
            focusCalls.push(node);
          },
        };
      }
      return node;
    },
    Fragment: Symbol("Fragment"),
    useState(init) {
      const idx = cursor++;
      if (!(idx in hookValues)) {
        hookValues[idx] = typeof init === "function" ? init() : init;
      }
      return [hookValues[idx], (next) => { hookValues[idx] = typeof next === "function" ? next(hookValues[idx]) : next; }];
    },
    useRef(init) {
      const idx = cursor++;
      if (!(idx in hookValues)) hookValues[idx] = { current: init };
      return hookValues[idx];
    },
    useCallback(fn, deps) {
      const idx = cursor++;
      const prev = hookValues[idx];
      const unchanged = prev && deps && prev.deps
        && deps.length === prev.deps.length
        && deps.every((dep, i) => dep === prev.deps[i]);
      if (unchanged) return prev.value;
      hookValues[idx] = { deps: deps ?? [], value: fn };
      return fn;
    },
    useMemo(fn, deps) {
      const idx = cursor++;
      const prev = hookValues[idx];
      const unchanged = prev && deps && prev.deps
        && deps.length === prev.deps.length
        && deps.every((dep, i) => dep === prev.deps[i]);
      if (unchanged) return prev.value;
      const value = fn();
      hookValues[idx] = { deps: deps ?? [], value };
      return value;
    },
    useEffect(fn, deps) {
      const idx = cursor++;
      const prev = hookValues[idx];
      const changed = !prev || !deps || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        hookValues[idx] = { deps: deps ?? [], cleanup: prev?.cleanup };
        pendingEffects.push({ idx, fn });
      }
    },
    useSyncExternalStore(_sub, getSnap) {
      return getSnap();
    },
    resetCursor() {
      cursor = 0;
    },
    flushEffects() {
      while (pendingEffects.length > 0) {
        const eff = pendingEffects.shift();
        hookValues[eff.idx]?.cleanup?.();
        const cleanup = eff.fn();
        if (hookValues[eff.idx]) hookValues[eff.idx].cleanup = typeof cleanup === "function" ? cleanup : undefined;
      }
    },
  };
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children) collectNodes(node.props.children, predicate, out);
  return out;
}

function collectTreeText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectTreeText).join("");
  if (typeof node.type === "function") {
    return collectTreeText(node.type(node.props ?? {}));
  }
  return collectTreeText(node.props?.children);
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(data) {
  return { ok: true, status: 200, async json() { return data; } };
}

test("client bundle obeys DSH __ModuleLoader__ contract, registers sidebar tab & shortcut, and renders states cleanly", () => {
  const bundleCode = read("lib/client.js");
  const reactMock = createMinimalReactMock();
  const requiredAliases = [];
  let loadedEntry = null;

  const appendedStyles = [];
  const headEl = {
    querySelector: () => appendedStyles.find((s) => s.attrs["data-plugin"] === "dsh-plugin-git-log") ?? null,
    appendChild(el) {
      appendedStyles.push(el);
    },
  };
  const fakeDocument = {
    head: headEl,
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        attrs: {},
        textContent: "",
        setAttribute(k, v) { el.attrs[k] = v; },
        remove() {
          const i = appendedStyles.indexOf(el);
          if (i !== -1) appendedStyles.splice(i, 1);
        },
      };
      return el;
    },
  };

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedEntry = entry;
        },
      },
      addEventListener() {},
      removeEventListener() {},
    },
    document: fakeDocument,
    URLSearchParams,
    Date,
    Set,
    Map,
    Error,
    setTimeout,
    clearTimeout,
    AbortController,
  };

  vm.runInNewContext(bundleCode, sandbox);
  assert.equal(loadedEntry?.id, "dsh-plugin-git-log");

  const moduleExports = loadedEntry.factory((alias) => {
    requiredAliases.push(alias);
    if (alias === "react") return reactMock;
    throw new Error(`Unexpected require alias: ${alias}`);
  });

  assert.deepEqual(requiredAliases, ["react"]);
  assert.ok(Array.isArray(moduleExports.inject));
  assert.equal(typeof moduleExports.apply, "function");

  const disposers = [];
  const tabDefinitions = [];
  const registeredSlots = [];
  const registeredShortcuts = [];
  const registeredLocales = {};
  const openedTabs = [];
  const hiddenTabs = [];

  const mockCtx = {
    effect(fn) {
      const d = fn();
      if (typeof d === "function") disposers.push(d);
    },
    inject(services, cb) {
      if (services.includes("shortcuts")) {
        cb({
          shortcuts: {
            register(def) {
              registeredShortcuts.push(def);
              return () => {};
            },
          },
          effect(fn) {
            const d = fn();
            if (typeof d === "function") disposers.push(d);
          },
        });
      }
    },
    locale: {
      register(ns, dicts) {
        registeredLocales[ns] = dicts;
        return () => {};
      },
      bind(ns) {
        return (key) => registeredLocales[ns]?.en?.[key] ?? key;
      },
    },
    sidebarRightTabs: {
      register(def) {
        tabDefinitions.push(def);
        return () => {};
      },
    },
    sidebarRight: {
      commandTarget(el) {
        return el?.dataset?.session ? { host: "dock", sessionId: el.dataset.session } : undefined;
      },
      openTabFromTarget(kind, target) {
        openedTabs.push({ kind, target });
      },
      openTab(kind) {
        openedTabs.push({ kind });
      },
      tabsIn(sessionId) {
        return sessionId === "s1" ? [{ id: "tab-1", kind: "git-log" }] : [];
      },
      hide(tabId) {
        hiddenTabs.push(tabId);
      },
    },
    slots: {
      inject(name, factory) {
        return factory();
      },
      register(meta, component) {
        registeredSlots.push({ meta, component });
        return () => {};
      },
    },
  };

  moduleExports.apply(mockCtx);

  // Verify style tag injected cleanly
  assert.equal(appendedStyles.length, 1);
  assert.match(appendedStyles[0].textContent, /\.dsh-gl-root/);

  // Verify zh & en dictionary parity
  const dicts = registeredLocales.gitLog;
  assert.deepEqual(Object.keys(dicts.zh).sort(), Object.keys(dicts.en).sort());

  // Check every t("...") key literal used in src/client/panel.js exists in both locales
  const panelSrc = read("src/client/panel.js");
  for (const match of panelSrc.matchAll(/\bt\("([a-zA-Z0-9_.]+)"/g)) {
    const key = match[1];
    assert.ok(key in dicts.en, `Missing en locale key: ${key}`);
    assert.ok(key in dicts.zh, `Missing zh locale key: ${key}`);
  }

  // Verify tab definition + guide entry
  assert.equal(tabDefinitions.length, 1);
  assert.equal(tabDefinitions[0].id, "dsh-plugin-git-log");
  assert.equal(tabDefinitions[0].kind, "git-log");
  assert.equal(tabDefinitions[0].guide[0].commandId, "workspace.gitLog");

  // Verify slots registered
  const bodySlot = registeredSlots.find((s) => s.meta.name === "sidebar.right.pane.tab");
  const titleSlot = registeredSlots.find((s) => s.meta.name === "sidebar.right.pane.tab.title");
  const filesActionSlot = registeredSlots.find((s) => s.meta.name === "sidebar.right.tab.files.actions");
  const headerActionSlot = registeredSlots.find((s) => s.meta.name === "conversation.session.header.utilities");
  assert.ok(bodySlot && titleSlot && filesActionSlot && headerActionSlot);
  assert.equal(headerActionSlot.meta.id, "git-log");
  assert.equal(headerActionSlot.meta.order, 0);

  // Verify shortcut command behavior
  assert.equal(registeredShortcuts.length, 1);
  const shortcut = registeredShortcuts[0];
  assert.equal(shortcut.id, "workspace.gitLog");
  assert.equal(shortcut.resolve({ target: {} }).status, "blocked");
  const handled = shortcut.resolve({ target: { dataset: { session: "s1" } } });
  assert.equal(handled.status, "handled");
  handled.run();
  assert.deepEqual(openedTabs, [{ kind: "git-log", target: { host: "dock", sessionId: "s1" } }]);

  // Verify component render output for no-workspace & title & files action
  reactMock.resetCursor();
  const bodyVNode = bodySlot.component({
    sessionId: "s1",
    useTabInfo: () => ({
      tab: { id: "tab-1", title: "Git Log", visible: true, actions: { bindCommands: () => () => {}, openResource() {} } },
      panel: { id: "pane-1", isFloating: false },
    }),
    useSessions: (selector) => selector({ byId: {} }),
    t: (k) => dicts.en[k] ?? k,
  });
  assert.match(collectTreeText(bodyVNode), /No workspace directory/);

  reactMock.resetCursor();
  const titleVNode = titleSlot.component({
    useTabInfo: () => ({ tab: { id: "tab-1", title: "Git Log" } }),
  });
  assert.match(collectTreeText(titleVNode), /Git Log/);

  const filesBtnVNode = filesActionSlot.component({
    sidebarRight: mockCtx.sidebarRight,
    t: (k) => dicts.en[k] ?? k,
  });
  assert.equal(filesBtnVNode.props["data-git-log-files-action"], "true");

  // Header shortcut opens the tab, then collapses it while the tab is visible.
  reactMock.resetCursor();
  const headerVNode = headerActionSlot.component({
    sessionId: "s1",
    sidebarRight: mockCtx.sidebarRight,
    t: (k) => dicts.en[k] ?? k,
  });
  assert.equal(headerVNode.props["data-git-log-header-action"], "true");
  assert.equal(headerVNode.props["aria-pressed"], false);
  openedTabs.length = 0;
  headerVNode.props.onClick({ stopPropagation() {} });
  assert.deepEqual(openedTabs, [{ kind: "git-log" }]);

  reactMock.flushEffects();
  reactMock.resetCursor();
  const pressedHeaderVNode = headerActionSlot.component({
    sessionId: "s1",
    sidebarRight: mockCtx.sidebarRight,
    t: (k) => dicts.en[k] ?? k,
  });
  assert.equal(pressedHeaderVNode.props["aria-pressed"], true);
  hiddenTabs.length = 0;
  pressedHeaderVNode.props.onClick({ stopPropagation() {} });
  assert.deepEqual(hiddenTabs, ["tab-1"]);
  assert.equal(openedTabs.length, 1);

  // Verify cleanup removes injected stylesheet
  for (const d of disposers) d();
  assert.equal(appendedStyles.length, 0);
});

test("ready-state client flow covers commits, workspace changes, structured errors, and stale-request isolation", async () => {
  const bundleCode = read("lib/client.js");
  const reactMock = createMinimalReactMock();
  let loadedEntry = null;
  const fetchCalls = [];
  const openedResources = [];
  const changeRequests = [];
  const overviewRequests = [];
  let currentCwd = "/repo/demo";
  let currentVisible = true;
  let changesResponder = null;
  let overviewResponder = null;

  const sampleOverview = {
    ok: true,
    state: "ready",
    cwd: "/repo/demo",
    repoRoot: "/repo/demo",
    repoName: "demo",
    head: { branch: "main", oid: "abc1234", detached: false, unborn: false },
    status: { dirty: true, staged: 1, modified: 1, untracked: 0, conflicted: 0, total: 2 },
    branches: [{
      name: "main",
      ref: "refs/heads/main",
      kind: "local",
      oid: "abc1234",
      current: true,
      upstream: "",
      ahead: 0,
      behind: 0,
    }],
    tags: [{ name: "v0.1.0", ref: "refs/tags/v0.1.0", oid: "abc1234" }],
  };
  const sampleCommits = {
    ok: true,
    state: "ready",
    commits: [
      {
        hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        shortHash: "aaaaaaa",
        parents: ["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
        authorName: "Alice",
        authorEmail: "alice@example.com",
        authorTime: Math.floor(Date.now() / 1000) - 120,
        commitTime: Math.floor(Date.now() / 1000) - 120,
        decorations: [{ kind: "head", label: "main", raw: "HEAD -> main", current: true }],
        subject: "feat: build git log panel",
        body: "",
        isMerge: false,
      },
      {
        hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        shortHash: "bbbbbbb",
        parents: [],
        authorName: "Alice",
        authorEmail: "alice@example.com",
        authorTime: Math.floor(Date.now() / 1000) - 3600,
        commitTime: Math.floor(Date.now() / 1000) - 3600,
        decorations: [],
        subject: "chore: init repo",
        body: "",
        isMerge: false,
      },
    ],
    hasMore: false,
  };
  const sampleDetail = {
    ok: true,
    state: "ready",
    commit: {
      ...sampleCommits.commits[0],
      committerName: "Alice",
      committerEmail: "alice@example.com",
      body: "Full body paragraph",
    },
    files: [{ status: "M", path: "src/app.js", oldPath: null, insertions: 3, deletions: 1, binary: false }],
    filesTruncated: false,
    totalFiles: 1,
  };
  const sampleDiff = {
    ok: true,
    state: "ready",
    binary: false,
    truncated: false,
    lines: [
      { type: "hunk", oldLine: null, newLine: null, text: "@@ -1,2 +1,4 @@" },
      { type: "del", oldLine: 2, newLine: null, text: "oldLine();" },
      { type: "add", oldLine: null, newLine: 2, text: "newLine();" },
    ],
  };
  const sampleChanges = {
    ok: true,
    state: "ready",
    entries: {
      files: [
        { xy: "RM", path: "src/new-name.js", oldPath: "src/old-name.js", kind: "file" },
        { xy: " M", path: "src/unstaged.js", oldPath: null, kind: "file" },
        { xy: " A", path: "src/intent-to-add.js", oldPath: null, kind: "file" },
        { xy: "UU", path: "src/conflict.js", oldPath: null, kind: "file" },
        { xy: "AA", path: "src/both-added.js", oldPath: null, kind: "file" },
        { xy: "DD", path: "src/both-deleted.js", oldPath: null, kind: "file" },
        { xy: "AU", path: "src/added-by-us.js", oldPath: null, kind: "file" },
        { xy: "UA", path: "src/added-by-them.js", oldPath: null, kind: "file" },
        { xy: "DU", path: "src/deleted-by-us.js", oldPath: null, kind: "file" },
        { xy: "UD", path: "src/deleted-by-them.js", oldPath: null, kind: "file" },
        { xy: "??", path: "notes/中文.txt", oldPath: null, kind: "file" },
        { xy: "??", path: "nested-repo/", oldPath: null, kind: "directory" },
      ],
      totalFiles: 12,
      truncated: false,
      counts: { conflict: 7, staged: 1, unstaged: 3, untracked: 2 },
    },
    staged: {
      files: [{ status: "R", path: "src/new-name.js", oldPath: "src/old-name.js" }],
      totalFiles: 1,
      truncated: false,
    },
    untracked: {
      files: [
        { status: "?", path: "notes/中文.txt", kind: "file" },
        { status: "?", path: "nested-repo/", kind: "directory" },
      ],
      totalFiles: 2,
      truncated: false,
    },
  };

  const keydownListeners = new Set();
  const fakeDocument = {
    head: null,
    addEventListener(type, fn) {
      if (type === "keydown") keydownListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "keydown") keydownListeners.delete(fn);
    },
  };

  const sandbox = {
    document: fakeDocument,
    window: {
      __ModuleLoader__: { load(entry) { loadedEntry = entry; } },
      addEventListener() {},
      removeEventListener() {},
    },
    fetch: (url, init) => {
      fetchCalls.push({ url, headers: init?.headers });
      if (url.startsWith(CHANGES_PATH)) {
        return changesResponder
          ? changesResponder(url, init)
          : Promise.resolve(jsonResponse(sampleChanges));
      }
      if (url.startsWith(OVERVIEW_PATH) && overviewResponder) {
        return overviewResponder(url, init);
      }
      const data = url.startsWith(OVERVIEW_PATH)
        ? { ...sampleOverview, cwd: currentCwd, repoRoot: currentCwd }
        : url.startsWith("/git-log/api/commits")
          ? sampleCommits
          : url.startsWith("/git-log/api/commit?")
            ? sampleDetail
            : sampleDiff;
      return Promise.resolve(jsonResponse(data));
    },
    URLSearchParams,
    Date,
    Set,
    Map,
    Error,
    setTimeout,
    clearTimeout,
    AbortController,
  };
  vm.runInNewContext(bundleCode, sandbox);
  const exports = loadedEntry.factory(() => reactMock);

  const slots = {};
  const dicts = {};
  exports.apply({
    effect(fn) { return fn(); },
    inject() {},
    locale: {
      register(ns, d) { dicts[ns] = d; return () => {}; },
      bind(ns) { return (k) => dicts[ns]?.en?.[k] ?? k; },
    },
    sidebarRightTabs: { register() { return () => {}; } },
    sidebarRight: { commandTarget: () => undefined, openTabFromTarget() {} },
    slots: {
      inject(_name, fn) { return fn(); },
      register(meta, comp) { slots[meta.name] = comp; return () => {}; },
    },
  });

  const renderBody = () => {
    reactMock.resetCursor();
    return slots["sidebar.right.pane.tab"]({
      sessionId: "sess-1",
      useTabInfo: () => ({
        tab: {
          id: "tab-git",
          title: "Git Log",
          visible: currentVisible,
          actions: {
            bindCommands: () => () => {},
            openResource: (addr, opt) => openedResources.push({ addr, opt }),
          },
        },
        panel: { id: "pane-1", isFloating: false },
      }),
      useSessions: (sel) => sel({ byId: { "sess-1": { cwd: currentCwd } } }),
      t: (k) => dicts.gitLog.en[k] ?? k,
    });
  };

  // Pass 1: mount & trigger overview fetch
  let tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));

  // Pass 2: overview ready triggers commits fetch
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));

  // Pass 3: commits rendered with graph SVG & branch pill in tab title
  tree = renderBody();
  reactMock.flushEffects();
  const bodyText = collectTreeText(tree);
  assert.match(bodyText, /demo/);
  assert.match(bodyText, /feat: build git log panel/);
  assert.match(bodyText, /chore: init repo/);
  assert.ok(fetchCalls.every((c) => c.headers?.["x-dsh-git-log"] === "1"));

  reactMock.resetCursor();
  const titleText = collectTreeText(
    slots["sidebar.right.pane.tab.title"]({ useTabInfo: () => ({ tab: { id: "tab-git", title: "Git Log" } }) }),
  );
  assert.match(titleText, /main/);

  // Click first commit row -> fetch commit detail
  const commitButtons = collectNodes(tree, (n) => n.type === "button" && n.props?.className?.includes("dsh-gl-commit-row"));
  assert.equal(commitButtons.length, 2);
  commitButtons[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));

  tree = renderBody();
  const detailText = collectTreeText(tree);
  assert.match(detailText, /Full body paragraph/);
  assert.match(detailText, /src\/app\.js/);

  // Click preview file button -> opens dsh-resource://file URI
  const openBtn = collectNodes(tree, (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["detail.openFile"])[0];
  openBtn.props.onClick({ stopPropagation() {} });
  assert.equal(openedResources.length, 1);
  assert.equal(openedResources[0].addr, "dsh-resource://file/session/sess-1//repo/demo/src/app.js");

  // Expand file row -> loads inline diff
  const fileBtn = collectNodes(tree, (n) => n.type === "button" && n.props?.className === "dsh-gl-file-btn")[0];
  fileBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /newLine\(\);/);

  // Switch to the read-only complete workspace status list.
  const changesViewButton = collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "changes")[0];
  assert.ok(changesViewButton);
  changesViewButton.props.onClick();
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  const changesText = collectTreeText(tree);
  assert.doesNotMatch(changesText, /Staged \(\d+\)/);
  assert.match(changesText, /Staged rename · unstaged modification/);
  assert.match(changesText, /Unstaged modification/);
  assert.match(changesText, /Unstaged addition/);
  assert.match(changesText, /Conflict \(UU\)/);
  assert.match(changesText, /Untracked/);
  assert.match(changesText, /src\/old-name\.js → src\/new-name\.js/);
  assert.match(changesText, /src\/unstaged\.js/);
  assert.match(changesText, /src\/intent-to-add\.js/);
  assert.match(changesText, /src\/conflict\.js/);
  assert.match(changesText, /notes\/中文\.txt/);
  assert.match(changesText, /nested-repo\//);
  assert.match(changesText, /Directory/);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-group").length, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-heading").length, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 12);
  const changesPane = collectNodes(tree, (n) => n.props?.className === "dsh-gl-changes-pane")[0];
  assert.ok(changesPane);
  assert.doesNotMatch(collectTreeText(changesPane), /Unstaged edits, intent-to-add and conflicted files are not listed/);

  // A1: fixed index/worktree slots with filled vs outlined stage encoding.
  let rows = collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined);
  const rowForPath = (path) => rows.find((row) => collectNodes(
    row,
    (node) => node.props?.className === "dsh-gl-file-path" && collectTreeText(node).includes(path),
  ).length > 0);
  const slotsFor = (row) => collectNodes(row, (node) => node.props?.["data-change-slot"] !== undefined);
  const rmRow = rowForPath("src/new-name.js");
  assert.ok(rmRow);
  assert.deepEqual(
    slotsFor(rmRow).map((node) => [node.props["data-change-slot"], node.props["data-change-code"]]),
    [["index", "R"], ["worktree", "M"]],
  );
  assert.match(slotsFor(rmRow)[0].props.className, /--staged/);
  assert.match(slotsFor(rmRow)[1].props.className, /--unstaged/);
  const unstagedRow = rowForPath("src/unstaged.js");
  assert.deepEqual(
    slotsFor(unstagedRow).map((node) => [node.props["data-change-slot"], node.props["data-change-code"]]),
    [["index", undefined], ["worktree", "M"]],
  );
  assert.match(slotsFor(unstagedRow)[0].props.className, /--empty/);
  assert.match(collectTreeText(unstagedRow), /Unstaged modification/);
  assert.match(collectTreeText(rowForPath("src/intent-to-add.js")), /intent-to-add/);
  const conflictRow = rowForPath("src/conflict.js");
  assert.deepEqual(
    slotsFor(conflictRow).map((node) => [node.props["data-change-slot"], node.props["data-change-code"]]),
    [["conflict", "UU"]],
  );
  assert.match(slotsFor(conflictRow)[0].props.className, /--conflict/);
  assert.deepEqual(
    slotsFor(rowForPath("notes/中文.txt")).map((node) => [node.props["data-change-slot"], node.props["data-change-code"]]),
    [["untracked", "?"]],
  );
  assert.equal(rowForPath("src/conflict.js").props["data-change-stage"], "conflict");
  assert.equal(rowForPath("src/unstaged.js").props["data-change-stage"], "unstaged");
  assert.equal(rowForPath("src/new-name.js").props["data-change-stage"], "both");
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-status").length, 0);

  // Roving tabindex: the list is one Tab stop, arrows move the active row.
  assert.equal(rows.filter((row) => row.props.tabIndex === 0).length, 1);
  assert.equal(rows[0].props.tabIndex, 0);
  assert.equal(rows[1].props.tabIndex, -1);
  rows[0].props.onKeyDown({ key: "ArrowDown", preventDefault() {} });
  tree = renderBody();
  rows = collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined);
  assert.equal(rows[0].props.tabIndex, -1);
  assert.equal(rows[1].props.tabIndex, 0);
  rows[1].props.onKeyDown({ key: "Home", preventDefault() {} });
  tree = renderBody();
  rows = collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined);
  assert.equal(rows[0].props.tabIndex, 0);
  assert.equal(rows[1].props.tabIndex, -1);

  const conflictLabels = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-conflict-label");
  assert.deepEqual(conflictLabels.map((node) => collectTreeText(node)), [
    "both modified",
    "both added",
    "both deleted",
    "added by us",
    "added by them",
    "deleted by us",
    "deleted by them",
  ]);
  // A hovered slot shows its own change-type text; no verbose top legend.
  const rmIndexBadge = slotsFor(rmRow)[0];
  assert.equal(rmIndexBadge.props["data-change-tip"], "Staged rename");
  const badgeRect = { left: 10, top: 20, right: 30, bottom: 38, width: 20 };
  rmIndexBadge.props.onMouseEnter({ currentTarget: { getBoundingClientRect: () => badgeRect } });
  tree = renderBody();
  let badgeTooltip = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip")[0];
  assert.ok(badgeTooltip);
  assert.equal(collectTreeText(badgeTooltip), "Staged rename");
  assert.equal(badgeTooltip.props.style.left, "36px");
  assert.equal(badgeTooltip.props.style.top, "19px");

  // Moving from the badge onto the tooltip keeps it open; leaving the tooltip
  // then dismisses it after the short grace period.
  rmIndexBadge.props.onMouseLeave();
  badgeTooltip.props.onMouseEnter();
  await new Promise((r) => setTimeout(r, 220));
  tree = renderBody();
  badgeTooltip = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip")[0];
  assert.ok(badgeTooltip);
  badgeTooltip.props.onMouseLeave();
  await new Promise((r) => setTimeout(r, 220));
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip").length, 0);

  slotsFor(rowForPath("src/new-name.js"))[1].props.onMouseEnter({
    currentTarget: { getBoundingClientRect: () => ({ left: 32, top: 20, right: 52, bottom: 38, width: 20 }) },
  });
  tree = renderBody();
  badgeTooltip = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip")[0];
  assert.equal(collectTreeText(badgeTooltip), "Unstaged modification");
  slotsFor(rowForPath("src/new-name.js"))[1].props.onMouseLeave();
  await new Promise((r) => setTimeout(r, 220));
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip").length, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-legend").length, 0);

  // Keyboard row focus reveals the combined status; Escape dismisses it and
  // removes the temporary document listener.
  rmRow.props.onFocus({
    currentTarget: {
      matches: (selector) => selector === ":focus-visible",
      querySelector: () => null,
      getBoundingClientRect: () => ({ left: 724, top: 20, right: 766, bottom: 38, width: 42 }),
    },
  });
  tree = renderBody();
  badgeTooltip = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip")[0];
  assert.equal(collectTreeText(badgeTooltip), "Staged rename · unstaged modification");
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 1);
  let badgeEscapeStopped = false;
  let badgeEscapePrevented = false;
  for (const listener of [...keydownListeners]) {
    listener({
      key: "Escape",
      preventDefault() { badgeEscapePrevented = true; },
      stopPropagation() { badgeEscapeStopped = true; },
    });
  }
  assert.equal(badgeEscapeStopped, true);
  assert.equal(badgeEscapePrevented, true);
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip").length, 0);

  // Counts act as a read-only filter for the current snapshot.
  let filters = collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined);
  assert.deepEqual(filters.map((node) => node.props["data-change-filter"]), [
    "all", "conflict", "staged", "unstaged", "untracked",
  ]);
  assert.deepEqual(filters.map((node) => collectTreeText(node)), [
    "All12", "Conflicts7", "Staged1", "Unstaged3", "Untracked2",
  ]);
  assert.ok(filters.every((node) => node.props["aria-pressed"] === "false" || node.props["aria-pressed"] === "true"));
  filters.find((node) => node.props["data-change-filter"] === "staged").props.onClick();
  tree = renderBody();
  rows = collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].props["data-git-status"], "RM");
  filters = collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined);
  assert.equal(filters.find((node) => node.props["data-change-filter"] === "staged").props["aria-pressed"], "true");
  const liveResult = collectNodes(tree, (n) => n.props?.role === "status" && n.props?.["aria-live"] === "polite")[0];
  assert.equal(collectTreeText(liveResult), "Showing 1 of 1");

  filters.find((node) => node.props["data-change-filter"] === "untracked").props.onClick();
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 2);
  filters = collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined);
  filters.find((node) => node.props["data-change-filter"] === "all").props.onClick();
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 12);

  const viewSwitch = collectNodes(tree, (n) => n.props?.className === "dsh-gl-view-switch")[0];
  const activeChangesViewButton = collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "changes")[0];
  const historyViewButton = collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "history")[0];
  const changeInfo = collectNodes(activeChangesViewButton, (n) => n.props?.className === "dsh-gl-change-info")[0];
  const scopeIcons = collectNodes(activeChangesViewButton, (n) => n.props?.className === "dsh-gl-change-scope");
  assert.equal(scopeIcons.length, 1);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-scope").length, 1);
  assert.equal(collectNodes(historyViewButton, (n) => n.props?.className === "dsh-gl-change-scope").length, 0);
  assert.equal(scopeIcons[0].props["aria-hidden"], "true");
  assert.equal(scopeIcons[0].props.title, undefined);
  assert.equal(scopeIcons[0].props.tabIndex, undefined);
  assert.equal(activeChangesViewButton.props["aria-label"], dicts.gitLog.en["view.changes"]);
  const tooltipId = activeChangesViewButton.props["aria-describedby"];
  assert.ok(tooltipId);
  assert.equal(collectNodes(activeChangesViewButton, (n) => n.props?.role === "tooltip").length, 0);
  const tooltips = collectNodes(viewSwitch, (n) => n.props?.role === "tooltip");
  assert.equal(tooltips.length, 1);
  assert.equal(tooltips[0].props.id, tooltipId);
  assert.equal(collectTreeText(tooltips[0]), dicts.gitLog.en["changes.scopeNote"]);
  assert.equal(tooltips[0].props.className, "dsh-gl-change-tooltip");

  const currentTooltip = () => collectNodes(tree, (n) => n.props?.role === "tooltip")[0];
  const currentChangesButton = () => collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "changes")[0];
  const currentChangeInfo = () => collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-info")[0];
  const currentViewSwitch = () => collectNodes(tree, (n) => n.props?.className === "dsh-gl-view-switch")[0];
  const keyboardFocusEvent = { currentTarget: { matches: (selector) => selector === ":focus-visible" } };
  const pointerFocusEvent = { currentTarget: { matches: () => false } };

  // Hover opens the real tooltip; focus remains an independent reason to keep it open.
  changeInfo.props.onMouseEnter();
  tree = renderBody();
  assert.match(currentTooltip().props.className, /dsh-gl-change-tooltip--visible/);
  currentChangesButton().props.onFocus(keyboardFocusEvent);
  tree = renderBody();
  currentViewSwitch().props.onMouseLeave();
  tree = renderBody();
  assert.match(currentTooltip().props.className, /dsh-gl-change-tooltip--visible/);
  currentChangesButton().props.onBlur();
  tree = renderBody();
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");

  // Blurring focus must not hide a tooltip still held open by pointer hover.
  currentChangeInfo().props.onMouseEnter();
  tree = renderBody();
  currentChangesButton().props.onFocus(keyboardFocusEvent);
  tree = renderBody();
  currentChangesButton().props.onBlur();
  tree = renderBody();
  assert.match(currentTooltip().props.className, /dsh-gl-change-tooltip--visible/);

  // Escape works for pointer-only display and removes the temporary document listener.
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 1);
  let escapeStopped = false;
  let escapeDefaultPrevented = false;
  for (const listener of [...keydownListeners]) {
    listener({
      key: "Escape",
      preventDefault() { escapeDefaultPrevented = true; },
      stopPropagation() { escapeStopped = true; },
    });
  }
  assert.equal(escapeStopped, true);
  assert.equal(escapeDefaultPrevented, true);
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 0);
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");
  currentViewSwitch().props.onMouseLeave();
  tree = renderBody();
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");

  // A new focus cycle reopens it; hidden Escape is not consumed by the button.
  currentChangesButton().props.onFocus(keyboardFocusEvent);
  tree = renderBody();
  assert.match(currentTooltip().props.className, /dsh-gl-change-tooltip--visible/);
  currentChangesButton().props.onBlur();
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 0);

  // Pointer interaction clears a keyboard focus tooltip, and pointer focus or
  // clicking the already-active view must not reopen it over the first row.
  currentChangesButton().props.onFocus(keyboardFocusEvent);
  tree = renderBody();
  assert.match(currentTooltip().props.className, /dsh-gl-change-tooltip--visible/);
  currentChangesButton().props.onPointerDown();
  tree = renderBody();
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");
  currentChangesButton().props.onClick();
  currentChangesButton().props.onFocus(pointerFocusEvent);
  tree = renderBody();
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");
  currentChangesButton().props.onBlur();
  tree = renderBody();
  let hiddenEscapeStopped = false;
  currentChangesButton().props.onKeyDown({
    key: "Escape",
    stopPropagation() { hiddenEscapeStopped = true; },
  });
  assert.equal(hiddenEscapeStopped, false);
  assert.equal(tree.props["data-git-log-active-view"], "changes");
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-file-btn").length, 0);
  assert.equal(openedResources.length, 1, "status rows must not open workspace resources");

  // If the active filter category disappears during refresh, focus moves to
  // "All" synchronously instead of being cancelled by the state-update cleanup.
  collectNodes(tree, (n) => n.props?.["data-change-filter"] === "staged")[0].props.onClick();
  tree = renderBody();
  const filterBar = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-filters")[0];
  filterBar.props.onFocusCapture();
  reactMock.focusCalls.length = 0;
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: [{ xy: "UU", path: "src/only-conflict.js", oldPath: null, kind: "file" }],
      totalFiles: 1,
      truncated: false,
      counts: { conflict: 1, staged: 0, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 0, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  }));
  let focusRefreshButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  focusRefreshButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  reactMock.flushEffects();
  tree = renderBody();
  assert.equal(reactMock.focusCalls.length, 1);
  assert.equal(reactMock.focusCalls[0].props["data-change-filter"], "all");
  assert.equal(
    collectNodes(tree, (n) => n.props?.["data-change-filter"] === "all")[0].props["aria-pressed"],
    "true",
  );

  changesResponder = null;
  focusRefreshButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  focusRefreshButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  reactMock.flushEffects();

  const cleanChanges = {
    ...sampleChanges,
    entries: {
      files: [],
      totalFiles: 0,
      truncated: false,
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 0, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  };
  changesResponder = () => Promise.resolve(jsonResponse(cleanChanges));
  let refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Working tree is clean!/);
  const cleanState = collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-clean")[0];
  assert.ok(cleanState);
  assert.equal(cleanState.props.role, "status");
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-list").length, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-heading").length, 0);

  const { entries: _entries, ...legacyChanges } = sampleChanges;
  changesResponder = () => Promise.resolve(jsonResponse(legacyChanges));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  // Old Host with valid entries but no counts still renders A1 and hoverable
  // slot labels, while simply omitting the count-based filter bar.
  const { counts: _sampleCounts, ...entriesWithoutCounts } = sampleChanges.entries;
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: entriesWithoutCounts,
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/new-name\.js/);
  assert.match(collectTreeText(tree), /src\/conflict\.js/);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined).length, 0);
  assert.ok(collectNodes(tree, (n) => n.props?.["data-change-tip"] !== undefined).length > 0);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 12);

  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      ...entriesWithoutCounts,
      counts: { conflict: -1, staged: 0, unstaged: 0, untracked: 0 },
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  // Counts must be realizable by the one omitted record. Five hundred visible
  // staged entries plus 500 reported conflicts would need 1000 records, not 501.
  const impossibleFiles = Array.from({ length: 500 }, (_, i) => ({
    xy: "M ",
    path: `impossible/${String(i).padStart(3, "0")}.txt`,
    oldPath: null,
    kind: "file",
  }));
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: impossibleFiles,
      priorityFiles: impossibleFiles,
      totalFiles: 501,
      truncated: true,
      counts: { conflict: 500, staged: 500, unstaged: 0, untracked: 0 },
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  changesResponder = () => Promise.resolve(jsonResponse({
    ...cleanChanges,
    entries: { files: [], totalFiles: 0, truncated: true },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: [{ xy: "M ", path: "bad.js", oldPath: { toString: null }, kind: "file" }],
      totalFiles: 1,
      truncated: false,
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  // Structured errors are localized and never masquerade as empty groups.
  changesResponder = () => Promise.resolve({
    ok: false,
    status: 413,
    async json() {
      return { ok: false, error: { code: "metadata-limit", message: "too much status" } };
    },
  });
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Git status exceeded the metadata limit/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  changesResponder = () => Promise.resolve({
    ok: false,
    status: 500,
    async json() {
      return { ok: false, error: { code: "git-error", message: "repository secret stderr" } };
    },
  });
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Failed to read Git status\. Try again\./);
  assert.doesNotMatch(collectTreeText(tree), /repository secret stderr/);

  changesResponder = null;
  const retryButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.className === "dsh-gl-btn",
  ).find((n) => collectTreeText(n) === "Retry");
  retryButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/new-name\.js/);

  // Same-view refresh ABA: request 2 wins even when request 1 resolves last.
  changesResponder = (url, init) => {
    const request = createDeferred();
    changeRequests.push({ ...request, url, signal: init?.signal });
    return request.promise.then(jsonResponse);
  };
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  refreshChangesButton.props.onClick();
  assert.equal(changeRequests.length, 2);
  assert.equal(changeRequests[0].signal.aborted, true);
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/new-name\.js/);
  assert.doesNotMatch(collectTreeText(tree), /Reading workspace status/);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-list").length, 1);

  // A tooltip opened on a retained row must disappear when the response
  // replaces that row, even though no mouseleave fired.
  const retainedRow = rowForPath("src/new-name.js");
  slotsFor(retainedRow)[0].props.onMouseEnter({
    currentTarget: { getBoundingClientRect: () => ({ left: 724, top: 20, right: 746, bottom: 38, width: 20 }) },
  });
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip").length, 1);

  const singleFileChanges = (path) => ({
    ...sampleChanges,
    entries: {
      files: [{ xy: "M ", path, oldPath: null, kind: "file" }],
      totalFiles: 1,
      truncated: false,
      counts: { conflict: 0, staged: 1, unstaged: 0, untracked: 0 },
    },
    staged: { files: [{ status: "M", path, oldPath: null }], totalFiles: 1, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  });
  const newerChanges = singleFileChanges("src/newer.js");
  changeRequests[1].resolve(newerChanges);
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/newer\.js/);
  assert.equal(collectNodes(tree, (n) => n.props?.className === "dsh-gl-change-badge-tooltip").length, 0);

  changeRequests[0].resolve(singleFileChanges("src/stale.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/newer\.js/);
  assert.doesNotMatch(collectTreeText(tree), /src\/stale\.js/);

  // Hide while request 3 is genuinely in flight; request 4 replaces it on revisible.
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  assert.equal(changeRequests.length, 3);
  currentChangeInfo().props.onMouseEnter();
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(keydownListeners.size, 1);
  currentVisible = false;
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(changeRequests[2].signal.aborted, true);
  assert.equal(keydownListeners.size, 0);
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");
  currentVisible = true;
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(changeRequests.length, 4);
  assert.equal(currentTooltip().props.className, "dsh-gl-change-tooltip");
  assert.doesNotMatch(collectTreeText(tree), /src\/newer\.js/);
  changeRequests[3].resolve(singleFileChanges("src/visible.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/visible\.js/);
  changeRequests[2].resolve(singleFileChanges("src/hidden-stale.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/visible\.js/);
  assert.doesNotMatch(collectTreeText(tree), /src\/hidden-stale\.js/);

  // Stable old data disappears on the first cwd render, with no new-cwd /changes fetch.
  currentCwd = "/repo/stable-switch";
  tree = renderBody();
  assert.doesNotMatch(collectTreeText(tree), /src\/visible\.js/);
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tree.props["data-git-log-active-view"], "history");
  assert.equal(changeRequests.length, 4, "cwd reset must not start a stale-view status query");

  // Enter changes in the new workspace, then leave again with request 6 in flight.
  const reenterChangesButton = collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "changes")[0];
  reenterChangesButton.props.onClick();
  tree = renderBody();
  reactMock.flushEffects();
  assert.equal(changeRequests.length, 5);
  changeRequests[4].resolve(singleFileChanges("src/before-leave.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/before-leave\.js/);

  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  assert.equal(changeRequests.length, 6);
  currentCwd = "/repo/final-workspace";
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tree.props["data-git-log-active-view"], "history");
  assert.equal(changeRequests.length, 6, "no extra query may escape the cwd/view preflight");

  changeRequests[5].resolve(singleFileChanges("src/old-workspace.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.doesNotMatch(collectTreeText(tree), /src\/old-workspace\.js/);
  assert.equal(tree.props["data-git-log-active-view"], "history");

  // Enter changes with a known snapshot, then exercise overview soft-failure
  // ordering against real /changes requests.
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/soft-base.js")));
  const enterChangesButton = collectNodes(tree, (n) => n.props?.["data-git-log-view"] === "changes")[0];
  enterChangesButton.props.onClick();
  tree = renderBody();
  reactMock.flushEffects();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/soft-base\.js/);

  const deferRefreshers = () => {
    overviewResponder = (url, init) => {
      const request = createDeferred();
      overviewRequests.push({ ...request, url, signal: init?.signal });
      return request.promise;
    };
    changesResponder = (url, init) => {
      const request = createDeferred();
      changeRequests.push({ ...request, url, signal: init?.signal });
      return request.promise.then(jsonResponse);
    };
  };
  const clickRefreshChanges = () => {
    const button = collectNodes(
      tree,
      (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
    )[0];
    button.props.onClick();
    return button;
  };
  const recoverFromOverviewError = async (path) => {
    overviewResponder = null;
    changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges(path)));
    const retry = collectNodes(
      tree,
      (n) => n.type === "button" && n.props?.className === "dsh-gl-btn",
    ).find((n) => collectTreeText(n) === "Retry");
    assert.ok(retry);
    retry.props.onClick();
    await new Promise((r) => setTimeout(r, 10));
    tree = renderBody();
    assert.match(collectTreeText(tree), new RegExp(path.replace(".", "\\.")));
  };

  // Overview transport failure arrives first; the valid changes pane must stay.
  deferRefreshers();
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 0));
  const firstOverview = overviewRequests.at(-1);
  const firstChanges = changeRequests.at(-1);
  firstOverview.reject(new Error("overview transport failure"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/soft-base\.js/);
  assert.doesNotMatch(collectTreeText(tree), /overview transport failure/);
  firstChanges.resolve(singleFileChanges("src/soft-updated.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/soft-updated\.js/);

  // Reverse ordering: /changes success first, overview soft failure later.
  deferRefreshers();
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 0));
  const secondOverview = overviewRequests.at(-1);
  const secondChanges = changeRequests.at(-1);
  secondChanges.resolve(singleFileChanges("src/soft-newer.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  secondOverview.reject(new Error("late overview failure"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/soft-newer\.js/);
  assert.doesNotMatch(collectTreeText(tree), /late overview failure/);

  // A /changes failure still invalidates the old snapshot, even when the
  // concurrent overview failure is suppressed.
  deferRefreshers();
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 0));
  const thirdOverview = overviewRequests.at(-1);
  const thirdChanges = changeRequests.at(-1);
  thirdOverview.reject(new Error("overview failure"));
  await new Promise((r) => setTimeout(r, 10));
  const changesFailure = new Error("changes transport failure");
  changesFailure.code = "git-error";
  thirdChanges.reject(changesFailure);
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Failed to read Git status\. Try again\./);
  assert.doesNotMatch(collectTreeText(tree), /src\/soft-newer\.js/);
  assert.doesNotMatch(collectTreeText(tree), /overview failure/);

  overviewResponder = null;
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/soft-recovered.js")));
  const softRetryButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.className === "dsh-gl-btn",
  ).find((n) => collectTreeText(n) === "Retry");
  softRetryButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/soft-recovered\.js/);

  // HTTP 200 with malformed JSON is an invalid response, not a transport
  // failure: it must replace the old overview and unmount the stale list.
  overviewResponder = () => Promise.resolve({
    ok: true,
    status: 200,
    async json() { throw new SyntaxError("bad json"); },
  });
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/ignored-bad-json.js")));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /HTTP 200/);
  assert.doesNotMatch(collectTreeText(tree), /src\/soft-recovered\.js/);
  await recoverFromOverviewError("src/after-bad-json.js");

  // A parseable but malformed overview envelope must also fail closed.
  overviewResponder = () => Promise.resolve(jsonResponse({
    ...sampleOverview,
    branches: [null],
  }));
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/ignored-bad-envelope.js")));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Invalid overview response/);
  assert.doesNotMatch(collectTreeText(tree), /src\/after-bad-json\.js/);
  await recoverFromOverviewError("src/after-bad-envelope.js");

  // A successful non-ready overview is authoritative and must not be softened.
  overviewResponder = () => Promise.resolve(jsonResponse({
    ok: true,
    state: "not-git",
    cwd: currentCwd,
  }));
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/ignored-not-git.js")));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Not a Git repository/);
  assert.doesNotMatch(collectTreeText(tree), /src\/after-bad-envelope\.js/);
  await recoverFromOverviewError("src/after-not-git.js");

  // Soft preservation must key off the request context, not a canonical
  // Host cwd that differs from the raw session cwd (e.g. symlinks).
  overviewResponder = () => Promise.resolve(jsonResponse({
    ...sampleOverview,
    cwd: "/repo/canonical",
    repoRoot: "/repo/canonical",
  }));
  changesResponder = () => Promise.resolve(jsonResponse(singleFileChanges("src/canonical-base.js")));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/canonical-base\.js/);
  deferRefreshers();
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 0));
  overviewRequests.at(-1).reject(new Error("canonical overview failure"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/canonical-base\.js/);
  assert.doesNotMatch(collectTreeText(tree), /canonical overview failure/);
  changeRequests.at(-1).resolve(singleFileChanges("src/canonical-updated.js"));
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /src\/canonical-updated\.js/);
  overviewResponder = null;

  const conflicts = Array.from({ length: 500 }, (_, i) => ({
    xy: "UU",
    path: `conflicts/${String(i).padStart(3, "0")}.txt`,
    oldPath: null,
    kind: "file",
  }));

  // Different legacy and priority arrays prove the client actually chooses
  // priorityFiles instead of accidentally rendering the first-500 fallback.
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: [
        ...conflicts.slice(0, 499),
        { xy: "M ", path: "priority-staged.js", oldPath: null, kind: "file" },
      ],
      totalFiles: 502,
      truncated: true,
      counts: { conflict: 501, staged: 1, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 1, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  }));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /priority-staged\.js/);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 500);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] === "M ").length, 1);

  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts,
      totalFiles: 501,
      truncated: true,
      counts: { conflict: 501, staged: 0, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 0, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  }));
  clickRefreshChanges();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 500);
  let priorityFilters = collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined);
  assert.equal(priorityFilters.find((n) => n.props["data-change-filter"] === "conflict").props["aria-pressed"], "false");
  assert.match(collectTreeText(priorityFilters.find((n) => n.props["data-change-filter"] === "conflict")), /Conflicts501/);
  priorityFilters.find((n) => n.props["data-change-filter"] === "conflict").props.onClick();
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 500);
  assert.match(collectTreeText(tree), /Showing 500 of 501 \(limited by the display cap\)/);

  // Priority can intentionally fill the cap with conflicts and leave a staged
  // category with a positive count but zero displayed rows.
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts,
      totalFiles: 501,
      truncated: true,
      counts: { conflict: 500, staged: 1, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 1, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  priorityFilters = collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined);
  const stagedFilter = priorityFilters.find((n) => n.props["data-change-filter"] === "staged");
  assert.match(collectTreeText(stagedFilter), /Staged1/);
  stagedFilter.props.onClick();
  tree = renderBody();
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 0);
  assert.match(collectTreeText(tree), /Showing 0 of 1 \(limited by the display cap\)/);
  assert.doesNotMatch(collectTreeText(tree), /Working tree is clean!/);

  // Omitted counts may cover two distinct staged-only/unstaged-only records...
  collectNodes(tree, (n) => n.props?.["data-change-filter"] === "all")[0].props.onClick();
  tree = renderBody();
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts,
      totalFiles: 502,
      truncated: true,
      counts: { conflict: 500, staged: 1, unstaged: 1, untracked: 0 },
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.doesNotMatch(collectTreeText(tree), /Status list is unavailable/);
  assert.match(collectTreeText(tree), /Staged1/);
  assert.match(collectTreeText(tree), /Unstaged1/);

  // ...or overlap both memberships on one omitted dual-state record.
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts,
      totalFiles: 501,
      truncated: true,
      counts: { conflict: 500, staged: 1, unstaged: 1, untracked: 0 },
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.doesNotMatch(collectTreeText(tree), /Status list is unavailable/);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 500);

  // Old Host fallback: legacy first-500 list still renders with the generic
  // truncation wording, no count filter, and no claim of priority selection.
  const legacyTruncatedFiles = Array.from({ length: 500 }, (_, i) => ({
    xy: "??",
    path: `legacy/${String(i).padStart(3, "0")}.txt`,
    oldPath: null,
    kind: "file",
  }));
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: legacyTruncatedFiles,
      totalFiles: 501,
      truncated: true,
    },
    staged: { files: [], totalFiles: 0, truncated: false },
    untracked: { files: [], totalFiles: 501, truncated: true },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Showing first 500 of 501 entries/);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-change-filter"] !== undefined).length, 0);
  assert.equal(collectNodes(tree, (n) => n.props?.["data-git-status"] !== undefined).length, 500);

  // priorityFiles is only valid on a truncated response and must be full.
  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts.slice(1),
      totalFiles: 501,
      truncated: true,
      counts: { conflict: 501, staged: 0, unstaged: 0, untracked: 0 },
    },
    staged: { files: [], totalFiles: 0, truncated: false },
    untracked: { files: [], totalFiles: 0, truncated: false },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);

  changesResponder = () => Promise.resolve(jsonResponse({
    ...sampleChanges,
    entries: {
      files: conflicts,
      priorityFiles: conflicts,
      totalFiles: 500,
      truncated: false,
      counts: { conflict: 500, staged: 0, unstaged: 0, untracked: 0 },
    },
  }));
  refreshChangesButton = collectNodes(
    tree,
    (n) => n.type === "button" && n.props?.title === dicts.gitLog.en["header.refreshChanges"],
  )[0];
  refreshChangesButton.props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  tree = renderBody();
  assert.match(collectTreeText(tree), /Status list is unavailable/);
});
