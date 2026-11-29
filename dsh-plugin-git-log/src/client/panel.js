/* ------------------------------------------------------------------------- *
 * dsh-plugin-git-log — DSH Web right-sidebar client implementation.
 *
 * This file is a PLAIN-JS BODY FRAGMENT embedded verbatim inside the
 * `window.__ModuleLoader__.load({ id, factory })` wrapper in `lib/client.js`.
 * Edit this file (and `src/client/styles.css` / `src/shared/protocol.js`)
 * and run `npm run build` rather than editing `lib/client.js` directly.
 *
 * Free variables provided by `lib/client.js`:
 *   react               the "react" module
 *   GIT_LOG_CSS         embedded verbatim from src/client/styles.css
 *   PROTOCOL_VERSION, OVERVIEW_PATH, CHANGES_PATH, COMMITS_PATH, COMMIT_PATH, FILE_DIFF_PATH,
 *   REQUEST_HEADER, REQUEST_HEADER_VALUE, ALL_REFS_SENTINEL, HEAD_REF,
 *   SEARCH_SCOPES, parseDecorations, computeCommitGraph, parseUnifiedDiff,
 *   buildSessionFileAddress
 *     — from src/client/protocol-copy.js (derived from src/shared/protocol.js)
 * ------------------------------------------------------------------------- */

const { useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore } = react;
const h = react.createElement;
const Fragment = react.Fragment;

const NS = "gitLog";
const PLUGIN_ID = "dsh-plugin-git-log";
const GIT_LOG_ID = "dsh-plugin-git-log";
const GIT_LOG_KIND = "git-log";
const SHORTCUT_ID = "workspace.gitLog";
const PAGE_SIZE = 50;
const AUTO_REFRESH_MIN_GAP_MS = 4000;
const WIDE_LAYOUT_MIN_PX = 720;
let nextChangesTooltipId = 0;

const GRAPH_PALETTE = [
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#c084fc",
  "#fb7185",
  "#60a5fa",
  "#2dd4bf",
  "#f97316",
];

const LOCALES = {
  zh: {
    "tab.title": "Git 日志",
    "guide.title": "Git 日志",
    "guide.description": "查看当前工作区仓库的分支、提交图谱、文件 Diff，以及完整的工作区状态清单。",
    "shortcut.label": "打开 Git 日志",
    "shortcut.noSession": "当前没有关联工作区的会话",
    "filesAction.tooltip": "查看 Git 日志",
    "headerAction.tooltip": "本会话的 Git 日志",
    "empty.noWorkspace.title": "当前会话未绑定工作区目录",
    "empty.noWorkspace.sub": "选择或打开包含本地目录的会话后，将自动加载该目录的 Git 提交历史。",
    "empty.notGit.title": "当前目录不是 Git 仓库",
    "empty.notGit.sub": "未检测到 .git 仓库元数据：",
    "empty.bareRepo.title": "暂不支持裸仓库（Bare Repository）",
    "empty.gitMissing.title": "宿主环境未检测到 git 命令",
    "empty.gitMissing.sub": "请先在系统 PATH 中安装 git 后重试。",
    "empty.dirMissing.title": "工作区目录不存在",
    "empty.unborn.title": "仓库尚无提交记录",
    "empty.unborn.sub": "当前分支尚未产生任何 commit，创建首次提交后会在此显示历史图谱。",
    "empty.noMatches.title": "未找到匹配的提交",
    "empty.noMatches.sub": "请尝试调整搜索关键词、筛选范围或分支选择。",
    "header.refresh": "刷新 Git 日志",
    "header.refreshChanges": "刷新工作区状态",
    "header.searchToggle": "显示或隐藏搜索栏",
    "view.switchLabel": "Git 日志内容",
    "view.history": "提交历史",
    "view.changes": "工作区状态",
    "changes.loading": "正在读取工作区状态…",
    "changes.scopeNote": "只读状态清单，不显示 Diff 或文件正文；逐条显示 Git 状态，右侧标注修改类型。",
    "changes.clean": "工作区是干净的！",
    "changes.groupTruncated": "仅显示前 {shown} 项，共 {total} 项。",
    "changes.directory": "目录",
    "changes.status.staged": "已暂存{type}",
    "changes.status.unstaged": "未暂存{type}",
    "changes.status.both": "已暂存{index} · 未暂存{worktree}",
    "changes.status.conflict": "冲突（{xy}）",
    "changes.status.untracked": "未追踪",
    "changes.type.added": "新增",
    "changes.type.modified": "修改",
    "changes.type.deleted": "删除",
    "changes.type.renamed": "重命名",
    "changes.type.copied": "复制",
    "changes.type.typeChange": "类型变更",
    "changes.type.unmerged": "未合并",
    "changes.error.timeout": "读取 Git 状态超时，请重试。",
    "changes.error.metadataLimit": "Git 状态数据量过大，无法完整读取；请在仓库外清理部分未追踪文件后重试。",
    "changes.error.gitMissing": "宿主环境未检测到 git 命令。",
    "changes.error.gitError": "Git 状态读取失败，请重试。",
    "changes.error.unavailable": "状态清单不可用，请重载插件后重试。",
    "header.detached": "游离 HEAD",
    "header.unborn": "无提交",
    "header.dirtyTooltip": "工作区有未提交变更：已暂存 {staged}、已修改 {modified}、未跟踪 {untracked}、冲突 {conflicted}",
    "header.dirtyShort": "{total} 项变更",
    "ref.currentHead": "当前分支",
    "ref.allBranches": "全部分支与标签 (--all)",
    "ref.groupLocal": "本地分支",
    "ref.groupRemote": "远程分支",
    "ref.groupTags": "标签",
    "search.placeholder": "搜索提交说明、作者、哈希或路径…",
    "search.clear": "清除搜索",
    "search.scope.all": "全部",
    "search.scope.message": "说明",
    "search.scope.author": "作者",
    "search.scope.path": "路径",
    "list.loading": "正在加载提交记录…",
    "list.loadMore": "加载更多",
    "list.loadingMore": "加载中…",
    "list.count": "已显示 {count} 条提交",
    "list.scanNote": "（已扫描最近 {scanned} 条）",
    "detail.title": "提交详情",
    "detail.loading": "正在加载提交详情…",
    "detail.close": "关闭详情",
    "detail.maximize": "放大详情区",
    "detail.restore": "恢复分栏视图",
    "detail.copyHash": "复制完整哈希",
    "detail.copied": "已复制",
    "detail.author": "作者",
    "detail.committer": "提交者",
    "detail.parents": "父提交",
    "detail.filesChanged": "变更文件（{count}）",
    "detail.filesTruncated": "文件过多，仅显示前 {shown} 个（共 {total} 个）",
    "detail.noFiles": "此提交没有文件变更（空提交）。",
    "detail.openFile": "在文档预览中打开工作区当前文件",
    "detail.diffLoading": "正在加载 Diff…",
    "detail.diffBinary": "二进制文件变更，不支持文本 Diff 预览。",
    "detail.diffEmpty": "无可显示的文本 Diff 内容（例如仅权限/空文件或纯重命名）。",
    "detail.diffTruncated": "Diff 体积超过上限，已截断显示前段内容。",
    "error.retry": "重试",
    "time.justNow": "刚刚",
    "time.minutesAgo": "{n} 分钟前",
    "time.hoursAgo": "{n} 小时前",
    "time.daysAgo": "{n} 天前",
  },
  en: {
    "tab.title": "Git Log",
    "guide.title": "Git Log",
    "guide.description": "Inspect branches, commit graph, file diffs, and the complete workspace status list for the active workspace.",
    "shortcut.label": "Open Git Log",
    "shortcut.noSession": "No active session with a workspace",
    "filesAction.tooltip": "Open Git Log",
    "headerAction.tooltip": "Git log of this Session",
    "empty.noWorkspace.title": "No workspace directory",
    "empty.noWorkspace.sub": "Bind a workspace folder to this session to view its Git commit history.",
    "empty.notGit.title": "Not a Git repository",
    "empty.notGit.sub": "No Git metadata found under:",
    "empty.bareRepo.title": "Bare repositories are not supported",
    "empty.gitMissing.title": "Git executable not found on host",
    "empty.gitMissing.sub": "Install git in PATH on the host machine and retry.",
    "empty.dirMissing.title": "Workspace directory missing",
    "empty.unborn.title": "No commits yet",
    "empty.unborn.sub": "Create an initial commit on this branch to see its history here.",
    "empty.noMatches.title": "No matching commits",
    "empty.noMatches.sub": "Try clearing filters or changing the selected branch.",
    "header.refresh": "Refresh Git Log",
    "header.refreshChanges": "Refresh workspace status",
    "header.searchToggle": "Toggle search filter",
    "view.switchLabel": "Git Log content",
    "view.history": "History",
    "view.changes": "Workspace status",
    "changes.loading": "Reading workspace status…",
    "changes.scopeNote": "Read-only status list without diffs or file contents. Each Git record is listed with its change type on the right.",
    "changes.clean": "Working tree is clean!",
    "changes.groupTruncated": "Showing first {shown} of {total} entries.",
    "changes.directory": "Directory",
    "changes.status.staged": "Staged {type}",
    "changes.status.unstaged": "Unstaged {type}",
    "changes.status.both": "Staged {index} · unstaged {worktree}",
    "changes.status.conflict": "Conflict ({xy})",
    "changes.status.untracked": "Untracked",
    "changes.type.added": "addition",
    "changes.type.modified": "modification",
    "changes.type.deleted": "deletion",
    "changes.type.renamed": "rename",
    "changes.type.copied": "copy",
    "changes.type.typeChange": "type change",
    "changes.type.unmerged": "unmerged",
    "changes.error.timeout": "Reading Git status timed out. Try again.",
    "changes.error.metadataLimit": "Git status exceeded the metadata limit. Reduce untracked files outside the plugin and retry.",
    "changes.error.gitMissing": "Git executable not found on host.",
    "changes.error.gitError": "Failed to read Git status. Try again.",
    "changes.error.unavailable": "Status list is unavailable. Reload the plugin and try again.",
    "header.detached": "detached",
    "header.unborn": "unborn",
    "header.dirtyTooltip": "Working tree changes: {staged} staged, {modified} modified, {untracked} untracked, {conflicted} conflicted",
    "header.dirtyShort": "{total} dirty",
    "ref.currentHead": "Current",
    "ref.allBranches": "All branches & tags (--all)",
    "ref.groupLocal": "Local branches",
    "ref.groupRemote": "Remote branches",
    "ref.groupTags": "Tags",
    "search.placeholder": "Search message, author, hash or path…",
    "search.clear": "Clear search",
    "search.scope.all": "All",
    "search.scope.message": "Msg",
    "search.scope.author": "Author",
    "search.scope.path": "Path",
    "list.loading": "Loading commits…",
    "list.loadMore": "Load more",
    "list.loadingMore": "Loading…",
    "list.count": "{count} commits loaded",
    "list.scanNote": "(scanned {scanned} commits)",
    "detail.title": "Commit",
    "detail.loading": "Loading commit details…",
    "detail.close": "Close detail",
    "detail.maximize": "Expand detail pane",
    "detail.restore": "Restore split view",
    "detail.copyHash": "Copy full SHA",
    "detail.copied": "Copied",
    "detail.author": "Author",
    "detail.committer": "Committer",
    "detail.parents": "Parents",
    "detail.filesChanged": "Changed files ({count})",
    "detail.filesTruncated": "Showing first {shown} of {total} files",
    "detail.noFiles": "No file changes in this commit.",
    "detail.openFile": "Open current workspace file in preview",
    "detail.diffLoading": "Loading diff…",
    "detail.diffBinary": "Binary file changed (text diff unavailable).",
    "detail.diffEmpty": "No textual diff hunks (e.g. pure rename, mode change, or empty file).",
    "detail.diffTruncated": "Diff output exceeded size limit and was truncated.",
    "error.retry": "Retry",
    "time.justNow": "just now",
    "time.minutesAgo": "{n}m ago",
    "time.hoursAgo": "{n}h ago",
    "time.daysAgo": "{n}d ago",
  },
};

