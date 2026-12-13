// End-to-end check of online play against a LOCAL dev server only:
// two players find each other, moves and chat are checked by the server,
// the game is saved and rated, rematch, challenge links, abort, block,
// reconnect. Run: node scripts/online-smoke.mjs [http://127.0.0.1:8787]
//
// The two accounts below are throwaway test accounts that exist only in the
// local D1 database (created on first run).
import WebSocket from "ws";

const BASE = process.argv[2] ?? "http://127.0.0.1:8787";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error("local dev server only");
const ORIGIN = BASE;
const PASSWORD = "smoke-test-board-42";

// Reset the local hourly challenge limit, which repeated runs use up.
{
  const { execSync } = await import("node:child_process");
  execSync(`npx wrangler d1 execute woodpusher --local --command "DELETE FROM throttle WHERE key LIKE 'challenge:%' OR key LIKE 'report:%'"`, { stdio: "ignore" });
}

let failures = 0;
function check(cond, what) {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failures++;
}

async function http(path, { method = "GET", body, cookie } = {}) {
  const headers = { Origin: ORIGIN };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const setCookie = res.headers.get("set-cookie");
  const data = await res.json().catch(() => null);
  return { status: res.status, data, cookie: setCookie ? setCookie.split(";")[0] : null };
}

async function account(name) {
  let r = await http("/api/auth/login", { method: "POST", body: { username: name, password: PASSWORD } });
  if (r.status !== 200) r = await http("/api/auth/signup", { method: "POST", body: { username: name, password: PASSWORD } });
  if (!r.cookie) throw new Error(`no session for ${name}: ${JSON.stringify(r.data)}`);
  return { name, cookie: r.cookie };
}

/** A WebSocket with a message queue we can wait on. */
function socket(path, cookie, origin = ORIGIN) {
  const ws = new WebSocket(BASE.replace("http", "ws") + path, { headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) } });
  const queue = [];
  const waiters = [];
  ws.on("message", (d) => {
    const m = JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.pred(m));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else queue.push(m);
  });
  const opened = new Promise((res, rej) => {
    ws.once("open", res);
    ws.once("unexpected-response", (_req, resp) => rej(new Error(`HTTP ${resp.statusCode}`)));
    ws.once("error", rej);
  });
  return {
    ws,
    opened,
    send: (m) => ws.send(JSON.stringify(m)),
    next(pred, ms = 4000) {
      const i = queue.findIndex(pred);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => {
          const k = waiters.indexOf(w);
          if (k >= 0) {
            waiters.splice(k, 1);
            reject(new Error("timed out waiting"));
          }
        }, ms);
      });
    },
    drain: () => queue.splice(0),
    close: () => ws.close(),
  };
}

const is = (t) => (m) => m.t === t;
const tryNext = (s, pred, ms) => s.next(pred, ms).catch(() => null);

async function seekPair(a, b, tc, rated) {
  const la = socket("/api/lobby/ws", a.cookie);
  const lb = socket("/api/lobby/ws", b.cookie);
  await Promise.all([la.opened, lb.opened]);
  la.send({ t: "seek", tc, rated });
  lb.send({ t: "seek", tc, rated });
  const [pa, pb] = await Promise.all([tryNext(la, is("paired"), 16000), tryNext(lb, is("paired"), 16000)]);
  la.close();
  lb.close();
  return pa && pb && pa.gameId === pb.gameId ? pa.gameId : null;
}

async function join(gameId, user) {
  const s = socket(`/api/games/${gameId}/ws`, user?.cookie);
  await s.opened;
  const st = await s.next(is("state"));
  return { s, you: st.you, game: st.game };
}

