import { X } from "lucide-react";
import { GithubMark } from "./GithubMark";
import { clearActiveRepo, openPanel, useRepos } from "../../lib/repos";

/** Small indicator above the chat input showing which repository is currently selected. */
export function ActiveRepoChip() {
  const { repos, active } = useRepos();
  const repo = repos.find((r) => r.id === active);
  if (!repo) return null;
  return (
    <div className="mb-2 flex items-center">
      <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-violet-500/50 bg-violet-500/10 py-1 pl-3 pr-1 text-sm" role="status">
        <GithubMark size={15} className="shrink-0 text-violet-500" />
        <button onClick={openPanel} title={`${repo.owner}/${repo.name} · ${repo.localPath}`} className="min-w-0 truncate text-left">
          <span className="text-muted">Active repository: </span>
          <span className="font-medium">{repo.name}</span>
        </button>
        <button aria-label="Clear active repository" title="Clear active repository" onClick={() => void clearActiveRepo()} className="rounded-full p-1 text-muted transition hover:bg-fg/10 hover:text-fg">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
