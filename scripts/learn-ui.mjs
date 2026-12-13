// Openings explorer and lessons in a real browser (LOCAL dev server only),
// with phone and desktop screenshots.
//   node scripts/learn-ui.mjs http://127.0.0.1:8787 tmp/shots-m6
import { chromium, devices } from "playwright";
import fs from "node:fs";

const [base = "http://127.0.0.1:8787", outDir = "tmp/shots-m6"] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error("local dev server only");
fs.mkdirSync(outDir, { recursive: true });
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
const shot = (p, name) => p.page.screenshot({ path: `${outDir}/${name}.${p.label}.png` });
async function clickSquare(page, sq, orientation = "white") {
  const box = await page.locator("cg-board").boundingBox();
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const x = orientation === "white" ? f : 7 - f;
  const y = orientation === "white" ? 7 - r : r;
  await page.mouse.click(box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8);
}
async function move(page, uci, orientation) {
  await clickSquare(page, uci.slice(0, 2), orientation);
  await clickSquare(page, uci.slice(2, 4), orientation);
}
const nameNow = (page) => page.locator(".opening-name").textContent();

for (const [opts, label] of [
  [{ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, "desktop"],
  [{ ...devices["Pixel 7"] }, "phone"],
]) {
  const P = await open(opts, label);
  const page = P.page;
  const desktop = label === "desktop";

  // ---------- learn index ----------
  await page.goto(base + "/learn");
  await page.waitForSelector(".lesson-list");
  check((await page.locator(".lesson-row").count()) >= 6, `${label}: lessons are listed`);
  if (desktop) check(/Learn/.test(await page.locator(".topnav").textContent()), "Learn appears in the navigation");
  await shot(P, "learn");

  // ---------- openings ----------
  await page.goto(base + "/openings");
  await page.waitForSelector(".cont-list");
  check((await nameNow(page)).includes("Starting position"), `${label}: openings start at the starting position`);
  await move(page, "e2e4");
  await page.waitForFunction(() => document.querySelector(".opening-name")?.textContent?.includes("King's Pawn"));
  const urlOk = await page.waitForFunction(() => /line=e2e4/.test(location.search), null, { timeout: 3000 }).then(() => true, () => false);
  check(urlOk, `${label}: a board move names the opening and updates the address (${await nameNow(page)})`);
  // Continuation buttons play the move.
  await page.locator(".cont", { hasText: "c5" }).first().click();
  await page.waitForFunction(() => document.querySelector(".opening-name")?.textContent?.includes("Sicilian"));
  check(true, `${label}: a continuation plays its move (${await nameNow(page)})`);
  // Search.
  await page.fill("#op-search", "najdorf");
  await page.locator(".search-results .link-btn").first().click();
  await page.waitForFunction(() => /Najdorf/.test(document.querySelector(".opening-name")?.textContent ?? ""));
  const line = new URL(page.url()).searchParams.get("line");
  check(line && line.split(",").length >= 10, `${label}: search finds the Najdorf (${line?.split(",").length} moves)`);
  // Back a move: the earlier name shows, and the address follows.
  await page.getByRole("button", { name: "Previous move" }).click();
  check(new URL(page.url()).searchParams.get("line").split(",").length === line.split(",").length - 1, `${label}: stepping back updates the address`);
  await page.getByRole("button", { name: "Next move" }).click();
  await shot(P, "openings");
  if (desktop) {
    // Practise the line against a bot.
    const href = await page.getByRole("link", { name: "Play it as White" }).getAttribute("href");
    check(/\/play\/bot\/[a-z-]+\?color=white&moves=/.test(href), `the practise link starts a bot game from the line (${href.slice(0, 40)}…)`);
    await page.goto(base + href);
    await page.waitForSelector(".movelist .mv:not(.empty)", { timeout: 20000 });
    const played = await page.locator(".movelist .mv:not(.empty)").count();
    check(played >= line.split(",").length, `the bot game starts after the opening moves (${played} moves on the list)`);
    await shot(P, "openings-bot");
    // A transposition still shows the named continuations.
    await page.goto(base + "/openings?line=e2e4,e7e5,b1c3,g8f6,g1f3,b8c6");
    await page.waitForFunction(() => /Four Knights/.test(document.querySelector(".opening-name")?.textContent ?? ""));
    check((await page.locator(".cont").count()) > 3, `a transposed Four Knights shows its continuations (${await page.locator(".cont").count()})`);
    // A line that ends in mate has nothing to practise.
    await page.fill("#op-search", "fool's mate");
    await page.locator(".search-results .link-btn").first().click();
    await page.waitForSelector(".opening-over");
    check((await page.getByRole("link", { name: "Play it as White" }).count()) === 0, "no practice game is offered after mate");
    await page.goto(base + "/openings?line=d2d4");
    await page.waitForFunction(() => /Queen's Pawn/.test(document.querySelector(".opening-name")?.textContent ?? ""));
    // A new line arriving through the address (back/forward) replaces the board's line.
    await page.evaluate(() => {
      history.pushState(null, "", "/openings?line=c2c4");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    const followed = await page.waitForFunction(() => /English/.test(document.querySelector(".opening-name")?.textContent ?? ""), null, { timeout: 4000 }).then(() => true, () => false);
    check(followed, "the page follows a line change in the address");
  }

  // ---------- a lesson ----------
  await page.goto(base + "/learn/back-rank");
  await page.waitForSelector('.lesson-panel[data-step="0"]');
  await move(page, "e1e2"); // legal but wrong
  await page.waitForFunction(() => /Not quite/.test(document.querySelector(".lesson-panel .puzzle-note")?.textContent ?? ""));
  check(true, `${label}: a wrong move is refused`);
  await move(page, "e1e8");
  await page.waitForSelector('.lesson-panel[data-finished="1"]');
  check(true, `${label}: Re8 mate finishes the first step`);
  await page.waitForTimeout(700); // let the move finish sliding
  await shot(P, "lesson-step");
  await page.getByRole("button", { name: "Next step" }).click();
  await page.waitForSelector('.lesson-panel[data-step="1"][data-finished="0"]');
  await move(page, "d2d8");
  await page.waitForTimeout(800); // Rxd8
  await move(page, "d1d8");
  await page.waitForSelector('.lesson-panel[data-finished="1"]');
  await page.getByRole("button", { name: "Next step" }).click();
  await page.waitForSelector('.lesson-panel[data-step="2"]');
  await move(page, "b1c2"); // leaves Re1 mate on
  await page.waitForFunction(() => /Not quite/.test(document.querySelector(".lesson-panel .puzzle-note")?.textContent ?? ""));
  check(true, `${label}: a move that allows mate is refused on the defence step`);
  await page.getByRole("button", { name: "Show me" }).click();
  check((await page.locator("cg-container svg g, .cg-shapes g").count()) > 0, `${label}: Show me draws an arrow`);
  await move(page, "h2h3");
  await page.waitForSelector('.lesson-panel[data-finished="1"]');
  check(await page.getByRole("link", { name: /Next lesson/ }).isVisible(), `${label}: finishing the lesson offers the next one`);
  const done = await page.evaluate(() => JSON.parse(localStorage.getItem("wp-lessons-done") ?? "[]"));
  check(done.includes("back-rank"), `${label}: the finished lesson is remembered`);
  await page.waitForTimeout(700);
  await shot(P, "lesson-done");

  // Stalemate is explained, with a scripted reply on the ladder.
  if (desktop) {
    await page.goto(base + "/learn/queen-mate");
    await page.waitForSelector('.lesson-panel[data-step="0"]');
    await move(page, "a1a8");
    await page.waitForSelector('.lesson-panel[data-finished="1"]');
    await page.getByRole("button", { name: "Next step" }).click();
    await page.waitForSelector('.lesson-panel[data-step="1"][data-finished="0"]');
    await move(page, "b5d3");
    await page.waitForFunction(() => /stalemate/.test(document.querySelector(".lesson-panel .puzzle-note")?.textContent ?? ""));
    check(true, "a stalemating move is explained");
    await page.goto(base + "/learn/ladder");
    await page.waitForSelector('.lesson-panel[data-step="0"]');
    await move(page, "b2b7");
    await page.waitForTimeout(800); // the reply
    await move(page, "a1a8");
    await page.waitForSelector('.lesson-panel[data-finished="1"]');
    check(true, "the ladder lesson plays the reply and accepts the mate");
  }

  await page.goto(base + "/learn");
  await page.waitForSelector(".lesson-row.done");
  check(true, `${label}: the lesson list marks it done`);
  await page.context().close();
}

check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall learn checks passed");
process.exit(failures ? 1 : 0);
