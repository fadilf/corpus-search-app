import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { sitePath } from "./paths";

/** The app's own writable SQLite file (users, conversations, usage), separate from the read-only corpus database. */
export const appDbPath = () => sitePath(process.env.APP_DB || "data/app.db");

let db: Database.Database | null = null;
export function appDb() {
  if (!db) {
    const file = appDbPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    db = new Database(file);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.exec(`
      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,               -- users.id; before accounts existed, an email address
        title TEXT NOT NULL,
        messages TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chats_owner ON chats(owner, updated_at DESC);
      CREATE TABLE IF NOT EXISTS turns (owner TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS turns_owner ON turns(owner, at);
      CREATE INDEX IF NOT EXISTS turns_at ON turns(at);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE,                 -- lower case; only ever one that is verified or was entered by an admin
        name TEXT,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
        invited INTEGER NOT NULL,          -- 1: added by an admin. 0: let in by a sign-up rule, which must still hold
        password TEXT,                     -- scrypt hash
        sessions INTEGER NOT NULL DEFAULT 1, -- raised to end all sessions
        disabled INTEGER NOT NULL DEFAULT 0,
        daily_limit INTEGER,               -- NULL: the site's default
        created_at INTEGER NOT NULL,
        last_login INTEGER
      );
      -- Accounts at GitHub, Google or an OpenID Connect provider that sign a user in.
      CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, subject TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (provider, subject)
      );
      CREATE INDEX IF NOT EXISTS identities_user ON identities(user_id);
      -- Invite and password-reset links: at most one per user. Only a hash of the token is kept.
      CREATE TABLE IF NOT EXISTS links (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS attempts_key ON attempts(key, at);
    `);
  }
  return db;
}
