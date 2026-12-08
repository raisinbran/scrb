"""Invented regressions for vocab_pass_score: python3 -I scripts/research/test_vocab_pass_score.py"""
import importlib.util, json, os, sys, tempfile, types

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
spec = importlib.util.spec_from_file_location("vps", os.path.join(here, "vocab_pass_score.py"))
vps = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vps)
sv = vps.sv

# Joint gate: a span with a 0.95 word is never touched, even when another word is low.
assert not vps.eligible([0.4, 0.95], 0.8) and vps.eligible([0.4, 0.7], 0.8)
assert not vps.eligible([0.85, 0.9], 0.9) and not vps.eligible([], 0.8)

# Fix correctness is judged at the aligned place in the pass-on output, not anywhere in the reference.
def judge(refs, bases, *spans):
    return vps.classify_fixes(refs.split(), bases.split(), list(spans))[0]

R1 = "we met the keystone team and acme today"
B1 = "we met the keystone team and acne today"
assert judge(R1, B1, (6, 7, "Acme,")) == ["good"]
assert judge(R1, B1, (6, 7, "Zorbex")) == ["wrong_to_different_wrong"]
assert judge(R1, B1, (3, 4, "Keystones")) == ["right_to_wrong"]  # plural of a right term is false
assert judge(R1, B1, (3, 4, "Keystone")) == ["noop"]
assert judge(R1, B1, (1, 2, "acme")) == ["right_to_wrong"]  # the phrase exists elsewhere in the reference

# Insertion-only baseline span has an empty reference interval.
ops2 = sv.align("a b".split(), "a x b".split())
assert vps.ref_interval(ops2, 1, 2) == (1, 1)

# Contaminated terms are reported.
assert vps.contaminated(R1.split(), [["acme"], ["zorbex"], ["met", "the"]]) == [["acme"], ["met", "the"]]
assert vps.counts([("M", 0, 0), ("S", 1, 1), ("D", 2, None), ("I", None, 2), ("I", None, 3)]) == {"S": 1, "D": 1, "I": 2}
assert vps.CALIBRATION == ("ES2003c", "ES2015c")


# Split and glued words: one-to-many and many-to-one fixes that are exact are good, not false.
assert judge("we use key stone today", "we use keystone today", (2, 3, "Key Stone")) == ["good"]
assert judge("we use keystone today", "we use key stone today", (2, 4, "Keystone")) == ["good"]
assert judge("we use key stone today", "we use keystone today", (2, 3, "Keystones")) == ["wrong_to_different_wrong"]
assert judge("we use keystone today", "we use keystone today", (2, 3, "Keystones")) == ["right_to_wrong"]
assert judge("we use key stone today", "we use key stone today", (2, 4, "Key Stone")) == ["noop"]

# Two fixes cannot own the same reference word: the second "area" is a duplicate, so false.
RC = "we called coordinator area representative today"
dup = judge(RC, "we called coordinator aera erea representative today", (3, 4, "area"), (4, 5, "area"))
assert sorted(dup) == ["good", "wrong_to_different_wrong"]  # which one the alignment owns does not matter
# A single correct expansion over a deleted reference word is good.
assert judge(RC, "we called coordinator representative today", (3, 4, "area representative")) == ["good"]
# A fix cannot steal a reference word from unchanged speech: the new "area" duplicates the untouched one.
assert judge(RC, RC, (4, 5, "area representative")) == ["right_to_wrong"]
# The rebuilt pass-on words and an overlap are checked.
assert vps.apply_spans("a b c".split(), [(0, 2, "x y z")]) == ("x y z c".split(), [(0, 3)])

# Confidence gate over the contiguous span, including a word inserted between the heard ones.
ref2, hyp2 = "key stone".split(), "key a stone".split()
ops3 = sv.align(ref2, hyp2)
r2h = {o[1]: o[2] for o in ops3 if o[0] != "D" and o[1] is not None}
span = vps.contiguous_confs(r2h, [0.4, 0.99, 0.5], range(2))
assert span == [0.4, 0.99, 0.5] and not vps.eligible(span, 0.8)
assert vps.contiguous_confs({}, [0.4], range(1)) is None
# Boundary: 0.5996 is under 0.6 and is not rounded up to it.
assert vps.eligible([0.5996], 0.6) and not vps.eligible([0.6], 0.6)

