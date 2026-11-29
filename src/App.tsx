import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavCtx, type Nav, type Page, type SettingsSection } from "./nav";
import { Sidebar } from "./components/Sidebar";
import Chat from "./views/Chat";
import Scheduled from "./views/Scheduled";
import Apps from "./views/Apps";
import Channels from "./views/Channels";
import Usage from "./views/Usage";
import Vault from "./views/Vault";
import Settings from "./views/Settings";
import { useAppState } from "./lib/store";
import { sendUserMessage, tickSchedules } from "./lib/runtime";
import { startTelegram } from "./lib/telegram";
import { GithubPanel } from "./components/github/GithubPanel";
import { RepoToast } from "./components/github/RepoToast";
import { refreshRepos, useRepos } from "./lib/repos";
import { cn } from "./utils/cn";

export default function App() {
  const s = useAppState();
  const repos = useRepos();
  const [page, setPage] = useState<Page>("chat");
  const [section, setSection] = useState<SettingsSection>("general");
  const [prefill, setPrefill] = useState("");
  const prev = useRef<Page>("chat");

  const go = useCallback<Nav["go"]>((p, opts) => {
    setPage((cur) => {
      if (cur !== "settings") prev.current = cur;
      return p;
    });
    if (opts?.section) setSection(opts.section);
    if (opts?.prefill !== undefined) setPrefill(opts.prefill);
  }, []);

  const nav = useMemo<Nav>(
    () => ({ page, go, section, prefill, clearPrefill: () => setPrefill(""), back: () => setPage(prev.current) }),
    [page, go, section, prefill],
  );

  /* GitHub plugin: load the saved library once at start (silently fails if the backend isn't running) */
  useEffect(() => {
    void refreshRepos();
  }, []);

  /* theme + font size */
  const { theme, fontPct } = s.settings;
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => document.documentElement.classList.toggle("light", theme === "light" || (theme === "system" && mq.matches));
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.fontSize = `${fontPct}%`;
  }, [fontPct]);

  /* scheduler: check every 15 s, on focus, and shortly after start (runs missed while closed once) */
  useEffect(() => {
    const first = setTimeout(tickSchedules, 1500);
    const t = setInterval(tickSchedules, 15000);
    const vis = () => document.visibilityState === "visible" && tickSchedules();
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  /* telegram long-poll while connected */
  const tgToken = s.telegram?.token;
  useEffect(() => {
    if (!tgToken) return;
    startTelegram((text, notify) =>
      sendUserMessage({ text, channel: "telegram", onApprovalAsked: (req) => notify(`This needs your approval in the Nudge app: ${req.question}`) }),
    );
  }, [tgToken]);

  return (
    <NavCtx.Provider value={nav}>
      <div className="flex h-full bg-app text-fg">
        <Sidebar />
        <main className="min-w-0 flex-1" aria-label={page}>
          {page === "chat" && <Chat />}
          {page === "scheduled" && <Scheduled />}
          {page === "apps" && <Apps />}
          {page === "channels" && <Channels />}
          {page === "usage" && <Usage />}
          {page === "vault" && <Vault />}
          {page === "settings" && <Settings />}
        </main>
        <aside
          aria-hidden={!repos.panelOpen}
          inert={!repos.panelOpen}
          className={cn(
            "shrink-0 overflow-hidden transition-[width,opacity,transform] duration-300 ease-out max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:bg-app",
            repos.panelOpen ? "w-[430px] opacity-100 max-md:w-full" : "w-0 opacity-0 max-md:w-full max-md:translate-x-full",
          )}
        >
          <div className="h-full w-[430px] p-3 pl-0 max-md:w-full max-md:p-0">
            <GithubPanel />
          </div>
        </aside>
      </div>
      <RepoToast />
    </NavCtx.Provider>
  );
}
