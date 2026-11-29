import { getState, setEph, setState } from "./store";

const base = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;

async function api<T>(token: string, method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(base(token, method), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  let json: { ok: boolean; result?: T; description?: string };
  try {
    json = await res.json();
  } catch {
    throw new Error(`Telegram returned HTTP ${res.status}.`);
  }
  if (!json.ok) throw new Error(json.description || `Telegram error (HTTP ${res.status})`);
  return json.result as T;
}

const code = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");

export async function connectTelegram(token: string) {
  const t = token.trim();
  if (!/^\d+:[\w-]{20,}$/.test(t)) throw new Error("That doesn't look like a bot token (expected 123456:ABC…).");
  const me = await api<{ username: string }>(t, "getMe", {});
  setState(() => ({ telegram: { token: t, botUsername: me.username, pairingCode: code(), chatId: null, offset: 0 } }));
}

export function disconnectTelegram() {
  stopTelegram();
  setState(() => ({ telegram: null }));
  setEph({ telegramStatus: "" });
}

export async function sendToOwner(text: string) {
  const tg = getState().telegram;
  if (!tg || tg.chatId === null || !text.trim()) return;
  for (let i = 0; i < text.length; i += 4000) {
    try {
      await api(tg.token, "sendMessage", { chat_id: tg.chatId, text: text.slice(i, i + 4000) });
    } catch (e) {
      setEph({ telegramStatus: `Could not send: ${(e as Error).message}` });
      return;
    }
  }
}

export type TelegramHandler = (text: string, notify: (msg: string) => void) => Promise<string>;

let loop: AbortController | null = null;

export function stopTelegram() {
  loop?.abort();
  loop = null;
}

interface Update {
  update_id: number;
  message?: { chat: { id: number; type: string }; text?: string };
}

export function startTelegram(handle: TelegramHandler) {
  if (loop || !getState().telegram) return;
  const ctl = new AbortController();
  loop = ctl;
  setEph({ telegramStatus: "Connecting…" });

  void (async () => {
    while (!ctl.signal.aborted) {
      const tg = getState().telegram;
      if (!tg) break;
      try {
        const updates = await api<Update[]>(tg.token, "getUpdates", { offset: tg.offset, timeout: 25, allowed_updates: ["message"] }, ctl.signal);
        setEph({ telegramStatus: "Connected" });
        for (const u of updates) {
          setState((s) => (s.telegram ? { telegram: { ...s.telegram, offset: u.update_id + 1 } } : {}));
          void onUpdate(u, handle);
        }
      } catch (e) {
        if (ctl.signal.aborted) break;
        setEph({ telegramStatus: `Problem: ${(e as Error).message}. Retrying…` });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    if (loop === ctl) loop = null;
  })();
}

async function onUpdate(u: Update, handle: TelegramHandler) {
  const tg = getState().telegram;
  const m = u.message;
  if (!tg || !m || m.chat.type !== "private") return;
  const text = m.text?.trim();

  if (tg.chatId === null) {
    const match = text && /^\/start\s+(\S+)/i.exec(text);
    if (match && match[1].toUpperCase() === tg.pairingCode) {
      setState((s) => (s.telegram ? { telegram: { ...s.telegram, chatId: m.chat.id } } : {}));
      await api(tg.token, "sendMessage", { chat_id: m.chat.id, text: "Paired. Messages you send here now go to the same conversation as the app." }).catch(() => undefined);
    } else {
      await api(tg.token, "sendMessage", { chat_id: m.chat.id, text: "This assistant is private. Send /start followed by the pairing code shown in the app." }).catch(() => undefined);
    }
    return;
  }
  if (m.chat.id !== tg.chatId) return; // never answer strangers once paired
  if (!text) {
    await api(tg.token, "sendMessage", { chat_id: m.chat.id, text: "I can only read text messages here for now." }).catch(() => undefined);
    return;
  }
  const reply = await handle(text, (msg) => void sendToOwner(msg));
  await sendToOwner(reply);
}
