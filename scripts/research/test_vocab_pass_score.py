"""Invented regressions for vocab_pass_score: python3 -I scripts/research/test_vocab_pass_score.py"""
import importlib.util
import os

here = os.path.dirname(os.path.abspath(__file__))
import sys
sys.path.insert(0, here)
spec = importlib.util.spec_from_file_location("vps", os.path.join(here, "vocab_pass_score.py"))
vps = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vps)

# A span with confidences 0.4 and 0.95 has a word the matcher never touches: not eligible even at a high floor.
assert not vps.eligible([0.4, 0.95], 0.8)
assert vps.eligible([0.4, 0.7], 0.8)
assert not vps.eligible([0.85, 0.9], 0.9)  # lowest word is not under the floor
assert not vps.eligible([], 0.8)
assert vps.eligible([0.5], 0.8, 0.9) and not vps.eligible([0.5, 0.88], 0.8)

# A false fix at a new place is counted even when an old occurrence of the same phrase was lost elsewhere.
ref = "we met with acme today".split()
assert vps.fix_is_false(ref, "Zorbex,") is True
assert vps.fix_is_false(ref, "Acme") is False
assert vps.fix_is_false(ref, "") is True

# Terms found in the reference are contaminated and reported.
assert vps.contaminated(ref, [["acme"], ["zorbex"], ["met", "with"]]) == [["acme"], ["met", "with"]]

# Substitution, deletion and insertion counts per arm.
ops = [("M", 0, 0), ("S", 1, 1), ("D", 2, None), ("I", None, 2), ("I", None, 3)]
assert vps.counts(ops) == {"S": 1, "D": 1, "I": 2}

# The calibration meetings are fixed, separate from held-out ones.
assert vps.CALIBRATION == ("ES2003c", "ES2015c")
print("ok")
