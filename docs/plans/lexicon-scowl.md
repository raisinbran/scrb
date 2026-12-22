# Word list for the vocabulary guard: SCOWL

Status: proposal. The list file is not committed; the owner approved the download on 2026-12-18.

## Choice

SCOWL (Spell Checker Oriented Word Lists, Kevin Atkinson, wordlist.aspell.net). Snapshot checked: the 2016-era SCOWL data as repackaged in the npm package `wordlist-english` 1.2.1 (MIT wrapper; SCOWL notice in its `Copyright` file).

Licence: a permissive notice. Use, copy, modify, distribute and sell the lists and their output for any purpose is allowed without fee, provided the copyright notice and the permission notice appear in all copies and in supporting documentation. Some sources inside SCOWL have their own notices (for example public-domain Moby), all collected in that same `Copyright` file. Shipping the whole file satisfies it.

## Lists built (lower case, one word per line, sorted, unique; English plus American, levels up to N)

| Level | Words   | Size                                 | SHA-256                                                          |
| ----- | ------- | ------------------------------------ | ---------------------------------------------------------------- |
| 60    | 76,933  | 730,945 bytes (about 205 KB gzipped) | c91927e2d3d53ac06f94dea61053804360f61ca3e9d988564bc162250204d4bc |
| 70    | 111,630 | 1,091,954 bytes                      | d2263940042d0b0801abf093a745a24406cbc56b458463350a14c2c750e8ec24 |

Level 60 has `whiteboard` and `hmm`; neither level has `dvd`, `rsi` or contractions, which the guard rules (PR 740) now cover without listing them.

## Bundling

- Ship the chosen list as a resource file, for example `resources/lexicon/scowl-us-60.txt`.
- Put the full SCOWL `Copyright` text in the app's third-party licence notice, next to the list.
- Never commit anything but the list and notice; no download at runtime.
- Recommendation: level 70 for coverage of rarer real words (fewer false fixes), since 1 MB is small; the re-score decides.
