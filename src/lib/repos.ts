/**
 * GitHub Repository Plugin – client store.
 *
 * The browser can't run git or touch the filesystem, so every operation goes to the
 * local backend in /server (see server/index.mjs). The registry itself lives on disk
 * (./repositories/.registry.json) and is the single source of truth; this module only
 * mirrors it for the UI.
 */
import { useSyncExternalStore } from "react";

export type RepoStatus = "ready" | "cloning" | "updating" | "missing" | "error";

export interface Repo {
  id: string; // "owner/name", lower-cased
  name: string;
  owner: string;
  url: string;
  dir: string;
  localPath: string; // e.g. ./repositories/OpenHands
  absolutePath: string;
  addedAt: number;
  updatedAt: number;
  lastCommitAt: number | null;
  branch: string | null;
  commit: string | null;
  status: RepoStatus;
  error: string | null;
}

export type BackendState = "unknown" | "online" | "offline";

interface RepoState {
  repos: Repo[];
  active: string | null;
  reposDir: string;
  backend: BackendState;
  loaded: boolean;
  refreshing: boolean;
  adding: boolean;
  /** per-repository operations started from this tab */
  working: Record<string, "updating" | "removing" | "selecting">;
  panelOpen: boolean;
  toast: { id: number; text: string; kind: "ok" | "error" | "info" } | null;
}

let state: RepoState = {
  repos: [],
  active: null,
  reposDir: "./repositories",
  backend: "unknown",
  loaded: false,
  refreshing: false,
  adding: false,
  working: {},
  panelOpen: false,
  toast: null,
};

const listeners = new Set<() => void>();
const set = (patch: Partial<RepoState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
export const getRepoState = () => state;
export function useRepos(): RepoState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getRepoState,
    getRepoState,
  );
}

/* ------------------------------------------------------------------ transport */

const ENV_BASE = (import.meta.env?.VITE_REPO_API as string | undefined) ?? "";
const CANDIDATES = Array.from(new Set([ENV_BASE, "", "http://127.0.0.1:4177", "http://localhost:4177"]));
let workingBase: string | null = null;

export const OFFLINE_HELP = "The repository backend isn't running. Start it with `node server/index.mjs` (after `npm run build` it also serves this app), then try again.";

