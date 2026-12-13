// /game/:id — a live online game, or watching one.
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { OnlineSession } from "../lib/online";
import { GameScreen } from "../components/GameScreen";
import { Icon } from "../components/GameParts";
import { navigate } from "../lib/router";
import { api, ApiError } from "../lib/api";
import { tcName } from "../lib/timecontrols";
import { opposite } from "../../shared/game";
import type { Color } from "../../shared/clock";
import type { PlayerRef } from "../../shared/protocol";

function info(p: PlayerRef | undefined, tcLine: string, away: boolean) {
  if (!p) return { name: "…" };
  return {
    name: p.name,
    rating: `${p.rating}${p.provisional ? "?" : ""}`,
    sub: away ? "Disconnected" : tcLine,
  };
}

export function OnlineGame({ id }: { id: string }) {
  const session = useMemo(() => new OnlineSession(id), [id]);
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const off = session.subscribe(() => force(0));
    return () => {
      off();
      session.destroy();
    };
  }, [session]);
  // Re-render every second for countdowns (abandon / first move).
  useEffect(() => {
    const t = setInterval(() => force(0), 1000);
    return () => clearInterval(t);
  }, []);

  const g = session.game;
  const you = session.you;
  const spectator = !!g && !you;

  if (!g) {
    return (
      <div class="page-narrow">
        {session.error ? (
          <>
            <p class="error" role="alert">{session.error}</p>
            <a class="btn" href="/play/online">Find a game</a>
          </>
        ) : (
          <p class="muted" role="status">Connecting to the game…</p>
        )}
      </div>
    );
  }

  const tcLine = `${g.rated ? "Rated" : "Casual"} · ${tcName(g.tc)}`;
  const opp: Color | null = you ? opposite(you) : null;
  const oppAway = !!opp && !g.connected[opp] && !g.end;
  const left = (at: number | null) => (at === null ? null : Math.max(0, Math.ceil((at - session.serverNow()) / 1000)));
  const abandonIn = left(g.abandonAt);
  const firstIn = left(g.firstMoveBy);
  const yourMoveFirst = you && !g.end && session.plies.length < 2 && session.turn === you;

  // The opponent's newest chat line, briefly, as a bubble on phones.
  const lastMsg = g.chat[g.chat.length - 1];
  const lastSaid =
    lastMsg && !spectator && lastMsg.from !== you && session.serverNow() - lastMsg.at < 8000
      ? { id: lastMsg.at, text: lastMsg.text, kind: "bot" }
      : undefined;

  return (
    <GameScreen
      session={session}
      you={you ?? "white"}
      spectator={spectator}
      hideResign={session.link !== "open"}
      white={info(g.white, tcLine, !g.connected.white && !g.end)}
      black={info(g.black, tcLine, !g.connected.black && !g.end)}
      premoveTick={session.premoveTick}
      onUserMove={(u) => session.move(u) !== null}
      allowDrawOffer={!spectator && session.plies.length >= 2 && g.drawOffer !== you}
      onDrawOffer={() => session.offerDraw()}
      onResign={() => session.resign()}
      onAbort={() => session.abort()}
      controls={
        <>
          {g.drawOffer === you && <span class="muted">Draw offered…</span>}
        </>
      }
      say={lastSaid}
      notice={
        <div class="game-notice">
            {session.link === "reconnecting" && <p class="warn" role="status">Connection lost. Reconnecting… your clock keeps running on the server.</p>}
            {session.error && <p class="error" role="alert">{session.error}</p>}
            {g.drawOffer && opp && g.drawOffer === opp && !g.end && (
              <div class="offer" role="status">
                <span>{g[opp].name} offers a draw.</span>
                <button class="btn" onClick={() => session.acceptDraw()}>Accept</button>
                <button class="btn-quiet" onClick={() => session.declineDraw()}>Decline</button>
              </div>
            )}
            {oppAway && abandonIn !== null && (
              <p class="warn">
                <span role="status">{g[opp!].name} has disconnected.</span>{" "}
                {session.plies.length < 2 ? "The game is aborted" : "You win"} if they're not back in <span aria-live="off">{abandonIn}s</span>.
              </p>
            )}
            {yourMoveFirst && firstIn !== null && (
              <p class="warn">
                Make your first move within <span aria-live="off">{firstIn}s</span> or the game is aborted.
              </p>
            )}
        </div>
      }
      side={
        <>
          <section class="panel online-status">
            {spectator && !g.end && <p class="muted">You're watching. Player chat is private.</p>}
            {g.end && <div role="status"><EndSummary session={session} /></div>}
          </section>
          {!spectator && <ChatBox session={session} />}
        </>
      }
      endActions={
        g.tournamentId ? (
          <>
            <a class="btn" href={`/tournaments/${g.tournamentId}`}>Back to the tournament</a>
            {g.end?.reason !== "aborted" && <a class="btn-quiet" href={`/analysis?game=${g.id}`}>Review</a>}
          </>
        ) : (
        <>
          {!spectator && !g.rematchId && g.rematchOffer !== you && (
            <button class="btn" onClick={() => session.rematch()}>{g.rematchOffer ? "Accept rematch" : "Rematch"}</button>
          )}
          {g.rematchOffer === you && !g.rematchId && <span class="muted">Rematch offered…</span>}
          {g.rematchId && <button class="btn" onClick={() => navigate(`/game/${g.rematchId}`)}>Go to the rematch</button>}
          {g.end?.reason !== "aborted" && <a class="btn-quiet" href={`/analysis?game=${g.id}`}>Review</a>}
          <a class="btn-quiet" href={`/play/online?tc=${g.tc ? `${g.tc.initial}%2B${g.tc.increment}` : ""}&go=1${g.rated ? "" : "&casual=1"}`}>New opponent</a>
        </>
        )
      }
    />
  );
}

