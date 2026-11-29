import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ALL_REFS_SENTINEL,
  buildSessionFileAddress,
  computeCommitGraph,
  parseDecorations,
  parseUnifiedDiff,
} from "../src/shared/protocol.js";
import {
  buildGitEnv,
  buildWorkspaceSnapshot,
  getCommitDetail,
  getCommits,
  getFileDiff,
  getOverview,
  getWorkspaceChanges,
  isSafeRefSyntax,
  isValidCommitHash,
  normalizeWorkspaceStatusError,
  iterateStatusEntries,
  parseStatusSummary,
  validateWorkspaceStatusResult,
} from "../src/host/git.js";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix = "dsh-git-log-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function gitSync(cwd, args, envExtra = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: envExtra.GIT_AUTHOR_NAME ?? "Alice Developer",
      GIT_AUTHOR_EMAIL: envExtra.GIT_AUTHOR_EMAIL ?? "alice@example.com",
      GIT_COMMITTER_NAME: envExtra.GIT_COMMITTER_NAME ?? "Alice Developer",
      GIT_COMMITTER_EMAIL: envExtra.GIT_COMMITTER_EMAIL ?? "alice@example.com",
      GIT_AUTHOR_DATE: envExtra.GIT_AUTHOR_DATE ?? "2026-10-01T10:00:00Z",
      GIT_COMMITTER_DATE: envExtra.GIT_COMMITTER_DATE ?? "2026-10-01T10:00:00Z",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0",
      LC_ALL: "C",
    },
  }).trim();
}

test("pure protocol parsers handle decorations, file addresses, diffs and graph lanes", () => {
  const decs = parseDecorations("HEAD -> main, tag: v1.2.0, origin/main, feat/ui", ["origin"]);
  assert.deepEqual(
    decs.map((d) => [d.kind, d.label]),
    [
      ["head", "main"],
      ["tag", "v1.2.0"],
      ["remote", "origin/main"],
      ["branch", "feat/ui"],
    ],
  );

  assert.equal(
    buildSessionFileAddress("sess-1", "src/测试 file.js"),
    "dsh-resource://file/session/sess-1/src/%E6%B5%8B%E8%AF%95%20file.js",
  );

  const patch = [
    "diff --git a/a.txt b/a.txt",
    "index 111..222 100644",
    "--- a/a.txt",
    "+++ b/a.txt",
    "@@ -1,3 +1,3 @@",
    " keep",
    "-old",
    "+new",
    " tail",
    "\\ No newline at end of file",
  ].join("\n");
  const lines = parseUnifiedDiff(patch);
  assert.equal(lines.find((l) => l.type === "del")?.oldLine, 2);
  assert.equal(lines.find((l) => l.type === "add")?.newLine, 2);
  assert.equal(lines[lines.length - 1].type, "meta");

  // DAG: merge commit c4 (parents c2, c3) -> c3 forked off c1 -> c2 -> c1
  const graph = computeCommitGraph([
    { hash: "c4", parents: ["c2", "c3"] },
    { hash: "c3", parents: ["c1"] },
    { hash: "c2", parents: ["c1"] },
    { hash: "c1", parents: [] },
  ]);
  assert.equal(graph.maxLanes, 2);
  assert.equal(graph.rows[0].isMerge, true);
  assert.equal(graph.rows[0].outEdges.length, 2);
  assert.equal(graph.rows[2].outEdges[0].toCol, 1);
  assert.equal(graph.rows[3].isRoot, true);
  assert.equal(graph.rows[3].inEdges.length, 1);
});

test("input validators and status summary handle invalid inputs safely", () => {
  assert.equal(isValidCommitHash("deadbeef"), true);
  assert.equal(isValidCommitHash("abc"), false);
  assert.equal(isValidCommitHash("--version"), false);

  assert.equal(isSafeRefSyntax("main"), true);
  assert.equal(isSafeRefSyntax("feat/sub-branch"), true);
  assert.equal(isSafeRefSyntax("-n"), false);
  assert.equal(isSafeRefSyntax("a..b"), false);
  assert.equal(isSafeRefSyntax("branch@{0}"), false);
  assert.equal(isSafeRefSyntax("a\nb"), false);

  const ignoredSummary = parseStatusSummary("!! ignored/\0");
  assert.deepEqual(ignoredSummary, {
    dirty: false,
    staged: 0,
    modified: 0,
    untracked: 0,
    conflicted: 0,
    total: 0,
  });

  const summary = parseStatusSummary("M  staged.js\0 M unstaged.js\0?? new.txt\0R  old.txt\0new.txt\0!! ignored/\0");
  assert.deepEqual(summary, {
    dirty: true,
    staged: 2,
    modified: 1,
    untracked: 1,
    conflicted: 0,
    total: 4,
  });
});

