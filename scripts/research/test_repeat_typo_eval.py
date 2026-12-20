"""Invented end-to-end regression for repeat_typo_eval: python3 -I scripts/research/test_repeat_typo_eval.py"""
import contextlib, importlib.util, io, json, os, sys, tempfile, types

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
spec = importlib.util.spec_from_file_location("rte", os.path.join(here, "repeat_typo_eval.py"))
rte = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rte)
sv = rte.sv

# Series split: first half learns, the rest are targets; a one-meeting series is not scored.
assert rte.split_series(["ES1a", "ES1b", "ES2a", "IS3b", "IS3c", "IS3d"]) == {
    "ES1": (["ES1a"], ["ES1b"]), "IS3": (["IS3b"], ["IS3c", "IS3d"])}
assert rte.series_of("TS3003a") == "TS3003"

# Heard forms come from the reference alignment, one to four words, never the term itself.
ref = "we met zorbax today and zorbax again".split()
hyp = "we met zor bex today and zorbax again".split()
forms, wrong, unheard, total = rte.heard_forms(ref, hyp, ["zorbax"])
assert forms == [["zor", "bex"]] and (wrong, unheard, total) == (1, 0, 2)
assert rte.heard_forms(ref, "we met today and again".split(), ["zorbax"])[2] == 2  # unheard, no form

# Every real mismatch counts for the large control, not only mishearings of named terms (plan 5A iii).
mm = rte.mismatch_forms("we met in the room today".split(), "we met on a room today".split())
assert mm == {"on a"}, mm
assert rte.mismatch_forms("a b c".split(), "a b c".split()) == set()
assert rte.mismatch_forms("a b c d e f g".split(), "a x y z w v u g".split()) == set()  # a 6-word run is too long


REFS = {"ES1a": "we met Zorbax today", "ES1b": "call Zorbax again now",
        "IS3a": "the Quillon is here", "IS3b": "ask the Quillon team"}
BASES = {"ES1a": "we met zorbex today", "ES1b": "call zorbex again now",
         "IS3a": "the kwillon is here", "IS3b": "ask the kwillon team"}
TERMS = {"ES1a": "Zorbax", "IS3a": "Quillon"}


def build(root, replacement, series=("ES1", "IS3"), real_mappings=1000, phrases=12, match_ms=0.1):
    """Invented decodes, terms and arm outputs as the apply command writes them; the rt-on arm of every target
    fixes its learned form to `replacement` (the term itself, or a wrong variant)."""
    for d in ("off", "terms", "pass/words", "pass/rt-on", "pass/rt-foreign", "pass/rt-synth", "pass/fixes", "repeat"):
        os.makedirs(f"{root}/{d}")
    def dec(path, words):
        json.dump({"transcription": [{"text": " " + " ".join(words)}]}, open(path, "w"))
    def wds(path, words):
        json.dump({"transcription": [{"text": w} for w in words]}, open(path, "w"))
    def arm(kind, name, words, fixes, ms=match_ms, forms=1):
        wds(f"{root}/pass/{kind}/{name}.json", words)
        json.dump(fixes, open(f"{root}/pass/fixes/{kind}-{name}.json", "w"))
        timing[f"{kind}:{name}"] = {"forms": forms, "fixes": len(fixes), "suggestions": 0, "buildMs": 0, "matchMs": ms}
    timing = {"meta": {"phrases": phrases, "synthetic": {}}}
    meetings = [m for m in sorted(BASES) if m[:3] in series]
    for m in meetings:
        dec(f"{root}/off/{m}.json", BASES[m].split()); wds(f"{root}/pass/words/{m}.json", BASES[m].split())
        if m in TERMS:
            json.dump({"terms": [TERMS[m]]}, open(f"{root}/terms/{m}.json", "w"))
    json.dump({"on": [{"meeting": m} for m in meetings], "neg": []}, open(f"{root}/plan.json", "w"))
    for m in (x for x in meetings if x not in TERMS):
        base = BASES[m].split()
        k = next(i for i, w in enumerate(base) if w in ("zorbex", "kwillon"))
        out = list(base); out[k] = replacement if m == "ES1b" else TERMS[m[:3] + "a"]
        arm("rt-on", m, out, [{"start": k, "end": k + 1, "from": [base[k]], "replacement": out[k], "form": base[k]}])
        for other in series:
            if other != m[:3]:
                arm("rt-foreign", f"{m}__{other}", base, [])
        if len(series) > 1:
            arm("rt-synth", f"{m}__r0", base, [], forms=real_mappings)
            timing["meta"]["synthetic"][m] = {"rounds": 1, "realMappings": real_mappings}
    json.dump(timing, open(f"{root}/repeat/timing.json", "w"))


