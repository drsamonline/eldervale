/**
 * End-to-end smoke test.
 *
 * Serves the built game and drives it in headless Chrome through the whole
 * player journey: boot, start, fight, save, reload, continue. Exits non-zero on
 * the first failure so CI catches a broken build before it reaches Pages.
 *
 *   node tests/e2e/smoke.mjs
 *
 * Chrome is located from CHROME_PATH, then the usual Linux paths. The game is
 * served from `play/`, so run `npm run build` first.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const PLAY = path.join(ROOT, 'play');
const PORT = 4517;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/local/bin/chromium',
].filter(Boolean);

const chrome = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!chrome) {
  console.error('e2e: no Chrome binary found. Set CHROME_PATH.');
  process.exit(1);
}
if (!fs.existsSync(path.join(PLAY, 'index.html'))) {
  console.error('e2e: play/index.html is missing — run `npm run build` first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
};

// The build uses base `/eldervale/play/`, so the harness serves that exact
// prefix — the same absolute asset URLs the live site uses.
const BASE = '/eldervale/play/';

const server = http.createServer((req, res) => {
  const requested = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const url = requested.startsWith(BASE) ? requested.slice(BASE.length - 1) : requested;
  let file = path.join(PLAY, url);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const checks = [];
const fail = (name, detail) => {
  console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  process.exitCode = 1;
};
const pass = (name, detail) => {
  console.log(`ok    ${name}${detail ? ` — ${detail}` : ''}`);
  checks.push(name);
};

await new Promise((resolve) => server.listen(PORT, resolve));

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  protocolTimeout: 120_000,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--no-proxy-server',
    '--proxy-server=direct://',
    '--proxy-bypass-list=*',
    '--window-size=480,270',
  ],
});

try {
  const page = await browser.newPage();
  page.setDefaultTimeout(120_000);
  await page.setViewport({ width: 480, height: 270 });

  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.goto(`http://localhost:${PORT}${BASE}?quality=low&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.getElementById('loading')?.classList.contains('hidden') === true,
    { timeout: 120_000, polling: 500 },
  );
  pass('boots');

  // New Game -> slot picker -> Start
  await page.evaluate(() => document.getElementById('btn-new').click());
  const pickerOnTop = await page.evaluate(() => {
    const panel = document.querySelector('#slots .panel');
    if (!panel) return false;
    const rect = panel.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 20);
    return document.getElementById('slots').contains(top);
  });
  if (!pickerOnTop) fail('slot picker is clickable', 'a panel is covering it');
  else pass('slot picker is clickable');

  await page.evaluate(() => document.querySelectorAll('#slots-list .slot-row button')[0].click());
  await page.waitForFunction(
    () => window.__eldervale?.game?.state === 'playing',
    { timeout: 60_000, polling: 300 },
  );
  pass('starts a new game');

  const started = await page.evaluate(() => {
    const g = window.__eldervale.game;
    return { enemies: g.enemies.length, npcs: g.npcs.length, hp: g.player?.hp ?? 0 };
  });
  if (started.enemies < 5 || started.npcs < 3) fail('world populated', JSON.stringify(started));
  else pass('world populated', `${started.enemies} enemies, ${started.npcs} NPCs`);

  // Combat: kill an enemy and collect the drop
  const killed = await page.evaluate(() => {
    const g = window.__eldervale.game;
    const enemy = g.enemies.find((e) => !e.isDead && e.type === 'goblin');
    if (!enemy) return null;
    const before = g.inventory.countOf('goblin_ear');
    enemy.takeDamage(999, enemy.position.x + 1, enemy.position.z, 2);
    g.fixedUpdate(1 / 60);
    return { before, after: g.inventory.countOf('goblin_ear'), dead: enemy.isDead };
  });
  if (!killed || !killed.dead) fail('kill an enemy', JSON.stringify(killed));
  else pass('kill an enemy', `ears ${killed.before} -> ${killed.after}`);

  // Save, reload the page, continue
  const before = await page.evaluate(() => {
    const g = window.__eldervale.game;
    g.player.hp = 63;
    g.save();
    return {
      hp: g.player.hp,
      ears: g.inventory.countOf('goblin_ear'),
      x: Math.round(g.player.position.x),
      z: Math.round(g.player.position.z),
      slot: g.activeSlot,
    };
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.getElementById('loading')?.classList.contains('hidden') === true,
    { timeout: 120_000, polling: 500 },
  );
  await page.evaluate(() => document.getElementById('btn-continue').click());
  await page.evaluate(() => document.querySelectorAll('#slots-list .slot-row button')[0].click());
  await page.waitForFunction(
    () => window.__eldervale?.game?.state === 'playing',
    { timeout: 60_000, polling: 300 },
  );

  const after = await page.evaluate(() => {
    const g = window.__eldervale.game;
    return {
      hp: g.player.hp,
      ears: g.inventory.countOf('goblin_ear'),
      x: Math.round(g.player.position.x),
      z: Math.round(g.player.position.z),
    };
  });
  const restored =
    after.hp === before.hp &&
    after.ears === before.ears &&
    Math.abs(after.x - before.x) <= 2 &&
    Math.abs(after.z - before.z) <= 2;
  if (!restored) fail('save survives a reload', `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
  else pass('save survives a reload', `hp ${after.hp}, ears ${after.ears}`);

  if (errors.length > 0) fail('console clean', errors.slice(0, 3).join(' | '));
  else pass('console clean');
} catch (error) {
  fail('e2e run', error instanceof Error ? error.message : String(error));
} finally {
  await browser.close().catch(() => undefined);
  server.close();
}

console.log(`\n${checks.length} checks passed${process.exitCode ? ', with failures' : ''}`);
process.exit(process.exitCode ?? 0);
