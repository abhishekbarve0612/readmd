# AI readers and paragraph conversations

Status: a first version is implemented (see `docs/ai-readers-setup.md`). It differs from this design in two ways: generation runs in a Next.js API route deployed with the Vercel app instead of a Supabase Edge Function, and reader memories, edited-paragraph handling and indeterminate retry states are deferred.

## Intent

Make reading an imported book feel lively through occasional paragraph comments from a varied cast of AI readers. Reactions should feel invested in the story: humor, suspicion, impatience, affection, surprise, and occasional insight. Readers can converse with each other and respond when the human posts a comment or reply.

The user wants the paragraph-comment behavior familiar from Webnovel: a count beside a paragraph opens its conversation; an empty paragraph opens a composer; threads support reading, writing, and replying. Preserve a spacious reading surface, stable reading position, and no animated transitions.

This is a single-user experiment. The user explicitly chose no sign-in for reading, writing comments, or requesting AI responses. The phone and computer share the same conversations through the existing Supabase project. Multi-user accounts and private discussions are future work.

## Decisions from the conversation

- Create a random cast per book rather than a fixed list of personalities shared by every book. Start with approximately 8–10 readers, but do not make all of them speak.
- Keep the cast and its comments consistent when reopening a book. Elaborate cast turnover is outside the first version.
- Generate only for the chapter being read, progressively, rather than processing the entire book on import.
- Select interesting paragraphs; leave most paragraphs quiet. Avoid generic praise and repetitive reactions. Short exclamations are allowed when appropriate, sparingly.
- Most comments are one or two sentences; occasional longer thoughts are welcome.
- One or two randomly selected, relevant readers may respond after the user comments or replies. A response may be a direct reply or a related new top-level comment in the same paragraph conversation.
- Readers may reply to each other, with bounded exchanges rather than autonomous loops.
- Use Gemini for cloud generation so the phone can generate comments independently of the computer. Use Supabase to persist the cast, comments, generation results, and sync state.
- No sign-in in this experiment. No automatic paid model fallback or whole-book generation.

## Existing project and constraints

The Next.js reader renders structured chapters and blocks through `ContentBlock` in `apps/web/src/components/content.tsx`. Each paragraph already has a stable block identifier. `Reader` tracks the active chapter and paragraph position. Chapter split and merge preserve block IDs; conversations should follow those blocks.

The browser repository uses IndexedDB and a durable sync outbox. `cloud.ts` separates the signed-in local editor from the anonymous hosted reader. `shared-library.ts` uses the singleton `readmd_public_reader.owner_id` and a limited shared-progress RPC installed by `supabase/003_readmd_public_reader.sql`. Extend this shared-library arrangement for discussions without enabling book uploads or chapter edits from the hosted reader.

The app's visual context is in `DESIGN.md`: warm paper, serif prose, quiet system-font controls, adjustable width and line height, 24px phone gutters, and natural document scrolling. Retain these choices. Comments are a secondary layer rather than a redesign of the book surface.

## Approaches considered

1. Independent model sessions for every AI reader. Distinct state is natural, but repeated book context, coordination calls, and reply loops increase cost and complexity. Rejected for this inexpensive experiment.
2. One configurable model connection writes for a saved ensemble of distinct profiles. Short bounded requests produce only a few selected reactions and optional replies. Shared persistence prevents repeat generation. Recommended approach, consistent with the user's cost requirements.

For deployment, local-only generation would avoid API usage fees but require a running computer. The user selected cloud generation, suggesting Gemini, with Supabase persistence so phone and computer can work independently. No local model runtime is required in the first version. A provider boundary leaves room for another model later without building extra integrations now.

## Reading and commenting experience

Each prose paragraph has a quiet comment-count button in a reserved gutter. Its count includes top-level comments and replies that are available locally. Counts update without reflowing the prose. Empty paragraphs remain available through paragraph activation and a focusable accessible comment control; do not show a visually loud row of zeroes.