test("status entries preserve special paths and rename pairing while filtering semantics stay consistent", () => {
  const specialPath = "odd name\n\\snow 中文.txt";
  const raw = [
    `M  ${specialPath}\0`,
    " M unstaged.txt\0",
    "?? untracked.txt\0",
    "R  renamed-new.txt\0renamed-old.txt\0",
    "C  copied-new.txt\0copied-old.txt\0",
    "T  type.txt\0",
    "DD dd.txt\0",
    "AU au.txt\0",
    "UD ud.txt\0",
    "UA ua.txt\0",
    "DU du.txt\0",
    "AA aa.txt\0",
    "UU uu.txt\0",
  ].join("");
  const entries = Array.from(iterateStatusEntries(raw));
  assert.equal(entries.length, 13);
  assert.equal(entries[0].path, specialPath);
  assert.deepEqual(entries[3], {
    indexStatus: "R",
    workTreeStatus: " ",
    path: "renamed-new.txt",
    oldPath: "renamed-old.txt",
    conflicted: false,
    untracked: false,
  });
  assert.equal(entries[4].oldPath, "copied-old.txt");
  assert.equal(entries.filter((entry) => entry.conflicted).length, 7);

  const summary = parseStatusSummary(raw);
  assert.deepEqual(summary, {
    dirty: true,
    staged: 4,
    modified: 1,
    untracked: 1,
    conflicted: 7,
    total: 13,
  });
});

test("workspace status failures retain structured timeout, metadata, missing-git and git errors", () => {
  const base = { timedOut: false, enoent: false, exitCode: 0, stderr: "" };
  assert.throws(
    () => validateWorkspaceStatusResult({ ...base, timedOut: true, exitCode: null }),
    (err) => err.status === 504 && err.code === "timeout",
  );
  assert.throws(
    () => validateWorkspaceStatusResult({ ...base, enoent: true, exitCode: null }),
    (err) => err.status === 500 && err.code === "git-missing",
  );
  assert.throws(
    () => validateWorkspaceStatusResult({ ...base, exitCode: 128, stderr: "status broke\n" }),
    (err) => err.status === 500 && err.code === "git-error" && err.message === "git status failed." && !err.message.includes("status broke"),
  );
  assert.doesNotThrow(() => validateWorkspaceStatusResult(base));

  const overflow = normalizeWorkspaceStatusError(new Error("git command output exceeded maximum buffer limit"));
  assert.equal(overflow.status, 413);
  assert.equal(overflow.code, "metadata-limit");
  const original = new Error("other failure");
  assert.equal(normalizeWorkspaceStatusError(original), original);
});

test("getOverview and getCommits handle no-workspace, missing dir, non-git, and unborn repo", async () => {
  assert.deepEqual(await getOverview(undefined), { ok: true, state: "no-workspace" });

  const nonExistent = join(tmpdir(), `missing-${Date.now()}-${Math.random()}`);
  assert.equal((await getOverview(nonExistent)).state, "dir-missing");

  const plainDir = makeTempDir("plain-");
  assert.equal((await getOverview(plainDir)).state, "not-git");

  await assert.rejects(() => getOverview("relative/path"), /absolute/);

  const unbornRepo = makeTempDir("unborn-");
  gitSync(unbornRepo, ["init", "-b", "main"]);
  const unbornOverview = await getOverview(unbornRepo);
  assert.equal(unbornOverview.state, "ready");
  assert.equal(unbornOverview.head.unborn, true);
  assert.equal(unbornOverview.head.branch, "main");

  const unbornLog = await getCommits(unbornRepo);
  assert.equal(unbornLog.unborn, true);
  assert.deepEqual(unbornLog.commits, []);

  writeFileSync(join(unbornRepo, "staged.txt"), "staged\n");
  gitSync(unbornRepo, ["add", "staged.txt"]);
  writeFileSync(join(unbornRepo, "untracked.txt"), "untracked\n");
  const unbornChanges = await getWorkspaceChanges(unbornRepo);
  assert.equal(unbornChanges.state, "ready");
  assert.deepEqual(unbornChanges.staged.files, [{ status: "A", path: "staged.txt", oldPath: null }]);
  assert.deepEqual(unbornChanges.untracked.files, [{ status: "?", path: "untracked.txt", kind: "file" }]);
});

