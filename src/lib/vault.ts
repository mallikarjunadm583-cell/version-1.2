/**
 * Vault: logins and cards, encrypted at rest with AES-GCM.
 * The key is derived from a passphrase with PBKDF2 and only ever lives in memory.
 * The model never sees values: it only sees labels and may reference
 * secrets with {{vault:Label.field}} placeholders that are resolved locally
 * at the moment a request is sent.
 */
export interface VaultItem {
  id: string;
  kind: "login" | "card";
  label: string;
  url?: string;
  username?: string;
  password?: string;
  holder?: string;
  number?: string;
  expiry?: string;
  cvc?: string;
  note?: string;
}

const STORE = "nudge.vault.v1";
const ITER = 250_000;

interface Blob {
  salt: string;
  iv: string;
  data: string;
}

let key: CryptoKey | null = null;
let salt: Uint8Array | null = null;
let items: VaultItem[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribeVault = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pass: string, saltBytes: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes as BufferSource, iterations: ITER, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function write() {
  if (!key || !salt) throw new Error("Vault is locked");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(items)));
  const blob: Blob = { salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(enc)) };
  localStorage.setItem(STORE, JSON.stringify(blob));
}

export const hasVault = () => !!localStorage.getItem(STORE);
export const isUnlocked = () => key !== null;
export const vaultItems = () => items;

export async function createVault(pass: string) {
  if (pass.length < 8) throw new Error("Use at least 8 characters.");
  salt = crypto.getRandomValues(new Uint8Array(16));
  key = await derive(pass, salt);
  items = [];
  await write();
  emit();
}

export async function unlockVault(pass: string) {
  const raw = localStorage.getItem(STORE);
  if (!raw) throw new Error("No vault exists yet.");
  const blob = JSON.parse(raw) as Blob;
  const s = unb64(blob.salt);
  const k = await derive(pass, s);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(blob.iv) as BufferSource }, k, unb64(blob.data) as BufferSource);
    items = JSON.parse(new TextDecoder().decode(plain)) as VaultItem[];
  } catch {
    throw new Error("Wrong passphrase.");
  }
  salt = s;
  key = k;
  emit();
}

export function lockVault() {
  key = null;
  items = [];
  emit();
}

export async function saveItem(item: VaultItem) {
  const i = items.findIndex((x) => x.id === item.id);
  items = i >= 0 ? items.map((x) => (x.id === item.id ? item : x)) : [...items, item];
  await write();
  emit();
}

export async function saveMany(list: VaultItem[]) {
  items = [...items, ...list];
  await write();
  emit();
}

export async function removeItem(id: string) {
  items = items.filter((x) => x.id !== id);
  await write();
  emit();
}

/* ---------- placeholders ---------- */
const FIELDS = ["username", "password", "url", "holder", "number", "expiry", "cvc"] as const;
const PH = /\{\{\s*vault:([^.}]+)\.([a-z]+)\s*\}\}/gi;

export function hasPlaceholders(s: string) {
  PH.lastIndex = 0;
  return PH.test(s);
}

export function listVaultForModel() {
  return items.map((i) => ({
    label: i.label,
    kind: i.kind,
    fields: FIELDS.filter((f) => !!i[f] && f !== "url").map((f) => `{{vault:${i.label}.${f}}}`),
  }));
}

/** Replace placeholders with real values. Returns the filled text and the secret values used. */
export function resolvePlaceholders(s: string): { text: string; used: string[] } {
  const used: string[] = [];
  PH.lastIndex = 0;
  const text = s.replace(PH, (_m, label: string, field: string) => {
    if (!key) throw new Error("The vault is locked. Unlock it in Vault first.");
    const item = items.find((i) => i.label.toLowerCase() === label.trim().toLowerCase());
    if (!item) throw new Error(`No vault entry named "${label}".`);
    const f = field.toLowerCase() as (typeof FIELDS)[number];
    if (!FIELDS.includes(f)) throw new Error(`Unknown vault field "${field}".`);
    const v = item[f];
    if (!v) throw new Error(`Vault entry "${label}" has no ${field}.`);
    used.push(v);
    return v;
  });
  return { text, used };
}

export function redact(text: string, secrets: string[]) {
  let out = text;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join("[hidden by vault]");
  return out;
}

/** Parse a Chrome / 1Password / Bitwarden style CSV export into logins. */
export function parseLoginCsv(csv: string): VaultItem[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (q) {
      if (c === '"' && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      cur.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && csv[i + 1] === "\n") i++;
      cur.push(cell);
      cell = "";
      if (cur.some((x) => x.length)) rows.push(cur);
      cur = [];
    } else cell += c;
  }
  cur.push(cell);
  if (cur.some((x) => x.length)) rows.push(cur);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iName = col("name", "title", "login_name");
  const iUrl = col("url", "login_uri", "website");
  const iUser = col("username", "login_username", "user");
  const iPass = col("password", "login_password");
  const iNote = col("note", "notes");
  if (iPass < 0) return [];
  return rows
    .slice(1)
    .map((r, n) => ({
      id: `imp_${Date.now().toString(36)}_${n}`,
      kind: "login" as const,
      label: (iName >= 0 && r[iName]) || (iUrl >= 0 && r[iUrl]) || `Login ${n + 1}`,
      url: iUrl >= 0 ? r[iUrl] : undefined,
      username: iUser >= 0 ? r[iUser] : undefined,
      password: r[iPass],
      note: iNote >= 0 ? r[iNote] : undefined,
    }))
    .filter((x) => x.password);
}
