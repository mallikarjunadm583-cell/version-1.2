import { buildSystemPrompt, runAgent, sanitizeHistory, type ApprovalOutcome } from "./agent";
import { ModelError, PROVIDERS, chatCompletion, costOf, describeModelError, type ApiMessage } from "./llm";
import { connectionFor, getEph, getState, setEph, setState, uid } from "./store";
import { allTools } from "./tools";
import type { ApprovalRequest, ToolDef } from "./toolkit";
import { inQuietHours, nextRun, sameMonth } from "./time";
import { sendToOwner } from "./telegram";
import type { Attachment, ChatMessage, Connection, ScheduleRun, UsageEntry } from "./types";

/* ---------------- small store helpers ---------------- */
export function addMessage(m: Omit<ChatMessage, "id" | "ts"> & { id?: string; ts?: number }) {
  const msg: ChatMessage = { id: m.id ?? uid("msg"), ts: m.ts ?? Date.now(), ...m } as ChatMessage;
  setState((s) => ({ messages: [...s.messages, msg] }));
  return msg;
}
function patchMessage(id: string, patch: (m: ChatMessage) => ChatMessage) {
  setState((s) => ({ messages: s.messages.map((m) => (m.id === id ? patch(m) : m)) }));
}
function addUsage(e: Omit<UsageEntry, "id" | "ts">) {
  setState((s) => ({ usage: [...s.usage, { id: uid("use"), ts: Date.now(), ...e }] }));
}

export function monthSpend(now = Date.now()): number {
  const s = getState();
  return s.usage.reduce((sum, u) => (u.cost !== null && sameMonth(u.ts, now, s.settings.timezone) ? sum + u.cost : sum), 0);
}