test("real git repo: root commit, unicode paths, rename, merge, branches, tags, search, pagination, diff & truncation", async () => {
  const repo = makeTempDir("repo-");
  gitSync(repo, ["init", "-b", "main"]);

  // 1. Root commit with multi-line body & CJK file
  writeFileSync(join(repo, "hello.txt"), "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\n");
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "docs/中文说明.md"), "# 标题\n初始内容\n");
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "chore: initial commit", "-m", "Detailed body line 1\nBody line 2 with 'quotes' and \"double quotes\"."], {
    GIT_AUTHOR_DATE: "2026-10-01T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-10-01T10:00:00Z",
  });
  const c1 = gitSync(repo, ["rev-parse", "HEAD"]);

  // 2. Branch off main -> feature commit by Bob
  gitSync(repo, ["checkout", "-b", "feat/search-ui"]);
  writeFileSync(join(repo, "feature.txt"), "feature line 1\nfeature line 2\n");
  gitSync(repo, ["add", "feature.txt"]);
  gitSync(repo, ["commit", "-m", "feat: add search bar"], {
    GIT_AUTHOR_NAME: "Bob Reviewer",
    GIT_AUTHOR_EMAIL: "bob@example.com",
    GIT_COMMITTER_NAME: "Bob Reviewer",
    GIT_COMMITTER_EMAIL: "bob@example.com",
    GIT_AUTHOR_DATE: "2026-10-02T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-10-02T10:00:00Z",
  });
  const cFeat = gitSync(repo, ["rev-parse", "HEAD"]);

  // 3. Back to main -> rename + modify + binary asset
  gitSync(repo, ["checkout", "main"]);
  gitSync(repo, ["mv", "hello.txt", "greeting.txt"]);
  writeFileSync(join(repo, "greeting.txt"), "line 1\nline TWO\nline 3\nline 4\nline 5\nline 6\nline 7\n");
  writeFileSync(join(repo, "icon.bin"), Buffer.from([0, 1, 2, 3, 255, 0, 10]));
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "refactor: rename hello to greeting"], {
    GIT_AUTHOR_DATE: "2026-10-03T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-10-03T10:00:00Z",
  });
  const cRename = gitSync(repo, ["rev-parse", "HEAD"]);

  // 4. Merge feature branch & tag it
  gitSync(repo, ["merge", "--no-ff", "feat/search-ui", "-m", "merge: integrate feat/search-ui"], {
    GIT_AUTHOR_DATE: "2026-10-04T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-10-04T10:00:00Z",
  });
  const cMerge = gitSync(repo, ["rev-parse", "HEAD"]);
  gitSync(repo, ["tag", "v0.1.0", cMerge]);

  // 5. Large file commit to test diff truncation
  const bigLines = Array.from({ length: 400 }, (_, i) => `const row_${i} = "${"x".repeat(40)}";`).join("\n") + "\n";
  writeFileSync(join(repo, "big.js"), bigLines);
  gitSync(repo, ["add", "big.js"]);
  gitSync(repo, ["commit", "-m", "perf: large generated file"], {
    GIT_AUTHOR_DATE: "2026-10-05T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-10-05T10:00:00Z",
  });
  const cBig = gitSync(repo, ["rev-parse", "HEAD"]);

  // Make working tree dirty
  writeFileSync(join(repo, "untracked.tmp"), "dirty");

  // Overview checks
  const overview = await getOverview(repo);
  assert.equal(overview.state, "ready");
  assert.equal(overview.head.branch, "main");
  assert.equal(overview.head.detached, false);
  assert.equal(overview.status.dirty, true);
  assert.equal(overview.status.untracked, 1);
  assert.ok(overview.branches.some((b) => b.name === "main" && b.current));
  assert.ok(overview.branches.some((b) => b.name === "feat/search-ui"));
  assert.ok(overview.tags.some((t) => t.name === "v0.1.0"));

  // Pagination checks (total 5 commits reachable from HEAD)
  const page1 = await getCommits(repo, { limit: 2, skip: 0 });
  assert.equal(page1.commits.length, 2);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.commits[0].hash, cBig);
  assert.equal(page1.commits[1].hash, cMerge);
  assert.equal(page1.commits[1].isMerge, true);

  const page2 = await getCommits(repo, { limit: 2, skip: 2 });
  assert.equal(page2.commits.length, 2);
  assert.equal(page2.hasMore, true);

  const page3 = await getCommits(repo, { limit: 2, skip: 4 });
  assert.equal(page3.commits.length, 1);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.commits[0].hash, c1);

  // Branch filter (--all & feature branch)
  const allRes = await getCommits(repo, { ref: ALL_REFS_SENTINEL });
  assert.equal(allRes.commits.length, 5);
  const featOnly = await getCommits(repo, { ref: "feat/search-ui" });
  assert.equal(featOnly.commits.length, 2);
  assert.equal(featOnly.commits[0].hash, cFeat);

  // Ref injection rejected
  await assert.rejects(() => getCommits(repo, { ref: "--upload-pack=evil" }), { status: 400 });

  // Search scopes: all, message, author, path, hash prefix
  const searchMsg = await getCommits(repo, { query: "search bar", scope: "message" });
  assert.equal(searchMsg.commits.length, 1);
  assert.equal(searchMsg.commits[0].hash, cFeat);

  const searchAuthor = await getCommits(repo, { query: "Bob", scope: "author" });
  assert.equal(searchAuthor.commits.length, 1);
  assert.equal(searchAuthor.commits[0].hash, cFeat);

  const searchPath = await getCommits(repo, { query: "docs/中文说明.md", scope: "path" });
  assert.equal(searchPath.commits.length, 1);
  assert.equal(searchPath.commits[0].hash, c1);

  const searchAllByHash = await getCommits(repo, { query: cRename.slice(0, 8), scope: "all" });
  assert.equal(searchAllByHash.commits.length, 1);
  assert.equal(searchAllByHash.commits[0].hash, cRename);

  // Root commit detail (files populated!)
  const rootDetail = await getCommitDetail(repo, c1);
  assert.match(rootDetail.commit.body, /Detailed body line 1/);
  assert.ok(rootDetail.files.some((f) => f.path === "docs/中文说明.md" && f.status === "A"));

  // Rename + binary commit detail
  const renameDetail = await getCommitDetail(repo, cRename);
  const renamedFile = renameDetail.files.find((f) => f.path === "greeting.txt");
  assert.equal(renamedFile?.status, "R");
  assert.equal(renamedFile?.oldPath, "hello.txt");
  const binFile = renameDetail.files.find((f) => f.path === "icon.bin");
  assert.equal(binFile?.binary, true);

  // Merge commit detail
  const mergeDetail = await getCommitDetail(repo, cMerge);
  assert.equal(mergeDetail.commit.isMerge, true);
  assert.ok(mergeDetail.files.some((f) => f.path === "feature.txt"));

  // File diff text, binary, and size truncation
  const textDiff = await getFileDiff(repo, cRename, "greeting.txt", { oldPath: "hello.txt" });
  assert.equal(textDiff.binary, false);
  assert.equal(textDiff.truncated, false);
  assert.ok(textDiff.lines.some((l) => l.type === "del" && l.text === "line 2"));
  assert.ok(textDiff.lines.some((l) => l.type === "add" && l.text === "line TWO"));

  const binDiff = await getFileDiff(repo, cRename, "icon.bin");
  assert.equal(binDiff.binary, true);

  const truncDiff = await getFileDiff(repo, cBig, "big.js", { maxDiffBytes: 1200 });
  assert.equal(truncDiff.truncated, true);
  assert.ok(Buffer.byteLength(truncDiff.patch, "utf8") <= 1200);
});