Clicking or tapping a paragraph or its count opens that paragraph's discussion. Paragraph activation must not intercept text selection, links, or chapter-edit controls. Keyboard users can open a discussion through the count/control without converting semantic paragraphs into interactive containers.

On phones, use a bottom-positioned dialog with a scrollable thread and composer kept usable above the keyboard. On desktop, use the same discussion component in a right-side dialog overlay. Opening it does not narrow or rewrap the article. There are no slide, fade, scroll, or count animations. Closing restores focus and the previous reading position.

The thread header shows a short excerpt of the selected paragraph. Show top-level comments in creation order with replies grouped under their parent. Limit visual nesting to one level; a reply to a reply includes an explicit addressed-reader label. Counts include every visible message once. Names identify the user as "You" and generated participants as AI readers. A subtle AI label keeps their identity clear without model jargon.

The composer supports a new comment or an addressed reply, cancellation of reply mode, visible save state, and retry. Save the user's message before asking the model to respond. A small status in the thread may indicate readers are responding; no toast or notification interrupts reading. New replies do not force the thread to scroll while the user is reading older messages.

A compact reader setting enables or pauses AI readers for the book and sets sparse/normal discussion density. Manual comments remain usable when generation is unavailable. Provider configuration belongs in setup documentation, not the paragraph flow. The first use of AI briefly explains that relevant book passages and comments are sent to the configured provider; enabling the feature is sufficient, with no repeated consent prompts.

## Cast and writing behavior

Generate a saved random seed once per shared book and use a local deterministic sampler to create 8–10 named fictional profiles. A compositional trait catalog covers reading interests, attention triggers, humor, emotional expressiveness, skepticism, patience, comment frequency, writing length, and punctuation habits. These are dimensions, not eight fixed archetype prompts. No additional model call is necessary just to invent profiles.

Select speakers with weighted randomness based on both their interests and the passage. Recent participation reduces a reader's next selection weight. Do not force an even rotation. All participants may sometimes react outside their strongest tendency.

Maintain short checkpointed memories of reactions, favorite characters, and uncertain theories. Characters and theories must originate in supplied story context, not invented biography. A reader can be wrong, change their mind, or become invested over time. Do not fabricate real people or copy identifiable commenters.

Prompt and validate for specific reactions to the text, distinct voices, limited repetition, and no generic explanation of the paragraph. Usually return 1–2 short comments for a selected moment, optionally including a reply in the same output; an empty result is valid. Application defaults: normally at most 60 words per comment, exceptionally up to 120, with a hard character bound. A tiny exclamation can survive when it fits, but repeated empty praise is filtered.

Before implementation, turn the existing research on spontaneous paragraph responses and genre-dependent engagement into a small documented trait/trigger catalog. Use patterns from public research and a modest qualitative sample of available reader comments, with provenance; do not train a model or bulk scrape people. Profiles are an experimental design derived from patterns, not a scientifically validated taxonomy.

## Generation, replies, and spoiler boundaries

Entering a chapter loads its saved counts and marks it active. Background generation is triggered by eligible paragraphs that become visible and remain visible briefly, or by opening their discussion. It never blocks opening or scrolling a chapter. A deterministic local sampler chooses a sparse set of eligible passages; the model can decline to comment if nothing warrants a reaction. Do not backfill all skipped chapters or all paragraphs passed during a fast scroll.

Each automatic request has exactly one target paragraph. Supply only the text up to that paragraph, a bounded recent passage window, cast profiles, earlier relevant messages, and a compact memory checkpoint whose cutoff is no later than the target. Do not put the full chapter in a shared prompt that writes comments for earlier paragraphs. Earlier paragraphs never receive a memory or thread excerpt learned from later story events. Advancing through a chapter progressively fills selected conversations, rather than pregenerating the entire chapter at entry.