class ApiError extends Error {
  constructor(
    message: string,
    public offline = false,
  ) {
    super(message);
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const bases = workingBase !== null ? [workingBase] : CANDIDATES;
  for (const base of bases) {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      continue; // unreachable – try the next candidate
    }
    const isJson = (res.headers.get("content-type") || "").includes("application/json");
    if (!isJson) continue; // e.g. a static host or the Vite dev server answering with index.html
    workingBase = base;
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status}).`);
    return data;
  }
  workingBase = null;
  throw new ApiError(OFFLINE_HELP, true);
}

/* ---------------------------------------------------------------------- reads */

interface ListResponse {
  repos: Repo[];
  active: string | null;
  reposDir: string;
}

export async function refreshRepos(): Promise<boolean> {
  set({ refreshing: true });
  try {
    const data = await api<ListResponse>("/api/repos");
    set({ repos: data.repos, active: data.active, reposDir: data.reposDir, backend: "online", loaded: true, refreshing: false });
    return true;
  } catch (e) {
    set({ backend: e instanceof ApiError && e.offline ? "offline" : getRepoState().backend, loaded: true, refreshing: false });
    return false;
  }
}

export const activeRepo = (): Repo | null => state.repos.find((r) => r.id === state.active) ?? null;

export type Resolved = { repo: Repo } | { error: "none" | "ambiguous"; matches: Repo[] };

/** Resolve "OpenHands", "openhands", "All-Hands-AI/OpenHands" or a folder name to a saved repository. */
export function resolveRepo(ref: string): Resolved {
  const q = ref.trim().replace(/^\/+/, "").toLowerCase();
  if (!q) return { error: "none", matches: [] };
  const all = state.repos;
  const byId = all.find((r) => r.id === q);
  if (byId) return { repo: byId };
  const matches = all.filter((r) => r.name.toLowerCase() === q || r.dir.toLowerCase() === q);
  if (matches.length === 1) return { repo: matches[0] };
  if (matches.length > 1) return { error: "ambiguous", matches };
  return { error: "none", matches: [] };
}

/* ------------------------------------------------------------------ mutations */

export type Result = { ok: true; message: string; repo?: Repo; existed?: boolean } | { ok: false; message: string };

const fail = (e: unknown): Result => {
  if (e instanceof ApiError) {
    if (e.offline) set({ backend: "offline" });
    return { ok: false, message: e.message };
  }
  return { ok: false, message: "Something went wrong. Please try again." };
};

const setWorking = (id: string, op?: "updating" | "removing" | "selecting") => {
  const w = { ...state.working };
  if (op) w[id] = op;
  else delete w[id];
  set({ working: w });
};

export const URL_RE = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}?(?:\.git)?\/?$/i;

export function validateGithubUrl(v: string): string | null {
  const t = v.trim();
  if (!t) return "Paste a GitHub repository URL first.";
  if (/\s/.test(t)) return "That doesn't look like a single GitHub URL.";
  if (/^https?:\/\/[^/]*@/i.test(t)) return "Remove the username/token from the URL. Credentials must never be pasted into links.";
  if (!URL_RE.test(t.replace(/[?#].*$/, ""))) return "Invalid GitHub URL. Use the form https://github.com/username/repository";
  return null;
}

export async function addRepo(url: string): Promise<Result> {
  const bad = validateGithubUrl(url);
  if (bad) return { ok: false, message: bad };
  if (state.adding) return { ok: false, message: "Another repository is being added. Please wait." };
  set({ adding: true });
  try {
    const r = await api<{ repo: Repo; existed: boolean; message: string }>("/api/repos", { url: url.trim() });
    await refreshRepos();
    return { ok: true, message: r.message, repo: r.repo, existed: r.existed };
  } catch (e) {
    return fail(e);
  } finally {
    set({ adding: false });
  }
}

export async function updateRepo(id: string): Promise<Result> {
  setWorking(id, "updating");
  try {
    const r = await api<{ repo: Repo; message: string }>("/api/repos/update", { id });
    return { ok: true, message: r.message, repo: r.repo };
  } catch (e) {
    return fail(e);
  } finally {
    setWorking(id);
    void refreshRepos();
  }
}

export async function removeRepo(id: string): Promise<Result> {
  setWorking(id, "removing");
  try {
    const r = await api<{ message: string }>("/api/repos/remove", { id });
    return { ok: true, message: r.message };
  } catch (e) {
    return fail(e);
  } finally {
    setWorking(id);
    await refreshRepos();
  }
}

export async function selectRepo(id: string): Promise<Result> {
  setWorking(id, "selecting");
  try {
    const r = await api<{ repo: Repo; message: string }>("/api/repos/active", { id });
    set({ active: r.repo.id });
    showToast(r.message, "ok");
    return { ok: true, message: r.message, repo: r.repo };
  } catch (e) {
    const res = fail(e);
    showToast(res.message, "error");
    return res;
  } finally {
    setWorking(id);
    void refreshRepos();
  }
}

export async function clearActiveRepo(): Promise<void> {
  try {
    await api("/api/repos/active", { id: null });
    set({ active: null });
  } catch {
    /* backend gone – leave as is */
  }
}

/* --------------------------------------------------------------- panel + toast */

export const openPanel = () => {
  set({ panelOpen: true });
  void refreshRepos();
};
export const closePanel = () => set({ panelOpen: false });
export const togglePanel = () => (state.panelOpen ? closePanel() : openPanel());

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(text: string, kind: "ok" | "error" | "info" = "info") {
  if (toastTimer) clearTimeout(toastTimer);
  const id = Date.now();
  set({ toast: { id, text, kind } });
  toastTimer = setTimeout(() => set({ toast: null }), kind === "error" ? 5000 : 3200);
}
export const dismissToast = () => set({ toast: null });

/* ------------------------------------------------------------------- helpers */

export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} ago`;
  const w = Math.round(d / 7);
  if (d < 60) return `${w} weeks ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? "" : "s"} ago`;
  const y = Math.round(d / 365);
  return `${y} year${y === 1 ? "" : "s"} ago`;
}