test("workspace entries preserve all Git status records while legacy groups stay compatible", async () => {
  const repo = makeTempDir("workspace-changes-");
  gitSync(repo, ["init", "-b", "main"]);
  const initialFiles = {
    ".gitignore": "ignored.tmp\n",
    "modify.txt": "before\n",
    "delete.txt": "delete\n",
    "rename-old.txt": "rename\n",
    "both.txt": "base\n",
    "unstaged.txt": "base\n",
    "type.txt": "type\n",
  };
  for (const [name, content] of Object.entries(initialFiles)) {
    writeFileSync(join(repo, name), content);
  }
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "initial"]);

  writeFileSync(join(repo, "modify.txt"), "staged modification\n");
  gitSync(repo, ["add", "modify.txt"]);
  gitSync(repo, ["rm", "delete.txt"]);
  gitSync(repo, ["mv", "rename-old.txt", "rename-new.txt"]);
  writeFileSync(join(repo, "rename-new.txt"), "unstaged rename edit\n");

  writeFileSync(join(repo, "both.txt"), "staged version\n");
  gitSync(repo, ["add", "both.txt"]);
  writeFileSync(join(repo, "both.txt"), "unstaged version\n");
  writeFileSync(join(repo, "am-new.txt"), "staged addition\n");
  gitSync(repo, ["add", "am-new.txt"]);
  writeFileSync(join(repo, "am-new.txt"), "later unstaged edit\n");

  writeFileSync(join(repo, "unstaged.txt"), "unstaged only\n");
  writeFileSync(join(repo, "ita.txt"), "intent to add\n");
  gitSync(repo, ["add", "-N", "ita.txt"]);

  if (process.platform !== "win32") {
    rmSync(join(repo, "type.txt"));
    symlinkSync("modify.txt", join(repo, "type.txt"));
    gitSync(repo, ["add", "type.txt"]);
  }

  const sub = makeTempDir("workspace-submodule-");
  gitSync(sub, ["init", "-b", "main"]);
  writeFileSync(join(sub, "sub.txt"), "sub\n");
  gitSync(sub, ["add", "."]);
  gitSync(sub, ["commit", "-m", "sub initial"]);
  gitSync(repo, ["-c", "protocol.file.allow=always", "submodule", "add", sub, "vendor/sub"]);

  writeFileSync(join(repo, "untracked.txt"), "untracked\n");
  mkdirSync(join(repo, "nested/dir"), { recursive: true });
  writeFileSync(join(repo, "nested/dir/中文.txt"), "nested\n");
  writeFileSync(join(repo, "ignored.tmp"), "ignored\n");
  writeFileSync(join(repo, "info-excluded.tmp"), "ignored by info exclude\n");
  appendFileSync(join(repo, ".git/info/exclude"), "info-excluded.tmp\n");
  const specialPath = process.platform === "win32" ? "odd name 中文.txt" : "odd name\n\\snow 中文.txt";
  writeFileSync(join(repo, specialPath), "special\n");

  const nestedRepo = join(repo, "nested-repo");
  mkdirSync(nestedRepo);
  gitSync(nestedRepo, ["init", "-b", "main"]);
  writeFileSync(join(nestedRepo, "inner.txt"), "inner\n");

  const changes = await getWorkspaceChanges(repo);
  assert.equal(changes.state, "ready");
  const stagedByPath = new Map(changes.staged.files.map((file) => [file.path, file]));
  assert.equal(stagedByPath.get("modify.txt")?.status, "M");
  assert.equal(stagedByPath.get("delete.txt")?.status, "D");
  assert.deepEqual(stagedByPath.get("rename-new.txt"), {
    status: "R",
    path: "rename-new.txt",
    oldPath: "rename-old.txt",
  });
  assert.equal(stagedByPath.get("both.txt")?.status, "M");
  assert.equal(stagedByPath.get("am-new.txt")?.status, "A");
  assert.equal(stagedByPath.get("vendor/sub")?.status, "A");
  if (process.platform !== "win32") assert.equal(stagedByPath.get("type.txt")?.status, "T");

  assert.equal(changes.entries.totalFiles, changes.entries.files.length);
  const entriesByKey = new Map(changes.entries.files.map((file) => [`${file.xy}:${file.path}`, file]));
  assert.deepEqual(entriesByKey.get("AM:am-new.txt"), {
    xy: "AM",
    path: "am-new.txt",
    oldPath: null,
    kind: "file",
  });
  assert.deepEqual(entriesByKey.get("MM:both.txt"), {
    xy: "MM",
    path: "both.txt",
    oldPath: null,
    kind: "file",
  });
  assert.deepEqual(entriesByKey.get("RM:rename-new.txt"), {
    xy: "RM",
    path: "rename-new.txt",
    oldPath: "rename-old.txt",
    kind: "file",
  });
  assert.deepEqual(entriesByKey.get(" A:ita.txt"), {
    xy: " A",
    path: "ita.txt",
    oldPath: null,
    kind: "file",
  });
  assert.deepEqual(entriesByKey.get(" M:unstaged.txt"), {
    xy: " M",
    path: "unstaged.txt",
    oldPath: null,
    kind: "file",
  });
  assert.ok(changes.entries.files.every((file) => file.xy !== "!!"));

  const untrackedPaths = changes.untracked.files.map((file) => file.path);
  assert.ok(untrackedPaths.includes("untracked.txt"));
  assert.ok(untrackedPaths.includes("nested/dir/中文.txt"));
  assert.ok(untrackedPaths.includes(specialPath));
  assert.ok(!untrackedPaths.includes("ignored.tmp"));
  assert.ok(!untrackedPaths.includes("info-excluded.tmp"));
  assert.ok(!untrackedPaths.includes("ita.txt"));
  assert.ok(!stagedByPath.has("unstaged.txt"));
  assert.ok(!stagedByPath.has("ita.txt"));
  assert.deepEqual(
    changes.untracked.files.find((file) => file.path === "nested-repo/"),
    { status: "?", path: "nested-repo/", kind: "directory" },
  );
  assert.ok(!untrackedPaths.includes("nested-repo/inner.txt"));
});