The model may know a published story from training; prompts must explicitly prohibit external plot knowledge, confirmed future events, and authorial hindsight. Input isolation reduces accidental spoilers but cannot mathematically guarantee their absence. Validate structural anchors deterministically and review representative generated output for hindsight. User-written spoilers cannot be automatically undone; AI replies must not confirm or expand future-plot claims.

After a user message is saved, enqueue one reaction job keyed by that message ID. Choose one or two relevant participants with randomness; the model may return zero useful responses. Prefer a direct reply when answering the user's thought; a related new comment is allowed. All results stay in the same paragraph thread. A user's reply is a new trigger, but AI-generated messages never recursively enqueue more jobs. An AI-to-AI exchange is bounded within the initiating job and the total result limit of two messages for a user trigger or three for an automatic moment.

Generation is coordinated on the server. A unique job key and atomic claim prevent two devices from initiating the same work concurrently. Successful jobs, including empty results, are permanent cache hits. Store validated generated messages, memory checkpoints, and job completion atomically before returning the result. Reopening, scrolling back, changing font, or switching device must not regenerate completed work.

Failures use explicit states: pending, running with lease, completed, failed, and indeterminate. A known rate-limit rejection may retry after backoff within the allowance. If a provider request may have succeeded but its result was lost, mark it indeterminate rather than automatically making another billable request. Reading and saved messages remain available; manual retry can warn that it may repeat a model call. Absolute exactly-once provider billing is not claimed.

## Supabase and server boundary

Use a Supabase Edge Function as the shared generation endpoint. The browser sends book identity, target block ID, trigger ID, and an idempotency key, never a Gemini secret. The function resolves the existing singleton shared-library owner, validates that the book is live, checks the current canonical content, applies allowances, claims the job, builds bounded context, and calls Gemini. It works without a user session as explicitly requested. No owner ID or unrestricted provider prompt from the client determines authority.

Keep the Gemini credential and any privileged Supabase credential in server secrets. This is a deliberately anonymous personal experiment; its callable discussion surface is limited to the configured shared library. Add server-side shared allowance counters and input-size limits, rather than treating the public browser key as an identity.

Use new additive discussion tables and narrowly scoped shared RPCs. The precise SQL names are left to the builder, with these contracts:

- Cast: shared owner, book ID, seed, trait-catalog version, saved profiles, AI enabled flag, and density.
- Comments: stable client/server message UUID, shared owner/book, block ID, paragraph text fingerprint, author kind (user/AI), profile ID for AI, reply parent, addressed message, body, server order/time, and generation job reference. Parent must belong to the same book and block. Client writes can create only user messages.
- Generation jobs: unique book/anchor/trigger policy key, context fingerprint, status, claim/lease, provider/model metadata, failure classification, resulting message IDs, and usage. User jobs are uniquely keyed by the durable user message ID. Automatic keys use stable block identity and paragraph fingerprint so chapter renames/splits do not regenerate them.
- Memories: profile/book, source block position and text/revision fingerprints, summary, and generation job. Only compatible checkpoints strictly at or before a request's cutoff may be reused.
- Allowances: atomic daily model-request reservation plus chapter automatic-job counters. Defaults proposed by the assistant: maximum six automatic requests per chapter, two generated messages per human trigger, and forty total provider attempts per shared library per day. Pausing generation and exhausting limits never prevents manual comments. Limits are setup configuration; no automatic paid fallback.

Anonymous clients may read the configured shared library's discussion records and create their own user messages through validated RPCs. Only trusted server code creates AI messages, changes generation status, updates memories, or consumes allowances. RLS and grants restrict access to this singleton shared library; do not alter owner-only book-upload/edit policies. The existing anonymous progress mechanism remains separate.

Gemini model ID is server configuration, selected at implementation/setup from a currently available inexpensive text model supporting structured output. Do not hard-code a free-tier guarantee or spend dollars without an explicitly configured paid account. Bound both input and output, log usage without logging provider secrets or whole books, and pause cleanly when quota is unavailable. Request counters bound requests; they are not a promise of an exact monetary ceiling.

