#!/usr/bin/env python3
"""Export DICE RPG SQLite account/friend data as SQL for Cloudflare D1.

Usage:
  python scripts/export_sqlite_to_d1.py /path/to/dice-rpg.sqlite /tmp/dice-rpg-import.sql

The source DB is opened read-only and copied with SQLite's backup API first so
WAL-backed databases are exported consistently. Password hashes are preserved.
"""
import sqlite3
import sys
from pathlib import Path

def sql_value(value):
    if value is None:
        return "NULL"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"

def main():
    if len(sys.argv) != 3:
        raise SystemExit("Usage: export_sqlite_to_d1.py SOURCE.sqlite OUTPUT.sql")
    source, output = map(Path, sys.argv[1:])
    if not source.is_file():
        raise SystemExit(f"SQLite source not found: {source}")

    src = sqlite3.connect(f"file:{source.resolve()}?mode=ro", uri=True)
    snapshot = sqlite3.connect(":memory:")
    try:
        src.backup(snapshot)
    finally:
        src.close()

    tables = [
        ("users", "id,password_hash,display_name,created_at", "id"),
        ("friend_codes", "code,user_id,expires_at", "code"),
        ("friendships", "user_low,user_high,created_at", "user_low,user_high"),
        ("friend_messages", "id,user_low,user_high,sender_id,body,created_at", "id"),
    ]
    lines = [
        "-- DICE RPG SQLite export. Review counts before importing.",
        "PRAGMA foreign_keys=OFF;",
        "BEGIN TRANSACTION;",
    ]
    for table, columns, _key in tables:
        names = [part.strip() for part in columns.split(",")]
        try:
            rows = snapshot.execute(f"SELECT {columns} FROM {table}").fetchall()
        except sqlite3.OperationalError:
            rows = []
        lines.append(f"-- {table}: {len(rows)} rows")
        for row in rows:
            values = ",".join(sql_value(value) for value in row)
            lines.append(f"INSERT INTO {table} ({columns}) VALUES ({values});")
    lines += ["COMMIT;", "PRAGMA foreign_keys=ON;", ""]
    output.write_text("\n".join(lines), encoding="utf-8")
    for table, _columns, _key in tables:
        try:
            count = snapshot.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        except sqlite3.OperationalError:
            count = 0
        print(f"{table}: {count}")
    print(f"SQL export written to: {output}")

if __name__ == "__main__":
    main()
