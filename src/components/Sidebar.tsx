import { CalendarDays, Gauge, LayoutGrid, MessageCircle, Send, Settings, ShieldCheck } from "lucide-react";
import { Logo } from "./ui";
import { cn } from "../utils/cn";
import { useNav, type Page } from "../nav";
import { useAppState, useEph } from "../lib/store";
import { GithubMark } from "./github/GithubMark";
import { togglePanel, useRepos } from "../lib/repos";

const items: { page: Page; label: string; Icon: typeof MessageCircle }[] = [
  { page: "chat", label: "Chat", Icon: MessageCircle },
  { page: "scheduled", label: "Scheduled", Icon: CalendarDays },
  { page: "apps", label: "Apps", Icon: LayoutGrid },
  { page: "channels", label: "Channels", Icon: Send },
  { page: "usage", label: "Usage", Icon: Gauge },
  { page: "vault", label: "Vault", Icon: ShieldCheck },
];

export function Sidebar() {
  const { page, go } = useNav();
  const s = useAppState();
  const eph = useEph();
  const repos = useRepos();
  const pendingApproval = s.messages.some((m) => m.approval?.state === "pending");

  const btn = (active: boolean) =>
    cn("relative flex h-12 w-12 items-center justify-center rounded-full transition", active ? "bg-maroon text-maroonfg" : "text-fg/80 hover:bg-fg/10 hover:text-fg");

  return (
    <nav aria-label="Main" className="flex w-[84px] shrink-0 flex-col items-center border-r border-line bg-side py-6">
      <div className="relative mb-10 text-fg" title="Nudge">
        <Logo size={38} />
      </div>
      <div className="flex flex-1 flex-col items-center gap-3">
        {items.map(({ page: p, label, Icon }) => (
          <button key={p} aria-label={label} title={label} aria-current={page === p ? "page" : undefined} onClick={() => go(p)} className={btn(page === p)}>
            <Icon size={24} strokeWidth={page === p ? 2.4 : 1.8} />
            {p === "chat" && (pendingApproval || eph.busy) && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-accent" />}
            {p === "scheduled" && eph.runningSchedules.length > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />}
          </button>
        ))}
        <button
          aria-label="GitHub Repositories"
          aria-pressed={repos.panelOpen}
          onClick={togglePanel}
          className={cn(
            "group relative flex h-12 w-12 items-center justify-center rounded-full transition",
            repos.panelOpen ? "bg-violet-500/15 text-fg ring-2 ring-violet-500 shadow-[0_0_18px_rgb(139_92_246/0.55)]" : "text-fg/80 hover:bg-fg/10 hover:text-fg",
          )}
        >
          <GithubMark size={26} />
          {repos.active && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-side bg-violet-500" />}
          <span role="tooltip" className="pointer-events-none absolute left-full z-50 ml-3 whitespace-nowrap rounded-full border border-violet-500/50 bg-card px-3 py-1 text-sm text-fg opacity-0 shadow-lg transition group-hover:opacity-100 group-focus-visible:opacity-100">
            GitHub Repositories
          </span>
        </button>
      </div>
      <button aria-label="Settings" title="Settings" onClick={() => go("settings")} className={btn(page === "settings")}>
        <Settings size={24} strokeWidth={1.8} />
      </button>
    </nav>
  );
}
