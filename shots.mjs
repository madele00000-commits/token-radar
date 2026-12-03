// Token Radar — screenshot capture.
//
// Serves the built out/ directory (dashboard + data.js) on an ephemeral
// localhost port, drives the real dashboard in headless Chrome and writes the
// three hand-in shots into screenshots/:
//   1-board.png    ranked board with the verdict strip and value histogram
//   2-detail.png   the drawer of the top-ranked protocol
//   3-filtered.png the board narrowed to one category
//
// Run after `node main.ts` has produced out/:
//   node shots.mjs        (CHROME_PATH overrides the browser location)

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));
const siteRoot = join(repoRoot, "out");
const shotsDir = join(repoRoot, "screenshots");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

async function main() {
  const server = createServer((req, res) => {
    void (async () => {
      const rel = decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname).replace(/^\/+/, "");
      const target = join(siteRoot, rel === "" ? "dashboard/index.html" : rel);
      if (!target.startsWith(siteRoot) || !existsSync(target)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
      res.end(await readFile(target));
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/dashboard/index.html`;

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? "/home/ubuntu/.local/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1 });
    page.on("pageerror", (err) => console.error("pageerror:", err.message));

    const settle = async (ms = 600) => {
      await page.waitForTimeout(ms);
    };
    const scrollToRows = () =>
      page.evaluate(() => window.scrollTo({ top: 760, behavior: "instant" }));

    // Shot 1 — the board itself: headline, stats, histogram, top rows.
    await page.goto(url, { waitUntil: "networkidle" });
    await settle(800);
    await scrollToRows();
    await settle(250);
    await page.screenshot({ path: join(shotsDir, "1-board.png") });

    // Shot 2 — detail drawer of the rank-1 protocol.
    await page.click("tbody tr.row:first-child");
    await page.waitForSelector(".drawer", { timeout: 5000 });
    await page.evaluate(() => {
      const d = document.querySelector(".drawer");
      window.scrollTo({ top: d.getBoundingClientRect().top + window.scrollY - 10, behavior: "instant" });
    });
    await settle(800);
    await page.screenshot({ path: join(shotsDir, "2-detail.png") });

    // Shot 3 — filtered board on a well-populated category.
    await page.goto(url, { waitUntil: "networkidle" });
    await page.selectOption('select[aria-label="Category"]', "Risk Curators");
    await settle(500);
    await scrollToRows();
    await settle(250);
    await page.screenshot({ path: join(shotsDir, "3-filtered.png") });

    // Shot 4 — the Method & validation view: blind rounds, ablations, odds tests.
    await page.click('button[data-view="method"]');
    await settle(700);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await settle(300);
    await page.screenshot({ path: join(shotsDir, "4-method.png") });
  } finally {
    await browser.close();
    server.close();
  }
  console.log("screenshots written to", shotsDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