function EndSummary({ session }: { session: OnlineSession }) {
  const g = session.game!;
  const rc = g.ratingChange;
  if (!rc) return g.rated && g.end?.reason !== "aborted" ? <p class="muted">Updating ratings…</p> : null;
  const row = (c: Color) => {
    const d = rc[c].after - rc[c].before;
    return (
      <li>
        {g[c].name}: {rc[c].after} <span class={d >= 0 ? "up" : "down"}>({d >= 0 ? "+" : ""}{d})</span>
      </li>
    );
  };
  return <ul class="rating-change">{row("white")}{row("black")}</ul>;
}

function ChatBox({ session }: { session: OnlineSession }) {
  const g = session.game!;
  const you = session.you!;
  const opp = g[opposite(you)];
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = (refocus = true) => {
    setMenu(false);
    if (refocus) trigger.current?.focus();
  };
  // Menu button pattern: focus the first item, arrows move, Escape and outside clicks close.
  useEffect(() => {
    if (!menu) return;
    const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      const list = items();
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        list[e.key === "Home" ? 0 : list.length - 1]?.focus();
      } else if (e.key === "Tab") close(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [menu]);
  const [note, setNote] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [session.chat.length]);

  async function block() {
    try {
      await api(`/api/users/${encodeURIComponent(opp.name)}/block`, { method: "POST", body: {} });
      setNote(`Blocked ${opp.name}. You won't see their chat or be paired with them again.`);
      session.blocked();
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Couldn't block.");
    }
    setMenu(false);
  }
  async function report(reason: "cheating" | "abuse") {
    try {
      await api("/api/reports", { method: "POST", body: { username: opp.name, gameId: g.id, reason } });
      setNote(`Thanks. ${opp.name} has been reported for ${reason === "abuse" ? "abuse" : "cheating"}.`);
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Couldn't send the report.");
    }
    setMenu(false);
  }

  return (
    <section class="chat panel-flat" aria-label="Chat">
      <header class="chat-head online">
        <div class="chat-name">Chat with {opp.name}</div>
        <div class="menu-wrap">
          <button ref={trigger} class="iconbtn" aria-label={`Options for ${opp.name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="dots" />
          </button>
          {menu && (
            <div class="menu" role="menu" ref={menuRef} aria-label={`Options for ${opp.name}`}>
              <a role="menuitem" tabIndex={-1} href={`/@/${encodeURIComponent(opp.name)}`}>View profile</a>
              <button role="menuitem" tabIndex={-1} onClick={block}>Block {opp.name}</button>
              <button role="menuitem" tabIndex={-1} onClick={() => report("abuse")}>Report abuse in chat</button>
              <button role="menuitem" tabIndex={-1} onClick={() => report("cheating")}>Report cheating</button>
            </div>
          )}
        </div>
      </header>
      {note && <p class="chat-line system" role="status">{note}</p>}
      <div class="chat-log" ref={log} aria-live="polite">
        {session.chat.length === 0 && <p class="chat-line system">Say hello. Messages are filtered and only the two of you see them.</p>}
        {session.chat.map((m) => (
          <p class={"chat-line" + (m.from === you ? " mine" : "")}>
            <strong>{m.from === you ? "You" : m.name}:</strong> {m.text}
          </p>
        ))}
      </div>
      <form
        class="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && session.sendChat(text)) setText("");
        }}
      >
        <input
          class="input"
          maxLength={140}
          placeholder="Message"
          aria-label="Chat message"
          value={text}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
        />
        <button class="btn-quiet" type="submit">Send</button>
      </form>
    </section>
  );
}
