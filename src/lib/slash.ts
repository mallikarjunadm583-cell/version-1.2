/**
 * Slash commands for the GitHub Repository Plugin.
 *
 *   /repo                 open the GitHub Repository Library
 *   /repo list            show saved repositories
 *   /repo add URL         clone + save a repository
 *   /repo update NAME     git pull a saved repository
 *   /repo remove NAME     delete a saved repository (asks first)
 *   /repo open NAME       select a saved repository
 *   /Name                 shortcut for "/repo open Name" (saved repositories only)
 *
 * Only messages that are EXACTLY one of these forms are treated as commands, so
 * ordinary chat (including text that merely contains a slash) is never intercepted.
 * Commands never clone anything except the explicit `/repo add URL`.
 */
import { addMessage } from "./runtime";
import { OFFLINE_HELP, addRepo, getRepoState, openPanel, refreshRepos, removeRepo, resolveRepo, selectRepo, showToast, updateRepo, type Repo } from "./repos";

const REPO_CMD = /^\/repo(?:\s+(.*))?$/i;
const SHORTCUT = /^\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;

export const NOT_FOUND = "Repository not found. Add it through the GitHub Repository Library.";

export function isSlashCommand(text: string): boolean {
  const t = text.trim();
  return REPO_CMD.test(t) || SHORTCUT.test(t);
}

const say = (content: string, error = false) => addMessage({ role: "assistant", content, local: true, error: error || undefined });

function statusLabel(r: Repo) {
  return { ready: "Ready", cloning: "Cloning…", updating: "Updating…", missing: "Missing on disk", error: "Error" }[r.status];
}

function ambiguity(ref: string, matches: Repo[]) {
  return `More than one saved repository is called **${ref}**. Be specific, e.g. \`/repo open ${matches[0].owner}/${matches[0].name}\`:\n\n${matches.map((m) => `- ${m.owner}/${m.name}`).join("\n")}`;
}

async function ensureLoaded(): Promise<boolean> {
  const s = getRepoState();
  if (s.loaded && s.backend === "online") return true;
  return refreshRepos();
}

function find(ref: string): Repo | null {
  const r = resolveRepo(ref);
  if ("repo" in r) return r.repo;
  if (r.error === "ambiguous") say(ambiguity(ref, r.matches), true);
  else say(NOT_FOUND, true);
  return null;
}

export async function runSlashCommand(raw: string): Promise<void> {
  const text = raw.trim();
  addMessage({ role: "user", content: text, local: true, channel: "app" });

  const online = await ensureLoaded();
  const cmd = REPO_CMD.exec(text);

  /* /repo … */
  if (cmd) {
    const rest = (cmd[1] ?? "").trim();
    const [sub = "", ...argv] = rest.split(/\s+/).filter(Boolean);
    const arg = argv.join(" ");
    const verb = sub.toLowerCase();

    if (!verb) {
      openPanel();
      say("Opened the **GitHub Repository Library** on the right.");
      return;
    }
    if (!["list", "add", "update", "remove", "open"].includes(verb)) {
      say(`Unknown repo command **${sub}**. Try \`/repo list\`, \`/repo add URL\`, \`/repo update NAME\`, \`/repo remove NAME\` or \`/repo open NAME\`.`, true);
      return;
    }
    if (!online) {
      say(OFFLINE_HELP, true);
      return;
    }

    if (verb === "list") {
      const repos = getRepoState().repos;
      if (!repos.length) {
        say("No repositories saved yet. Add one with `/repo add https://github.com/username/repository`, or open the library with `/repo`.");
        return;
      }
      const active = getRepoState().active;
      const lines = repos.map((r) => `- **${r.name}** · by ${r.owner} · \`${r.localPath}\` · ${statusLabel(r)}${r.id === active ? " · ✅ active" : ""}`);
      say(`**Saved repositories (${repos.length})**\n\n${lines.join("\n")}\n\nType \`/${repos[0].name}\` to make a repository active.`);
      return;
    }

    if (verb === "add") {
      if (!arg) {
        say("Usage: `/repo add https://github.com/username/repository`", true);
        return;
      }
      say(`Adding **${arg}**… cloning can take a moment for large repositories.`);
      const r = await addRepo(arg);
      say(r.ok ? `${r.existed ? "ℹ️ " : "✅ "}${r.message}${r.repo ? `\n\nSelect it with \`/${r.repo.name}\`.` : ""}` : `❌ ${r.message}`, !r.ok);
      return;
    }

    if (!arg) {
      say(`Usage: \`/repo ${verb} NAME\``, true);
      return;
    }
    const repo = find(arg);
    if (!repo) return;

    if (verb === "open") {
      const r = await selectRepo(repo.id);
      say(r.ok ? `Active repository: **${repo.name}**\n\n\`${repo.localPath}\`` : `❌ ${r.message}`, !r.ok);
      return;
    }
    if (verb === "update") {
      say(`Updating **${repo.name}** (git pull)…`);
      const r = await updateRepo(repo.id);
      say(r.ok ? `✅ ${r.message}` : `❌ ${r.message}`, !r.ok);
      return;
    }
    if (verb === "remove") {
      if (!window.confirm(`Delete the local copy of "${repo.name}" (${repo.localPath}) from this computer and remove it from your library? This cannot be undone.`)) {
        say("Removal cancelled. Nothing was deleted.");
        return;
      }
      const r = await removeRepo(repo.id);
      say(r.ok ? `🗑️ ${r.message}` : `❌ ${r.message}`, !r.ok);
      return;
    }
    return;
  }

  /* /Name shortcut – saved repositories only, never clones */
  const name = SHORTCUT.exec(text)![1];
  if (!online) {
    say(OFFLINE_HELP, true);
    return;
  }
  const res = resolveRepo(name);
  if ("repo" in res) {
    const r = await selectRepo(res.repo.id);
    say(r.ok ? `Active repository: **${res.repo.name}**\n\n\`${res.repo.localPath}\`` : `❌ ${r.message}`, !r.ok);
    return;
  }
  if (res.error === "ambiguous") {
    say(ambiguity(name, res.matches), true);
    return;
  }
  showToast(NOT_FOUND, "error");
  say(NOT_FOUND, true);
}
