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


def word_offsets(texts):
    """Start index of every apply word in the normalized word list (a word can normalize to 0, 1 or more words)."""
    offs, n = [], 0
    for t in texts:
        offs.append(n)
        n += len(sv.norm_words(t))
    offs.append(n)
    return offs


def ref_interval(ops, lo, hi):
    """Reference words aligned to baseline words lo..hi-1 (an insertion-only span has none). Returns (a, b) or None."""
    ris = [o[1] for o in ops if o[2] is not None and lo <= o[2] < hi and o[1] is not None]
    if ris:
        return min(ris), max(ris) + 1
    cursor = 0
    for o in ops:
        if o[2] is not None and o[2] >= lo:
            break
        if o[1] is not None:
            cursor = o[1] + 1
    return cursor, cursor


def interval_candidates(ops, iv, reach=2):
    """The aligned reference interval, plus versions widened over reference words that the baseline alignment
    deleted right beside it (a split or glued word aligns to one side only)."""
    deleted = {o[1] for o in ops if o[2] is None and o[1] is not None}
    a, b = iv
    lefts, rights = [a], [b]
    while len(lefts) <= reach and lefts[-1] - 1 in deleted:
        lefts.append(lefts[-1] - 1)
    while len(rights) <= reach and rights[-1] in deleted:
        rights.append(rights[-1] + 1)
    return [(x, y) for x in lefts for y in rights]


def apply_spans(base, spans):
    """The pass-on words rebuilt from the baseline and the retained fixes, and each fix's span in that output."""
    out, outs, i = [], [], 0
    for lo, hi, rep in spans:
        if lo < i:
            raise SystemExit("E_FIXES_OVERLAP")
        out += base[i:lo]
        new = sv.norm_words(rep)
        outs.append((len(out), len(out) + len(new)))
        out += new
        i = hi
    return out + base[i:], outs


def classify_fixes(ref, base, spans):
    """Judge every retained fix of one run at its place in the real pass-on alignment, in order, with each reference
    word owned by at most one fix. spans: (lo, hi, replacement) in baseline word coordinates.
    noop: the normalized text did not change. good: the new words equal the reference words there (aligned interval,
    or widened over adjacent reference deletions that no other fix owns). Otherwise false: right_to_wrong if the
    baseline words were right there, else wrong_to_different_wrong. A plural is a different word, so it is false."""
    on, outs = apply_spans(base, spans)
    ops_off, ops_on = sv.align(ref, base), sv.align(ref, on)
    # Reference words still represented by unchanged baseline speech belong to that speech; no fix may claim them.
    changed = lambda h: any(lo <= h < hi for lo, hi, _ in spans)
    owned = {o[1] for o in ops_off if o[0] == "M" and not changed(o[2])}
    res = []
    for (lo, hi, rep), (os_, oe) in zip(spans, outs):
        new, old = sv.norm_words(rep), base[lo:hi]
        if new == old:
            res.append("noop")
            continue
        cands = [c for c in interval_candidates(ops_on, ref_interval(ops_on, os_, oe))
                 if c[1] > c[0] and not owned.intersection(range(*c))]
        hit = next((c for c in cands if ref[c[0]:c[1]] == new), None)
        if hit:
            owned.update(range(*hit))
            res.append("good")
            continue
        was_right = any(ref[c[0]:c[1]] == old for c in interval_candidates(ops_off, ref_interval(ops_off, lo, hi)))
        res.append("right_to_wrong" if was_right else "wrong_to_different_wrong")
    return res, on


def load_fixes(a, kind, name):
    path = f"{a.s2}/pass/fixes/{kind}-{name}.json"
    if not os.path.exists(path):
        raise SystemExit(f"E_FIX_LOG_MISSING: {path}")
    return json.load(open(path))


def judge_fixes(a, ref, base, offs, kind, name, expected):
    """Tally one run's retained fixes. The rebuilt pass-on words must equal the run's written output."""
    fixes = load_fixes(a, kind, name)
    spans = [(offs[f["start"]], offs[f["end"]], f["replacement"]) for f in fixes]
    classes, on = classify_fixes(ref, base, spans)
    if on != expected:
        raise SystemExit(f"E_OUTPUT_MISMATCH: {kind}-{name}")
    tally = {"good": 0, "noop": 0, "right_to_wrong": 0, "wrong_to_different_wrong": 0}
    examples = []
    for f, c in zip(fixes, classes):
        tally[c] += 1
        if c in ("right_to_wrong", "wrong_to_different_wrong") and len(examples) < 5:
            examples.append({"kind": c, "from": f["from"], "replacement": f["replacement"]})
    tally["false"] = tally["right_to_wrong"] + tally["wrong_to_different_wrong"]
    tally["examples"] = examples
    return tally


def empty_acc():
    return {"occurrences": 0, "wrong_heard": 0, "wrong_unheard": 0, "correct_words": 0,
            "wrong_conf": [], "correct_conf": []}


def contiguous_confs(r2h, conf, idx):
    """Confidences of the contiguous baseline words the matcher would have to take as one candidate span: from the
    first to the last word heard for this occurrence, including words inserted between them. None if nothing was heard."""
    hs = [r2h[k] for k in idx if k in r2h]
    if not hs:
        return None
    return [conf[h] for h in range(min(hs), max(hs) + 1)]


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
        verified_baseline(a, m)  # same check as batch B: the words the matcher saw equal the original decode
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
                span = contiguous_confs(r2h, conf, idx)
                if span is None:
                    g["wrong_unheard"] += 1  # nothing was heard there: unreachable, but it stays in the recall ceiling
                else:
                    g["wrong_heard"] += 1
                    g["wrong_conf"].append(span)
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


