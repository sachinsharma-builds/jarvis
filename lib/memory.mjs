import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { CONFIG } from './config.mjs';

// Use the configured DB path (JARVIS_DB or ~/.jarvis/jarvis.db)
mkdirSync(dirname(CONFIG.dbPath), { recursive: true });
const db = new DatabaseSync(CONFIG.dbPath);
db.exec(`CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  ts TEXT NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`);

// Clean up duplicates left by the old buggy upsert (keep the newest row per key)
db.exec(`DELETE FROM facts WHERE id NOT IN (SELECT MAX(id) FROM facts GROUP BY key)`);

export function rememberFact(key, value) {
  // UPDATE first; only INSERT if the key is new (works without a UNIQUE index)
  const now = new Date().toISOString();
  const res = db.prepare('UPDATE facts SET value = ?, updated_at = ? WHERE key = ?').run(value, now, key);
  if (res.changes === 0) {
    db.prepare('INSERT INTO facts (key, value, updated_at) VALUES (?, ?, ?)').run(key, value, now);
  }
}

export function getFacts() {
  return db.prepare('SELECT key, value FROM facts ORDER BY updated_at DESC').all();
}

export function forgetFact(key) {
  const res = db.prepare('DELETE FROM facts WHERE key = ?').run(key);
  return res.changes; // how many rows were deleted
}

export function searchMessages(query, limit = 5) {
  return db.prepare(
    'SELECT role, content, ts FROM messages WHERE content LIKE ? ORDER BY id DESC LIMIT ?'
  ).all(`%${query}%`, limit);
}

export function addMessage(role, content) {
  db.prepare('INSERT INTO messages (role, content, ts) VALUES (?, ?, ?)')
    .run(role, content, new Date().toISOString());
}

export function getRecentMessages(n = 12) {
  return db.prepare('SELECT role, content FROM messages ORDER BY id DESC LIMIT ?').all(n).reverse();
}
