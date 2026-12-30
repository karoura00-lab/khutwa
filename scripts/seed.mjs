// Seed خطوة with a demo learner: two lessons partly mastered, one solid,
// a real streak, and session history, so the app looks alive on first open.
// Usage: DATABASE_URL=postgres://... node scripts/seed.mjs
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { LESSONS, SKILLS, updateStrength } from '../lib/engine.js';

function hashPassword(password, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));
}

const EMAIL = 'demo@khutwa.app';
const PASS = 'demo1234';

export async function seed() {
  await ensureSchema();
  const salt = crypto.randomBytes(16).toString('hex');
  const pw = `${salt}:${await hashPassword(PASS, salt)}`;

  let user = await one('SELECT id FROM users WHERE email = $1', [EMAIL]);
  if (!user) {
    user = await one('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
      [EMAIL, 'فاطمة', pw]);
    console.log('created demo learner');
  } else {
    await q('DELETE FROM attempts WHERE user_id = $1', [user.id]);
    await q('DELETE FROM mastery WHERE user_id = $1', [user.id]);
    await q('DELETE FROM learning_sessions WHERE user_id = $1', [user.id]);
    console.log('reseeded demo learner');
  }

  // lesson 1 solid, lesson 2 half way, lesson 3 just started
  const plan = [
    { lesson: 1, items: 6, level: 0.85 },
    { lesson: 2, items: 4, level: 0.6 },
    { lesson: 3, items: 2, level: 0.4 },
  ];

  for (const p of plan) {
    const lesson = LESSONS.find((l) => l.id === p.lesson);
    for (const item of lesson.items.slice(0, p.items)) {
      for (const skill of SKILLS) {
        if (skill === 'speak' && Math.random() < 0.3) continue;
        let strength = 0, attempts = 0, correct = 0;
        const rounds = 2 + Math.floor(Math.random() * 4);
        for (let i = 0; i < rounds; i++) {
          const right = Math.random() < p.level;
          strength = updateStrength(strength, right).strength;
          attempts++; if (right) correct++;
        }
        const due = new Date(Date.now() + (strength >= 0.7 ? 3 : 0.1) * 86400000);
        await q(
          `INSERT INTO mastery (user_id, item_key, skill, strength, attempts, correct, last_seen, next_due)
           VALUES ($1,$2,$3,$4,$5,$6, now() - ($7 || ' days')::interval, $8)`,
          [user.id, item.key, skill, strength, attempts, correct,
           String(Math.floor(Math.random() * 7) + 1), due]);
      }
    }
  }

  // seven days of attempts, with a couple of gaps, and a session each active day
  for (let d = 8; d >= 0; d--) {
    if (d > 0 && Math.random() < 0.2) continue;
    const total = 9 + Math.floor(Math.random() * 5);
    let correct = 0;
    for (let i = 0; i < total; i++) {
      const right = Math.random() < 0.78;
      if (right) correct++;
      const lesson = LESSONS[Math.floor(Math.random() * 2)];
      const item = lesson.items[Math.floor(Math.random() * lesson.items.length)];
      const skill = SKILLS[Math.floor(Math.random() * SKILLS.length)];
      await q(
        `INSERT INTO attempts (user_id, item_key, skill, correct, response, latency_ms, created_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() - ($7 || ' days')::interval - ($8 || ' minutes')::interval)`,
        [user.id, item.key, skill, right, right ? item.en : 'x',
         1600 + Math.floor(Math.random() * 4200), String(d), String(i * 2)]);
    }
    await q(
      `INSERT INTO learning_sessions (user_id, started_at, ended_at, total, correct)
       VALUES ($1, now() - ($2 || ' days')::interval - interval '8 minutes',
               now() - ($2 || ' days')::interval, $3, $4)`,
      [user.id, String(d), total, correct]);
  }

  console.log('seeded. sign in with', EMAIL, '/', PASS);
}

const runDirectly = process.argv[1] && process.argv[1].endsWith('seed.mjs');
if (runDirectly) {
  seed().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
