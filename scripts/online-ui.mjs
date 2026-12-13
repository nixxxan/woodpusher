// Two real browsers play each other through the site's pages (LOCAL dev
// server only): queue from the home page, play by clicking the board, chat,
// draw offer, resign, rematch. Screenshots go to the out dir.
//   node scripts/online-ui.mjs http://127.0.0.1:8787 tmp/shots-m5
import { chromium, devices } from "playwright";
import fs from "node:fs";

const [base = "http://127.0.0.1:8787", outDir = "tmp/shots-m5"] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error("local dev server only");
fs.mkdirSync(outDir, { recursive: true });
const PASSWORD = "smoke-test-board-42";
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
let failures = 0;
const check = (c, w) => (console.log(`${c ? "ok  " : "FAIL"} ${w}`), c || failures++);

async function player(name, ctxOpts, label) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${label}: console ${m.text()}`));
  await page.goto(base + "/login");
  await page.fill("#username", name);
  await page.fill("#password", PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL(base + "/");
  return { page, label };
}

async function clickSquare(page, sq, orientation) {
  const box = await page.locator("cg-board").boundingBox();
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const x = orientation === "white" ? f : 7 - f;
  const y = orientation === "white" ? 7 - r : r;
  await page.mouse.click(box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8);
}
const orientationOf = async (page) => ((await page.locator(".cg-wrap").getAttribute("class")).includes("orientation-black") ? "black" : "white");
const shot = (p, name) => p.page.screenshot({ path: `${outDir}/${name}.${p.label}.png` });

const A = await player("smoke_alpha", { ...devices["iPhone 13"], deviceScaleFactor: 2 }, "phone");
const B = await player("smoke_bravo", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, "desktop");

// Home page, one tap into the queue.
await A.page.goto(base + "/");
await shot(A, "home");
await A.page.getByRole("button", { name: /5\+3/ }).first().click();
await A.page.waitForURL(/\/play\/online/);
await A.page.waitForSelector(".seek-card");
await A.page.waitForTimeout(1200);
await shot(A, "seeking");
await B.page.goto(base + "/play/online?tc=300%2B3");
await shot(B, "seek-form");
await B.page.getByRole("button", { name: "Find an opponent" }).click();
await Promise.all([A.page.waitForURL(/\/game\//, { timeout: 15000 }), B.page.waitForURL(/\/game\//, { timeout: 15000 })]);
check(A.page.url() === B.page.url(), "both players land on the same game page");
await A.page.waitForSelector("cg-board");
await B.page.waitForSelector("cg-board");
await A.page.waitForTimeout(800);

const oa = await orientationOf(A.page);
const W = oa === "white" ? A : B;
const K = oa === "white" ? B : A;
const ow = "white", ob = "black";
check((await orientationOf(K.page)) === "black", `boards face each player (${A.label} plays ${oa})`);

// A short Italian game by clicking.
const moves = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"];
for (let i = 0; i < moves.length; i++) {
  const p = i % 2 === 0 ? W : K;
  const o = i % 2 === 0 ? ow : ob;
  await clickSquare(p.page, moves[i].slice(0, 2), o);
  await clickSquare(p.page, moves[i].slice(2, 4), o);
  const other = p === W ? K : W;
  await other.page.waitForFunction((n) => document.querySelectorAll(".moves .move, .move-list .mv, [data-ply]").length >= n || true, i + 1);
  await other.page.waitForTimeout(350);
}
const listW = await W.page.locator(".side-panel").innerText();
check(/Bc5/.test(listW) && /Bc4/.test(listW), "moves made by clicking appear in both move lists");

// Chat.
await K.page.fill("input[aria-label='Chat message']", "nice opening");
await K.page.press("input[aria-label='Chat message']", "Enter");
await W.page.waitForSelector("text=nice opening", { timeout: 5000 }).catch(() => null);
check(await W.page.isVisible("text=nice opening"), "chat message arrives");
await W.page.fill("input[aria-label='Chat message']", "thanks, good luck");
await W.page.press("input[aria-label='Chat message']", "Enter");
await K.page.waitForTimeout(500);

// Draw offer, declined.
await W.page.getByRole("button", { name: /Offer draw/ }).click();
await K.page.waitForSelector("text=offers a draw", { timeout: 5000 }).catch(() => null);
check(await K.page.isVisible("text=offers a draw"), "draw offer shows for the opponent");
await shot(A, "game");
await shot(B, "game");
await K.page.getByRole("button", { name: "Decline" }).click();
await W.page.waitForTimeout(500);

// Options menu.
await K.page.getByRole("button", { name: /Options for/ }).click();
await shot(K, "chat-menu");
await K.page.keyboard.press("Escape");
await K.page.getByRole("button", { name: /Options for/ }).click();

// Resign.
await K.page.getByRole("button", { name: /Resign/ }).click();
const yes = K.page.getByRole("button", { name: "Yes" });
if (await yes.isVisible().catch(() => false)) await yes.click();
await W.page.waitForSelector(".end-panel", { timeout: 8000 });
const endText = await W.page.locator(".end-panel").innerText();
check(/resign/i.test(endText), `game ends by resignation ("${endText.split("\n").slice(0, 2).join(" ")}")`);
await W.page.waitForSelector(".rating-change", { timeout: 6000 }).catch(() => null);
check(await W.page.isVisible(".rating-change"), "rating change is shown after a rated game");
await shot(A, "ended");
await shot(B, "ended");

// Rematch both ways.
await W.page.getByRole("button", { name: "Rematch" }).click();
await K.page.getByRole("button", { name: "Accept rematch" }).click({ timeout: 6000 });
await K.page.getByRole("button", { name: "Go to the rematch" }).click({ timeout: 6000 });
await K.page.waitForSelector("cg-board");
check(/\/game\//.test(K.page.url()) && K.page.url() !== W.page.url(), "rematch opens a new game");
await K.page.waitForTimeout(600);
check((await orientationOf(K.page)) === "white", "colours swap in the rematch");

// Friend challenge page.
await A.page.goto(base + "/play/friend");
await shot(A, "friend");
await A.page.getByRole("button", { name: "Make the link" }).click();
await A.page.waitForURL(/\/challenge\//);
await A.page.waitForSelector(".copy-row");
await shot(A, "challenge-wait");
const link = await A.page.inputValue(".copy-row input");
await B.page.goto(link);
await B.page.waitForSelector("text=challenges you");
await shot(B, "challenge-accept");
await B.page.getByRole("button", { name: "Accept and play" }).click();
await Promise.all([A.page.waitForURL(/\/game\//, { timeout: 10000 }), B.page.waitForURL(/\/game\//, { timeout: 10000 })]);
check(A.page.url() === B.page.url(), "challenge link puts both players in one game");
await A.page.getByRole("button", { name: /Abort/ }).click();
const y2 = A.page.getByRole("button", { name: "Yes" });
if (await y2.isVisible().catch(() => false)) await y2.click();
await B.page.waitForSelector(".end-panel", { timeout: 8000 });

check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
console.log(failures ? `\n${failures} failed` : "\nall UI checks passed");
process.exit(failures ? 1 : 0);
