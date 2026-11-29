import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  Bell,
  Brain,
  Check,
  ChevronDown,
  CircleDashed,
  Cog,
  Contrast,
  Download,
  KeyRound,
  List,
  Mic,
  Minus,
  Monitor,
  Moon,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  ScrollText,
  Search,
  Shield,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { Button, Card, Field, IconButton, Modal, TextArea, TextInput, Toggle, download } from "../components/ui";
import { cn } from "../utils/cn";
import { useNav, type SettingsSection } from "../nav";
import { connectionFor, flushNow, getState, setState, uid, updateSettings, useAppState, wipeAll } from "../lib/store";
import { PROVIDERS, chatCompletion, listModels, costOf, describeModelError } from "../lib/llm";
import { allTools } from "../lib/tools";
import { isWriteTool } from "../lib/toolkit";
import { CATALOG } from "../lib/connectors";
import { formatCost, formatDate, formatTime } from "../lib/time";
import type { Connection, MemoryNote, MemoryStatus, ProviderId, Settings as S } from "../lib/types";

const SECTIONS: { id: SettingsSection; label: string; Icon: typeof Cog }[] = [
  { id: "general", label: "General", Icon: Cog },
  { id: "notifications", label: "Notifications", Icon: Bell },
  { id: "models", label: "Models", Icon: KeyRound },
  { id: "voice", label: "Voice & audio", Icon: Mic },
  { id: "memory", label: "Memory", Icon: Brain },
  { id: "computer", label: "Computer use", Icon: Monitor },
  { id: "privacy", label: "Privacy & data", Icon: Shield },
  { id: "rules", label: "Rules", Icon: ScrollText },
];

/* ------------------------------ primitives ------------------------------ */

const H = ({ children }: { children: React.ReactNode }) => <h2 className="text-[28px] font-semibold tracking-tight">{children}</h2>;
const Sub = ({ children }: { children: React.ReactNode }) => <h3 className="text-[17px] font-semibold">{children}</h3>;
const Divider = () => <div className="border-t border-line/70" />;

function Msg({ kind, children }: { kind: "ok" | "error" | "info"; children: React.ReactNode }) {
  return (
    <p role={kind === "error" ? "alert" : "status"} className={cn("text-sm", kind === "ok" && "text-ok", kind === "error" && "text-danger", kind === "info" && "text-muted")}>
      {children}
    </p>
  );
}

