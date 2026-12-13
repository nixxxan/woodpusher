// Community features against a LOCAL dev server only: leaderboards,
// friends, clubs, and (with --fast, against a FAST_TIMEOUTS server) a full
// arena tournament game.
//   node scripts/community-smoke.mjs http://127.0.0.1:8787
//   node scripts/community-smoke.mjs http://127.0.0.1:8788 --fast
// It resets the local daily creation limits of the two test accounts first.
import WebSocket from "ws";

const BASE = process.argv[2] ?? "http://127.0.0.1:8787";
const FAST = process.argv.includes("--fast");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error("local dev server only");
const ORIGIN = BASE;
const PASSWORD = "smoke-test-board-42";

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
{
  const { execSync } = await import("node:child_process");
  execSync(
    `npx wrangler d1 execute woodpusher --local --command "DELETE FROM throttle WHERE key LIKE 'club-%' OR key LIKE 'tourney-%' OR key LIKE 'friend:%'"`,
    { stdio: "ignore" },
  );
}
check((await http("/api/health")).status === 200, "server is up");
const A = await account("smoke_alpha");
const B = await account("smoke_bravo");

// ---- leaderboards ----
const lb = await http("/api/leaderboard");
check(lb.status === 200 && lb.data.boards.length === 5, "leaderboard overview has 5 boards");
check((await http("/api/leaderboard?speed=blitz")).status === 200, "blitz leaderboard");
check((await http("/api/leaderboard?speed=nope")).status === 400, "unknown speed refused");

// ---- friends ----
await http("/api/users/smoke_bravo/friend", { method: "DELETE", cookie: A.cookie });
let r = await http("/api/users/smoke_bravo/friend", { method: "POST", cookie: A.cookie, body: {} });
check(r.data?.status === "outgoing", "friend request sent");
r = await http("/api/friends", { cookie: B.cookie });
check(r.data.incoming.includes("smoke_alpha"), "the other player sees the request");
r = await http("/api/users/smoke_alpha", { cookie: B.cookie });
check(r.data.friend === "incoming", "profile shows the incoming request");
r = await http("/api/users/smoke_alpha/friend", { method: "POST", cookie: B.cookie, body: {} });
check(r.data?.status === "friends", "accepting makes you friends");
r = await http("/api/friends", { cookie: A.cookie });
check(r.data.friends.some((f) => f.name === "smoke_bravo"), "both see each other as friends");
check((await http("/api/users/smoke_alpha/friend", { method: "POST", cookie: A.cookie, body: {} })).status === 400, "you can't friend yourself");
await http("/api/users/smoke_bravo/block", { method: "POST", cookie: A.cookie, body: {} });
r = await http("/api/friends", { cookie: B.cookie });
check(!r.data.friends.some((f) => f.name === "smoke_alpha"), "blocking ends the friendship");
// It looks like any sent request (so nobody learns they're blocked), but nothing arrives.
r = await http("/api/users/smoke_alpha/friend", { method: "POST", cookie: B.cookie, body: {} });
check(r.status === 200 && r.data.status === "outgoing", "a blocked player's request looks sent");
r = await http("/api/friends", { cookie: A.cookie });
check(!r.data.incoming.includes("smoke_bravo"), "but the request never arrives");
await http("/api/users/smoke_bravo/block", { method: "DELETE", cookie: A.cookie });
check((await http("/api/friends")).status === 401, "friends list needs a login");

// ---- clubs ----
const tag = Math.random().toString(36).slice(2, 6);
check((await http("/api/clubs", { method: "POST", cookie: A.cookie, body: { name: "<b>bad</b>" } })).status === 400, "club name with markup refused");
check((await http("/api/clubs", { method: "POST", cookie: A.cookie, body: { name: "ab" } })).status === 400, "too-short club name refused");
r = await http("/api/clubs", { method: "POST", cookie: A.cookie, body: { name: `Smoke Club ${tag}`, description: "Testing." } });
check(r.status === 201 && r.data.slug, `club created (${r.data?.slug})`);
const slug = r.data.slug;
r = await http(`/api/clubs/${slug}/join`, { method: "POST", cookie: B.cookie, body: {} });
check(r.data?.role === "member", "another player joins");
r = await http(`/api/clubs/${slug}`, { cookie: B.cookie });
check(r.data.club.members === 2 && r.data.role === "member" && r.data.members.length === 2, "club shows 2 members");
check((await http(`/api/clubs/${slug}`, { method: "PATCH", cookie: B.cookie, body: { description: "mine now" } })).status === 403, "a member can't edit the club");
check((await http(`/api/clubs/${slug}`, { method: "PATCH", cookie: A.cookie, body: { description: "Edited." } })).status === 200, "the owner can");
check((await http(`/api/clubs/${slug}/members/me`, { method: "DELETE", cookie: A.cookie })).status === 400, "the owner can't just leave");
r = await http(`/api/clubs?q=${encodeURIComponent("smoke club " + tag)}`, { cookie: B.cookie });
check(r.data.clubs.some((c) => c.slug === slug) && r.data.mine.some((c) => c.slug === slug), "club search and 'your clubs'");
check((await http(`/api/clubs?q=${encodeURIComponent("%")}`)).status === 200, "a % search is harmless");

