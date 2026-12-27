"""Speaker labelling whole against in pieces, on one series of the AMI test meetings.

Usage: python -I run.py <work> <series 0-3> <long|single>
<work> holds wav/ and ref/ from ../gate4/extract_hf_ami.py. Prints one JSON line per recording and
variant, also as a GitHub notice. Scoring follows ../gate4/score_der_dir.py: 10 ms frames, overlap
counted, 0.25 s collar, best one-to-one mapping. Scores and timings only.
"""
import glob
import importlib.util
import json
import os
import subprocess
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("sd", os.path.join(HERE, "..", "..", "eval", "score_der.py"))
sd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sd)


def series_of(work):
    """Meetings that share speakers belong to one series; the dataset names no meetings."""
    groups = []
    for path in sorted(glob.glob(f"{work}/ref/m*.txt")):
        people = {k for _, _, k in sd.load_hypothesis(path)}
        name = os.path.basename(path)[:-4]
        same = [g for g in groups if g[0] & people]
        merged = (people.union(*[g[0] for g in same]), sum([g[1] for g in same], []) + [name])
        groups = [g for g in groups if g not in same] + [merged]
    groups = sorted(sorted(g[1]) for g in groups)
    if [len(g) for g in groups] != [4, 4, 4, 4]:
        raise SystemExit(f"expected 4 series of 4, found {groups}")
    return groups


def join(work, names, out):
    """One recording and one reference from several meetings, end to end, with a plain 44-byte header."""
    os.makedirs(f"{work}/in", exist_ok=True)
    at = 0
    with wave.open(f"{work}/in/{out}.wav", "wb") as w, open(f"{work}/in/{out}.ref", "w") as ref:
        w.setparams((1, 2, 16000, 0, "NONE", ""))
        for name in names:
            with wave.open(f"{work}/wav/{name}.wav") as r:
                assert r.getparams()[:3] == (1, 2, 16000)
                frames = r.readframes(r.getnframes())
            for s, e, k in sd.load_hypothesis(f"{work}/ref/{name}.txt"):
                ref.write(f"{s + at} {e + at} {k}\n")
            w.writeframes(frames)
            at += len(frames) / 32000
    return at


def score(ref_path, hyp_path, collar=0.25):
    ref, hyp = sd.load_hypothesis(ref_path), sd.load_hypothesis(hyp_path)
    n = int(max(e for _, e, _ in ref + hyp) / sd.FRAME) + 1
    rf, hf = sd.to_frames(ref, n), sd.to_frames(hyp, n)
    scored = [True] * n
    c = int(collar / sd.FRAME)
    for s, e, _ in ref:
        for edge in (int(s / sd.FRAME), int(e / sd.FRAME)):
            for i in range(max(0, edge - c), min(n, edge + c)):
                scored[i] = False
    overlap = {}
    for i in range(n):
        if scored[i]:
            for r in rf[i]:
                for h in hf[i]:
                    overlap[(r, h)] = overlap.get((r, h), 0) + 1
    people, voices = {k for _, _, k in ref}, {k for _, _, k in hyp}
    mapping = sd.best_mapping(people, voices, overlap)
    total = miss = false = wrong = 0
    each = {p: [0, 0] for p in people}
    for i in range(n):
        if not scored[i]:
            continue
        r, h = rf[i], hf[i]
        right = 0
        for p in r:
            hit = mapping.get(p) in h
            right += hit
            each[p][0] += 1
            each[p][1] += hit
        total += len(r)
        miss += max(0, len(r) - len(h))
        false += max(0, len(h) - len(r))
        wrong += min(len(r), len(h)) - right
    return {
        "people": len(people), "found": len(voices),
        "total": total, "miss": miss, "false": false, "wrong": wrong,
        "error": round(100 * (miss + false + wrong) / total, 2),
        # Seconds spoken and the share labelled right, quietest person first.
        "each": [[round(t / 100), round(100 * ok / max(1, t), 1)] for t, ok in sorted(each.values())],
    }


def main():
    work, series, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]
    names = series_of(work)[series]
    jobs = [(f"L{series}", names, 3)] if kind == "long" else [(n, [n], 1) for n in names]
    for name, parts, scale in jobs:
        length = join(work, parts, name)
        wav, ref = f"{work}/in/{name}.wav", f"{work}/in/{name}.ref"
        for times in (0, scale):
            out = f"{work}/out-{times}"
            with open(f"{work}/log.txt", "w+") as log, open(f"{work}/answer.txt", "w+") as answer:
                child = subprocess.Popen(
                    ["node", "--import", "tsx", f"{HERE}/label.mts", wav, str(times), out, name],
                    stdout=answer, stderr=log)
                # Peak memory of the largest process below this one, which is the speaker tool.
                _, status, usage = os.wait4(child.pid, 0)
                if status:
                    log.seek(0)
                    raise SystemExit(log.read()[-3000:])
                answer.seek(0)
                info = json.loads(answer.read().strip().splitlines()[-1])
            peak = usage.ru_maxrss // 1024
            for variant in ("asis", "joined") if times else ("asis",):
                row = {
                    "recording": name, "meetings": parts, "minutes": round(length / 60, 1),
                    "variant": {"asis": "pieces", "joined": "pieces-joined-first"}[variant] if times else "whole",
                    "pieces": info["minutes"], "seconds": info["seconds"], "raw_voices": info["voices"],
                    "peak_mb": peak, **score(ref, f"{out}/{variant}/{name}.txt"),
                }
                line = json.dumps(row)
                print(line)
                print(f"::notice title=result::{line}", flush=True)
                with open(f"{work}/results.jsonl", "a") as f:
                    f.write(line + "\n")


main()
