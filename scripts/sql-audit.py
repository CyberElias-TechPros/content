#!/usr/bin/env python3
"""
Compiles every SQL statement in the API against the real schema.

Why this exists: twice now a query referenced a table or column that does not exist. TypeScript cannot see inside
a SQL string, so both times it compiled clean, passed the unit tests (which use a fake D1), and failed at runtime
against a real database. The second time cost an afternoon.

How it works: build a scratch SQLite database by applying every migration, then ask SQLite to *compile* each
statement with `EXPLAIN`. Compilation resolves table and column names without touching a row, so an invented
column is caught in seconds instead of in production.

Limits, stated so nobody over-trusts it:
  - Statements built with `${...}` interpolation are **skipped**, not guessed at. They are counted and reported,
    so the gap is visible rather than implied.
  - It checks that a statement is *valid*, not that it is *correct*. Logic bugs are not in scope.
  - It cannot see statements assembled across multiple template fragments.
"""

import glob
import os
import re
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATIONS = os.path.join(ROOT, "services/api/migrations")
SRC = os.path.join(ROOT, "services/api/src")

SQL_KEYWORD = re.compile(r"\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b", re.IGNORECASE)
# Template literals and ordinary strings containing SQL. Quoted strings ("...") are excluded because they are
# short fragments used inside larger statements.
BACKTICK_BLOCK = re.compile(r"`([^`]+)`", re.DOTALL)


def build_schema() -> sqlite3.Connection:
    con = sqlite3.connect(":memory:")
    for path in sorted(glob.glob(os.path.join(MIGRATIONS, "*.sql"))):
        with open(path) as handle:
            try:
                con.executescript(handle.read())
            except sqlite3.Error as err:
                print(f"  ! migration failed: {os.path.basename(path)}: {err}")
                sys.exit(2)
    return con


def extract(path: str):
    """Yields (line_number, sql) for each string literal that looks like a statement."""
    with open(path) as handle:
        text = handle.read()
    for match in BACKTICK_BLOCK.finditer(text):
        body = match.group(1)
        if not SQL_KEYWORD.search(body):
            continue
        line = text[: match.start()].count("\n") + 1
        yield line, body.strip()


def main() -> int:
    con = build_schema()
    checked = skipped = failed = 0
    problems = []

    for path in sorted(glob.glob(os.path.join(SRC, "**/*.ts"), recursive=True)):
        rel = os.path.relpath(path, ROOT)
        for line, sql in extract(path):
            if "${" in sql:
                skipped += 1
                continue
            placeholders = sql.count("?")
            statements = [s.strip() for s in sql.split(";") if s.strip()]
            for statement in statements:
                # Only whole statements: a fragment like `(SELECT COUNT(*) ...)` is a column expression
                # assigned to a variable, not something SQLite can compile on its own.
                if not re.match(r"^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE)", statement, re.IGNORECASE):
                    continue
                checked += 1
                try:
                    con.execute("EXPLAIN " + statement, [None] * placeholders)
                except sqlite3.Error as err:
                    failed += 1
                    problems.append((rel, line, str(err), statement.split("\n")[0][:90]))

    print("\nSQL audit — every statement compiled against the real schema")
    print("=" * 66)
    print(f"  statements checked      {checked}")
    print(f"  skipped (interpolated)  {skipped}")
    print(f"  failed to compile       {failed}")

    if problems:
        print("\n  Statements referencing something that does not exist:\n")
        for rel, line, err, snippet in problems:
            print(f"  ✗ {rel}:{line}")
            print(f"      {err}")
            print(f"      {snippet}…\n")
        return 1

    print("\n  OK: every static SQL statement matches the schema.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
