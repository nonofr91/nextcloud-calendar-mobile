#!/usr/bin/env python3
"""Regression tests for scripts/check-theme-parity.py.

Exercises the checker against synthetic fixtures: fractional values, both quote
styles, missing blocks, alias resolution, and genuine mismatches must each
produce the documented exit behavior. Run: python3 scripts/test-theme-parity.py
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHECKER = ROOT / "scripts" / "check-theme-parity.py"

BASE_TOKENS = {
    "core": {
        "spacing": {"md": {"$value": "12"}},
        "radius": {"md": {"$value": "12"}},
        "fontSize": {"body": {"$value": "15"}},
    },
    "colors.light": {"color": {"background": {"$value": "#ffffff"}}},
    "colors.dark": {"color": {"background": {"$value": "#121212"}}},
}

BASE_THEME = """const spacing: ThemeSpacing = { md: 12 };
const radius: ThemeRadius = { md: 12 };
const typography: ThemeTypography = { body: 15 };
const lightColors: ThemeColors = { background: '#ffffff' };
const darkColors: ThemeColors = { background: '#121212' };
"""


def run(tokens: dict, theme: str) -> tuple[int, str]:
    with tempfile.TemporaryDirectory() as tmp:
        tp = Path(tmp) / "tokens.json"
        sp = Path(tmp) / "theme.ts"
        tp.write_text(json.dumps(tokens))
        sp.write_text(theme)
        proc = subprocess.run(
            [sys.executable, str(CHECKER), str(tp), str(sp)],
            capture_output=True, text=True,
        )
        return proc.returncode, proc.stdout + proc.stderr


def case(name: str, tokens: dict, theme: str, expect_code: int) -> tuple[bool, str]:
    code, out = run(tokens, theme)
    ok = code == expect_code
    return ok, f"{name}: exit {code} (expected {expect_code})"


def main() -> int:
    results = []

    # Baseline: matching fixtures pass.
    results.append(case("baseline match", BASE_TOKENS, BASE_THEME, 0))

    # Fractional values must be compared exactly — `12.5` is not `12`.
    frac_theme = BASE_THEME.replace("{ md: 12 };", "{ md: 12.5 };", 1)
    results.append(case("fractional spacing detected", BASE_TOKENS, frac_theme, 1))

    frac_tokens = json.loads(json.dumps(BASE_TOKENS))
    frac_tokens["core"]["spacing"]["md"]["$value"] = "12.5"
    results.append(case("fractional match passes", frac_tokens, frac_theme, 0))

    # Double-quoted colors are read just like single-quoted ones.
    dq_theme = BASE_THEME.replace("'#ffffff'", '"#ffffff"')
    results.append(case("double-quoted color passes", BASE_TOKENS, dq_theme, 0))

    # A missing block is an explicit failure, never a silent pass.
    no_block = BASE_THEME.replace("const lightColors: ThemeColors = { background: '#ffffff' };\n", "")
    results.append(case("missing block fails loudly", BASE_TOKENS, no_block, 2))

    # An unreadable value inside a required block is an explicit failure.
    weird = BASE_THEME.replace("{ md: 12 };", "{ md: calc(12) };", 1)
    results.append(case("unreadable value fails loudly", BASE_TOKENS, weird, 2))

    # Aliases resolving to the same value are equivalent, not a mismatch.
    alias_tokens = json.loads(json.dumps(BASE_TOKENS))
    alias_tokens["colors.light"]["color"]["background"]["$value"] = "{color.canvas}"
    alias_tokens["colors.light"]["color"]["canvas"] = {"$value": "#ffffff"}
    results.append(case("equivalent alias passes", alias_tokens, BASE_THEME, 0))

    # Aliases resolving to a DIFFERENT value are true mismatches.
    bad_alias = json.loads(json.dumps(alias_tokens))
    bad_alias["colors.light"]["color"]["canvas"]["$value"] = "#000000"
    results.append(case("diverging alias detected", bad_alias, BASE_THEME, 1))

    # Unresolvable aliases are resolution errors, not value mismatches.
    unres = json.loads(json.dumps(BASE_TOKENS))
    unres["colors.light"]["color"]["background"]["$value"] = "{color.nowhere}"
    results.append(case("unresolvable alias fails loudly", unres, BASE_THEME, 2))

    # A genuine value drift exits nonzero.
    drift = BASE_THEME.replace("'#ffffff'", "'#fffffe'")
    results.append(case("genuine drift detected", BASE_TOKENS, drift, 1))

    failed = [msg for ok, msg in [(ok, msg) for ok, msg in results] if not ok]
    for ok, msg in results:
        print(("PASS " if ok else "FAIL ") + msg)
    if failed:
        print(f"{len(failed)} regression test(s) failed")
        return 1
    print(f"all {len(results)} checker regression tests pass")
    return 0


if __name__ == "__main__":
    sys.exit(main())
