-- Readmd's own table, in the Supabase project the DSA apps already use.
-- Run once in the SQL editor. Touches nothing else.
--
-- One row per markdown file. Rows are private to their owner: every policy is the
-- same predicate, so the client never sends a user id (the column defaults to
-- auth.uid()). Deleting is soft (deleted_at) so a delete on one device reaches the
-- others on their next sync.

create table if not exists public.readmd_docs (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title       text not null default 'Untitled',
  content     text not null default '',
  snippet     text not null default '',
  words       integer not null default 0,
  pos         real not null default 0,     -- last reading position, 0..1
  bm          jsonb,                       -- bookmark: {"i": blockIndex, "t": "text start"}
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create index if not exists readmd_docs_user_updated_idx
  on public.readmd_docs (user_id, updated_at desc);

alter table public.readmd_docs enable row level security;

drop policy if exists "readmd_docs_select_own" on public.readmd_docs;
create policy "readmd_docs_select_own" on public.readmd_docs
  for select using (auth.uid() = user_id);

drop policy if exists "readmd_docs_insert_own" on public.readmd_docs;
create policy "readmd_docs_insert_own" on public.readmd_docs
  for insert with check (auth.uid() = user_id);

drop policy if exists "readmd_docs_update_own" on public.readmd_docs;
create policy "readmd_docs_update_own" on public.readmd_docs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "readmd_docs_delete_own" on public.readmd_docs;
create policy "readmd_docs_delete_own" on public.readmd_docs
  for delete using (auth.uid() = user_id);
