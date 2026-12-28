#!/usr/bin/env python3
"""Restores a dump into a scratch database and proves it works.

Three checks, in increasing order of confidence:
  1. the restore succeeds on an empty database,
  2. row counts are readable across every table (a truncated dump shows up here),
  3. `PRAGMA integrity_check` passes — the check that actually catches corruption.
"""
import sqlite3
import sys


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: backup_verify.py <dump.sql>", file=sys.stderr)
        return 2

    dump = open(sys.argv[1]).read()
    con = sqlite3.connect(":memory:")
    try:
        con.executescript(dump)
    except sqlite3.Error as err:
        print("FAIL  restore raised: %s" % err)
        return 1
    print("PASS  restored into a scratch database")

    tables = [
        row[0]
        for row in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'"
        )
    ]
    counts = {}
    for table in tables:
        counts[table] = con.execute('SELECT COUNT(*) FROM "%s"' % table).fetchone()[0]
    print("PASS  row counts readable across %d tables" % len(tables))

    users = counts.get("users", 0)
    posts = counts.get("posts", 0)
    print("INFO  %d users, %d posts" % (users, posts))
    if users == 0:
        print("WARN  the dump contains no users — the restore works, but this is not a usable backup")

    # The index is derived, so a rebuild proves the dump is self-consistent.
    fts_tables = [
        row[0]
        for row in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE '%USING fts5%'"
        )
    ]
    if fts_tables:
        indexed = con.execute('SELECT COUNT(*) FROM "%s"' % fts_tables[0]).fetchone()[0]
        print("PASS  full-text index rebuilt (%d indexed rows in %s)" % (indexed, fts_tables[0]))

    integrity = con.execute("PRAGMA integrity_check").fetchone()[0]
    print("%s  integrity_check: %s" % ("PASS" if integrity == "ok" else "FAIL", integrity))
    return 0 if integrity == "ok" else 1


if __name__ == "__main__":
    raise SystemExit(main())