async function main() {
  const health = await fetch(BASE + "/api/health").then((r) => r.json());
  check(health.ok, "server is up");
  const A = await account("smoke_alpha");
  const B = await account("smoke_bravo");
  // Clear any blocks left by an earlier run.
  await http("/api/users/smoke_alpha/block", { method: "DELETE", cookie: B.cookie });

  // Cross-site WebSocket upgrades are refused.
  const evil = socket("/api/lobby/ws", A.cookie, "https://evil.example");
  check(await evil.opened.then(() => false, (e) => /403/.test(e.message)), "lobby refuses a cross-site WebSocket (403)");
  const anon = socket("/api/lobby/ws", null);
  check(await anon.opened.then(() => false, (e) => /401/.test(e.message)), "lobby needs a login (401)");

  // ---- matchmaking and a rated game ----
  const before = (await http("/api/users/smoke_alpha")).data.ratings.find((r) => r.speed === "bullet");
  const gameId = await seekPair(A, B, "60+0", true);
  check(!!gameId, "two seekers at 1+0 rated are paired into one game");
  if (!gameId) return;
  const ja = await join(gameId, A);
  const jb = await join(gameId, B);
  check(ja.you && jb.you && ja.you !== jb.you, `players get opposite colours (${ja.you}/${jb.you})`);
  const W = ja.you === "white" ? ja : jb;
  const Bk = ja.you === "white" ? jb : ja;
  const spec = await join(gameId, null);
  check(spec.you === null, "a visitor joins as a spectator");

  // Illegal and out-of-turn moves are refused with a fresh state.
  W.s.send({ t: "move", uci: "e2e5", ply: 0 });
  check(!!(await tryNext(W.s, is("state"))), "illegal move e2e5 is refused (state resent)");
  Bk.s.send({ t: "move", uci: "e7e5", ply: 0 });
  check(!!(await tryNext(Bk.s, is("state"))), "moving out of turn is refused");

  // Malformed input is ignored without breaking the room.
  W.s.ws.send("null");
  W.s.ws.send("[]");
  W.s.send({ t: "move", uci: "e2e4q", ply: 0 });
  check(!!(await tryNext(W.s, is("state"))), "a promotion letter on a non-promotion (e2e4q) is refused");
  W.s.send({ t: "ping", c: 1 });
  check(!!(await tryNext(W.s, is("pong"))), "room still answers after null / [] messages");

  // Chat is filtered, private to the players.
  W.s.send({ t: "chat", text: "good luck, you retard" });
  const heard = await tryNext(Bk.s, is("chat"));
  check(heard && heard.msg.text.includes("r*") && !heard.msg.text.includes("retard"), `chat reaches the opponent filtered: "${heard?.msg.text}"`);
  check(!(await tryNext(spec.s, is("chat"), 600)), "spectators don't receive player chat");

  // Fool's mate.
  const plan = [
    [W, "f2f3"],
    [Bk, "e7e5"],
    [W, "g2g4"],
    [Bk, "d8h4"],
  ];
  for (let i = 0; i < plan.length; i++) {
    const [p, uci] = plan[i];
    p.s.send({ t: "move", uci, ply: i });
    const echo = await tryNext(spec.s, (m) => m.t === "move" && m.ply === i + 1);
    check(echo && echo.uci === uci, `move ${i + 1} ${uci} accepted and broadcast (${echo?.san})`);
    if (i === 1) check(echo?.clock && echo.clock.running === "white", "clocks start after both first moves");
  }
  const first = await tryNext(W.s, is("end"), 6000);
  check(first && first.game.end.result === "0-1" && first.game.end.reason === "checkmate", "server ends the game: 0-1 checkmate");
  // A second "end" follows once the game and ratings are stored.
  const end = first?.game.ratingChange ? first : await tryNext(W.s, (m) => m.t === "end" && m.game.ratingChange, 6000);
  check(end && end.game.ratingChange && end.game.ratingChange.white.after < end.game.ratingChange.white.before, `ratings move (white ${end?.game.ratingChange?.white.before} -> ${end?.game.ratingChange?.white.after})`);
  const saved = await http(`/api/games/${gameId}`);
  check(saved.status === 200 && saved.data.game.kind === "online" && saved.data.game.rated, "finished game is stored as a rated online game");
  const after = (await http("/api/users/smoke_alpha")).data.ratings.find((r) => r.speed === "bullet");
  check(after.games === before.games + 1, `profile bullet games ${before.games} -> ${after.games}`);

  // Rematch: both ask, a new game with colours swapped.
  W.s.send({ t: "rematch" });
  await tryNext(Bk.s, (m) => m.t === "offer" && m.rematchOffer);
  Bk.s.send({ t: "rematch" });
  const offer = await tryNext(W.s, (m) => m.t === "offer" && m.rematchId);
  check(!!offer?.rematchId, "rematch creates a new game");
  for (const p of [W, Bk, spec]) p.s.close();

  if (offer?.rematchId) {
    const ra = await join(offer.rematchId, A);
    check(ra.you !== ja.you, `colours swap in the rematch (${ja.you} -> ${ra.you})`);
    const rb = await join(offer.rematchId, B);
    const RW = ra.you === "white" ? ra : rb;
    const RB = ra.you === "white" ? rb : ra;
    RW.s.send({ t: "move", uci: "e2e4", ply: 0 });
    await tryNext(RB.s, is("move"));
    // Reconnect: white drops, black sees it, white comes back to the same position.
    RW.s.close();
    const gone = await tryNext(RB.s, (m) => m.t === "presence" && !m.connected[RW.you]);
    check(gone && gone.abandonAt, "opponent sees the disconnect and an abandon deadline");
    const back = await join(offer.rematchId, RW.you === ra.you ? A : B);
    check(back.game.moves.join(" ") === "e2e4" && back.you === RW.you, "reconnecting restores the game and colour");
    const here = await tryNext(RB.s, (m) => m.t === "presence" && m.connected[RW.you]);
    check(!!here, "opponent sees the reconnect");
    // Abort before both have moved.
    RB.s.send({ t: "abort" });
    const ab = await tryNext(back.s, is("end"));
    check(ab?.game.end.reason === "aborted", "a game can be aborted before both sides move");
    check((await http(`/api/games/${offer.rematchId}`)).status === 404, "aborted games aren't saved");
    back.s.close();
    RB.s.close();
  }

  // ---- friend challenge ----
  const ch = await http("/api/challenges", { method: "POST", cookie: A.cookie, body: { tc: "300+3", color: "white", rated: false } });
  check(ch.status === 201, "challenge link created");
  const own = await http(`/api/challenges/${ch.data.id}/accept`, { method: "POST", cookie: A.cookie, body: {} });
  check(own.status === 400, "you can't accept your own challenge");
  const acc = await http(`/api/challenges/${ch.data.id}/accept`, { method: "POST", cookie: B.cookie, body: {} });
  check(acc.status === 200 && acc.data.gameId, "friend accepts the challenge");
  const again = await http(`/api/challenges/${ch.data.id}/accept`, { method: "POST", cookie: B.cookie, body: {} });
  check(again.status === 409, "a challenge can only be accepted once");
  const view = await http(`/api/challenges/${ch.data.id}`, { cookie: A.cookie });
  check(view.data.status === "accepted" && view.data.gameId === acc.data.gameId, "challenger's page sees the game id");
  const cg = await join(acc.data.gameId, A);
  check(cg.you === "white" && cg.game.tc.initial === 300 && !cg.game.rated, "challenge game has the chosen colour, clock and casual flag");
  cg.s.send({ t: "resign" });
  const ce = await tryNext(cg.s, is("end"));
  check(ce?.game.end.reason === "aborted", "resigning before any move aborts instead");
  cg.s.close();

  // ---- two rated games ending at the same moment: both count ----
  {
    const blitzBefore = (await http("/api/users/smoke_alpha")).data.ratings.find((r) => r.speed === "blitz").games;
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const c = await http("/api/challenges", { method: "POST", cookie: A.cookie, body: { tc: "300+0", color: "white", rated: true } });
      ids.push((await http(`/api/challenges/${c.data.id}/accept`, { method: "POST", cookie: B.cookie, body: {} })).data.gameId);
    }
    const rooms = [];
    for (const id of ids) {
      const w = await join(id, A);
      const b = await join(id, B);
      w.s.send({ t: "move", uci: "e2e4", ply: 0 });
      await b.s.next((m) => m.t === "move" && m.ply === 1);
      b.s.send({ t: "move", uci: "e7e5", ply: 1 });
      await w.s.next((m) => m.t === "move" && m.ply === 2);
      rooms.push({ w, b });
    }
    for (const r of rooms) r.w.s.send({ t: "resign" }); // both at once
    const ends = await Promise.all(rooms.map((r) => tryNext(r.w.s, (m) => m.t === "end" && m.game.ratingChange, 8000)));
    check(ends.every(Boolean), "both simultaneous games finish and get rating changes");
    const blitzAfter = (await http("/api/users/smoke_alpha")).data.ratings.find((r) => r.speed === "blitz").games;
    check(blitzAfter === blitzBefore + 2, `both are counted (blitz games ${blitzBefore} -> ${blitzAfter})`);
    if (ends.every(Boolean)) {
      const [e1, e2] = ends.map((e) => e.game.ratingChange.white);
      check(e1.after === e2.before || e2.after === e1.before, `the second rating starts from the first's result (${e1.before}->${e1.after}, ${e2.before}->${e2.after})`);
    }
    for (const r of rooms) (r.w.s.close(), r.b.s.close());
  }

  // ---- draw offers can't be spammed ----
  {
    const c = await http("/api/challenges", { method: "POST", cookie: A.cookie, body: { tc: "600+0", color: "white", rated: false } });
    const id = (await http(`/api/challenges/${c.data.id}/accept`, { method: "POST", cookie: B.cookie, body: {} })).data.gameId;
    const w = await join(id, A);
    const b = await join(id, B);
    w.s.send({ t: "move", uci: "d2d4", ply: 0 });
    await b.s.next((m) => m.t === "move" && m.ply === 1);
    b.s.send({ t: "move", uci: "d7d5", ply: 1 });
    await w.s.next((m) => m.t === "move" && m.ply === 2);
    w.s.send({ t: "draw-offer" });
    await b.s.next((m) => m.t === "offer" && m.drawOffer === "white");
    b.s.send({ t: "draw-decline" });
    await w.s.next((m) => m.t === "offer" && m.drawOffer === null);
    w.s.send({ t: "draw-offer" });
    const err = await tryNext(w.s, is("error"));
    check(err && /again/.test(err.message), "a second draw offer straight after a decline is refused");

    // Blocking mid-game stops the opponent's chat at once.
    await http("/api/users/smoke_alpha/block", { method: "POST", cookie: B.cookie, body: {} });
    b.s.send({ t: "block" });
    await b.s.next(is("state"));
    w.s.send({ t: "chat", text: "can you see this?" });
    check(!(await tryNext(b.s, is("chat"), 800)), "after blocking mid-game, the blocked player's chat no longer arrives");
    await http("/api/users/smoke_alpha/block", { method: "DELETE", cookie: B.cookie });
    w.s.send({ t: "resign" });
    await tryNext(w.s, is("end"));
    w.s.close(); b.s.close();
  }

  // ---- block ----
  const bl = await http("/api/users/smoke_alpha/block", { method: "POST", cookie: B.cookie, body: {} });
  check(bl.status === 200, "block works");
  const blockedPair = await seekPair(A, B, "180+0", false);
  check(!blockedPair, "blocked players are not paired");
  const ch2 = await http("/api/challenges", { method: "POST", cookie: A.cookie, body: { tc: "300+0", rated: false } });
  const acc2 = await http(`/api/challenges/${ch2.data.id}/accept`, { method: "POST", cookie: B.cookie, body: {} });
  check(acc2.status === 403, "blocked players can't accept each other's challenges");
  await http("/api/users/smoke_alpha/block", { method: "DELETE", cookie: B.cookie });

  // ---- report ----
  const rep = await http("/api/reports", { method: "POST", cookie: B.cookie, body: { username: "smoke_alpha", reason: "abuse", gameId } });
  check(rep.status === 201, "report accepted");
  const noGame = await http("/api/reports", { method: "POST", cookie: B.cookie, body: { username: "smoke_alpha", reason: "cheating" } });
  check(noGame.status === 400, "a report must come from a game");
  const notTheirs = await http("/api/reports", { method: "POST", cookie: B.cookie, body: { username: "rook_lift", reason: "cheating", gameId } });
  check(notTheirs.status === 400 || notTheirs.status === 404, "you can't report someone who wasn't in that game");
}

main()
  .catch((e) => {
    console.error(e);
    failures++;
  })
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
    process.exit(failures ? 1 : 0);
  });
