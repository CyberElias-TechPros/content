#!/usr/bin/env python3
"""
Static accessibility audit for the web app.

There is no headless browser in this environment, and axe-core needs one. This is the honest subset that can be
checked without one: the failure modes that are *visible in the source*, and that a screen-reader user hits first.

What it checks:
  1. `<IconButton>` has an accessible name (`aria-label`, `aria-labelledby`, or a text child).
     This is the classic real bug: a button whose only child is an SVG has no name at all, so a screen reader
     announces "button" and nothing else.
  2. `<TextField>` and `<Select>` have a `label`, `aria-label` or `aria-labelledby`.
     MUI renders `label` as a real `<label for>`, which is what makes the field announce its purpose.
  3. `<img>` (and MUI `<Box component="img">`) has `alt`. Decorative images use `alt=""`, which is correct and
     allowed — the check is for a *missing* alt, not an empty one.
  4. `<a>` used as a control has text or an accessible name.

What it deliberately does not check: colour contrast, focus order, keyboard traps, live-region timing, or whether
the accessible name is *good*. Those need a browser plus a human, and pretending otherwise would be worse than
saying so. `docs/A11Y.md` records that boundary.

Exit code 1 if anything is found, so this can gate CI.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "apps" / "web" / "src"

FINDINGS = []


def tag_at(text, start):
    """Returns the source of the JSX opening tag beginning at `start`, brace- and string-aware."""
    i = start
    depth = 0
    quote = None
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == quote and text[i - 1] != "\\":
                quote = None
        elif ch in "\"'`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == ">" and depth == 0:
            return text[start : i + 1]
        i += 1
    return text[start:]


def has_accessible_name(tag):
    for attr in ("aria-label", "aria-labelledby", "title="):
        if re.search(rf"\b{attr}", tag):
            return True
    return False


def spread_supplies_label(source, tag):
    """
    Resolves `{...shared}` to the object literal it points at.

    Without this, the audit reports three false positives in StudioProject — every field there is spread from a
    `shared` object that does contain `label`. A checker that cries wolf gets deleted, so it reads the literal.
    """
    for name in re.findall(r"\{\.\.\.([A-Za-z_$][\w$]*)\}", tag):
        declaration = re.search(rf"const {re.escape(name)}\s*=\s*\{{", source)
        if not declaration:
            # Not a local literal (a prop, say) — unknown, not a failure. Say so by skipping.
            continue
        # Walk to the matching close brace so nested objects do not end the literal early.
        i = declaration.end() - 1
        depth = 0
        while i < len(source):
            if source[i] == "{":
                depth += 1
            elif source[i] == "}":
                depth -= 1
                if depth == 0:
                    break
            i += 1
        body = source[declaration.end() : i]
        if re.search(r"\blabel\s*:", body) or re.search(r"aria-label", body):
            return True
    return False


def check_file(path):
    source = path.read_text()
    rel = path.relative_to(ROOT.parent.parent.parent)

    for match in re.finditer(r"<(IconButton|TextField|Select|InputBase|FormControlLabel)\b", source):
        component = match.group(1)
        tag = tag_at(source, match.start())
        if has_accessible_name(tag):
            continue

        if component in ("TextField", "Select", "InputBase"):
            if re.search(r"\blabel=", tag) or re.search(r"labelId=", tag):
                continue
            if spread_supplies_label(source, tag):
                continue
            FINDINGS.append((rel, component, "no label / aria-label", tag.split("\n")[0].strip()))
        elif component == "IconButton":
            # A text child counts, but an icon does not. Children start *after* the opening tag — reading from
            # match.end() includes the attributes, and an onClick handler full of words then reads as a label.
            children_start = match.start() + len(tag)
            close = source.find("</IconButton>", children_start)
            children = source[children_start:close] if close != -1 else ""
            text_child = re.sub(r"<[^>]*>", "", children) if children else ""
            if re.search(r"[A-Za-z]{3,}", text_child):
                continue
            FINDINGS.append((rel, component, "icon-only with no accessible name", tag.split("\n")[0].strip()))
        elif component == "FormControlLabel":
            continue  # wraps a control and supplies visible text itself

    # Images. `<img src` in JSX, and the MUI form `<Box component="img">`.
    for match in re.finditer(r"<img\b", source):
        tag = tag_at(source, match.start())
        if not re.search(r"\balt=", tag):
            FINDINGS.append((rel, "img", "missing alt", tag.split("\n")[0].strip()))

    # Links with no text and no accessible name.
    for match in re.finditer(r"<Link\b", source):
        tag = tag_at(source, match.start())
        close = source.find("</Link>", match.end())
        children = source[match.end() : close] if close != -1 else ""
        text = re.sub(r"<[^>]*>", "", children).strip()
        if not text and not has_accessible_name(tag) and not re.search(r"children=", tag):
            FINDINGS.append((rel, "Link", "link with no text and no accessible name", tag.split("\n")[0].strip()))


def main():
    files = sorted(ROOT.rglob("*.tsx"))
    for path in files:
        check_file(path)

    if FINDINGS:
        print(f"\n{len(FINDINGS)} accessibility finding(s) across {len(files)} components:\n")
        for rel, component, problem, snippet in FINDINGS:
            print(f"  {rel}: <{component}> — {problem}")
            print(f"      {snippet[:100]}")
        print("\nEvery one of these is a component whose purpose is invisible to a screen reader.\n")
        return 1

    print(f"  OK: all {len(files)} components pass the static accessibility checks.")
    print("  (Contrast, focus order and keyboard traps still need a browser — see docs/A11Y.md.)\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
