import { radioProps } from "../lib/a11y";
// Finding an opponent: the matchmaking queue, and challenge links for friends.
import { useEffect, useRef, useState } from "preact/hooks";
import { navigate } from "../lib/router";
import { useMe, meKnown } from "../lib/me";
import { api, ApiError } from "../lib/api";
import { parseTc, tcName, tcLabel } from "../lib/timecontrols";
import { ONLINE_TCS, parseTcKey, type LobbyServerMsg } from "../../shared/protocol";
import { speedOf } from "../../shared/clock";
import { unlockAudio } from "../lib/sound";
import { ReplayBoard, EVERGREEN_GAME } from "../components/ReplayBoard";

function tcKeyOf(q: string | null): string {
  const tc = parseTc(q);
  const k = tc ? `${tc.initial}+${tc.increment}` : "";
  return ONLINE_TCS.includes(k) ? k : "300+3";
}

/** A pawn rocking on its base while we wait. */
function WaitingPawn() {
  return (
    <svg class="seek-pawn" viewBox="0 0 40 44" width="34" height="38" aria-hidden="true">
      <path d="M20 4a6.5 6.5 0 0 0-4 11.6c-2.6 1.4-4.2 3.6-4.2 6.2h4.6c-.4 4.4-2.6 8.6-6.4 11.6V38h20v-4.6c-3.8-3-6-7.2-6.4-11.6h4.6c0-2.6-1.6-4.8-4.2-6.2A6.5 6.5 0 0 0 20 4z" />
      <rect x="6" y="38" width="28" height="4.5" rx="1.5" />
    </svg>
  );
}

function LoginFirst({ what }: { what: string }) {
  const here = location.pathname + location.search;
  return (
    <div class="page-narrow">
      <h1 class="section-title">{what}</h1>
      <p>Online games need an account, so your opponent knows who they're playing and ratings can move. It takes a username and a password, no email.</p>
      <div class="btn-row">
        <a class="btn" href={`/signup?next=${encodeURIComponent(here)}`}>Create an account</a>
        <a class="btn-quiet" href={`/login?next=${encodeURIComponent(here)}`}>Log in</a>
      </div>
    </div>
  );
}

