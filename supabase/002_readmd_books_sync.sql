-- New reader only. Run this whole file in the NEW project's Supabase SQL editor.
-- Originals and the original reader's readmd_docs table are not affected.
begin;
create table if not exists public.readmd_books (
  user_id uuid not null,
  book_id text not null check (book_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  manifest jsonb not null check (jsonb_typeof(manifest) = 'object' and manifest->>'id' = book_id),
  object_path text not null,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, book_id),
  check (object_path = user_id::text || '/' || book_id || '/' || content_hash || '.readmd.zip')
);
create table if not exists public.readmd_reading_state (
  user_id uuid not null,
  book_id text not null,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id,book_id),
  foreign key (user_id,book_id) references public.readmd_books(user_id,book_id) on delete cascade
);
create index if not exists readmd_books_owner_updated on public.readmd_books(user_id,updated_at,book_id);
create index if not exists readmd_state_owner_updated on public.readmd_reading_state(user_id,updated_at,book_id);
alter table public.readmd_books enable row level security;
alter table public.readmd_reading_state enable row level security;
drop policy if exists readmd_books_owner on public.readmd_books;
create policy readmd_books_owner on public.readmd_books for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists readmd_state_owner on public.readmd_reading_state;
create policy readmd_state_owner on public.readmd_reading_state for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.readmd_books,public.readmd_reading_state from anon,authenticated;
grant select on public.readmd_books,public.readmd_reading_state to anon,authenticated;

-- Only these operations can publish revisions; a stale write returns no rows.
create or replace function public.readmd_save_book(
  p_book_id text,p_expected integer,p_manifest jsonb,p_object_path text,p_content_hash text,p_deleted boolean default false
) returns setof public.readmd_books language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in required'; end if;
  if p_expected < 0 or p_expected is null then raise exception 'Invalid revision'; end if;
  if p_object_path is null or p_object_path <> owner_id::text || '/' || p_book_id || '/' || p_content_hash || '.readmd.zip' then
    raise exception 'Invalid owner or object path';
  end if;
  if not p_deleted and not exists(select 1 from storage.objects where bucket_id='readmd-books' and name=p_object_path) then
    raise exception 'Upload the book before publishing it';
  end if;
  if p_expected=0 then
    if p_deleted then return; end if;
    return query insert into public.readmd_books(user_id,book_id,manifest,object_path,content_hash)
      values(owner_id,p_book_id,p_manifest,p_object_path,p_content_hash)
      on conflict(user_id,book_id) do nothing returning *;
  else
    return query update public.readmd_books set manifest=p_manifest,object_path=p_object_path,content_hash=p_content_hash,
      revision=revision+1,updated_at=clock_timestamp(),deleted_at=case when p_deleted then clock_timestamp() else null end
      where user_id=owner_id and book_id=p_book_id and revision=p_expected returning *;
  end if;
end $$;
create or replace function public.readmd_save_state(p_book_id text,p_expected integer,p_state jsonb)
returns setof public.readmd_reading_state language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in required'; end if;
  if p_expected < 0 or p_expected is null then raise exception 'Invalid revision'; end if;
  if not exists(select 1 from public.readmd_books where user_id=owner_id and book_id=p_book_id and deleted_at is null) then
    raise exception 'Book is not available';
  end if;
  if p_expected=0 then
    return query insert into public.readmd_reading_state(user_id,book_id,state) values(owner_id,p_book_id,p_state)
      on conflict(user_id,book_id) do nothing returning *;
  else
    return query update public.readmd_reading_state set state=p_state,revision=revision+1,updated_at=clock_timestamp()
      where user_id=owner_id and book_id=p_book_id and revision=p_expected returning *;
  end if;
end $$;
revoke all on function public.readmd_save_book(text,integer,jsonb,text,text,boolean) from public,anon;
revoke all on function public.readmd_save_state(text,integer,jsonb) from public,anon;
grant execute on function public.readmd_save_book(text,integer,jsonb,text,text,boolean) to authenticated;
grant execute on function public.readmd_save_state(text,integer,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('readmd-books','readmd-books',false,52428800,array['application/zip'])
on conflict(id) do update set public=false,file_size_limit=52428800,allowed_mime_types=array['application/zip'];
drop policy if exists readmd_bundle_read on storage.objects;
create policy readmd_bundle_read on storage.objects for select to authenticated
  using(bucket_id='readmd-books' and split_part(name,'/',1)=(select auth.uid())::text);
drop policy if exists readmd_bundle_insert on storage.objects;
create policy readmd_bundle_insert on storage.objects for insert to authenticated
  with check(bucket_id='readmd-books' and split_part(name,'/',1)=(select auth.uid())::text);
-- No UPDATE or DELETE policy: bundles are immutable; library removal uses tombstones.
commit;
