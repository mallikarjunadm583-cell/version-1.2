import { useMemo, useState } from "react";
import { CalendarDays, ChevronDown, Pencil, Play, Plus, Square, Trash2, MessageSquare } from "lucide-react";
import { Button, Card, Field, IconButton, Modal, Page, Select, TextArea, TextInput, Toggle } from "../components/ui";
import { Md } from "../components/Md";
import { cn } from "../utils/cn";
import { useNav } from "../nav";
import { connectionFor, setState, uid, useAppState, useEph } from "../lib/store";
import { connectionReady, runSchedule, stopScheduleRun } from "../lib/runtime";
import { createSchedule } from "../lib/tools";
import { describeTiming, formatCost, formatDateTime, nextRun, zonedParts, zonedToUtc } from "../lib/time";
import type { Schedule, Timing } from "../lib/types";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface Draft {
  name: string;
  instruction: string;
  kind: Timing["kind"];
  time: string;
  days: number[];
  minutes: number;
  at: string;
}

const emptyDraft = (): Draft => ({ name: "", instruction: "", kind: "weekdays", time: "08:00", days: [5], minutes: 60, at: "" });

function draftFrom(s: Schedule, tz: string): Draft {
  const d = emptyDraft();
  d.name = s.name;
  d.instruction = s.instruction;
  d.kind = s.timing.kind;
  if (s.timing.kind === "once") {
    const p = zonedParts(s.timing.at, tz);
    const z = (n: number) => String(n).padStart(2, "0");
    d.at = `${p.y}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`;
  } else if (s.timing.kind === "interval") d.minutes = s.timing.minutes;
  else {
    d.time = s.timing.time;
    if (s.timing.kind === "weekly") d.days = s.timing.days;
  }
  return d;
}

function timingFromDraft(d: Draft, tz: string): Timing | string {
  switch (d.kind) {
    case "once": {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(d.at);
      if (!m) return "Pick a date and time.";
      const at = zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], tz);
      if (at <= Date.now()) return "That time has already passed.";
      return { kind: "once", at };
    }
    case "interval":
      if (!(d.minutes >= 5)) return "Use an interval of at least 5 minutes.";
      return { kind: "interval", minutes: Math.round(d.minutes) };
    case "weekly":
      if (!d.days.length) return "Pick at least one day.";
      return { kind: "weekly", time: d.time, days: [...d.days].sort() };
    default:
      return { kind: d.kind, time: d.time };
  }
}

function ScheduleModal({ initial, editing, onClose }: { initial: Draft; editing: Schedule | null; onClose: () => void }) {
  const s = useAppState();
  const tz = s.settings.timezone;
  const [d, setD] = useState(initial);
  const [err, setErr] = useState("");
  const timing = timingFromDraft(d, tz);
  const preview = typeof timing === "string" ? null : nextRun(timing, Date.now(), tz);

  const save = () => {
    if (!d.name.trim()) return setErr("Give the schedule a name.");
    if (!d.instruction.trim()) return setErr("Describe what Nudge should do on each run.");
    if (typeof timing === "string") return setErr(timing);
    if (editing) {
      setState((st) => ({
        schedules: st.schedules.map((x) =>
          x.id === editing.id ? { ...x, name: d.name.trim(), instruction: d.instruction.trim(), timing, nextRun: x.enabled ? nextRun(timing, Date.now(), tz) : x.nextRun } : x,
        ),
      }));
    } else createSchedule(d.name, d.instruction, timing);
    onClose();
  };

  return (
    <Modal
      title={editing ? "Edit schedule" : "New schedule"}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            {editing ? "Save changes" : "Create schedule"}
          </Button>
        </>
      }
    >
      <Field label="Name">
        <TextInput value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Morning brief" />
      </Field>
      <Field label="Instructions" help="What should Nudge do on each run? A watch can say “tell me only if the price changes”.">
        <TextArea value={d.instruction} onChange={(e) => setD({ ...d, instruction: e.target.value })} placeholder="Summarize the top three stories about …" />
      </Field>
      <Field label="Repeats">
        <Select value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Timing["kind"] })}>
          <option value="once">One time</option>
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekly">Certain days of the week</option>
          <option value="interval">Every N minutes</option>
        </Select>
      </Field>
      {d.kind === "once" && (
        <Field label={`Date and time (${tz})`}>
          <TextInput type="datetime-local" value={d.at} onChange={(e) => setD({ ...d, at: e.target.value })} />
        </Field>
      )}
      {(d.kind === "daily" || d.kind === "weekdays" || d.kind === "weekly") && (
        <Field label={`Time (${tz})`}>
          <TextInput type="time" value={d.time} onChange={(e) => setD({ ...d, time: e.target.value || "08:00" })} />
        </Field>
      )}
      {d.kind === "weekly" && (
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Days">
          {WEEKDAYS.map((w, i) => (
            <button
              key={w}
              aria-pressed={d.days.includes(i)}
              onClick={() => setD({ ...d, days: d.days.includes(i) ? d.days.filter((x) => x !== i) : [...d.days, i] })}
              className={cn("rounded-full px-3.5 py-1.5 text-sm", d.days.includes(i) ? "bg-accent text-accentfg" : "bg-fg/10 text-muted hover:text-fg")}
            >
              {w}
            </button>
          ))}
        </div>
      )}
      {d.kind === "interval" && (
        <Field label="Minutes between runs" help="Minimum 5. Runs only while Nudge is open.">
          <TextInput type="number" min={5} value={d.minutes} onChange={(e) => setD({ ...d, minutes: Number(e.target.value) })} />
        </Field>
      )}
      <p className="text-sm text-muted">{preview ? `Next run: ${formatDateTime(preview, s.settings)}` : typeof timing === "string" ? timing : ""}</p>
      {err && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {err}
        </p>
      )}
    </Modal>
  );
}

