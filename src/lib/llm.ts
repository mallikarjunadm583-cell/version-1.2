import type { Connection, ProviderId } from "./types";

export const PROVIDERS: Record<ProviderId, { name: string; baseUrl: string; model: string; needsKey: boolean; hint: string }> = {
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", needsKey: true, hint: "Key from platform.openai.com" },
  openrouter: { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", needsKey: true, hint: "Key from openrouter.ai/keys" },
  groq: { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", needsKey: true, hint: "Key from console.groq.com" },
  ollama: { name: "Ollama (local)", baseUrl: "http://localhost:11434/v1", model: "llama3.1", needsKey: false, hint: "Needs OLLAMA_ORIGINS to allow this page's origin" },
  lmstudio: { name: "LM Studio (local)", baseUrl: "http://localhost:1234/v1", model: "local-model", needsKey: false, hint: "Enable CORS in the LM Studio server tab" },
  custom: { name: "Custom (OpenAI-compatible)", baseUrl: "", model: "", needsKey: false, hint: "Any server exposing /chat/completions" },
};

export type ApiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface Completion {
  content: string;
  toolCalls: { id: string; name: string; args: string }[];
  inputTokens: number;
  outputTokens: number;
}

export class ModelError extends Error {
  status?: number;
  code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "ModelError";
    this.status = status;
    this.code = code;
  }
}

export function describeModelError(err: unknown, c: Pick<Connection, "provider" | "model">): string {
  const provider = PROVIDERS[c.provider]?.name ?? c.provider;
  if (err instanceof ModelError) {
    const bits = [err.status ? `${err.status}` : "", err.code ? `code: ${err.code}` : ""].filter(Boolean).join(": ");
    return `The model request failed: ${provider} / ${c.model}: ${bits ? bits + "; " : ""}${err.message}`;
  }
  if (err instanceof DOMException && err.name === "AbortError") return "Stopped.";
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(msg))
    return `The model request failed: ${provider} / ${c.model}: no network or the server blocked this page (CORS). Check the base URL and that the server allows browser requests.`;
  return `The model request failed: ${provider} / ${c.model}: ${msg}`;
}

const trim = (u: string) => u.replace(/\/+$/, "");

function headers(c: Connection): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (c.apiKey) h.Authorization = `Bearer ${c.apiKey}`;
  return h;
}

async function readError(res: Response): Promise<ModelError> {
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j;
    const msg = typeof e === "string" ? e : (e.message ?? text);
    return new ModelError(String(msg).slice(0, 600), res.status, e.code ? String(e.code) : e.type ? String(e.type) : undefined);
  } catch {
    return new ModelError((text || res.statusText).slice(0, 600), res.status);
  }
}

export async function chatCompletion(
  c: Connection,
  messages: ApiMessage[],
  tools: ToolSpec[],
  signal?: AbortSignal,
): Promise<Completion> {
  if (!c.baseUrl) throw new ModelError("No base URL configured.");
  const body: Record<string, unknown> = { model: c.model, messages };
  if (tools.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await fetch(`${trim(c.baseUrl)}/chat/completions`, {
    method: "POST",
    headers: headers(c),
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await readError(res);
  const json = await res.json();
  const msg = json?.choices?.[0]?.message;
  if (!msg) throw new ModelError("The provider returned no message.");
  const toolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((t: { id?: string; function?: { name?: string; arguments?: string } }, i: number) => ({
        id: t.id ?? `call_${Date.now()}_${i}`,
        name: t.function?.name ?? "",
        args: t.function?.arguments ?? "{}",
      }))
    : [];
  return {
    content: typeof msg.content === "string" ? msg.content : "",
    toolCalls,
    inputTokens: Number(json?.usage?.prompt_tokens ?? 0),
    outputTokens: Number(json?.usage?.completion_tokens ?? 0),
  };
}

export async function listModels(c: Connection, signal?: AbortSignal): Promise<string[]> {
  const res = await fetch(`${trim(c.baseUrl)}/models`, { headers: headers(c), signal });
  if (!res.ok) throw await readError(res);
  const json = await res.json();
  const arr: { id?: string }[] = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  return arr.map((m) => m.id ?? "").filter(Boolean).sort();
}

export function costOf(c: Pick<Connection, "priceIn" | "priceOut">, input: number, output: number): number | null {
  if (c.priceIn === null || c.priceOut === null) return null;
  return (input * c.priceIn + output * c.priceOut) / 1_000_000;
}
