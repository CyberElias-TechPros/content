#!/usr/bin/env python3
"""Writes a restorable SQL dump to stdout.

A plain `iterdump()` is not restorable once FTS5 exists: it emits the shadow tables (`*_data`, `*_idx`,
`*_docsize`, `*_config`) as ordinary tables *and* the virtual table that owns them, so a restore dies with
"table ... already exists". Discovered by running the restore drill rather than reading the docs.

The fix is also the correct shape: dump the virtual table declaration, skip its shadow tables, and rebuild the
index from the content at the end. For an external-content index, the terms are derived data.
"""
import re
import sqlite3
import sys

SHADOW = re.compile(r"^(?:[A-Za-z_][A-Za-z0-9_]*)_(?:data|idx|docsize|config|content)$")


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: backup_dump.py <sqlite-file>", file=sys.stderr)
        return 2
    con = sqlite3.connect(sys.argv[1])
    lines = []
    for line in con.iterdump():
        # iterdump quotes identifiers with single quotes for shadow tables and double quotes elsewhere, so both
        # have to be matched. Missing this is what let 'posts_fts_config' through on the first attempt.
        match = re.match(r"(?:CREATE TABLE|INSERT INTO)\s+[\"']([^\"']+)[\"']", line)
        if match and SHADOW.match(match.group(1)):
            continue
        lines.append(line)

    fts_tables = [
        row[0]
        for row in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND sql LIKE '%USING fts5%'"
        )
    ]
    for name in fts_tables:
        lines.append('INSERT INTO "%s"("%s") VALUES(\'rebuild\');' % (name, name))

    sys.stdout.write("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