test("workspace entries retain active conflicts, resolved states, and clean snapshots", async () => {
  const repo = makeTempDir("workspace-conflict-");
  gitSync(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "conflict.txt"), "base\n");
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "base"]);

  gitSync(repo, ["checkout", "-b", "other"]);
  writeFileSync(join(repo, "conflict.txt"), "other\n");
  gitSync(repo, ["commit", "-am", "other"]);
  gitSync(repo, ["checkout", "main"]);
  writeFileSync(join(repo, "conflict.txt"), "main\n");
  gitSync(repo, ["commit", "-am", "main"]);
  assert.throws(() => gitSync(repo, ["merge", "other"]));

  const conflicted = await getWorkspaceChanges(repo);
  assert.equal(conflicted.staged.files.some((file) => file.path === "conflict.txt"), false);
  assert.equal(conflicted.untracked.files.some((file) => file.path === "conflict.txt"), false);
  assert.deepEqual(conflicted.entries.files, [{
    xy: "UU",
    path: "conflict.txt",
    oldPath: null,
    kind: "file",
  }]);

  writeFileSync(join(repo, "conflict.txt"), "resolved\n");
  gitSync(repo, ["add", "conflict.txt"]);
  const resolved = await getWorkspaceChanges(repo);
  assert.deepEqual(resolved.staged.files, [{ status: "M", path: "conflict.txt", oldPath: null }]);
  assert.deepEqual(resolved.entries.files, [{
    xy: "M ",
    path: "conflict.txt",
    oldPath: null,
    kind: "file",
  }]);

  gitSync(repo, ["commit", "-m", "resolved"]);
  const clean = await getWorkspaceChanges(repo);
  assert.deepEqual(clean.entries, {
    files: [],
    totalFiles: 0,
    truncated: false,
    counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0 },
  });
  assert.deepEqual(clean.staged.files, []);
  assert.deepEqual(clean.untracked.files, []);
});

