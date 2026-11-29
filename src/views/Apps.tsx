import { useMemo, useState } from "react";
import { Filter, Plus, Search, Trash2 } from "lucide-react";
import { AppIcon, Button, Card, Field, Modal, Page, Select, TextArea, TextInput } from "../components/ui";
import { cn } from "../utils/cn";
import { CATALOG, CATEGORIES, toolsForApp, type CatalogEntry } from "../lib/connectors";
import { getState, setState, uid, useAppState } from "../lib/store";
import type { ConnectedApp } from "../lib/types";

function ConnectModal({ entry, onClose }: { entry: CatalogEntry; onClose: () => void }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries((entry.fields ?? []).map((f) => [f.key, f.options?.[0] ?? ""])));
  const [err, setErr] = useState("");
  const [test, setTest] = useState<{ busy: boolean; text: string; ok?: boolean } | null>(null);

  const build = (): ConnectedApp => {
    const { label, ...config } = vals;
    return { id: uid("app"), type: entry.type!, label: label.trim(), config };
  };
  const validate = () => {
    for (const f of entry.fields ?? []) {
      if (f.required && !vals[f.key]?.trim()) return `${f.label} is required.`;
    }
    const url = vals.url || vals.webhookUrl;
    if (url && !/^https?:\/\//i.test(url) && !url.includes("{{vault:")) return "The URL must start with http:// or https://.";
    return "";
  };
  const probe = toolsForApp({ id: "t", type: entry.type!, label: vals.label || "Test", config: vals }).find((t) => t.write({}) === null);

  const runTest = async () => {
    const e = validate();
    if (e) return setErr(e);
    setErr("");
    setTest({ busy: true, text: "Testing…" });
    try {
      const out = await probe!.run({}, { settings: getState().settings, purpose: "chat" });
      setTest({ busy: false, ok: !out.startsWith("HTTP 4") && !out.startsWith("HTTP 5"), text: out.slice(0, 400) });
    } catch (x) {
      setTest({ busy: false, ok: false, text: (x as Error).message });
    }
  };

  const save = () => {
    const e = validate();
    if (e) return setErr(e);
    setState((s) => ({ apps: [...s.apps, build()] }));
    onClose();
  };

  return (
    <Modal
      title={`Connect ${entry.name}`}
      onClose={onClose}
      footer={
        <>
          {probe && (
            <Button variant="ghost" onClick={runTest} disabled={test?.busy}>
              Test
            </Button>
          )}
          <Button variant="primary" onClick={save}>
            Connect
          </Button>
        </>
      }
    >
      {entry.steps && <p className="mb-4 rounded-xl bg-fg/5 p-3 text-sm text-muted">{entry.steps}</p>}
      {entry.fields?.map((f) => (
        <Field key={f.key} label={f.label + (f.required ? "" : " (optional)")} help={f.help}>
          {f.options ? (
            <Select value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
              {f.options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </Select>
          ) : f.multiline ? (
            <TextArea value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder={f.placeholder} />
          ) : (
            <TextInput type={f.secret ? "password" : "text"} autoComplete="off" value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder={f.placeholder} />
          )}
        </Field>
      ))}
      <p className="text-xs text-muted">Credentials are stored in this browser only. For stronger protection, keep secrets in the Vault and enter {"{{vault:Label.password}}"} here.</p>
      {err && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {err}
        </p>
      )}
      {test && (
        <pre className={cn("mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl p-3 text-xs", test.ok === false ? "bg-danger/10 text-danger" : "bg-fg/5")} role="status">
          {test.text}
        </pre>
      )}
    </Modal>
  );
}