export function notify(title: string, body: string) {
  const s = getState().settings;
  if (!s.notifications || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  if (inQuietHours(Date.now(), s)) return;
  try {
    new Notification(title, { body: body.slice(0, 200) });
  } catch {
    /* some browsers require a service worker */
  }
}

export function speak(text: string) {
  const s = getState().settings;
  if (!s.speakReplies || typeof speechSynthesis === "undefined") return;
  const u = new SpeechSynthesisUtterance(text.replace(/[*_`#>|]/g, " ").slice(0, 1500));
  u.rate = s.voiceRate;
  u.lang = s.speechLang;
  const v = speechSynthesis.getVoices().find((x) => x.name === s.voiceName);
  if (v) u.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

function modelFn(conn: Connection, signal: AbortSignal) {
  return async (messages: ApiMessage[], specs: Parameters<typeof chatCompletion>[2]) => {
    const limit = getState().settings.monthlyLimit;
    if (limit > 0 && monthSpend() >= limit) {
      throw new ModelError(`You reached your monthly limit of $${limit}. Raise it in Usage to continue.`, undefined, "monthly_limit");
    }
    return chatCompletion(conn, messages, specs, signal);
  };
}

export function connectionReady(conn: Connection | null): boolean {
  return !!conn && !!conn.baseUrl && !!conn.model && (!PROVIDERS[conn.provider].needsKey || !!conn.apiKey);
}

/* ---------------- approvals ---------------- */
const pending = new Map<string, (ok: boolean) => void>();
let chatAbort: AbortController | null = null;

export function answerApproval(approvalId: string, ok: boolean) {
  pending.get(approvalId)?.(ok);
}

export function stopTurn() {
  setEph({ stopRequested: true });
  chatAbort?.abort();
  for (const [, r] of pending) r(false);
}

function askOwner(req: ApprovalRequest, tool: ToolDef, onAsked?: (req: ApprovalRequest) => void): Promise<ApprovalOutcome> {
  return new Promise((resolve) => {
    const approvalId = uid("apr");
    const msg = addMessage({
      role: "assistant",
      content: "",
      approval: { id: approvalId, toolName: tool.name, title: req.title, question: req.question, details: req.details, state: "pending" },
    });
    onAsked?.(req);
    pending.set(approvalId, (ok) => {
      pending.delete(approvalId);
      patchMessage(msg.id, (m) => ({ ...m, approval: m.approval && { ...m.approval, state: ok ? "approved" : "declined" } }));
      resolve({
        approved: ok,
        settle: (state, note) => patchMessage(msg.id, (m) => ({ ...m, approval: m.approval && { ...m.approval, state, note } })),
      });
    });
  });
}

/* ---------------- history ---------------- */
const ephemeralImages = new Map<string, string[]>();

export function toApiHistory(msgs: ChatMessage[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  for (const m of msgs.slice(-60)) {
    if (m.error || m.approval || m.local) continue;
    if (m.role === "user") {
      const text = m.apiContent ?? m.content;
      const imgs = ephemeralImages.get(m.id);
      out.push(
        imgs?.length
          ? { role: "user", content: [{ type: "text", text }, ...imgs.map((url) => ({ type: "image_url" as const, image_url: { url } }))] }
          : { role: "user", content: text },
      );
    } else if (m.role === "assistant") {
      if (m.toolCalls?.length)
        out.push({
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: "function" as const, function: { name: t.name, arguments: t.args } })),
        });
      else if (m.content) out.push({ role: "assistant", content: m.content });
    } else if (m.role === "tool" && m.toolCallId) {
      out.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    }
  }
  return sanitizeHistory(out);
}

/* ---------------- chat turn ---------------- */
let chain: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

export interface SendInput {
  text: string;
  files?: File[];
  channel?: "app" | "telegram";
  onApprovalAsked?: (req: ApprovalRequest) => void;
}

const TEXT_LIMIT = 60_000;

async function readFiles(files: File[]) {
  const attachments: Attachment[] = [];
  const blocks: string[] = [];
  const images: string[] = [];
  for (const f of files) {
    if (f.type.startsWith("image/")) {
      if (f.size > 4_000_000) throw new Error(`${f.name} is larger than 4 MB.`);
      images.push(await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = () => rej(new Error(`Could not read ${f.name}.`));
        r.readAsDataURL(f);
      }));
      attachments.push({ name: f.name, size: f.size, kind: "image" });
    } else {
      const text = await f.text();
      if (/\u0000/.test(text.slice(0, 2000))) throw new Error(`${f.name} looks like a binary file. Attach text, code, CSV, JSON or images.`);
      blocks.push(`[Attached file: ${f.name}]\n\`\`\`\n${text.slice(0, TEXT_LIMIT)}${text.length > TEXT_LIMIT ? "\n…[truncated]" : ""}\n\`\`\``);
      attachments.push({ name: f.name, size: f.size, kind: "text" });
    }
  }
  return { attachments, blocks, images };
}

export async function sendUserMessage(input: SendInput): Promise<string> {
  const text = input.text.trim();
  if (!text && !input.files?.length) return "";
  let att: Awaited<ReturnType<typeof readFiles>> = { attachments: [], blocks: [], images: [] };
  try {
    att = await readFiles(input.files ?? []);
  } catch (e) {
    addMessage({ role: "assistant", content: (e as Error).message, error: true });
    return (e as Error).message;
  }
  const msg = addMessage({
    role: "user",
    content: text || "(attachment)",
    apiContent: att.blocks.length ? `${text}\n\n${att.blocks.join("\n\n")}` : undefined,
    attachments: att.attachments.length ? att.attachments : undefined,
    channel: input.channel ?? "app",
  });
  if (att.images.length) ephemeralImages.set(msg.id, att.images);
  return enqueue(() => runChatTurn(msg, input.onApprovalAsked));
}

export function regenerate() {
  const s = getState();
  const idx = s.messages.map((m) => m.role === "user" && !m.local).lastIndexOf(true);
  if (idx < 0) return;
  const user = s.messages[idx];
  setState((st) => ({ messages: st.messages.slice(0, idx + 1) }));
  void enqueue(() => runChatTurn(user));
}

export function clearChat() {
  stopTurn();
  setState(() => ({ messages: [] }));
}

async function runChatTurn(userMsg: ChatMessage, onApprovalAsked?: (req: ApprovalRequest) => void): Promise<string> {
  const st = getState();
  const conn = connectionFor(st, "chat");
  if (!conn || !connectionReady(conn)) {
    const text = conn
      ? `The connection “${conn.label}” is incomplete (it needs a base URL, a model${PROVIDERS[conn.provider].needsKey ? " and an API key" : ""}).`
      : "No model is connected yet.";
    addMessage({ role: "assistant", content: text, error: true, label: "model" });
    return text;
  }

  setEph({ busy: true, stopRequested: false });
  chatAbort = new AbortController();
  const signal = chatAbort.signal;

  const history = toApiHistory(st.messages.filter((m) => m.ts <= userMsg.ts || m.id === userMsg.id));
  const result = await runAgent({
    history,
    system: buildSystemPrompt(st, "chat"),
    tools: allTools("chat"),
    ctx: { settings: st.settings, signal, sourceMessage: userMsg, purpose: "chat" },
    allowWithoutAsking: st.settings.allowWithoutAsking,
    callModel: modelFn(conn, signal),
    approve: (req, tool) => askOwner(req, tool, onApprovalAsked),
    onToolCalls: (content, calls) => addMessage({ role: "assistant", content, toolCalls: calls }),
    onToolResult: (call, content) => addMessage({ role: "tool", content, toolCallId: call.id, toolName: call.name }),
  });

  let reply = result.final;
  let errorText: string | undefined;
  if (result.error) {
    const aborted = result.error instanceof DOMException && result.error.name === "AbortError";
    if (aborted) {
      reply = "Stopped.";
      addMessage({ role: "assistant", content: reply, label: "stopped" });
    } else {
      errorText = describeModelError(result.error, conn);
      reply = `I couldn't finish this. ${errorText}`;
      addMessage({ role: "assistant", content: reply, error: true, label: "model" });
    }
  } else {
    if (!reply) reply = "(The model returned an empty reply.)";
    addMessage({ role: "assistant", content: reply });
    speak(reply);
  }

  addUsage({
    kind: userMsg.channel === "telegram" ? "telegram" : "app",
    title: userMsg.content.slice(0, 120),
    detail: errorText,
    model: conn.model,
    provider: PROVIDERS[conn.provider].name,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cost: costOf(conn, result.inputTokens, result.outputTokens),
    error: errorText,
    actions: result.actions,
  });

  setEph({ busy: false, stopRequested: false });
  chatAbort = null;
  return reply;
}

/* ---------------- schedules ---------------- */
const runAborts = new Map<string, AbortController>();

export function stopScheduleRun(id: string) {
  runAborts.get(id)?.abort();
}

export async function runSchedule(id: string, manual: boolean) {
  const st0 = getState();
  const sch = st0.schedules.find((s) => s.id === id);
  if (!sch || runAborts.has(id)) return;
  const now = Date.now();
  const tz = st0.settings.timezone;
  const next = nextRun(sch.timing, now, tz);
  const run: ScheduleRun = { id: uid("run"), scheduleId: id, scheduleName: sch.name, ts: now, status: "running", result: "", cost: null, manual };
  setState((s) => ({
    runs: [...s.runs, run],
    // a manual run never moves the next scheduled time
    schedules: s.schedules.map((x) => (x.id === id ? { ...x, nextRun: manual ? x.nextRun : next } : x)),
  }));
  setEph({ runningSchedules: [...new Set([...getEph().runningSchedules, id])] });
  const abort = new AbortController();
  runAborts.set(id, abort);

  const finish = (patch: Partial<typeof run>) => setState((s) => ({ runs: s.runs.map((r) => (r.id === run.id ? { ...r, ...patch } : r)) }));
  const conn = connectionFor(st0, "schedule");

  try {
    if (!conn || !connectionReady(conn)) {
      finish({ status: "failed", result: "No model is connected. Add one in Settings → Models." });
      return;
    }
    const prompt = [
      `Run the schedule “${sch.name}” now.`,
      `Instruction: ${sch.instruction}`,
      sch.lastResult ? `Result of the previous run (for comparison):\n${sch.lastResult.slice(0, 3000)}` : "This is the first run.",
    ].join("\n\n");
    const result = await runAgent({
      history: [{ role: "user", content: prompt }],
      system: buildSystemPrompt(getState(), "schedule"),
      tools: allTools("schedule"),
      ctx: { settings: getState().settings, signal: abort.signal, purpose: "schedule" },
      allowWithoutAsking: getState().settings.allowWithoutAsking,
      callModel: modelFn(conn, abort.signal),
    });
    const cost = costOf(conn, result.inputTokens, result.outputTokens);
    let errorText: string | undefined;
    if (result.error) {
      const aborted = result.error instanceof DOMException && result.error.name === "AbortError";
      errorText = aborted ? "Stopped." : describeModelError(result.error, conn);
      finish({ status: "failed", result: errorText, cost });
      if (!aborted) {
        addMessage({ role: "assistant", content: `The schedule “${sch.name}” failed. ${errorText}`, error: true, label: sch.name, channel: "schedule" });
        notify(`${sch.name} failed`, errorText);
        void sendToOwner(`“${sch.name}” failed: ${errorText}`);
      }
    } else if (/^NO_UPDATE\b/i.test(result.final)) {
      finish({ status: "quiet", result: "Nothing new.", cost });
    } else {
      const text = result.final || "(empty result)";
      finish({ status: "ok", result: text, cost });
      setState((s) => ({ schedules: s.schedules.map((x) => (x.id === id ? { ...x, lastResult: text } : x)) }));
      addMessage({ role: "assistant", content: text, label: sch.name, channel: "schedule" });
      notify(sch.name, text);
      void sendToOwner(`${sch.name}\n\n${text}`);
    }
    addUsage({
      kind: "schedule",
      title: sch.name,
      detail: errorText,
      model: conn.model,
      provider: PROVIDERS[conn.provider].name,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cost,
      error: errorText,
      actions: result.actions,
    });
  } finally {
    runAborts.delete(id);
    setEph({ runningSchedules: getEph().runningSchedules.filter((x) => x !== id) });
  }
}

let ticking = false;
export function tickSchedules() {
  if (ticking) return;
  ticking = true;
  try {
    const st = getState();
    // Automatic preparation off => automatic (non-manual) runs stay paused; manual "Run now" still works.
    if (!st.settings.autoPrep) return;
    const now = Date.now();
    for (const s of st.schedules) {
      if (s.enabled && s.nextRun !== null && s.nextRun <= now && !runAborts.has(s.id)) void runSchedule(s.id, false);
    }
  } finally {
    ticking = false;
  }
}

