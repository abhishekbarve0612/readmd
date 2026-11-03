-- AI reader comments. Run after 003 in the same project's SQL Editor.
-- Everyone with site access can read the shared library's discussions and post
-- their own comments. Only the server (service role) writes AI comments, casts,
-- generation jobs and allowance counters.
begin;

create table if not exists public.readmd_ai_casts (
  owner_id uuid not null,
  book_id text not null,
  seed text not null check (char_length(seed) between 8 and 100),
  catalog_version integer not null,
  profiles jsonb not null check (jsonb_typeof(profiles) = 'array'),
  enabled boolean not null default true,
  density text not null default 'normal' check (density in ('sparse','normal')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id,book_id),
  foreign key (owner_id,book_id) references public.readmd_books(user_id,book_id) on delete cascade
);

create table if not exists public.readmd_comments (
  id uuid primary key,
  owner_id uuid not null,
  book_id text not null,
  block_id text not null check (block_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  chapter_id text check (chapter_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  author text not null check (author in ('user','ai')),
  profile_id text check (profile_id ~ '^r[0-9]{1,2}$'),
  parent_id uuid references public.readmd_comments(id) on delete cascade,
  reply_to uuid references public.readmd_comments(id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  job_key text,
  seq bigint generated always as identity,
  created_at timestamptz not null default clock_timestamp(),
  check ((author = 'ai') = (profile_id is not null)),
  foreign key (owner_id,book_id) references public.readmd_books(user_id,book_id) on delete cascade
);
create index if not exists readmd_comments_book_block on public.readmd_comments(owner_id,book_id,block_id,seq);

create table if not exists public.readmd_ai_jobs (
  job_key text primary key check (char_length(job_key) <= 300),
  owner_id uuid not null,
  book_id text not null,
  chapter_id text,
  block_id text not null,
  kind text not null check (kind in ('moment','reply')),
  status text not null check (status in ('new','running','completed','failed')),
  lease_until timestamptz,
  attempts integer not null default 0,
  model text,
  usage jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (owner_id,book_id) references public.readmd_books(user_id,book_id) on delete cascade
);
create index if not exists readmd_ai_jobs_chapter on public.readmd_ai_jobs(owner_id,book_id,chapter_id,kind);

create table if not exists public.readmd_ai_allowance (
  day date not null,
  scope text not null,
  count integer not null default 0,
  primary key (day,scope)
);

alter table public.readmd_ai_casts enable row level security;
alter table public.readmd_comments enable row level security;
alter table public.readmd_ai_jobs enable row level security;
alter table public.readmd_ai_allowance enable row level security;
revoke all on public.readmd_ai_casts,public.readmd_comments,public.readmd_ai_jobs,public.readmd_ai_allowance from anon,authenticated;
grant select on public.readmd_ai_casts,public.readmd_comments,public.readmd_ai_jobs to anon,authenticated;

drop policy if exists readmd_ai_casts_shared on public.readmd_ai_casts;
create policy readmd_ai_casts_shared on public.readmd_ai_casts for select to anon,authenticated
  using (owner_id = (select owner_id from public.readmd_public_reader where singleton));
drop policy if exists readmd_comments_shared on public.readmd_comments;
create policy readmd_comments_shared on public.readmd_comments for select to anon,authenticated
  using (owner_id = (select owner_id from public.readmd_public_reader where singleton));
drop policy if exists readmd_ai_jobs_shared on public.readmd_ai_jobs;
create policy readmd_ai_jobs_shared on public.readmd_ai_jobs for select to anon,authenticated
  using (owner_id = (select owner_id from public.readmd_public_reader where singleton));

-- A reader's own comment. Replaying the same id returns the saved row instead of duplicating it.
create or replace function public.readmd_post_comment(
  p_id uuid,p_book_id text,p_block_id text,p_chapter_id text,p_parent_id uuid,p_reply_to uuid,p_body text
) returns setof public.readmd_comments language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_parent uuid; v_body text := btrim(coalesce(p_body,''));
begin
  select r.owner_id into v_owner from public.readmd_public_reader r where singleton;
  if v_owner is null then raise exception 'Shared library setup is incomplete'; end if;
  if p_id is null then raise exception 'Missing comment id'; end if;
  if char_length(v_body) < 1 or char_length(v_body) > 2000 then raise exception 'Comments must be 1 to 2000 characters'; end if;
  if exists(select 1 from public.readmd_comments c where c.id = p_id) then
    return query select * from public.readmd_comments c
      where c.id = p_id and c.owner_id = v_owner and c.author = 'user' and c.body = v_body;
    return;
  end if;
  perform 1 from public.readmd_books b where b.user_id = v_owner and b.book_id = p_book_id and b.deleted_at is null for share;
  if not found then raise exception 'Book is not available'; end if;
  if p_parent_id is not null then
    -- Replies nest one level: a reply to a reply sits under the same top-level comment.
    select coalesce(c.parent_id,c.id) into v_parent from public.readmd_comments c
      where c.id = p_parent_id and c.owner_id = v_owner and c.book_id = p_book_id and c.block_id = p_block_id;
    if v_parent is null then raise exception 'Reply target is not in this paragraph'; end if;
  end if;
  if p_reply_to is not null and not exists(select 1 from public.readmd_comments c
      where c.id = p_reply_to and c.owner_id = v_owner and c.book_id = p_book_id and c.block_id = p_block_id) then
    raise exception 'Reply target is not in this paragraph';
  end if;
  return query insert into public.readmd_comments(id,owner_id,book_id,block_id,chapter_id,author,parent_id,reply_to,body)
    values(p_id,v_owner,p_book_id,p_block_id,p_chapter_id,'user',v_parent,coalesce(p_reply_to,p_parent_id),v_body)
    returning *;
end $$;

create or replace function public.readmd_ai_set_options(p_book_id text,p_enabled boolean,p_density text)
returns setof public.readmd_ai_casts language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  select r.owner_id into v_owner from public.readmd_public_reader r where singleton;
  if p_density is not null and p_density not in ('sparse','normal') then raise exception 'Invalid density'; end if;
  return query update public.readmd_ai_casts c
    set enabled = coalesce(p_enabled,c.enabled), density = coalesce(p_density,c.density), updated_at = now()
    where c.owner_id = v_owner and c.book_id = p_book_id returning c.*;
end $$;

-- Server only: claim a generation job and reserve allowance atomically.
-- Returns claimed, done, busy, failed, gone, chapter_cap, daily_cap or ip_cap.
create or replace function public.readmd_ai_claim(
  p_job_key text,p_owner uuid,p_book_id text,p_chapter_id text,p_block_id text,p_kind text,
  p_ip text,p_daily_cap integer,p_ip_cap integer,p_chapter_cap integer,p_lease_seconds integer
) returns text language plpgsql security definer set search_path = '' as $$
declare j public.readmd_ai_jobs; v_day date := (now() at time zone 'utc')::date; n integer;
begin
  perform 1 from public.readmd_books b where b.user_id = p_owner and b.book_id = p_book_id and b.deleted_at is null for share;
  if not found then return 'gone'; end if;
  insert into public.readmd_ai_jobs(job_key,owner_id,book_id,chapter_id,block_id,kind,status)
    values(p_job_key,p_owner,p_book_id,p_chapter_id,p_block_id,p_kind,'new') on conflict(job_key) do nothing;
  select * into j from public.readmd_ai_jobs where job_key = p_job_key for update;
  if j.status = 'completed' then return 'done'; end if;
  if j.status = 'running' and j.lease_until > now() then return 'busy'; end if;
  if j.status = 'failed' and j.attempts >= 3 then return 'failed'; end if;
  if p_kind = 'moment' and (select count(*) from public.readmd_ai_jobs x
      where x.owner_id = p_owner and x.book_id = p_book_id and x.chapter_id is not distinct from p_chapter_id
        and x.kind = 'moment' and x.status in ('running','completed') and x.job_key <> p_job_key) >= p_chapter_cap then
    return 'chapter_cap';
  end if;
  insert into public.readmd_ai_allowance as a(day,scope,count) values(v_day,'all',1)
    on conflict(day,scope) do update set count = a.count + 1 where a.count < p_daily_cap returning a.count into n;
  if n is null then return 'daily_cap'; end if;
  if p_ip is not null then
    n := null;
    insert into public.readmd_ai_allowance as a(day,scope,count) values(v_day,'ip:' || p_ip,1)
      on conflict(day,scope) do update set count = a.count + 1 where a.count < p_ip_cap returning a.count into n;
    if n is null then
      update public.readmd_ai_allowance set count = count - 1 where day = v_day and scope = 'all';
      return 'ip_cap';
    end if;
  end if;
  update public.readmd_ai_jobs set status = 'running', lease_until = now() + make_interval(secs => p_lease_seconds),
    attempts = attempts + 1, error = null, updated_at = now() where job_key = p_job_key;
  return 'claimed';
end $$;

-- Server only: store generated comments and finish the job in one transaction.
create or replace function public.readmd_ai_complete(p_job_key text,p_rows jsonb,p_model text,p_usage jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare j public.readmd_ai_jobs; r jsonb; n integer := 0;
begin
  select * into j from public.readmd_ai_jobs where job_key = p_job_key for update;
  if not found or j.status <> 'running' then raise exception 'Job is not running'; end if;
  perform 1 from public.readmd_books b where b.user_id = j.owner_id and b.book_id = j.book_id and b.deleted_at is null for share;
  if not found then
    update public.readmd_ai_jobs set status = 'failed', error = 'book removed', lease_until = null, updated_at = now() where job_key = p_job_key;
    return 0;
  end if;
  for r in select value from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) loop
    insert into public.readmd_comments(id,owner_id,book_id,block_id,chapter_id,author,profile_id,parent_id,reply_to,body,job_key)
    values((r->>'id')::uuid,j.owner_id,j.book_id,j.block_id,j.chapter_id,'ai',r->>'profile_id',
      (r->>'parent_id')::uuid,(r->>'reply_to')::uuid,r->>'body',p_job_key);
    n := n + 1;
  end loop;
  update public.readmd_ai_jobs set status = 'completed', model = p_model, usage = p_usage, lease_until = null, updated_at = now()
    where job_key = p_job_key;
  return n;
end $$;

create or replace function public.readmd_ai_fail(p_job_key text,p_error text)
returns void language sql security definer set search_path = '' as $$
  update public.readmd_ai_jobs set status = 'failed', error = left(p_error,500), lease_until = null, updated_at = now()
  where job_key = p_job_key and status = 'running';
$$;

revoke all on function public.readmd_post_comment(uuid,text,text,text,uuid,uuid,text) from public;
revoke all on function public.readmd_ai_set_options(text,boolean,text) from public;
revoke all on function public.readmd_ai_claim(text,uuid,text,text,text,text,text,integer,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.readmd_ai_complete(text,jsonb,text,jsonb) from public,anon,authenticated;
revoke all on function public.readmd_ai_fail(text,text) from public,anon,authenticated;
grant execute on function public.readmd_post_comment(uuid,text,text,text,uuid,uuid,text) to anon,authenticated;
grant execute on function public.readmd_ai_set_options(text,boolean,text) to anon,authenticated;
do $$ begin
  if exists(select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.readmd_ai_casts,public.readmd_comments,public.readmd_ai_jobs,public.readmd_ai_allowance to service_role;
    grant execute on function public.readmd_ai_claim(text,uuid,text,text,text,text,text,integer,integer,integer,integer) to service_role;
    grant execute on function public.readmd_ai_complete(text,jsonb,text,jsonb) to service_role;
    grant execute on function public.readmd_ai_fail(text,text) to service_role;
  end if;
end $$;
commit;
