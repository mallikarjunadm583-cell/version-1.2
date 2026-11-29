import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { cn } from "../../utils/cn";
import { dismissToast, useRepos } from "../../lib/repos";

/** Transient confirmation, e.g. "Active repository: OpenHands". */
export function RepoToast() {
  const { toast } = useRepos();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-28 z-50 flex justify-center px-4" aria-live="polite">
      {toast && (
        <button
          key={toast.id}
          onClick={dismissToast}
          className={cn(
            "pointer-events-auto flex max-w-md animate-[toastin_.25s_ease-out] items-center gap-2.5 rounded-full border bg-card px-4 py-2.5 text-sm shadow-xl shadow-black/30",
            toast.kind === "error" ? "border-danger/60" : "border-violet-500/60",
          )}
        >
          {toast.kind === "error" ? <AlertCircle size={17} className="shrink-0 text-danger" /> : toast.kind === "ok" ? <CheckCircle2 size={17} className="shrink-0 text-violet-500" /> : <Info size={17} className="shrink-0 text-violet-500" />}
          <span className="text-left">{toast.text}</span>
        </button>
      )}
    </div>
  );
}
