// Screenshots pages on a phone and a desktop viewport, with optional
// scripted interactions. Usage:
//   node scripts/shots.mjs http://127.0.0.1:8787 out-dir path1 path2 ...
// A path may carry an action after "#", e.g. "/play/local?tc=300+0#moves:e2e4,e7e5".
import { chromium, devices } from "playwright";
import fs from "node:fs";

const [base, outDir, ...paths] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });

const targets = [
  { name: "phone", ctx: { ...devices["iPhone 13"], deviceScaleFactor: 2 } },
  { name: "desktop", ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
];

export async function clickSquare(page, sq, orientation = "white") {
  const box = await page.locator("cg-board").boundingBox();
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const x = orientation === "white" ? f : 7 - f;
  const y = orientation === "white" ? 7 - r : r;
  await page.mouse.click(box.x + (x + 0.5) * box.width / 8, box.y + (y + 0.5) * box.height / 8);
}

const errors = [];
for (const t of targets) {
  const ctx = await browser.newContext({ ...t.ctx, colorScheme: process.env.DARK ? "dark" : "light" });
  for (const raw of paths) {
    const [path, action] = raw.split("#");
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${t.name} ${path}: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`${t.name} ${path}: console ${m.text()}`); });
    await page.goto(base + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    // Several actions may be chained with ";", e.g. "#wait:6000;moves:e2e4;wait:4000".
    for (const act of (action ?? "").split(";").filter(Boolean)) {
      if (act.startsWith("moves:")) {
        for (const mv of act.slice(6).split(",")) {
          await clickSquare(page, mv.slice(0, 2));
          await clickSquare(page, mv.slice(2, 4));
          await page.waitForTimeout(250);
        }
      } else if (act.startsWith("wait:")) {
        await page.waitForTimeout(+act.slice(5));
      } else if (act.startsWith("click:")) {
        for (const sel of act.slice(6).split("|")) {
          await page.locator(sel).first().click();
          await page.waitForTimeout(600);
        }
      }
    }
    await page.waitForTimeout(400);
    const slug = (path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home") + (action ? "_" + action.replace(/[^a-z0-9]+/gi, "").slice(0, 16) : "");
    await page.screenshot({ path: `${outDir}/${slug}.${t.name}.png`, fullPage: process.env.FULL === "1" });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
if (errors.length) { console.log("ERRORS:\n" + errors.join("\n")); process.exitCode = 1; }
else console.log("ok, no page errors");
