import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { api, ApiError } from "../lib/api";
import { useMe, meKnown } from "../lib/me";
import { navigate } from "../lib/router";
import { radioProps } from "../lib/a11y";
import { ONLINE_TCS } from "../../shared/protocol";
import { ago } from "./Profile";

// ---------- shared bits ----------

const SPEEDS = [
  { key: "bullet", label: "Bullet" },
  { key: "blitz", label: "Blitz" },
  { key: "rapid", label: "Rapid" },
  { key: "classical", label: "Classical" },
  { key: "puzzle", label: "Puzzles" },
];

export function tcLabel(tc: string): string {
  const [i, inc] = tc.split("+").map(Number);
  const min = i / 60;
  return `${min < 1 ? min.toFixed(1).replace(/^0/, "") : min}+${inc}`;
}

function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const lastPath = useRef(path);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setError(null);
    // A different list (another tab, a search): don't show the old one under the new heading.
    if (lastPath.current !== path) setData(null);
    lastPath.current = path;
    api<T>(path)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : "Couldn't load this page."));
    return () => {
      live = false;
    };
  }, [path, n, ...deps]);
  return { data, error, reload: () => setN((x) => x + 1), setData };
}

function Player({ name, online }: { name: string; online?: boolean }) {
  return (
    <a class="player-link" href={`/@/${encodeURIComponent(name)}`}>
      {online !== undefined && <span class={"presence" + (online ? " on" : "")} aria-hidden="true" />}
      {name}
      {online !== undefined && <span class="sr-only">{online ? " (online)" : " (offline)"}</span>}
    </a>
  );
}

function SignInFirst({ what, next }: { what: string; next: string }) {
  return (
    <div class="panel pad">
      <p>
        <a href={`/login?next=${encodeURIComponent(next)}`}>Log in</a> or <a href={`/signup?next=${encodeURIComponent(next)}`}>create an account</a> to {what}.
      </p>
    </div>
  );
}

function Loading({ error, children }: { error: string | null; children?: ComponentChildren }) {
  if (error) return <div class="empty-state"><h1>{error}</h1><p><a href="/community">Back to Community</a></p></div>;
  return <p class="muted">{children ?? "Loading…"}</p>;
}