function formatMessage(template, vars) {
  if (!vars || typeof template !== "string") return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

const CHANGE_TYPE_KEYS = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typeChange",
  U: "unmerged",
};

function changeTypeName(code, t) {
  const key = CHANGE_TYPE_KEYS[code];
  return key ? t(`changes.type.${key}`) : code;
}

function describeChangeStatus(file, t) {
  const xy = file.xy;
  const indexStatus = xy[0];
  const workTreeStatus = xy[1];
  if (xy === "??") return { label: t("changes.status.untracked"), conflict: false };
  const conflict = indexStatus === "U"
    || workTreeStatus === "U"
    || (indexStatus === "A" && workTreeStatus === "A")
    || (indexStatus === "D" && workTreeStatus === "D");
  if (conflict) return { label: t("changes.status.conflict", { xy }), conflict: true };

  const staged = indexStatus !== " " && indexStatus !== "?" && indexStatus !== "!";
  const unstaged = workTreeStatus !== " " && workTreeStatus !== "?" && workTreeStatus !== "!";
  if (staged && unstaged) {
    return {
      label: t("changes.status.both", {
        index: changeTypeName(indexStatus, t),
        worktree: changeTypeName(workTreeStatus, t),
      }),
      conflict: false,
    };
  }
  if (staged) return { label: t("changes.status.staged", { type: changeTypeName(indexStatus, t) }), conflict: false };
  if (unstaged) return { label: t("changes.status.unstaged", { type: changeTypeName(workTreeStatus, t) }), conflict: false };
  return { label: xy, conflict: false };
}

function makeFallbackTranslate() {
  return (key, vars) => {
    const lang = typeof navigator !== "undefined" && /^zh/i.test(navigator.language ?? "") ? "zh" : "en";
    const dict = LOCALES[lang] ?? LOCALES.en;
    const raw = dict[key] ?? LOCALES.en[key] ?? key;
    return formatMessage(raw, vars);
  };
}

/**
 * Tracks which Git Log tab bodies are currently on screen, keyed by Session.
 * The conversation-header shortcut uses it to show a pressed state and to
 * collapse the sidebar instead of reopening the tab. A page can live in more
 * than one pane, so a Session counts as visible while any occurrence is.
 */
