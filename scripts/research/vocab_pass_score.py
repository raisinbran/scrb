"""Slice 2 scoring of the vocabulary correction pass (docs/plans/vocabulary-correction-pass-20261128.md, section 5).
Stdlib only, offline, reads text files only.
  python3 vocab_pass_score.py a     --s2 DIR --ann ANN_WORDS_DIR   # batch A: how well confidence separates errors
  python3 vocab_pass_score.py score --s2 DIR --ann ANN_WORDS_DIR   # batch B: the pass-on and negative outputs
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


def batch_a(a):
    plan = json.load(open(f"{a.s2}/plan.json"))
    wrong_min, right_all = [], []
    deleted = occ_total = 0
    for j in plan["on"]:
        m = j["meeting"]
        ref = sv.parse_ref(a.ann, m)
        terms = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]]
        hyp, conf = words_with_conf(f"{a.s2}/pass/words/{m}.json")
        ops = sv.align(ref, hyp)
        r2h = {o[1]: o[2] for o in ops if o[0] != "D" and o[1] is not None}
        in_term = set()
        for t in terms:
            for s in sv.find_phrase(ref, t):
                occ_total += 1
                idx = range(s, s + len(t))
                in_term.update(idx)
                ok = all(k in r2h and hyp[r2h[k]] == ref[k] for k in idx) and all(r2h[k + 1] == r2h[k] + 1 for k in range(s, s + len(t) - 1))
                if ok:
                    continue
                hs = [r2h[k] for k in idx if k in r2h]
                if not hs:
                    deleted += 1  # nothing was heard there, so the pass cannot reach it
                else:
                    wrong_min.append(min(conf[h] for h in hs))
        matched_h = {o[2] for o in ops if o[0] == "M" and o[1] not in in_term}
        right_all += [conf[h] for h in matched_h]
    res = {"occurrences": occ_total, "wrong_with_heard_words": len(wrong_min), "wrong_unheard": deleted,
           "correct_words_outside_terms": len(right_all)}
    for lo in LOW:
        res[f"wrong_below_{lo}"] = sum(1 for c in wrong_min if c < lo) / max(1, len(wrong_min))
        res[f"correct_below_{lo}"] = sum(1 for c in right_all if c < lo) / max(1, len(right_all))
    for hard in (0.85, 0.9):
        res[f"wrong_below_{hard}"] = sum(1 for c in wrong_min if c < hard) / max(1, len(wrong_min))
    json.dump(res, open(f"{a.s2}/pass/batch-a.json", "w"), indent=1)
    print(json.dumps(res, indent=1))


def batch_b(a):
    plan = json.load(open(f"{a.s2}/plan.json"))
    ids = [j["meeting"] for j in plan["on"]]
    per, tot = {}, dict(ro=0, rn=0, occ=0, eo=0, en=0, words=0, held=0, neg=0, pad=0, uhours=0.0, nhours=0.0, worse_pairs=0)
    for m in ids:
        ref = sv.parse_ref(a.ann, m)
        terms = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{m}.json"))["terms"]]
        off, on = sv.parse_hyp(f"{a.s2}/off/{m}.json"), sv.parse_hyp(f"{a.s2}/pass/on/{m}.json")
        r = sv.score(ref, off, on, terms)
        negs = []
        for j in plan["neg"]:
            if j["meeting"] != m:
                continue
            src = [sv.norm_words(t) for t in json.load(open(f"{a.s2}/terms/{j['source']}.json"))["terms"]]
            hyp = sv.parse_hyp(f"{a.s2}/pass/neg/{j['out']}.json")
            base = sv.parse_hyp(f"{a.s2}/off/{m}.json")
            # An event is a foreign term that the pass put there: it is in the output and was not in the hint-off words.
            before = {" ".join(t): len(sv.find_phrase(base, t)) for t in src}
            after = {" ".join(t): len(sv.find_phrase(hyp, t)) for t in src}
            new = {k: after[k] - before[k] for k in after if after[k] > before[k]}
            negs.append({"source": j["source"], "new_term_occurrences": new, "events": sum(new.values())})
        timing = json.load(open(f"{a.s2}/pass/timing.json")) if os.path.exists(f"{a.s2}/pass/timing.json") else {}
        pad = timing.get(f"{m}+padding", {}).get("fixes", 0)
        nev = sum(n["events"] for n in negs)
        per[m] = {"ref_words": r["ref_words"], "occurrences": r["recall_off"]["occurrences"], "recall_off": r["recall_off"]["recalled"],
                  "recall_on": r["recall_on"]["recalled"], "wer_off": r["wer_off"], "wer_on": r["wer_on"],
                  "heldout_events": len(r["heldout_events"]), "neg_events": nev, "padding_fixes": pad}
        t = tot
        t["ro"] += per[m]["recall_off"]; t["rn"] += per[m]["recall_on"]; t["occ"] += per[m]["occurrences"]
        t["eo"] += r["errors_off"]; t["en"] += r["errors_on"]; t["words"] += r["ref_words"]
        t["held"] += per[m]["heldout_events"]; t["neg"] += nev; t["pad"] += pad
        t["worse_pairs"] += 1 if r["wer_on"] > r["wer_off"] else 0
    tot.update(wer_off=tot["eo"] / tot["words"], wer_on=tot["en"] / tot["words"])
    json.dump({"per_meeting": per, "total": tot}, open(f"{a.s2}/pass/batch-b.json", "w"), indent=1)
    print(json.dumps({"total": tot}, indent=1))
    for m in ids:
        p = per[m]
        print(m, f"recall {p['recall_off']}->{p['recall_on']}/{p['occurrences']}", f"wer {p['wer_off']*100:.2f}->{p['wer_on']*100:.2f}",
              f"heldout {p['heldout_events']} neg {p['neg_events']} padding fixes {p['padding_fixes']}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["a", "score"]); ap.add_argument("--s2", required=True); ap.add_argument("--ann", required=True)
    a = ap.parse_args()
    batch_a(a) if a.cmd == "a" else batch_b(a)