function TcPicker({ value, onPick }: { value: string; onPick: (k: string) => void }) {
  return (
    <div class="tc-grid" role="radiogroup" aria-label="Time control">
      {ONLINE_TCS.map((k) => {
        const tc = parseTcKey(k)!;
        return (
          <button {...radioProps(k === value)} class={"tc" + (k === value ? " on" : "")} onClick={() => onPick(k)}>
            <span class="tc-main">{tcLabel(tc)}</span>
            <span class="tc-sub">{speedOf(tc)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** /play/online?tc=300+3 — join the queue at once, as the home page promised. */
export function OnlineSeek({ query }: { query: URLSearchParams }) {
  const me = useMe();
  const known = meKnown();
  const [tc, setTc] = useState(tcKeyOf(query.get("tc")));
  const [rated, setRated] = useState(query.get("casual") !== "1");
  const [state, setState] = useState<"idle" | "connecting" | "seeking" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [since, setSince] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [, tick] = useState(0);
  const ws = useRef<WebSocket | null>(null);

  const stop = () => {
    const w = ws.current;
    ws.current = null;
    if (w) {
      w.onclose = null;
      w.close();
    }
  };

  const seek = (key = tc, r = rated) => {
    stop();
    unlockAudio();
    setError(null);
    setState("connecting");
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const w = new WebSocket(`${proto}//${location.host}/api/lobby/ws`);
    ws.current = w;
    w.onopen = () => w.send(JSON.stringify({ t: "seek", tc: key, rated: r }));
    // Keep the connection from idling out while nobody is around.
    const keepAlive = setInterval(() => (w.readyState === WebSocket.OPEN ? w.send(JSON.stringify({ t: "ping" })) : clearInterval(keepAlive)), 25_000);
    w.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as LobbyServerMsg;
      if (m.t === "seeking") {
        setState("seeking");
        setSince(Date.now());
      } else if (m.t === "paired") {
        stop();
        navigate(`/game/${m.gameId}`);
      } else if (m.t === "counts") setCounts(m.seeking);
      else if (m.t === "error") {
        setError(m.message);
        setState("error");
      }
    };
    w.onclose = (e) => {
      if (ws.current !== w) return;
      ws.current = null;
      setState("error");
      setError(e.code === 4000 ? "You started looking for a game in another tab." : "Lost the connection to the server.");
    };
  };

  useEffect(() => {
    if (me && query.get("go") === "1") seek();
    return stop;
  }, [me?.id]);

  useEffect(() => {
    if (state !== "seeking") return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  if (!known) return <div class="page-narrow" />;
  if (!me) return <LoginFirst what="Play online" />;

  const waiting = state === "seeking" ? Math.floor((Date.now() - since) / 1000) : 0;
  const others = Math.max(0, (counts[`${tc}/${rated ? "rated" : "casual"}`] ?? 0) - (state === "seeking" ? 1 : 0));
  return (
    <div class="page-narrow online-seek">
      <h1 class="section-title">Play online</h1>
      {state === "seeking" || state === "connecting" ? (
        <div class="seek-card">
          <WaitingPawn />
          <div>
            <div class="seek-title" role="status">
              Looking for an opponent · {tcName(parseTcKey(tc))} · {rated ? "rated" : "casual"}
            </div>
            <div class="seek-sub">
              {state === "connecting"
                ? "Connecting…"
                : `${waiting}s · ${others === 0 ? "nobody else is waiting at this time control yet" : `${others} other ${others === 1 ? "player" : "players"} waiting`}`}
            </div>
            {waiting >= 30 && (
              <p class="muted seek-hint">
                It's quiet. You could <a href={`/play/friend?tc=${encodeURIComponent(tc)}`}>send a friend a link</a> or{" "}
                <a href="/">play a bot</a> while you wait.
              </p>
            )}
          </div>
          <button class="btn-quiet" onClick={() => { stop(); setState("idle"); }}>Cancel</button>
        </div>
      ) : null}
      {state === "seeking" || state === "connecting" ? (
        <div class="seek-replay">
          <ReplayBoard
            pgnMoves={EVERGREEN_GAME}
            title="Berlin, 1852 — the Evergreen Game"
            caption="While you wait: Anderssen gives up his queen on move 21 and mates with two bishops three moves later."
          />
        </div>
      ) : (
        <>
          {error && <div class="error" role="alert">{error}</div>}
          <TcPicker value={tc} onPick={setTc} />
          <div class="seek-opts">
            <label class="toggle">
              <input type="checkbox" checked={rated} onChange={(e) => setRated((e.target as HTMLInputElement).checked)} />
              Rated
            </label>
            <button class="btn" onClick={() => seek()}>Find an opponent</button>
          </div>
          <p class="muted">
            You're paired with someone near your rating at the same time control; the range widens the longer you wait.{" "}
            <a href={`/play/friend?tc=${encodeURIComponent(tc)}`}>Challenge a friend instead</a>.
          </p>
        </>
      )}
    </div>
  );
}

/** /play/friend — make a challenge link. */
export function FriendChallenge({ query }: { query: URLSearchParams }) {
  const me = useMe();
  const known = meKnown();
  const [tc, setTc] = useState(tcKeyOf(query.get("tc")));
  const [color, setColor] = useState<"random" | "white" | "black">("random");
  const [rated, setRated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!known) return <div class="page-narrow" />;
  if (!me) return <LoginFirst what="Challenge a friend" />;
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("/api/challenges", { method: "POST", body: { tc, color, rated } });
      navigate(`/challenge/${r.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't make the challenge.");
      setBusy(false);
    }
  };
  return (
    <div class="page-narrow">
      <h1 class="section-title">Challenge a friend</h1>
      <p class="muted">You get a link. Whoever opens it first and accepts plays you.</p>
      {error && <div class="error" role="alert">{error}</div>}
      <TcPicker value={tc} onPick={setTc} />
      <div class="seek-opts">
        <div class="seg" role="radiogroup" aria-label="Your colour">
          {(["white", "random", "black"] as const).map((c) => (
            <button {...radioProps(color === c)} class={color === c ? "on" : ""} onClick={() => setColor(c)}>
              {c === "random" ? "Random" : c === "white" ? "White" : "Black"}
            </button>
          ))}
        </div>
        <label class="toggle">
          <input type="checkbox" checked={rated} onChange={(e) => setRated((e.target as HTMLInputElement).checked)} />
          Rated
        </label>
        <button class="btn" disabled={busy} onClick={create}>Make the link</button>
      </div>
    </div>
  );
}

interface ChallengeOut {
  id: string;
  from: string;
  tc: string;
  color: string;
  rated: boolean;
  status: string;
  gameId: string | null;
  mine: boolean;
}

/** /challenge/:id — the link a friend opens; the challenger waits here. */
export function ChallengePage({ id }: { id: string }) {
  const me = useMe();
  const known = meKnown();
  const [c, setC] = useState<ChallengeOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = async () => {
      try {
        const r = await api<ChallengeOut>(`/api/challenges/${encodeURIComponent(id)}`);
        if (!live) return;
        setC(r);
        // Only the challenger is sent on to the game; anyone else sees "already taken".
        if (r.mine && r.status === "accepted" && r.gameId) return navigate(`/game/${r.gameId}`, true);
        if (r.status === "open") timer = setTimeout(load, r.mine ? 1500 : 4000) as unknown as number;
      } catch (e) {
        if (live) setError(e instanceof ApiError ? e.message : "Couldn't load the challenge.");
      }
    };
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, me?.id]);

  if (error) return <div class="page-narrow"><h1 class="section-title">Challenge</h1><p class="error" role="alert">{error}</p></div>;
  if (!c || !known) return <div class="page-narrow" />;
  const tc = parseTcKey(c.tc);
  const desc = `${tcName(tc)} · ${c.rated ? "rated" : "casual"}`;
  const link = `${location.origin}/challenge/${c.id}`;

  if (c.status !== "open") {
    return (
      <div class="page-narrow">
        <h1 class="section-title">Challenge</h1>
        <p>This challenge from {c.from} is {c.status === "expired" ? "more than a day old" : c.status === "cancelled" ? "cancelled" : "already taken"}.</p>
        <div class="btn-row">
          {c.status === "accepted" && c.gameId && <a class="btn-quiet" href={`/game/${c.gameId}`}>Watch the game</a>}
          <a class="btn" href="/play/online">Find another game</a>
        </div>
      </div>
    );
  }

  if (c.mine) {
    return (
      <div class="page-narrow">
        <h1 class="section-title">Waiting for your friend</h1>
        <p class="muted">{desc}. Send this link; the game starts when they accept.</p>
        <div class="copy-row">
          <input class="input" readOnly value={link} aria-label="Challenge link" onFocus={(e) => (e.target as HTMLInputElement).select()} />
          <button
            class="btn"
            onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ title: "A game of chess", url: link });
                else {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                }
              } catch {}
            }}
          >
            {copied ? "Copied" : "Share link"}
          </button>
        </div>
        <div class="seek-card slim">
          <WaitingPawn />
          <div class="seek-sub">Waiting… this page moves to the game by itself.</div>
          <button
            class="btn-quiet"
            onClick={async () => {
              await api(`/api/challenges/${encodeURIComponent(c.id)}`, { method: "DELETE" }).catch(() => {});
              navigate("/play/friend");
            }}
          >
            Cancel
          </button>
        </div>
        <div class="seek-replay">
          <ReplayBoard
            pgnMoves={EVERGREEN_GAME}
            title="Berlin, 1852 — the Evergreen Game"
            caption="While you wait: Anderssen gives up his queen on move 21 and mates with two bishops three moves later."
          />
        </div>
      </div>
    );
  }

  const yourColor = c.color === "random" ? "a random colour" : c.color === "white" ? "Black" : "White";
  return (
    <div class="page-narrow">
      <h1 class="section-title">{c.from} challenges you</h1>
      <p>{desc}. You play {yourColor}.</p>
      {me ? (
        <div class="btn-row">
          <button
            class="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              unlockAudio();
              try {
                const r = await api<{ gameId: string }>(`/api/challenges/${encodeURIComponent(c.id)}/accept`, { method: "POST" });
                navigate(`/game/${r.gameId}`);
              } catch (e) {
                setError(e instanceof ApiError ? e.message : "Couldn't accept.");
              }
            }}
          >
            Accept and play
          </button>
          <a class="btn-quiet" href="/">Not now</a>
        </div>
      ) : (
        <div class="btn-row">
          <a class="btn" href={`/signup?next=${encodeURIComponent(`/challenge/${c.id}`)}`}>Create an account to play</a>
          <a class="btn-quiet" href={`/login?next=${encodeURIComponent(`/challenge/${c.id}`)}`}>Log in</a>
        </div>
      )}
    </div>
  );
}