const IDEAS: { title: string; sub: string; draft: Partial<Draft> }[] = [
  {
    title: "Send me a short news brief on my industry",
    sub: "Weekdays",
    draft: { name: "Industry news brief", instruction: "Write a short brief (5 bullet points) of the most important recent news in my industry. If you don't know my industry from your notes, ask me in your reply instead of guessing.", kind: "weekdays", time: "08:00" },
  },
  {
    title: "Remind me to plan my week",
    sub: "Fridays",
    draft: { name: "Plan my week", instruction: "Remind me to plan next week. Give me 5 short questions to answer so the plan is quick.", kind: "weekly", days: [5], time: "16:00" },
  },
  {
    title: "Watch a page and tell me when it changes",
    sub: "Every hour · Edit the URL first",
    draft: { name: "Page watch", instruction: "Fetch https://example.com and compare it with the previous result. Tell me only if something meaningful changed, otherwise reply NO_UPDATE.", kind: "interval", minutes: 60 },
  },
];

function RunStatus({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    ok: ["Done", "text-ok"],
    quiet: ["Quiet", "text-muted"],
    failed: ["Failed", "text-danger"],
    running: ["Working", "text-accent"],
  };
  const [t, c] = map[status] ?? [status, ""];
  return <span className={cn("text-xs font-medium", c)}>{t}</span>;
}

