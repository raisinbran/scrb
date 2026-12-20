"""Repeat-typo fix, public-data test (docs/plans/repeat-typo-fix-20261208.md, section 5A). Stdlib only, offline.
  python3 repeat_typo_eval.py learn --s2 DIR --ann ANN_WORDS_DIR [--padding FILE]
  python3 repeat_typo_eval.py score --s2 DIR --ann ANN_WORDS_DIR
learn: forms are learned ONLY from the earlier meetings of each series (what a user would have corrected: the
  heard words where a term of that meeting was said but not heard right); later meetings of the series are the targets.
score: judges every retained fix of the repeat_typo_apply.mts arms at its place in the real pass-on alignment
  (vocab_pass_score.classify_fixes) and reports exposure, forms, fixes, false fixes, recall, WER and timing apart.
Bars (each reported apart): 0 false automatic fixes in every control and every target; WER not higher in any
  meeting; every arm matches in under 50 ms. Coverage: at least one target, a foreign-series control and a large
  control of 1,000+ real form-to-term mappings (counted after the target's reference exclusions) for every target,
  and a phrase list given to the guard. A failed bar is FAIL; otherwise short coverage is INCONCLUSIVE, never PASS."""
import sys, os, json, argparse, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_vocab_eval as sv
import vocab_pass_score as vps

MATCH_MS_BAR = 50
MIN_REAL_MAPPINGS = 1000


def series_of(meeting):
    return re.sub(r"[a-z]$", "", meeting)


def split_series(ids):
    """series -> (sources, targets): the first half (at least one) are the earlier source meetings."""
    out = {}
    for s in sorted({series_of(m) for m in ids}):
        ms = sorted(m for m in ids if series_of(m) == s)
        if len(ms) < 2:
            continue  # no later meeting to score
        k = max(1, len(ms) // 2)
        out[s] = (ms[:k], ms[k:])
    return out


def heard_forms(ref, hyp, term):
    """Heard forms (word lists, 1 to 4 words) for occurrences of term that were heard but not right, plus counts."""
    ops = sv.align(ref, hyp)
    r2h = {o[1]: o[2] for o in ops if o[0] != "D" and o[1] is not None}
    matched_h = set(r2h.values())
    forms, wrong_heard, unheard, total = [], 0, 0, 0
    for s in sv.find_phrase(ref, term):
        total += 1
        idx = range(s, s + len(term))
        ok = all(k in r2h and hyp[r2h[k]] == ref[k] for k in idx) and all(r2h[k + 1] == r2h[k] + 1 for k in range(s, s + len(term) - 1))
        if ok:
            continue
        hs = [r2h[k] for k in idx if k in r2h]
        if not hs:
            unheard += 1
            continue
        wrong_heard += 1
        lo, hi = min(hs), max(hs)
        # Words the engine added right beside the span (a split heard word) belong to the heard form.
        while lo - 1 >= 0 and lo - 1 not in matched_h:
            lo -= 1
        while hi + 1 < len(hyp) and hi + 1 not in matched_h:
            hi += 1
        form = hyp[lo:hi + 1]
        if form != term and 1 <= len(form) <= 4:
            forms.append(form)
    return forms, wrong_heard, unheard, total


def mismatch_forms(ref, hyp):
    """Every real mismatch: each run of 1 to 4 heard words that do not match the reference at their aligned place
    (plan 5A iii). Not limited to the meeting's named terms. Returned as space-joined forms."""
    ops = sv.align(ref, hyp)
    wrong = set()
    for o in ops:
        if o[0] == "D" or o[2] is None:
            continue
        if o[1] is None or hyp[o[2]] != ref[o[1]]:
            wrong.add(o[2])
    forms, run = set(), []
    for i in range(len(hyp) + 1):
        if i in wrong:
            run.append(i)
            continue
        if 1 <= len(run) <= 4:
            forms.add(" ".join(hyp[j] for j in run))
        run = []
    return forms


def baseline(a, m):
    path = f"{a.s2}/pass/words/{m}.json"
    if not os.path.exists(path):
        raise SystemExit(f"E_BASELINE_MISSING: {path} (run vocab_pass_apply.mts first)")
    words, _ = vps.words_with_conf(path)
    return words


def learn(a):
    plan = json.load(open(f"{a.s2}/plan.json"))
    ids = [j["meeting"] for j in plan["on"]]
    os.makedirs(f"{a.s2}/repeat/exclude", exist_ok=True)
    learned = {"series": {}, "mismatchOnly": {}, "padding": []}
    for s, (src, tgt) in split_series(ids).items():
        forms_by_term = {}
        mismatches = set()
        for m in src:
            ref = sv.parse_ref(a.ann, m)
            hyp = vps.verified_baseline(a, m)[0]
            mismatches |= mismatch_forms(ref, hyp)
            for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]:
                words = sv.norm_words(t)
                if not words:
                    continue
                forms, _, _, _ = heard_forms(ref, hyp, words)
                bucket = forms_by_term.setdefault(t, set())
                for f in forms:
                    bucket.add(" ".join(f))
        terms = [{"id": f"{s}:{i}", "term": t, "forms": sorted(f)} for i, (t, f) in enumerate(sorted(forms_by_term.items())) if f]
        if terms:
            learned["series"][s] = {"sources": src, "targets": tgt, "terms": terms, "mismatches": sorted(mismatches)}
        elif mismatches:
            # Real mismatches but no named-term form: not a target series, but its mismatches still feed other series' controls.
            learned["mismatchOnly"][s] = sorted(mismatches)
    if a.padding:
        learned["padding"] = [l.strip() for l in open(a.padding, encoding="utf-8") if l.strip()]
    # Control terms that occur in a target's reference are excluded from that target's controls.
    all_terms = {t["term"] for s in learned["series"].values() for t in s["terms"]}
    for s in learned["series"].values():
        for m in s["targets"]:
            ref = sv.parse_ref(a.ann, m)
            bad = sorted(t for t in all_terms if sv.find_phrase(ref, sv.norm_words(t)))
            json.dump([t.lower() for t in bad], open(f"{a.s2}/repeat/exclude/{m}.json", "w"))
    json.dump(learned, open(f"{a.s2}/repeat/learned.json", "w"), indent=1)
    n = sum(len(t["forms"]) for s in learned["series"].values() for t in s["terms"])
    m = sum(len(s["mismatches"]) for s in learned["series"].values()) + sum(len(v) for v in learned["mismatchOnly"].values())
    print(f"series with targets: {len(learned['series'])}; learned forms: {n}; mismatch forms: {m}; padding forms: {len(learned['padding'])}")


