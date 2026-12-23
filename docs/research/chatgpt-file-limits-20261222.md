# How much of a transcript ChatGPT takes: published limits and measured sizes

Date: 2026-12-22 (PT). Question from the owner: a long meeting needs 14 separate copies in the meeting notes screen (PRs 766 to 768). Is that limit real, what exactly is it, and is one file better?

## Short answer

- **The 14 parts were our choice, not a ChatGPT limit.** The 6,000-word part size was a cautious guess, marked unverified in the plan (#764).
- **Copying in parts gains little.** ChatGPT now turns any paste over 10,000 characters into an attached file. One of our parts is about 33,000 characters, so it becomes a file anyway.
- **One file should work for meetings of a few hours.** An 8-hour meeting may be too long to be read whole. OpenAI publishes the exact cut-off only for Enterprise (110,000 tokens, about 7 hours of talk).
- **For the owner's plan (Business) the cut-off for files is not published.** It needs the test below. Until it runs, nothing here shows that ChatGPT reads a whole 8-hour file.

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

## Recommendation

Replace the copies with one saved file plus one short message to paste. Let the test set the length at which Scribe splits into a second file. Until it runs, the only split inside every published Business limit is about 2.5 hours of talk per file, each in its own chat, because files in one chat share its limit. That makes an 8-hour meeting 4 files instead of 14 copies.

[biz]: https://openai.com/business/pricing/
[price]: https://chatgpt.com/pricing/
[merge]: https://help.openai.com/en/articles/20001733-bringing-chat-and-work-together-in-chatgpt
[rn1]: https://latest.md/chatgpt/29969
[rn2]: https://releasebot.io/updates/openai/chatgpt
[rn3]: https://www.ai-club.cn/frontier-article/82405
[ent]: https://help.openai.com/en/articles/10029836-optimizing-file-uploads-in-chatgpt-enterprise
[faq]: https://help.openai.com/en/articles/8555545-file-uploads-faq
[paste1]: https://clipboardai.app/blog/articles/chatgpt-paste-character-limit
[paste2]: https://reconn-ai.com/chatgpt-june-22-2026-large-pastes-are-now-handled-as-attachments-for-more-plans
