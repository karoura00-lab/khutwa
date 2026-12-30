// Local run: PGlite over a socket + the real API handlers + the real frontend.
// Dev harness only; production runs on Vercel with Neon.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3200;

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5433, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5433/postgres';
process.env.ADMIN_PASSWORD = 'khu-test-admin';

const { ensureSchema, q, one } = await import(path.join(ROOT, 'lib/db.js'));
await ensureSchema();

function hashPassword(password, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));
}
const salt = crypto.randomBytes(16).toString('hex');
const pw = `${salt}:${await hashPassword('demo1234', salt)}`;
await q('DELETE FROM users WHERE email = $1', ['demo@khutwa.app']);
const user = await one(
  'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
  ['demo@khutwa.app', 'فاطمة', pw]);
for (let d = 8; d >= 0; d--) {
  for (let i = 0; i < 6; i++) {
    await q(
      `INSERT INTO attempts (user_id, item_key, skill, correct, response, latency_ms, created_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() - ($7 || ' days')::interval)`,
      [user.id, 'hello', ['listen', 'read', 'speak', 'use'][i % 4], Math.random() < 0.7, 'x', 2200, String(d)]);
  }
}
console.log('seeded');

const handler = (await import(path.join(ROOT, 'api/[...path].js'))).default;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

const web = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  if (file === '/admin') file = '/admin.html';
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.statusCode = 404; res.end('not found'); return;
  }
  res.setHeader('Content-Type', MIME[path.extname(full)] || 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => web.listen(PORT, '127.0.0.1', r));
console.log('web on', PORT);

const puppeteer = (await import('puppeteer-core')).default;
const OUT = '/downloads/khutwa';
fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=2'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
const sfxHits = [];
page.on('request', (r) => { if (r.url().includes('/sfx/')) sfxHits.push(r.url().split('/sfx/')[1]); });

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
await wait(500);
await page.type('#email', 'demo@khutwa.app');
await page.type('#password', 'demo1234');
await page.click('form button[type=submit]');
await page.waitForFunction(() => location.hash.includes('learn'), { timeout: 15000 });
await wait(1200);
console.log('LEARN', (await page.evaluate(() => document.body.innerText.slice(0, 260).replace(/\n+/g, ' | '))));
console.log('PLUS_CARD', await page.$eval('#plusLine', (el) => el.textContent).catch(() => 'MISSING'));
await page.screenshot({ path: `${OUT}/01-learn.png` });

// session: one answer, check sound element + feedback
await page.evaluate(() => { location.hash = '#/session'; });
await page.waitForSelector('.choice, #mic', { timeout: 15000 });
await wait(900);
await page.screenshot({ path: `${OUT}/02-session.png` });
const sfxBtn = await page.$('[data-sfx]');
console.log('SFX_BUTTON', !!sfxBtn);

// answer a question so the answer sound fires
const choice = await page.$('.choice');
if (choice) {
  await choice.click();
  await wait(1500);
  console.log('FEEDBACK', await page.$eval('#fb', (el) => el.textContent).catch(() => 'MISSING'));
  await page.screenshot({ path: `${OUT}/06-answer.png` });
}
// mute toggle persists
await page.evaluate(() => { const b = document.querySelector('[data-sfx]'); if (b) b.click(); });
await wait(300);
console.log('MUTE_STATE', await page.evaluate(() => localStorage.getItem('khu_sfx')));
await page.evaluate(() => { const b = document.querySelector('[data-sfx]'); if (b) b.click(); });
await wait(300);
console.log('SFX_HITS', JSON.stringify([...new Set(sfxHits)]));

// plus page
await page.evaluate(() => { location.hash = '#/plus'; });
await wait(1200);
console.log('PLUS_PAGE', (await page.evaluate(() => document.body.innerText.slice(0, 300).replace(/\n+/g, ' | '))));
await page.screenshot({ path: `${OUT}/03-plus.png` });

// report while free -> upsell sheet
await page.evaluate(() => { location.hash = '#/report'; });
await wait(1600);
console.log('UPSELL', (await page.$eval('#upsell', (el) => el.innerText.replace(/\n+/g, ' | ')).catch(() => 'MISSING')));
await page.screenshot({ path: `${OUT}/04-upsell.png` });

// admin
await page.goto(`http://127.0.0.1:${PORT}/admin`, { waitUntil: 'networkidle2' });
await wait(600);
const adminUser = await page.evaluate(() => document.querySelector('input[type=password]')?.id || null);
console.log('ADMIN_FIELD', adminUser);
await page.type('input[type=password]', 'khu-test-admin');
await page.click('button[type=submit]');
await wait(1400);
console.log('ADMIN', (await page.evaluate(() => document.body.innerText.slice(0, 200).replace(/\n+/g, ' | '))));
await page.screenshot({ path: `${OUT}/05-admin.png` });

console.log('PAGE_ERRORS', JSON.stringify(errs.slice(0, 5)));
await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
