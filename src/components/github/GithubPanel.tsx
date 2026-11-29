import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Copy, Download, ExternalLink, FolderOpen, GitBranch, Info, Link2, Loader2, RefreshCw, Search, Trash2, X } from "lucide-react";
import { GithubMark } from "./GithubMark";
import { cn } from "../../utils/cn";
import { addRepo, ago, closePanel, refreshRepos, removeRepo, selectRepo, showToast, updateRepo, useRepos, validateGithubUrl, type Repo } from "../../lib/repos";

type Notice = { kind: "ok" | "error" | "info"; text: string } | null;

const STATUS: Record<Repo["status"], { label: string; cls: string }> = {
  ready: { label: "Ready", cls: "bg-ok/15 text-ok" },
  cloning: { label: "Cloning…", cls: "bg-violet-500/20 text-violet-500" },
  updating: { label: "Updating…", cls: "bg-violet-500/20 text-violet-500" },
  missing: { label: "Missing", cls: "bg-amber-500/20 text-amber-500" },
  error: { label: "Error", cls: "bg-danger/15 text-danger" },
};

function hue(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function Avatar({ name }: { name: string }) {
  const h = hue(name);
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-lg font-semibold text-white shadow-inner" style={{ background: `linear-gradient(135deg, hsl(${h} 72% 52%), hsl(${(h + 48) % 360} 70% 36%))` }} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function RepoCard({ repo, active, onNotice }: { repo: Repo; active: boolean; onNotice: (n: Notice) => void }) {
  const { working } = useRepos();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const op = working[repo.id];
  const status = op === "updating" ? "updating" : repo.status;
  const st = STATUS[status];
  const disabled = !!op || repo.status === "cloning";
  const usable = repo.status === "ready" || repo.status === "updating" || repo.status === "error";

  const doUpdate = async () => {
    onNotice({ kind: "info", text: `Updating ${repo.name}…` });
    const r = await updateRepo(repo.id);
    onNotice({ kind: r.ok ? "ok" : "error", text: r.message });
  };
  const doRemove = async () => {
    const r = await removeRepo(repo.id);
    setConfirming(false);
    onNotice({ kind: r.ok ? "ok" : "error", text: r.message });
  };

  return (
    <li className={cn("rounded-2xl border bg-field/60 p-3.5 transition", active ? "border-violet-500 shadow-[0_0_0_1px_rgb(139_92_246/0.6),0_8px_30px_-12px_rgb(139_92_246/0.55)]" : "border-line hover:border-violet-500/40")}>
      <div className="flex items-start gap-3">
        <Avatar name={repo.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-[15px] font-semibold" title={repo.name}>
                  {repo.name}
                </h3>
                {active && <span className="rounded-full bg-violet-500 px-2 py-px text-[10px] font-semibold uppercase tracking-wide text-white">Active</span>}
              </div>
              <p className="truncate text-xs text-muted">by {repo.owner}</p>
            </div>
            <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", st.cls)}>
              {(status === "cloning" || status === "updating") && <Loader2 size={11} className="animate-spin" />}
              {st.label}
            </span>
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <span>Updated: {ago(repo.updatedAt)}</span>
            {repo.branch && repo.commit && (
              <span className="inline-flex items-center gap-1" title={repo.lastCommitAt ? `Latest commit ${ago(repo.lastCommitAt)}` : undefined}>
                <GitBranch size={11} />
                {repo.branch}@{repo.commit}
              </span>
            )}
          </p>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
            <FolderOpen size={13} className="shrink-0" />
            <code className="min-w-0 truncate font-mono" title={repo.absolutePath}>
              {repo.localPath}
            </code>
            <button
              aria-label="Copy local path"
              title="Copy full local path"
              className="rounded p-0.5 hover:text-fg"
              onClick={() => {
                void navigator.clipboard?.writeText(repo.absolutePath);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </div>
        </div>
      </div>

      {repo.error && (repo.status === "error" || repo.status === "missing") && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
          <AlertCircle size={13} className="mt-px shrink-0" />
          {repo.error}
        </p>
      )}

      {confirming ? (
        <div className="mt-3 rounded-xl border border-danger/50 bg-danger/10 p-3" role="alertdialog" aria-label={`Confirm removing ${repo.name}`}>
          <p className="text-sm">
            Delete the local copy of <b>{repo.name}</b>?
          </p>
          <p className="mt-0.5 text-xs text-muted">
            This removes <code className="font-mono">{repo.localPath}</code> from this computer and from your library. It does not touch GitHub.
          </p>
          <div className="mt-2.5 flex gap-2">
            <button onClick={() => setConfirming(false)} disabled={op === "removing"} className="rounded-full bg-fg/10 px-3.5 py-1.5 text-sm hover:bg-fg/15 disabled:opacity-50">
              Cancel
            </button>
            <button onClick={doRemove} disabled={op === "removing"} className="inline-flex items-center gap-1.5 rounded-full bg-danger px-3.5 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">
              {op === "removing" ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              {op === "removing" ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-1.5">
          <button
            onClick={() => void selectRepo(repo.id)}
            disabled={disabled || active || !usable}
            className={cn("inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition disabled:cursor-default", active ? "bg-violet-500/20 text-violet-500" : "bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-40")}
          >
            {op === "selecting" ? <Loader2 size={14} className="animate-spin" /> : active ? <Check size={14} /> : <FolderOpen size={14} />}
            {active ? "Selected" : "Open"}
          </button>
          <button onClick={doUpdate} disabled={disabled || repo.status === "missing"} title="Update (git pull)" className="inline-flex items-center gap-1.5 rounded-full bg-fg/10 px-3 py-1.5 text-sm transition hover:bg-fg/15 disabled:opacity-40">
            <RefreshCw size={14} className={cn(status === "updating" && "animate-spin")} />
            Update
          </button>
          <a href={repo.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${repo.name} on GitHub`} title="View on GitHub" className="ml-auto rounded-full p-2 text-muted transition hover:bg-fg/10 hover:text-fg">
            <ExternalLink size={16} />
          </a>
          <button onClick={() => setConfirming(true)} disabled={disabled} aria-label={`Remove ${repo.name}`} title="Remove" className="rounded-full p-2 text-muted transition hover:bg-danger/15 hover:text-danger disabled:opacity-40">
            <Trash2 size={16} />
          </button>
        </div>
      )}
    </li>
  );
}

export function GithubPanel() {
  const { repos, active, backend, loaded, refreshing, adding, panelOpen, reposDir } = useRepos();
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!panelOpen) return;
    const t = setTimeout(() => inputRef.current?.focus(), 320);
    return () => clearTimeout(t);
  }, [panelOpen]);

  // keep "Cloning…/Updating…" states fresh if another tab or a slash command is working
  const anyBusy = repos.some((r) => r.status === "cloning" || r.status === "updating");
  useEffect(() => {
    if (!panelOpen || !anyBusy) return;
    const t = setInterval(() => void refreshRepos(), 2500);
    return () => clearInterval(t);
  }, [panelOpen, anyBusy]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter((r) => `${r.name} ${r.owner} ${r.url} ${r.localPath}`.toLowerCase().includes(q));
  }, [repos, query]);

  const urlError = url.trim() ? validateGithubUrl(url) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adding) return;
    const bad = validateGithubUrl(url);
    if (bad) {
      setNotice({ kind: "error", text: bad });
      return;
    }
    setNotice({ kind: "info", text: "Cloning repository… large repositories can take a minute." });
    const r = await addRepo(url);
    if (r.ok) {
      setUrl("");
      setQuery("");
      setNotice({ kind: r.existed ? "info" : "ok", text: r.message });
      if (!r.existed) showToast(r.message, "ok");
    } else setNotice({ kind: "error", text: r.message });
  };

  return (
    <div
      className="flex h-full flex-col overflow-hidden rounded-3xl border border-violet-500/60 bg-card shadow-[0_0_50px_-15px_rgb(139_92_246/0.55)] max-md:rounded-none max-md:border-0"
      role="complementary"
      aria-label="GitHub Repository Library"
      onKeyDown={(e) => e.key === "Escape" && closePanel()}
    >
      <header className="relative px-5 pb-3 pt-5">
        <div className="flex items-center gap-3 pr-10">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-lg shadow-violet-600/30">
            <GithubMark size={26} />
          </div>
          <h2 className="text-lg font-semibold leading-tight">GitHub Repository Library</h2>
        </div>
        <button onClick={closePanel} aria-label="Close GitHub Repository Library" title="Close (your repositories stay saved)" className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-fg/10 text-muted transition hover:bg-fg/20 hover:text-fg">
          <X size={18} />
        </button>
        <p className="mt-3 text-sm text-muted">Store your GitHub repositories locally and use them whenever you want.</p>
      </header>

      <div className="space-y-3 px-5 pb-3">
        {backend === "offline" && (
          <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-sm" role="alert">
            <p className="flex items-center gap-2 font-medium">
              <AlertCircle size={16} className="shrink-0 text-amber-500" /> Repository backend isn't running
            </p>
            <p className="mt-1 text-xs text-muted">Cloning needs real git on this computer. In a terminal, from the project folder, run:</p>
            <code className="mt-2 block rounded-lg bg-black/30 px-3 py-2 font-mono text-xs text-white">npm run build &amp;&amp; node server/index.mjs</code>
            <button onClick={() => void refreshRepos()} disabled={refreshing} className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-fg/10 px-3.5 py-1.5 text-sm hover:bg-fg/15 disabled:opacity-50">
              <RefreshCw size={14} className={cn(refreshing && "animate-spin")} /> Retry connection
            </button>
          </div>
        )}

        <form onSubmit={submit} className="space-y-2.5" noValidate>
          <label className={cn("flex items-center gap-2.5 rounded-xl border bg-field px-3.5 py-3 transition focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/30", urlError ? "border-danger/70" : "border-violet-500/60")}>
            <Link2 size={18} className="shrink-0 text-muted" />
            <input
              ref={inputRef}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (notice?.kind === "error") setNotice(null);
              }}
              disabled={adding}
              placeholder="https://github.com/username/repository"
              aria-label="GitHub repository URL"
              aria-invalid={!!urlError}
              spellCheck={false}
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted disabled:opacity-60"
            />
          </label>
          {urlError && <p className="px-1 text-xs text-danger">{urlError}</p>}
          <button
            type="submit"
            disabled={adding || !url.trim() || backend === "offline"}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-600/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
          >
            {adding ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />}
            {adding ? "Cloning…" : "Add Repository"}
          </button>
        </form>

        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm", notice.kind === "error" ? "border-danger/50 bg-danger/10" : notice.kind === "ok" ? "border-ok/40 bg-ok/10" : "border-violet-500/40 bg-violet-500/10")}
          >
            {notice.kind === "error" ? <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" /> : notice.kind === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : adding ? <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-violet-500" /> : <Info size={16} className="mt-0.5 shrink-0 text-violet-500" />}
            <span className="min-w-0 flex-1 break-words">{notice.text}</span>
            {!adding && (
              <button aria-label="Dismiss message" onClick={() => setNotice(null)} className="rounded-full p-0.5 text-muted hover:text-fg">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        <div className="h-px bg-line" />

        <label className="flex items-center gap-2.5 rounded-xl border border-line bg-field px-3.5 py-2.5 focus-within:border-violet-500/70">
          <Search size={17} className="shrink-0 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search repositories…" aria-label="Search repositories" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted" />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="text-muted hover:text-fg">
              <X size={15} />
            </button>
          )}
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {!loaded ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
            <Loader2 size={16} className="animate-spin" /> Loading your library…
          </p>
        ) : repos.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-line px-6 py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-500">
              <GithubMark size={30} />
            </div>
            <p className="mt-3 font-medium">No repositories yet</p>
            <p className="mt-1 text-sm text-muted">Paste a GitHub URL above. It is cloned once into <code className="font-mono">{reposDir}</code> and reused from then on.</p>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">No repositories match “{query}”.</p>
        ) : (
          <>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
              {filtered.length === repos.length ? `${repos.length} saved` : `${filtered.length} of ${repos.length}`}
            </p>
            <ul className="space-y-2.5">
              {filtered.map((r) => (
                <RepoCard key={r.id} repo={r} active={r.id === active} onNotice={setNotice} />
              ))}
            </ul>
          </>
        )}
      </div>

      <footer className="flex items-center gap-3 border-t border-line bg-fg/[0.03] px-5 py-3.5 text-sm text-muted">
        <Info size={18} className="shrink-0 text-violet-500" />
        <p>
          Use slash commands like <code className="rounded bg-violet-500/15 px-1 font-mono text-violet-500">/repo</code> to manage your repositories, or <code className="rounded bg-violet-500/15 px-1 font-mono text-violet-500">/Name</code> to select one.
        </p>
      </footer>
    </div>
  );
}
