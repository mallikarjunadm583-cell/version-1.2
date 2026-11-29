import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, ChevronRight, Copy, CornerUpLeft, Mic, Paperclip, RotateCcw, Search, Square, Trash2, X } from "lucide-react";
import { Button, IconButton, Logo } from "../components/ui";
import { Md } from "../components/Md";
import { cn } from "../utils/cn";
import { useNav } from "../nav";
import { connectionFor, useAppState, useEph } from "../lib/store";
import { answerApproval, clearChat, connectionReady, regenerate, sendUserMessage, stopTurn } from "../lib/runtime";
import { formatDateTime } from "../lib/time";
import { ActiveRepoChip } from "../components/github/ActiveRepoChip";
import { GithubMark } from "../components/github/GithubMark";
import { useRepos } from "../lib/repos";
import { isSlashCommand, runSlashCommand } from "../lib/slash";
import type { ChatMessage } from "../lib/types";

function ApprovalCard({ m }: { m: ChatMessage }) {
  const a = m.approval!;
  const pending = a.state === "pending";
  const status: Record<string, string> = {
    pending: "",
    approved: "Working…",
    done: "Done",
    declined: "Cancelled",
    failed: "Not run",
    expired: "Expired: this question can no longer be answered",
  };
  return (
    <div className={cn("max-w-[88%] rounded-3xl border bg-card p-5", pending ? "border-accent" : "border-line opacity-80")} role="group" aria-label="Approval needed">
      <div className="text-xs font-medium uppercase tracking-wide text-accent">{a.title}</div>
      <p className="mt-1 text-[15px] font-medium">{a.question}</p>
      <dl className="mt-3 space-y-2">
        {a.details.map((d) => (
          <div key={d.label}>
            <dt className="text-xs text-muted">{d.label}</dt>
            <dd className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-fg/5 px-3 py-2 font-mono text-xs">{d.value}</dd>
          </div>
        ))}
      </dl>
      {pending ? (
        <div className="mt-4 flex gap-2">
          <Button variant="primary" size="sm" onClick={() => answerApproval(a.id, true)}>
            <Check size={16} /> Approve
          </Button>
          <Button size="sm" onClick={() => answerApproval(a.id, false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <p className={cn("mt-3 text-sm", a.state === "failed" ? "text-danger" : "text-muted")}>
          {status[a.state]}
          {a.note ? `: ${a.note}` : ""}
        </p>
      )}
    </div>
  );
}

function ToolRow({ m }: { m: ChatMessage }) {
  const failed = m.content.startsWith("Error:");
  return (
    <details className="group max-w-[88%] text-sm text-muted">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-full py-0.5 hover:text-fg">
        <ChevronRight size={14} className="transition group-open:rotate-90" />
        <span className={failed ? "text-danger" : ""}>
          {failed ? "Failed" : "Used"} <code className="font-mono text-xs">{m.toolName}</code>
        </span>
      </summary>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-fg/5 p-3 font-mono text-xs">{m.content.slice(0, 3000)}</pre>
    </details>
  );
}

function Bubble({ m, last, onQuote }: { m: ChatMessage; last: boolean; onQuote: (t: string) => void }) {
  const { go } = useNav();
  const s = useAppState();
  const [copied, setCopied] = useState(false);
  const user = m.role === "user";
  if (m.approval) return <ApprovalCard m={m} />;
  if (m.role === "tool") return <ToolRow m={m} />;
  if (m.role === "assistant" && m.toolCalls?.length && !m.content) return null;

  const isModelError = m.error && m.label === "model";
  return (
    <div className={cn("group flex flex-col gap-1", user ? "items-end" : "items-start")}>
      {m.label && m.label !== "model" && m.label !== "stopped" && <span className="px-2 text-xs text-muted">Scheduled · {m.label}</span>}
      {m.channel === "telegram" && user && <span className="px-2 text-xs text-muted">via Telegram</span>}
      <div className="flex max-w-full items-end gap-2">
        {!user && (
          <div className="mb-2 flex gap-0.5 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100 order-2">
            <IconButton label="Reply" onClick={() => onQuote(m.content)}>
              <CornerUpLeft size={16} />
            </IconButton>
            {last && !m.local && (
              <IconButton label="Try again" onClick={regenerate}>
                <RotateCcw size={16} />
              </IconButton>
            )}
            <IconButton
              label={copied ? "Copied" : "Copy"}
              onClick={() => {
                void navigator.clipboard.writeText(m.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </IconButton>
          </div>
        )}
        <div
          title={formatDateTime(m.ts, s.settings)}
          className={cn("max-w-[min(42rem,100%)] rounded-3xl px-5 py-3", user ? "bg-maroon" : "bg-bubble", m.error && "ring-1 ring-danger/40")}
          style={user ? { color: "var(--ufg)" } : undefined}
        >
          {user ? <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.content}</p> : <Md text={m.content} />}
          {isModelError && (
            <p className="mt-2 text-[15px]">
              <button className="text-accent underline underline-offset-2" onClick={() => go("settings", { section: "models" })}>
                Change the model or check its connection in Settings &gt; Models.
              </button>
            </p>
          )}
          {m.attachments && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {m.attachments.map((a) => (
                <span key={a.name} className="rounded-full bg-black/20 px-2.5 py-0.5 text-xs">
                  📎 {a.name}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type SR = { start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null; lang: string; interimResults: boolean; continuous: boolean };
const SpeechCtor: (new () => SR) | undefined =
  typeof window !== "undefined" ? ((window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition) : undefined;

export default function Chat() {
  const s = useAppState();
  const eph = useEph();
  const { go, prefill, clearPrefill } = useNav();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [listening, setListening] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [sugIdx, setSugIdx] = useState(0);
  const [sugOff, setSugOff] = useState(false);
  const { repos } = useRepos();
  const recRef = useRef<SR | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const conn = connectionFor(s, "chat");
  const ready = connectionReady(conn);

  useEffect(() => {
    if (prefill) {
      setText(prefill);
      clearPrefill();
      taRef.current?.focus();
    }
  }, [prefill, clearPrefill]);

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  useEffect(() => {
    if (stick.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [s.messages, eph.busy]);

  useEffect(() => () => recRef.current?.stop(), []);

  const visible = useMemo(() => {
    if (!query) return s.messages;
    const q = query.toLowerCase();
    return s.messages.filter((m) => m.role !== "tool" && !m.approval && m.content.toLowerCase().includes(q));
  }, [s.messages, query]);

  const lastAssistantIdx = (() => {
    for (let i = visible.length - 1; i >= 0; i--) if (visible[i].role === "assistant" && !visible[i].approval && !(visible[i].toolCalls?.length && !visible[i].content)) return i;
    return -1;
  })();

  /* slash-command slashSug (GitHub Repository plugin) */
  const slashSug = useMemo(() => {
    const t = text.toLowerCase().replace(/\s+/g, " ");
    if (!text.startsWith("/") || !(!/\s/.test(text) || /^\/repo\s+\S*$/i.test(text))) return [];
    const cmds = [
      { value: "/repo", hint: "Open the GitHub Repository Library" },
      { value: "/repo list", hint: "Show saved repositories" },
      { value: "/repo add ", hint: "Clone a repository from its GitHub URL" },
      { value: "/repo update ", hint: "Pull the latest changes" },
      { value: "/repo remove ", hint: "Delete a saved repository" },
      { value: "/repo open ", hint: "Select a saved repository" },
    ];
    const saved = repos.map((r) => ({ value: `/${r.name}`, hint: `Select · by ${r.owner}`, repo: true }));
    return [...saved, ...cmds].filter((i) => i.value.toLowerCase().startsWith(t) && i.value.toLowerCase() !== t).slice(0, 7);
  }, [text, repos]);
  const showSug = slashSug.length > 0 && !sugOff && !eph.busy;
  const pickSug = (v: string) => {
    setText(v);
    setSugIdx(0);
    taRef.current?.focus();
  };

  const waitingForApproval = s.messages.some((m) => m.approval?.state === "pending");

  const send = () => {
    if ((!text.trim() && !files.length) || eph.busy) return;
    const t = text;
    const f = files;
    setText("");
    setFiles([]);
    stick.current = true;
    if (!f.length && isSlashCommand(t)) {
      void runSlashCommand(t);
      return;
    }
    void sendUserMessage({ text: t, files: f });
  };

  const toggleMic = () => {
    if (!SpeechCtor) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = new SpeechCtor();
    rec.lang = s.settings.speechLang;
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const t = Array.from(e.results as unknown as ArrayLike<ArrayLike<{ transcript: string }>>).map((r) => r[0].transcript).join(" ");
      setText((prev) => (prev ? `${prev} ${t}` : t));
      try {
        sessionStorage.setItem("nudge.voiceInput", "1");
      } catch {
        /* private mode – ignore */
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const suggestions = ["Compare three project tools for a team of five", "What time is it in Tokyo right now?", "Every weekday at 8:00, summarize what I should focus on", "Remember that I prefer short answers"];

  return (
    <div className="relative flex h-full flex-col">
      <div className="absolute right-6 top-4 z-10 flex items-center gap-1">
        {query !== null ? (
          <div className="flex items-center gap-1 rounded-full border border-line bg-card pl-4 pr-1">
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this chat" aria-label="Search this chat" className="w-48 bg-transparent py-1.5 text-sm outline-none" />
            <IconButton label="Close search" onClick={() => setQuery(null)}>
              <X size={16} />
            </IconButton>
          </div>
        ) : (
          <>
            <IconButton label="Search chat" onClick={() => setQuery("")}>
              <Search size={19} />
            </IconButton>
            {s.messages.length > 0 && (
              <IconButton
                label="Clear conversation"
                onClick={() => {
                  if (confirm("Clear the whole conversation? Memory, schedules and Usage are kept.")) clearChat();
                }}
              >
                <Trash2 size={18} />
              </IconButton>
            )}
          </>
        )}
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end gap-4 px-6 pb-6 pt-16" aria-live="polite">
          {s.messages.length === 0 && (
            <div className="flex flex-col items-center py-16 text-center">
              <div className="text-fg">
                <Logo size={64} />
              </div>
              <h1 className="mt-5 text-2xl font-semibold">What can I help with?</h1>
              {!ready ? (
                <div className="mt-6 max-w-md rounded-2xl border border-line bg-card p-5 text-sm">
                  <p className="text-muted">Nudge needs a model to think with. Connect OpenAI, OpenRouter, Groq or a local server such as Ollama. Keys stay in this browser.</p>
                  <Button variant="primary" className="mt-4" onClick={() => go("settings", { section: "models" })}>
                    Connect a model
                  </Button>
                </div>
              ) : (
                <div className="mt-6 flex max-w-xl flex-wrap justify-center gap-2">
                  {suggestions.map((x) => (
                    <button key={x} onClick={() => setText(x)} className="rounded-full border border-line bg-card px-4 py-2 text-sm text-muted transition hover:border-accent hover:text-fg">
                      {x}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {query && visible.length === 0 && <p className="py-10 text-center text-sm text-muted">No messages match “{query}”.</p>}
          {visible.map((m, i) => (
            <Bubble
              key={m.id}
              m={m}
              last={i === lastAssistantIdx && !eph.busy}
              onQuote={(t) => {
                setText(`> ${t.replace(/\n+/g, " ").slice(0, 160)}\n\n`);
                taRef.current?.focus();
              }}
            />
          ))}
          {eph.busy && !waitingForApproval && (
            <div className="flex items-center gap-1 px-5 py-3 text-muted" aria-label="Nudge is working">
              <span className="dot h-2 w-2 rounded-full bg-current" />
              <span className="dot h-2 w-2 rounded-full bg-current" />
              <span className="dot h-2 w-2 rounded-full bg-current" />
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="relative mx-auto w-full max-w-3xl px-6 pb-6">
        {showSug && (
          <div role="listbox" aria-label="Slash command suggestions" className="absolute inset-x-6 bottom-[calc(100%-1.25rem)] z-20 overflow-hidden rounded-2xl border border-violet-500/50 bg-card shadow-xl shadow-black/30">
            {slashSug.map((sg, i) => (
              <button
                key={sg.value}
                role="option"
                aria-selected={i === sugIdx}
                onMouseEnter={() => setSugIdx(i)}
                onClick={() => pickSug(sg.value)}
                className={cn("flex w-full items-center gap-3 px-4 py-2 text-left text-sm", i === sugIdx ? "bg-violet-500/15" : "")}
              >
                {"repo" in sg ? <GithubMark size={16} className="shrink-0 text-violet-500" /> : <span className="flex h-4 w-4 shrink-0 items-center justify-center font-mono text-xs text-violet-500">/</span>}
                <span className="font-mono">{sg.value.trim()}</span>
                <span className="truncate text-xs text-muted">{sg.hint}</span>
              </button>
            ))}
            <p className="border-t border-line px-4 py-1.5 text-xs text-muted">Tab to complete · Esc to dismiss</p>
          </div>
        )}
        <ActiveRepoChip />
        <div className="rounded-[28px] border border-line bg-card px-5 pb-3 pt-4 focus-within:border-accent/60">
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {files.map((f, i) => (
                <span key={f.name + i} className="inline-flex items-center gap-1 rounded-full bg-fg/10 py-1 pl-3 pr-1 text-xs">
                  {f.name}
                  <button aria-label={`Remove ${f.name}`} className="rounded-full p-1 hover:bg-fg/15" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={taRef}
            value={text}
            rows={1}
            onChange={(e) => {
              setText(e.target.value);
              setSugIdx(0);
              setSugOff(false);
            }}
            onKeyDown={(e) => {
              if (showSug) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setSugIdx((i) => (i + (e.key === "ArrowDown" ? 1 : slashSug.length - 1)) % slashSug.length);
                  return;
                }
                if (e.key === "Tab" && !e.shiftKey) {
                  e.preventDefault();
                  pickSug(slashSug[Math.min(sugIdx, slashSug.length - 1)].value);
                  return;
                }
                if (e.key === "Escape") {
                  setSugOff(true);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Message Nudge…"
            aria-label="Message Nudge"
            className="block max-h-[200px] min-h-[28px] w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
          <div className="mt-2 flex items-center justify-end gap-1">
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              accept="image/*,.txt,.md,.csv,.json,.log,.xml,.yaml,.yml,.html,.js,.ts,.tsx,.jsx,.py,.sql,.sh,.css,text/*"
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <IconButton label="Attach files" onClick={() => fileRef.current?.click()}>
              <Paperclip size={19} />
            </IconButton>
            <IconButton label={SpeechCtor ? (listening ? "Stop dictation" : "Dictate") : "Dictation isn't supported in this browser"} disabled={!SpeechCtor} onClick={toggleMic} className={listening ? "bg-accent/20 text-accent" : ""}>
              <Mic size={19} />
            </IconButton>
            {eph.busy ? (
              <button aria-label="Stop" title="Stop" onClick={stopTurn} className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accentfg">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button aria-label="Send" title="Send" disabled={!text.trim() && !files.length} onClick={send} className="flex h-10 w-10 items-center justify-center rounded-full bg-fg/15 text-fg transition enabled:bg-accent enabled:text-accentfg disabled:opacity-50">
                <ArrowUp size={20} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
