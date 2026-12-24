import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE people (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
    default_type TEXT    NOT NULL DEFAULT 'member' CHECK (default_type IN ('member', 'extra')),
    archived     INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE months (
    month               TEXT    PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
    pricing_mode        TEXT    NOT NULL DEFAULT 'fixed' CHECK (pricing_mode IN ('fixed', 'total')),
    member_fee_cents    INTEGER NOT NULL DEFAULT 0 CHECK (member_fee_cents >= 0),
    total_cents         INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
    session_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (session_price_cents >= 0),
    created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE entries (
    month          TEXT    NOT NULL REFERENCES months(month) ON DELETE CASCADE,
    person_id      INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    type           TEXT    NOT NULL CHECK (type IN ('member', 'extra')),
    sessions       INTEGER NOT NULL DEFAULT 0 CHECK (sessions >= 0),
    override_cents INTEGER CHECK (override_cents IS NULL OR override_cents >= 0),
    paid           INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
    paid_at        TEXT,
    PRIMARY KEY (month, person_id)
  );
  CREATE INDEX entries_person ON entries(person_id);
  `,
  // 2: optional phone number (international digits, no "+") for WhatsApp messages
  `ALTER TABLE people ADD COLUMN phone TEXT CHECK (phone IS NULL OR phone GLOB '[1-9]*')`,
  // 3: a private note per person per month ("paga para a semana")
  `ALTER TABLE entries ADD COLUMN note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200)`,
];

export function openDatabase(file: string): DB {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

export function transaction<T>(db: DB, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
