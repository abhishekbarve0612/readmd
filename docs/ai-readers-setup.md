# AI reader comments: setup

Paragraph comments with a small cast of AI readers. Comments live in Supabase, so the
phone and the computer see the same conversations. Gemini is called from the Next.js
route `apps/web/src/app/api/ai-readers/route.ts`, which runs on Vercel (or on your
computer with `npm run dev`). The browser never sees the Gemini or Supabase secret keys.

## 1. Run the migration

In the Supabase SQL Editor for the same project, run
[`supabase/004_readmd_ai_readers.sql`](../supabase/004_readmd_ai_readers.sql) after 002
and 003. It only adds tables and functions; existing books and progress are untouched.
Rerunning it is safe.

## 2. Add server environment variables

Set these in Vercel (Project → Settings → Environment Variables) and in
`apps/web/.env.local` for local use:

| Variable | Value |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → the secret key (`sb_secret_…`) or legacy `service_role` key |
| `GEMINI_API_KEY` | Your key from Google AI Studio |
| `GEMINI_MODEL` | Optional, default `gemini-3.5-flash` |
| `AI_READERS_DAILY_CAP` | Optional, default 40 model calls per day for the whole library |
| `AI_READERS_IP_DAILY_CAP` | Optional, default 30 model calls per day per visitor IP |
| `AI_READERS_CHAPTER_CAP` | Optional, default 6 automatic comment moments per chapter |

Never give these a `NEXT_PUBLIC_` prefix. Redeploy after adding them.

## 3. Try it

Open a synced book. Tap a paragraph (or its count in the margin) to open its comments.
As you read, a few selected paragraphs collect comments automatically once they have
been on screen for a moment. Post a comment or reply and one or two readers answer.
Reading settings has an AI readers switch (On/Paused) and a Fewer/More comments choice.

## How it behaves

- Each book gets a random cast of 8–10 readers the first time comments open. The cast
  is saved, so it never changes for that book.
- Which paragraphs get automatic comments is decided from the book's seed and the
  paragraph id, so it is the same on every device and survives chapter splits.
- Each automatic request sees only the chapter text up to that paragraph.
- Finished work is stored and never regenerated, including "nothing worth saying".
- Limits: the daily cap and per-IP cap cover every model call; the chapter cap covers
  automatic moments. When a limit is hit, your own comments still save.
- Your comments are saved on the device first and sent when the connection returns.
- Books that only exist on one computer (not synced) do not show comments.

## Trying the prompt on its own

`node scripts/ai-readers-prototype.ts <chapter.md> --reply "your comment"` runs the
prompt on an exported chapter and writes `.readmd-data/ai-readers/prototype-report.md`.
It reads `GEMINI_API_KEY` from the environment or `apps/web/.env.local`.

## Not in this version

Reader memories across chapters, special handling for comments on edited paragraphs,
and manual retry states for uncertain model calls.
