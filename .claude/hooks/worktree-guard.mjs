#!/usr/bin/env node
// Хук Claude Code (PreToolUse, Bash): не даёт удалить рабочую копию (git worktree remove / rm -rf папки worktree),
// если в ней есть незакоммиченные изменения или коммиты, которых нет на GitHub (урок 9: «потерянная спецификация»).
// Выход 2 = остановить команду и показать причину Claude; выход 0 = можно.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

let input = {};
try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); }
const cmd = String(input?.tool_input?.command ?? "");

const git = (cwd, ...args) => {
  try { return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  catch { return null; }
};

// какие папки пытаются удалить
const targets = [];
for (const m of cmd.matchAll(/git\s+(?:-C\s+\S+\s+)?worktree\s+remove\s+(?:(?:-f|--force)\s+)*("[^"]+"|'[^']+'|\S+)/g)) targets.push(m[1]);
for (const m of cmd.matchAll(/\brm\s+(?:-[a-zA-Z]+\s+)+("[^"]+"|'[^']+'|\S+)/g)) targets.push(m[1]);

// сюда попадают только настоящие worktree проекта (не основная папка и не произвольные пути)
const root = git(process.cwd(), "rev-parse", "--show-toplevel");
const list = root ? (git(root, "worktree", "list", "--porcelain") ?? "") : "";
const worktrees = list.split("\n").filter((l) => l.startsWith("worktree ")).map((l) => path.resolve(l.slice(9)));
const main = worktrees[0];

const problems = [];
for (const raw of targets) {
  const t = path.resolve(raw.replace(/^["']|["']$/g, ""));
  const wt = worktrees.find((w) => w !== main && (t === w || t.startsWith(w + path.sep)));
  if (!wt || !existsSync(wt)) continue;
  const dirty = git(wt, "status", "--porcelain");
  if (dirty) problems.push(`${wt}: есть несохранённые изменения:\n${dirty.split("\n").slice(0, 8).join("\n")}`);
  const upstream = git(wt, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}");
  const unpushed = upstream ? git(wt, "log", "--oneline", `${upstream}..HEAD`) : git(wt, "log", "--oneline", "HEAD", "--not", "--remotes");
  if (unpushed) problems.push(`${wt}: есть коммиты, которых нет на GitHub:\n${unpushed.split("\n").slice(0, 8).join("\n")}`);
}

if (problems.length) {
  console.error("ОСТАНОВЛЕНО хуком worktree-guard: удаление может потерять работу.\n\n" + problems.join("\n\n") +
    "\n\nСначала закоммитьте и отправьте (git add <файлы>; git commit; git push) или явно решите отказаться от изменений.");
  process.exit(2);
}
process.exit(0);