# End to end on an invented folder: batch B with a plural false fix, a wrong-to-different-wrong fix in a control,
# a contaminated control rejected from the totals, and a missing fix log refused.
def build(root, bracket_in_words):
    for d in ("off", "terms", "pass/words", "pass/on", "pass/empty", "pass/neg", "pass/fixes"):
        os.makedirs(f"{root}/{d}")
    seg = lambda t: {"text": t}
    original = " we met the keystone team and acne today [ background noise ] ok"
    json.dump({"transcription": [seg(original)]}, open(f"{root}/off/ES1.json", "w"))
    words = "we met the keystone team and acne today ok".split()
    if bracket_in_words:
        words[8:8] = ["background", "noise"]
    wjson = {"transcription": [{"text": w, "confidence": 0.5} for w in words]}
    json.dump(wjson, open(f"{root}/pass/words/ES1.json", "w"))
    json.dump({"terms": ["Keystone", "Acme"]}, open(f"{root}/terms/ES1.json", "w"))
    json.dump({"terms": ["Zorbex", "Quux"]}, open(f"{root}/terms/ES2.json", "w"))
    json.dump({"on": [{"meeting": "ES1"}], "neg": [{"out": "ES1__ES2", "meeting": "ES1", "source": "ES2"}]}, open(f"{root}/plan.json", "w"))
    fixed = list(words); fixed[3] = "Keystones"; fixed[6] = "Acme"
    json.dump({"transcription": [{"text": w} for w in fixed]}, open(f"{root}/pass/on/ES1.json", "w"))
    json.dump({"transcription": [{"text": w} for w in words]}, open(f"{root}/pass/empty/ES1.json", "w"))
    negout = list(words); negout[6] = "Zorbex"
    json.dump({"transcription": [{"text": w} for w in negout]}, open(f"{root}/pass/neg/ES1__ES2.json", "w"))
    fx = lambda s, rep, frm: {"start": s, "end": s + 1, "from": [frm], "replacement": rep, "termId": "t", "rule": "fuzzy", "score": 0.9}
    json.dump([fx(3, "Keystones", "keystone"), fx(6, "Acme", "acne")], open(f"{root}/pass/fixes/on-ES1.json", "w"))
    json.dump([], open(f"{root}/pass/fixes/empty-ES1.json", "w"))
    json.dump([fx(6, "Zorbex", "acne")], open(f"{root}/pass/fixes/neg-ES1__ES2.json", "w"))


def run(root):
    sv.parse_ref = lambda ann, m: "we met the keystone team and acme today ok".split()
    a = types.SimpleNamespace(s2=root, ann="x", calibration="ES0", padding=None)
    vps.batch_b(a)
    return json.load(open(f"{root}/pass/batch-b.json"))

with tempfile.TemporaryDirectory() as root:
    build(root, False)
    import io, contextlib
    with contextlib.redirect_stdout(io.StringIO()):
        res = run(root)
    m = res["per_meeting"]["ES1"]
    assert m["own_term_fixes"]["right_to_wrong"] == 1 and m["own_term_fixes"]["good"] == 1  # Keystones is false
    neg = [x for x in m["controls"] if x["kind"] == "neg"][0]
    assert neg["false_events"] == 1 and neg["fixes"]["wrong_to_different_wrong"] == 1 and not neg["rejected"]
    assert res["total"]["heldout"]["false_events"] == 1 and res["total"]["heldout"]["rejected_controls"] == 0
    # A control whose terms touch the reference is rejected and left out of the false-event total.
    json.dump({"terms": ["Zorbex", "Acme"]}, open(f"{root}/terms/ES2.json", "w"))
    with contextlib.redirect_stdout(io.StringIO()):
        res = run(root)
    assert res["total"]["heldout"]["false_events"] == 0 and res["total"]["heldout"]["rejected_controls"] == 1
    # Missing fix log: refused, never counted as zero.
    os.remove(f"{root}/pass/fixes/neg-ES1__ES2.json")
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            run(root)
        raise AssertionError("missing log accepted")
    except SystemExit as e:
        assert "E_FIX_LOG_MISSING" in str(e)

with tempfile.TemporaryDirectory() as root:
    build(root, True)  # reconstructed words keep an annotation that the original decode drops
    try:
        run(root)
        raise AssertionError("baseline mismatch accepted")
    except SystemExit as e:
        assert "E_BASELINE_MISMATCH" in str(e)

print("ok")
