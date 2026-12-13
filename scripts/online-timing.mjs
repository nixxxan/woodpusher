// Timing checks for online games: first-move abort, flag fall and
// abandonment, all decided by the server's alarms. Needs a LOCAL dev
// server started with short timeouts:
//   npx wrangler dev --port 8788 --local --var FAST_TIMEOUTS:1
// then: node scripts/online-timing.mjs http://127.0.0.1:8788
import WebSocket from "ws";

const BASE = process.argv[2] ?? "http://127.0.0.1:8788";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error("local dev server only");
const PASSWORD = "smoke-test-board-42";
let failures = 0;
const check = (c, w) => (console.log(`${c ? "ok  " : "FAIL"} ${w}`), c || failures++);

async function account(name) {
  const h = { Origin: BASE, "Content-Type": "application/json" };
  const body = JSON.stringify({ username: name, password: PASSWORD });
  let r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: h, body });
  if (r.status !== 200) r = await fetch(BASE + "/api/auth/signup", { method: "POST", headers: h, body });
  return r.headers.get("set-cookie").split(";")[0];
}

function sock(path, cookie) {
  const ws = new WebSocket(BASE.replace("http", "ws") + path, { headers: { Origin: BASE, Cookie: cookie } });
  const msgs = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  return {
    ws,
    open: new Promise((r) => ws.once("open", r)),
    send: (m) => ws.send(JSON.stringify(m)),
    async wait(pred, ms) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const m = msgs.find(pred);
        if (m) return m;
        await new Promise((r) => setTimeout(r, 50));
      }
      return null;
    },
  };
}

async function newGame(a, b) {
  const ch = await fetch(BASE + "/api/challenges", {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json", Cookie: a },
    body: JSON.stringify({ tc: "60+0", color: "white", rated: false }),
  }).then((r) => r.json());
  const acc = await fetch(`${BASE}/api/challenges/${ch.id}/accept`, {
    method: "POST",
    headers: { Origin: BASE, "Content-Type": "application/json", Cookie: b },
    body: "{}",
  }).then((r) => r.json());
  const W = sock(`/api/games/${acc.gameId}/ws`, a);
  const B = sock(`/api/games/${acc.gameId}/ws`, b);
  await Promise.all([W.open, B.open]);
  return { W, B, id: acc.gameId };
}

const ended = (m) => m.t === "end";

async function main() {
  const a = await account("smoke_alpha");
  const b = await account("smoke_bravo");

  // 1. Nobody moves: aborted after the first-move limit (3 s here).
  {
    const g = await newGame(a, b);
    const t0 = Date.now();
    const e = await g.W.wait(ended, 8000);
    check(e?.game.end.reason === "aborted", `no first move: aborted after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    g.W.ws.close(); g.B.ws.close();
  }
  // 2. Flag: clocks are 6 s each here; black never makes their second move.
  {
    const g = await newGame(a, b);
    g.W.send({ t: "move", uci: "e2e4", ply: 0 });
    await g.B.wait((m) => m.t === "move" && m.ply === 1, 3000);
    g.B.send({ t: "move", uci: "e7e5", ply: 1 });
    await g.W.wait((m) => m.t === "move" && m.ply === 2, 3000);
    g.W.send({ t: "move", uci: "g1f3", ply: 2 });
    const t0 = Date.now();
    const e = await g.W.wait(ended, 10000);
    check(e?.game.end.reason === "timeout" && e.game.end.result === "1-0", `black's flag falls on the server: ${e?.game.end.reason} ${e?.game.end.result} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    check(e && e.game.clock.black === 0, "black's clock shows 0");
    g.W.ws.close(); g.B.ws.close();
  }
  // 3. Abandonment: black leaves mid-game and doesn't come back (4 s here).
  {
    const g = await newGame(a, b);
    g.W.send({ t: "move", uci: "d2d4", ply: 0 });
    await g.B.wait((m) => m.t === "move" && m.ply === 1, 3000);
    g.B.send({ t: "move", uci: "d7d5", ply: 1 });
    await g.W.wait((m) => m.t === "move" && m.ply === 2, 3000);
    g.W.send({ t: "move", uci: "c2c4", ply: 2 });
    await g.B.wait((m) => m.t === "move" && m.ply === 3, 3000);
    g.B.ws.close();
    const e = await g.W.wait(ended, 9000);
    // Black's clock (6 s) is running, but the 4 s abandon limit comes first.
    check(e?.game.end.result === "1-0" && e.game.end.reason === "abandoned", `opponent who leaves loses: ${e?.game.end.reason} ${e?.game.end.result}`);
    g.W.ws.close();
  }
}
main().catch((e) => (console.error(e), failures++)).finally(() => {
  console.log(failures ? `\n${failures} check(s) failed` : "\nall timing checks passed");
  process.exit(failures ? 1 : 0);
});
