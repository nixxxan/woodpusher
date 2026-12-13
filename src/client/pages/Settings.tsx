import { radioProps } from "../lib/a11y";
import { useEffect, useState } from "preact/hooks";
import { settings, type Settings as S } from "../lib/settings";
import { useMe } from "../lib/me";
import { api, logout, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { playSound } from "../lib/sound";

function useSettings(): S {
  const [s, set] = useState(settings.get());
  useEffect(() => {
    const off = settings.subscribe(set);
    return () => void off();
  }, []);
  return s;
}

const BOARDS: { id: S["board"]; name: string; light: string; dark: string }[] = [
  { id: "walnut", name: "Walnut", light: "#e9cfa3", dark: "#a8774a" },
  { id: "maple", name: "Maple", light: "#f2e1c3", dark: "#c8a272" },
  { id: "slate", name: "Slate", light: "#dee3e6", dark: "#8ca2ad" },
  { id: "newsprint", name: "Newsprint", light: "#ebe7df", dark: "#a69d8d" },
];

export function Settings() {
  const s = useSettings();
  const me = useMe();
  const set = (p: Partial<S>) => settings.set(p);

  return (
    <div class="settings">
      <h1 class="section-title">Settings</h1>

      <section class="panel pad settings-group" id="account">
        <h2>Account</h2>
        {me ? <AccountForm username={me.username} /> : (
          <div class="settings-row">
            <p class="muted">Play without an account, or create one to get ratings and keep your games.</p>
            <div class="btn-row">
              <a class="btn" href="/signup?next=/settings">Create account</a>
              <a class="btn-quiet" href="/login?next=/settings">Log in</a>
            </div>
          </div>
        )}
      </section>

      <section class="panel pad settings-group">
        <h2>Board</h2>
        <div class="board-swatches" role="radiogroup" aria-label="Board colours">
          {BOARDS.map((b) => (
            <button
              {...radioProps(s.board === b.id)}
              class={"swatch" + (s.board === b.id ? " on" : "")}
              onClick={() => set({ board: b.id })}
            >
              <span class="swatch-squares" style={{ "--l": b.light, "--d": b.dark }} aria-hidden="true" />
              {b.name}
            </button>
          ))}
        </div>
        <Toggle label="Show coordinates" checked={s.coordinates} onChange={(v) => set({ coordinates: v })} />
        <Toggle label="Show legal moves" checked={s.showLegal} onChange={(v) => set({ showLegal: v })} />
        <Toggle label="Animate pieces" checked={s.animation} onChange={(v) => set({ animation: v })} />
        <Toggle label="Light page colours" hint="The default is the dark walnut theme." checked={s.theme === "light"} onChange={(v) => set({ theme: v ? "light" : "dark" })} />
      </section>

      <section class="panel pad settings-group">
        <h2>Moves</h2>
        <Toggle label="Premoves" hint="Make your next move while the opponent is thinking." checked={s.premoves} onChange={(v) => set({ premoves: v })} />
        <div class="settings-row">
          <label for="autoq">Promote to a queen automatically</label>
          <select id="autoq" value={s.autoQueen} onChange={(e) => set({ autoQueen: (e.target as HTMLSelectElement).value as S["autoQueen"] })}>
            <option value="always">Always</option>
            <option value="premove">Only for premoves</option>
            <option value="never">Never, always ask</option>
          </select>
        </div>
        <Toggle label="Ask before resigning" checked={s.confirmResign} onChange={(v) => set({ confirmResign: v })} />
      </section>

      <section class="panel pad settings-group">
        <h2>Sound</h2>
        <Toggle label="Sound" checked={s.sound} onChange={(v) => set({ sound: v })} />
        <div class="settings-row">
          <label for="vol">Volume</label>
          <input
            id="vol"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={s.volume}
            disabled={!s.sound}
            onChange={() => playSound("move")}
            onInput={(e) => set({ volume: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <p class="muted small">Recordings of real wooden pieces, released under CC0. See <a href="https://github.com/nixxxan/woodpusher/blob/main/public/sounds/CREDITS.md" target="_blank" rel="noopener">the credits</a>.</p>
      </section>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="settings-row toggle-row">
      <span>
        {label}
        {hint && <small class="muted">{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
    </label>
  );
}

function AccountForm({ username }: { username: string }) {
  const [bio, setBio] = useState("");
  const [country, setCountry] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  // The form stays disabled until the current values have loaded, so saving
  // can never send blanks over a bio that simply hadn't arrived yet.
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setReady(false);
    api<{ user: { bio: string; country: string } }>(`/api/users/${encodeURIComponent(username)}`)
      .then((d) => {
        if (!live) return;
        setBio(d.user.bio);
        setCountry(d.user.country);
        setReady(true);
      })
      .catch(() => live && setStatus("Couldn't load your profile. Reload to try again."));
    return () => {
      live = false;
    };
  }, [username]);

  async function save(e: Event) {
    e.preventDefault();
    if (!ready || busy) return;
    setStatus(null);
    setBusy(true);
    try {
      await api("/api/me", { method: "PATCH", body: { bio, country } });
      setStatus("Saved.");
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      <p>Signed in as <a href={`/@/${username}`}><strong>{username}</strong></a>.</p>
      <div class="field">
        <label for="bio">About you</label>
        <textarea id="bio" rows={3} maxLength={400} disabled={!ready} value={bio} onInput={(e) => setBio((e.target as HTMLTextAreaElement).value)} />
      </div>
      <div class="field">
        <label for="country">Country code (optional)</label>
        <input id="country" maxLength={2} autocapitalize="characters" disabled={!ready} value={country} placeholder="e.g. AU" onInput={(e) => setCountry((e.target as HTMLInputElement).value.toUpperCase())} />
      </div>
      {status && <p class="muted" role="status">{status}</p>}
      <div class="btn-row">
        <button class="btn" type="submit" disabled={!ready || busy}>{busy ? "Saving…" : "Save profile"}</button>
        <button
          class="btn-quiet"
          type="button"
          onClick={async () => {
            try {
              await logout();
              navigate("/");
            } catch {
              setStatus("Couldn't log out: no connection to the server. Try again.");
            }
          }}
        >
          Log out
        </button>
      </div>
    </form>
  );
}