// ---- tournaments ----
r = await http("/api/tournaments");
check(r.status === 200 && r.data.live.some((t) => t.id.startsWith("site")), "an hourly site arena is scheduled");
check((await http("/api/tournaments", { method: "POST", cookie: B.cookie, body: { name: "Club cup", tc: "180+2", minutes: 30, startsIn: 5, club: slug } })).status === 403, "only the owner makes club tournaments");

if (FAST) {
  r = await http("/api/tournaments", { method: "POST", cookie: A.cookie, body: { name: `Smoke Cup ${tag}`, tc: "60+0", minutes: 20, startsIn: 0, club: slug } });
  check(r.status === 201, "club tournament created");
  const tid = r.data.id;
  check((await http(`/api/tournaments/${tid}/join`, { method: "POST", cookie: A.cookie, body: {} })).status === 200, "owner joins");
  check((await http(`/api/tournaments/${tid}/join`, { method: "POST", cookie: B.cookie, body: {} })).status === 200, "member joins");
  // Both keep the page open until they are paired.
  let ga = null, gb = null;
  for (let i = 0; i < 15 && !(ga && gb); i++) {
    const [sa, sb] = await Promise.all([http(`/api/tournaments/${tid}`, { cookie: A.cookie }), http(`/api/tournaments/${tid}`, { cookie: B.cookie })]);
    ga = sa.data.you?.gameId; gb = sb.data.you?.gameId;
    if (!(ga && gb)) await sleep(1000);
  }
  check(ga && ga === gb, "the arena pairs the two players");
  const wa = socket(`/api/games/${ga}/ws`, A.cookie);
  const wb = socket(`/api/games/${ga}/ws`, B.cookie);
  await Promise.all([wa.opened, wb.opened]);
  const st = await wa.next((m) => m.t === "state");
  check(st.game.tournamentId === tid, "the game knows its tournament");
  const [W, Bk] = st.you === "white" ? [wa, wb] : [wb, wa];
  const winnerName = st.you === "white" ? "smoke_alpha" : "smoke_bravo";
  W.send({ t: "move", uci: "e2e4", ply: 0 });
  await Bk.next((m) => m.t === "move" && m.ply === 1);
  Bk.send({ t: "move", uci: "e7e5", ply: 1 });
  await W.next((m) => m.t === "move" && m.ply === 2);
  // Arena games need 4 plies to score.
  W.send({ t: "move", uci: "g1f3", ply: 2 });
  await Bk.next((m) => m.t === "move" && m.ply === 3);
  Bk.send({ t: "move", uci: "b8c6", ply: 3 });
  await W.next((m) => m.t === "move" && m.ply === 4);
  Bk.send({ t: "resign" });
  await W.next((m) => m.t === "end");
  W.send({ t: "rematch" });
  Bk.send({ t: "rematch" });
  await sleep(800);
  const offers = W.drain().filter((m) => m.t === "offer" && (m.rematchOffer || m.rematchId));
  check(offers.length === 0, "no rematches inside a tournament");
  await sleep(500);
  r = await http(`/api/tournaments/${tid}`, { cookie: A.cookie });
  const top = r.data.standings[0];
  check(top.name === winnerName && top.score === 2 && top.results === "W", `the winner leads with 2 points (${JSON.stringify(top)})`);
  r = await http(`/api/clubs/${slug}`, { cookie: B.cookie });
  check(r.data.tournaments.some((t) => t.id === tid && t.players === 2), "the club page lists its tournament");
  wa.close(); wb.close();
  await http(`/api/tournaments/${tid}/withdraw`, { method: "POST", cookie: A.cookie, body: {} });
  await http(`/api/tournaments/${tid}/withdraw`, { method: "POST", cookie: B.cookie, body: {} });
}

check((await http(`/api/clubs/${slug}`, { method: "DELETE", cookie: B.cookie })).status === 403, "a member can't close the club");
check((await http(`/api/clubs/${slug}`, { method: "DELETE", cookie: A.cookie })).status === 200, "the owner closes it");
check((await http(`/api/clubs/${slug}`)).status === 404, "a closed club is gone");

console.log(failures ? `\n${failures} check(s) failed` : "\nall community checks passed");
process.exit(failures ? 1 : 0);
