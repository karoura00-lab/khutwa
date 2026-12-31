// خطوة API — one serverless router. Sessions in Postgres, every row scoped to
// the signed-in user, and the learning engine decides what comes next.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { googleConfigured, authUrl, exchangeCode, redirectUri, GOOGLE_STATE_COOKIE } from '../lib/google.js';
import {
  LESSONS, SKILLS, chooseNext, buildQuestion, itemByKey, updateStrength,
  speechMatches, canDoStatements,
} from '../lib/engine.js';
import { adminConfigured, checkPassword, isAdmin, adminCookieValue, ADMIN_COOKIE, COOKIE_ATTRS } from '../lib/admin.js';
import { PLUS_DEFAULTS, PLUS_FEATURES, DURATIONS, premiumActive, plusConfig } from '../lib/plus.js';

const COOKIE = 'khu_session';
const MAX_AGE = 60 * 60 * 24 * 30;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
const fail = (res, status, message, field) => json(res, status, { error: message, field: field || null });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 30000) reject(new Error('too large')); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function cookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
  });
}
function safeEqual(a, b) {
  const ab = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function currentUser(req) {
  const token = cookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  return one(
    `SELECT u.id, u.email, u.name, u.premium, u.premium_until FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

async function lessonProgress(userId, premium = false) {
  const rows = await q('SELECT item_key, skill, strength::float, attempts FROM mastery WHERE user_id = $1', [userId]);
  const byItem = new Map();
  rows.forEach((r) => {
    const cur = byItem.get(r.item_key) || { best: 0, attempts: 0 };
    byItem.set(r.item_key, { best: Math.max(cur.best, r.strength), attempts: cur.attempts + r.attempts });
  });

  const lessons = LESSONS.map((l, idx) => {
    const done = l.items.filter((it) => {
      const m = byItem.get(it.key);
      return m && m.best >= 0.65 && m.attempts >= 2;
    }).length;
    return { id: l.id, title: l.title, goal: l.goal, done, total: l.items.length };
  });

  // a lesson unlocks when the one before it is mostly done (4 of 6)
  let unlocked = [1];
  lessons.forEach((l, i) => {
    if (i === 0) return;
    const prev = lessons[i - 1];
    if (prev.done >= Math.ceil(prev.total * 0.66)) unlocked.push(l.id);
  });
  lessons.forEach((l) => {
    l.unlocked = unlocked.includes(l.id);
    l.plusLocked = !premium && l.id > PLUS_DEFAULTS.freeLessons;
  });
  if (!premium) unlocked = unlocked.filter((id) => id <= PLUS_DEFAULTS.freeLessons);
  return { lessons, unlocked, canDo: canDoStatements(rows) };
}

async function sessionState(userId, premium = false) {
  const { lessons, unlocked, canDo } = await lessonProgress(userId, premium);
  const totals = await one(
    `SELECT COUNT(*)::int AS attempts, COUNT(*) FILTER (WHERE correct)::int AS ok
       FROM attempts WHERE user_id = $1`, [userId]);
  const days = await q(
    `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day
       FROM attempts WHERE user_id = $1 AND created_at > now() - interval '60 days'
      GROUP BY 1 ORDER BY 1 DESC`, [userId]);
  const set = new Set(days.map((d) => d.day));
  let streak = 0;
  for (let i = 0; i < 60; i++) {
    const key = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    if (set.has(key)) streak++;
    else if (i > 0) break;
  }
  return {
    lessons, canDo, streak,
    totals: { attempts: totals?.attempts || 0, correct: totals?.ok || 0 },
    skills: SKILLS,
  };
}

export default async function handler(req, res) {
  const route = String(req.url || '').split('?')[0].replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = req.method || 'GET';
  const url = new URL(req.url || '/', 'http://localhost');

  try {
    await ensureSchema();

    // ------------------------------------------------- دخول موحّد من الـhub
    if (route === 'auth/sso' && method === 'GET') {
      const ssoToken = String(url.searchParams.get('t') || '');
      const nextPath = String(url.searchParams.get('next') || '/');
      if (!ssoToken) return fail(res, 400, 'التوكن ناقص');
      const hub = process.env.HUB_URL || 'https://karoura-apps.vercel.app';
      let info = null;
      try {
        const r = await fetch(`${hub}/api/sso/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: ssoToken }),
        });
        if (r.ok) info = await r.json();
      } catch (e) {}
      if (!info || !info.email) return fail(res, 401, 'اللينك ده مش صالح — ادخل من صفحة الحساب تاني');
      const ssoEmail = String(info.email).toLowerCase();
      let ssoUser = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [ssoEmail]);
      if (!ssoUser) {
        ssoUser = await one(
          `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,NULL)
           ON CONFLICT (email) DO UPDATE SET name = users.name
           RETURNING id, email, name`,
          [ssoEmail, String(info.name || ssoEmail.split('@')[0]).slice(0, 80)]
        );
      }
      const ssoSession = crypto.randomBytes(32).toString('hex');
      const ssoExpires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(ssoSession), ssoUser.id, ssoExpires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${ssoSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
      res.statusCode = 302;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', safeNext);
      return res.end();
    }


    // ------------------------------------------------- الدخول بحساب جوجل
    if (route === 'auth/google/start' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      const state = crypto.randomBytes(16).toString('hex');
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${GOOGLE_STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
      res.statusCode = 302;
      res.setHeader('Location', authUrl(redirectUri(req), state));
      return res.end();
    }

    if (route === 'auth/google/callback' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      if (url.searchParams.get('error')) {
        res.statusCode = 302;
        res.setHeader('Location', '/?google=cancelled');
        return res.end();
      }
      const state = String(url.searchParams.get('state') || '');
      const saved = cookies(req.headers.cookie)[GOOGLE_STATE_COOKIE] || '';
      if (!state || state !== saved) return fail(res, 400, 'الطلب ده انتهت صلاحيته، جرّب تدخل تاني');
      const code = String(url.searchParams.get('code') || '');
      if (!code) return fail(res, 400, 'جوجل مارجّعش كود');
      let info;
      try {
        info = await exchangeCode(code, redirectUri(req));
      } catch {
        return fail(res, 502, 'جوجل مردّش، جرّب تاني');
      }
      if (!info.sub || !info.email || !info.emailVerified) return fail(res, 400, 'الإيميل ده مش متأكد عند جوجل');
      let user = await one('SELECT id, email, name FROM users WHERE google_sub = $1', [info.sub]);
      if (!user) {
        const byEmail = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [info.email]);
        if (byEmail) {
          await q('UPDATE users SET google_sub = $1 WHERE id = $2', [info.sub, byEmail.id]);
          user = byEmail;
        } else {
          user = await one(
            `INSERT INTO users (email, name, password_hash, google_sub) VALUES ($1,$2,NULL,$3)
             ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub
             RETURNING id, email, name`,
            [info.email, info.name || info.email.split('@')[0], info.sub]
          );
        }
      }
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', [
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`,
        `${GOOGLE_STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      ]);
      res.statusCode = 302;
      res.setHeader('Location', '/#/learn');
      return res.end();
    }


    // ------------------------------------------------------------------ أدمن
    if (route === 'admin/login' && method === 'POST') {
      const b = await readBody(req);
      if (!adminConfigured()) return fail(res, 503, 'صفحة الأدمن مش مظبوطة');
      if (!checkPassword(b.password)) return fail(res, 401, 'الباسورد غلط');
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${adminCookieValue()}; ${COOKIE_ATTRS}`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/users' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const rows = await q(
        `SELECT u.id, u.email, u.name, u.created_at, u.premium, u.premium_until,
                (SELECT COUNT(*)::int FROM attempts a WHERE a.user_id = u.id) AS attempts
           FROM users u ORDER BY u.created_at DESC LIMIT 500`);
      return json(res, 200, {
        totals: {
          users: rows.length,
          premium: rows.filter((r) => premiumActive(r)).length,
          attempts: rows.reduce((a, r) => a + r.attempts, 0),
        },
        users: rows.map((r) => ({
          id: Number(r.id), email: r.email, name: r.name, created_at: r.created_at,
          attempts: r.attempts, premium: premiumActive(r), premiumUntil: r.premium_until,
        })),
      });
    }

    if (route === 'admin/plus' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const status = ['pending', 'active', 'rejected', 'all'].includes(String(url.searchParams.get('status')))
        ? String(url.searchParams.get('status')) : 'pending';
      const rows = await q(
        `SELECT p.id, p.email, p.amount, p.reference, p.receipt IS NOT NULL AS has_receipt, p.status,
                p.sender_name, p.sender_phone,
                p.duration, p.created_at, p.decided_at, u.premium, u.premium_until
           FROM plus_requests p JOIN users u ON u.id = p.user_id
          ${status === 'all' ? '' : 'WHERE p.status = $1'}
          ORDER BY p.created_at DESC LIMIT 200`, status === 'all' ? [] : [status]);
      const counts = await q(`SELECT status, COUNT(*)::int AS n FROM plus_requests GROUP BY status`);
      return json(res, 200, {
        status,
        counts: counts.reduce((a, r) => ({ ...a, [r.status]: r.n }), {}),
        requests: rows.map((r) => ({
          id: Number(r.id), email: r.email, amount: Number(r.amount),
          reference: r.reference, hasReceipt: !!r.has_receipt, status: r.status,
          senderName: r.sender_name, senderPhone: r.sender_phone,
          duration: r.duration, createdAt: r.created_at, decidedAt: r.decided_at,
          premium: premiumActive(r), premiumUntil: r.premium_until,
        })),
      });
    }

    if (route === 'admin/plus/receipt' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const row = await one('SELECT receipt FROM plus_requests WHERE id = $1', [Number(url.searchParams.get('id'))]);
      if (!row || !row.receipt) return fail(res, 404, 'مفيش صورة');
      const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(row.receipt);
      if (!m) return fail(res, 404, 'صورة غير صالحة');
      res.statusCode = 200;
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(Buffer.from(m[2], 'base64'));
    }

    if (route === 'admin/plus/decide' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const id = Number(b.id);
      const action = b.action === 'activate' ? 'activate' : b.action === 'reject' ? 'reject' : null;
      if (!id || !action) return fail(res, 400, 'طلب غير مكتمل');
      const duration = Object.prototype.hasOwnProperty.call(DURATIONS, String(b.duration)) ? String(b.duration) : 'month';
      const row = await one('SELECT id, user_id FROM plus_requests WHERE id = $1', [id]);
      if (!row) return fail(res, 404, 'الطلب مش موجود');
      if (action === 'activate') {
        const interval = DURATIONS[duration];
        if (interval) {
          await q(`UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()),
                    premium_until = GREATEST(COALESCE(premium_until, now()), now()) + interval '${interval}'
                    WHERE id = $1`, [row.user_id]);
        } else {
          await q(`UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()), premium_until = NULL WHERE id = $1`, [row.user_id]);
        }
        await q(`UPDATE plus_requests SET status = 'active', duration = $2, decided_at = now() WHERE id = $1`, [id, duration]);
      } else {
        await q(`UPDATE plus_requests SET status = 'rejected', decided_at = now() WHERE id = $1`, [id]);
      }
      const u2 = await one('SELECT premium, premium_until FROM users WHERE id = $1', [row.user_id]);
      return json(res, 200, { ok: true, id, status: action === 'activate' ? 'active' : 'rejected', premium: premiumActive(u2), premiumUntil: u2.premium_until });
    }

    if (route === 'admin/settings' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      return json(res, 200, { plus: await plusConfig(q) });
    }

    if (route === 'admin/settings' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const price = Number(b.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000) return fail(res, 400, 'السعر مش منطقي');
      const payUrl = String(b.payUrl || '').trim();
      if (payUrl && !/^https?:\/\//.test(payUrl)) return fail(res, 400, 'لينك الدفع لازم يبدأ بـ http');
      await q(`INSERT INTO app_settings (key, value) VALUES ('plus_price', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(Math.round(price))]);
      if (payUrl) await q(`INSERT INTO app_settings (key, value) VALUES ('plus_pay_url', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [payUrl]);
      return json(res, 200, { ok: true, plus: await plusConfig(q) });
    }

    if (route === 'signup' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const name = String(b.name || '').trim();
      const password = String(b.password || '');
      if (!EMAIL_RE.test(email)) return fail(res, 400, 'اكتب إيميل صحيح', 'email');
      if (name.length < 2) return fail(res, 400, 'اكتب اسمك', 'name');
      if (password.length < 8) return fail(res, 400, 'الباسورد لازم ٨ حروف على الأقل', 'password');
      if (await one('SELECT id FROM users WHERE email = $1', [email])) {
        return fail(res, 409, 'الإيميل ده متسجل قبل كده', 'email');
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const user = await one(
        'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name',
        [email, name, `${salt}:${await hashPassword(password, salt)}`]);
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 201, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'signin' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const user = await one('SELECT id, email, name, password_hash FROM users WHERE email = $1', [email]);
      if (!user) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      if (!user.password_hash) return fail(res, 401, 'الإيميل ده متسجل بجوجل — ادخل بجوجل');
      const [salt, stored] = String(user.password_hash).split(':');
      if (!safeEqual(await hashPassword(String(b.password || ''), salt), stored)) {
        return fail(res, 401, 'الإيميل أو الباسورد غلط');
      }
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    const user = await currentUser(req);

    if (route === 'signout' && method === 'POST') {
      const token = cookies(req.headers.cookie)[COOKIE];
      if (token) await q('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }
    if (!user) return fail(res, 401, 'لازم تسجل الدخول الأول');

    if (route === 'me' && method === 'GET') {
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    // ------------------------------------------------------------------ بلس
    if (route === 'plus/state' && method === 'GET') {
      const cfg = await plusConfig(q);
      const premium = premiumActive(user);
      const last = await one(`SELECT status, created_at FROM plus_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
      const today = await one(
        `SELECT COUNT(*)::int AS n FROM attempts
          WHERE user_id = $1 AND created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')`, [user.id]);
      return json(res, 200, {
        premium, premiumUntil: user.premium_until, price: cfg.price, payUrl: cfg.payUrl, payHandle: cfg.payHandle,
        features: PLUS_FEATURES, freeLessons: cfg.freeLessons, freeAnswersPerDay: cfg.freeAnswersPerDay,
        answersToday: today.n, answersLeft: premium ? null : Math.max(0, cfg.freeAnswersPerDay - today.n),
        lastRequest: last ? { status: last.status, createdAt: last.created_at } : null,
      });
    }

    if (route === 'plus/request' && method === 'POST') {
      const b = await readBody(req);
      if (premiumActive(user)) return fail(res, 409, 'حسابك بلس بالفعل');
      const reference = String(b.reference || '').trim().slice(0, 60) || null;
      const senderName = String(b.senderName || '').trim().slice(0, 80);
      const senderPhone = String(b.senderPhone || '').replace(/[^0-9+]/g, '').slice(0, 20);
      if (senderName.length < 3) return fail(res, 400, 'اكتب الاسم اللي حوّلت بيه', 'senderName');
      if (senderPhone.replace(/\D/g, '').length < 8) return fail(res, 400, 'اكتب رقم الموبايل اللي حوّلت منه', 'senderPhone');
      const receipt = typeof b.receipt === 'string' && /^data:image\/(png|jpe?g|webp);base64,/.test(b.receipt) && b.receipt.length < 1500000 ? b.receipt : null;
      if (!reference && !receipt) return fail(res, 400, 'اكتب رقم عملية التحويل أو ارفع صورة الإيصال');
      const open = await one(`SELECT id FROM plus_requests WHERE user_id = $1 AND status = 'pending'`, [user.id]);
      if (open) return fail(res, 409, 'عندك طلب مستني المراجعة، مش محتاج تبعت تاني');
      const cfg = await plusConfig(q);
      const row = await one(
        `INSERT INTO plus_requests (user_id, email, amount, reference, receipt, sender_name, sender_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, status, created_at`, [user.id, user.email, cfg.price, reference, receipt, senderName, senderPhone]);
      return json(res, 201, { request: { id: Number(row.id), status: row.status, createdAt: row.created_at } });
    }

    if (route === 'state' && method === 'GET') {
      return json(res, 200, await sessionState(user.id, premiumActive(user)));
    }

    if (route === 'next' && method === 'POST') {
      const premium = premiumActive(user);
      if (!premium) {
        const cfg = await plusConfig(q);
        const today = await one(
          `SELECT COUNT(*)::int AS n FROM attempts
            WHERE user_id = $1 AND created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')`, [user.id]);
        if (today.n >= cfg.freeAnswersPerDay) {
          return json(res, 402, { error: 'خلصت إجاباتك المجانية النهاردة', field: null, plus: true,
            reason: 'limit', used: today.n, limit: cfg.freeAnswersPerDay });
        }
      }
      const state = await lessonProgress(user.id, premium);
      const rows = await q(
        'SELECT item_key, skill, strength::float, next_due FROM mastery WHERE user_id = $1', [user.id]);
      const next = chooseNext(rows, state.unlocked);
      const question = buildQuestion(next.key, next.skill);
      const itemId = crypto.randomUUID();
      const answer = next.skill === 'use' ? question.answer : next.key;
      await q(
        `INSERT INTO issued (id, user_id, item_key, skill, answer) VALUES ($1,$2,$3,$4,$5)`,
        [itemId, user.id, next.key, next.skill, answer]);
      return json(res, 200, {
        item: {
          id: itemId, skill: next.skill, ...question,
          // never ship the answer for "use": the client gets choices only
          answer: undefined,
        },
      });
    }

    if (route === 'answer' && method === 'POST') {
      const premium = premiumActive(user);
      if (!premium) {
        const cfg = await plusConfig(q);
        const today = await one(
          `SELECT COUNT(*)::int AS n FROM attempts
            WHERE user_id = $1 AND created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')`, [user.id]);
        if (today.n >= cfg.freeAnswersPerDay) {
          return json(res, 402, { error: 'خلصت إجاباتك المجانية النهاردة', field: null, plus: true,
            reason: 'limit', used: today.n, limit: cfg.freeAnswersPerDay });
        }
      }
      const b = await readBody(req);
      const issued = await one(
        'SELECT id, item_key, skill, answer, answered FROM issued WHERE id = $1 AND user_id = $2',
        [String(b.itemId || ''), user.id]);
      if (!issued) return fail(res, 404, 'السؤال ده مش موجود');
      if (issued.answered) return fail(res, 409, 'السؤال ده اتجاوب خلاص');

      const item = itemByKey(issued.item_key);
      const skill = issued.skill;
      let correct = false;
      let heard = null;

      if (skill === 'speak') {
        heard = String(b.transcript || '').slice(0, 200);
        correct = speechMatches(item.en, heard);
        if (b.selfCheck === true && !heard) correct = true; // learner's own confirmation when the mic is unavailable
      } else {
        correct = String(b.choice || '').trim() === String(issued.answer);
      }

      await q('UPDATE issued SET answered = true WHERE id = $1', [issued.id]);
      await q(
        `INSERT INTO attempts (user_id, item_key, skill, correct, response, latency_ms)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [user.id, issued.item_key, skill, correct,
         skill === 'speak' ? heard : String(b.choice || '').slice(0, 60),
         Number.isFinite(Number(b.latencyMs)) ? Math.min(600000, Math.max(0, Number(b.latencyMs))) : null]);

      const prev = await one(
        'SELECT strength::float FROM mastery WHERE user_id = $1 AND item_key = $2 AND skill = $3',
        [user.id, issued.item_key, skill]);
      const { strength, intervalDays } = updateStrength(prev ? prev.strength : 0, correct);
      await q(
        `INSERT INTO mastery (user_id, item_key, skill, strength, attempts, correct, last_seen, next_due)
         VALUES ($1,$2,$3,$4,1,$5,now(),$6)
         ON CONFLICT (user_id, item_key, skill) DO UPDATE
           SET strength = $4, attempts = mastery.attempts + 1,
               correct = mastery.correct + CASE WHEN $7 THEN 1 ELSE 0 END,
               last_seen = now(), next_due = $6`,
        [user.id, issued.item_key, skill, strength, correct ? 1 : 0,
         new Date(Date.now() + intervalDays * 86400000), correct]);

      // the next question comes back with the verdict, so a round never stalls
      const state = await lessonProgress(user.id, premium);
      const rows = await q('SELECT item_key, skill, strength::float, next_due FROM mastery WHERE user_id = $1', [user.id]);
      const next = chooseNext(rows, state.unlocked);
      const question = buildQuestion(next.key, next.skill);
      const nextId = crypto.randomUUID();
      await q('INSERT INTO issued (id, user_id, item_key, skill, answer) VALUES ($1,$2,$3,$4,$5)',
        [nextId, user.id, next.key, next.skill, next.skill === 'use' ? question.answer : next.key]);

      return json(res, 200, {
        correct,
        skill,
        heard,
        expected: skill === 'speak' ? item.en : itemByKey(issued.item_key).en,
        meaning: item.ar,
        say: item.say,
        strength: Number(strength.toFixed(2)),
        next: { id: nextId, skill: next.skill, ...question, answer: undefined },
      });
    }

    if (route === 'finish' && method === 'POST') {
      const since = new Date(Date.now() - 20 * 60000);
      const agg = await one(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE correct)::int AS ok
           FROM attempts WHERE user_id = $1 AND created_at >= $2`, [user.id, since]);
      const row = await one(
        `INSERT INTO learning_sessions (user_id, ended_at, total, correct)
         VALUES ($1, now(), $2, $3) RETURNING id, total, correct`,
        [user.id, agg?.total || 0, agg?.ok || 0]);
      return json(res, 200, {
        session: { id: Number(row.id), total: row.total, correct: row.correct,
          score: row.total ? Math.round((row.correct / row.total) * 100) : 0 },
      });
    }

    // التقرير التفصيلي — من مميزات بلس
    if (route === 'report' && method === 'GET') {
      if (!premiumActive(user)) return json(res, 402, { error: 'التقرير التفصيلي من مميزات بلس', field: null, plus: true });
      const rows = await q(
        `SELECT item_key, skill, strength::float, attempts, correct, last_seen
           FROM mastery WHERE user_id = $1`, [user.id]);
      const recent = await q(
        `SELECT ended_at, total, correct FROM learning_sessions
          WHERE user_id = $1 ORDER BY ended_at DESC LIMIT 12`, [user.id]);
      const bySkill = {};
      SKILLS.forEach((sk) => { bySkill[sk] = { attempts: 0, correct: 0, strength: 0, items: 0, accuracy: 0 }; });
      const tallies = await q(
        `SELECT skill, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE correct)::int AS ok
           FROM attempts WHERE user_id = $1 GROUP BY skill`, [user.id]);
      tallies.forEach((t) => {
        const b = bySkill[t.skill];
        if (!b) return;
        b.attempts = t.n; b.correct = t.ok;
        b.accuracy = t.n ? Math.round((t.ok / t.n) * 100) : 0;
      });
      rows.forEach((r) => {
        const b = bySkill[r.skill];
        if (!b) return;
        b.strength += r.strength; b.items += 1;
      });
      SKILLS.forEach((sk) => {
        const b = bySkill[sk];
        b.strength = b.items ? Number((b.strength / b.items).toFixed(2)) : 0;
      });
      const weak = rows.filter((r) => r.strength < 0.5).sort((a, b) => a.strength - b.strength)
        .slice(0, 8).map((r) => ({ key: r.item_key, skill: r.skill, strength: r.strength }));
      const strong = rows.filter((r) => r.strength >= 0.8).length;
      return json(res, 200, {
        bySkill, weak, strong, touched: rows.length,
        sessions: recent.map((r) => ({ endedAt: r.ended_at, total: r.total, correct: r.correct,
          score: r.total ? Math.round((r.correct / r.total) * 100) : 0 })),
      });
    }

    if (route === 'progress' && method === 'GET') {
      const state = await sessionState(user.id, premiumActive(user));
      const rows = await q(
        `SELECT item_key, skill, strength::float, attempts, correct, last_seen
           FROM mastery WHERE user_id = $1`, [user.id]);
      const recent = await q(
        `SELECT id, ended_at, total, correct FROM learning_sessions
          WHERE user_id = $1 ORDER BY ended_at DESC LIMIT 8`, [user.id]);
      const bySkill = {};
      SKILLS.forEach((s) => { bySkill[s] = { attempts: 0, correct: 0, avg: 0, n: 0 }; });
      rows.forEach((r) => {
        const b = bySkill[r.skill];
        if (!b) return;
        b.attempts += r.attempts; b.correct += r.correct; b.avg += r.strength; b.n += 1;
      });
      SKILLS.forEach((s) => { bySkill[s].avg = bySkill[s].n ? bySkill[s].avg / bySkill[s].n : 0; });
      return json(res, 200, {
        ...state,
        bySkill,
        words: rows.map((r) => ({
          key: r.item_key, skill: r.skill, strength: r.strength,
          attempts: r.attempts, correct: r.correct, lastSeen: r.last_seen,
        })),
        sessions: recent.map((s) => ({
          id: Number(s.id), endedAt: s.ended_at, total: s.total, correct: s.correct,
          score: s.total ? Math.round((s.correct / s.total) * 100) : 0,
        })),
      });
    }

    return fail(res, 404, 'المسار ده مش موجود');
  } catch (err) {
    const message = err && err.message ? err.message : 'unexpected';
    if (message === 'bad json') return fail(res, 400, 'البيانات مش مقروءة');
    console.error('api error', route, message);
    return fail(res, 500, 'حصل خطأ في السيرفر');
  }
}