function ManageModal({ entry, onClose, onAdd }: { entry: CatalogEntry; onClose: () => void; onAdd: () => void }) {
  const s = useAppState();
  const mine = s.apps.filter((a) => a.type === entry.type);
  return (
    <Modal
      title={entry.name}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onAdd}>
          <Plus size={16} /> Add another
        </Button>
      }
    >
      {mine.length === 0 && <p className="text-sm text-muted">Nothing connected.</p>}
      <ul className="space-y-3">
        {mine.map((a) => (
          <li key={a.id} className="rounded-2xl border border-line p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium">{a.label}</span>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (confirm(`Disconnect “${a.label}”? Its saved credentials are deleted from this browser.`)) setState((st) => ({ apps: st.apps.filter((x) => x.id !== a.id) }));
                }}
              >
                <Trash2 size={14} /> Disconnect
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted">Tools for the assistant:</p>
            <ul className="mt-1 space-y-0.5">
              {toolsForApp(a).map((t) => (
                <li key={t.name} className="font-mono text-xs">
                  {t.name} <span className="font-sans text-muted">· {t.write({}) === null ? "reads" : "asks first"}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export default function Apps() {
  const s = useAppState();
  const [tab, setTab] = useState<"all" | "connected">("all");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [connect, setConnect] = useState<CatalogEntry | null>(null);
  const [manage, setManage] = useState<CatalogEntry | null>(null);
  const http = CATALOG.find((c) => c.id === "http")!;

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return CATALOG.filter((c) => {
      if (tab === "connected" && !s.apps.some((a) => a.type === c.type)) return false;
      if (cat && c.category !== cat) return false;
      return !t || c.name.toLowerCase().includes(t) || c.description.toLowerCase().includes(t);
    });
  }, [q, cat, tab, s.apps]);

  return (
    <Page
      title="Apps"
      wide
      actions={
        <Button size="sm" onClick={() => setConnect(http)}>
          <Plus size={16} /> Add HTTP tool
        </Button>
      }
    >
      <div className="mb-5 flex gap-2" role="tablist">
        {(
          [
            ["all", "All", CATALOG.length],
            ["connected", "Connected", s.apps.length],
          ] as const
        ).map(([id, label, n]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("rounded-full px-5 py-2.5 text-sm transition", tab === id ? "bg-maroon font-medium text-maroonfg" : "text-muted hover:text-fg")}>
            {label} <span className="ml-1.5 rounded-full bg-fg/10 px-2 py-0.5 text-xs">{n}</span>
          </button>
        ))}
      </div>
      <div className="mb-6 flex gap-3">
        <div className="relative flex-1">
          <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" aria-label="Search apps" className="w-full rounded-full border border-line bg-field py-3 pl-11 pr-4 text-sm outline-none focus:border-accent" />
        </div>
        <div className="relative">
          <Filter size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
          <Select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categories" className="h-full pl-10">
            <option value="">Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </div>
      </div>

      {list.length === 0 ? (
        <p className="py-16 text-center text-muted">{tab === "connected" && !q && !cat ? "No apps connected yet." : "No apps match."}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((c) => {
            const n = s.apps.filter((a) => a.type === c.type).length;
            return (
              <Card key={c.id} className="flex items-center gap-4 p-5">
                <AppIcon name={c.name} color={c.color} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{c.name}</div>
                  <div className="text-sm text-muted">{c.description}</div>
                  {c.unavailable && <div className="mt-1 text-xs text-muted/80">{c.unavailable} · not possible in a browser-only app</div>}
                </div>
                {c.unavailable ? (
                  <Button size="sm" disabled title={`${c.name} needs an OAuth connection service, which this browser-only app doesn't have.`}>
                    Unavailable
                  </Button>
                ) : n > 0 ? (
                  <Button size="sm" onClick={() => setManage(c)}>
                    Connected ({n})
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setConnect(c)}>
                    Connect
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {connect && <ConnectModal key={connect.id} entry={connect} onClose={() => setConnect(null)} />}
      {manage && (
        <ManageModal
          entry={manage}
          onClose={() => setManage(null)}
          onAdd={() => {
            setConnect(manage);
            setManage(null);
          }}
        />
      )}
    </Page>
  );
}