test("workspace entries cap the flat list globally while legacy groups retain their caps", async () => {
  const repo = makeTempDir("workspace-cap-");
  gitSync(repo, ["init", "-b", "main"]);
  for (let i = 0; i < 501; i += 1) {
    writeFileSync(join(repo, `staged-${String(i).padStart(3, "0")}.txt`), "s\n");
  }
  gitSync(repo, ["add", "."]);
  for (let i = 0; i < 501; i += 1) {
    writeFileSync(join(repo, `untracked-${String(i).padStart(3, "0")}.txt`), "u\n");
  }

  const changes = await getWorkspaceChanges(repo);
  assert.equal(changes.entries.files.length, 500);
  assert.equal(changes.entries.totalFiles, 1002);
  assert.equal(changes.entries.truncated, true);
  assert.equal(changes.staged.files.length, 500);
  assert.equal(changes.staged.totalFiles, 501);
  assert.equal(changes.staged.truncated, true);
  assert.equal(changes.untracked.files.length, 500);
  assert.equal(changes.untracked.totalFiles, 501);
  assert.equal(changes.untracked.truncated, true);
});

test("workspace snapshot counts all records and prioritizes conflicts and staged entries", () => {
  const allConflicts = Array.from({ length: 501 }, (_, i) => `UU conflict-${i}.txt\0`).join("");
  const cappedConflicts = buildWorkspaceSnapshot(allConflicts);
  assert.equal(cappedConflicts.entries.totalFiles, 501);
  assert.equal(cappedConflicts.entries.files.length, 500);
  assert.equal(cappedConflicts.entries.priorityFiles.length, 500);
  assert.equal(cappedConflicts.entries.truncated, true);
  assert.deepEqual(cappedConflicts.entries.counts, {
    conflict: 501,
    staged: 0,
    unstaged: 0,
    untracked: 0,
  });

  const fullConflictWindow = Array.from({ length: 500 }, (_, i) => `UU conflict-${i}.txt\0`).join("");
  const displacedStaged = buildWorkspaceSnapshot(`${fullConflictWindow}M  staged.txt\0`);
  assert.equal(displacedStaged.entries.files.length, 500);
  assert.equal(displacedStaged.entries.priorityFiles.length, 500);
  assert.equal(displacedStaged.entries.files.some((file) => file.path === "staged.txt"), false);
  assert.equal(displacedStaged.entries.priorityFiles.some((file) => file.path === "staged.txt"), false);
  assert.deepEqual(displacedStaged.entries.counts, {
    conflict: 500,
    staged: 1,
    unstaged: 0,
    untracked: 0,
  });

  const untrackedFiles = Array.from({ length: 500 }, (_, i) => `?? untracked-${i}.txt\0`).join("");
  const stagedAfterUntracked = buildWorkspaceSnapshot(`${untrackedFiles}M  staged.txt\0`);
  assert.equal(stagedAfterUntracked.entries.files.some((file) => file.path === "staged.txt"), false);
  assert.ok(stagedAfterUntracked.entries.priorityFiles.some((file) => file.path === "staged.txt"));
  assert.equal(stagedAfterUntracked.entries.priorityFiles.at(-1).path, "staged.txt");
  assert.equal(stagedAfterUntracked.entries.priorityFiles.length, 500);
  assert.deepEqual(stagedAfterUntracked.entries.counts, {
    conflict: 0,
    staged: 1,
    unstaged: 0,
    untracked: 500,
  });
});

