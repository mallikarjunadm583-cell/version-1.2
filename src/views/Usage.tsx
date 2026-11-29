import { useMemo, useState } from "react";
import { ChevronRight, Download, MessageCircle, CalendarDays, Send } from "lucide-react";
import { Button, Page } from "../components/ui";
import { cn } from "../utils/cn";
import { updateSettings, useAppState } from "../lib/store";
import { dayLabel, formatCost, formatDateTime, formatTime, sameMonth } from "../lib/time";
import { download } from "../components/ui";
import { monthSpend } from "../lib/runtime";
import type { UsageEntry } from "../lib/types";

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function usageToCsv(rows: UsageEntry[]) {
  const head = ["time", "source", "title", "provider", "model", "input_tokens", "output_tokens", "cost_usd", "error", "actions"];
  const lines = rows.map((r) =>
    [new Date(r.ts).toISOString(), r.kind, r.title, r.provider, r.model, r.inputTokens, r.outputTokens, r.cost ?? "", r.error ?? "", r.actions.map((a) => `${a.label} (${a.basis}; ${a.outcome})`).join(" | ")].map(csvCell).join(","),
  );
  return [head.join(","), ...lines].join("\n");
}

export default function Usage() {
  const s = useAppState();
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [limitText, setLimitText] = useState("");
  const tz = s.settings.timezone;
  const now = Date.now();
  const spent = monthSpend(now);
  const month = new Intl.DateTimeFormat(undefined, { month: "long", timeZone: tz }).format(now);
  const monthTokens = s.usage.filter((u) => sameMonth(u.ts, now, tz)).reduce((a, u) => a + u.inputTokens + u.outputTokens, 0);
  const unpriced = s.usage.some((u) => u.cost === null && sameMonth(u.ts, now, tz));

  const groups = useMemo(() => {
    const out: { label: string; rows: UsageEntry[] }[] = [];
    for (const u of [...s.usage].sort((a, b) => b.ts - a.ts)) {
      const label = dayLabel(u.ts, s.settings, now);
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(u);
      else out.push({ label, rows: [u] });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.usage, s.settings]);

  const saveLimit = () => {
    const n = Number(limitText);
    if (Number.isFinite(n) && n >= 0) updateSettings({ monthlyLimit: n });
    setEditing(false);
  };

  return (
    <Page
      title="Usage"
      wide
      actions={
        <Button variant="ghost" size="sm" disabled={!s.usage.length} onClick={() => download(`nudge-usage-${new Date().toISOString().slice(0, 10)}.csv`, usageToCsv(s.usage), "text/csv")}>
          <Download size={16} /> Export
        </Button>
      }
    >
      <p className="text-3xl font-light tracking-tight text-muted">
        Your usage is <span className="text-fg">{formatCost(unpriced && spent === 0 ? null : spent).replace("No price", "$0.00")}</span> of{" "}
        {editing ? (
          <input
            autoFocus
            value={limitText}
            onChange={(e) => setLimitText(e.target.value)}
            onBlur={saveLimit}
            onKeyDown={(e) => (e.key === "Enter" ? saveLimit() : e.key === "Escape" && setEditing(false))}
            aria-label="Monthly limit in dollars"
            className="w-28 rounded-lg border border-accent bg-field px-2 text-fg outline-none"
          />
        ) : (
          <button
            className="text-fg underline decoration-dotted underline-offset-8"
            title="Click to change the monthly limit. Nudge stops calling models once it's reached (0 = no limit)."
            onClick={() => {
              setLimitText(String(s.settings.monthlyLimit));
              setEditing(true);
            }}
          >
            {s.settings.monthlyLimit > 0 ? `$${s.settings.monthlyLimit}` : "no limit"}
          </button>
        )}{" "}
        in {month}.
      </p>
      <p className="mt-2 text-sm text-muted">
        {monthTokens.toLocaleString()} tokens this month.{" "}
        {unpriced && "Some calls have no price: set the price per million tokens for your model in Settings → Models to include them."}
      </p>

      {groups.length === 0 && <p className="mt-16 text-center text-muted">Nothing here yet. Every model call and action appears here with what allowed it.</p>}

      {groups.map((g) => (
        <section key={g.label} className="mt-10">
          <h2 className="mb-2 text-sm text-muted">{g.label}</h2>
          <ul>
            {g.rows.map((u) => {
              const Icon = u.kind === "schedule" ? CalendarDays : u.kind === "telegram" ? Send : MessageCircle;
              const isOpen = open === u.id;
              return (
                <li key={u.id} className="border-b border-line/60 last:border-0">
                  <button onClick={() => setOpen(isOpen ? null : u.id)} aria-expanded={isOpen} className="flex w-full items-center gap-4 rounded-xl px-2 py-3 text-left hover:bg-fg/5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fg/10 text-fg/80">
                      <Icon size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{u.title || "(no title)"}</span>
                      <span className="block truncate text-sm text-muted">
                        {formatTime(u.ts, s.settings)}
                        {u.error && <span className="text-danger"> · {u.error}</span>}
                      </span>
                    </span>
                    <span className="text-sm text-muted">{formatCost(u.cost)}</span>
                    <ChevronRight size={18} className={cn("text-muted transition", isOpen && "rotate-90")} />
                  </button>
                  {isOpen && (
                    <div className="mb-3 ml-[52px] space-y-2 rounded-2xl bg-fg/5 p-4 text-sm">
                      <div className="text-muted">
                        {formatDateTime(u.ts, s.settings)} · {u.provider} / {u.model} · {u.inputTokens.toLocaleString()} in, {u.outputTokens.toLocaleString()} out
                      </div>
                      {u.error && <div className="text-danger">{u.error}</div>}
                      {u.actions.length === 0 ? (
                        <div className="text-muted">No actions.</div>
                      ) : (
                        <ul className="space-y-1">
                          {u.actions.map((a, i) => (
                            <li key={i}>
                              <b>{a.label}</b>
                              <span className={cn("ml-2", a.outcome === "failed" ? "text-danger" : a.outcome === "declined" ? "text-muted" : "text-ok")}>{a.outcome === "ok" ? "done" : a.outcome}</span>
                              <span className="text-muted"> · {a.basis}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Page>
  );
}
