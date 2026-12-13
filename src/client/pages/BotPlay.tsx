import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { GameSession } from "../lib/session";
import { GameScreen } from "../components/GameScreen";
import { BotGame, sideForUser, type ChatMessage, type CoachNote } from "../lib/botgame";
import { botById, ratingLabel, isEstimate, type Bot } from "../../shared/bots";
import { Avatar } from "../components/Avatar";
import { parseTc, tcName, tcParam } from "../lib/timecontrols";
import { navigate } from "../lib/router";
import { maia } from "../engine/engines";
import { NotFound } from "./NotFound";
import { opposite } from "../../shared/game";
import { Icon } from "../components/GameParts";
import { myRating } from "../lib/me";
import { saveLocalGame } from "../lib/history";

export function BotPlay({ id, query }: { id: string; query: URLSearchParams }) {
  const bot = botById(id);
  if (!bot) return <NotFound />;
  return <BotPlayInner bot={bot} query={query} key={bot.id + query.toString()} />;
}

function BotPlayInner({ bot, query }: { bot: Bot; query: URLSearchParams }) {
  const tc = parseTc(query.get("tc"));
  const coach = query.get("coach") === "1";
  const [round, setRound] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [userColor] = useState(() => sideForUser(query.get("color")));
  const color = round % 2 === 0 ? userColor : opposite(userColor);
  const { session, game } = useMemo(() => {
    const session = new GameSession(tc);
    // ?moves=e2e4,e7e5: start from an opening line (from the openings page).
    const line = (query.get("moves") ?? "").split(",").filter((u) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)).slice(0, 60); // the openings page allows up to 60
    if (line.length) session.preload(line);
    const game = new BotGame(session, bot, opposite(color), myRating(tc), coach);
    return { session, game };
  }, [round]);
  const [, force] = useReducer((n: number, _: number) => n + 1, 0);

  useEffect(() => {
    const u1 = game.subscribe(() => force(0));
    const u2 = maia.subscribe(() => force(0));
    session.begin();
    game.start();
    const u3 = session.subscribe(() => {
      if (session.end && !saved.current) {
        saved.current = true;
        const g = saveLocalGame(session, { opponent: bot.name, opponentId: bot.id, opponentRating: bot.elo, color, kind: coach ? "coach" : "bot" });
        setSavedId(g?.id ?? null);
      }
    });
    return () => {
      u1();
      u2();
      u3();
      game.destroy();
      session.destroy();
    };
  }, [game]);
  const saved = useRef(false);
  useEffect(() => { saved.current = false; }, [round]);

  const botInfo = {
    name: bot.name,
    rating: ratingLabel(bot.elo),
    avatar: <Avatar spec={bot.avatar} size={38} />,
    sub: isEstimate(bot.elo) ? `${tcName(tc)} · rating is an estimate` : tcName(tc),
  };
  const you = { name: "You", sub: coach ? "Playing with the coach" : "Casual game" };
  const loading = !maia.ready && !game.error;

  // The newest bot line or coach note, for the phone's speech bubble.
  const said = useRef({ m: 0, n: 0, say: undefined as { id: number; text: string; kind?: string } | undefined });
  {
    const r = said.current;
    const m = game.messages.length, n = game.coachNotes.length;
    if (m < r.m || n < r.n) r.say = undefined; // new game
    if (n > r.n) {
      const note = game.coachNotes[n - 1];
      r.say = { id: m + n, text: note.text, kind: "coach " + note.kind };
    } else if (m > r.m) {
      const msg = game.messages[m - 1];
      r.say = msg.from === "system" ? undefined : { id: m + n, text: msg.text, kind: msg.from };
    }
    r.m = m;
    r.n = n;
  }

  return (
    <GameScreen
      session={session}
      you={color}
      white={color === "white" ? you : botInfo}
      black={color === "black" ? you : botInfo}
      opponentThinking={game.thinking}
      premoveTick={game.premoveTick}
      shapes={game.hintShapes}
      onUserMove={(u) => session.move(u) !== null}
      allowDrawOffer={session.played >= 10}
      onDrawOffer={() => game.respondToDraw()}
      controls={
        <>
        {coach && (
          <button class="btn-quiet" aria-label="Hint" disabled={session.turn !== color || game.thinking || !!session.end} onClick={() => game.hint()}>
            <Icon name="bulb" /> <span class="lbl">Hint</span>
          </button>
        )}
        <button
            class="btn-quiet"
            aria-label="Take back"
            disabled={!session.plies.slice(session.preloaded).some((p) => p.color === color) || session.turn !== color || game.thinking}
            onClick={() => {
              const n = session.turn === color ? 2 : 1;
              if (session.takeback(n) > 0) game.system("You took back a move.");
            }}
          >
            <Icon name="undo" /> <span class="lbl">Take back</span>
          </button>
        </>
      }
      say={said.current.say}
      side={
        <>
          {coach && <CoachPanel notes={game.coachNotes} />}
          <BotChat bot={bot} messages={game.messages} loading={loading} progress={maia.progress} error={game.error ?? maia.error} />
        </>
      }
      endActions={
        <>
          <button class="btn" onClick={() => { setSavedId(null); setRound(round + 1); }}>Rematch</button>
          {savedId && <a class="btn" href={`/analysis?local=${savedId}`}>Review with the coach</a>}
          <a class="btn-quiet" href="/bots">Other bots</a>
        </>
      }
    />
  );
}

function CoachPanel({ notes }: { notes: CoachNote[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [notes.length]);
  return (
    <section class="panel coach-panel coach-live" aria-label="Coach">
      <div class="coach-head">
        <span class="coach-mark" aria-hidden="true"><Icon name="coach" /></span>
        <div>
          <div class="coach-title">Coach</div>
          <div class="coach-sub">Every comment comes from Stockfish's analysis.</div>
        </div>
      </div>
      <div class="coach-notes" ref={ref} aria-live="polite">
        {notes.map((n) => (
          <p class={"coach-note " + n.kind}>{n.text}</p>
        ))}
      </div>
    </section>
  );
}

function BotChat({ bot, messages, loading, progress, error }: { bot: Bot; messages: ChatMessage[]; loading: boolean; progress: number; error: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [messages.length]);
  return (
    <section class="chat panel-flat" aria-label={`Chat with ${bot.name}`}>
      <header class="chat-head">
        <Avatar spec={bot.avatar} size={44} />
        <div>
          <div class="chat-name">
            {bot.name} <span class="muted">{ratingLabel(bot.elo)}</span>
            {isEstimate(bot.elo) && <span class="est">estimate</span>}
          </div>
          <div class="chat-tag">{bot.tagline}</div>
        </div>
      </header>
      {error && <div class="error chat-error" role="alert">{error}</div>}
      {loading && (
        <div class="loading-bar" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.max(4, progress * 100)}%` }} />
          <em>Loading {bot.name}'s brain (Maia-3, about 22 MB, cached after the first time)</em>
        </div>
      )}
      <div class="chat-log" ref={ref} aria-live="polite">
        {messages.map((m) => (
          <p class={"chat-line " + m.from}>{m.text}</p>
        ))}
      </div>
    </section>
  );
}

export { tcParam };
