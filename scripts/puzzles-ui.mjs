// Puzzles in a real browser (LOCAL dev server only): a guest solves one and
// misses one, the theme filter works, a signed-in player's rating is saved
// on the server, and repeating a puzzle doesn't change it again.
//   node scripts/puzzles-ui.mjs http://127.0.0.1:8787 tmp/shots-m6
import { chromium, devices } from "playwright";
import { Chess } from "chess.js";
import fs from "node:fs";

const [base = "http://127.0.0.1:8787", outDir = "tmp/shots-m6"] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error("local dev server only");
fs.mkdirSync(outDir, { recursive: true });
const PASSWORD = "smoke-test-board-42";
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
let failures = 0;
const check = (c, w) => (console.log(`${c ? "ok  " : "FAIL"} ${w}`), c || failures++);

async function open(ctxOpts, label) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${label}: console ${m.text()}`));
  return { page, label };
}
async function login(p, name) {
  await p.page.goto(base + "/login");
  await p.page.fill("#username", name);
  await p.page.fill("#password", PASSWORD);
  await p.page.click("button[type=submit]");
  await p.page.waitForURL(base + "/");
}
const shot = (p, name) => p.page.screenshot({ path: `${outDir}/${name}.${p.label}.png` });

async function clickSquare(page, sq, orientation) {
  const box = await page.locator("cg-board").boundingBox();
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const x = orientation === "white" ? f : 7 - f;
  const y = orientation === "white" ? 7 - r : r;
  await page.mouse.click(box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8);
}
const orientationOf = async (page) => ((await page.locator(".cg-wrap").getAttribute("class")).includes("orientation-black") ? "black" : "white");

/** Wait for a puzzle without promotions in its solution (skipping others). */
async function playable(p) {
  for (let i = 0; i < 12; i++) {
    await p.page.waitForSelector('[data-phase="play"]', { timeout: 15000 });
    const el = p.page.locator(".puzzle-panel");
    const id = await el.getAttribute("data-puzzle");
    const band = +(await el.getAttribute("data-band"));
    const rows = await (await fetch(`${base}/puzzles/b${band}.json`)).json();
    const row = rows.find((r) => r[0] === id);
    const moves = row[2].split(" ");
    if (moves.every((m) => m.length === 4)) return { id, band, row, moves };
    await p.page.getByRole("button", { name: "Skip" }).click();
    await p.page.waitForTimeout(300);
  }
  throw new Error("no puzzle without promotions found");
}

async function solve(p, puz) {
  const o = await orientationOf(p.page);
  for (let i = 1; i < puz.moves.length; i += 2) {
    const m = puz.moves[i];
    await clickSquare(p.page, m.slice(0, 2), o);
    await clickSquare(p.page, m.slice(2, 4), o);
    await p.page.waitForTimeout(800); // our move, then the reply
  }
}

/** A legal move for the solver that isn't the solution and doesn't mate. */
function wrongMove(puz) {
  const c = new Chess(puz.row[1]);
  c.move({ from: puz.moves[0].slice(0, 2), to: puz.moves[0].slice(2, 4) });
  for (const m of c.moves({ verbose: true })) {
    if (m.promotion || m.from + m.to === puz.moves[1]) continue;
    c.move(m);
    const mate = c.isCheckmate();
    c.undo();
    if (!mate) return m.from + m.to;
  }
  return null;
}

// ---------- guest on a phone ----------
const G = await open({ ...devices["iPhone 13"], deviceScaleFactor: 2 }, "phone");
await G.page.goto(base + "/puzzles");
let puz = await playable(G);
await shot(G, "puzzle-play");
check((await G.page.locator(".puzzle-turn").getAttribute("class")).includes(await orientationOf(G.page)), "board faces the side to move");
await solve(G, puz);
await G.page.waitForSelector('[data-phase="solved"]', { timeout: 5000 }).catch(() => {});
const solvedNote = await G.page.locator(".puzzle-note").textContent();
check(solvedNote.trim() === "Solved!", `guest solves the puzzle by clicking ("${solvedNote.trim()}")`);
const guest1 = await G.page.evaluate(() => JSON.parse(localStorage.getItem("wp-puzzle-rating")));
check(guest1 && guest1.games === 1 && guest1.wins === 1 && guest1.rating > 1500, `guest rating goes up (${guest1 && Math.round(guest1.rating)})`);
check((await G.page.locator(".delta.up").count()) === 1, "rating change is shown");
await shot(G, "puzzle-solved");

// Analyse opens the position.
const href = await G.page.getByRole("link", { name: "Analyse" }).getAttribute("href");
await G.page.goto(base + href);
await G.page.waitForSelector(".analysis-layout", { timeout: 10000 });
check((await G.page.locator(".move-list, .moves").count()) > 0 || (await G.page.locator("cg-board").count()) === 1, "Analyse opens the puzzle in analysis");
await G.page.goBack();

// A miss, then the solution.
await G.page.goto(base + "/puzzles");
puz = await playable(G);
const wrong = wrongMove(puz);
const o = await orientationOf(G.page);
await clickSquare(G.page, wrong.slice(0, 2), o);
await clickSquare(G.page, wrong.slice(2, 4), o);
await G.page.waitForTimeout(400);
const missNote = await G.page.locator(".puzzle-note").textContent();
check(/not it/.test(missNote), `a wrong move is refused ("${missNote.trim()}")`);
await shot(G, "puzzle-miss");
await G.page.getByRole("button", { name: "Show solution" }).click();
await G.page.waitForSelector('[data-phase="shown"]');
await G.page.waitForTimeout(700 * puz.moves.length);
const guest2 = await G.page.evaluate(() => JSON.parse(localStorage.getItem("wp-puzzle-rating")));
check(guest2.games === 2 && guest2.wins === 1 && guest2.rating < guest1.rating, `a miss lowers the rating (${Math.round(guest1.rating)} -> ${Math.round(guest2.rating)})`);

// Theme filter.
await G.page.getByRole("radio", { name: "Fork" }).click();
await G.page.waitForURL(/theme=fork/);
puz = await playable(G);
check(puz.row[4].split(" ").includes("fork"), `theme filter gives a fork puzzle (${puz.row[4]})`);

// ---------- signed in on desktop ----------
const D = await open({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, "desktop");
await login(D, "smoke_alpha");
await D.page.goto(base + "/puzzles");
puz = await playable(D); // skips (which count as misses) happen before we measure
const meBefore = await D.page.evaluate(() => fetch("/api/me").then((r) => r.json()));
const pBefore = meBefore.ratings.find((r) => r.speed === "puzzle") ?? { games: 0, wins: 0 };
await shot(D, "puzzle-play");
await solve(D, puz);
await D.page.waitForSelector(".delta", { timeout: 5000 }).catch(() => {});
await shot(D, "puzzle-solved");
const meAfter = await D.page.evaluate(() => fetch("/api/me").then((r) => r.json()));
const pAfter = meAfter.ratings.find((r) => r.speed === "puzzle");
check(pAfter.games === pBefore.games + 1 && pAfter.wins === pBefore.wins + 1, `server stores the solve (puzzle games ${pBefore.games} -> ${pAfter.games})`);
const shown = await D.page.locator(".acc-num").first().textContent();
check(shown.replace("?", "").trim() === String(pAfter.rating), `page shows the new server rating (${shown})`);
const post = (path, body) =>
  D.page.evaluate(
    ([path, body]) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })),
    [path, body],
  );
const errorsBefore = errors.length;
const again = await post(`/api/puzzles/${puz.id}/result`, { win: true, moves: puz.moves.filter((_, i) => i % 2 === 1) });
check(again.status === 409, `the same puzzle can't be scored twice (${again.status})`);
const fake = await post(`/api/puzzles/zzzzz/result`, { win: true, moves: [] });
check(fake.status === 409, `a puzzle the server didn't hand out is refused (${fake.status})`);
// A win claimed without the right moves counts as a miss.
const given = await post("/api/puzzles/next", { difficulty: "harder" });
check(given.status === 200 && given.body.puzzle.id, "the server hands out the next puzzle");
const claimed = await post(`/api/puzzles/${given.body.puzzle.id}/result`, { win: true, moves: ["a2a3"] });
check(claimed.status === 200 && claimed.body.win === false && claimed.body.after < claimed.body.before, `a claimed win with wrong moves counts as a miss (${claimed.body?.before} -> ${claimed.body?.after})`);
// Right moves, but faster than the board can show them: also a miss.
const given2 = await post("/api/puzzles/next", {});
const p2 = given2.body.puzzle;
const instant = await post(`/api/puzzles/${p2.id}/result`, { win: true, moves: p2.moves.filter((_, i) => i % 2 === 1) });
check(instant.body?.win === false, "an instant 'solve' counts as a miss");
errors.splice(errorsBefore); // those 409s were ours
await D.page.goto(base + "/@/smoke_alpha");
await D.page.waitForSelector(".rating-grid");
check(/Puzzles/.test(await D.page.locator(".rating-grid").textContent()), "profile shows the puzzle rating");

check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall puzzle checks passed");
process.exit(failures ? 1 : 0);