## Persistence, synchronization, and edits

Extend IndexedDB with cast, comments, discussion sync state, and a durable user-comment outbox. Save a local user message and its outbox entry in one transaction. Replay by UUID so reconnects cannot duplicate it. A queued offline comment triggers reactions only after server acceptance. Generation requires a synchronized book; an unsynced local book still supports local manual comments, which join the shared discussion when the same book is uploaded.

Fetch counts with one chapter-level query and fetch message bodies when a thread opens; cache the result for offline reading. Pull discussion changes on open, reconnect, foreground, and the existing sync cadence. While a thread is open, use short polling to pick up a job's completion; no per-paragraph subscriptions or continuous background model calls. Merge immutable messages by UUID, not by replacing a complete thread. Keep a small persistent refresh/sync error with retry where needed.

The same shared discussion cache is available to the local editor and anonymous hosted reader, scoped by Supabase project and shared owner. Never merge a different local account's book discussion into the configured shared owner's library. Sign-in is neither added nor required for this feature.

Anchor conversations by book ID and block ID, resolving the current chapter membership dynamically. Chapter rename/split/merge retain conversations without generating replacements. Preserve comments tied to old paragraph text when content changes, but show them as attached to an earlier version rather than silently reattaching them to different prose. Changed order/text invalidates incompatible memory checkpoints. Deleted books stop new generation immediately; in-flight results cannot recreate a deleted book. Discussion rows are cleaned up or tombstoned with the shared book. Conflict-copy books receive new book IDs and do not silently copy conversations.

## Scope boundaries

No public multi-person community, account system, notifications, ratings, likes, moderation dashboard, animated avatars, full-book precomputation, autonomous endless conversations, cast marketplace, model training, or local-model installation. No new prose or story continuation is generated. Existing book export need not embed conversations in this first version; browser and Supabase persistence are the primary store.

## Validation and completion evidence

- Unit tests cover seeded profile generation, weighted selection, density/length limits, stable job keys, source-prefix and memory cutoffs, and rejection of invalid thread/author/anchor output.
- Persistence tests cover offline user comments, replay deduplication, two-device message merges, cached empty results, and chapter split/merge anchors.
- Database/server tests cover singleton access, prohibited client AI writes, unrelated-book rejection, atomic job claims and allowances, deleted-book races, and generation with no authenticated session.
- Provider-stub tests cover a short discussion, a user-triggered pair of replies, no-response output, malformed output, quota rejection, uncertain completion, and no automatic reply recursion. No paid live model calls are needed for automated tests.
- Browser verification on desktop and phone covers visible paragraph counts, an empty paragraph composer, replies, keyboard/focus handling, text selection and links, virtual-keyboard usability, no prose reflow or unwanted scrolling, no transitions, generation failure without blocking reading, and persisted conversations across reloads.
- Final setup documentation covers the additive migration, Edge Function deployment and secrets, configurable model/allowances, enabling the experiment, and a real cross-device smoke test. Report separately what was locally verified and what still requires deployed credentials or provider access.

## Research references

- Pianzola, Rebora, and Lauer, 2020, paragraph reactions and differences between genres: https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0226708
- Gemini key handling: https://ai.google.dev/gemini-api/docs/api-key
- Gemini rate limits vary by project/model: https://ai.google.dev/gemini-api/docs/rate-limits
- Gemini structured output: https://ai.google.dev/gemini-api/docs/structured-output

## Choices left to the builder

Choose module names, exact table/RPC names, migration version, robust job-polling intervals, the currently available configured Gemini model, and small presentation details within the described interaction. The default request caps and comment-length limits are the assistant's proposed starting values, not numbers specified by the user. Preserve the approved no-sign-in requirement. Implementation planning follows approval of this design.