test("workspace entries keep distinct records even when paths repeat", async () => {
  const repo = makeTempDir("workspace-duplicate-path-");
  gitSync(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "same.txt"), "base\n");
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "initial"]);
  gitSync(repo, ["rm", "same.txt"]);
  writeFileSync(join(repo, "same.txt"), "new untracked\n");

  const changes = await getWorkspaceChanges(repo);
  const samePathEntries = changes.entries.files.filter((file) => file.path === "same.txt");
  assert.equal(samePathEntries.length, 2);
  assert.deepEqual(new Set(samePathEntries.map((file) => file.xy)), new Set(["D ", "??"]));
  assert.equal(changes.entries.totalFiles, 2);
});

test("overview and workspace status ignore submodule-internal dirt consistently", async () => {
  const sub = makeTempDir("workspace-submodule-source-");
  gitSync(sub, ["init", "-b", "main"]);
  writeFileSync(join(sub, "sub.txt"), "clean\n");
  gitSync(sub, ["add", "."]);
  gitSync(sub, ["commit", "-m", "sub initial"]);

  const repo = makeTempDir("workspace-submodule-parent-");
  gitSync(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "root.txt"), "root\n");
  gitSync(repo, ["add", "."]);
  gitSync(repo, ["commit", "-m", "parent initial"]);
  gitSync(repo, ["-c", "protocol.file.allow=always", "submodule", "add", sub, "vendor/sub"]);
  gitSync(repo, ["commit", "-am", "add submodule"]);

  writeFileSync(join(repo, "vendor/sub/sub.txt"), "dirty\n");
  assert.match(gitSync(repo, ["status", "--porcelain"]), /vendor\/sub/);

  const overview = await getOverview(repo);
  assert.equal(overview.state, "ready");
  assert.equal(overview.status.dirty, false);
  assert.equal(overview.status.total, 0);

  const changes = await getWorkspaceChanges(repo);
  assert.equal(changes.entries.totalFiles, 0);
  assert.deepEqual(changes.entries.files, []);
});