function useNow(every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

function countdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`;
}

// ---------- hub ----------

interface Board {
  speed: string;
  players: { name: string; rating: number; games: number }[];
}
interface TourneyRow {
  id: string;
  name: string;
  tc: string;
  startsAt: number;
  minutes: number;
  status: string;
  players: number;
  winner: string | null;
}

export function CommunityHub() {
  const me = useMe();
  const boards = useLoad<{ boards: Board[] }>("/api/leaderboard");
  const tours = useLoad<{ live: TourneyRow[]; finished: TourneyRow[] }>("/api/tournaments");
  const friends = useLoad<{ friends: { name: string; online: boolean }[]; incoming: string[] }>(me ? "/api/friends" : null, [me?.id]);
  const clubs = useLoad<{ clubs: { slug: string; name: string; members: number }[]; mine: { slug: string; name: string }[] }>("/api/clubs", [me?.id]);
  const now = useNow(1000);
  const next = tours.data?.live[0];

  return (
    <div class="community">
      <h1 class="section-title">Community</h1>
      <div class="community-grid">
        <section class="panel pad hub-card hub-arena">
          <div class="hub-kicker">Tournaments</div>
          {next ? (
            <>
              <h2 class="hub-title"><a href={`/tournaments/${next.id}`}>{next.name}</a></h2>
              <p class="muted">
                {tcLabel(next.tc)} · {next.minutes} minutes · {next.players} {next.players === 1 ? "player" : "players"}
              </p>
              <p class="hub-count">
                {next.startsAt > now ? <>Starts in <strong>{countdown(next.startsAt - now)}</strong></> : <>Running · ends in <strong>{countdown(next.startsAt + next.minutes * 60_000 - now)}</strong></>}
              </p>
              <div class="btn-row">
                <a class="btn" href={`/tournaments/${next.id}`}>Open</a>
                <a class="btn-quiet" href="/tournaments">All tournaments</a>
              </div>
            </>
          ) : (
            <p class="muted">
              {tours.error ?? (tours.data ? <>No tournament is scheduled right now. <a href="/tournaments#new">Create one</a>.</> : "Loading…")}
            </p>
          )}
        </section>

        <section class="panel pad hub-card">
          <div class="hub-kicker">Friends</div>
          {!me ? (
            <p class="muted"><a href="/login?next=%2Ffriends">Log in</a> to add friends and see who's online.</p>
          ) : friends.data ? (
            <>
              <h2 class="hub-title"><a href="/friends">{friends.data.friends.filter((f) => f.online).length} online</a></h2>
              <ul class="plain-list">
                {friends.data.friends.slice(0, 5).map((f) => (
                  <li><Player name={f.name} online={f.online} /></li>
                ))}
                {friends.data.friends.length === 0 && <li class="muted">No friends yet. Add someone from their profile.</li>}
              </ul>
              {friends.data.incoming.length > 0 && (
                <p><a href="/friends">{friends.data.incoming.length} friend {friends.data.incoming.length === 1 ? "request" : "requests"} waiting</a></p>
              )}
            </>
          ) : (
            <p class="muted">{friends.error ?? "Loading…"}</p>
          )}
        </section>

        <section class="panel pad hub-card">
          <div class="hub-kicker">Clubs</div>
          {clubs.data ? (
            <>
              <h2 class="hub-title"><a href="/clubs">{clubs.data.mine.length ? "Your clubs" : "Find a club"}</a></h2>
              <ul class="plain-list">
                {(clubs.data.mine.length ? clubs.data.mine : clubs.data.clubs).slice(0, 5).map((c) => (
                  <li><a href={`/clubs/${c.slug}`}>{c.name}</a></li>
                ))}
                {clubs.data.clubs.length === 0 && <li class="muted">No clubs yet. Start the first one.</li>}
              </ul>
            </>
          ) : (
            <p class="muted">{clubs.error ?? "Loading…"}</p>
          )}
        </section>
      </div>

      <h2 class="band-title">Leaderboards <a class="band-more" href="/leaderboard">See all</a></h2>
      {!boards.data ? (
        <p class="muted">{boards.error ?? "Loading…"}</p>
      ) : boards.data.boards.every((b) => b.players.length === 0) ? (
        <p class="panel pad muted">
          No established ratings yet. A rating counts once it settles (about a dozen rated games or puzzles), so the first boards fill up soon.
        </p>
      ) : (
        <div class="board-strip">
          {boards.data.boards.map((b) => (
            <section class="panel lb-mini">
              <h3><a href={`/leaderboard?speed=${b.speed}`}>{SPEEDS.find((s) => s.key === b.speed)?.label}</a></h3>
              {b.players.length === 0 ? (
                <p class="muted small">Nobody yet</p>
              ) : (
                <ol>
                  {b.players.slice(0, 5).map((p) => (
                    <li><Player name={p.name} /> <span class="lb-rating">{p.rating}</span></li>
                  ))}
                </ol>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- leaderboard ----------

export function Leaderboard({ query }: { query: URLSearchParams }) {
  const speed = SPEEDS.some((s) => s.key === query.get("speed")) ? query.get("speed")! : "blitz";
  const { data, error } = useLoad<{ players: { name: string; rating: number; games: number }[] }>(`/api/leaderboard?speed=${speed}`);
  const me = useMe();
  return (
    <div class="page-narrow">
      <h1 class="section-title">Leaderboard</h1>
      <div class="seg lb-tabs" role="radiogroup" aria-label="Rating">
        {SPEEDS.map((s) => (
          <button {...radioProps(speed === s.key)} class={speed === s.key ? "on" : ""} onClick={() => navigate(`/leaderboard?speed=${s.key}`, true)}>
            {s.label}
          </button>
        ))}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : data.players.length === 0 ? (
        <div class="panel pad"><p class="muted">Nobody has an established {speed} rating yet. Play rated games to get on the board.</p></div>
      ) : (
        <table class="standings">
          <thead>
            <tr><th scope="col">#</th><th scope="col">Player</th><th scope="col" class="num">Rating</th><th scope="col" class="num">{speed === "puzzle" ? "Puzzles" : "Games"}</th></tr>
          </thead>
          <tbody>
            {data.players.map((p, i) => (
              <tr class={me?.username === p.name ? "me" : ""}>
                <td class="rank">{i + 1}</td>
                <td><Player name={p.name} /></td>
                <td class="num strong">{p.rating}</td>
                <td class="num muted">{p.games}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p class="muted small">
        Established ratings only (Glicko-2 deviation 110 or less), from players active in the last 90 days. Accounts under fair-play review are left off.
      </p>
    </div>
  );
}

// ---------- friends ----------

export function Friends() {
  const me = useMe();
  const { data, error, reload } = useLoad<{ friends: { name: string; seenAt: number; online: boolean }[]; incoming: string[]; outgoing: string[] }>(
    me ? "/api/friends" : null,
    [me?.id],
  );
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!meKnown()) return <Loading error={null} />;
  if (!me) return <div class="page-narrow"><h1 class="section-title">Friends</h1><SignInFirst what="add friends" next="/friends" /></div>;

  const act = async (who: string, method: "POST" | "DELETE") => {
    setMsg(null);
    try {
      const r = await api<{ status: string }>(`/api/users/${encodeURIComponent(who)}/friend`, { method, body: method === "POST" ? {} : undefined });
      if (method === "POST") setMsg({ ok: true, text: r.status === "friends" ? `You and ${who} are friends.` : `Request sent to ${who}.` });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "That didn't work." });
    }
  };

  return (
    <div class="page-narrow">
      <h1 class="section-title">Friends</h1>
      <form
        class="panel pad inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim();
          if (n) void act(n, "POST").then(() => setName(""));
        }}
      >
        <label class="field-label" for="friend-name">Add a friend by username</label>
        <div class="copy-row">
          <input id="friend-name" class="input" value={name} maxLength={20} autoComplete="off" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="btn" type="submit" disabled={!name.trim()}>Send request</button>
        </div>
        {msg && <p class={msg.ok ? "ok-note" : "form-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      </form>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          {data.incoming.length > 0 && (
            <section>
              <h2 class="band-title">Requests</h2>
              <ul class="row-list">
                {data.incoming.map((n) => (
                  <li>
                    <Player name={n} />
                    <span class="row-actions">
                      <button class="btn" onClick={() => void act(n, "POST")}>Accept</button>
                      <button class="btn-quiet" onClick={() => void act(n, "DELETE")}>Decline</button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 class="band-title">Friends <span class="count">{data.friends.length}</span></h2>
            {data.friends.length === 0 ? (
              <p class="muted">No friends yet. Add someone above, or from their profile.</p>
            ) : (
              <ul class="row-list">
                {data.friends.map((f) => (
                  <li>
                    <Player name={f.name} online={f.online} />
                    <span class="muted small">{f.online ? "online" : `seen ${ago(f.seenAt)}`}</span>
                    <span class="row-actions">
                      <a class="btn-quiet" href="/play/friend">Challenge</a>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {data.outgoing.length > 0 && (
            <section>
              <h2 class="band-title">Sent</h2>
              <ul class="row-list">
                {data.outgoing.map((n) => (
                  <li>
                    <Player name={n} />
                    <span class="row-actions"><button class="btn-quiet" onClick={() => void act(n, "DELETE")}>Cancel</button></span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---------- clubs ----------

export function Clubs({ query }: { query: URLSearchParams }) {
  const me = useMe();
  const q = query.get("q") ?? "";
  const { data, error } = useLoad<{ clubs: { slug: string; name: string; description: string; members: number }[]; mine: { slug: string; name: string; members: number; role: string }[] }>(
    `/api/clubs${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    [me?.id],
  );
  const [search, setSearch] = useState(q);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: Event) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ slug: string }>("/api/clubs", { body: { name, description: desc } });
      navigate(`/clubs/${r.slug}`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't create the club.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="page-narrow">
      <h1 class="section-title">Clubs</h1>
      <form
        class="search-row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          navigate(`/clubs${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ""}`, true);
        }}
      >
        <label class="sr-only" for="club-q">Search clubs</label>
        <input id="club-q" class="input" placeholder="Search clubs" value={search} maxLength={40} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
        <button class="btn-quiet" type="submit">Search</button>
      </form>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          {data.mine.length > 0 && !q && (
            <section>
              <h2 class="band-title">Your clubs</h2>
              <ul class="row-list">
                {data.mine.map((c) => (
                  <li>
                    <a class="strong" href={`/clubs/${c.slug}`}>{c.name}</a>
                    <span class="muted small">{c.role === "owner" ? "you run it · " : ""}{c.members} {c.members === 1 ? "member" : "members"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 class="band-title">{q ? `Clubs matching “${q}”` : "Biggest clubs"}</h2>
            {data.clubs.length === 0 ? (
              <p class="muted">{q ? "No clubs match." : "No clubs yet."}</p>
            ) : (
              <ul class="club-list">
                {data.clubs.map((c) => (
                  <li>
                    <a href={`/clubs/${c.slug}`}>
                      <span class="club-mark" aria-hidden="true">{c.name[0].toUpperCase()}</span>
                      <span>
                        <strong>{c.name}</strong>
                        <span class="muted small club-desc">{c.description || "No description."}</span>
                      </span>
                      <span class="muted small">{c.members} {c.members === 1 ? "member" : "members"}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <section>
        <h2 class="band-title">Start a club</h2>
        {!me ? (
          <SignInFirst what="start a club" next="/clubs" />
        ) : (
          <form class="panel pad" onSubmit={create}>
            <label class="field-label" for="club-name">Name</label>
            <input id="club-name" class="input" value={name} maxLength={40} required minLength={3} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <label class="field-label" for="club-desc">What's it about? <span class="muted">(optional)</span></label>
            <textarea id="club-desc" class="pgn-box" rows={3} maxLength={400} value={desc} onInput={(e) => setDesc((e.target as HTMLTextAreaElement).value)} />
            {err && <p class="form-error" role="alert">{err}</p>}
            <button class="btn" type="submit" disabled={busy || name.trim().length < 3}>Create club</button>
          </form>
        )}
      </section>
    </div>
  );
}

interface ClubData {
  club: { slug: string; name: string; description: string; members: number; createdAt: number };
  role: string | null;
  members: { name: string; role: string; online: boolean }[];
  tournaments: TourneyRow[];
}

export function ClubPage({ slug }: { slug: string }) {
  const me = useMe();
  const { data, error, reload } = useLoad<ClubData>(`/api/clubs/${encodeURIComponent(slug)}`, [me?.id]);
  const [editing, setEditing] = useState(false);
  const [desc, setDesc] = useState("");
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const owner = data.role === "owner";

  const call = async (path: string, method: string, body?: unknown, after?: () => void) => {
    setErr(null);
    try {
      await api(path, { method, body });
      after ? after() : reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "That didn't work.");
    }
  };
  const base = `/api/clubs/${encodeURIComponent(slug)}`;

  return (
    <div class="page-narrow">
      <header class="club-head">
        <span class="club-mark big" aria-hidden="true">{data.club.name[0].toUpperCase()}</span>
        <div>
          <h1>{data.club.name}</h1>
          <p class="muted">
            {data.club.members} {data.club.members === 1 ? "member" : "members"} · founded {new Date(data.club.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long" })}
          </p>
        </div>
        <div class="club-actions">
          {!me ? (
            <a class="btn" href={`/login?next=${encodeURIComponent(`/clubs/${slug}`)}`}>Log in to join</a>
          ) : !data.role ? (
            <button class="btn" onClick={() => void call(`${base}/join`, "POST", {})}>Join club</button>
          ) : owner ? (
            <a class="btn" href={`/tournaments?club=${encodeURIComponent(slug)}#new`}>New club tournament</a>
          ) : (
            <button class="btn-quiet" onClick={() => void call(`${base}/members/me`, "DELETE")}>Leave</button>
          )}
        </div>
      </header>
      {err && <p class="form-error" role="alert">{err}</p>}

      <section class="panel pad">
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void call(base, "PATCH", { description: desc }, () => {
                setEditing(false);
                reload();
              });
            }}
          >
            <label class="field-label" for="club-desc-edit">Description</label>
            <textarea id="club-desc-edit" class="pgn-box" rows={4} maxLength={400} value={desc} onInput={(e) => setDesc((e.target as HTMLTextAreaElement).value)} />
            <div class="btn-row">
              <button class="btn" type="submit">Save</button>
              <button class="btn-quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <>
            <p class="club-about">{data.club.description || <span class="muted">No description yet.</span>}</p>
            {owner && (
              <button
                class="btn-quiet small-btn"
                onClick={() => {
                  setDesc(data.club.description);
                  setEditing(true);
                }}
              >
                Edit description
              </button>
            )}
          </>
        )}
      </section>

      <section>
        <h2 class="band-title">Tournaments</h2>
        {data.tournaments.length === 0 ? (
          <p class="muted">{owner ? "None yet. Start one for your members." : "None yet."}</p>
        ) : (
          <TourneyList rows={data.tournaments} />
        )}
      </section>

      <section>
        <h2 class="band-title">Members</h2>
        <ul class="member-grid">
          {data.members.map((m) => (
            <li>
              <Player name={m.name} online={m.online} />
              {m.role === "owner" && <span class="label-chip">owner</span>}
              {owner && m.role !== "owner" && (
                <button class="linkish" aria-label={`Remove ${m.name}`} onClick={() => void call(`${base}/members/${encodeURIComponent(m.name)}`, "DELETE")}>
                  remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {owner && (
        <p class="danger-zone">
          <button
            class="linkish danger"
            onClick={() => {
              if (confirm(`Close ${data.club.name}? Members and its tournaments are removed. This can't be undone.`)) void call(base, "DELETE", undefined, () => navigate("/clubs"));
            }}
          >
            Close this club
          </button>
        </p>
      )}
    </div>
  );
}

// ---------- tournaments ----------

function TourneyList({ rows }: { rows: TourneyRow[] }) {
  const now = useNow(1000);
  return (
    <ul class="tourney-list">
      {rows.map((t) => {
        const ends = t.startsAt + t.minutes * 60_000;
        const state = t.status === "finished" || ends <= now ? "finished" : t.startsAt <= now ? "running" : "upcoming";
        return (
          <li class={state}>
            <a href={`/tournaments/${t.id}`}>
              <span class="tc-badge">{tcLabel(t.tc)}</span>
              <span>
                <strong>{t.name}</strong>
                <span class="muted small">
                  {t.minutes} min · {t.players} {t.players === 1 ? "player" : "players"}
                  {state === "finished" && t.winner && <> · won by {t.winner}</>}
                </span>
              </span>
              <span class={"tourney-when " + state}>
                {state === "upcoming" ? `in ${countdown(t.startsAt - now)}` : state === "running" ? `live · ${countdown(ends - now)} left` : new Date(t.startsAt).toLocaleDateString()}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function Tournaments({ query }: { query: URLSearchParams }) {
  const me = useMe();
  const { data, error } = useLoad<{ live: TourneyRow[]; finished: TourneyRow[] }>("/api/tournaments");
  const clubs = useLoad<{ mine: { slug: string; name: string; role: string }[] }>(me ? "/api/clubs" : null, [me?.id]);
  const owned = clubs.data?.mine.filter((c) => c.role === "owner") ?? [];
  const [form, setForm] = useState({ name: "", tc: "180+2", minutes: 45, startsIn: 10, rated: true, club: query.get("club") ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  // Only a club this player runs (the ?club= link may name another, or load first).
  const clubValue = owned.some((c) => c.slug === form.club) ? form.club : "";

  const create = async (e: Event) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ id: string }>("/api/tournaments", { body: { ...form, club: clubValue || null } });
      navigate(`/tournaments/${r.id}`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't create the tournament.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="page-narrow">
      <h1 class="section-title">Tournaments</h1>
      <p class="muted">
        Arenas: join any time while it runs. You're paired again as soon as your game ends, with someone near you in the standings. A win scores 2, a draw 1.
      </p>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <h2 class="band-title">Coming up and live</h2>
          {data.live.length ? <TourneyList rows={data.live} /> : <p class="muted">Nothing scheduled right now.</p>}
          {data.finished.length > 0 && (
            <>
              <h2 class="band-title">Finished</h2>
              <TourneyList rows={data.finished} />
            </>
          )}
        </>
      )}
      <h2 class="band-title" id="new">Create a tournament</h2>
      {!me ? (
        <SignInFirst what="create a tournament" next="/tournaments" />
      ) : (
        <form class="panel pad tourney-form" onSubmit={create}>
          <label class="field-label" for="t-name">Name</label>
          <input id="t-name" class="input" required minLength={3} maxLength={40} value={form.name} onInput={(e) => set("name", (e.target as HTMLInputElement).value)} />
          <div class="form-grid">
            <label>
              <span class="field-label">Time control</span>
              <select class="input" value={form.tc} onChange={(e) => set("tc", (e.target as HTMLSelectElement).value)}>
                {ONLINE_TCS.map((t) => <option value={t}>{tcLabel(t)}</option>)}
              </select>
            </label>
            <label>
              <span class="field-label">Length</span>
              <select class="input" value={form.minutes} onChange={(e) => set("minutes", +(e.target as HTMLSelectElement).value)}>
                {[20, 30, 45, 60, 90, 120].map((m) => <option value={m}>{m} minutes</option>)}
              </select>
            </label>
            <label>
              <span class="field-label">Starts in</span>
              <select class="input" value={form.startsIn} onChange={(e) => set("startsIn", +(e.target as HTMLSelectElement).value)}>
                {[2, 5, 10, 15, 30, 60].map((m) => <option value={m}>{m} minutes</option>)}
              </select>
            </label>
            <label>
              <span class="field-label">Who can join</span>
              <select class="input" key={owned.length} value={clubValue} onChange={(e) => set("club", (e.target as HTMLSelectElement).value)}>
                <option value="">Everyone</option>
                {owned.map((c) => <option value={c.slug}>{c.name} members</option>)}
              </select>
            </label>
          </div>
          <label class="toggle">
            <input type="checkbox" checked={form.rated} onChange={(e) => set("rated", (e.target as HTMLInputElement).checked)} /> Rated games
          </label>
          {err && <p class="form-error" role="alert">{err}</p>}
          <button class="btn" type="submit" disabled={busy || form.name.trim().length < 3}>Create</button>
        </form>
      )}
    </div>
  );
}

interface TourneyState {
  id: string;
  name: string;
  tc: string;
  rated: boolean;
  startsAt: number;
  endsAt: number;
  status: "upcoming" | "running" | "finished";
  standings: { rank: number; name: string; rating: number; score: number; results: string; playing: boolean; withdrawn: boolean }[];
  players: number;
  you: { joined: boolean; gameId: string | null; score: number; rank: number } | null;
  club: { slug: string; name: string } | null;
  canJoin: boolean;
  now: number;
}

const VISITED_KEY = "wp-arena-games";

/** Remember games this tab has been sent to, so each pairing opens once. */
const visitedMemory = new Set<string>();
function visitedGame(g: string): boolean {
  let list: string[] = [];
  try {
    list = JSON.parse(sessionStorage.getItem(VISITED_KEY) ?? "[]");
  } catch {}
  if (visitedMemory.has(g) || list.includes(g)) return true;
  visitedMemory.add(g);
  try {
    sessionStorage.setItem(VISITED_KEY, JSON.stringify([...list, g].slice(-50)));
  } catch {}
  return false;
}

export function TournamentPage({ id }: { id: string }) {
  const me = useMe();
  const [t, setT] = useState<TourneyState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offset = useRef(0);
  const now = useNow(1000) + offset.current;

  /** Bumped when the page or viewer changes; answers for an older one are dropped. */
  const gen = useRef(0);
  const stop = useRef<() => void>(() => {});

  const load = async () => {
    const mine = gen.current;
    try {
      const s = await api<TourneyState>(`/api/tournaments/${encodeURIComponent(id)}`);
      if (mine !== gen.current) return;
      offset.current = s.now - Date.now();
      setT(s);
      setError(null);
      if (s.status === "finished") stop.current(); // nothing more will change
      // Paired: go and play (once per game, so a finished game doesn't pull you back).
      const g = s.you?.gameId;
      if (g && !visitedGame(g)) navigate(`/game/${g}`);
    } catch (e) {
      if (mine !== gen.current) return;
      setError(e instanceof ApiError ? e.message : "Couldn't load the tournament.");
      if (e instanceof ApiError && e.status === 404) stop.current();
    }
  };

  // Checking in every few seconds while the page is visible is what makes you available for pairing.
  useEffect(() => {
    const mine = ++gen.current;
    void load();
    const tick = setInterval(() => {
      if (!document.hidden) void load();
    }, 3000);
    const vis = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", vis);
    stop.current = () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", vis);
    };
    return () => {
      if (gen.current === mine) gen.current++;
      stop.current();
    };
  }, [id, me?.id]);

  if (!t) return <Loading error={error} />;
  const joined = !!t.you?.joined;
  const act = async (what: "join" | "withdraw") => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/tournaments/${encodeURIComponent(id)}/${what}`, { body: {} });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="page-narrow tourney-page">
      <header class="tourney-head">
        <span class="tc-badge big">{tcLabel(t.tc)}</span>
        <div>
          <h1>{t.name}</h1>
          <p class="muted">
            {t.rated ? "Rated" : "Casual"} arena · {Math.round((t.endsAt - t.startsAt) / 60_000)} minutes · {t.players} {t.players === 1 ? "player" : "players"}
            {t.club && <> · for <a href={`/clubs/${t.club.slug}`}>{t.club.name}</a> members</>}
          </p>
        </div>
      </header>

      <section class="panel tourney-status">
        <div class="tourney-clock" role="timer" aria-live="off">
          {t.status === "upcoming" && <>Starts in <strong>{countdown(t.startsAt - now)}</strong></>}
          {t.status === "running" && <>Ends in <strong>{countdown(t.endsAt - now)}</strong></>}
          {t.status === "finished" && <>Finished{t.standings[0]?.results ? <> · won by <strong>{t.standings[0].name}</strong></> : null}</>}
        </div>
        <div class="tourney-you" role="status">
          {t.status !== "finished" && joined && t.status === "upcoming" && <>You're in. Keep this page open; your first game starts when the arena does.</>}
          {t.status === "running" && joined && (t.you?.gameId ? <><a href={`/game/${t.you.gameId}`}>Your game is on</a>.</> : <>Waiting for an opponent… keep this page open.</>)}
          {t.status !== "finished" && t.you && !joined && <>You've paused. Join again to get paired.</>}
          {joined && t.you && t.you.rank > 0 && t.status !== "upcoming" && <> You're <strong>#{t.you.rank}</strong> with {t.you.score} points.</>}
        </div>
        <div class="btn-row">
          {t.status !== "finished" &&
            (!me ? (
              <a class="btn" href={`/login?next=${encodeURIComponent(`/tournaments/${id}`)}`}>Log in to join</a>
            ) : joined ? (
              <button class="btn-quiet" disabled={busy} onClick={() => void act("withdraw")}>Pause</button>
            ) : t.canJoin ? (
              <button class="btn" disabled={busy} onClick={() => void act("join")}>Join</button>
            ) : (
              <span class="muted">This tournament is for {t.club?.name ?? "club"} members.</span>
            ))}
        </div>
        {error && <p class="form-error" role="alert">{error}</p>}
      </section>

      <h2 class="band-title">Standings</h2>
      {t.standings.length === 0 ? (
        <p class="muted">Nobody has joined yet.</p>
      ) : (
        <table class="standings">
          <thead>
            <tr><th scope="col">#</th><th scope="col">Player</th><th scope="col" class="hide-sm">Games</th><th scope="col" class="num">Points</th></tr>
          </thead>
          <tbody>
            {t.standings.map((s) => (
              <tr class={(me?.username === s.name ? "me " : "") + (s.withdrawn ? "paused" : "")}>
                <td class="rank">{s.rank}</td>
                <td>
                  <Player name={s.name} /> <span class="muted small">{s.rating}</span>
                  {s.playing && (
                    <>
                      <span class="playing-dot" title="Playing now" aria-hidden="true" />
                      <span class="sr-only"> (playing now)</span>
                    </>
                  )}
                </td>
                <td class="hide-sm">
                  <span class="results">
                    {[...s.results.slice(-14)].map((r) => <span class={"res " + r} aria-hidden="true">{r === "W" ? "2" : r === "D" ? "1" : "0"}</span>)}
                    <span class="sr-only">
                      {s.results.length} {s.results.length === 1 ? "game" : "games"}: {s.results.split("").filter((r) => r === "W").length} won,{" "}
                      {s.results.split("").filter((r) => r === "D").length} drawn
                    </span>
                  </span>
                </td>
                <td class="num strong">{s.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
