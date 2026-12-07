"""Slice 2 scoring of the vocabulary correction pass (docs/plans/vocabulary-correction-pass-20261128.md, section 5).
Stdlib only, offline, reads text files only.
  python3 vocab_pass_score.py a     --s2 DIR --ann ANN_WORDS_DIR   # batch A: how well confidence separates errors
  python3 vocab_pass_score.py score --s2 DIR --ann ANN_WORDS_DIR [--padding FILE]   # batch B: pass-on and control outputs
Calibration meetings (ES2003c, ES2015c) are reported apart from held-out ones; never pool them.
DIR is the Stage 2 folder after vocab_pass_apply.mts ran. Reuses score_vocab_eval.py and vocab_stage2.py rules."""
import sys, os, json, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_vocab_eval as sv

LOW = (0.6, 0.7, 0.8)


def words_with_conf(path):
    """Normalized hyp words and one confidence per word (a split word repeats its confidence)."""
    d = json.load(open(path, encoding="utf-8"))
    words, conf = [], []
    for seg in d["transcription"]:
        for w in sv.norm_words(seg.get("text", "")):
            words.append(w); conf.append(seg.get("confidence", 0.0))
    return words, conf


HARD = 0.85
CALIBRATION = ("ES2003c", "ES2015c")


def eligible(confs, lo, hard=HARD):
    """The matcher's joint gate for a span: its lowest word is under lo and no word reaches hard."""
    return bool(confs) and min(confs) < lo and max(confs) < hard


def counts(ops):
    c = {"S": 0, "D": 0, "I": 0}
    for o in ops:
        if o[0] in c:
            c[o[0]] += 1
    return c


def contaminated(ref, terms):
    """Terms (word lists) that occur in this meeting's reference: not valid for a negative control."""
    return [t for t in terms if sv.find_phrase(ref, t)]


def fix_is_false(ref, replacement):
    """A fix from a control list is false unless its replacement phrase is in the reference (excluded terms never are)."""
    w = sv.norm_words(replacement)
    return not (w and sv.find_phrase(ref, w))


def empty_acc():
    return {"occurrences": 0, "wrong_heard": 0, "wrong_unheard": 0, "correct_words": 0,
            "wrong_conf": [], "correct_conf": []}


def batch_a(a):
    """Separates calibration meetings (thresholds are set here) from held-out ones (frozen thresholds, scored once)."""
    plan = json.load(open(f"{a.s2}/plan.json"))
    cal = set(a.calibration.split(","))
    groups = {"calibration": empty_acc(), "heldout": empty_acc()}
    for j in plan["on"]:
        m = j["meeting"]
        g = groups["calibration" if m in cal else "heldout"]
        ref = sv.parse_ref(a.ann, m)
        terms = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]]
        hyp, conf = words_with_conf(f"{a.s2}/pass/words/{m}.json")
        ops = sv.align(ref, hyp)
        r2h = {o[1]: o[2] for o in ops if o[0] != "D" and o[1] is not None}
        in_term = set()
        for t in terms:
            for s in sv.find_phrase(ref, t):
                g["occurrences"] += 1
                idx = range(s, s + len(t))
                in_term.update(idx)
                ok = all(k in r2h and hyp[r2h[k]] == ref[k] for k in idx) and all(r2h[k + 1] == r2h[k] + 1 for k in range(s, s + len(t) - 1))
                if ok:
                    continue
                hs = [r2h[k] for k in idx if k in r2h]
                if not hs:
                    g["wrong_unheard"] += 1  # nothing was heard there: unreachable, but it stays in the recall ceiling
                else:
                    g["wrong_heard"] += 1
                    g["wrong_conf"].append([conf[h] for h in hs])
        for h in {o[2] for o in ops if o[0] == "M" and o[1] not in in_term}:
            g["correct_words"] += 1
            g["correct_conf"].append(conf[h])
    res = {"hard_ceiling": HARD}
    for name, g in groups.items():
        wrong_all = g["wrong_heard"] + g["wrong_unheard"]
        r = {"occurrences": g["occurrences"], "wrong_heard": g["wrong_heard"], "wrong_unheard": g["wrong_unheard"],
             "correct_words_outside_terms": g["correct_words"]}
        for lo in LOW:
            ok = sum(1 for c in g["wrong_conf"] if eligible(c, lo))
            r[f"eligible_wrong_{lo}"] = ok
            r[f"share_of_heard_wrong_{lo}"] = ok / max(1, g["wrong_heard"])
            r[f"recall_ceiling_{lo}"] = ok / max(1, wrong_all)  # unheard wrong occurrences stay in the denominator
            r[f"correct_candidates_{lo}"] = sum(1 for c in g["correct_conf"] if c < lo) / max(1, g["correct_words"])
        r["wrong_with_hard_word_0.9_sensitivity"] = sum(1 for c in g["wrong_conf"] if eligible(c, 0.8, 0.9)) / max(1, g["wrong_heard"])
        res[name] = r
    json.dump(res, open(f"{a.s2}/pass/batch-a.json", "w"), indent=1)
    print(json.dumps(res, indent=1))