def judge_arm(a, ref, base, offs, kind, name):
    out = sv.parse_hyp(f"{a.s2}/pass/{kind}/{name}.json")
    t = vps.judge_fixes(a, ref, base, offs, kind, name, out)
    ops_off, ops_arm = sv.align(ref, base), sv.align(ref, out)
    t.update(errors_off=sv.wer(ref, ops_off)[1], errors_arm=sv.wer(ref, ops_arm)[1],
             ops_off=vps.counts(ops_off), ops_arm=vps.counts(ops_arm))
    return t


def verdict(tot, gaps):
    """FAIL if any bar fails (a false fix is decisive whatever the coverage); else INCONCLUSIVE on any coverage gap."""
    bars = {"zero_false": "PASS" if tot["false"] == 0 and tot["control_false"] == 0 else "FAIL",
            "wer_not_higher": "PASS" if tot["wer_worse"] == 0 else "FAIL",
            "under_50ms": "PASS" if tot["max_match_ms"] < MATCH_MS_BAR else "FAIL"}
    if "FAIL" in bars.values():
        return "FAIL", bars
    return ("INCONCLUSIVE" if gaps else "PASS"), bars


def score(a):
    learned = json.load(open(f"{a.s2}/repeat/learned.json"))
    timing = json.load(open(f"{a.s2}/repeat/timing.json"))
    meta = timing.get("meta", {})
    gaps = []
    if not meta.get("phrases"):
        gaps.append("no everyday-phrase list was given to the guard")
    per, tot = {}, dict(targets=0, exposure=0, forms=0, fixes=0, good=0, false=0, suggestions=0,
                        recall_num=0, recall_den=0, control_fixes=0, control_false=0, wer_worse=0,
                        max_match_ms=0, min_real_mappings=None)
    for s, info in learned["series"].items():
        for m in info["targets"]:
            ref = sv.parse_ref(a.ann, m)
            base, offs = vps.verified_baseline(a, m)
            on = judge_arm(a, ref, base, offs, "rt-on", m)
            den = num = 0
            for t in info["terms"]:
                _, wh, un, _ = heard_forms(ref, base, sv.norm_words(t["term"]))
                den += wh + un
            num = on["good"]
            tm = timing[f"rt-on:{m}"]
            synth = meta.get("synthetic", {}).get(m, {"rounds": 0, "realMappings": 0})
            controls = [("foreign", f"{m}__{other}") for other in learned["series"] if other != s]
            if not controls:
                gaps.append(f"{m}: no foreign-series control (needs a second series)")
            controls += [("synth", f"{m}__r{k}") for k in range(synth["rounds"])]
            if synth["realMappings"] < MIN_REAL_MAPPINGS:
                gaps.append(f"{m}: large control has {synth['realMappings']} real mappings after exclusions, "
                            f"under {MIN_REAL_MAPPINGS}")
            if f"rt-pad:{m}" in timing:
                controls.append(("pad", m))
            ctl = []
            for kind, name in controls:
                arm = judge_arm(a, ref, base, offs, f"rt-{kind}", name)
                arm["name"] = f"{kind}:{name}"
                arm["suggestions"] = timing[f"rt-{kind}:{name}"]["suggestions"]
                arm["match_ms"] = timing[f"rt-{kind}:{name}"]["matchMs"]
                ctl.append(arm)
            wer_off, wer_on = on["errors_off"] / max(1, len(ref)), on["errors_arm"] / max(1, len(ref))
            max_ms = max([tm["matchMs"]] + [c["match_ms"] for c in ctl])
            per[m] = {"series": s, "learned_forms": tm["forms"], "exposure": tm["fixes"] + tm["suggestions"],
                      "fixes": tm["fixes"], "good": on["good"], "noop": on["noop"], "false": on["false"],
                      "false_examples": on["examples"], "suggestions": tm["suggestions"],
                      "wrong_occurrences": den, "recall": (num / den) if den else None,
                      "wer_off": wer_off, "wer_on": wer_on, "ops_off": on["ops_off"], "ops_on": on["ops_arm"],
                      "match_ms": tm["matchMs"], "max_match_ms": max_ms, "build_ms": tm["buildMs"],
                      "real_mappings": synth["realMappings"],
                      "controls": [{"name": c["name"], "fixes": c["good"] + c["noop"] + c["false"], "false": c["false"],
                                    "suggestions": c["suggestions"], "match_ms": c["match_ms"],
                                    "errors": [c["errors_off"], c["errors_arm"]]} for c in ctl]}
            t = tot
            t["targets"] += 1; t["exposure"] += per[m]["exposure"]; t["forms"] += tm["forms"]
            t["fixes"] += tm["fixes"]; t["good"] += on["good"]; t["false"] += on["false"]
            t["suggestions"] += tm["suggestions"]; t["recall_num"] += num; t["recall_den"] += den
            t["control_fixes"] += sum(c["good"] + c["noop"] + c["false"] for c in ctl)
            t["control_false"] += sum(c["false"] for c in ctl)
            t["wer_worse"] += 1 if wer_on > wer_off else 0
            t["max_match_ms"] = max(t["max_match_ms"], max_ms)
            prev = t["min_real_mappings"]
            t["min_real_mappings"] = synth["realMappings"] if prev is None else min(prev, synth["realMappings"])
    if tot["targets"] == 0:
        gaps.append("no target meeting was scored (no series has learned forms and a later meeting)")
    result, bars = verdict(tot, gaps)
    res = {"verdict": result, "bars": bars, "coverage_gaps": gaps, "total": tot, "per_meeting": per}
    json.dump(res, open(f"{a.s2}/repeat/results.json", "w"), indent=1)
    print(json.dumps({"verdict": result, "bars": bars, "coverage_gaps": gaps, "total": tot}, indent=1))
    for m, p in per.items():
        print(m, p["series"], f"forms {p['learned_forms']} exposure {p['exposure']} fixes {p['fixes']} good {p['good']} false {p['false']} "
              f"suggestions {p['suggestions']} recall {p['good']}/{p['wrong_occurrences']} wer {p['wer_off']*100:.2f}->{p['wer_on']*100:.2f} "
              f"match {p['match_ms']} ms (max {p['max_match_ms']} ms); real mappings {p['real_mappings']}; "
              f"controls fixes {sum(c['fixes'] for c in p['controls'])} false {sum(c['false'] for c in p['controls'])}")
    return result


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["learn", "score"]); ap.add_argument("--s2", required=True)
    ap.add_argument("--ann", required=True); ap.add_argument("--padding")
    a = ap.parse_args()
    learn(a) if a.cmd == "learn" else score(a)
