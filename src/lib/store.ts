import { useSyncExternalStore } from "react";
import type { AppState, Settings } from "./types";

const KEY = "nudge.state.v1";

export const uid = (p = "id") => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const defaultSettings = (): Settings => ({
  theme: "system",
  fontPct: 100,
  region: "auto",
  clock: "auto",
  timezone: (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  })(),
  chatConnectionId: null,
  scheduleConnectionId: null,
  monthlyLimit: 200,
  notifications: false,
  quietEnabled: true,
  quietStart: "22:00",
  quietEnd: "08:00",
  memoryEnabled: true,
  rules: "",
  allowWithoutAsking: {},
  proxyTemplate: "",
  useProxy: false,
  speakReplies: false,
  spokenReplies: "auto",
  voiceName: "",
  voiceRate: 1,
  speechLang: typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US",
  micDevice: "default",
  autoPrep: true,
  computerUse: false,
  shareUsage: false,
  includeSensitive: false,
  backupConnectionId: null,
});

export const emptyState = (): AppState => ({
  messages: [],
  schedules: [],
  runs: [],
  usage: [],
  memory: [],
  connections: [],
  apps: [],
  telegram: null,
  settings: defaultSettings(),
});

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<AppState>;
    const base = emptyState();
    const s: AppState = {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings ?? {}) },
    };
    // approvals that were waiting when the page closed can never be answered
    s.messages = s.messages.map((m) =>
      m.approval && m.approval.state === "pending"
        ? { ...m, approval: { ...m.approval, state: "expired" as const } }
        : m,
    );
    s.runs = s.runs.map((r) => (r.status === "running" ? { ...r, status: "failed" as const, result: "Interrupted: the page was closed." } : r));
    return s;
  } catch {
    return emptyState();
  }
}

let state: AppState = typeof localStorage !== "undefined" ? load() : emptyState();
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist() {
  if (typeof localStorage === "undefined") return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      // keep storage bounded
      const trimmed: AppState = {
        ...state,
        messages: state.messages.slice(-400),
        usage: state.usage.slice(-1000),
        runs: state.runs.slice(-300),
      };
      localStorage.setItem(KEY, JSON.stringify(trimmed));
    } catch {
      /* quota exceeded – ignore */
    }
  }, 150);
}

export function getState(): AppState {
  return state;
}

export function setState(updater: (s: AppState) => AppState | Partial<AppState>) {
  const next = updater(state);
  state = { ...state, ...next };
  persist();
  listeners.forEach((l) => l());
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function updateSettings(patch: Partial<Settings>) {
  setState((s) => ({ settings: { ...s.settings, ...patch } }));
}

export function flushNow() {
  if (saveTimer) clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function wipeAll() {
  if (saveTimer) clearTimeout(saveTimer);
  localStorage.removeItem(KEY);
  localStorage.removeItem("nudge.vault.v1");
  state = emptyState();
  listeners.forEach((l) => l());
}

/* ---------- ephemeral (not persisted) UI state ---------- */
interface Ephemeral {
  busy: boolean;
  stopRequested: boolean;
  runningSchedules: string[];
  telegramStatus: string;
}
let eph: Ephemeral = { busy: false, stopRequested: false, runningSchedules: [], telegramStatus: "" };
const ephListeners = new Set<() => void>();
export function setEph(patch: Partial<Ephemeral>) {
  eph = { ...eph, ...patch };
  ephListeners.forEach((l) => l());
}
export function getEph() {
  return eph;
}
export function useEph(): Ephemeral {
  return useSyncExternalStore(
    (l) => {
      ephListeners.add(l);
      return () => ephListeners.delete(l);
    },
    getEph,
    getEph,
  );
}

export function connectionFor(s: AppState, purpose: "chat" | "schedule") {
  const id = purpose === "schedule" ? (s.settings.scheduleConnectionId ?? s.settings.chatConnectionId) : s.settings.chatConnectionId;
  return s.connections.find((c) => c.id === id) ?? s.connections[0] ?? null;
}
