-- Run after 002 in the same project's SQL Editor.
-- One shared library: anyone with site access can read and update progress.
-- Book content and file uploads remain owner-only.
begin;
create table if not exists public.readmd_public_reader (
  singleton boolean primary key default true check(singleton),
  owner_id uuid not null
);
alter table public.readmd_public_reader enable row level security;
revoke all on public.readmd_public_reader from anon,authenticated;
grant select on public.readmd_public_reader to anon,authenticated;
drop policy if exists readmd_reader_config on public.readmd_public_reader;
create policy readmd_reader_config on public.readmd_public_reader for select to anon,authenticated using(true);
-- The personal project already has one library. Never guess between owners.
do $$
declare chosen uuid; owners integer;
begin
  if not exists(select 1 from public.readmd_public_reader) then
    select count(distinct user_id),min(user_id::text)::uuid into owners,chosen from public.readmd_books;
    if owners <> 1 then raise exception 'Sync a book from your local app first. This setup requires exactly one library owner.'; end if;
    insert into public.readmd_public_reader(singleton,owner_id) values(true,chosen);
  end if;
end $$;
drop policy if exists readmd_shared_books on public.readmd_books;
create policy readmd_shared_books on public.readmd_books for select to anon
  using(user_id=(select owner_id from public.readmd_public_reader where singleton));
drop policy if exists readmd_shared_state on public.readmd_reading_state;
create policy readmd_shared_state on public.readmd_reading_state for select to anon
  using(user_id=(select owner_id from public.readmd_public_reader where singleton));
drop policy if exists readmd_shared_bundle on storage.objects;
create policy readmd_shared_bundle on storage.objects for select to anon
  using(bucket_id='readmd-books' and exists(
    select 1 from public.readmd_books b
    where b.user_id=(select owner_id from public.readmd_public_reader where singleton)
      and b.object_path=name and b.deleted_at is null
  ));
create or replace function public.readmd_save_shared_state(p_book_id text,p_expected integer,p_state jsonb)
returns setof public.readmd_reading_state language plpgsql security definer set search_path='' as $$
declare owner_id uuid; anchor jsonb;
begin
  select r.owner_id into owner_id from public.readmd_public_reader r where singleton;
  if owner_id is null then raise exception 'Shared library setup is incomplete'; end if;
  if p_expected is null or p_expected<0 then raise exception 'Invalid revision'; end if;
  if p_state is null or jsonb_typeof(p_state)<>'object' or octet_length(p_state::text)>32768
    or jsonb_typeof(p_state->'updated') is distinct from 'number'
    or not (p_state ?& array['position','bookmark','updated']) then raise exception 'Invalid reading state'; end if;
  if (p_state->>'updated')::numeric<0 or (p_state->>'updated')::numeric>8640000000000000 then raise exception 'Invalid reading date'; end if;
  for anchor in select value from jsonb_each(p_state) where key in ('position','bookmark') loop
    if jsonb_typeof(anchor)='null' then continue; end if;
    if jsonb_typeof(anchor)<>'object'
      or jsonb_typeof(anchor->'chapterId') is distinct from 'string'
      or jsonb_typeof(anchor->'blockId') is distinct from 'string'
      or coalesce(anchor->>'chapterId','') !~ '^[A-Za-z0-9_-]{1,100}$'
      or coalesce(anchor->>'blockId','') !~ '^[A-Za-z0-9_-]{1,100}$'
      or jsonb_typeof(anchor->'offset') is distinct from 'number' then raise exception 'Invalid reading anchor'; end if;
    if (anchor->>'offset')::numeric<0 or (anchor->>'offset')::numeric>10000000 then raise exception 'Invalid reading offset'; end if;
  end loop;
  perform 1 from public.readmd_books b where b.user_id=owner_id and b.book_id=p_book_id and b.deleted_at is null for share;
  if not found then raise exception 'Book is not available'; end if;
  if p_expected=0 then
    return query insert into public.readmd_reading_state(user_id,book_id,state) values(owner_id,p_book_id,p_state)
      on conflict(user_id,book_id) do nothing returning *;
  else
    return query update public.readmd_reading_state s set state=p_state,revision=s.revision+1,updated_at=clock_timestamp()
      where s.user_id=owner_id and s.book_id=p_book_id and s.revision=p_expected returning s.*;
  end if;
end $$;
revoke all on function public.readmd_save_shared_state(text,integer,jsonb) from public;
grant execute on function public.readmd_save_shared_state(text,integer,jsonb) to anon;
commit;
