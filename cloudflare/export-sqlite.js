#!/usr/bin/env node
'use strict';

// Read-only export of the existing Render SQLite database.
// Usage: node cloudflare/export-sqlite.js /path/to/dice-rpg.sqlite ./dice-rpg-backup.json
// The output contains password hashes and personal chat text: keep it private.

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const source = process.argv[2];
const destination = process.argv[3] || './dice-rpg-backup.json';
if (!source) {
  console.error('Usage: node cloudflare/export-sqlite.js <sqlite-file> [output-json]');
  process.exit(2);
}
if (!fs.existsSync(source)) {
  console.error('SQLite database file not found:', source);
  process.exit(2);
}

const db = new Database(path.resolve(source), { readonly: true, fileMustExist: true });
try {
  const tables = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'"
  ).all().map(row => row.name));
  for (const required of ['users', 'friend_codes', 'friendships', 'friend_messages']) {
    if (!tables.has(required)) throw new Error('Missing expected table: ' + required);
  }

  const backup = {
    format: 'dice-rpg-sqlite-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {},
    data: {}
  };
  for (const table of ['users', 'friend_codes', 'friendships', 'friend_messages']) {
    backup.data[table] = db.prepare('SELECT * FROM "' + table + '"').all();
    backup.counts[table] = backup.data[table].length;
  }

  const temp = path.resolve(destination) + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(backup), { mode: 0o600 });
  fs.renameSync(temp, path.resolve(destination));
  console.log('Export completed:', path.resolve(destination));
  console.log('Row counts:', JSON.stringify(backup.counts));
  console.log('IMPORTANT: this file contains password hashes and private messages. Do not commit or share it.');
} finally {
  db.close();
}