def control_arm(a, ref, base, ops_off, offs, kind, name, term_lists):
    """One control run, judged against the verified baseline. A run whose term list touches the reference is rejected."""
    bad = contaminated(ref, term_lists)
    out = sv.parse_hyp(f"{a.s2}/pass/{kind}/{name}.json")
    tally = judge_fixes(a, ref, base, offs, kind, name, out)
    ops_arm = sv.align(ref, out)
    if kind == "empty" and (out != base or tally["good"] + tally["noop"] + tally["false"] != 0):
        raise SystemExit(f"E_EMPTY_CONTROL_CHANGED: {name}")
    return {"kind": kind, "name": name, "terms": len(term_lists), "contaminated_terms": len(bad),
            "rejected": bool(bad), "fixes": tally, "false_events": tally["false"],
            "errors_off": sv.wer(ref, ops_off)[1], "errors_arm": sv.wer(ref, ops_arm)[1],
            "ops_off": counts(ops_off), "ops_arm": counts(ops_arm)}


def verified_baseline(a, m):
    """The words the matcher saw, checked equal to the original decode's normalized words before anything is scored."""
    base, _ = words_with_conf(f"{a.s2}/pass/words/{m}.json")
    orig = sv.parse_hyp(f"{a.s2}/off/{m}.json")
    if base != orig:
        k = next((i for i, (x, y) in enumerate(zip(base, orig)) if x != y), min(len(base), len(orig)))
        raise SystemExit(f"E_BASELINE_MISMATCH: {m} differs at word {k} ({len(base)} vs {len(orig)} words)")
    texts = [seg["text"] for seg in json.load(open(f"{a.s2}/pass/words/{m}.json"))["transcription"]]
    return base, word_offsets(texts)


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
    zero = lambda: dict(ro=0, rn=0, occ=0, eo=0, en=0, words=0, held=0, false_events=0, fixes=0, worse=0, meetings=0,
                        own_false=0, rejected_controls=0)
    tot = {"calibration": zero(), "heldout": zero()}
    for m in ids:
        ref = sv.parse_ref(a.ann, m)
        terms = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]]
        off, offs = verified_baseline(a, m)
        on = sv.parse_hyp(f"{a.s2}/pass/on/{m}.json")
        r = sv.score(ref, off, on, terms)
        ops_off = r["ops_off"]
        own = judge_fixes(a, ref, off, offs, "on", m, on)
        arms = [control_arm(a, ref, off, ops_off, offs, "empty", m, [])]
        for j in plan["neg"]:
            if j["meeting"] == m:
                src = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{j['source']}.json"))["terms"]]
                arms.append(control_arm(a, ref, off, ops_off, offs, "neg", j["out"], src))
        if pad_terms:
            arms.append(control_arm(a, ref, off, ops_off, offs, "padonly", m, pad_terms))
        valid = [x for x in arms if not x["rejected"]]
        false_n = sum(x["false_events"] for x in valid)
        fixes_n = sum(sum(x["fixes"][k] for k in ("good", "noop", "false")) for x in valid)
        per[m] = {"group": "calibration" if m in cal else "heldout", "ref_words": r["ref_words"],
                  "occurrences": r["recall_off"]["occurrences"], "recall_off": r["recall_off"]["recalled"],
                  "recall_on": r["recall_on"]["recalled"], "wer_off": r["wer_off"], "wer_on": r["wer_on"],
                  "ops_off": counts(r["ops_off"]), "ops_on": counts(r["ops_on"]),
                  "heldout_events": len(r["heldout_events"]), "own_term_fixes": own, "own_false": own["false"],
                  "controls": arms, "rejected_controls": len(arms) - len(valid),
                  "control_fixes": fixes_n, "control_false_events": false_n}
        t = tot[per[m]["group"]]
        t["ro"] += per[m]["recall_off"]; t["rn"] += per[m]["recall_on"]; t["occ"] += per[m]["occurrences"]
        t["eo"] += r["errors_off"]; t["en"] += r["errors_on"]; t["words"] += r["ref_words"]
        t["held"] += per[m]["heldout_events"]; t["false_events"] += false_n; t["fixes"] += fixes_n
        t["worse"] += 1 if r["wer_on"] > r["wer_off"] else 0; t["meetings"] += 1
        t["own_false"] += own["false"]; t["rejected_controls"] += per[m]["rejected_controls"]
    for t in tot.values():
        t.update(wer_off=t["eo"] / max(1, t["words"]), wer_on=t["en"] / max(1, t["words"]))
    json.dump({"per_meeting": per, "total": tot}, open(f"{a.s2}/pass/batch-b.json", "w"), indent=1)
    print(json.dumps({"total": tot}, indent=1))
    for m in ids:
        p = per[m]
        print(m, p["group"], f"recall {p['recall_off']}->{p['recall_on']}/{p['occurrences']}",
              f"wer {p['wer_off']*100:.2f}->{p['wer_on']*100:.2f}", f"heldout events {p['heldout_events']}",
              f"own false {p['own_false']} control fixes {p['control_fixes']} false {p['control_false_events']} rejected {p['rejected_controls']}")
        for x in p["controls"]:
            print("   ", x["kind"], x["name"], f"terms {x['terms']} contaminated {x['contaminated_terms']} {'REJECTED' if x['rejected'] else ''} false {x['false_events']}",
                  f"errors {x['errors_off']}->{x['errors_arm']}", x["ops_off"], "->", x["ops_arm"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["a", "score"]); ap.add_argument("--s2", required=True); ap.add_argument("--ann", required=True)
    ap.add_argument("--calibration", default=",".join(CALIBRATION)); ap.add_argument("--padding")
    a = ap.parse_args()
    batch_a(a) if a.cmd == "a" else batch_b(a)
