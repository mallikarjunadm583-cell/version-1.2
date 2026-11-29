import { useState } from "react";
import { Send, Phone } from "lucide-react";
import { Button, Card, Field, Modal, Page, TextInput } from "../components/ui";
import { useAppState, useEph } from "../lib/store";
import { connectTelegram, disconnectTelegram } from "../lib/telegram";

function TelegramModal({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      await connectTelegram(token);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Connect Telegram"
      onClose={onClose}
      footer={
        <Button variant="primary" disabled={busy || !token.trim()} onClick={go}>
          {busy ? "Checking…" : "Connect"}
        </Button>
      }
    >
      <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>
          In Telegram, open <b>@BotFather</b> and send <code>/newbot</code>.
        </li>
        <li>Copy the bot token it gives you and paste it below.</li>
        <li>Open your new bot and send the pairing code that appears here. Only that chat is ever answered.</li>
      </ol>
      <Field label="Bot token">
        <TextInput type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456:ABC-DEF…" onKeyDown={(e) => e.key === "Enter" && void go()} />
      </Field>
      <p className="text-xs text-muted">The token is stored in this browser. Messages are read by this page directly from Telegram, so it only works while Nudge is open.</p>
      {err && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {err}
        </p>
      )}
    </Modal>
  );
}

export default function Channels() {
  const s = useAppState();
  const eph = useEph();
  const [modal, setModal] = useState(false);
  const tg = s.telegram;

  return (
    <Page title="Channels" sub="Nudge must be open to receive messages. If Nudge runs on this computer, keep the computer awake.">
      <h2 className="mb-3 text-sm text-muted">Available</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#229ed9] text-white">
              <Send size={20} />
            </span>
            <div className="flex-1">
              <div className="font-medium">Telegram</div>
              <div className="text-sm text-muted">Chat with Nudge in Telegram.</div>
            </div>
            {tg ? (
              <Button size="sm" variant="danger" onClick={() => confirm("Disconnect Telegram? The bot token is removed from this browser.") && disconnectTelegram()}>
                Disconnect
              </Button>
            ) : (
              <Button size="sm" onClick={() => setModal(true)}>
                Connect
              </Button>
            )}
          </div>
          {tg && (
            <div className="mt-4 rounded-2xl bg-fg/5 p-4 text-sm" role="status">
              <div>
                Bot <b>@{tg.botUsername}</b> · {eph.telegramStatus || "Starting…"}
              </div>
              {tg.chatId === null ? (
                <p className="mt-2 text-muted">
                  Waiting for pairing. Open{" "}
                  <a className="text-accent underline" href={`https://t.me/${tg.botUsername}`} target="_blank" rel="noopener noreferrer">
                    t.me/{tg.botUsername}
                  </a>{" "}
                  and send: <code className="rounded bg-fg/10 px-1.5 py-0.5 font-mono">/start {tg.pairingCode}</code>
                </p>
              ) : (
                <p className="mt-2 text-muted">Paired. Messages from your chat join this conversation, and schedule results are sent there too. Actions that need approval wait for you in the app.</p>
              )}
            </div>
          )}
        </Card>
        <Card className="flex items-center gap-4 p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#25d366] text-white">
            <Phone size={20} />
          </span>
          <div className="flex-1">
            <div className="font-medium">WhatsApp</div>
            <div className="text-sm text-muted">Chat with Nudge in WhatsApp.</div>
            <div className="mt-1 text-xs text-muted/80">Needs a server with a WhatsApp session · not possible in a browser-only app</div>
          </div>
          <Button size="sm" disabled title="WhatsApp needs an always-on server.">
            Unavailable
          </Button>
        </Card>
      </div>
      {modal && <TelegramModal onClose={() => setModal(false)} />}
    </Page>
  );
}
