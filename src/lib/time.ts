import type { Settings, Timing } from "./types";

/** Offset (ms) of `tz` from UTC at instant `ts`. */
export function tzOffset(ts: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const p: Record<string, number> = {};
  for (const part of dtf.formatToParts(new Date(ts))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Wall-clock time in `tz` -> UTC epoch ms. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  let ts = guess - tzOffset(guess, tz);
  const off2 = tzOffset(ts, tz);
  ts = guess - off2;
  return ts;
}

export function zonedParts(ts: number, tz: string) {
  const off = tzOffset(ts, tz);
  const d = new Date(ts + off);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

export function parseHM(t: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return [8, 0];
  return [Math.min(23, Number(m[1])), Math.min(59, Number(m[2]))];
}

/** Next fire time strictly after `after`, or null (finished one-time schedule). */
export function nextRun(timing: Timing, after: number, tz: string): number | null {
  if (timing.kind === "once") return timing.at > after ? timing.at : null;
  if (timing.kind === "interval") return after + Math.max(1, timing.minutes) * 60_000;

  const [h, mi] = parseHM(timing.time);
  const base = zonedParts(after, tz);
  for (let i = 0; i <= 8; i++) {
    // civil-date arithmetic, independent of DST
    const civil = new Date(Date.UTC(base.y, base.mo - 1, base.d + i));
    const y = civil.getUTCFullYear();
    const mo = civil.getUTCMonth() + 1;
    const d = civil.getUTCDate();
    const dow = civil.getUTCDay();
    if (timing.kind === "weekdays" && (dow === 0 || dow === 6)) continue;
    if (timing.kind === "weekly" && !timing.days.includes(dow)) continue;
    const cand = zonedToUtc(y, mo, d, h, mi, tz);
    if (cand > after) return cand;
  }
  return null;
}

const DAY = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export function describeTiming(t: Timing, s?: Settings): string {
  switch (t.kind) {
    case "once":
      return `Once, ${formatDateTime(t.at, s)}`;
    case "daily":
      return `Every day at ${t.time}`;
    case "weekdays":
      return `Weekdays at ${t.time}`;
    case "weekly":
      return `${t.days.map((d) => DAY[d]).join(", ") || "Never"} at ${t.time}`;
    case "interval":
      return t.minutes % 60 === 0 ? `Every ${t.minutes / 60 === 1 ? "hour" : `${t.minutes / 60} hours`}` : `Every ${t.minutes} minutes`;
  }
}

/* ---------- formatting that follows Settings ---------- */
function locale(s?: Settings) {
  if (!s || s.region === "auto") return typeof navigator !== "undefined" ? navigator.language : "en-US";
  return s.region;
}
function hour12(s?: Settings): boolean | undefined {
  if (!s || s.clock === "auto") return undefined;
  return s.clock === "12";
}
export function formatTime(ts: number, s?: Settings) {
  return new Intl.DateTimeFormat(locale(s), { hour: "numeric", minute: "2-digit", hour12: hour12(s), timeZone: s?.timezone }).format(ts);
}
export function formatDate(ts: number, s?: Settings) {
  return new Intl.DateTimeFormat(locale(s), { day: "numeric", month: "short", year: "numeric", timeZone: s?.timezone }).format(ts);
}
export function formatDateTime(ts: number, s?: Settings) {
  return `${formatDate(ts, s)}, ${formatTime(ts, s)}`;
}
export function dayLabel(ts: number, s?: Settings, now = Date.now()) {
  const tz = s?.timezone ?? "UTC";
  const a = zonedParts(ts, tz);
  const b = zonedParts(now, tz);
  const da = Date.UTC(a.y, a.mo - 1, a.d);
  const db = Date.UTC(b.y, b.mo - 1, b.d);
  const diff = Math.round((db - da) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return new Intl.DateTimeFormat(locale(s), { weekday: "long", timeZone: tz }).format(ts);
  return formatDate(ts, s);
}

/** Is `ts` inside quiet hours (wrapping past midnight supported)? */
export function inQuietHours(ts: number, s: Settings): boolean {
  if (!s.quietEnabled) return false;
  const p = zonedParts(ts, s.timezone);
  const now = p.h * 60 + p.mi;
  const [sh, sm] = parseHM(s.quietStart);
  const [eh, em] = parseHM(s.quietEnd);
  const a = sh * 60 + sm;
  const b = eh * 60 + em;
  if (a === b) return false;
  return a < b ? now >= a && now < b : now >= a || now < b;
}

/** Same calendar month in the settings time zone? */
export function sameMonth(a: number, b: number, tz: string) {
  const pa = zonedParts(a, tz);
  const pb = zonedParts(b, tz);
  return pa.y === pb.y && pa.mo === pb.mo;
}

export function formatCost(c: number | null) {
  if (c === null) return "No price";
  if (c > 0 && c < 0.01) return "<$0.01";
  return `$${c.toFixed(2)}`;
}