def control_arm(a, ref, off_hyp, kind, name, term_lists):
    """One control run: contamination check, fixes retained by the pass, false fixes, and WER parts for the arm."""
    bad = contaminated(ref, term_lists)
    path = f"{a.s2}/pass/fixes/{kind}-{name}.json"
    fixes = json.load(open(path)) if os.path.exists(path) else []
    false = [f for f in fixes if fix_is_false(ref, f["replacement"])]
    out = sv.parse_hyp(f"{a.s2}/pass/{kind}/{name}.json")
    ops_off, ops_arm = sv.align(ref, off_hyp), sv.align(ref, out)
    return {"kind": kind, "name": name, "terms": len(term_lists), "contaminated_terms": len(bad),
            "fixes": len(fixes), "false_events": len(false),
            "false_examples": [{"from": f["from"], "replacement": f["replacement"]} for f in false[:5]],
            "errors_off": sv.wer(ref, ops_off)[1], "errors_arm": sv.wer(ref, ops_arm)[1],
            "ops_off": counts(ops_off), "ops_arm": counts(ops_arm)}


def batch_b(a):
    plan = json.load(open(f"{a.s2}/plan.json"))
    cal = set(a.calibration.split(","))
    ids = [j["meeting"] for j in plan["on"]]
    pad_terms = []
    if a.padding:
        pad_terms = [sv.norm_words(l) for l in open(a.padding, encoding="utf-8").read().splitlines() if l.strip()]
        if len(pad_terms) < 1000:
            raise SystemExit("E_PADDING_UNDER_1000")
    per = {}
    zero = lambda: dict(ro=0, rn=0, occ=0, eo=0, en=0, words=0, held=0, false_events=0, fixes=0, worse=0, meetings=0)
    tot = {"calibration": zero(), "heldout": zero()}
    for m in ids:
        ref = sv.parse_ref(a.ann, m)
        terms = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]]
        off, on = sv.parse_hyp(f"{a.s2}/off/{m}.json"), sv.parse_hyp(f"{a.s2}/pass/on/{m}.json")
        r = sv.score(ref, off, on, terms)
        arms = [control_arm(a, ref, off, "empty", m, [])]
        for j in plan["neg"]:
            if j["meeting"] == m:
                src = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{j['source']}.json"))["terms"]]
                arms.append(control_arm(a, ref, off, "neg", j["out"], src))
        if pad_terms:
            arms.append(control_arm(a, ref, off, "padonly", m, pad_terms))
        false_n = sum(x["false_events"] for x in arms)
        fixes_n = sum(x["fixes"] for x in arms)
        per[m] = {"group": "calibration" if m in cal else "heldout", "ref_words": r["ref_words"],
                  "occurrences": r["recall_off"]["occurrences"], "recall_off": r["recall_off"]["recalled"],
                  "recall_on": r["recall_on"]["recalled"], "wer_off": r["wer_off"], "wer_on": r["wer_on"],
                  "ops_off": counts(r["ops_off"]), "ops_on": counts(r["ops_on"]),
                  "heldout_events": len(r["heldout_events"]), "controls": arms,
                  "control_fixes": fixes_n, "control_false_events": false_n}
        t = tot[per[m]["group"]]
        t["ro"] += per[m]["recall_off"]; t["rn"] += per[m]["recall_on"]; t["occ"] += per[m]["occurrences"]
        t["eo"] += r["errors_off"]; t["en"] += r["errors_on"]; t["words"] += r["ref_words"]
        t["held"] += per[m]["heldout_events"]; t["false_events"] += false_n; t["fixes"] += fixes_n
        t["worse"] += 1 if r["wer_on"] > r["wer_off"] else 0; t["meetings"] += 1
    for t in tot.values():
        t.update(wer_off=t["eo"] / max(1, t["words"]), wer_on=t["en"] / max(1, t["words"]))
    json.dump({"per_meeting": per, "total": tot}, open(f"{a.s2}/pass/batch-b.json", "w"), indent=1)
    print(json.dumps({"total": tot}, indent=1))
    for m in ids:
        p = per[m]
        print(m, p["group"], f"recall {p['recall_off']}->{p['recall_on']}/{p['occurrences']}",
              f"wer {p['wer_off']*100:.2f}->{p['wer_on']*100:.2f}", f"heldout events {p['heldout_events']}",
              f"control fixes {p['control_fixes']} false {p['control_false_events']}")
        for x in p["controls"]:
            print("   ", x["kind"], x["name"], f"terms {x['terms']} contaminated {x['contaminated_terms']} fixes {x['fixes']} false {x['false_events']}",
                  f"errors {x['errors_off']}->{x['errors_arm']}", x["ops_off"], "->", x["ops_arm"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["a", "score"]); ap.add_argument("--s2", required=True); ap.add_argument("--ann", required=True)
    ap.add_argument("--calibration", default=",".join(CALIBRATION)); ap.add_argument("--padding")
    a = ap.parse_args()
    batch_a(a) if a.cmd == "a" else batch_b(a)