function createTabVisibilityStore() {
  const visibleBySession = new Map();
  const listeners = new Set();
  const emit = () => {
    for (const fn of listeners) fn();
  };
  return {
    set(sessionId, tabId, visible) {
      if (!sessionId || !tabId) return;
      let visibleTabs = visibleBySession.get(sessionId);
      if (visible) {
        if (!visibleTabs) {
          visibleTabs = new Set();
          visibleBySession.set(sessionId, visibleTabs);
        }
        if (visibleTabs.has(tabId)) return;
        visibleTabs.add(tabId);
      } else {
        if (!visibleTabs || !visibleTabs.delete(tabId)) return;
        if (visibleTabs.size === 0) visibleBySession.delete(sessionId);
      }
      emit();
    },
    hasVisible(sessionId) {
      const visibleTabs = visibleBySession.get(sessionId);
      return Boolean(visibleTabs && visibleTabs.size > 0);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

/**
 * Lightweight shared map from sidebar tabId -> live branch/dirty badge so
 * `GitLogTitle` renders the current branch pill beside the tab title.
 */
function createTabBadgeStore() {
  const map = new Map();
  const listeners = new Set();
  return {
    set(tabId, info) {
      if (!tabId) return;
      const prev = map.get(tabId);
      if (prev && prev.branch === info?.branch && prev.dirty === info?.dirty) return;
      if (info) map.set(tabId, info);
      else map.delete(tabId);
      for (const fn of listeners) fn();
    },
    get(tabId) {
      return map.get(tabId);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

function ensureStyles() {
  if (typeof document === "undefined" || !document.head) return;
  let style = document.head.querySelector(`style[data-plugin="${PLUGIN_ID}"]`);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-plugin", PLUGIN_ID);
    document.head.appendChild(style);
  }
  if (style.textContent !== GIT_LOG_CSS) {
    style.textContent = GIT_LOG_CSS;
  }
}

function removeStyles() {
  if (typeof document === "undefined" || !document.head) return;
  const style = document.head.querySelector(`style[data-plugin="${PLUGIN_ID}"]`);
  if (style) style.remove();
}

async function fetchGitJson(path, queryObj, signal) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(queryObj)) {
    if (v !== undefined && v !== null && v !== "") {
      params.set(k, String(v));
    }
  }
  const url = `${path}?${params.toString()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { [REQUEST_HEADER]: REQUEST_HEADER_VALUE },
    credentials: "same-origin",
    signal,
  });
  let payload;
  try {
    payload = await res.json();
  } catch {
    const error = new Error(`HTTP ${res.status}`);
    error.httpStatus = res.status;
    throw error;
  }
  if (!res.ok || !payload || payload.ok === false) {
    const msg = payload?.error?.message || `HTTP ${res.status}`;
    const error = new Error(msg);
    error.httpStatus = res.status;
    if (typeof payload?.error?.code === "string") error.code = payload.error.code;
    throw error;
  }
  return payload;
}

function formatRelativeTime(unixSec, translate) {
  if (!unixSec || !Number.isFinite(unixSec)) return "";
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - unixSec);
  if (diff < 60) return translate("time.justNow");
  if (diff < 3600) return formatMessage(translate("time.minutesAgo", { n: Math.floor(diff / 60) }), { n: Math.floor(diff / 60) });
  if (diff < 86400) return formatMessage(translate("time.hoursAgo", { n: Math.floor(diff / 3600) }), { n: Math.floor(diff / 3600) });
  if (diff < 86400 * 30) return formatMessage(translate("time.daysAgo", { n: Math.floor(diff / 86400) }), { n: Math.floor(diff / 86400) });
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatFullTimestamp(unixSec) {
  if (!unixSec || !Number.isFinite(unixSec)) return "";
  try {
    return new Date(unixSec * 1000).toLocaleString();
  } catch {
    return new Date(unixSec * 1000).toISOString();
  }
}

function joinRepoPath(repoRoot, relPath) {
  const root = String(repoRoot || "").replace(/[\\/]+$/, "");
  const rel = String(relPath || "").replace(/^[\\/]+/, "");
  return root ? `${root}/${rel}` : rel;
}

async function copyText(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (typeof document === "undefined") return;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
  } finally {
    area.remove();
  }
}

/* ---------- Icons ---------- */

function GitBranchIcon({ size = 14, className }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": "true",
    },
    h("circle", { cx: 4.5, cy: 3.5, r: 1.75 }),
    h("circle", { cx: 4.5, cy: 12.5, r: 1.75 }),
    h("circle", { cx: 11.5, cy: 5.5, r: 1.75 }),
    h("path", { d: "M4.5 5.25v5.5M11.5 7.25c0 2.5-3.25 2.5-7 3.75" }),
  );
}

function RefreshIcon({ size = 14, spinning = false }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: spinning ? "dsh-gl-spinning" : undefined,
      "aria-hidden": "true",
    },
    h("path", { d: "M13.5 8a5.5 5.5 0 1 1-1.45-3.73" }),
    h("path", { d: "M13.5 2.75v2.75h-2.75" }),
  );
}

function SearchIcon({ size = 14 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
    },
    h("circle", { cx: 7, cy: 7, r: 4.5 }),
    h("path", { d: "M10.5 10.5L13.75 13.75" }),
  );
}

function InfoIcon({ size = 14 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
    },
    h("circle", { cx: 8, cy: 8, r: 6.25 }),
    h("path", { d: "M8 7.25v4M8 4.75h.01" }),
  );
}

function WorkspaceCleanIcon({ size = 34 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: "dsh-gl-change-clean-icon",
      "aria-hidden": "true",
    },
    h("circle", { cx: 12, cy: 12, r: 8.5 }),
    h("path", { d: "m8 12 2.5 2.5L16.5 9" }),
  );
}

function CloseIcon({ size = 14 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      "aria-hidden": "true",
    },
    h("path", { d: "M4 4l8 8M12 4l-8 8" }),
  );
}

function ExpandIcon({ size = 14, maximized = false }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
    },
    maximized
      ? h("path", { d: "M6 2.5v3.5H2.5M10 13.5V10h3.5M13.5 6H10V2.5M2.5 10H6v3.5" })
      : h("path", { d: "M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9" }),
  );
}

function CopyIcon({ size = 12 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.4,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
    },
    h("rect", { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }),
    h("path", { d: "M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" }),
  );
}

function OpenFileIcon({ size = 13 }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.4,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
    },
    h("path", { d: "M9.5 2.5h4v4M13.5 2.5L7.5 8.5" }),
    h("path", { d: "M12.5 9v3.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1H7" }),
  );
}

function GitLogGuideIcon({ size = 24, className }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.75,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": "true",
    },
    h("circle", { cx: 7, cy: 6, r: 2.5 }),
    h("circle", { cx: 7, cy: 18, r: 2.5 }),
    h("circle", { cx: 17, cy: 9, r: 2.5 }),
    h("path", { d: "M7 8.5v7M17 11.5c0 3.5-4.5 3.5-10 5" }),
  );
}

/* ---------- Graph SVG Row ---------- */

function CommitGraphCell({ row, maxLanes }) {
  const cappedLanes = Math.max(1, Math.min(maxLanes, 8));
  const laneWidth = 14;
  const padLeft = 8;
  const height = 46;
  const cy = height / 2;
  const width = padLeft * 2 + (cappedLanes - 1) * laneWidth;
  const xOf = (c) => padLeft + Math.min(c, cappedLanes - 1) * laneWidth;
  const colorOf = (idx) => GRAPH_PALETTE[idx % GRAPH_PALETTE.length];

  const elements = [];
  for (const lane of row.passCols) {
    if (lane >= cappedLanes) continue;
    const x = xOf(lane);
    elements.push(
      h("line", {
        key: `p-${lane}`,
        x1: x,
        y1: 0,
        x2: x,
        y2: height,
        stroke: colorOf(lane),
        strokeWidth: 1.75,
        strokeOpacity: 0.85,
      }),
    );
  }

  for (let i = 0; i < row.inEdges.length; i++) {
    const edge = row.inEdges[i];
    const x1 = xOf(edge.fromCol);
    const x2 = xOf(row.col);
    const color = colorOf(edge.colorIdx);
    if (x1 === x2) {
      elements.push(
        h("line", {
          key: `in-${i}`,
          x1,
          y1: 0,
          x2,
          y2: cy,
          stroke: color,
          strokeWidth: 1.75,
        }),
      );
    } else {
      elements.push(
        h("path", {
          key: `in-${i}`,
          d: `M ${x1} 0 C ${x1} ${cy * 0.55}, ${x2} ${cy * 0.45}, ${x2} ${cy}`,
          fill: "none",
          stroke: color,
          strokeWidth: 1.75,
        }),
      );
    }
  }

  for (let i = 0; i < row.outEdges.length; i++) {
    const edge = row.outEdges[i];
    const x1 = xOf(row.col);
    const x2 = xOf(edge.toCol);
    const color = colorOf(edge.colorIdx);
    if (x1 === x2) {
      elements.push(
        h("line", {
          key: `out-${i}`,
          x1,
          y1: cy,
          x2,
          y2: height,
          stroke: color,
          strokeWidth: 1.75,
        }),
      );
    } else {
      elements.push(
        h("path", {
          key: `out-${i}`,
          d: `M ${x1} ${cy} C ${x1} ${cy + cy * 0.55}, ${x2} ${cy + cy * 0.45}, ${x2} ${height}`,
          fill: "none",
          stroke: color,
          strokeWidth: 1.75,
        }),
      );
    }
  }

  const cx = xOf(row.col);
  const nodeColor = colorOf(row.colorIdx);
  if (row.isMerge) {
    elements.push(
      h("circle", {
        key: "node-outer",
        cx,
        cy,
        r: 4.4,
        fill: "var(--dsw-alias-bg-base, #fff)",
        stroke: nodeColor,
        strokeWidth: 1.8,
      }),
      h("circle", {
        key: "node-inner",
        cx,
        cy,
        r: 1.8,
        fill: nodeColor,
      }),
    );
  } else {
    elements.push(
      h("circle", {
        key: "node",
        cx,
        cy,
        r: 3.6,
        fill: nodeColor,
        stroke: "var(--dsw-alias-bg-base, #fff)",
        strokeWidth: 1.4,
      }),
    );
  }

  return h(
    "span",
    { className: "dsh-gl-graph-cell", style: { width: `${width}px` } },
    h("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" }, ...elements),
  );
}

/* ---------- Inline Diff Table ---------- */

function DiffViewer({ diffState, t }) {
  if (!diffState) return null;
  if (diffState.loading) {
    return h("div", { className: "dsh-gl-diff-box" }, h("div", { className: "dsh-gl-diff-note" }, t("detail.diffLoading")));
  }
  if (diffState.error) {
    return h("div", { className: "dsh-gl-diff-box" }, h("div", { className: "dsh-gl-diff-note" }, diffState.error));
  }
  const data = diffState.data;
  if (!data) return null;
  if (data.binary) {
    return h("div", { className: "dsh-gl-diff-box" }, h("div", { className: "dsh-gl-diff-note" }, t("detail.diffBinary")));
  }
  if (!Array.isArray(data.lines) || data.lines.length === 0) {
    return h("div", { className: "dsh-gl-diff-box" }, h("div", { className: "dsh-gl-diff-note" }, t("detail.diffEmpty")));
  }

  const rows = data.lines.map((line, idx) => {
    const marker = line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "context" ? " " : "";
    return h(
      "tr",
      { key: idx, className: `dsh-gl-diff-row--${line.type}` },
      h("td", { className: "dsh-gl-diff-ln" }, line.oldLine ?? ""),
      h("td", { className: "dsh-gl-diff-ln" }, line.newLine ?? ""),
      h("td", { className: "dsh-gl-diff-marker" }, marker),
      h("td", { className: "dsh-gl-diff-code" }, line.text),
    );
  });

  return h(
    "div",
    { className: "dsh-gl-diff-box" },
    data.truncated ? h("div", { className: "dsh-gl-diff-note" }, t("detail.diffTruncated")) : null,
    h("table", { className: "dsh-gl-diff-table" }, h("tbody", null, ...rows)),
  );
}

/* ---------- Main Body Component ---------- */

function createEmptyChangesState(contextKey = "") {
  return {
    contextKey,
    loading: false,
    data: null,
    error: null,
    errorCode: null,
    httpStatus: null,
  };
}

function createGitLogComponents(tabBadgeStore, resolveTranslate) {
  const visibilityStore = createTabVisibilityStore();

  function GitLogTitle({ useTabInfo }) {
    const { tab } = useTabInfo();
    const badge = useSyncExternalStore(
      tabBadgeStore.subscribe,
      () => tabBadgeStore.get(tab.id),
      () => undefined,
    );
    return h(
      "span",
      { className: "dsh-gl-title-wrap" },
      h(GitBranchIcon, { size: 14, className: "dsh-gl-title-icon" }),
      h("span", null, tab.title),
      badge?.branch ? h("span", { className: "dsh-gl-title-branch", title: badge.branch }, badge.branch) : null,
      badge?.dirty ? h("span", { className: "dsh-gl-title-dirty", "aria-hidden": "true" }) : null,
    );
  }

  function GitLogBody({ useTabInfo, sessionId, useSessions, t: slotT }) {
    const t = useCallback((key, vars) => {
      const fn = slotT ?? resolveTranslate();
      const raw = fn(key, vars);
      return formatMessage(raw, vars);
    }, [slotT]);

    const { tab, panel } = useTabInfo();
    const cwd = useSessions((sessions) => sessions.byId[sessionId]?.cwd);

    const rootRef = useRef(null);
    const changesTooltipIdRef = useRef(null);
    if (changesTooltipIdRef.current === null) {
      nextChangesTooltipId += 1;
      changesTooltipIdRef.current = `dsh-gl-change-tooltip-${nextChangesTooltipId}`;
    }
    const listPaneRef = useRef(null);
    const searchInputRef = useRef(null);
    const overviewAbortRef = useRef(null);
    const commitsAbortRef = useRef(null);
    const detailAbortRef = useRef(null);
    const changesAbortRef = useRef(null);
    const changesGenerationRef = useRef(0);
    const changesRequestIdRef = useRef(0);
    const diffInFlightRef = useRef(new Set());
    const copyTimerRef = useRef(null);
    const lastRefreshAtRef = useRef(0);

    const contextKey = JSON.stringify([sessionId, cwd ?? ""]);
    const [activeView, setActiveView] = useState("history");
    const [changesTooltipHover, setChangesTooltipHover] = useState(false);
    const [changesTooltipFocus, setChangesTooltipFocus] = useState(false);
    const [changesTooltipDismissed, setChangesTooltipDismissed] = useState(false);
    const activeViewRef = useRef(activeView);
    activeViewRef.current = activeView;
    const visibleRef = useRef(Boolean(tab.visible));
    visibleRef.current = Boolean(tab.visible);
    const contextKeyRef = useRef(contextKey);
    contextKeyRef.current = contextKey;

    const [paneWidth, setPaneWidth] = useState(400);
    const [overviewState, setOverviewState] = useState({ loading: false, data: null, error: null });
    const repoState = overviewState.data?.state;
    const changesTooltipVisible = Boolean(tab.visible)
      && repoState === "ready"
      && !changesTooltipDismissed
      && (changesTooltipHover || changesTooltipFocus);
    const [changesState, setChangesState] = useState(() => createEmptyChangesState(contextKey));
    const [selectedRef, setSelectedRef] = useState(HEAD_REF);
    const [searchOpen, setSearchOpen] = useState(false);
    const [draftQuery, setDraftQuery] = useState("");
    const [appliedQuery, setAppliedQuery] = useState("");
    const [searchScope, setSearchScope] = useState("all");

    const [commitsState, setCommitsState] = useState({
      loading: false,
      loadingMore: false,
      commits: [],
      hasMore: false,
      searchScanned: 0,
      unborn: false,
      error: null,
    });

    const [selectedHash, setSelectedHash] = useState(null);
    const [detailMaximized, setDetailMaximized] = useState(false);
    const [detailState, setDetailState] = useState({ loading: false, data: null, error: null });
    const [expandedFiles, setExpandedFiles] = useState({});
    const [copiedHash, setCopiedHash] = useState("");

    const isWide = paneWidth >= WIDE_LAYOUT_MIN_PX;

    useEffect(() => {
      ensureStyles();
    }, []);

    useEffect(() => {
      const el = rootRef.current;
      if (!el || typeof ResizeObserver !== "function") return;
      const update = () => setPaneWidth(el.clientWidth || 400);
      update();
      const observer = new ResizeObserver(update);
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      const overview = overviewState.data;
      if (!cwd || !overview || overview.state !== "ready") {
        tabBadgeStore.set(tab.id, null);
        return;
      }
      const headLabel = overview.head?.unborn
        ? t("header.unborn")
        : overview.head?.detached
          ? overview.head.oid
          : overview.head?.branch;
      tabBadgeStore.set(tab.id, {
        branch: headLabel || "",
        dirty: Boolean(overview.status?.dirty),
      });
    }, [tab.id, cwd, overviewState.data, t]);

    useEffect(() => {
      visibilityStore.set(sessionId, tab.id, Boolean(tab.visible));
    }, [sessionId, tab.id, tab.visible]);

    useEffect(
      () => () => visibilityStore.set(sessionId, tab.id, false),
      [sessionId, tab.id],
    );

    useEffect(() => () => {
      tabBadgeStore.set(tab.id, null);
      overviewAbortRef.current?.abort();
      commitsAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      changesAbortRef.current?.abort();
      changesGenerationRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      diffInFlightRef.current.clear();
    }, [tab.id]);

    const loadOverview = useCallback(async (targetCwd, targetSessionId) => {
      overviewAbortRef.current?.abort();
      if (!targetCwd) {
        setOverviewState({ loading: false, data: { state: "no-workspace" }, error: null });
        return null;
      }
      const ac = new AbortController();
      overviewAbortRef.current = ac;
      setOverviewState((prev) => ({ loading: true, data: prev.data, error: null }));
      try {
        const data = await fetchGitJson(OVERVIEW_PATH, { cwd: targetCwd, sessionId: targetSessionId }, ac.signal);
        if (ac.signal.aborted) return null;
        setOverviewState({ loading: false, data, error: null });
        return data;
      } catch (err) {
        if (ac.signal.aborted) return null;
        setOverviewState({
          loading: false,
          data: null,
          error: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    }, []);

    const loadChanges = useCallback(async (targetCwd, targetSessionId, generation) => {
      const targetContextKey = JSON.stringify([targetSessionId, targetCwd ?? ""]);
      // Effects from the same commit can still close over the previous view.
      // Re-check the live refs before starting any host work, not only on response.
      if (
        changesGenerationRef.current !== generation
        || contextKeyRef.current !== targetContextKey
        || activeViewRef.current !== "changes"
        || !visibleRef.current
      ) {
        return null;
      }
      changesAbortRef.current?.abort();
      if (!targetCwd) {
        setChangesState(createEmptyChangesState(targetContextKey));
        return null;
      }

      const ac = new AbortController();
      const requestId = changesRequestIdRef.current + 1;
      changesRequestIdRef.current = requestId;
      changesAbortRef.current = ac;
      setChangesState({
        ...createEmptyChangesState(targetContextKey),
        loading: true,
      });

      const isCurrent = () => (
        changesRequestIdRef.current === requestId
        && changesGenerationRef.current === generation
        && contextKeyRef.current === targetContextKey
        && activeViewRef.current === "changes"
        && visibleRef.current
      );

      try {
        const data = await fetchGitJson(
          CHANGES_PATH,
          { cwd: targetCwd, sessionId: targetSessionId },
          ac.signal,
        );
        if (!isCurrent() || ac.signal.aborted) return null;
        setChangesState({
          contextKey: targetContextKey,
          loading: false,
          data,
          error: null,
          errorCode: null,
          httpStatus: null,
        });
        return data;
      } catch (err) {
        if (!isCurrent() || ac.signal.aborted) return null;
        setChangesState({
          contextKey: targetContextKey,
          loading: false,
          data: null,
          error: err instanceof Error ? err.message : String(err),
          errorCode: typeof err?.code === "string" ? err.code : null,
          httpStatus: Number.isInteger(err?.httpStatus) ? err.httpStatus : null,
        });
        return null;
      } finally {
        if (changesRequestIdRef.current === requestId && changesAbortRef.current === ac) {
          changesAbortRef.current = null;
        }
      }
    }, []);

    const loadCommits = useCallback(async (opts) => {
      const {
        targetCwd,
        targetSessionId,
        ref,
        query,
        scope,
        skip = 0,
        append = false,
      } = opts;
      commitsAbortRef.current?.abort();
      if (!targetCwd) {
        setCommitsState({
          loading: false,
          loadingMore: false,
          commits: [],
          hasMore: false,
          searchScanned: 0,
          unborn: false,
          error: null,
        });
        return;
      }
      const ac = new AbortController();
      commitsAbortRef.current = ac;
      setCommitsState((prev) => ({
        ...prev,
        loading: !append,
        loadingMore: append,
        error: null,
      }));
      try {
        const data = await fetchGitJson(
          COMMITS_PATH,
          {
            cwd: targetCwd,
            sessionId: targetSessionId,
            ref,
            q: query,
            scope,
            skip,
            limit: PAGE_SIZE,
          },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        setCommitsState((prev) => ({
          loading: false,
          loadingMore: false,
          commits: append ? [...prev.commits, ...(data.commits ?? [])] : (data.commits ?? []),
          hasMore: Boolean(data.hasMore),
          searchScanned: data.searchScanned ?? 0,
          unborn: Boolean(data.unborn),
          error: null,
        }));
      } catch (err) {
        if (ac.signal.aborted) return;
        setCommitsState((prev) => ({
          ...prev,
          loading: false,
          loadingMore: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    }, []);

    const loadCommitDetail = useCallback(async (targetCwd, targetSessionId, hash) => {
      detailAbortRef.current?.abort();
      diffInFlightRef.current.clear();
      if (!targetCwd || !hash) {
        setDetailState({ loading: false, data: null, error: null });
        return;
      }
      const ac = new AbortController();
      detailAbortRef.current = ac;
      setDetailState({ loading: true, data: null, error: null });
      setExpandedFiles({});
      try {
        const data = await fetchGitJson(
          COMMIT_PATH,
          { cwd: targetCwd, sessionId: targetSessionId, hash },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        setDetailState({ loading: false, data, error: null });
      } catch (err) {
        if (ac.signal.aborted) return;
        setDetailState({
          loading: false,
          data: null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }, []);

    // Reset state cleanly whenever workspace `cwd` changes.
    useEffect(() => {
      activeViewRef.current = "history";
      setActiveView("history");
      changesGenerationRef.current += 1;
      changesAbortRef.current?.abort();
      setChangesState(createEmptyChangesState(contextKey));
      setSelectedRef(HEAD_REF);
      setDraftQuery("");
      setAppliedQuery("");
      setSearchScope("all");
      setSelectedHash(null);
      setDetailMaximized(false);
      setDetailState({ loading: false, data: null, error: null });
      setExpandedFiles({});
      lastRefreshAtRef.current = Date.now();
      void loadOverview(cwd, sessionId);
    }, [cwd, sessionId, contextKey, loadOverview]);

    // Fetch commits whenever overview becomes ready or filter changes.
    const repoRoot = overviewState.data?.repoRoot;
    useEffect(() => {
      if (activeView !== "history" || !cwd || repoState !== "ready") return;
      void loadCommits({
        targetCwd: cwd,
        targetSessionId: sessionId,
        ref: selectedRef,
        query: appliedQuery,
        scope: searchScope,
        skip: 0,
        append: false,
      });
    }, [activeView, cwd, sessionId, repoState, selectedRef, appliedQuery, searchScope, loadCommits]);

    // Own the complete changes-request lifecycle, including keepMounted visibility.
    useEffect(() => {
      changesAbortRef.current?.abort();
      const generation = changesGenerationRef.current + 1;
      changesGenerationRef.current = generation;

      if (activeView !== "changes" || !tab.visible || !cwd || repoState !== "ready") {
        setChangesState(createEmptyChangesState(contextKey));
        return;
      }

      void loadChanges(cwd, sessionId, generation);
      return () => {
        if (changesGenerationRef.current === generation) {
          changesGenerationRef.current += 1;
        }
        changesAbortRef.current?.abort();
      };
    }, [activeView, tab.visible, cwd, sessionId, repoState, contextKey, loadChanges]);

    // Debounce typing in search bar.
    useEffect(() => {
      const timer = setTimeout(() => {
        setAppliedQuery(draftQuery.trim());
      }, 250);
      return () => clearTimeout(timer);
    }, [draftQuery]);

    const refreshAll = useCallback(async () => {
      if (!cwd || activeViewRef.current !== "history") return;
      const refreshContextKey = contextKeyRef.current;
      const isFresh = () => contextKeyRef.current === refreshContextKey && activeViewRef.current === "history";
      lastRefreshAtRef.current = Date.now();
      const ov = await loadOverview(cwd, sessionId);
      if (!isFresh()) return;
      if (ov?.state === "ready") {
        await loadCommits({
          targetCwd: cwd,
          targetSessionId: sessionId,
          ref: selectedRef,
          query: appliedQuery,
          scope: searchScope,
          skip: 0,
          append: false,
        });
        if (selectedHash && isFresh()) {
          await loadCommitDetail(cwd, sessionId, selectedHash);
        }
      }
    }, [cwd, sessionId, selectedRef, appliedQuery, searchScope, selectedHash, loadOverview, loadCommits, loadCommitDetail]);

    const refreshChanges = useCallback(async () => {
      if (!cwd || activeViewRef.current !== "changes" || !visibleRef.current) return;
      lastRefreshAtRef.current = Date.now();
      const generation = changesGenerationRef.current;
      await Promise.all([
        loadOverview(cwd, sessionId),
        loadChanges(cwd, sessionId, generation),
      ]);
    }, [cwd, sessionId, loadOverview, loadChanges]);

    const refreshCurrentView = useCallback(async () => {
      if (activeViewRef.current === "changes") {
        await refreshChanges();
      } else {
        await refreshAll();
      }
    }, [refreshAll, refreshChanges]);

    const switchView = useCallback((nextView) => {
      if (nextView !== "history" && nextView !== "changes") return;
      if (activeViewRef.current === nextView) return;
      activeViewRef.current = nextView;
      changesGenerationRef.current += 1;
      changesAbortRef.current?.abort();
      setChangesState(createEmptyChangesState(contextKeyRef.current));
      setChangesTooltipHover(false);
      setChangesTooltipFocus(false);
      setChangesTooltipDismissed(false);
      setActiveView(nextView);
    }, []);

    useEffect(() => {
      if (
        !changesTooltipVisible
        || typeof document === "undefined"
        || typeof document.addEventListener !== "function"
        || typeof document.removeEventListener !== "function"
      ) return;
      const handleEscape = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setChangesTooltipDismissed(true);
      };
      document.addEventListener("keydown", handleEscape, true);
      return () => document.removeEventListener("keydown", handleEscape, true);
    }, [changesTooltipVisible]);

    useEffect(() => {
      if (tab.visible && repoState === "ready") return;
      setChangesTooltipHover(false);
      setChangesTooltipFocus(false);
      setChangesTooltipDismissed(false);
    }, [tab.visible, repoState]);

    useEffect(
      () => tab.actions.bindCommands({ refresh: () => { void refreshCurrentView(); } }),
      [tab.actions, refreshCurrentView],
    );

    // Refresh softly when window regains focus or tab becomes visible again.
    useEffect(() => {
      if (typeof window === "undefined") return;
      const maybeRefresh = () => {
        if (!tab.visible || !cwd) return;
        if (Date.now() - lastRefreshAtRef.current < AUTO_REFRESH_MIN_GAP_MS) return;
        void refreshCurrentView();
      };
      window.addEventListener("focus", maybeRefresh);
      return () => window.removeEventListener("focus", maybeRefresh);
    }, [tab.visible, cwd, refreshCurrentView]);

    const selectCommit = useCallback((hash) => {
      if (!hash || !cwd) return;
      setSelectedHash(hash);
      void loadCommitDetail(cwd, sessionId, hash);
    }, [cwd, sessionId, loadCommitDetail]);

    const handleToggleFileDiff = useCallback(async (file) => {
      const key = file.path;
      const targetCommitHash = detailState.data?.commit?.hash;
      const existing = expandedFiles[key];
      if (existing && (existing.data || existing.loading)) {
        setExpandedFiles((prev) => ({
          ...prev,
          [key]: { ...prev[key], open: !prev[key].open },
        }));
        return;
      }
      if (diffInFlightRef.current.has(key)) {
        setExpandedFiles((prev) => ({
          ...prev,
          [key]: { ...prev[key], open: !prev[key]?.open },
        }));
        return;
      }

      setExpandedFiles((prev) => ({
        ...prev,
        [key]: { open: true, loading: true, data: null, error: null },
      }));
      if (!cwd || !targetCommitHash) return;
      diffInFlightRef.current.add(key);
      try {
        const data = await fetchGitJson(FILE_DIFF_PATH, {
          cwd,
          sessionId,
          hash: targetCommitHash,
          path: file.path,
          oldPath: file.oldPath ?? undefined,
        });
        if (!diffInFlightRef.current.has(key)) return;
        setExpandedFiles((prev) => ({
          ...prev,
          [key]: { open: true, loading: false, data, error: null },
        }));
      } catch (err) {
        if (!diffInFlightRef.current.has(key)) return;
        setExpandedFiles((prev) => ({
          ...prev,
          [key]: {
            open: true,
            loading: false,
            data: null,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      } finally {
        diffInFlightRef.current.delete(key);
      }
    }, [cwd, sessionId, detailState.data, expandedFiles]);

    const handleCopyHash = useCallback(async (hash) => {
      if (!hash) return;
      try {
        await copyText(hash);
        setCopiedHash(hash);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          setCopiedHash((cur) => (cur === hash ? "" : cur));
        }, 1600);
      } catch {
        // Ignore clipboard errors in headless environments.
      }
    }, []);

    const handleListKeyDown = useCallback((event) => {
      if (event.key === "Escape" && selectedHash) {
        event.preventDefault();
        setSelectedHash(null);
        setDetailMaximized(false);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const list = commitsState.commits;
      if (!list.length) return;
      event.preventDefault();
      const idx = list.findIndex((c) => c.hash === selectedHash);
      const nextIdx = event.key === "ArrowDown"
        ? (idx === -1 ? 0 : Math.min(list.length - 1, idx + 1))
        : (idx === -1 ? 0 : Math.max(0, idx - 1));
      const nextHash = list[nextIdx].hash;
      selectCommit(nextHash);
      const rowEl = listPaneRef.current?.querySelector(`[data-commit-hash="${nextHash}"]`);
      rowEl?.scrollIntoView?.({ block: "nearest" });
    }, [commitsState.commits, selectedHash, selectCommit]);

    const graph = useMemo(() => computeCommitGraph(commitsState.commits), [commitsState.commits]);

    if (!cwd || overviewState.data?.state === "no-workspace") {
      return h(
        "div",
        { ref: rootRef, className: "dsh-gl-root", "data-git-log-state": "no-workspace" },
        h(
          "div",
          { className: "dsh-gl-empty" },
          h(GitBranchIcon, { size: 24 }),
          h("p", { className: "dsh-gl-empty-title" }, t("empty.noWorkspace.title")),
          h("p", { className: "dsh-gl-empty-sub" }, t("empty.noWorkspace.sub")),
        ),
      );
    }

    if (overviewState.error && !overviewState.data) {
      return h(
        "div",
        { ref: rootRef, className: "dsh-gl-root", "data-git-log-state": "error" },
        h(
          "div",
          { className: "dsh-gl-empty" },
          h("p", { className: "dsh-gl-empty-title" }, overviewState.error),
          h("button", { type: "button", className: "dsh-gl-btn", onClick: () => { void refreshCurrentView(); } }, t("error.retry")),
        ),
      );
    }

    const stateKind = overviewState.data?.state;
    if (stateKind && stateKind !== "ready") {
      const titleKey = stateKind === "not-git"
        ? "empty.notGit.title"
        : stateKind === "bare-repo"
          ? "empty.bareRepo.title"
          : stateKind === "git-missing"
            ? "empty.gitMissing.title"
            : "empty.dirMissing.title";
      const subText = stateKind === "not-git"
        ? `${t("empty.notGit.sub")} ${cwd}`
        : stateKind === "git-missing"
          ? t("empty.gitMissing.sub")
          : cwd;
      return h(
        "div",
        { ref: rootRef, className: "dsh-gl-root", "data-git-log-state": stateKind },
        h(
          "div",
          { className: "dsh-gl-empty" },
          h(GitBranchIcon, { size: 24 }),
          h("p", { className: "dsh-gl-empty-title" }, t(titleKey)),
          h("p", { className: "dsh-gl-empty-sub" }, subText),
          h(
            "button",
            { type: "button", className: "dsh-gl-btn", onClick: () => { void refreshCurrentView(); } },
            h(RefreshIcon, { size: 12, spinning: overviewState.loading }),
            t("error.retry"),
          ),
        ),
      );
    }

    const overview = overviewState.data;
    const isBusy = overviewState.loading || (activeView === "changes" ? changesState.loading : commitsState.loading);
    const refreshLabel = activeView === "changes" ? t("header.refreshChanges") : t("header.refresh");
    const localBranches = (overview?.branches ?? []).filter((b) => b.kind === "local");
    const remoteBranches = (overview?.branches ?? []).filter((b) => b.kind === "remote");
    const tags = overview?.tags ?? [];

    const headText = !overview
      ? ""
      : overview.head?.unborn
        ? `${overview.head.branch || "HEAD"} (${t("header.unborn")})`
        : overview.head?.detached
          ? `${t("header.detached")} @ ${overview.head.oid}`
          : overview.head?.branch || "HEAD";

    const dirtyStatus = overview?.status;
    const dirtyTooltip = dirtyStatus?.dirty ? t("header.dirtyTooltip", dirtyStatus) : undefined;

    const headerEl = h(
      "div",
      { className: "dsh-gl-header" },
      h(
        "div",
        { className: "dsh-gl-repo-info" },
        h("span", { className: "dsh-gl-repo-name", title: overview?.repoRoot || cwd }, overview?.repoName || cwd),
        headText
          ? h(
            "span",
            {
              className: `dsh-gl-head-pill${overview?.head?.detached ? " dsh-gl-head-pill--detached" : ""}`,
              title: headText,
            },
            h(GitBranchIcon, { size: 11 }),
            headText,
          )
          : null,
        dirtyStatus?.dirty
          ? h("span", { className: "dsh-gl-status-pill", title: dirtyTooltip }, t("header.dirtyShort", { total: dirtyStatus.total }))
          : null,
      ),
      h(
        "div",
        { className: "dsh-gl-header-actions" },
        activeView === "history"
          ? h(
            "button",
            {
              type: "button",
              className: "dsh-gl-icon-btn",
              "aria-label": t("header.searchToggle"),
              "aria-expanded": searchOpen ? "true" : "false",
              title: t("header.searchToggle"),
              onClick: () => {
                const next = !searchOpen;
                setSearchOpen(next);
                if (next) {
                  setTimeout(() => searchInputRef.current?.focus(), 0);
                } else {
                  setDraftQuery("");
                  setAppliedQuery("");
                }
              },
            },
            h(SearchIcon, { size: 14 }),
          )
          : null,
        h(
          "button",
          {
            type: "button",
            className: "dsh-gl-icon-btn",
            "aria-label": refreshLabel,
            "aria-keyshortcuts": tab.refreshShortcut?.aria,
            title: refreshLabel,
            onClick: () => { void refreshCurrentView(); },
          },
          h(RefreshIcon, { size: 14, spinning: isBusy }),
        ),
      ),
    );

    const viewSwitchEl = h(
      "div",
      {
        className: "dsh-gl-view-switch",
        role: "group",
        "aria-label": t("view.switchLabel"),
        onMouseLeave: () => setChangesTooltipHover(false),
      },
      ...["history", "changes"].map((view) => h(
        "button",
        {
          key: view,
          type: "button",
          className: `dsh-gl-view-btn${activeView === view ? " dsh-gl-view-btn--active" : ""}`,
          "aria-label": t(`view.${view}`),
          "aria-describedby": view === "changes" ? changesTooltipIdRef.current : undefined,
          "aria-pressed": activeView === view ? "true" : "false",
          "data-git-log-view": view,
          onClick: () => switchView(view),
          onMouseEnter: view === "history" ? () => setChangesTooltipHover(false) : undefined,
          onFocus: view === "changes"
            ? () => {
              setChangesTooltipDismissed(false);
              setChangesTooltipFocus(true);
            }
            : undefined,
          onBlur: view === "changes" ? () => setChangesTooltipFocus(false) : undefined,
          onKeyDown: view === "changes"
            ? (event) => {
              if (event.key !== "Escape" || !changesTooltipVisible) return;
              event.stopPropagation();
              setChangesTooltipDismissed(true);
            }
            : undefined,
        },
        h("span", { className: "dsh-gl-view-btn-label" }, t(`view.${view}`)),
        view === "changes"
          ? h(
            "span",
            {
              className: "dsh-gl-change-info",
              onMouseEnter: () => {
                setChangesTooltipDismissed(false);
                setChangesTooltipHover(true);
              },
            },
            h(
              "span",
              { className: "dsh-gl-change-scope", "aria-hidden": "true" },
              h(InfoIcon, { size: 13 }),
            ),
          )
          : null,
      )),
      h(
        "span",
        {
          className: `dsh-gl-change-tooltip${changesTooltipVisible ? " dsh-gl-change-tooltip--visible" : ""}`,
          id: changesTooltipIdRef.current,
          role: "tooltip",
        },
        t("changes.scopeNote"),
      ),
    );

    const controlsEl = h(
      "div",
      { className: "dsh-gl-controls" },
      h(
        "div",
        { className: "dsh-gl-controls-row" },
        h(
          "select",
          {
            className: "dsh-gl-select",
            "aria-label": t("ref.currentHead"),
            value: selectedRef,
            onChange: (event) => {
              setSelectedRef(event.target.value);
              setSelectedHash(null);
            },
          },
          h("option", { value: HEAD_REF }, `${t("ref.currentHead")}${overview?.head?.branch ? ` (${overview.head.branch})` : ""}`),
          h("option", { value: ALL_REFS_SENTINEL }, t("ref.allBranches")),
          localBranches.length
            ? h(
              "optgroup",
              { label: t("ref.groupLocal") },
              ...localBranches.map((b) => h("option", { key: b.ref, value: b.ref }, `${b.name}${b.current ? " *" : ""}`)),
            )
            : null,
          remoteBranches.length
            ? h(
              "optgroup",
              { label: t("ref.groupRemote") },
              ...remoteBranches.map((b) => h("option", { key: b.ref, value: b.ref }, b.name)),
            )
            : null,
          tags.length
            ? h(
              "optgroup",
              { label: t("ref.groupTags") },
              ...tags.map((tg) => h("option", { key: tg.ref, value: tg.ref }, tg.name)),
            )
            : null,
        ),
      ),
      searchOpen
        ? h(
          "div",
          { className: "dsh-gl-controls-row" },
          h(
            "div",
            { className: "dsh-gl-search-box" },
            h(SearchIcon, { size: 12 }),
            h("input", {
              ref: searchInputRef,
              type: "search",
              className: "dsh-gl-search-input",
              value: draftQuery,
              placeholder: t("search.placeholder"),
              onChange: (e) => setDraftQuery(e.target.value),
              onKeyDown: (e) => {
                if (e.key === "Enter") {
                  setAppliedQuery(draftQuery.trim());
                } else if (e.key === "Escape") {
                  setDraftQuery("");
                  setAppliedQuery("");
                  setSearchOpen(false);
                }
              },
            }),
            h(
              "select",
              {
                className: "dsh-gl-search-scope",
                value: searchScope,
                onChange: (e) => setSearchScope(e.target.value),
              },
              ...SEARCH_SCOPES.map((sc) => h("option", { key: sc, value: sc }, t(`search.scope.${sc}`))),
            ),
            draftQuery
              ? h(
                "button",
                {
                  type: "button",
                  className: "dsh-gl-icon-btn",
                  style: { width: "20px", height: "20px" },
                  "aria-label": t("search.clear"),
                  title: t("search.clear"),
                  onClick: () => {
                    setDraftQuery("");
                    setAppliedQuery("");
                    searchInputRef.current?.focus();
                  },
                },
                h(CloseIcon, { size: 12 }),
              )
              : null,
          ),
        )
        : null,
    );

    const listRows = commitsState.commits.map((commit, idx) => {
      const rowLayout = graph.rows[idx] ?? { col: 0, colorIdx: 0, isMerge: false, isRoot: false, passCols: [], inEdges: [], outEdges: [] };
      const isSelected = commit.hash === selectedHash;
      return h(
        "li",
        { key: commit.hash },
        h(
          "button",
          {
            type: "button",
            className: `dsh-gl-commit-row${isSelected ? " dsh-gl-commit-row--selected" : ""}`,
            "aria-pressed": isSelected ? "true" : "false",
            "data-commit-hash": commit.hash,
            onClick: () => selectCommit(commit.hash),
          },
          h(CommitGraphCell, { row: rowLayout, maxLanes: graph.maxLanes }),
          h(
            "span",
            { className: "dsh-gl-commit-content" },
            h(
              "span",
              { className: "dsh-gl-commit-top" },
              ...(commit.decorations ?? []).map((dec, di) =>
                h(
                  "span",
                  { key: `${di}-${dec.raw}`, className: `dsh-gl-ref-badge dsh-gl-ref-badge--${dec.kind}`, title: dec.raw },
                  dec.label,
                ),
              ),
              h("span", { className: "dsh-gl-commit-subject", title: commit.subject }, commit.subject),
            ),
            h(
              "span",
              { className: "dsh-gl-commit-meta" },
              h("span", { className: "dsh-gl-hash-chip" }, commit.shortHash),
              h("span", { className: "dsh-gl-commit-author" }, commit.authorName),
              h(
                "span",
                { className: "dsh-gl-commit-time", title: formatFullTimestamp(commit.authorTime) },
                formatRelativeTime(commit.authorTime, t),
              ),
            ),
          ),
        ),
      );
    });

    const listPaneEl = h(
      "div",
      {
        ref: listPaneRef,
        className: "dsh-gl-list-pane",
        tabIndex: 0,
        onKeyDown: handleListKeyDown,
      },
      commitsState.error
        ? h(
          "div",
          { className: "dsh-gl-error-banner" },
          h("span", null, commitsState.error),
          h("button", { type: "button", className: "dsh-gl-btn", onClick: () => { void refreshCurrentView(); } }, t("error.retry")),
        )
        : null,
      commitsState.loading && commitsState.commits.length === 0
        ? h("div", { className: "dsh-gl-empty" }, h("p", { className: "dsh-gl-empty-sub" }, t("list.loading")))
        : commitsState.unborn
          ? h(
            "div",
            { className: "dsh-gl-empty" },
            h("p", { className: "dsh-gl-empty-title" }, t("empty.unborn.title")),
            h("p", { className: "dsh-gl-empty-sub" }, t("empty.unborn.sub")),
          )
          : commitsState.commits.length === 0
            ? h(
              "div",
              { className: "dsh-gl-empty" },
              h("p", { className: "dsh-gl-empty-title" }, t("empty.noMatches.title")),
              h("p", { className: "dsh-gl-empty-sub" }, t("empty.noMatches.sub")),
            )
            : h(
              Fragment,
              null,
              h("ul", { className: "dsh-gl-commit-list" }, ...listRows),
              h(
                "div",
                { className: "dsh-gl-load-more-wrap" },
                h(
                  "span",
                  null,
                  t("list.count", { count: commitsState.commits.length }),
                  commitsState.searchScanned > 0 ? ` ${t("list.scanNote", { scanned: commitsState.searchScanned })}` : "",
                ),
                commitsState.hasMore
                  ? h(
                    "button",
                    {
                      type: "button",
                      className: "dsh-gl-btn",
                      disabled: commitsState.loadingMore,
                      onClick: () => {
                        void loadCommits({
                          targetCwd: cwd,
                          targetSessionId: sessionId,
                          ref: selectedRef,
                          query: appliedQuery,
                          scope: searchScope,
                          skip: commitsState.commits.length,
                          append: true,
                        });
                      },
                    },
                    commitsState.loadingMore ? t("list.loadingMore") : t("list.loadMore"),
                  )
                  : null,
              ),
            ),
    );

    const commitDetail = detailState.data?.commit;
    const commitFiles = detailState.data?.files ?? [];

    const detailPaneEl = selectedHash
      ? h(
        "div",
        { className: "dsh-gl-detail-pane" },
        h(
          "div",
          { className: "dsh-gl-detail-header" },
          h(
            "div",
            { className: "dsh-gl-detail-title" },
            h("span", null, t("detail.title")),
            h(
              "button",
              {
                type: "button",
                className: "dsh-gl-hash-btn",
                title: t("detail.copyHash"),
                onClick: () => { void handleCopyHash(commitDetail?.hash ?? selectedHash); },
              },
              h("span", null, commitDetail?.shortHash ?? selectedHash.slice(0, 7)),
              h(CopyIcon, { size: 11 }),
              copiedHash === (commitDetail?.hash ?? selectedHash) ? h("span", null, t("detail.copied")) : null,
            ),
          ),
          h(
            "div",
            { className: "dsh-gl-header-actions" },
            !isWide
              ? h(
                "button",
                {
                  type: "button",
                  className: "dsh-gl-icon-btn",
                  title: detailMaximized ? t("detail.restore") : t("detail.maximize"),
                  "aria-label": detailMaximized ? t("detail.restore") : t("detail.maximize"),
                  "aria-pressed": detailMaximized ? "true" : "false",
                  onClick: () => setDetailMaximized((v) => !v),
                },
                h(ExpandIcon, { size: 13, maximized: detailMaximized }),
              )
              : null,
            h(
              "button",
              {
                type: "button",
                className: "dsh-gl-icon-btn",
                title: t("detail.close"),
                "aria-label": t("detail.close"),
                onClick: () => {
                  setSelectedHash(null);
                  setDetailMaximized(false);
                },
              },
              h(CloseIcon, { size: 13 }),
            ),
          ),
        ),
        h(
          "div",
          { className: "dsh-gl-detail-scroll" },
          detailState.loading
            ? h("div", { className: "dsh-gl-diff-note" }, t("detail.loading"))
            : detailState.error
              ? h("div", { className: "dsh-gl-error-banner" }, detailState.error)
              : commitDetail
                ? h(
                  Fragment,
                  null,
                  h("h4", { className: "dsh-gl-detail-subject" }, commitDetail.subject),
                  h(
                    "div",
                    { className: "dsh-gl-detail-meta" },
                    h(
                      "div",
                      null,
                      `${t("detail.author")}: ${commitDetail.authorName} <${commitDetail.authorEmail}> · ${formatFullTimestamp(commitDetail.authorTime)}`,
                    ),
                    commitDetail.committerEmail && commitDetail.committerEmail !== commitDetail.authorEmail
                      ? h(
                        "div",
                        null,
                        `${t("detail.committer")}: ${commitDetail.committerName} <${commitDetail.committerEmail}>`,
                      )
                      : null,
                    commitDetail.parents.length > 0
                      ? h(
                        "div",
                        { className: "dsh-gl-parent-row" },
                        h("span", null, `${t("detail.parents")}:`),
                        ...commitDetail.parents.map((p) =>
                          h(
                            "button",
                            {
                              key: p,
                              type: "button",
                              className: "dsh-gl-hash-btn",
                              onClick: () => selectCommit(p),
                            },
                            p.slice(0, 7),
                          ),
                        ),
                      )
                      : null,
                  ),
                  commitDetail.body ? h("pre", { className: "dsh-gl-detail-body" }, commitDetail.body) : null,
                  h(
                    "p",
                    { className: "dsh-gl-section-label" },
                    t("detail.filesChanged", { count: detailState.data?.totalFiles ?? commitFiles.length }),
                  ),
                  detailState.data?.filesTruncated
                    ? h(
                      "div",
                      { className: "dsh-gl-diff-note" },
                      t("detail.filesTruncated", { shown: commitFiles.length, total: detailState.data.totalFiles }),
                    )
                    : null,
                  commitFiles.length === 0
                    ? h("div", { className: "dsh-gl-diff-note" }, t("detail.noFiles"))
                    : h(
                      "div",
                      { className: "dsh-gl-files-list" },
                      ...commitFiles.map((file) => {
                        const fileDiff = expandedFiles[file.path];
                        const isOpen = Boolean(fileDiff?.open);
                        const labelText = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
                        const canPreview = file.status !== "D" && sessionId && repoRoot;
                        return h(
                          "div",
                          { key: file.path, className: "dsh-gl-file-item" },
                          h(
                            "div",
                            { className: "dsh-gl-file-header" },
                            h(
                              "button",
                              {
                                type: "button",
                                className: "dsh-gl-file-btn",
                                "aria-expanded": isOpen ? "true" : "false",
                                onClick: () => { void handleToggleFileDiff(file); },
                              },
                              h("span", { className: `dsh-gl-file-badge dsh-gl-file-badge--${file.status}` }, file.status),
                              h("span", { className: "dsh-gl-file-path", title: labelText }, labelText),
                              !file.binary
                                ? h(
                                  "span",
                                  { className: "dsh-gl-file-stats" },
                                  file.insertions > 0 ? h("span", { className: "dsh-gl-stat-add" }, `+${file.insertions}`) : null,
                                  file.deletions > 0 ? h("span", { className: "dsh-gl-stat-del" }, `-${file.deletions}`) : null,
                                )
                                : null,
                            ),
                            canPreview
                              ? h(
                                "button",
                                {
                                  type: "button",
                                  className: "dsh-gl-icon-btn",
                                  style: { width: "22px", height: "22px" },
                                  title: t("detail.openFile"),
                                  "aria-label": t("detail.openFile"),
                                  onClick: (e) => {
                                    e.stopPropagation();
                                    const abs = joinRepoPath(repoRoot, file.path);
                                    const addr = buildSessionFileAddress(sessionId, abs);
                                    tab.actions.openResource(addr, panel.isFloating ? undefined : { paneId: panel.id });
                                  },
                                },
                                h(OpenFileIcon, { size: 12 }),
                              )
                              : null,
                          ),
                          isOpen ? h(DiffViewer, { diffState: fileDiff, t }) : null,
                        );
                      }),
                    ),
                )
                : null,
        ),
      )
      : null;

    const currentChangesState = changesState.contextKey === contextKey
      ? changesState
      : createEmptyChangesState(contextKey);
    const changesData = currentChangesState.data?.state === "ready" ? currentChangesState.data : null;
    const changesErrorText = currentChangesState.errorCode === "timeout"
      ? t("changes.error.timeout")
      : currentChangesState.errorCode === "metadata-limit"
        ? t("changes.error.metadataLimit")
        : currentChangesState.errorCode === "git-missing"
          ? t("changes.error.gitMissing")
          : currentChangesState.errorCode === "git-error"
            ? t("changes.error.gitError")
            : currentChangesState.error;

    const changesEntries = changesData?.entries;
    const changesEntriesValid = Boolean(
      changesEntries
      && Array.isArray(changesEntries.files)
      && Number.isInteger(changesEntries.totalFiles)
      && changesEntries.totalFiles >= 0
      && changesEntries.totalFiles >= changesEntries.files.length
      && typeof changesEntries.truncated === "boolean"
      && changesEntries.truncated === (changesEntries.totalFiles > changesEntries.files.length)
      && (changesEntries.totalFiles === 0 || changesEntries.files.length > 0)
      && changesEntries.files.every((file) => (
        typeof file?.xy === "string"
        && file.xy.length === 2
        && typeof file?.path === "string"
        && file.path.length > 0
        && (file.oldPath === null || (typeof file.oldPath === "string" && file.oldPath.length > 0))
        && (file.kind === "file" || file.kind === "directory")
      )),
    );
    const changesProtocolErrorText = changesData && !changesEntriesValid
      ? t("changes.error.unavailable")
      : null;
    const changesEntryFiles = changesEntriesValid ? changesEntries.files : [];
    const changesEntryTotal = changesEntriesValid ? changesEntries.totalFiles : 0;
    const changesContent = !changesEntriesValid
      ? null
      : changesEntryTotal === 0
        ? h(
          "div",
          { className: "dsh-gl-change-clean", role: "status" },
          h(WorkspaceCleanIcon, { size: 36 }),
          h("p", { className: "dsh-gl-change-clean-text" }, t("changes.clean")),
        )
        : h(
          Fragment,
          null,
          changesEntries.truncated
            ? h(
              "div",
              { className: "dsh-gl-change-note" },
              t("changes.groupTruncated", { shown: changesEntryFiles.length, total: changesEntryTotal }),
            )
            : null,
          h(
            "ul",
            { className: "dsh-gl-change-list" },
            ...changesEntryFiles.map((file, index) => {
              const labelText = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
              const status = describeChangeStatus(file, t);
              return h(
                "li",
                {
                  key: `${file.xy}:${file.oldPath ?? ""}:${file.path}:${index}`,
                  className: "dsh-gl-change-file",
                  "data-change-kind": file.kind ?? "file",
                  "data-git-status": file.xy,
                },
                h("span", { className: "dsh-gl-file-path", title: labelText }, labelText),
                file.kind === "directory"
                  ? h("span", { className: "dsh-gl-change-kind" }, t("changes.directory"))
                  : null,
                h(
                  "span",
                  {
                    className: `dsh-gl-change-status${status.conflict ? " dsh-gl-change-status--conflict" : ""}`,
                    title: `${status.label} · Git XY ${file.xy}`,
                  },
                  status.label,
                ),
              );
            }),
          ),
        );

    const changesUnavailableText = currentChangesState.data && currentChangesState.data.state !== "ready"
      ? currentChangesState.data.state === "git-missing"
        ? t("changes.error.gitMissing")
        : currentChangesState.data.state === "not-git"
          ? t("empty.notGit.title")
          : currentChangesState.data.state === "dir-missing"
            ? t("empty.dirMissing.title")
            : t("empty.bareRepo.title")
      : null;

    const changesPaneEl = h(
      "div",
      { className: "dsh-gl-changes-pane" },
      currentChangesState.loading
        ? h("div", { className: "dsh-gl-change-loading", role: "status" }, t("changes.loading"))
        : changesErrorText || changesUnavailableText || changesProtocolErrorText
          ? h(
            "div",
            { className: "dsh-gl-error-banner", role: "alert" },
            h("span", null, changesErrorText || changesUnavailableText || changesProtocolErrorText),
            h(
              "button",
              { type: "button", className: "dsh-gl-btn", onClick: () => { void refreshCurrentView(); } },
              t("error.retry"),
            ),
          )
          : changesData
            ? changesContent
            : h("div", { className: "dsh-gl-change-loading" }, t("changes.loading")),
    );

    const bodyClasses = [
      "dsh-gl-body",
      isWide ? "dsh-gl-body--wide" : "",
      selectedHash ? "dsh-gl-body--split" : "",
      selectedHash && !isWide && detailMaximized ? "dsh-gl-body--detail-max" : "",
    ].filter(Boolean).join(" ");

    return h(
      "div",
      {
        ref: rootRef,
        className: "dsh-gl-root",
        "data-git-log-state": "ready",
        "data-git-log-active-view": activeView,
      },
      headerEl,
      viewSwitchEl,
      activeView === "history" ? controlsEl : null,
      activeView === "history"
        ? h("div", { className: bodyClasses }, listPaneEl, detailPaneEl)
        : changesPaneEl,
    );
  }

  function FilesGitLogAction({ t: slotT, sidebarRight }) {
    const t = slotT ?? resolveTranslate();
    return h(
      "button",
      {
        type: "button",
        className: "dsh-gl-icon-btn",
        style: { width: "24px", height: "24px" },
        title: t("filesAction.tooltip"),
        "aria-label": t("filesAction.tooltip"),
        "data-git-log-files-action": "true",
        onClick: (event) => {
          const target = sidebarRight?.commandTarget?.(event.currentTarget);
          if (target !== undefined) {
            sidebarRight.openTabFromTarget(GIT_LOG_KIND, target);
          }
        },
      },
      h(GitBranchIcon, { size: 14 }),
    );
  }

  /**
   * Header shortcut beside the right-sidebar toggle. It opens or focuses the
   * Git Log tab; while that tab is on screen it collapses the column, mirroring
   * the forge change-request button next to it.
   */
  function HeaderGitLogAction({ sessionId, sidebarRight, t: slotT }) {
    const t = slotT ?? resolveTranslate();
    const pressed = useSyncExternalStore(
      visibilityStore.subscribe,
      () => visibilityStore.hasVisible(sessionId),
      () => false,
    );
    const label = t("headerAction.tooltip");
    return h(
      "button",
      {
        type: "button",
        className: "dsh-gl-header-btn",
        title: label,
        "aria-label": label,
        "aria-pressed": pressed,
        "data-git-log-header-action": "true",
        onClick: (event) => {
          event.stopPropagation();
          if (!sidebarRight) return;
          const openLogTab = pressed
            ? sidebarRight.tabsIn?.(sessionId)?.find((item) => item.kind === GIT_LOG_KIND)
            : undefined;
          if (openLogTab) {
            sidebarRight.hide?.(openLogTab.id);
            return;
          }
          sidebarRight.openTab(GIT_LOG_KIND);
        },
      },
      h(GitBranchIcon, { size: 16 }),
    );
  }

  return { GitLogTitle, GitLogBody, FilesGitLogAction, HeaderGitLogAction };
}

const inject = ["slots", "locale", "sidebarRightTabs", "sidebarRight", "sessions"];

function apply(ctx) {
  ensureStyles();
  ctx.effect(() => () => { removeStyles(); }, "git-log: styles");

  const t = ctx.locale?.bind ? ctx.locale.bind(NS) : makeFallbackTranslate();
  const tabBadgeStore = createTabBadgeStore();
  const { GitLogTitle, GitLogBody, FilesGitLogAction, HeaderGitLogAction } = createGitLogComponents(tabBadgeStore, () => t);

  ctx.effect(() => ctx.locale.register(NS, LOCALES), "git-log: locale");

  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: GIT_LOG_ID,
    kind: GIT_LOG_KIND,
    priority: "extension",
    multiple: false,
    keepMounted: true,
    title: () => t("tab.title"),
    guide: [{
      id: "git-log",
      commandId: SHORTCUT_ID,
      order: 18,
      title: () => t("guide.title"),
      description: () => t("guide.description"),
      icon: GitLogGuideIcon,
    }],
  }), "git-log: tab type");

  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register({
    name: "sidebar.right.pane.tab",
    key: GIT_LOG_ID,
    locale: NS,
  }, GitLogBody)), "git-log: tab body");

  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab.title", () => ctx.slots.register({
    name: "sidebar.right.pane.tab.title",
    key: GIT_LOG_ID,
  }, GitLogTitle)), "git-log: tab title");

  ctx.effect(() => ctx.slots.inject("sidebar.right.tab.files.actions", () => ctx.slots.register({
    name: "sidebar.right.tab.files.actions",
    id: "git-log",
    locale: NS,
    inject: () => ({ sidebarRight: ctx.sidebarRight }),
  }, FilesGitLogAction)), "git-log: files action");

  ctx.effect(() => ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
    name: "conversation.session.header.utilities",
    id: "git-log",
    order: 0,
    locale: NS,
    inject: () => ({ sidebarRight: ctx.sidebarRight }),
  }, HeaderGitLogAction)), "git-log: header action");

  ctx.inject(["shortcuts"], (scoped) => {
    scoped.effect(() => scoped.shortcuts.register({
      id: SHORTCUT_ID,
      label: () => t("shortcut.label"),
      aliases: ["git log", "git history", "commits", "git"],
      defaults: {
        "desktop:macos": { code: "KeyG", modifiers: ["control", "shift"] },
        "desktop:windows": { code: "KeyG", modifiers: ["control", "shift"] },
        "desktop:linux": { code: "KeyG", modifiers: ["control", "shift"] },
        "web:macos": { code: "KeyG", modifiers: ["control", "shift"] },
        "web:windows": { code: "KeyG", modifiers: ["control", "shift"] },
      },
      regions: ["page", "editable", "terminal"],
      modals: [],
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element);
        if (target === undefined) {
          return { status: "blocked", reason: t("shortcut.noSession") };
        }
        return {
          status: "handled",
          run: () => { ctx.sidebarRight.openTabFromTarget(GIT_LOG_KIND, target); },
        };
      },
    }), "git-log: shortcut");
  });
}

Object.assign(exports, { inject, apply });
