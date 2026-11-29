import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CreditCard, Download, Eye, EyeOff, KeyRound, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { Button, Card, Field, IconButton, Modal, Page, TextInput } from "../components/ui";
import { createVault, hasVault, isUnlocked, lockVault, parseLoginCsv, removeItem, saveItem, saveMany, subscribeVault, unlockVault, vaultItems, type VaultItem } from "../lib/vault";
import { uid } from "../lib/store";

function useVault() {
  useSyncExternalStore(subscribeVault, () => vaultItems());
  return { unlocked: isUnlocked(), items: vaultItems() };
}

function Unlock() {
  const exists = hasVault();
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setErr("");
    if (!exists && pass !== pass2) return setErr("The passphrases don't match.");
    setBusy(true);
    try {
      if (exists) await unlockVault(pass);
      else await createVault(pass);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-maroon text-maroonfg">
        <Lock size={36} />
      </div>
      <h2 className="mt-6 text-2xl font-semibold">{exists ? "Unlock your Vault" : "Create your Vault"}</h2>
      <p className="mt-2 text-sm text-muted">
        {exists
          ? "Enter your passphrase. Without it, the Vault can't be read, not even by you."
          : "Logins and cards are encrypted (AES-256-GCM) in this browser with a passphrase you choose. We can't recover it. The model never sees the values."}
      </p>
      <form
        className="mt-6 space-y-3 text-left"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextInput type="password" autoComplete={exists ? "current-password" : "new-password"} autoFocus value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Passphrase" aria-label="Passphrase" />
        {!exists && <TextInput type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} placeholder="Repeat passphrase (8+ characters)" aria-label="Repeat passphrase" />}
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <Button variant="primary" className="w-full" type="submit" disabled={busy || !pass}>
          {busy ? "Working…" : exists ? "Unlock" : "Create Vault"}
        </Button>
      </form>
    </div>
  );
}

function ItemModal({ kind, item, onClose }: { kind: "login" | "card"; item?: VaultItem; onClose: () => void }) {
  const [v, setV] = useState<VaultItem>(item ?? { id: uid("vault"), kind, label: "" });
  const [err, setErr] = useState("");
  const set = (k: keyof VaultItem) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    if (!v.label.trim()) return setErr("Give it a name. The assistant refers to it by this name.");
    if (vaultItems().some((x) => x.id !== v.id && x.label.toLowerCase() === v.label.trim().toLowerCase())) return setErr("Another entry already has that name.");
    if (/[.{}]/.test(v.label)) return setErr("The name can't contain dots or braces.");
    if (kind === "card" && v.number && !/^[\d ]{12,23}$/.test(v.number)) return setErr("Card number: digits only, 12 to 19 of them.");
    await saveItem({ ...v, label: v.label.trim() });
    onClose();
  };
  return (
    <Modal
      title={`${item ? "Edit" : "Add"} ${kind === "login" ? "login" : "card"}`}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={() => void save()}>
          Save
        </Button>
      }
    >
      <Field label="Name" help={`Used as {{vault:${v.label || "Name"}.password}} in tools.`}>
        <TextInput value={v.label} onChange={set("label")} placeholder={kind === "login" ? "Acme API" : "Company Visa"} />
      </Field>
      {kind === "login" ? (
        <>
          <Field label="Website (optional)">
            <TextInput value={v.url ?? ""} onChange={set("url")} placeholder="https://" />
          </Field>
          <Field label="Username">
            <TextInput autoComplete="off" value={v.username ?? ""} onChange={set("username")} />
          </Field>
          <Field label="Password or token">
            <TextInput type="password" autoComplete="new-password" value={v.password ?? ""} onChange={set("password")} />
          </Field>
        </>
      ) : (
        <>
          <Field label="Name on card">
            <TextInput autoComplete="off" value={v.holder ?? ""} onChange={set("holder")} />
          </Field>
          <Field label="Card number">
            <TextInput inputMode="numeric" autoComplete="off" value={v.number ?? ""} onChange={set("number")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Expiry (MM/YY)">
              <TextInput autoComplete="off" value={v.expiry ?? ""} onChange={set("expiry")} placeholder="08/29" />
            </Field>
            <Field label="Security code">
              <TextInput type="password" inputMode="numeric" autoComplete="off" value={v.cvc ?? ""} onChange={set("cvc")} />
            </Field>
          </div>
        </>
      )}
      {err && (
        <p role="alert" className="text-sm text-danger">
          {err}
        </p>
      )}
    </Modal>
  );
}

const mask = (s?: string) => (s ? "•".repeat(Math.min(s.length, 12)) : "—");
const last4 = (n?: string) => (n ? `•••• ${n.replace(/\D/g, "").slice(-4)}` : "—");

