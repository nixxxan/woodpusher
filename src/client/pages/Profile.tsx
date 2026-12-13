import { useEffect, useRef, useState } from "preact/hooks";
import { tcLabel } from "../../shared/clock";
import { api, ApiError, type RatingOut } from "../lib/api";
import { useMe } from "../lib/me";

interface GameRow {
  id: string;
  kind: string;
  rated: boolean;
  speed: string;
  tc: string;
  white: { name: string; rating: number | null; diff: number | null; user: boolean };
  black: { name: string; rating: number | null; diff: number | null; user: boolean };
  result: string;
  reason: string;
  plies: number;
  youWhite: boolean;
  endedAt: number;
}
interface ProfileData {
  user: { username: string; createdAt: number; seenAt: number; bio: string; country: string };
  ratings: RatingOut[];
  games: GameRow[];
  counts: { games: number; rated: number };
  friend: "none" | "friends" | "incoming" | "outgoing" | null;
  blockedByMe?: boolean;
}

const SPEED_LABEL: Record<string, string> = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical", correspondence: "Untimed", puzzle: "Puzzles" };

export function Profile({ name }: { name: string }) {
  const me = useMe();
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState<GameRow[]>([]);
  const [done, setDone] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const current = useRef(name);
  current.current = name;

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setMore([]);
    setDone(false);
    api<ProfileData>(`/api/users/${encodeURIComponent(name)}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        setDone(d.games.length < 20);
      })
      .catch((e) => live && setError(e instanceof ApiError ? e.message : "Couldn't load this profile."));
    return () => {
      live = false;
    };
  }, [name, me?.id]);

  if (error) return <div class="empty-state"><h1>{error}</h1><p><a href="/">Back to the start</a></p></div>;
  if (!data) return <p class="muted">Loading…</p>;

  const games = [...data.games, ...more];
  const mine = me?.username.toLowerCase() === data.user.username.toLowerCase();
  const played = data.ratings.filter((r) => r.games > 0);

  async function loadMore() {
    const last = games[games.length - 1];
    if (!last || loadingMore) return;
    const forName = name;
    setLoadingMore(true);
    try {
      const r = await api<{ games: GameRow[] }>(`/api/users/${encodeURIComponent(forName)}/games?before=${last.endedAt}`);
      if (current.current !== forName) return;
      setMore((prev) => [...prev, ...r.games]);
      if (r.games.length < 30) setDone(true);
    } catch {
      // leave the button so it can be tried again
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div class="profile">
      <header class="profile-head">
        <div class="profile-initial" aria-hidden="true">{data.user.username[0].toUpperCase()}</div>
        <div>
          <h1>{data.user.username}</h1>
          <p class="muted">
            {data.user.country && <span>{flagName(data.user.country)} · </span>}
            Joined {new Date(data.user.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long" })}
            {" · "}last seen {ago(data.user.seenAt)}
          </p>
          {data.user.bio && <p class="profile-bio">{data.user.bio}</p>}
        </div>
        {mine && <a class="btn-quiet" href="/settings#account">Edit profile</a>}
        {!mine && me && data.friend && !data.blockedByMe && <FriendButton name={data.user.username} status={data.friend} onChange={(friend) => setData({ ...data, friend })} />}
      </header>

      <section>
        <h2 class="section-title">Ratings</h2>
        <div class="rating-grid">
          {data.ratings.map((r) => (
            <div class={"rating-cell" + (r.games ? "" : " unplayed")}>
              <span class="rating-speed">{SPEED_LABEL[r.speed]}</span>
              <strong>{r.rating}{r.provisional ? "?" : ""}</strong>
              <span class="muted">
                {r.speed === "puzzle"
                  ? r.games ? `${r.wins} of ${r.games} solved` : "None tried"
                  : r.games ? `${r.games} game${r.games === 1 ? "" : "s"}` : "Not played"}
              </span>
            </div>
          ))}
        </div>
        <p class="muted small">
          Glicko-2. A "?" means the rating is still provisional (deviation above 110).
          {played.length === 0 && " Ratings change only in rated online games."}
        </p>
      </section>

      <section>
        <h2 class="section-title">Games <span class="count">{data.counts.games}</span></h2>
        {games.length === 0 ? (
          <p class="muted">No games yet.</p>
        ) : (
          <ul class="game-list">
            {games.map((g) => {
              const you = g.youWhite ? g.white : g.black;
              const opp = g.youWhite ? g.black : g.white;
              const local = g.kind === "local";
              const score = local || g.result === "1/2-1/2" ? "draw" : (g.result === "1-0") === g.youWhite ? "win" : "loss";
              const resultText = local ? g.result.replace("1/2", "½").replace("1/2", "½") : score === "win" ? "Won" : score === "loss" ? "Lost" : "Draw";
              return (
                <li>
                  <a href={`/analysis?game=${g.id}`} class={"game-row " + (local ? "neutral" : score)}>
                    <span class="gr-result">{resultText}</span>
                    <span class="gr-opp">
                      {local ? "Two players, one screen" : <>vs {opp.name}</>}
                      {!local && opp.rating ? <span class="muted"> ({opp.rating})</span> : null}
                    </span>
                    <span class="gr-meta muted">
                      {kindLabel(g)} · {Math.ceil(g.plies / 2)} moves · {g.reason}
                    </span>
                    {g.rated && you.diff !== null && (
                      <span class={"gr-diff " + (you.diff >= 0 ? "up" : "down")}>{you.diff >= 0 ? "+" : ""}{you.diff}</span>
                    )}
                    <time class="gr-date muted" dateTime={new Date(g.endedAt).toISOString()}>{ago(g.endedAt)}</time>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
        {!done && games.length > 0 && (
          <button class="btn-quiet" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Older games"}</button>
        )}
      </section>
    </div>
  );
}

function kindLabel(g: GameRow): string {
  const m = /^(\d+)\+(\d+)$/.exec(g.tc);
  const tc = m && +m[1] > 0 ? tcLabel({ initial: +m[1], increment: +m[2] }) : "untimed";
  if (g.kind === "online") return `${g.rated ? "Rated" : "Casual"} ${SPEED_LABEL[g.speed]?.toLowerCase()} ${tc}`;
  if (g.kind === "coach") return `Coach game, ${tc}`;
  if (g.kind === "bot") return `Bot game, ${tc}`;
  return `Same device, ${tc}`;
}

const FRIEND_LABEL = { none: "Add friend", outgoing: "Request sent · cancel", incoming: "Accept friend request", friends: "Friends · remove" } as const;

function FriendButton({ name, status, onChange }: { name: string; status: keyof typeof FRIEND_LABEL; onChange: (s: keyof typeof FRIEND_LABEL) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const click = async () => {
    if (status === "friends" && !confirm(`Remove ${name} from your friends?`)) return;
    setBusy(true);
    setErr(null);
    try {
      const add = status === "none" || status === "incoming";
      const r = await api<{ status: keyof typeof FRIEND_LABEL }>(`/api/users/${encodeURIComponent(name)}/friend`, { method: add ? "POST" : "DELETE", body: add ? {} : undefined });
      onChange(r.status);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="friend-btn">
      <button class={status === "none" || status === "incoming" ? "btn" : "btn-quiet"} disabled={busy} onClick={click}>
        {FRIEND_LABEL[status]}
      </button>
      {err && <p class="form-error" role="alert">{err}</p>}
    </div>
  );
}

export function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString();
}

function flagName(code: string): string {
  try {
    return new Intl.DisplayNames(undefined, { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
