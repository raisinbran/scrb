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


def build(root, replacement):
    for d in ("off", "terms", "pass/words", "pass/rt-on", "pass/rt-synth", "pass/fixes", "repeat"):
        os.makedirs(f"{root}/{d}")
    def dec(path, words):
        json.dump({"transcription": [{"text": " " + " ".join(words)}]}, open(path, "w"))
    def wds(path, words):
        json.dump({"transcription": [{"text": w} for w in words]}, open(path, "w"))
    a_base, b_base = "we met zorbex today".split(), "call zorbex again now".split()
    for m, base in (("ES1a", a_base), ("ES1b", b_base)):
        dec(f"{root}/off/{m}.json", base); wds(f"{root}/pass/words/{m}.json", base)
    json.dump({"terms": ["Zorbax"]}, open(f"{root}/terms/ES1a.json", "w"))
    json.dump({"on": [{"meeting": "ES1a"}, {"meeting": "ES1b"}], "neg": []}, open(f"{root}/plan.json", "w"))
    out = list(b_base); out[1] = replacement
    wds(f"{root}/pass/rt-on/ES1b.json", out); wds(f"{root}/pass/rt-synth/ES1b.json", b_base)
    json.dump([{"start": 1, "end": 2, "from": ["zorbex"], "replacement": replacement, "form": "zorbex"}], open(f"{root}/pass/fixes/rt-on-ES1b.json", "w"))
    json.dump([], open(f"{root}/pass/fixes/rt-synth-ES1b.json", "w"))
    json.dump({"rt-on:ES1b": {"forms": 1, "fixes": 1, "suggestions": 0, "buildMs": 0, "matchMs": 0.1},
               "rt-synth:ES1b": {"forms": 1000, "fixes": 0, "suggestions": 0, "buildMs": 1, "matchMs": 0.2}}, open(f"{root}/repeat/timing.json", "w"))


def run(root, cmd):
    refs = {"ES1a": "we met Zorbax today", "ES1b": "call Zorbax again now"}
    sv.parse_ref = lambda ann, m: sv.norm_words(refs[m])
    a = types.SimpleNamespace(s2=root, ann="x", padding=None)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        rte.learn(a) if cmd == "learn" else rte.score(a)
    return buf.getvalue()


with tempfile.TemporaryDirectory() as root:
    build(root, "Zorbax")
    run(root, "learn")
    learned = json.load(open(f"{root}/repeat/learned.json"))
    # Forms are learned from the earlier meeting only, and the target is the later one.
    assert learned["series"]["ES1"]["sources"] == ["ES1a"] and learned["series"]["ES1"]["targets"] == ["ES1b"]
    assert learned["series"]["ES1"]["terms"][0]["forms"] == ["zorbex"]
    run(root, "score")
    res = json.load(open(f"{root}/repeat/results.json"))
    m = res["per_meeting"]["ES1b"]
    assert res["verdict_zero_false_bar"] == "PASS" and m["good"] == 1 and m["false"] == 0 and m["recall"] == 1.0
    assert m["wer_on"] < m["wer_off"] and m["exposure"] == 1

with tempfile.TemporaryDirectory() as root:
    build(root, "Zorbaxes")  # a suffix variant is a false fix and fails the bar
    run(root, "learn")
    run(root, "score")
    res = json.load(open(f"{root}/repeat/results.json"))
    assert res["verdict_zero_false_bar"] == "FAIL" and res["total"]["false"] == 1

print("ok")
