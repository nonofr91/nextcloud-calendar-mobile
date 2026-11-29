#!/usr/bin/env python3
"""Check parity between Penpot design tokens and the app theme.

Compares `penpot/tokens.json` (canonical DTCG export of the Penpot file) with
the constants in `src/theme.ts`. Exits non-zero and prints a diff report when
the design source and the code theme drift apart.

Usage: python3 scripts/check-theme-parity.py [tokens.json] [theme.ts]
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOKENS = ROOT / "penpot" / "tokens.json"
THEME = ROOT / "src" / "theme.ts"

# theme.ts blocks the parity contract covers. fontWeight is intentionally NOT
# one of them: the app fonts come from Expo Router defaults (`DefaultTheme.fonts`)
# and are not app-controlled shared tokens, so comparing them against Penpot
# constants would test nothing real. See penpot/README.md.
REQUIRED_BLOCKS = ("lightColors", "darkColors", "spacing", "radius", "typography")

VALUE_RE = re.compile(r"^(#[0-9a-fA-F]{3,8}|\d+(?:\.\d+)?)$")
ENTRY_RE = re.compile(r"""(\w+)\s*:\s*['"]?(#[0-9a-fA-F]{3,8}|\d+(?:\.\d+)?)['"]?\s*,?""")


def parse_theme(path: Path) -> dict:
    """Extract {object: {key: value}} blocks from theme.ts consts.

    Values must match completely — a fractional spacing like `12.5` is read as
    `12.5`, never truncated to the integer prefix — and both quote styles are
    accepted. A required block that cannot be read raises, because silently
    skipping it would let theme edits bypass the parity check.
    """
    text = path.read_text()
    out = {}
    for m in re.finditer(r"const (\w+): \w+ = \{([^}]+)\}", text):
        name, body = m.group(1), m.group(2)
        entries = {}
        residue = ENTRY_RE.sub(lambda mm: (entries.__setitem__(mm.group(1), mm.group(2)), "")[1], body)
        # Anything left beyond whitespace and commas is a value the strict pattern
        # could not read — better to fail loudly than compare a partial picture.
        if residue.replace(",", "").strip():
            if name in REQUIRED_BLOCKS:
                raise ValueError(f"theme block '{name}' contains unreadable values: {residue.strip()[:60]!r}")
        out[name] = entries
    return out


def resolve_aliases(value: str, set_name: str, tokens: dict, depth: int = 0) -> str:
    """Resolve `{path.to.token}` references against the design token sets.

    Penpot can store an alias instead of a literal; both spellings are equivalent
    when the referenced token carries the same value. References are resolved
    within the reference's own set first (light and dark expose the same names),
    falling back to a global lookup. Unresolvable references and cycles raise so
    they are reported distinctly from genuine value mismatches.
    """
    if depth > 10:
        raise ValueError(f"alias cycle while resolving {value!r}")
    m = re.search(r"\{([^}]+)\}", value)
    if not m:
        return value
    ref = m.group(1)
    key = ref.split(".")[-1]
    resolved = None
    # Same-set lookup first, then global — category is the middle group in practice.
    for candidate_set in (set_name, *tokens.keys()):
        for cat in tokens.get(candidate_set, {}).values():
            if isinstance(cat, dict) and key in cat and isinstance(cat[key], dict):
                resolved = cat[key].get("$value")
                break
        if resolved is not None:
            break
    if resolved is None:
        raise ValueError(f"unresolvable token alias {value!r}")
    resolved = resolve_aliases(resolved, set_name, tokens, depth + 1)
    return value[: m.start()] + resolved + value[m.end():]


def token_map(tokens: dict, set_name: str, category: str) -> dict:
    """Flatten a token set category into {short_name: alias-resolved value}."""
    cat = tokens.get(set_name, {}).get(category, {})
    return {k: resolve_aliases(v["$value"], set_name, tokens).lower() for k, v in cat.items()}


def diff(label: str, expected: dict, actual: dict, errors: list) -> None:
    for key, val in expected.items():
        got = actual.get(key)
        if got is None:
            errors.append(f"[{label}] missing token for '{key}' (expected {val})")
        elif got != val:
            errors.append(f"[{label}] '{key}': theme={val} tokens={got}")


def main(argv=None) -> int:
    tokens_path = Path(argv[1]) if argv and len(argv) > 1 else TOKENS
    theme_path = Path(argv[2]) if argv and len(argv) > 2 else THEME
    if not tokens_path.exists():
        print(f"token export not found: {tokens_path}")
        print("Export the Penpot file first (File > Export > .penpot, unzip).")
        return 2
    tokens = json.loads(tokens_path.read_text())
    try:
        theme = parse_theme(theme_path)
    except ValueError as exc:
        print(f"theme parse error: {exc}")
        return 2
    missing = [b for b in REQUIRED_BLOCKS if not theme.get(b)]
    if missing:
        print(f"required theme block(s) unreadable or missing: {', '.join(missing)}")
        return 2

    errors = []
    try:
        color_maps = {
            block: token_map(tokens, set_name, "color")
            for block, set_name in (("lightColors", "colors.light"), ("darkColors", "colors.dark"))
        }
        core_maps = {
            "spacing": token_map(tokens, "core", "spacing"),
            "radius": token_map(tokens, "core", "radius"),
            "typography": token_map(tokens, "core", "fontSize"),
        }
    except ValueError as exc:
        print(f"token resolution error: {exc}")
        return 2

    for (theme_block, set_name), pen in zip(
        (("lightColors", "colors.light"), ("darkColors", "colors.dark")), color_maps.values()
    ):
        app = {k: v.lower() for k, v in theme[theme_block].items()}
        diff(theme_block, app, pen, errors)
        extra = set(pen) - set(app)
        if extra:
            print(f"note: penpot-only colors in {set_name}: {sorted(extra)}")

    diff("spacing", theme["spacing"], core_maps["spacing"], errors)
    diff("radius", theme["radius"], core_maps["radius"], errors)
    diff("typography", theme["typography"], core_maps["typography"], errors)

    if errors:
        print(f"{len(errors)} parity issue(s):")
        for e in errors:
            print(" -", e)
        return 1
    print("theme parity OK: tokens.json and src/theme.ts are in sync")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
