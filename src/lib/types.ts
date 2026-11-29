export type Channel = "app" | "telegram" | "schedule";

export interface ToolCall {
  id: string;
  name: string;
  args: string;
}

export interface Approval {
  id: string;
  toolName: string;
  title: string;
  question: string;
  details: { label: string; value: string }[];
  state: "pending" | "approved" | "declined" | "done" | "failed" | "expired";
  note?: string;
}

export interface Attachment {
  name: string;
  size: number;
  kind: "text" | "image";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  ts: number;
  channel?: Channel;
  /** assistant messages that requested tools */
  toolCalls?: ToolCall[];
  /** tool result messages */
  toolCallId?: string;
  toolName?: string;
  /** UI-only assistant error bubble (never sent to the model) */
  error?: boolean;
  /** UI-only approval card (never sent to the model) */
  approval?: Approval;
  /** UI-only label e.g. schedule name */
  label?: string;
  /** UI-only message produced by a slash command (never sent to the model) */
  local?: boolean;
  /** what the model sees for a user message when it differs from `content` (e.g. attached file text) */
  apiContent?: string;
  attachments?: Attachment[];
}

export type Timing =
  | { kind: "once"; at: number }
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  | { kind: "weekly"; time: string; days: number[] }
  | { kind: "interval"; minutes: number };

export interface Schedule {
  id: string;
  name: string;
  instruction: string;
  timing: Timing;
  enabled: boolean;
  nextRun: number | null;
  createdAt: number;
  /** result of the previous run, given to the model so watches can compare */
  lastResult?: string;
}

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduleName: string;
  ts: number;
  status: "running" | "ok" | "quiet" | "failed";
  result: string;
  cost: number | null;
  manual: boolean;
}

export type MemoryStatus = "mentioned" | "learned" | "confirmed" | "letgo" | "skill";

export interface MemoryNote {
  id: string;
  text: string;
  ts: number;
  sourceMessageId?: string;
  sourceText?: string;
  /** defaults to "confirmed" for notes saved before statuses existed */
  status?: MemoryStatus;
}

export interface UsageAction {
  label: string;
  basis: string;
  outcome: "ok" | "failed" | "declined";
}

export interface UsageEntry {
  id: string;
  ts: number;
  kind: Channel;
  title: string;
  detail?: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cost: number | null;
  error?: string;
  actions: UsageAction[];
}

export type ProviderId = "openai" | "openrouter" | "groq" | "ollama" | "lmstudio" | "custom";

export interface Connection {
  id: string;
  provider: ProviderId;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** USD per 1M tokens; null = unknown ("No price") */
  priceIn: number | null;
  priceOut: number | null;
}

export type AppType = "n8n" | "slack" | "linear" | "notion" | "http";

export interface ConnectedApp {
  id: string;
  type: AppType;
  label: string;
  config: Record<string, string>;
}

export interface TelegramState {
  token: string;
  botUsername: string;
  pairingCode: string;
  chatId: number | null;
  offset: number;
}

export interface Settings {
  theme: "system" | "light" | "dark";
  fontPct: number;
  region: string;
  clock: "auto" | "12" | "24";
  timezone: string;
  chatConnectionId: string | null;
  scheduleConnectionId: string | null; // null = same as chat
  monthlyLimit: number;
  notifications: boolean;
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  memoryEnabled: boolean;
  rules: string;
  allowWithoutAsking: Record<string, boolean>;
  proxyTemplate: string;
  useProxy: boolean;
  speakReplies: boolean;
  /** "off" = never speak; "always" = every reply; "auto" = speak new replies; "after-audio" = speak only after voice (dictation) input */
  spokenReplies: "auto" | "after-audio" | "always" | "off";
  voiceName: string;
  voiceRate: number;
  speechLang: string;
  /** selected microphone device id ("default" = system default) */
  micDevice: string;
  /** automatic background work (non-manual schedule runs); turning off pauses it */
  autoPrep: boolean;
  /** allow the assistant to reach apps on this computer (local network); approvals still apply */
  computerUse: boolean;
  /** record preference for sharing anonymous usage data (this browser build sends nothing anywhere) */
  shareUsage: boolean;
  /** allow memory notes containing sensitive topics (health, religion, politics, …) */
  includeSensitive: boolean;
  /** model used when the primary connection is busy; null = no backup */
  backupConnectionId: string | null;
}

export interface AppState {
  messages: ChatMessage[];
  schedules: Schedule[];
  runs: ScheduleRun[];
  usage: UsageEntry[];
  memory: MemoryNote[];
  connections: Connection[];
  apps: ConnectedApp[];
  telegram: TelegramState | null;
  settings: Settings;
}
