// Database access for خطوة. One pool per lambda instance, schema created once.
import postgres from 'postgres';

let client = null;

export function db() {
  if (client) return client;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  client = postgres(url, {
    max: 3,
    idle_timeout: 20,
    prepare: false, // Neon pooled connections use transaction mode
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require',
    onnotice: () => {},
  });
  return client;
}

export async function q(text, params = []) {
  return db().unsafe(text, params);
}

export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}

let migrated = false;
export async function ensureSchema() {
  if (migrated) return;
  await q(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS issued (
      id TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_key TEXT NOT NULL,
      skill TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      answered BOOLEAN NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_key TEXT NOT NULL,
      skill TEXT NOT NULL,
      correct BOOLEAN NOT NULL,
      response TEXT,
      latency_ms INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS mastery (
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_key TEXT NOT NULL,
      skill TEXT NOT NULL,
      strength REAL NOT NULL DEFAULT 0,
      attempts INT NOT NULL DEFAULT 0,
      correct INT NOT NULL DEFAULT 0,
      last_seen TIMESTAMPTZ,
      next_due TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, item_key, skill)
    );
    CREATE TABLE IF NOT EXISTS learning_sessions (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      ended_at TIMESTAMPTZ,
      total INT NOT NULL DEFAULT 0,
      correct INT NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS attempts_user_time ON attempts(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS mastery_due ON mastery(user_id, next_due);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_since TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_until TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS plus_requests (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      amount INT NOT NULL,
      reference TEXT,
      receipt TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      duration TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_name TEXT;
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_phone TEXT;
    CREATE INDEX IF NOT EXISTS plus_requests_status ON plus_requests(status, created_at DESC);
  `);
    await q(`
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;
  `);

  migrated = true;
}