test("buildGitEnv preserves Windows runtime vars, scrubs secrets/overrides, and isolates git flags", () => {
  const winEnv = buildGitEnv({
    Path: "C:\\Program Files\\Git\\cmd;C:\\Windows\\System32",
    SystemRoot: "C:\\Windows",
    WINDIR: "C:\\Windows",
    TEMP: "C:\\Users\\alice\\AppData\\Local\\Temp",
    TMP: "C:\\Users\\alice\\AppData\\Local\\Temp",
    USERPROFILE: "C:\\Users\\alice",
    COMSPEC: "C:\\Windows\\System32\\cmd.exe",
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    DEEPSEEK_API_KEY: "sk-secret",
    GITHUB_TOKEN: "ghp_secret",
    DB_PASSWORD: "pw",
    CLIENT_SECRET: "sec",
    DSH_AUTH_TOKEN: "dsh-tok",
    dsh_home: "C:\\Users\\alice\\.dsh",
    GIT_EXTERNAL_DIFF: "evil.bat",
    GIT_CONFIG_PARAMETERS: "'core.fsmonitor=evil.bat'",
    GIT_CONFIG_COUNT: "99",
    GIT_DIR: "C:\\other\\.git",
    PAGER: "less",
    EDITOR: "notepad.exe",
    NODE_OPTIONS: "--require=evil.js",
  }, "win32");

  assert.equal(winEnv.Path, "C:\\Program Files\\Git\\cmd;C:\\Windows\\System32");
  assert.equal(Object.hasOwn(winEnv, "PATH"), false);
  assert.equal(winEnv.SystemRoot, "C:\\Windows");
  assert.equal(winEnv.WINDIR, "C:\\Windows");
  assert.equal(winEnv.TEMP, "C:\\Users\\alice\\AppData\\Local\\Temp");
  assert.equal(winEnv.TMP, "C:\\Users\\alice\\AppData\\Local\\Temp");
  assert.equal(winEnv.USERPROFILE, "C:\\Users\\alice");
  assert.equal(winEnv.COMSPEC, "C:\\Windows\\System32\\cmd.exe");
  assert.equal(winEnv.PATHEXT, ".COM;.EXE;.BAT;.CMD");
  assert.equal(winEnv.HOME, undefined);
  assert.equal(winEnv.TMPDIR, undefined);

  for (const dropped of [
    "DEEPSEEK_API_KEY",
    "GITHUB_TOKEN",
    "DB_PASSWORD",
    "CLIENT_SECRET",
    "DSH_AUTH_TOKEN",
    "dsh_home",
    "GIT_EXTERNAL_DIFF",
    "GIT_CONFIG_PARAMETERS",
    "GIT_DIR",
    "PAGER",
    "EDITOR",
    "NODE_OPTIONS",
  ]) {
    assert.equal(Object.hasOwn(winEnv, dropped), false, `${dropped} must be scrubbed`);
  }

  assert.equal(winEnv.GIT_CONFIG_COUNT, "0");
  assert.equal(winEnv.GIT_TERMINAL_PROMPT, "0");
  assert.equal(winEnv.GIT_OPTIONAL_LOCKS, "0");
  assert.equal(winEnv.LC_ALL, "C");

  const posixFallback = buildGitEnv({
    LD_PRELOAD: "/tmp/hook.so",
    DYLD_INSERT_LIBRARIES: "/tmp/hook.dylib",
    SSH_ASKPASS: "/tmp/ask.sh",
    LANG: "zh_CN.UTF-8",
  }, "linux");
  assert.equal(posixFallback.PATH, "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin");
  assert.equal(posixFallback.HOME, "");
  assert.equal(posixFallback.TMPDIR, "");
  assert.equal(posixFallback.LANG, "zh_CN.UTF-8");
  assert.equal(posixFallback.LD_PRELOAD, undefined);
  assert.equal(posixFallback.DYLD_INSERT_LIBRARIES, undefined);
  assert.equal(posixFallback.SSH_ASKPASS, undefined);
});