function ItemRow({ it, onEdit }: { it: VaultItem; onEdit: () => void }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(false), 15000);
    return () => clearTimeout(t);
  }, [show]);
  return (
    <Card className="flex items-center gap-4 p-4">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fg/10">{it.kind === "login" ? <KeyRound size={18} /> : <CreditCard size={18} />}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{it.label}</div>
        <div className="truncate text-sm text-muted">
          {it.kind === "login" ? `${it.username || "no username"} · ${show ? it.password : mask(it.password)}` : `${last4(it.number)} · ${it.expiry || "no expiry"}${show ? ` · ${it.cvc ?? ""}` : ""}`}
        </div>
      </div>
      <IconButton label={show ? "Hide (auto-hides in 15 s)" : "Reveal"} onClick={() => setShow(!show)}>
        {show ? <EyeOff size={17} /> : <Eye size={17} />}
      </IconButton>
      <IconButton label="Edit" onClick={onEdit}>
        <Pencil size={17} />
      </IconButton>
      <IconButton label="Delete" onClick={() => confirm(`Delete “${it.label}” from the Vault?`) && void removeItem(it.id)}>
        <Trash2 size={17} />
      </IconButton>
    </Card>
  );
}

export default function Vault() {
  const { unlocked, items } = useVault();
  const [modal, setModal] = useState<{ kind: "login" | "card"; item?: VaultItem } | null>(null);
  const [menu, setMenu] = useState(false);
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const logins = items.filter((i) => i.kind === "login").length;
  const cards = items.length - logins;

  const importCsv = async (f: File) => {
    const list = parseLoginCsv(await f.text());
    if (!list.length) return setMsg("No logins found. Expected a CSV with a password column (Chrome, 1Password and Bitwarden exports work).");
    const known = new Set(vaultItems().map((i) => i.label.toLowerCase()));
    const fresh = list.filter((i) => !known.has(i.label.toLowerCase()) && !/[.{}]/.test(i.label));
    await saveMany(fresh);
    setMsg(`Imported ${fresh.length} login${fresh.length === 1 ? "" : "s"}${list.length - fresh.length ? `; skipped ${list.length - fresh.length} (duplicate or unusable names)` : ""}. Delete the CSV file now.`);
  };

  return (
    <Page
      title="Vault"
      actions={
        unlocked ? (
          <>
            <Button variant="ghost" size="sm" onClick={lockVault}>
              <Lock size={15} /> Lock
            </Button>
            <div className="relative">
              <Button variant="primary" size="sm" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}>
                <Plus size={16} /> Add
              </Button>
              {menu && (
                <div role="menu" className="absolute right-0 z-10 mt-2 w-44 rounded-2xl border border-line bg-card p-1 shadow-xl">
                  {(["login", "card"] as const).map((k) => (
                    <button
                      key={k}
                      role="menuitem"
                      className="block w-full rounded-xl px-4 py-2 text-left text-sm hover:bg-fg/10"
                      onClick={() => {
                        setMenu(false);
                        setModal({ kind: k });
                      }}
                    >
                      Add a {k}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null
      }
    >
      {!unlocked ? (
        <Unlock />
      ) : (
        <>
          <p className="text-3xl font-light tracking-tight text-muted">
            Nudge has <b className="font-semibold text-fg">{logins ? `${logins} login${logins > 1 ? "s" : ""}` : "no logins"}</b> and <b className="font-semibold text-fg">{cards ? `${cards} card${cards > 1 ? "s" : ""}` : "no cards"}</b> yet.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              { t: "Import passwords", d: "From Chrome, 1Password or another manager (CSV)", I: Download, f: () => fileRef.current?.click() },
              { t: "Add a login", d: "Nudge uses it when a task needs it", I: KeyRound, f: () => setModal({ kind: "login" }) },
              { t: "Add a card", d: "Every payment still needs your approval", I: CreditCard, f: () => setModal({ kind: "card" }) },
            ].map(({ t, d, I, f }) => (
              <button key={t} onClick={f} className="flex items-center gap-4 rounded-2xl border border-line bg-card p-5 text-left transition hover:border-accent/60 hover:bg-cardh">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-fg/10">
                  <I size={20} />
                </span>
                <span>
                  <span className="block font-medium">{t}</span>
                  <span className="block text-sm text-muted">{d}</span>
                </span>
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importCsv(f);
            }}
          />
          {msg && (
            <p role="status" className="mt-4 rounded-xl bg-fg/5 p-3 text-sm">
              {msg}
            </p>
          )}
          <div className="mt-8 space-y-3">
            {items.map((it) => (
              <ItemRow key={it.id} it={it} onEdit={() => setModal({ kind: it.kind, item: it })} />
            ))}
          </div>
          <p className="mt-8 text-sm text-muted">
            How the assistant uses it: it sees only entry names. When it needs a secret it writes a placeholder like <code className="font-mono">{"{{vault:Acme API.password}}"}</code> in an HTTP request. This page fills it in at send time, after you approve, and
            removes the value from the reply. The Vault locks when you close or reload the tab.
          </p>
        </>
      )}
      {modal && <ItemModal key={modal.item?.id ?? modal.kind} kind={modal.kind} item={modal.item} onClose={() => setModal(null)} />}
    </Page>
  );
}
