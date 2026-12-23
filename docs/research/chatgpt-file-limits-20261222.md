# How much of a transcript ChatGPT takes: published limits and measured sizes

Date: 2026-12-22 (PT). Question from the owner: a long meeting needs 14 separate copies in the meeting notes screen (PRs 766 to 768). Is that limit real, what exactly is it, and is one file better?

## Short answer

- **The 14 parts were our choice, not a ChatGPT limit.** The 6,000-word part size was a cautious guess, marked unverified in the plan (#764).
- **Copying in parts gains little.** ChatGPT now turns any paste over 10,000 characters into an attached file. One of our parts is about 33,000 characters, so it becomes a file anyway.
- **For Business the cut-off for files is not published.** OpenAI publishes the exact cut-off only for Enterprise (110,000 tokens, about 7 hours of talk).
- **Tested on the owner's Business plan: GPT-6.2 Sol at Medium handled the whole 8-hour file.** It found all 25 hidden decisions, including the last one, on its second try. The first try failed with no answer.
- **A 2-hour meeting at Medium gave usable minutes.** They held 31 of the 33 decisions people had noted, under the pasted agenda.
- **Codex works too, even at its lowest level.** GPT-6.2 Sol at Light (Low) found 31 of 33 decisions in a 2-hour meeting and 60 of 64 in a 4.6-hour one.
- **Instant works for 1 hour and fails from 2 hours up.** On a one-hour meeting it found all 8 hidden decisions in both of two tries. At 2.2, 4.6 and 8.1 hours it gave no usable answer.

A token is a piece of a word; ChatGPT's limits are counted in them.

## What OpenAI publishes

"Stored copy" means the page was read through a cached copy, so it may be out of date.

| Limit                                   | Value                                                                                   | Plan                 | Source and how it was read                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Whole conversation, Instant             | 54K tokens, "~40 pages"                                                                 | Business             | [Business pricing][biz], stored copy of 2026-12-22                                                               |
| Whole conversation, Reasoning           | 256K tokens, "~320 pages"                                                               | Business, Enterprise | [Business pricing][biz], stored copy of 2026-12-22                                                               |
| Whole conversation, Instant / Reasoning | Free 27K / varies; Go and Plus 54K / 256K; Pro 128K / 400K                              | Personal plans       | [Pricing][price], stored copy of 2026-12-15                                                                      |
| File text put in front of the model     | First 110K tokens of one file. The rest "will only be sent to the private search index" | **Enterprise only**  | [Enterprise file uploads][ent], stored copy, date unknown; says it can change without notice                     |
| Largest text file accepted              | 512 MB and 2M tokens                                                                    | All                  | [File uploads FAQ][faq], old stored copy that still names GPT-4o                                                 |
| Paste that becomes an attached file     | Over 10,000 characters (5,000 before June 2026). "Show in text field" undoes it         | All                  | Release notes of 2026-06-22 as reported by [two][paste1] [others][paste2]; OpenAI's own page could not be opened |
| Longest single typed message            | Not published                                                                           | All                  | None found                                                                                                       |

**Accepted is not the same as read.** A file can be accepted at 2M tokens while only its first part is in front of the model. The rest is searched, and a search can miss a decision nobody asked about by name. That matters here because the task is to find every decision.

The conversation limits also have to hold the instructions and the reply, so the usable part is smaller.

## ChatGPT as it works since 14 December 2026

The first version of this page and its test used "Thinking mode", which is no longer how ChatGPT is set. The owner caught it. What the 14 December release note says, read as reported by [three][rn1] [separate][rn2] [copies][rn3] because OpenAI's own page could not be opened:

- Chat and Work are one conversation. Select the model name in the message box to open a slider for the level.
- ChatGPT can move from Instant to a higher level by itself, so a test must record the level shown.
- At Medium or higher, ChatGPT can also use tools on files in the cloud. It might read a long file in steps that way. Whether it does for this task is not documented.
- ChatGPT and Codex share one allowance. Text chats on Instant stay unlimited. Settings, then Usage, shows what is left.

OpenAI's [help page on the merge][merge] (stored copy, date unknown) lists the default slider for Plus as GPT-6.2 Sol at Instant, Medium and High, then GPT-6.3 Astra at Light and Medium. It gives no list for Business: "Options on Business plans can vary." Selecting the model name above the slider shows the other models. [Business pricing][biz] lists twelve models for Business, from GPT-5.6 Luna to GPT-6.3 Astra.

The owner believes the plan is Business at $20 a month. [Business pricing][biz] lists that as the Standard seat billed yearly. Standard seats have a 5-hour limit; Premium seats do not.

Not confirmed:

- That the owner's Business seat shows GPT-6.2 Sol at Instant and Medium.
- The pricing page still says "Instant" and "Reasoning". This page assumes Medium and above are "Reasoning" (256K tokens).
- Whether a chat with a file attached counts as an unlimited Instant "text chat".
- How much of the allowance one 133,074-token file uses at Medium.

## What was measured

Source: all 171 meetings in the public AMI corpus (98 hours, CC BY 4.0), written out in Scribe's `L12 Name: text` form with back-to-back turns of one speaker joined. Tokens were counted with OpenAI's `o200k_base` word pieces (`gpt-tokenizer`). Which counting ChatGPT's current models use is not confirmed, so read these as close estimates.

| Meeting                                            | Words        | Characters   | Tokens                   |
| -------------------------------------------------- | ------------ | ------------ | ------------------------ |
| Average per hour                                   | 9,984        | not computed | 15,000                   |
| Middle / busy (top tenth) / busiest, per hour      | not computed | not computed | 14,500 / 18,000 / 21,600 |
| About 1 hour (IN1014, 61 min)                      | 10,896       | 58,456       | 14,917                   |
| 8.1 hours (seven meetings joined, plus test lines) | 94,024       | 534,827      | 133,074                  |

There is no single 8-hour meeting in the corpus, so the long one is seven real meetings joined end to end.

Hours of talk that fit, by calculation (not tested in ChatGPT):

| Limit                      | Average meeting | Busy meeting |
| -------------------------- | --------------- | ------------ |
| 54K, Instant               | 3.6 h           | 3.0 h        |
| 110K, Enterprise file text | 7.3 h           | 6.1 h        |
| 256K, Reasoning            | 17 h            | 14 h         |

## The test that settles it

Only a person signed in to ChatGPT can run this. The test file is the 8.1-hour meeting above. It has 25 invented decisions placed evenly from start to end, each a three-line exchange on a topic the real meetings do not discuss. The message asks for all decisions and does not mention that any were planted, so searching for a hint cannot find them.

Planted decisions sit at line 85 and then about every 171 lines, with the last at lines 4100 to 4102 of 4,106. By token count, 14 of the 25 come after the first 54K and 4 come after the first 110K.

| Result                                    | Meaning                                                    |
| ----------------------------------------- | ---------------------------------------------------------- |
| Found throughout, including the last ones | The whole file was read; one file is enough for 8 hours    |
| Found up to a point, then none            | The cut-off is near that point; Scribe should split there  |
| Gaps spread throughout                    | The file was searched or skimmed; files need to be shorter |

The test runs twice, each in a new chat with the same file and message: once with **GPT-6.2 Sol at Medium**, the lowest level assumed to have the larger window, and once with **GPT-6.2 Sol at Instant**, the unlimited level. GPT-6.2 Sol is the model on the default slider at both levels, so it is what most users would get, and only the level changes between runs. "Automatic Higher Intelligence" is off for both, so Instant stays Instant. The tester notes the level shown on each reply, in case ChatGPT switched, and the Usage figure before and after the Medium run.

One run at each level gives one answer each. It does not show how good the notes are on real decisions.

## Result for 8 hours, 2026-12-22 (PT), run by the owner

Business plan, GPT-6.2 Sol, the 8.1-hour file and the message described above.

| Level                          | Outcome                                                                        | Usage (5-hour / weekly)               |
| ------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------- |
| Medium, first try              | Failed after 1 min 41 s, no answer                                             | 8% / 1%                               |
| Medium, second try             | Complete reply, 122 items                                                      | 3% / 1% (62% to 59%, 69% to 68% left) |
| Instant, two tries in one chat | No list. Asked why, it said it had "not completed the full review of L1-L4106" | No change                             |

Scoring the complete reply by line number:

- **Hidden decisions: 25 of 25**, each with the exact three lines, including the 4 after the first 110K tokens and the last one at L4100 to L4102.
- **Real items: 97**, spread from start to end (10, 9, 11, 15, 16, 10, 15 and 11 in each eighth of the file). So the coverage does not rest on the hidden ones alone.
- **Accuracy sample:** every eighth real item, 12 in all, read against its cited lines by the author of this page. All 12 match what the lines discuss. Two or three are closer to a leaning than a settled decision. This was not an independent check.

What this does not show:

- One success and one failure is too few to give a failure rate, and the cause of the failure is unknown.
- The hidden decisions share one wording, so they are easier to find than real ones. How many real decisions were missed is not known.
- Other plans, models and levels were not tried.

## Result for 1 hour, 2026-12-23 (PT), run by the owner

One real AMI meeting (IN1014, 61 minutes) with 8 new hidden decisions, each worded differently, the last one three lines from the end. The file is 452 lines and 15,253 tokens. The message was the one Scribe would give people, so it also asked for action items and open points. Business plan, GPT-6.2 Sol at Instant, two new chats.

| Try | Hidden decisions found | Items listed | Decisions / actions / open |
| --- | ---------------------- | ------------ | -------------------------- |
| 1   | 8 of 8                 | 42           | 16 / 11 / 15               |
| 2   | 8 of 8                 | 38           | 17 / 10 / 11               |

Usage went from 59% to 58% of the 5-hour limit over both tries, with no weekly change. OpenAI says Instant text chats do not use the allowance. One point could be the attached file, rounding or other use; this test cannot tell which.

Most of the real items were read against their cited lines by the author of this page (not an independent check):

- **No invented item was found.**
- **Settled or open is less reliable.** The two tries disagreed on it twice. An early version without full synchronisation is "agreed" in one and "a possible interim solution" in the other. So is reviewing the staffing later.
- **Some decisions are not worth listing.** Of the 8 real ones in try 1, 4 are about running the meeting or naming things, such as using the whiteboard.
- **The two lists mostly match.** Each has a few points the other lacks, so one run is not a complete record.

What this does not show:

- Where between 1 and 2.2 hours Instant stops working (see the next section).
- How many real decisions were missed is not known.
- Hidden decisions are on everyday topics that stand out in a technical meeting, so they are easier to find than real ones.
- One meeting, one model, one plan.

## Result for 2 and 4 hours at Instant, 2026-12-23 (PT), run by the owner

Two files of joined AMI meetings, with no hidden decisions. The aim was to count real decisions that people had already noted in the corpus.

| File                       | Length | Lines | Tokens | Decisions noted by people | Instant               |
| -------------------------- | ------ | ----- | ------ | ------------------------- | --------------------- |
| ES2008a to d               | 2.2 h  | 1,301 | 33,023 | 33                        | No answer, two of two |
| The same plus TS3003a to d | 4.6 h  | 2,519 | 59,965 | 64                        | No answer, one of one |

The second 2.2-hour try used a message that asks for fewer lines. It failed too, so a shorter reply does not fix it.

The tries were in an ordinary ChatGPT chat. An earlier version of this page blamed Codex, after the owner first said the tries were there. The owner has corrected that: those tries, and every test above, ran in an ordinary chat.

So Instant's limit for this task lies between 1 hour (15,253 tokens) and 2.2 hours (33,023 tokens). That is well under the 54K tokens published for an Instant conversation. The cause is not known.

## Codex and ChatGPT

The owner asked for this to be checked, because OpenAI changed the product in December 2026. What its help pages say (stored copies that show only "Updated: 12 hours ago" or "36 minutes ago"):

- Codex "remains a separate view in the ChatGPT desktop app", with its own chat history ([agentic tools][agentic]). Chat and Work are what merged ([merge page][merge]).
- They share one usage allowance. OpenAI's page says Codex has no Instant.
- The owner sees a slightly different and wider selection of models and levels in Codex than in a normal chat, so a level tested in one should not be assumed for the other.
- New Codex chats on Business start with GPT-6.2 Sol at Medium.

The first two Codex tests are [below](#result-for-2-hours-in-codex-2026-12-23-pt-run-by-the-owner).

## Result for 2 hours at Medium, 2026-12-23 (PT), run by the owner

The same 2.2-hour file and message, GPT-6.2 Sol. The message asks for minutes under a pasted agenda, in the layout the owner uses. One try, complete reply of 644 lines. Usage went from 58% to 53% of the 5-hour limit and from 68% to 67% of the weekly limit.

| Check                                           | Result                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| Read by Scribe's own reader                     | All 644 lines, after a fix for two one-word titles it first left out |
| Agenda kept in its own words and order          | Yes, all 18 lines                                                    |
| Agenda item nobody discussed ("Warehouse move") | Left empty, nothing invented                                         |
| Decisions people had noted in the corpus        | 31 of 33 clearly there, 2 only in part                               |
| Actions people had noted (16 usable)            | 15 clearly there, 1 only in part                                     |
| Spread from start to end                        | 56 to 109 notes in each eighth of the file                           |
| Accuracy sample: every 48th note, 13 in all     | All 13 match the lines they cite                                     |

The matching and the accuracy sample were judged by the author of this page, not independently. The two partial decisions are the split between a main and a special remote, and one colour for all buttons, which the notes record as suggestions.

What it showed about the message and the reader:

- **Too long.** About 29 lines for every 1,000 words spoken. That is far more than finished minutes usually need. The message now asks for agreements and repeats to go into the note they answer, and for points about running the meeting to be left out. That wording is untested.
- **Too many warnings.** 75 of 624 notes were flagged because a name or number was not in the cited lines. Many were spoken numbers such as "twelve point five" or letters such as "T_V_". The reader now understands these, and 39 are flagged. A third of those are tasks where the person was named by role and not by name.

What it does not show: other meetings, other formats, or whether a second try gives the same notes.

## Result for 2 hours in Codex, 2026-12-23 (PT), run by the owner

The same 2.2-hour file in Codex, not an ordinary chat. The owner ran two models at the same time, one try each. Both gave a complete reply. Model names are as the owner reported them; OpenAI's Codex list calls Luna `gpt-6-luna`. Which of the two message versions was pasted was not recorded.

| Check                                       | GPT-6.2 Sol, Light, Codex | "GPT 6.2 Luna", High, Codex | GPT-6.2 Sol, Medium, chat (above) |
| ------------------------------------------- | ------------------------- | --------------------------- | --------------------------------- |
| Lines in the reply                          | 214                       | 133                         | 644                               |
| Notes                                       | 196                       | 113                         | 624                               |
| Decisions people had noted, of 33           | 31, and 2 in part         | 29, 3 in part, 1 missing    | 31, and 2 in part                 |
| Actions people had noted, of 16             | 16                        | 12, 2 in part, 2 missing    | 15, and 1 in part                 |
| Accuracy sample                             | 13 of 13 match            | 14 of 14 match              | 13 of 13 match                    |
| Notes in each eighth of the file            | 13 to 34                  | 5 to 24                     | 56 to 109                         |
| Notes flagged for a name or number to check | 40                        | 15                          | 39                                |
| Agenda in its own words and order           | Yes, all 18 lines         | All there, but some twice   | Yes, all 18 lines                 |
| Item nobody discussed left empty            | Yes                       | Yes                         | Yes                               |

Usage for both together went from 53% to 48% of the 5-hour limit left, and from 67% to 66% of the weekly limit left. The share of each is not known. The one Medium chat run cost the same 5 points by itself.

What it showed:

- **Codex handles a 2.2-hour file, even at Light.** Instant in an ordinary chat failed on the same file twice.
- **Sol at Light is the best result so far for this format.** It covers as much as Medium did in a third of the lines, which is closer to real minutes.
- **Luna is weaker.** It left out the choice of a latex case and two early tasks, and thinned out towards the end. It repeated the headings for "Warehouse move" and "Action Items", put tasks one level too deep, and called speakers "he" or "she", which the transcript does not say.

"In part" means the point is there only as a suggestion or a passing mention. The matching and the accuracy samples (every 15th note for Sol, every 8th for Luna) were judged by the author of this page, not independently. This is one meeting and one try each, so small differences between the models could be chance.

What this suggests for Scribe:

- Repeated headings and tasks one level too deep need no change: Scribe's reader already puts both right.
- Notes often cite two places. The reader kept only the last one and left the other in the text. It now reads them all, which cut the flagged notes from 40 to 21 for Sol and from 15 to 9 for Luna.
- The message should say to use names or initials, never "he" or "she".

## Results in Codex on the Mac, 2026-12-23 (PT)

Six more runs, started by a script with `codex exec` (Codex CLI 0.180.0-alpha.5 from the ChatGPT app, signed in with ChatGPT, web search off). The message was the newer one, which asks for a text file. One try each, no failures, and every run made `meeting-notes.txt`.

| Model, level          | Meeting | Time       | Lines | Decisions found     | Actions found | Sample right | Flagged | "He" or "she" |
| --------------------- | ------- | ---------- | ----- | ------------------- | ------------- | ------------ | ------- | ------------- |
| GPT-6.2 Sol, Low      | 2.2 h   | 3 min 5 s  | 232   | 31 of 33, 2 in part | 16 of 16      | 8 of 8       | 16      | 0 lines       |
| GPT-6.2 Sol, Medium   | 2.2 h   | 4 min 4 s  | 288   | 31 of 33, 2 in part | 16 of 16      | 8 of 8       | 23      | 1             |
| GPT-6 Luna, Medium    | 2.2 h   | 1 min 48 s | 135   | 31 of 33, 2 in part | 13 of 16      | 8 of 8       | 8       | 12            |
| GPT-6.1 Terra, Medium | 2.2 h   | 1 min 10 s | 111   | 29 of 33, 2 in part | 8 of 16       | 8 of 8       | 8       | 4             |
| GPT-6.2 Sol, Low      | 4.6 h   | 4 min 3 s  | 325   | 60 of 64, 4 in part | 23 of 23      | 12 of 12     | 29      | 3             |
| GPT-6.2 Sol, Medium   | 4.6 h   | 5 min 29 s | 364   | 59 of 64, 5 in part | 23 of 23      | 12 of 12     | 37      | 4             |

Light in the Codex app and `low` on the command line are taken to be the same level. "Flagged" uses the reader that accepts several cited places, so compare it with the 21 and 9 above, not the 40 and 15.

Usage left went from 51% to 30% of the 5-hour limit and from 67% to 64% of the weekly limit over all six. The owner's two runs may overlap the start, so this is an upper bound, about 3.5 points of the 5-hour limit for each run.

| Run              | Input tokens (of which cached) | Output tokens | Commands run |
| ---------------- | ------------------------------ | ------------- | ------------ |
| 2.2 h Sol Low    | 414,816 (367,251)              | 8,332         | 10           |
| 2.2 h Sol Medium | 529,530 (476,802)              | 11,264        | 14           |
| 2.2 h Luna       | 328,361 (276,364)              | 4,449         | 7            |
| 2.2 h Terra      | 206,375 (162,648)              | 3,955         | 6            |
| 4.6 h Sol Low    | 709,152 (628,133)              | 11,093        | 15           |
| 4.6 h Sol Medium | 1,018,748 (926,012)            | 15,363        | 14           |

What it showed:

- **Codex handles a 4.6-hour file at Low**, with nearly every noted decision and all noted actions. Instant in a chat gave no answer for it.
- **Medium added length, not coverage.** Low found as much on both meetings, in less time.
- **Luna and Terra are faster and shorter but drop tasks.** Terra left out half of them.
- **An AI can return the notes as a file.** All six did, so the newer message works in Codex. Whether an ordinary chat gives a file to download is untested.
- **The message caused a fault in the action list.** Some lines read "HI: TQ, OR and IP respectively", because it asked for the speaker's initials first and for who does the task. The message now asks for one line for each person who does the task. That wording is untested.

The same limits apply: one try each, two joined meetings, and matching and samples judged by the author of this page. The decision files are public meetings, so a model could have seen them before.

Models Codex offered on this account, with levels: GPT-6.3 Astra (default model), GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Astra and GPT-6 Sol (low, medium, high, xhigh, max, ultra; GPT-6.3 Astra also persistent), and GPT-6 Luna and GPT-5.6 Luna (low to max). No level is below low. The list has no "GPT-6.2 Luna", so the owner's Luna run was most likely GPT-6 Luna.

## Recommendation

1. Replace the copies with one saved file plus one short message to paste.
2. Suggest Instant for meetings up to about an hour, the longest length it passed, and Medium or higher above that.
3. Codex with GPT-6.2 Sol at Light (Low) is a good choice for longer meetings too. It is tested up to 4.6 hours.
4. Tell the user to try again if ChatGPT stops without an answer.
5. Split into a second file only above about 90,000 words, just under the longest file tested. That is roughly 8 to 9 hours of average talk.
6. Keep the "Unchecked draft" label and the Remove button. The results above show why both are needed.

[biz]: https://openai.com/business/pricing/
[price]: https://chatgpt.com/pricing/
[merge]: https://help.openai.com/en/articles/20001733-bringing-chat-and-work-together-in-chatgpt
[rn1]: https://latest.md/chatgpt/29969
[rn2]: https://releasebot.io/updates/openai/chatgpt
[rn3]: https://www.ai-club.cn/frontier-article/82405
[agentic]: https://help.openai.com/en/articles/20001275-agentic-tools-in-chatgpt
[ent]: https://help.openai.com/en/articles/10029836-optimizing-file-uploads-in-chatgpt-enterprise
[faq]: https://help.openai.com/en/articles/8555545-file-uploads-faq
[paste1]: https://clipboardai.app/blog/articles/chatgpt-paste-character-limit
[paste2]: https://reconn-ai.com/chatgpt-june-22-2026-large-pastes-are-now-handled-as-attachments-for-more-plans
