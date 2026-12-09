# احمد ابوبكر حنفى عبدالخالق
"""Make ``spark/wiki_deletions_lib.py`` importable from the tests."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "spark"))