function ScheduleRow({ sch, open, onToggleOpen, onOpen, onEdit }: { sch: Schedule; open: boolean; onToggleOpen: () => void; onOpen: () => void; onEdit: () => void }) {
  const s = useAppState();
  const eph = useEph();
  const { go } = useNav();
  const runs = useMemo(() => s.runs.filter((r) => r.scheduleId === sch.id).sort((a, b) => b.ts - a.ts), [s.runs, sch.id]);
  const [sel, setSel] = useState<string | null>(null);
  const running = eph.runningSchedules.includes(sch.id);
  const selected = runs.find((r) => r.id === sel) ?? runs[0];
  const cost30 = runs.filter((r) => r.ts > Date.now() - 30 * 86400_000).reduce<number | null>((a, r) => (r.cost === null ? a : (a ?? 0) + r.cost), null);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-3 px-5 py-4">
        <button onClick={onToggleOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <ChevronDown size={18} className={cn("shrink-0 text-muted transition", !open && "-rotate-90")} />
          <div className="min-w-0">
            <div className="truncate font-medium">{sch.name}</div>
            <div className="truncate text-sm text-muted">
              {describeTiming(sch.timing, s.settings)} · {sch.nextRun && sch.enabled ? `Next ${formatDateTime(sch.nextRun, s.settings)}` : sch.enabled ? "Finished" : "Paused"}
            </div>
          </div>
        </button>
        {running ? (
          <Button size="sm" variant="soft" onClick={() => stopScheduleRun(sch.id)}>
            <Square size={12} fill="currentColor" /> Stop
          </Button>
        ) : (
          <IconButton
            label="Run now"
            onClick={() => {
              onOpen();
              setSel(null);
              void runSchedule(sch.id, true);
            }}
          >
            <Play size={17} />
          </IconButton>
        )}
        <Toggle
          label={sch.enabled ? "Pause schedule" : "Resume schedule"}
          checked={sch.enabled}
          onChange={(v) =>
            setState((st) => ({
              schedules: st.schedules.map((x) => (x.id === sch.id ? { ...x, enabled: v, nextRun: v ? nextRun(x.timing, Date.now(), st.settings.timezone) : x.nextRun } : x)),
            }))
          }
        />
      </div>
      {open && (
        <div className="border-t border-line px-5 py-4">
          <p className="whitespace-pre-wrap text-sm">{sch.instruction}</p>
          <p className="mt-2 text-xs text-muted">Last 30 days: {formatCost(cost30)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={onEdit}>
              <Pencil size={14} /> Edit schedule
            </Button>
            <Button size="sm" onClick={() => go("chat", { prefill: `Change my schedule “${sch.name}” (${sch.id}) so that ` })}>
              <MessageSquare size={14} /> Ask Nudge
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (confirm(`Delete “${sch.name}”? Future runs stop; past activity stays in Usage.`)) setState((st) => ({ schedules: st.schedules.filter((x) => x.id !== sch.id) }));
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
          </div>
          <h3 className="mb-2 mt-6 text-sm font-medium">Runs</h3>
          {runs.length === 0 ? (
            <p className="text-sm text-muted">No runs yet. Select the play button to run it now.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <ul className="max-h-72 space-y-1 overflow-y-auto">
                {runs.slice(0, 30).map((r) => (
                  <li key={r.id}>
                    <button onClick={() => setSel(r.id)} className={cn("w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-fg/5", selected?.id === r.id && "bg-fg/10")}>
                      <div className="flex justify-between">
                        <span>{formatDateTime(r.ts, s.settings)}</span>
                        <RunStatus status={r.status} />
                      </div>
                      <div className="truncate text-xs text-muted">
                        {r.manual ? "Run now · " : ""}
                        {r.result.replace(/[*_`#>|]/g, "").replace(/\s+/g, " ").slice(0, 70) || "…"} · {formatCost(r.cost)}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              {selected && (
                <div className="max-h-72 overflow-y-auto rounded-xl bg-fg/5 p-4">
                  {selected.status === "running" ? <p className="text-sm text-muted">Working…</p> : <Md text={selected.result} />}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export default function Scheduled() {
  const s = useAppState();
  const { go } = useNav();
  const [modal, setModal] = useState<{ draft: Draft; editing: Schedule | null } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const conn = connectionFor(s, "schedule");
  const active = s.schedules.filter((x) => !(x.timing.kind === "once" && x.nextRun === null));
  const inactive = s.schedules.filter((x) => x.timing.kind === "once" && x.nextRun === null);

  return (
    <Page
      title="Scheduled"
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={() => go("settings", { section: "rules" })}>
            Rules
          </Button>
          {s.schedules.length > 0 && (
            <Button variant="primary" size="sm" onClick={() => setModal({ draft: emptyDraft(), editing: null })}>
              <Plus size={16} /> New schedule
            </Button>
          )}
        </>
      }
    >
      <p className="mb-6 rounded-2xl bg-fg/5 px-4 py-3 text-sm text-muted">
        Schedules run while this tab is open and your computer is awake. A run that comes due while Nudge is closed runs once when you open it again.
        {!connectionReady(conn) && (
          <>
            {" "}
            <button className="text-accent underline" onClick={() => go("settings", { section: "models" })}>
              Connect a model
            </button>{" "}
            first or runs will fail.
          </>
        )}
      </p>

      {s.schedules.length === 0 ? (
        <div className="flex flex-col items-center py-10 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-maroon text-maroonfg">
            <CalendarDays size={38} />
          </div>
          <h2 className="mt-6 text-2xl font-semibold">Your first schedule</h2>
          <p className="mt-3 max-w-md text-muted">Set up a reminder, a regular summary or a check-in. Nudge will help you work out what to do and when.</p>
          <Button variant="primary" className="mt-6" onClick={() => setModal({ draft: emptyDraft(), editing: null })}>
            <Plus size={18} /> New schedule
          </Button>
          <button className="mt-3 text-sm text-muted hover:text-fg" onClick={() => go("chat", { prefill: "I'd like to set up a schedule. " })}>
            Start with a conversation.
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {active.map((x) => (
            <ScheduleRow key={x.id} sch={x} open={open === x.id || s.schedules.length === 1} onToggleOpen={() => setOpen(open === x.id ? null : x.id)} onOpen={() => setOpen(x.id)} onEdit={() => setModal({ draft: draftFrom(x, s.settings.timezone), editing: x })} />
          ))}
          {inactive.length > 0 && (
            <>
              <h2 className="pt-4 text-sm font-medium text-muted">Inactive</h2>
              {inactive.map((x) => (
                <ScheduleRow key={x.id} sch={x} open={open === x.id} onToggleOpen={() => setOpen(open === x.id ? null : x.id)} onOpen={() => setOpen(x.id)} onEdit={() => setModal({ draft: draftFrom(x, s.settings.timezone), editing: x })} />
              ))}
            </>
          )}
        </div>
      )}

      <h2 className="mb-3 mt-14 text-sm text-muted">Or start from an idea</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {IDEAS.map((i) => (
          <button key={i.title} onClick={() => setModal({ draft: { ...emptyDraft(), ...i.draft }, editing: null })} className="rounded-2xl border border-line bg-card p-5 text-left transition hover:border-accent/60 hover:bg-cardh">
            <div className="font-medium leading-snug">{i.title}</div>
            <div className="mt-2 text-sm text-muted">{i.sub}</div>
          </button>
        ))}
      </div>

      {modal && <ScheduleModal key={modal.editing?.id ?? uid("new")} initial={modal.draft} editing={modal.editing} onClose={() => setModal(null)} />}
    </Page>
  );
}
