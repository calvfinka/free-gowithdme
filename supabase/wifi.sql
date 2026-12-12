-- WiFi onboarding (free.gowithdme.com). Aman dijalankan ulang.
create table if not exists public.wifi_sessions(
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Za-z0-9]{10,32}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz
);
create index if not exists wifi_sessions_user_idx on public.wifi_sessions(user_id, created_at desc);
create table if not exists public.wifi_settings(key text primary key, value text not null);
alter table public.wifi_sessions enable row level security;
alter table public.wifi_settings enable row level security;
drop policy if exists wifi_sessions_own_read on public.wifi_sessions;
create policy wifi_sessions_own_read on public.wifi_sessions for select to authenticated using (user_id = (select auth.uid()));
insert into public.wifi_settings(key,value) values ('gateway_hash','74c76199bbd44c85ca547b686f897d9ba32fb003a55143161518720348230086'),('ttl_minutes','120') on conflict (key) do nothing;

create or replace function public.wifi_authorize(p_code text) returns timestamptz
language plpgsql security definer set search_path=public as $$
declare v_uid uuid := auth.uid(); v_exp timestamptz; v_ttl int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_code !~ '^[A-Za-z0-9]{10,32}$' then raise exception 'bad_code'; end if;
  if (select count(*) from wifi_sessions where user_id=v_uid and created_at>now()-interval '1 minute')>=5 then raise exception 'rate_limited'; end if;
  select coalesce((select value::int from wifi_settings where key='ttl_minutes'),120) into v_ttl;
  v_exp := now()+make_interval(mins=>v_ttl);
  insert into wifi_sessions(code,user_id,expires_at) values(p_code,v_uid,v_exp);
  return v_exp;
end $$;

create or replace function public.wifi_logout(p_code text) returns void
language sql security definer set search_path=public as $$
  update wifi_sessions set ended_at=now() where code=p_code and user_id=auth.uid() and ended_at is null;
$$;

create or replace function public.wifi_gateway_poll(p_secret text, p_codes text[])
returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if encode(sha256(convert_to(p_secret,'UTF8')),'hex') is distinct from (select value from wifi_settings where key='gateway_hash') then raise exception 'forbidden'; end if;
  return query select s.code, s.expires_at from wifi_sessions s where s.code = any(p_codes) and s.ended_at is null and s.expires_at>now();
end $$;

create or replace function public.wifi_gateway_end(p_secret text, p_code text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if encode(sha256(convert_to(p_secret,'UTF8')),'hex') is distinct from (select value from wifi_settings where key='gateway_hash') then raise exception 'forbidden'; end if;
  update wifi_sessions set ended_at=now() where code=p_code and ended_at is null;
end $$;

revoke all on function public.wifi_authorize(text), public.wifi_logout(text), public.wifi_gateway_poll(text,text[]), public.wifi_gateway_end(text,text) from public, anon, authenticated;
grant execute on function public.wifi_authorize(text), public.wifi_logout(text) to authenticated;
grant execute on function public.wifi_gateway_poll(text,text[]), public.wifi_gateway_end(text,text) to anon, authenticated;
