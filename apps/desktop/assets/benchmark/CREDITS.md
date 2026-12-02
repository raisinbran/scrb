# Benchmark audio credit

This 35-second excerpt (00:00:10–00:00:45) is from the AMI Meeting Corpus, meeting ES2004a, file `ES2004a.Mix-Headset.wav`. The corpus is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Source: [AMI corpus audio](https://groups.inf.ed.ac.uk/ami/AMICorpusMirror/amicorpus/ES2004a/audio/ES2004a.Mix-Headset.wav). SHA-256: `3e2560b19bee6952c7c7ce041b0f1ea8a7ea9468044c4eea79d2a2c67e24ab0f`.

Reproduce the committed 16 kHz mono 16-bit PCM WAV with:

```sh
node apps/desktop/assets/benchmark/extract.mjs "$SCRB_DEV_ASSETS/downloads/ami/ES2004a.Mix-Headset.wav" apps/desktop/assets/benchmark/clip.wav
```

The source already has the target PCM format, so no sample-rate conversion was needed. The clip SHA-256 is `cf6685325bb800669ff1eec3003347ac948a88a4b377bc1fafe003bdbc4ad0f9`.

The installed credit is next to the clip at `resources/benchmark/CREDITS.md` (Windows) or `Scribe.app/Contents/Resources/benchmark/CREDITS.md` (macOS).
