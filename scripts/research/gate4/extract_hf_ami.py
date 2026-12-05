"""Extracts the AMI test meetings from the Hugging Face dataset diarizers-community/ami (ihm, test split).

Usage: python -I extract_hf_ami.py <parquet_dir> <out_dir>
Needs pyarrow and ffmpeg. Writes <out_dir>/wav/mNN.wav (16 kHz mono) and <out_dir>/ref/mNN.txt
("<start> <end> <speaker>") with meetings numbered by length. The dataset carries no meeting names.
"""
import glob
import os
import subprocess
import sys

import pyarrow.parquet as pq

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out + "/wav", exist_ok=True)
os.makedirs(out + "/ref", exist_ok=True)
rows = []
for f in sorted(glob.glob(src + "/test-*.parquet")):
    pf = pq.ParquetFile(f)
    for rg in range(pf.num_row_groups):
        for r in pf.read_row_group(rg).to_pylist():
            rows.append((max(r["timestamps_end"]), r))
rows.sort(key=lambda x: x[0])
for i, (dur, r) in enumerate(rows):
    mid = f"m{i:02d}"
    raw = f"{out}/wav/{mid}.src"
    with open(raw, "wb") as fh:
        fh.write(r["audio"]["bytes"])
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", raw, "-ac", "1", "-ar", "16000", f"{out}/wav/{mid}.wav"], check=True)
    os.remove(raw)
    with open(f"{out}/ref/{mid}.txt", "w") as fh:
        for s, e, k in zip(r["timestamps_start"], r["timestamps_end"], r["speakers"]):
            fh.write(f"{s} {e} {k}\n")
    print(mid, round(dur), len(set(r["speakers"])))
