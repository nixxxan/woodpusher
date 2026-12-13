// Community pages in a real browser (LOCAL dev server only), phone and
// desktop, with screenshots: hub, leaderboard, friends, clubs, a club,
// tournaments, a tournament. Clicks through joining a club and a friend request.
//   node scripts/community-ui.mjs http://127.0.0.1:8787 tmp/shots-m6
import { chromium, devices } from "playwright";
import fs from "node:fs";
import { execSync } from "node:child_process";

const [base = "http://127.0.0.1:8787", outDir = "tmp/shots-m6"] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error("local dev server only");
fs.mkdirSync(outDir, { recursive: true });
// Earlier runs leave test clubs behind; an owner may run only 3, and create 5 a day.
execSync(
  `npx wrangler d1 execute woodpusher --local --command "DELETE FROM club_members WHERE club_id IN (SELECT id FROM clubs WHERE slug LIKE 'rook-lifters%'); DELETE FROM clubs WHERE slug LIKE 'rook-lifters%'; DELETE FROM throttle WHERE key LIKE 'club-%'"`,
  { stdio: "ignore" },
);
const PASSWORD = "smoke-test-board-42";
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
let failures = 0;
const check = (c, w) => (console.log(`${c ? "ok  " : "FAIL"} ${w}`), c || failures++);

async function open(name, ctxOpts, label) {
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
const shot = (p, name) => p.page.screenshot({ path: `${outDir}/${name}.${p.label}.png`, fullPage: true });

const D = await open("smoke_alpha", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, "desktop");
const P = await open("smoke_bravo", { ...devices["iPhone 13"], deviceScaleFactor: 2 }, "phone");

// Desktop starts a club; the phone player joins it from the club page.
await D.page.goto(base + "/clubs");
const clubName = "Rook Lifters " + Math.random().toString(36).slice(2, 5);
await D.page.fill("#club-name", clubName);
await D.page.fill("#club-desc", "Slow games, long post-mortems. Weekly blitz arena on Thursdays.");
await D.page.getByRole("button", { name: "Create club" }).click();
await D.page.waitForURL(/\/clubs\/rook-lifters/);
const clubUrl = D.page.url();
check(/\/clubs\/rook-lifters/.test(clubUrl), "creating a club opens its page");
await P.page.goto(clubUrl);
await P.page.getByRole("button", { name: "Join club" }).click();
await P.page.getByRole("button", { name: "Leave" }).waitFor();
check(true, "joining from the club page works");
await shot(P, "club");
await D.page.reload();
await D.page.waitForSelector(".member-grid li:nth-child(2)");
await shot(D, "club");

// Friend request from a profile, accepted on the friends page.
await P.page.goto(base + "/friends");
await P.page.waitForSelector(".inline-form");
for (const b of await P.page.getByRole("button", { name: "Decline" }).all()) await b.click();
await D.page.goto(base + "/@/smoke_bravo");
const fb = D.page.locator(".friend-btn button");
await fb.waitFor();
const label = (await fb.textContent()).trim();
if (label.startsWith("Friends")) {
  D.page.once("dialog", (d) => d.accept());
  await fb.click();
  await D.page.waitForFunction(() => document.querySelector(".friend-btn button")?.textContent.includes("Add friend"));
} else if (label.startsWith("Request sent")) {
  await fb.click();
  await D.page.waitForFunction(() => document.querySelector(".friend-btn button")?.textContent.includes("Add friend"));
}
await fb.click();
await D.page.waitForFunction(() => document.querySelector(".friend-btn button")?.textContent.includes("Request sent"));
check(true, "profile 'Add friend' sends a request");
await shot(D, "profile");
await P.page.goto(base + "/friends");
await P.page.getByRole("button", { name: "Accept" }).click();
await P.page.waitForSelector(".row-list .player-link");
check((await P.page.locator(".row-list").last().textContent()).includes("smoke_alpha"), "accepting on the friends page lists the friend");
await shot(P, "friends");

for (const p of [D, P]) {
  for (const [path, name] of [["/community", "community"], ["/leaderboard?speed=blitz", "leaderboard"], ["/clubs", "clubs"], ["/tournaments", "tournaments"]]) {
    await p.page.goto(base + path);
    await p.page.waitForLoadState("networkidle");
    await p.page.waitForTimeout(300);
    await shot(p, name);
  }
  await p.page.goto(base + "/tournaments");
  await p.page.locator(".tourney-list a").first().click();
  await p.page.waitForSelector(".tourney-status");
  const join = p.page.getByRole("button", { name: "Join" });
  if (await join.count()) await join.click();
  await p.page.getByRole("button", { name: "Pause" }).waitFor({ timeout: 5000 });
  await shot(p, "tournament");
  check(true, `${p.label}: joining a tournament works`);
}
check(errors.length === 0, "no page errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall community UI checks passed");
process.exit(failures ? 1 : 0);
