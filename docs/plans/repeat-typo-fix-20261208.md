# Repeat-typo fix: learn from the user's own corrections

**Status:** plan, revision 3 (earlier revisions rejected by independent review; every finding accepted, see section 8). Replaces the guessing pass in [vocabulary-correction-pass-20261128.md](vocabulary-correction-pass-20261128.md), which failed its slice 2 bars (held-out recall ceiling 5.6 to 9% against 30%; 3 false fixes from control lists against 0). Owner direction (2026-12-08): no help needed for never-seen typos, but proper nouns and acronyms that are mis-typed the same way across many meetings must stop repeating. This is not a revival of fuzzy matching.

## 1. What is built

When a user has taught the app that a spelling X means term Y (a learned misheard form, saved from the user's own corrections), later meetings fix X to Y on their own **only when X passes every safety test in section 3**. Everything else (real words, mixed forms, anything uncertain) is offered as a suggestion the user accepts. No guessing, no fuzzy matching, no confidence gate.

## 2. Evidence and its limits (public AMI meetings, 13 meetings, 90 term occurrences heard wrong; counts in `~/scrb-dev-assets/eval-vocab/s2/pass/repeat-forms.json`)

- 32 of the 90 (36%) repeated a form already seen **earlier in the same meeting**. Adding earlier meetings of the series raised that only to 33. So this data shows within-meeting repeats; it does **not** show a benefit in later meetings (about 1 extra catch in 90). The benefit across meetings is unmeasured and section 5 measures it before anything ships.
- 88% of the repeats were confident, so the old "only unsure words" gate would have blocked them; there is no such gate here.
- 74 of 90 wrong forms were ordinary words; replacing every learned form changed about 200 correct words to fix about 30 wrong ones. Even among the 11 non-ordinary forms, 2 broke correct places because the test dictionary was too small. **Absence from a word list does not make a form a typo**, so the rule below is deliberately narrower than "not common".
- Limit: the test terms were invented and mostly misheard as ordinary words. The user's real names and acronyms may differ; the agent cannot read the user's recordings.

## 3. Design

### 3.1 Which forms exist

Only accepted learned forms of **enabled** terms (user-confirmed corrections). Forms created by an automatic fix never teach (3.7).

### 3.2 Literal matching, not the existing letter key

The existing matcher joins words and strips spaces, punctuation and accents. That is too loose here. Slice 1 adds a separate **exact-form path** that compares token sequences:

- Each transcript token and each form token is normalized only by Unicode NFC, lower case, curly to straight apostrophe, and trimming leading and trailing punctuation of that token. Internal characters are kept: `u.s.a` and `usa`, `e-mail` and `email`, `café` and `cafe` are different tokens, each its own learned form.
- A span is 1 to 4 adjacent tokens on one track with gaps under 500 ms; tokens the user edited are never used.

### 3.3 When a form may fix automatically (all must hold)

1. The form maps to **one** enabled term, and is not equal to any term's spelling or any other term's learned form (conflict, either direction).
2. No other learned form overlaps the same span; if two forms could match overlapping spans, neither fixes automatically.
3. **Every token** of the form fails a broad lexical guard: the guard is a licensed full-lexicon word list (a large dictionary-size list with inflections, not a 10,000-word frequency list) plus a hand-kept list of everyday multiword phrases. A form with any real word in it (mixed) is suggestion only.
4. The guard is present and loaded. If it is missing or fails to load, nothing fixes automatically (fail closed).
5. The user has not opted the form out (3.6).

A form that fails any rule is a **suggestion**. Only **rule 3 (the lexical guard) can be overridden**, and only by an explicit per-form opt-in recorded with the form ("this word is mine, fix it automatically"), subject to owner approval of that setting. **Non-overridable, whatever the opt-in says:** a missing or unloaded guard (fail closed), a conflict with another term or form (rule 1), overlap with another form (rule 2), a manual edit of those words, and an explicit rejection of that occurrence or form (3.5). If a new conflicting mapping or overlapping form appears after an opt-in, the opt-in stays stored but the form stops fixing automatically until the conflict is gone, and the user is told in the vocabulary list. Rule 3 is the plan's main safety assumption and is tested with real-looking rare words, names that are also words, multiword collisions and acronyms with punctuation (section 4, slice 1).

### 3.4 Visible and undoable

Each automatic fix is stored as a correction marked as made by the vocabulary, shown in the transcript like other corrections.

### 3.5 Undo and learning semantics

**Durable occurrence key.** Word and segment IDs are random on every model replacement (`toModelReplacement` creates new IDs), so they cannot identify an occurrence. The key is: **meeting, track, the literal normalized form, and the start time of its first token rounded to the nearest 250 ms**, stored when the user reverts. After a reprocess a candidate fix matches a stored rejection if it has the same meeting, track and form and its start lies within **500 ms** of the stored time. If **more than one** stored rejection or more than one candidate falls inside that window, relocation is ambiguous and the occurrence is **not fixed automatically** (it becomes a suggestion). Two real occurrences of the same form within 500 ms on one track cannot be told apart by timing alone and are treated the same way.

- A **first revert** stores that key (rejected), so reprocessing, restart, undo and redo never bring the fix back. **Redo of a revert** does not re-apply the automatic fix; the occurrence stays rejected until the user clears it explicitly. Manual edits always win over automatic ones.
- Rejections are counted **per form, idempotently**, by distinct key (meeting plus track plus rounded time plus form), never incremented twice for one key. A form with 2 distinct rejected keys switches to suggestion only and says so.
- Automatic fixes are excluded from the correction-repeat scan that proposes vocabulary suggestions, so the app can never teach itself a mapping.

### 3.6 Scope and switch

Runs once after the final pass and after re-process, on text only. Applies to meetings Scribe itself transcribes or imports as audio; transcripts imported as files are not touched. A Settings toggle "Fix repeated typos from my vocabulary" is **off by default** until the owner measures it, then default on is proposed.

### 3.7 Compatibility

Old meeting files without the new correction source or rejection data read as before; export, search and the transcript view treat vocabulary-made corrections like other corrections.

## 4. Slices (each under about 800 changed lines; each independently reviewed; tests listed are required)

1. **Matcher + guard** (backend): literal exact-form path, conflict and overlap rules, lexical guard loader with fail-closed behavior, suggestion output. Disabled and unwired. Tests: opt-in changes only the lexical rule, rare legitimate words, names that are also words, multiword collisions, acronym punctuation, accents, apostrophes, conflicting and overlapping forms, form equal to a term, missing guard.
2. **Wiring** (backend + contract): run after the final pass; store fixes as vocabulary-made corrections; rejection records. **Needs owner approval for the contract change** (correction `source`, rejection data, the setting; row in `packages/contracts/APPROVALS.md`). Tests: manual wins, restart and re-process, undo and redo, idempotent rejection counts, auto fixes not teaching, export and search, old files; a **reprocess regression with shifted timestamps and fresh word IDs** (rejection survives a shift under 500 ms, an ambiguous or larger shift falls back to a suggestion); two same-form occurrences close together; a revert then redo; opt-in tested with each non-overridable blocker (missing guard, conflict, overlap, manual edit, explicit rejection) and a conflicting mapping added after the opt-in.
3. **UI** (design guide, screenshots for owner approval): Settings toggle, transcript marker and undo, suggestion list with per-form opt-in, Vocabulary page wording (the remove prompt says "Later meetings will stop using this term", untrue while nothing uses the list).
4. **Owner check** (section 5, step B).

## 5. Evaluation, fixed before any run

### A. Public data, cross-meeting (before slice 2 ships)

- **Learn only from earlier source meetings** of a series (for example ES2004a and b), freeze the learned forms and all rules, then score **disjoint later target meetings** of the same series (c and d). Series with no later meeting are not scored for benefit.
- Forms come from the reference word-alignment of the earlier meetings (what a user would have corrected), not from the targets.
- **Negative controls use real mappings**: (i) forms learned in other series applied to the target, (ii) forms from the same series applied to a different series, (iii) a large control of 1,000+ form-to-term mappings. Each mapping pairs a **real heard form** with a term it was not heard for. A real heard form is any word sequence (1 to 4 words) that the speech engine produced where the reference transcript has different words, taken from the source meetings' word alignment: every real mismatch counts, not only mis-hearings of the meeting's own named terms. The wrong terms the forms are paired with come from other series. Bare synthetic terms are not used, because they do not exercise this matcher.
  - _Judging a fix in this control:_ pairing across series makes a fix unlikely to be right, not impossible, because the paired term can be the correct reference word at a target occurrence. Each fix the control makes is therefore checked against the held-out target reference at that place (the pass-on alignment, as for the target arms). It is a false fix when the reference words there differ from the replacement term, and not false only when they equal it. The 1,000 count is of mappings, not of fixes.
  - _Why this definition (2026-12-18):_ the first run counted only mis-hearings of named terms, which gave 66 to 160 mappings per target, so the control could never reach 1,000 and the run was INCONCLUSIVE with every safety bar passing. Ordinary mismatches are equally real mis-hearings and are the forms that could cause a false fix in use, so counting them tests the matcher harder. The 0-false-fixes bar, the WER bar and the 50 ms bar are unchanged, and no pass threshold is lowered. Real forms are still never paired back to the terms they were heard for.
- Report separately: exposure (occurrences of learned forms in the targets), learned forms, fixes made, false fixes (any correct word changed, including wrong-to-different-wrong), recall (wrong occurrences fixed), suggestions made.
- **Bar: 0 false automatic fixes** in every control and every target, WER not higher in any meeting, under 50 ms per meeting. Recall is reported, not a pass bar.

### B. The owner's own meetings (before default on)

- A local-only report that lists each automatic fix in context for the owner to label **correct or incorrect themselves** (a text script cannot know which real utterances were right). Labels stay local; only counts leave the machine. Any incorrect fix stops the default-on proposal and starts a rule fix.

## 6. Decisions the owner holds

- Contract change in slice 2 (approval row required).
- Whether the feature may become default on after step B.
- Lexicon source and license (default: a permissively licensed full word list, reviewed in slice 1).
- Whether accepted ordinary-word suggestions apply to later meetings.

## 7. Not in scope

Fuzzy matching of unseen typos, hints to the speech engine, fine-tuning, cloud, Electron security settings, any reading of the owner's recordings by an agent.

## 8. Review rounds

1. Safe exact-form rule: word-list absence is no longer enough; literal token matching, conflict and overlap protection, full lexicon guard with fail-closed, mixed forms to suggestions, per-form opt-in (sections 3.2 to 3.3).
2. Evaluation: the 36% figure is stated as within-meeting; the new plan learns from earlier meetings, scores disjoint later ones, uses real form-to-term controls, reports metrics separately, and uses owner labels (section 5).
3. Undo and learning: a first revert suppresses the occurrence persistently; idempotent per-form rejection counts; automatic fixes cannot teach; compatibility tests carried forward; import scope stated (sections 3.5 to 3.7).

**Round 2 (rejected at 40c5030), what changed:** per-form opt-in now overrides only the lexical guard, with a list of non-overridable blockers and the behavior when a new conflict appears (3.3); the occurrence key is defined as meeting, track, literal form and rounded start time with a 500 ms relocation window, ambiguous matches fall back to suggestions, and redo behavior and a reprocess regression are specified (3.5, slice 2 tests).