def run(root, cmd):
    sv.parse_ref = lambda ann, m: sv.norm_words(REFS[m])
    a = types.SimpleNamespace(s2=root, ann="x", padding=None)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        rte.learn(a) if cmd == "learn" else rte.score(a)
    return buf.getvalue()


def scored(**kw):
    with tempfile.TemporaryDirectory() as root:
        build(root, **kw)
        run(root, "learn")
        run(root, "score")
        return json.load(open(f"{root}/repeat/learned.json")), json.load(open(f"{root}/repeat/results.json"))


# Forms are learned from the earlier meeting only, and the target is the later one; full coverage passes.
learned, res = scored(replacement="Zorbax")
assert learned["series"]["ES1"]["sources"] == ["ES1a"] and learned["series"]["ES1"]["targets"] == ["ES1b"]
assert learned["series"]["ES1"]["terms"][0]["forms"] == ["zorbex"]
m = res["per_meeting"]["ES1b"]
assert res["verdict"] == "PASS" and res["coverage_gaps"] == [], res
assert m["good"] == 1 and m["false"] == 0 and m["recall"] == 1.0 and m["wer_on"] < m["wer_off"] and m["exposure"] == 1

# A suffix variant is a false fix: FAIL, even though coverage is complete.
_, res = scored(replacement="Zorbaxes")
assert res["verdict"] == "FAIL" and res["bars"]["zero_false"] == "FAIL" and res["total"]["false"] == 1

# One qualifying series: no foreign control and no large control, so never PASS.
_, res = scored(replacement="Zorbax", series=("ES1",))
assert res["verdict"] == "INCONCLUSIVE" and any("foreign" in g for g in res["coverage_gaps"]), res
assert any("real mappings" in g for g in res["coverage_gaps"])

# No series at all: zero targets is INCONCLUSIVE, not a vacuous PASS.
with tempfile.TemporaryDirectory() as root:
    build(root, "Zorbax", series=())
    run(root, "learn")
    run(root, "score")
    res = json.load(open(f"{root}/repeat/results.json"))
    assert res["verdict"] == "INCONCLUSIVE" and res["total"]["targets"] == 0, res

# Too few real mappings after exclusions, or no phrase list: INCONCLUSIVE.
_, res = scored(replacement="Zorbax", real_mappings=490)
assert res["verdict"] == "INCONCLUSIVE" and res["total"]["min_real_mappings"] == 490
_, res = scored(replacement="Zorbax", phrases=0)
assert res["verdict"] == "INCONCLUSIVE" and any("phrase" in g for g in res["coverage_gaps"])

# The 50 ms bar is its own bar: a slow match fails while the zero-false bar still passes.
_, res = scored(replacement="Zorbax", match_ms=100)
assert res["verdict"] == "FAIL" and res["bars"] == {"zero_false": "PASS", "wer_not_higher": "PASS", "under_50ms": "FAIL"}

# A source series with real mismatches but no named-term form is kept apart (never a target) so it still feeds the
# large control of the other series (plan 5A iii).
with tempfile.TemporaryDirectory() as root:
    build(root, "Zorbax")
    REFS.update({"XS9a": "we met in the room", "XS9b": "we met in the room"})
    BASES.update({"XS9a": "we met on a room", "XS9b": "we met in the room"})
    for m in ("XS9a", "XS9b"):
        json.dump({"transcription": [{"text": " " + BASES[m]}]}, open(f"{root}/off/{m}.json", "w"))
        json.dump({"transcription": [{"text": w} for w in BASES[m].split()]}, open(f"{root}/pass/words/{m}.json", "w"))
    json.dump({"terms": []}, open(f"{root}/terms/XS9a.json", "w"))
    plan = json.load(open(f"{root}/plan.json")); plan["on"] += [{"meeting": "XS9a"}, {"meeting": "XS9b"}]
    json.dump(plan, open(f"{root}/plan.json", "w"))
    run(root, "learn")
    lj = json.load(open(f"{root}/repeat/learned.json"))
    assert "XS9" not in lj["series"] and lj["mismatchOnly"] == {"XS9": ["on a"]}, lj

print("ok")