function SecRow({ title, control, desc, children }: { title: string; control?: React.ReactNode; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="py-6">
      <div className="flex items-center justify-between gap-6">
        <div className="text-[15px] font-medium">{title}</div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {desc && <div className="mt-1.5 max-w-3xl text-sm leading-relaxed text-muted">{desc}</div>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

function NodSelect({ className, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative inline-flex max-w-full items-center", className)}>
      <select
        {...p}
        className="w-full appearance-none rounded-full border border-line bg-transparent py-2.5 pl-5 pr-11 text-[15px] text-fg outline-none transition focus:border-accent"
      >
        {children}
      </select>
      <ChevronDown size={18} className="pointer-events-none absolute right-4 text-muted" />
    </span>
  );
}

function NodSeg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1 rounded-full bg-fg/[0.07] p-1">
      {options.map(([v, l]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={cn("rounded-full px-5 py-2 text-sm transition", value === v ? "bg-fg/10 font-semibold text-accent" : "text-fg/70 hover:text-fg")}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** dotted-underline inline model picker, as in the reference design */
function ModelPick({ value, onChange, allowSame, sameLabel, ariaLabel }: { value: string; onChange: (v: string) => void; allowSame: boolean; sameLabel: string; ariaLabel: string }) {
  const s = useAppState();
  return (
    <span className="relative inline-flex items-center">
      <select
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        className="cursor-pointer appearance-none bg-transparent pr-1 text-[17px] font-semibold text-fg underline decoration-accent decoration-dotted underline-offset-[6px] outline-none"
      >
        {allowSame && <option value="">{sameLabel}</option>}
        {s.connections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.model || c.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/* ------------------------------ General ------------------------------ */

function autoRegionLabel(): string {
  try {
    const lang = typeof navigator !== "undefined" ? navigator.language : "en-US";
    let region: string | undefined;
    try {
      region = new Intl.Locale(lang).region ?? undefined;
    } catch {
      region = undefined;
    }
    if (!region) {
      const m = /[-_]([A-Za-z]{2}|\d{3})$/.exec(lang);
      if (m) region = m[1].toUpperCase();
    }
    if (region) {
      try {
        return new Intl.DisplayNames([lang], { type: "region" }).of(region) ?? region;
      } catch {
        return region;
      }
    }
  } catch {
    /* fall through */
  }
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    const city = tz.split("/").pop()?.replace(/_/g, " ");
    if (city) return city;
  } catch {
    /* ignore */
  }
  return "your locale";
}

function ThemeCard({ id, label, Icon, active }: { id: S["theme"]; label: string; Icon: typeof Sun; active: boolean }) {
  const side = (dark: boolean) => (
    <div className={cn("flex h-full", dark ? "bg-[#151515]" : "bg-white")}>
      <div className={cn("flex w-[27%] flex-col gap-1.5 p-2", dark ? "bg-[#0e0e0e]" : "bg-[#ececec]")}>
        <div className={cn("h-1.5 w-1.5 rounded-full border", dark ? "border-white/80" : "border-[#555]")} />
        <div className={cn("mt-1 h-1 w-4/5 rounded", dark ? "bg-white/25" : "bg-[#bbb]")} />
        <div className={cn("h-1 w-4/5 rounded", dark ? "bg-white/25" : "bg-[#bbb]")} />
      </div>
      <div className="flex-1 p-2">
        <div className={cn("ml-auto h-2.5 w-1/2 rounded-full", dark ? "bg-[#8a2950]" : "bg-[#ffc2d1]")} />
        <div className={cn("mt-1.5 h-1.5 w-2/3 rounded", dark ? "bg-white/20" : "bg-[#cfcfcf]")} />
        <div className={cn("mt-1 h-1.5 w-1/2 rounded", dark ? "bg-white/20" : "bg-[#cfcfcf]")} />
        <div className={cn("mt-2 h-3.5 rounded-full border", dark ? "border-white/25" : "border-[#bbb]")} />
      </div>
    </div>
  );
  return (
    <button
      aria-pressed={active}
      onClick={() => updateSettings({ theme: id })}
      className={cn("w-full overflow-hidden rounded-2xl border bg-card p-2.5 text-left transition sm:w-60", active ? "border-accent ring-1 ring-accent" : "border-line hover:border-fg/30")}
    >
      <div className="relative h-28 overflow-hidden rounded-xl">
        {id === "dark" && side(true)}
        {id === "light" && side(false)}
        {id === "system" && (
          <>
            <div className="absolute inset-0">{side(false)}</div>
            <div className="absolute inset-0" style={{ clipPath: "polygon(62% 0, 100% 0, 100% 100%, 42% 100%)" }}>
              {side(true)}
            </div>
          </>
        )}
      </div>
      <div className="mt-2.5 flex items-center gap-2 px-1 pb-1 text-[15px]">
        <Icon size={17} /> {label}
        {active && (
          <span className="ml-auto flex h-6 w-6 items-center justify-center rounded-full bg-accent text-accentfg">
            <Check size={14} strokeWidth={3} />
          </span>
        )}
      </div>
    </button>
  );
}

function General() {
  const { settings: st } = useAppState();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const zones: string[] = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return [st.timezone];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!zones.includes(st.timezone)) zones.unshift(st.timezone);
  const regions: [string, string][] = [
    ["auto", `Automatic (${autoRegionLabel()})`],
    ["en-US", "English (United States)"],
    ["en-GB", "English (United Kingdom)"],
    ["en-IN", "English (India)"],
    ["de-DE", "Deutsch (Deutschland)"],
    ["fr-FR", "Français (France)"],
    ["es-ES", "Español (España)"],
    ["pt-BR", "Português (Brasil)"],
    ["ja-JP", "日本語 (日本)"],
  ];
  return (
    <>
      <H>General</H>
      <div className="mt-7">
        <Sub>Appearance</Sub>
      </div>
      <div className="mt-4 flex flex-wrap gap-4">
        <ThemeCard id="system" label="System" Icon={Monitor} active={st.theme === "system"} />
        <ThemeCard id="light" label="Light" Icon={Sun} active={st.theme === "light"} />
        <ThemeCard id="dark" label="Dark" Icon={Moon} active={st.theme === "dark"} />
      </div>
      <SecRow
        title="Font size"
        control={
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 rounded-full bg-fg/[0.07] px-1.5 py-1">
              <IconButton label="Smaller" disabled={st.fontPct <= 70} onClick={() => updateSettings({ fontPct: st.fontPct - 10 })}>
                <Minus size={18} />
              </IconButton>
              <span className="w-16 text-center text-[15px]" aria-live="polite">
                {st.fontPct}%
              </span>
              <IconButton label="Larger" disabled={st.fontPct >= 150} onClick={() => updateSettings({ fontPct: st.fontPct + 10 })}>
                <Plus size={18} />
              </IconButton>
            </div>
            <button disabled={st.fontPct === 100} onClick={() => updateSettings({ fontPct: 100 })} className="text-[15px] text-muted transition hover:text-fg disabled:opacity-40">
              Reset
            </button>
          </div>
        }
      />
      <Divider />
      <div className="flex items-baseline justify-between gap-4 pt-6">
        <Sub>Date &amp; time</Sub>
        <span className="text-sm text-muted" aria-live="polite">
          {formatDate(now, st)} &nbsp; <b className="font-semibold text-fg">{formatTime(now, st)}</b>
        </span>
      </div>
      <SecRow
        title="Region"
        desc="Date and number formatting."
        control={
          <NodSelect className="w-72 sm:w-[340px]" value={st.region} onChange={(e) => updateSettings({ region: e.target.value })} aria-label="Region">
            {regions.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NodSelect>
        }
      />
      <SecRow
        title="Clock"
        control={<NodSeg label="Clock" value={st.clock} onChange={(v) => updateSettings({ clock: v })} options={[["auto", "Automatic"], ["12", "12-hour"], ["24", "24-hour"]]} />}
      />
      <SecRow
        title="Time zone"
        desc="Used for schedules and quiet hours."
        control={
          <NodSelect className="w-72 sm:w-[340px]" value={st.timezone} onChange={(e) => updateSettings({ timezone: e.target.value })} aria-label="Time zone">
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </NodSelect>
        }
      />
      <Divider />
    </>
  );
}

/* ------------------------------ Notifications ------------------------------ */

const TIME_OPTS: { value: string; label: string }[] = (() => {
  const out: { value: string; label: string }[] = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 30]) {
      const v = `${String(h).padStart(2, "0")}:${m === 0 ? "00" : "30"}`;
      const hr = h % 12 === 0 ? 12 : h % 12;
      out.push({ value: v, label: `${hr} : ${m === 0 ? "00" : "30"} ${h < 12 ? "am" : "pm"}` });
    }
  }
  return out;
})();

function TimePick({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const v = TIME_OPTS.some((o) => o.value === value) ? value : "22:00";
  return (
    <span className="relative inline-flex items-center">
      <select
        aria-label={label}
        value={v}
        onChange={(e) => onChange(e.target.value)}
        className="w-52 appearance-none rounded-xl border border-line bg-transparent px-5 py-3 text-[15px] outline-none transition focus:border-accent"
      >
        {TIME_OPTS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown size={18} className="pointer-events-none absolute right-4 text-muted" />
    </span>
  );
}

function Notifications() {
  const { settings: st } = useAppState();
  const { go } = useNav();
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const supported = typeof Notification !== "undefined";
  const toggleNotifs = async (v: boolean) => {
    setMsg(null);
    if (!v) {
      updateSettings({ notifications: false });
      setMsg({ kind: "info", text: "Notifications are off." });
      return;
    }
    if (!supported) return setMsg({ kind: "error", text: "This browser doesn't support notifications." });
    try {
      const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (p !== "granted") return setMsg({ kind: "error", text: "Permission was blocked. Allow notifications for this site in your browser settings, then try again." });
      updateSettings({ notifications: true });
      try {
        new Notification("Nudge", { body: "Notifications are on." });
      } catch {
        /* some browsers need a service worker – the setting is still saved */
      }
      setMsg({ kind: "ok", text: "Notifications are on. You'll be told when a schedule finishes with something for you." });
    } catch {
      setMsg({ kind: "error", text: "Couldn't ask for permission. Check your browser's site settings and try again." });
    }
  };
  return (
    <>
      <H>Notifications</H>
      <div className="mt-2">
        <SecRow
          title="Notifications"
          desc="If they don't appear, check your computer's notification and Focus settings."
          control={<Toggle label="Notifications" checked={st.notifications} onChange={(v) => void toggleNotifs(v)} />}
        />
        {msg && (
          <div className="pb-5">
            <Msg kind={msg.kind}>{msg.text}</Msg>
          </div>
        )}
      </div>
      <Divider />
      <SecRow
        title="Automatic preparation"
        desc={
          <>
            Prepare useful work from app changes. Spends from a ${st.monthlyLimit > 0 ? st.monthlyLimit : "5"} monthly allowance by default. Change it in{" "}
            <button className="underline underline-offset-2 hover:text-fg" onClick={() => go("usage")}>
              Usage
            </button>
            . Turning this off also pauses automatic email checks.
          </>
        }
        control={
          <Toggle
            label="Automatic preparation"
            checked={st.autoPrep}
            onChange={(v) => {
              updateSettings({ autoPrep: v });
              setMsg(v ? { kind: "ok", text: "Automatic preparation is on. Schedules run on their own again." } : { kind: "info", text: "Automatic preparation is off. Automatic schedule runs are paused — you can still use Run now." });
            }}
          />
        }
      />
      <Divider />
      <SecRow
        title="Quiet hours"
        desc="Pause routine preparation and notifications during these hours."
        control={<Toggle label="Quiet hours" checked={st.quietEnabled} onChange={(v) => updateSettings({ quietEnabled: v })} />}
      >
        {st.quietEnabled && (
          <div className="flex flex-wrap items-end gap-8 pb-2">
            <div>
              <div className="mb-2.5 text-sm text-muted">From</div>
              <TimePick value={st.quietStart} onChange={(v) => updateSettings({ quietStart: v })} label="Quiet hours start" />
            </div>
            <div>
              <div className="mb-2.5 text-sm text-muted">Until</div>
              <TimePick value={st.quietEnd} onChange={(v) => updateSettings({ quietEnd: v })} label="Quiet hours end" />
            </div>
          </div>
        )}
      </SecRow>
      <Divider />
    </>
  );
}

/* ------------------------------ Models ------------------------------ */

const PROVIDER_COLORS: Record<ProviderId, string> = {
  openai: "#0f9d76",
  openrouter: "#7c3aed",
  groq: "#f55036",
  ollama: "#3d3d3d",
  lmstudio: "#2563eb",
  custom: "#5a0030",
};

function ConnectionCard({ c }: { c: Connection }) {
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const p = PROVIDERS[c.provider];
  const patch = (x: Partial<Connection>) => setState((s) => ({ connections: s.connections.map((y) => (y.id === c.id ? { ...y, ...x } : y)) }));
  const num = (v: string) => (v.trim() === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

  const fetchModels = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const m = await listModels(c);
      setModels(m);
      setStatus({ ok: true, text: m.length ? `${m.length} models available — pick one from the Model field.` : "Connected, but the provider listed no models." });
    } catch (e) {
      setStatus({ ok: false, text: describeModelError(e, c) });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const r = await chatCompletion(c, [{ role: "user", content: "Reply with the single word OK." }], []);
      const cost = costOf(c, r.inputTokens, r.outputTokens);
      setStatus({ ok: true, text: `Works. Reply: “${r.content.slice(0, 60)}” · ${r.inputTokens + r.outputTokens} tokens${cost !== null ? ` · $${cost.toFixed(5)}` : ""}` });
    } catch (e) {
      setStatus({ ok: false, text: describeModelError(e, c) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-4 p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <input value={c.label} onChange={(e) => patch({ label: e.target.value })} aria-label="Connection name" className="bg-transparent text-lg font-semibold outline-none" />
          <div className="text-xs text-muted">
            {p.name} · {p.hint}
          </div>
        </div>
        <IconButton
          label="Delete connection"
          onClick={() => {
            if (!confirm(`Delete the connection “${c.label}”? Its key is removed from this browser.`)) return;
            setState((s) => ({
              connections: s.connections.filter((x) => x.id !== c.id),
              settings: {
                ...s.settings,
                chatConnectionId: s.settings.chatConnectionId === c.id ? null : s.settings.chatConnectionId,
                scheduleConnectionId: s.settings.scheduleConnectionId === c.id ? null : s.settings.scheduleConnectionId,
                backupConnectionId: s.settings.backupConnectionId === c.id ? null : s.settings.backupConnectionId,
              },
            }));
          }}
        >
          <Trash2 size={18} />
        </IconButton>
      </div>
      <div className="mt-4 grid gap-x-4 md:grid-cols-2">
        <Field label="Base URL">
          <TextInput value={c.baseUrl} onChange={(e) => patch({ baseUrl: e.target.value })} placeholder="https://…/v1" />
        </Field>
        <Field label={p.needsKey ? "API key" : "API key (optional)"}>
          <TextInput type="password" autoComplete="off" value={c.apiKey} onChange={(e) => patch({ apiKey: e.target.value })} placeholder="sk-…" />
        </Field>
        <Field label="Model">
          <TextInput list={`models-${c.id}`} value={c.model} onChange={(e) => patch({ model: e.target.value })} placeholder="model id" />
          <datalist id={`models-${c.id}`}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="$ / 1M input tokens">
            <TextInput inputMode="decimal" value={c.priceIn ?? ""} onChange={(e) => patch({ priceIn: num(e.target.value) })} placeholder="0.15" />
          </Field>
          <Field label="$ / 1M output tokens">
            <TextInput inputMode="decimal" value={c.priceOut ?? ""} onChange={(e) => patch({ priceOut: num(e.target.value) })} placeholder="0.60" />
          </Field>
        </div>
      </div>
      <p className="mb-3 text-xs text-muted">Prices are optional; without them Usage shows “No price” and the monthly limit can&apos;t count these calls. Local models can use 0 and 0.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void test()} disabled={busy || !c.baseUrl || !c.model}>
          Test connection
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void fetchModels()} disabled={busy || !c.baseUrl}>
          Fetch model list
        </Button>
      </div>
      {status && (
        <p role="status" className={cn("mt-3 break-words text-sm", status.ok ? "text-ok" : "text-danger")}>
          {status.text}
        </p>
      )}
    </Card>
  );
}

function Models() {
  const s = useAppState();
  const [prov, setProv] = useState<ProviderId>("openai");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(s.connections[0]?.id ?? null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const chatConn = connectionFor(s, "chat");
  const schedConn = connectionFor(s, "schedule");
  const backupConn = s.connections.find((c) => c.id === s.settings.backupConnectionId) ?? null;
  const schedSame = !s.settings.scheduleConnectionId || s.settings.scheduleConnectionId === s.settings.chatConnectionId || schedConn?.id === chatConn?.id;

  const spend30 = useMemo(() => {
    const cutoff = Date.now() - 30 * 86400_000;
    return s.usage.filter((u) => u.ts >= cutoff).reduce((a, u) => a + (u.cost ?? 0), 0);
  }, [s.usage]);

  const add = () => {
    const d = PROVIDERS[prov];
    const c: Connection = { id: uid("conn"), provider: prov, label: d.name, baseUrl: d.baseUrl, apiKey: "", model: d.model, priceIn: null, priceOut: null };
    setState((st) => ({ connections: [...st.connections, c], settings: { ...st.settings, chatConnectionId: st.settings.chatConnectionId ?? c.id } }));
    setOpenId(c.id);
    setAdding(false);
    setMsg({ kind: "ok", text: `Added “${d.name}”. Enter its details below, then use Test connection.` });
  };

  const addBackup = () => {
    const other = s.connections.find((c) => c.id !== (s.settings.chatConnectionId ?? s.connections[0]?.id));
    if (other) {
      updateSettings({ backupConnectionId: other.id });
      setMsg({ kind: "ok", text: `“${other.model || other.label}” is now the backup model.` });
    } else {
      setAdding(true);
      setMsg({ kind: "info", text: "Add a second connection first — it will become the backup model." });
    }
  };

  const chatName = chatConn ? chatConn.model || chatConn.label : null;
  const connListRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <H>Models</H>
      <div className="mt-6 max-w-3xl space-y-1.5 text-[17px] leading-relaxed text-fg/90">
        <p>
          When you talk to Nudge, it uses{" "}
          {chatName ? (
            <button className="font-semibold text-fg underline decoration-accent decoration-dotted underline-offset-[6px]" onClick={() => connListRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} title="Show connections below">
              {chatName}
            </button>
          ) : (
            <span className="font-semibold">no model yet</span>
          )}
          .
        </p>
        <p>
          If it&apos;s busy or unavailable, Nudge tries{" "}
          <ModelPick value={s.settings.backupConnectionId ?? ""} onChange={(v) => updateSettings({ backupConnectionId: v || null })} allowSame sameLabel="no other model" ariaLabel="Backup model" />.
        </p>
        <p>
          Schedules use{" "}
          <ModelPick value={s.settings.scheduleConnectionId ?? ""} onChange={(v) => updateSettings({ scheduleConnectionId: v || null })} allowSame sameLabel="the same model" ariaLabel="Model for schedules" />.
        </p>
        <p>
          Work Nudge starts on its own uses{" "}
          {schedSame ? (
            <span className="font-semibold underline decoration-accent decoration-dotted underline-offset-[6px]">the same model</span>
          ) : (
            <span className="font-semibold underline decoration-accent decoration-dotted underline-offset-[6px]">{schedConn?.model || schedConn?.label}</span>
          )}
          .
        </p>
        <p>
          <button className="underline underline-offset-4 hover:text-fg" onClick={addBackup}>
            Add a backup model
          </button>
        </p>
        <p className="text-[15px] text-muted">Last 30 days: {formatCost(spend30)}.</p>
        {backupConn && (
          <p className="text-[15px] text-muted">
            Backup: {backupConn.label} · {backupConn.model}.{" "}
            <button className="underline underline-offset-2" onClick={() => updateSettings({ backupConnectionId: null })}>
              Remove
            </button>
          </p>
        )}
      </div>

      {s.connections.length > 1 && (
        <Card className="mb-5 mt-6 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-[15px] font-medium">Model for chat</div>
            <NodSelect
              className="w-72"
              value={s.settings.chatConnectionId ?? s.connections[0]?.id ?? ""}
              onChange={(e) => updateSettings({ chatConnectionId: e.target.value })}
              aria-label="Model for chat"
            >
              {s.connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} · {c.model || "no model set"}
                </option>
              ))}
            </NodSelect>
          </div>
        </Card>
      )}

      <div ref={connListRef} className="mt-8 scroll-mt-6">
        <div className="flex items-center justify-between">
          <Sub>Connections</Sub>
          <button onClick={() => setAdding((a) => !a)} className="inline-flex items-center gap-1.5 rounded-full bg-maroon px-5 py-2 text-[15px] font-medium text-maroonfg transition hover:brightness-125">
            <Plus size={17} /> Add
          </button>
        </div>
        {msg && (
          <div className="mt-3">
            <Msg kind={msg.kind}>{msg.text}</Msg>
          </div>
        )}
        {adding && (
          <Card className="mb-4 mt-4 p-5">
            <div className="flex flex-wrap items-center gap-3">
              <NodSelect className="w-72" value={prov} onChange={(e) => setProv(e.target.value as ProviderId)} aria-label="Provider">
                {(Object.keys(PROVIDERS) as ProviderId[]).map((k) => (
                  <option key={k} value={k}>
                    {PROVIDERS[k].name}
                  </option>
                ))}
              </NodSelect>
              <Button variant="primary" onClick={add}>
                <Plus size={16} /> Add connection
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        )}
        <div className="mt-2">
          {s.connections.length === 0 && !adding && <p className="py-4 text-sm text-muted">No connections yet. Press Add to connect a model provider.</p>}
          {s.connections.map((c) => (
            <div key={c.id} className="border-b border-line/70 py-4">
              <div className="flex items-center gap-4">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold text-white" style={{ background: PROVIDER_COLORS[c.provider] }} aria-hidden>
                  {c.label.trim()[0]?.toUpperCase() ?? "?"}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">{c.label}</div>
                  <div className="truncate text-sm text-muted">{c.apiKey ? `Key ••••${c.apiKey.slice(-4)}` : PROVIDERS[c.provider].needsKey ? "No key saved" : "Local · no key needed"}</div>
                </div>
                <button onClick={() => setOpenId(openId === c.id ? null : c.id)} aria-expanded={openId === c.id} className="ml-auto shrink-0 px-3 py-2 text-[15px] text-fg/80 transition hover:text-fg">
                  Manage
                </button>
              </div>
              {openId === c.id && (
                <div className="mt-4">
                  <ConnectionCard c={c} />
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">Nudge doesn&apos;t run models itself — keys stay in this browser and are only ever sent to the base URL you set. Browsers enforce CORS: OpenAI, OpenRouter and Groq allow it. For Ollama set OLLAMA_ORIGINS to this site&apos;s origin; for LM Studio enable CORS in its server tab.</p>
      </div>
    </>
  );
}

/* ------------------------------ Voice & audio ------------------------------ */

function Voice() {
  const { settings: st } = useAppState();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const tts = typeof speechSynthesis !== "undefined";

  useEffect(() => {
    if (!tts) return;
    const load = () => setVoices(speechSynthesis.getVoices());
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    return () => speechSynthesis.removeEventListener("voiceschanged", load);
  }, [tts]);

  useEffect(() => {
    let live = true;
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((ds) => {
          if (live) setMics(ds.filter((d) => d.kind === "audioinput"));
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, []);

  const preview = () => {
    setMsg(null);
    if (!tts) return setMsg({ kind: "error", text: "This browser has no speech synthesis." });
    try {
      const u = new SpeechSynthesisUtterance("This is how I sound.");
      u.rate = st.voiceRate;
      u.lang = st.speechLang;
      const v = voices.find((x) => x.name === st.voiceName);
      if (v) u.voice = v;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      setMsg({ kind: "ok", text: st.voiceName ? `Playing preview with “${st.voiceName}”.` : "Playing preview with the default voice." });
    } catch {
      setMsg({ kind: "error", text: "Couldn't play the preview in this browser." });
    }
  };

  const testMic = async () => {
    setMsg(null);
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return setMsg({ kind: "error", text: "This browser can't access the microphone." });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: st.micDevice === "default" ? true : { deviceId: { exact: st.micDevice } } });
      stream.getTracks().forEach((t) => t.stop());
      if (navigator.mediaDevices?.enumerateDevices) {
        const ds = await navigator.mediaDevices.enumerateDevices();
        setMics(ds.filter((d) => d.kind === "audioinput"));
      }
      updateSettings({ micDevice: st.micDevice });
      setMsg({ kind: "ok", text: "Microphone works. Your choice is saved." });
    } catch {
      setMsg({ kind: "error", text: "Couldn't open the microphone. Allow access for this site and check the selected device, then try again." });
    }
  };

  const langs: [string, string][] = [["en-US", "English (US)"], ["en-GB", "English (UK)"], ["en-IN", "English (India)"], ["hi-IN", "हिन्दी"], ["de-DE", "Deutsch"], ["fr-FR", "Français"], ["es-ES", "Español"], ["pt-BR", "Português (Brasil)"], ["ja-JP", "日本語"]];
  if (!langs.some(([v]) => v === st.speechLang)) langs.unshift([st.speechLang, st.speechLang]);

  return (
    <>
      <H>Voice &amp; audio</H>
      <div className="mt-2">
        <SecRow
          title="Microphone"
          control={
            <div className="flex items-center gap-2">
              <NodSelect className="w-64 sm:w-72" value={st.micDevice} onChange={(e) => updateSettings({ micDevice: e.target.value })} aria-label="Microphone">
                <option value="default">System default</option>
                {mics.map((m, i) => (
                  <option key={m.deviceId || i} value={m.deviceId || `mic-${i}`}>
                    {m.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </NodSelect>
              <button onClick={() => void testMic()} className="text-sm text-muted underline underline-offset-2 hover:text-fg" title="Ask for microphone access and verify the selected device works">
                Test
              </button>
            </div>
          }
        />
        <SecRow
          title="Voice"
          control={
            <div className="flex items-center gap-3">
              <NodSelect className="w-64 sm:w-72" value={st.voiceName} onChange={(e) => updateSettings({ voiceName: e.target.value })} aria-label="Voice">
                <option value="">Choose voice</option>
                {voices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </NodSelect>
              <IconButton label="Play voice preview" onClick={preview}>
                <Play size={18} />
              </IconButton>
            </div>
          }
        />
        <SecRow
          title="Spoken replies"
          control={
            <NodSeg
              label="Spoken replies"
              value={st.spokenReplies}
              onChange={(v) => {
                updateSettings({ spokenReplies: v, speakReplies: v !== "off" });
                setMsg(
                  v === "off"
                    ? { kind: "info", text: "Spoken replies are off." }
                    : v === "after-audio"
                      ? { kind: "info", text: "Replies will be spoken after you dictate a message with the microphone." }
                      : { kind: "ok", text: `Spoken replies: ${v === "auto" ? "Auto" : "Always"}.` },
                );
              }}
              options={[["auto", "Auto"], ["after-audio", "After audio"], ["always", "Always"], ["off", "Off"]]}
            />
          }
        />
        {msg && (
          <div className="pb-5">
            <Msg kind={msg.kind}>{msg.text}</Msg>
          </div>
        )}
        <Divider />
        <SecRow
          title="Dictation language"
          desc="Used by the microphone button in chat (browser speech recognition; some browsers send audio to their own service)."
          control={
            <NodSelect className="w-56" value={st.speechLang} onChange={(e) => updateSettings({ speechLang: e.target.value })} aria-label="Dictation language">
              {langs.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NodSelect>
          }
        />
        <SecRow
          title="Speech rate"
          control={
            <div className="flex items-center gap-3">
              <input type="range" min={0.5} max={2} step={0.1} value={st.voiceRate} onChange={(e) => updateSettings({ voiceRate: Number(e.target.value) })} aria-label="Speech rate" className="accent-[var(--accent)]" />
              <span className="w-12 text-sm text-muted">{st.voiceRate.toFixed(1)}×</span>
            </div>
          }
        />
      </div>
      <Divider />
    </>
  );
}

/* ------------------------------ Memory ------------------------------ */

const statusOf = (m: MemoryNote): MemoryStatus => m.status ?? "confirmed";

const FILTERS: { id: "all" | MemoryStatus; label: string; Icon: typeof List | null; dot?: boolean }[] = [
  { id: "all", label: "All", Icon: null },
  { id: "mentioned", label: "Mentioned once", Icon: CircleDashed },
  { id: "learned", label: "Learned", Icon: Contrast },
  { id: "confirmed", label: "Confirmed", Icon: null, dot: true },
  { id: "letgo", label: "Let go", Icon: Ban },
  { id: "skill", label: "Skills", Icon: List },
];

const STATUS_LABEL: Record<MemoryStatus, string> = { mentioned: "Mentioned once", learned: "Learned", confirmed: "Confirmed", letgo: "Let go", skill: "Skill" };

function looksSensitive(text: string): boolean {
  return /\b(health|medical|diagnos|disease|cancer|diabet|pregnan|therap|mental health|depress|anxiet|religion|religious|church|mosque|temple|atheist|christian|muslim|jewish|hindu|politic|election|vote|voting|democrat|republican|abortion|sexual|gender|ethnic|race|racial|union|strike|salary|hiv|covid)\b/i.test(text);
}

function Memory() {
  const s = useAppState();
  const [filter, setFilter] = useState<"all" | MemoryStatus>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftStatus, setDraftStatus] = useState<MemoryStatus>("confirmed");
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const c: Record<MemoryStatus, number> = { mentioned: 0, learned: 0, confirmed: 0, letgo: 0, skill: 0 };
    for (const m of s.memory) c[statusOf(m)]++;
    return c;
  }, [s.memory]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...s.memory]
      .sort((a, b) => b.ts - a.ts)
      .filter((m) => (filter === "all" ? true : statusOf(m) === filter))
      .filter((m) => (!q ? true : m.text.toLowerCase().includes(q)));
  }, [s.memory, filter, query]);

  useEffect(() => {
    if (selectedId && !s.memory.some((m) => m.id === selectedId)) setSelectedId(null);
  }, [s.memory, selectedId]);
  const selected: MemoryNote | null = s.memory.find((m) => m.id === selectedId) ?? visible[0] ?? null;
  useEffect(() => {
    setEditing(false);
    setShowDetails(false);
    setMenuOpen(false);
    if (selected) setEditText(selected.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const saveDraft = () => {
    const t = draft.trim();
    if (!t) return setMsg({ kind: "error", text: "Write the note first." });
    if (t.length > 300) return setMsg({ kind: "error", text: "Notes are limited to 300 characters." });
    if (!s.settings.includeSensitive && looksSensitive(t)) return setMsg({ kind: "error", text: "This looks like a sensitive detail, which you exclude in “Include sensitive details”. Turn that on to save it." });
    if (s.memory.some((m) => m.text.toLowerCase() === t.toLowerCase())) return setMsg({ kind: "error", text: "That note is already saved." });
    const note: MemoryNote = { id: uid("mem"), text: t, ts: Date.now(), status: draftStatus };
    setState((st) => ({ memory: [...st.memory, note] }));
    setDraft("");
    setAdding(false);
    setSelectedId(note.id);
    setMsg({ kind: "ok", text: "Note saved." });
  };

  const saveEdit = () => {
    if (!selected) return;
    const t = editText.trim();
    if (!t) return setMsg({ kind: "error", text: "A note can't be empty — delete it instead." });
    if (t.length > 300) return setMsg({ kind: "error", text: "Notes are limited to 300 characters." });
    if (!s.settings.includeSensitive && looksSensitive(t)) return setMsg({ kind: "error", text: "This looks like a sensitive detail, which you currently exclude." });
    setState((st) => ({ memory: st.memory.map((x) => (x.id === selected.id ? { ...x, text: t } : x)) }));
    setEditing(false);
    setMsg({ kind: "ok", text: "Note updated." });
  };

  const setStatusOf = (stt: MemoryStatus) => {
    if (!selected) return;
    setState((st) => ({ memory: st.memory.map((x) => (x.id === selected.id ? { ...x, status: stt } : x)) }));
    setMenuOpen(false);
    setMsg({ kind: "ok", text: `Marked as ${STATUS_LABEL[stt].toLowerCase()}.` });
  };

  const removeSelected = () => {
    if (!selected) return;
    if (!confirm("Forget this note?")) return;
    setState((st) => ({ memory: st.memory.filter((x) => x.id !== selected.id) }));
    setMenuOpen(false);
    setMsg({ kind: "info", text: "Note forgotten." });
  };

  const exportNotes = () => {
    download(`nudge-memory-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(s.memory.map((m) => ({ text: m.text, status: statusOf(m), savedAt: new Date(m.ts).toISOString(), source: m.sourceText ?? null })), null, 2));
    setMsg({ kind: "ok", text: `Exported ${s.memory.length} note${s.memory.length === 1 ? "" : "s"}.` });
  };

  const importFile = async (f: File) => {
    setMsg(null);
    try {
      const raw = await f.text();
      const parsed: unknown = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : (parsed as { notes?: unknown }).notes;
      if (!Array.isArray(arr)) throw new Error("bad shape");
      const valid: MemoryStatus[] = ["mentioned", "learned", "confirmed", "letgo", "skill"];
      let added = 0;
      let skipped = 0;
      const fresh: MemoryNote[] = [];
      for (const item of arr) {
        const text = typeof item === "string" ? item : typeof (item as { text?: unknown }).text === "string" ? String((item as { text: unknown }).text) : "";
        const t = text.trim().slice(0, 300);
        if (!t) {
          skipped++;
          continue;
        }
        const stt = valid.includes((item as { status?: MemoryStatus }).status as MemoryStatus) ? ((item as { status: MemoryStatus }).status as MemoryStatus) : "confirmed";
        if (s.memory.some((m) => m.text.toLowerCase() === t.toLowerCase()) || fresh.some((m) => m.text.toLowerCase() === t.toLowerCase())) {
          skipped++;
          continue;
        }
        fresh.push({ id: uid("mem"), text: t, ts: Date.now(), status: stt });
        added++;
      }
      if (fresh.length) setState((st) => ({ memory: [...st.memory, ...fresh] }));
      setMsg(added ? { kind: "ok", text: `Imported ${added} note${added === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped as duplicates or empty)` : ""}.` } : { kind: "info", text: "Nothing new to import — all notes were duplicates or empty." });
    } catch {
      setMsg({ kind: "error", text: "Couldn't import that file. It should be JSON: an array of notes like [{\"text\": \"…\", \"status\": \"confirmed\"}]." });
    }
  };

  return (
    <>
      <H>Memory</H>
      <div className="mt-5 flex flex-wrap gap-x-10 gap-y-4">
        <label className="flex cursor-pointer items-center gap-3 text-[15px]">
          <Toggle label="Save new notes" checked={s.settings.memoryEnabled} onChange={(v) => updateSettings({ memoryEnabled: v })} />
          Save new notes
        </label>
        <div className="flex items-start gap-3">
          <span className="pt-0.5">
            <Toggle label="Include sensitive details" checked={s.settings.includeSensitive} onChange={(v) => updateSettings({ includeSensitive: v })} />
          </span>
          <span className="text-[15px]">
            Include sensitive details
            <span className="block text-sm text-muted">Such as health, religion and politics</span>
          </span>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <span className="relative inline-flex min-w-0 flex-1 items-center sm:max-w-md">
          <Search size={18} className="pointer-events-none absolute left-4 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search notes" className="w-full rounded-full border border-line bg-transparent py-2.5 pl-11 pr-4 text-[15px] outline-none transition placeholder:text-muted focus:border-accent" />
        </span>
        <div className="ml-auto flex items-center gap-5">
          <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-2 text-[15px] text-fg/80 transition hover:text-fg">
            <Download size={18} /> Import
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
          <button onClick={exportNotes} disabled={!s.memory.length} className="inline-flex items-center gap-2 text-[15px] text-fg/80 transition hover:text-fg disabled:opacity-40">
            <Upload size={18} /> Export
          </button>
          <button onClick={() => { setAdding(true); setMsg(null); }} className="inline-flex items-center gap-1.5 rounded-full bg-accent px-5 py-2.5 text-[15px] font-semibold text-accentfg transition hover:brightness-110">
            <Plus size={17} /> Add note
          </button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Filter notes">
        {FILTERS.map(({ id, label, Icon, dot }) => {
          const n = id === "all" ? s.memory.length : counts[id];
          const active = filter === id;
          return (
            <button
              key={id}
              onClick={() => setFilter(id)}
              aria-pressed={active}
              className={cn("inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm transition", active ? "bg-maroon font-medium text-maroonfg" : "text-fg/75 hover:bg-fg/10 hover:text-fg")}
            >
              {Icon && <Icon size={15} />}
              {dot && <span className="h-3 w-3 rounded-full bg-current" aria-hidden />}
              {label}
              <span className={cn("rounded-full px-2 py-0.5 text-xs", active ? "bg-black/30" : "bg-fg/10 text-muted")}>{n}</span>
            </button>
          );
        })}
      </div>

      {msg && (
        <div className="mt-4">
          <Msg kind={msg.kind}>{msg.text}</Msg>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="px-1 pb-2 text-[15px] text-fg/80">About you</div>
          {visible.length === 0 ? (
            <p className="py-6 text-sm text-muted">{s.memory.length === 0 ? "No notes yet. Say “remember that …” in chat, or add one yourself." : "No notes match this filter."}</p>
          ) : (
            <ul className="space-y-2">
              {visible.map((m) => {
                const active = selected?.id === m.id;
                return (
                  <li key={m.id}>
                    <button onClick={() => setSelectedId(m.id)} aria-current={active} className={cn("flex w-full items-center gap-3 rounded-full px-4 py-3 text-left text-[15px] transition", active ? "bg-maroon font-medium text-maroonfg" : "text-fg/80 hover:bg-fg/[0.07]")}>
                      <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-current" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{m.text}</span>
                      <span className={cn("shrink-0 text-sm", active ? "text-maroonfg/80" : "text-muted")}>{STATUS_LABEL[statusOf(m)]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="min-w-0">
          {selected ? (
            <div className="rounded-2xl border border-line bg-card p-6">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 rounded-full bg-fg/10 px-4 py-1.5 text-sm">
                  <span className="h-3.5 w-3.5 rounded-full bg-fg" aria-hidden /> {STATUS_LABEL[statusOf(selected)]}
                </span>
                <div className="relative">
                  <IconButton label="Note actions" onClick={() => setMenuOpen((o) => !o)}>
                    <MoreHorizontal size={20} />
                  </IconButton>
                  {menuOpen && (
                    <div className="absolute right-0 z-10 mt-1 w-52 overflow-hidden rounded-xl border border-line bg-card py-1 shadow-2xl" role="menu">
                      {(["mentioned", "learned", "confirmed", "letgo", "skill"] as MemoryStatus[]).map((stt) => (
                        <button key={stt} role="menuitem" onClick={() => setStatusOf(stt)} className="block w-full px-4 py-2 text-left text-sm hover:bg-fg/10">
                          Mark as {STATUS_LABEL[stt].toLowerCase()}
                        </button>
                      ))}
                      <div className="my-1 border-t border-line" />
                      <button role="menuitem" onClick={removeSelected} className="block w-full px-4 py-2 text-left text-sm text-danger hover:bg-fg/10">
                        Forget this note
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {editing ? (
                <div className="mt-5">
                  <TextArea value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="Edit note" rows={4} />
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="primary" onClick={saveEdit}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setEditText(selected.text); }}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-5 whitespace-pre-wrap text-[17px] font-medium leading-relaxed">{selected.text}</p>
              )}
              {!editing && (
                <div className="mt-5">
                  <Button size="sm" onClick={() => setEditing(true)}>
                    <Pencil size={15} /> Edit
                  </Button>
                </div>
              )}
              <div className="mt-5 border-t border-line pt-4">
                <button onClick={() => setShowDetails((d) => !d)} aria-expanded={showDetails} className="flex w-full items-center justify-between text-[15px] text-fg/80 hover:text-fg">
                  Details <ChevronDown size={18} className={cn("transition", showDetails && "rotate-180")} />
                </button>
                {showDetails && (
                  <dl className="mt-3 space-y-1.5 text-sm text-muted">
                    <div className="flex gap-2">
                      <dt>Saved</dt>
                      <dd>{new Date(selected.ts).toLocaleString()}</dd>
                    </div>
                    {selected.sourceText && (
                      <div className="flex gap-2">
                        <dt className="shrink-0">From your message</dt>
                        <dd className="truncate">“{selected.sourceText}”</dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-line p-6 text-sm text-muted">Select a note to see it here.</p>
          )}
        </div>
      </div>
      <Divider />
      {adding && (
        <Modal
          title="Add note"
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveDraft}>
                Save note
              </Button>
            </>
          }
        >
          <Field label="Note" help="One short fact or preference, up to 300 characters.">
            <TextArea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Prefers short answers on weekday mornings" rows={3} />
          </Field>
          <Field label="Status">
            <NodSelect value={draftStatus} onChange={(e) => setDraftStatus(e.target.value as MemoryStatus)} aria-label="Note status">
              {(["mentioned", "learned", "confirmed", "letgo", "skill"] as MemoryStatus[]).map((stt) => (
                <option key={stt} value={stt}>
                  {STATUS_LABEL[stt]}
                </option>
              ))}
            </NodSelect>
          </Field>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------ Computer use ------------------------------ */

function Computer() {
  const { settings: st } = useAppState();
  return (
    <>
      <H>Computer use</H>
      <div className="mt-2">
        <SecRow title="Let Nudge use apps on this computer" control={<Toggle label="Let Nudge use apps on this computer" checked={st.computerUse} onChange={(v) => updateSettings({ computerUse: v })} />} />
        <p className="-mt-2 max-w-4xl text-[15px] leading-relaxed text-fg/80">
          Experimental. Nudge opens an app only when your request names it or needs it, and asks before a step that sends, saves over, deletes or buys anything. Browsers and code editors stay view-only; known
          terminals, system settings, File Explorer and password managers are never used. To keep Nudge out of any other app, tell Nudge.
        </p>
        <p className="mt-3 max-w-4xl text-sm text-muted" role="status">
          {st.computerUse
            ? "On: requests to this computer (localhost and your local network) are allowed — every write still needs your approval."
            : "Off: requests to localhost and your local network are blocked. Turn it on to reach apps on this computer."}
        </p>
      </div>
      <div className="mt-8">
        <Divider />
      </div>
    </>
  );
}

/* ------------------------------ Privacy & data ------------------------------ */

function Privacy() {
  const s = useAppState();
  const [secrets, setSecrets] = useState(false);
  const [showDataUse, setShowDataUse] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const exportData = () => {
    try {
      const st = structuredClone(getState());
      if (!secrets) {
        st.connections = st.connections.map((c) => ({ ...c, apiKey: "" }));
        st.apps = st.apps.map((a) => {
          const entry = CATALOG.find((c) => c.type === a.type);
          const secretKeys = new Set((entry?.fields ?? []).filter((f) => f.secret).map((f) => f.key));
          return { ...a, config: Object.fromEntries(Object.entries(a.config).map(([k, v]) => [k, secretKeys.has(k) ? "" : v])) };
        });
        if (st.telegram) st.telegram.token = "";
      }
      download(`nudge-data-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), includesSecrets: secrets, vaultCiphertext: localStorage.getItem("nudge.vault.v1"), state: st }, null, 2));
      setMsg({ kind: "ok", text: secrets ? "Exported everything, including secrets. Store the file somewhere safe." : "Exported your data without secrets." });
    } catch {
      setMsg({ kind: "error", text: "Export failed in this browser. Try again." });
    }
  };
  return (
    <>
      <div className="flex items-baseline justify-between gap-4">
        <H>Privacy &amp; data</H>
        <button onClick={() => setShowDataUse(true)} className="shrink-0 text-[15px] text-accent hover:brightness-110">
          How Nudge uses your data
        </button>
      </div>
      <div className="mt-2">
        <SecRow
          title="Share usage data"
          desc="Share how you use Nudge, including your onboarding answers and your email if you gave it, without your messages or screen recordings."
          control={<Toggle label="Share usage data" checked={s.settings.shareUsage} onChange={(v) => { updateSettings({ shareUsage: v }); setMsg(v ? { kind: "ok", text: "Thanks — sharing is on. This browser build still keeps everything on this device." } : { kind: "info", text: "Sharing is off." }); }} />}
        />
        {s.settings.shareUsage && (
          <Card className="mb-6 p-5 text-sm leading-relaxed text-muted">
            Sharing is on. This browser build has no analytics endpoint, so everything below stays on this device and nothing is sent anywhere: {s.messages.length} messages · {s.schedules.length} schedules ·{" "}
            {s.usage.length} usage rows · {s.memory.length} notes.
          </Card>
        )}
        {msg && (
          <div className="pb-5">
            <Msg kind={msg.kind}>{msg.text}</Msg>
          </div>
        )}
      </div>
      <Divider />
      <Card className="mb-2 mt-6 p-5 text-sm leading-relaxed text-muted">
        <b className="text-fg">Where your data lives.</b> Chat, memory, schedules, usage, keys and the encrypted Vault are stored in this browser&apos;s local storage only. There is no Nudge server and no analytics. Your model
        provider receives the messages and tool results each request needs; apps you connect receive the requests you approve.
      </Card>
      <SecRow
        title="CORS proxy"
        desc="Some APIs (Notion, many websites) refuse browser requests. Route tool requests through a proxy you control. The proxy sees those requests, including credentials in them. Model calls and Telegram never use it."
        control={<Toggle label="Use CORS proxy for tools" checked={s.settings.useProxy} onChange={(v) => updateSettings({ useProxy: v })} />}
      />
      <Field label="Proxy URL template" help="Use {url} where the encoded target URL goes, e.g. https://my-proxy.example.com/?u={url}. Without {url} the target is appended.">
        <TextInput value={s.settings.proxyTemplate} onChange={(e) => updateSettings({ proxyTemplate: e.target.value })} placeholder="https://my-proxy.example.com/?u={url}" />
      </Field>
      <Divider />
      <SecRow
        title="Export my data"
        desc="Download everything as JSON. Secrets (API keys, tokens) are left out unless you include them."
        control={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={secrets} onChange={(e) => setSecrets(e.target.checked)} className="accent-[var(--accent)]" /> include secrets
            </label>
            <Button size="sm" onClick={exportData}>
              Export
            </Button>
          </div>
        }
      />
      <SecRow
        title="Remove all data"
        desc="Deletes the conversation, memory, schedules, usage, connections, app credentials and the Vault from this browser."
        control={
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              if (confirm("Delete ALL Nudge data from this browser? This cannot be undone.")) {
                wipeAll();
                flushNow();
                location.reload();
              }
            }}
          >
            Remove all data
          </Button>
        }
      />
      <Divider />
      {showDataUse && (
        <Modal title="How Nudge uses your data" onClose={() => setShowDataUse(false)}>
          <div className="space-y-3 text-sm leading-relaxed text-fg/85">
            <p>Everything you see in Nudge — chat, memory, schedules, usage history, keys and the encrypted Vault — lives in this browser&apos;s local storage. There is no Nudge server and no analytics.</p>
            <p>When you send a message, your model provider receives the conversation and tool results that request needs, under that provider&apos;s own terms. Apps you connect receive only the requests you approve.</p>
            <p>“Share usage data” records your preference for anonymous product statistics. This browser build has no endpoint to send them to, so nothing ever leaves this device.</p>
            <p>You can export your data at any time above, or remove all of it with “Remove all data”.</p>
          </div>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------ Rules (existing) ------------------------------ */

function Rules() {
  const s = useAppState();
  const tools = allTools("chat").filter(isWriteTool);
  return (
    <>
      <H>Rules</H>
      <div className="mt-6">
        <Field label="Standing rules" help="Plain-language instructions added to every chat and schedule, e.g. “Never email anyone outside my company.” They guide the model; they are not a hard security boundary.">
          <TextArea value={s.settings.rules} onChange={(e) => updateSettings({ rules: e.target.value })} placeholder="Always ask me before…" />
        </Field>
      </div>
      <h3 className="mb-1 mt-8 text-[17px] font-semibold">Run without asking</h3>
      <p className="mb-3 text-sm text-muted">By default every action that changes something waits for your approval. Turn a tool on to let it run directly, also in schedules. Use with care.</p>
      <div className="divide-y divide-line rounded-2xl border border-line bg-card px-5">
        {tools.map((t) => (
          <div key={t.name} className="flex items-center justify-between gap-6 py-4">
            <div className="min-w-0">
              <div className="font-medium">{t.label}</div>
              <div className="mt-0.5 font-mono text-xs text-muted">{t.name}</div>
            </div>
            <div className="shrink-0">
              <Toggle label={`Run ${t.label} without asking`} checked={!!s.settings.allowWithoutAsking[t.name]} onChange={(v) => updateSettings({ allowWithoutAsking: { ...s.settings.allowWithoutAsking, [t.name]: v } })} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------ root ------------------------------ */

export default function Settings() {
  const { section, go, back } = useNav();
  useEffect(() => {
    const flush = () => flushNow();
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flushNow();
    };
  }, []);
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-line p-5 sm:p-6 md:w-72 md:border-b-0 md:border-r">
        <h1 className="mb-6 px-2 text-[26px] font-semibold tracking-tight">Settings</h1>
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto md:flex-col">
          {SECTIONS.map(({ id, label, Icon }) => (
            <button
              key={id}
              aria-current={section === id ? "page" : undefined}
              onClick={() => go("settings", { section: id })}
              className={cn("flex shrink-0 items-center gap-3 rounded-full px-4 py-3 text-[15px] transition", section === id ? "bg-maroon font-medium text-maroonfg" : "text-fg/80 hover:bg-fg/10")}
            >
              <Icon size={20} /> {label}
            </button>
          ))}
        </nav>
        <button onClick={back} className="mt-4 flex items-center gap-2 px-4 py-3 text-sm text-muted hover:text-fg md:mt-auto">
          <ArrowLeft size={18} /> Back
        </button>
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-6 py-10 sm:px-10">
          {section === "general" && <General />}
          {section === "notifications" && <Notifications />}
          {section === "models" && <Models />}
          {section === "voice" && <Voice />}
          {section === "memory" && <Memory />}
          {section === "computer" && <Computer />}
          {section === "privacy" && <Privacy />}
          {section === "rules" && <Rules />}
        </div>
      </div>
    </div>
  );
}
