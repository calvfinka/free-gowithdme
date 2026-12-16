-- WiFi gratis (free.gowithdme.com): pemantauan perangkat, tindakan admin, dan iklan portal. Aman dijalankan ulang.
-- Jalankan di SQL Editor project Supabase yang sama dengan panel admin, SETELAH wifi.sql dan schema_rbac.sql (butuh is_owner, admin_audit, profiles).
-- Semua yang dibaca/diubah dari panel admin hanya untuk PEMILIK (is_owner). Tabel tertutup untuk aplikasi (RLS menolak semua);
-- gateway hanya lewat wifi_gateway_sync / _poll / _end (dijaga rahasia gateway), pengunjung portal hanya lewat view wifi_ads_live dan wifi_ad_event.
-- Yang dicatat: akun, perangkat (MAC, IP, nama DHCP), waktu sambung, jumlah data, jumlah permintaan DNS, dan RINGKASAN domain induk yang dibuka
-- selama sesi login (mis. "youtube.com: 120"), tanpa waktu per permintaan dan tanpa isi halaman. Sakelar: wifi_settings.log_domains.

-- ---------- pengaturan baru ----------
insert into public.wifi_settings(key,value) values ('idle_minutes','10'),('log_domains','1'),('retention_days','30'),('ads_walled','1')
  on conflict (key) do nothing;

-- ---------- tabel ----------
create table if not exists public.wifi_state(
  id int primary key default 1 check (id = 1),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create table if not exists public.wifi_devices(
  mac text primary key check (mac ~ '^[0-9a-f]{2}(:[0-9a-f]{2}){5}$'),
  first_seen timestamptz not null default now(), last_seen timestamptz not null default now(),
  hostname text, last_ip text, label text
);
create table if not exists public.wifi_activity(
  code text primary key,
  user_id uuid references auth.users(id) on delete set null,
  mac text, ip text, hostname text,
  started_at timestamptz not null default now(), last_seen timestamptz not null default now(),
  ended_at timestamptz, end_reason text,
  rx_bytes bigint not null default 0,       -- diterima dari HP = unggah
  tx_bytes bigint not null default 0,       -- dikirim ke HP = unduh
  dns_queries int not null default 0, dns_blocked int not null default 0,
  top_domains jsonb not null default '[]'::jsonb,
  peak_signal int
);
create index if not exists wifi_activity_started on public.wifi_activity (started_at desc);
create index if not exists wifi_activity_user on public.wifi_activity (user_id, started_at desc);
create index if not exists wifi_activity_mac on public.wifi_activity (mac);
create table if not exists public.wifi_events(
  id bigint generated always as identity primary key,
  at timestamptz not null default now(), kind text not null,
  code text, user_id uuid, mac text, ip text, detail jsonb not null default '{}'::jsonb
);
create index if not exists wifi_events_at on public.wifi_events (at desc);
create index if not exists wifi_events_code on public.wifi_events (code);
create table if not exists public.wifi_blocks(
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('mac','user')), value text not null,
  reason text check (reason is null or char_length(reason) <= 120),
  created_at timestamptz not null default now(), created_by uuid,
  unique (kind, value)
);
create table if not exists public.wifi_domain_rules(
  domain text primary key check (domain ~ '^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$'),
  kind text not null check (kind in ('block','allow')),
  note text check (note is null or char_length(note) <= 120),
  created_at timestamptz not null default now()
);
create table if not exists public.wifi_ads(
  id uuid primary key default gen_random_uuid(),
  slot text not null check (slot in ('top','login')),
  title text not null check (char_length(title) between 2 and 60),
  body text check (body is null or char_length(body) <= 140),
  label text not null default 'ad' check (label in ('ad','sponsor','partner','promo')),
  url text not null check (url ~* '^https://[^[:space:]"''<>]+$' and char_length(url) <= 500),
  tone text not null default 'brand' check (tone in ('brand','accent','sky','ink')),
  weight int not null default 5 check (weight between 1 and 10),
  starts_on date, ends_on date,
  active boolean not null default true,
  views bigint not null default 0, clicks bigint not null default 0,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint wifi_ads_dates_ok check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create table if not exists public.wifi_ad_daily(
  ad_id uuid not null references public.wifi_ads(id) on delete cascade, day date not null,
  views int not null default 0, clicks int not null default 0, primary key (ad_id, day)
);
alter table public.wifi_state enable row level security;       alter table public.wifi_devices enable row level security;
alter table public.wifi_activity enable row level security;    alter table public.wifi_events enable row level security;
alter table public.wifi_blocks enable row level security;      alter table public.wifi_domain_rules enable row level security;
alter table public.wifi_ads enable row level security;         alter table public.wifi_ad_daily enable row level security;
revoke all on public.wifi_state, public.wifi_devices, public.wifi_activity, public.wifi_events, public.wifi_blocks,
  public.wifi_domain_rules, public.wifi_ads, public.wifi_ad_daily from anon, authenticated;

-- ---------- penjaga ----------
create or replace function public._wifi_gw_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_secret,''),'UTF8')),'hex') = (select value from wifi_settings where key = 'gateway_hash')
$$;
create or replace function public._wifi_owner() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Hanya pemilik.' using errcode = '42501'; end if;
end $$;
revoke all on function public._wifi_gw_ok(text), public._wifi_owner() from public, anon, authenticated;

-- ---------- login WiFi: akun yang diblokir ditolak, sesinya tidak dibuka ----------
create or replace function public.wifi_authorize(p_code text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_exp timestamptz; v_ttl int;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_code !~ '^[A-Za-z0-9]{10,32}$' then raise exception 'bad_code'; end if;
  if exists (select 1 from wifi_blocks where kind = 'user' and value = v_uid::text) then raise exception 'blocked'; end if;
  if (select count(*) from wifi_sessions where user_id = v_uid and created_at > now() - interval '1 minute') >= 5 then raise exception 'rate_limited'; end if;
  select coalesce((select value::int from wifi_settings where key = 'ttl_minutes'), 120) into v_ttl;
  v_exp := now() + make_interval(mins => v_ttl);
  insert into wifi_sessions(code, user_id, expires_at) values (p_code, v_uid, v_exp);
  return v_exp;
end $$;

create or replace function public.wifi_gateway_poll(p_secret text, p_codes text[])
returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public._wifi_gw_ok(p_secret) then raise exception 'forbidden'; end if;
  return query select s.code, s.expires_at from wifi_sessions s
    where s.code = any(p_codes) and s.ended_at is null and s.expires_at > now()
      and not exists (select 1 from wifi_blocks b where b.kind = 'user' and b.value = s.user_id::text);
end $$;

-- ---------- gateway melapor tiap ~10 detik; jawabannya berisi aturan dari admin ----------
create or replace function public.wifi_gateway_sync(p_secret text, p_report jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  d jsonb; e jsonb; lg boolean; ret int; today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if not public._wifi_gw_ok(p_secret) then raise exception 'forbidden'; end if;
  lg := coalesce((select value from wifi_settings where key = 'log_domains'), '1') = '1';

  insert into wifi_state(id, updated_at, data)
  values (1, now(), jsonb_build_object('devices', coalesce(p_report->'devices','[]'::jsonb), 'stats', coalesce(p_report->'stats','{}'::jsonb)))
  on conflict (id) do update set updated_at = excluded.updated_at, data = excluded.data;

  for d in select x from jsonb_array_elements(coalesce(p_report->'devices','[]'::jsonb)) as t(x) limit 200 loop
    begin
      if coalesce(d->>'mac','') !~ '^[0-9a-f]{2}(:[0-9a-f]{2}){5}$' then continue; end if;
      insert into wifi_devices(mac, hostname, last_ip) values (d->>'mac', nullif(left(d->>'hostname',60),''), left(d->>'ip',45))
      on conflict (mac) do update set last_seen = now(), last_ip = excluded.last_ip, hostname = coalesce(excluded.hostname, wifi_devices.hostname);
      if coalesce(d->>'code','') ~ '^[A-Za-z0-9]{10,32}$' then
        insert into wifi_activity(code, user_id, mac, ip, hostname, rx_bytes, tx_bytes, dns_queries, dns_blocked, top_domains, peak_signal)
        values (d->>'code', (select user_id from wifi_sessions where code = d->>'code'), d->>'mac', left(d->>'ip',45), nullif(left(d->>'hostname',60),''),
                coalesce((d->>'rx')::bigint,0), coalesce((d->>'tx')::bigint,0), coalesce((d->>'dns')::int,0), coalesce((d->>'dns_blocked')::int,0),
                case when lg then coalesce(d->'top','[]'::jsonb) else '[]'::jsonb end, nullif(d->>'signal','')::int)
        on conflict (code) do update set
          last_seen = now(), mac = excluded.mac, ip = excluded.ip, hostname = coalesce(excluded.hostname, wifi_activity.hostname),
          rx_bytes = greatest(wifi_activity.rx_bytes, excluded.rx_bytes), tx_bytes = greatest(wifi_activity.tx_bytes, excluded.tx_bytes),
          dns_queries = greatest(wifi_activity.dns_queries, excluded.dns_queries), dns_blocked = greatest(wifi_activity.dns_blocked, excluded.dns_blocked),
          top_domains = excluded.top_domains, peak_signal = greatest(wifi_activity.peak_signal, excluded.peak_signal);
      end if;
    exception when others then null;   -- satu baris rusak tidak boleh menggagalkan laporan
    end;
  end loop;

  for e in select x from jsonb_array_elements(coalesce(p_report->'ended','[]'::jsonb)) as t(x) limit 100 loop
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, left(e->>'reason',60)) where code = e->>'code';
  end loop;

  insert into wifi_events(kind, code, user_id, mac, ip, detail)
  select left(coalesce(x->>'kind','info'),30), nullif(left(x->>'code',32),''), (select user_id from wifi_sessions where code = x->>'code'),
         nullif(left(x->>'mac',17),''), nullif(left(x->>'ip',45),''), coalesce(x->'detail','{}'::jsonb)
  from (select x from jsonb_array_elements(coalesce(p_report->'events','[]'::jsonb)) as t(x) limit 100) q;

  -- bersih-bersih sesekali (tanpa penjadwal): data lebih tua dari retention_days dihapus
  if random() < 0.003 then
    ret := coalesce((select value::int from wifi_settings where key = 'retention_days'), 30);
    delete from wifi_events where at < now() - make_interval(days => ret);
    delete from wifi_activity where started_at < now() - make_interval(days => ret);
  end if;

  return jsonb_build_object(
    'now', now(),
    'idle_minutes', coalesce((select value::int from wifi_settings where key = 'idle_minutes'), 10),
    'log_domains', lg,
    'block_macs', coalesce((select jsonb_agg(value) from wifi_blocks where kind = 'mac'), '[]'::jsonb),
    'block_domains', coalesce((select jsonb_agg(domain) from wifi_domain_rules where kind = 'block'), '[]'::jsonb),
    'allow_domains',
      coalesce((select jsonb_agg(domain) from wifi_domain_rules where kind = 'allow'), '[]'::jsonb)
      || case when coalesce((select value from wifi_settings where key = 'ads_walled'), '1') = '1' then
           -- tautan iklan yang sedang tayang ikut dibuka di DNS, supaya bisa diketuk sebelum login
           coalesce((select jsonb_agg(distinct h) from (
              select lower(substring(url from '^https://([^/:?#]+)')) h from wifi_ads
              where active and (starts_on is null or starts_on <= today) and (ends_on is null or ends_on >= today)) z where h is not null), '[]'::jsonb)
         else '[]'::jsonb end
  );
end $$;

create or replace function public.wifi_gateway_end(p_secret text, p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._wifi_gw_ok(p_secret) then raise exception 'forbidden'; end if;
  update wifi_sessions set ended_at = now() where code = p_code and ended_at is null;
end $$;

-- ---------- Panel Admin: baca ----------
create or replace function public.admin_wifi_live() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st wifi_state%rowtype; devs jsonb; tod jsonb; t0 timestamptz := (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta');
begin
  perform public._wifi_owner();
  select * into st from wifi_state where id = 1;
  select coalesce(jsonb_agg(
      t.x || jsonb_build_object('user_id', s.user_id, 'nickname', p.nickname, 'email', u.email,
        'blocked_mac', exists (select 1 from wifi_blocks b where b.kind = 'mac' and b.value = t.x->>'mac'),
        'blocked_user', s.user_id is not null and exists (select 1 from wifi_blocks b where b.kind = 'user' and b.value = s.user_id::text),
        'started_at', a.started_at)
      order by (t.x->>'code') is null, -(coalesce((t.x->>'rx')::bigint,0) + coalesce((t.x->>'tx')::bigint,0))), '[]'::jsonb)
    into devs
  from jsonb_array_elements(coalesce(st.data->'devices','[]'::jsonb)) as t(x)
  left join wifi_sessions s on s.code = t.x->>'code'
  left join wifi_activity a on a.code = t.x->>'code'
  left join auth.users u on u.id = s.user_id
  left join profiles p on p.id = s.user_id;
  select jsonb_build_object('sessions', count(*), 'users', count(distinct user_id), 'rx', coalesce(sum(rx_bytes),0), 'tx', coalesce(sum(tx_bytes),0))
    into tod from wifi_activity where started_at >= t0;
  return jsonb_build_object('updated_at', st.updated_at, 'online', coalesce(st.updated_at > now() - interval '45 seconds', false),
    'stats', coalesce(st.data->'stats','{}'::jsonb), 'devices', devs, 'today', tod);
end $$;

create or replace function public.admin_wifi_history(p_days int default 7, p_q text default null, p_limit int default 40, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare dd int := least(greatest(coalesce(p_days,7),1),365); lim int := least(greatest(coalesce(p_limit,40),1),100); ofs int := greatest(coalesce(p_offset,0),0);
        q text := nullif(trim(coalesce(p_q,'')),''); pat text; res jsonb;
begin
  perform public._wifi_owner();
  if q is not null then pat := '%' || replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_') || '%'; end if;
  with f as (
    select a.*, p.nickname, u.email from wifi_activity a
    left join auth.users u on u.id = a.user_id left join profiles p on p.id = a.user_id
    where a.started_at > now() - make_interval(days => dd)
      and (pat is null or u.email ilike pat or p.nickname ilike pat or a.mac ilike pat or a.hostname ilike pat or a.ip ilike pat)
  )
  select jsonb_build_object('total', (select count(*) from f),
    'rows', coalesce((select jsonb_agg(to_jsonb(r)) from (select * from f order by started_at desc limit lim offset ofs) r), '[]'::jsonb))
  into res;
  return res;
end $$;

create or replace function public.admin_wifi_events(p_code text default null, p_limit int default 50, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit,50),1),200);
begin
  perform public._wifi_owner();
  return coalesce((select jsonb_agg(to_jsonb(r)) from (
    select e.id, e.at, e.kind, e.code, e.mac, e.ip, e.detail, p.nickname, u.email
    from wifi_events e left join auth.users u on u.id = e.user_id left join profiles p on p.id = e.user_id
    where (p_code is null or e.code = p_code) and (p_before is null or e.id < p_before)
    order by e.id desc limit lim) r), '[]'::jsonb);
end $$;

create or replace function public.admin_wifi_daily(p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare dd int := least(greatest(coalesce(p_days,14),1),90); today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform public._wifi_owner();
  return coalesce((select jsonb_agg(jsonb_build_object('d', g.d::date::text, 'sessions', coalesce(x.s,0), 'users', coalesce(x.u,0), 'rx', coalesce(x.rx,0), 'tx', coalesce(x.tx,0)) order by g.d)
    from generate_series(today - (dd - 1), today, interval '1 day') as g(d)
    left join (select (started_at at time zone 'Asia/Jakarta')::date d, count(*) s, count(distinct user_id) u, sum(rx_bytes) rx, sum(tx_bytes) tx
               from wifi_activity where started_at > now() - make_interval(days => dd + 1) group by 1) x on x.d = g.d::date), '[]'::jsonb);
end $$;

-- ---------- Panel Admin: tindakan ----------
-- p_action: kick (args: code) | kick_user (user_id) | kick_all | extend (code, minutes -720..1440) | block_mac (mac, reason) | unblock_mac (mac)
--           | block_user (user_id, reason) | unblock_user (user_id)
create or replace function public.admin_wifi_action(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := coalesce(p_args,'{}'::jsonb); n int := 0; v_user uuid; v_mac text; v_code text; v_min int; v_reason text := nullif(left(trim(coalesce(a->>'reason','')),120),'');
begin
  perform public._wifi_owner();
  if p_action = 'kick' then
    v_code := a->>'code';
    update wifi_sessions set ended_at = now() where code = v_code and ended_at is null; get diagnostics n = row_count;
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, 'diputus admin') where code = v_code;
    select user_id into v_user from wifi_sessions where code = v_code;
  elsif p_action = 'kick_user' then
    v_user := (a->>'user_id')::uuid;
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, 'diputus admin') where code in (select code from wifi_sessions where user_id = v_user and ended_at is null);
    update wifi_sessions set ended_at = now() where user_id = v_user and ended_at is null; get diagnostics n = row_count;
  elsif p_action = 'kick_all' then
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, 'diputus admin') where code in (select code from wifi_sessions where ended_at is null);
    update wifi_sessions set ended_at = now() where ended_at is null; get diagnostics n = row_count;
  elsif p_action = 'extend' then
    v_code := a->>'code'; v_min := (a->>'minutes')::int;
    if v_min is null or v_min = 0 or v_min < -720 or v_min > 1440 then raise exception 'Menit harus antara -720 dan 1440 (bukan 0)'; end if;
    update wifi_sessions set expires_at = expires_at + make_interval(mins => v_min) where code = v_code and ended_at is null and expires_at > now(); get diagnostics n = row_count;
    select user_id into v_user from wifi_sessions where code = v_code;
  elsif p_action = 'block_mac' then
    v_mac := lower(trim(a->>'mac'));
    if v_mac !~ '^[0-9a-f]{2}(:[0-9a-f]{2}){5}$' then raise exception 'Alamat MAC tidak valid'; end if;
    insert into wifi_blocks(kind, value, reason, created_by) values ('mac', v_mac, v_reason, auth.uid()) on conflict (kind, value) do update set reason = excluded.reason;
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, 'perangkat diblokir') where mac = v_mac and ended_at is null;
    update wifi_sessions set ended_at = now() where ended_at is null and code in (select code from wifi_activity where mac = v_mac); get diagnostics n = row_count;
  elsif p_action = 'unblock_mac' then
    v_mac := lower(trim(a->>'mac')); delete from wifi_blocks where kind = 'mac' and value = v_mac; get diagnostics n = row_count;
  elsif p_action = 'block_user' then
    v_user := (a->>'user_id')::uuid;
    insert into wifi_blocks(kind, value, reason, created_by) values ('user', v_user::text, v_reason, auth.uid()) on conflict (kind, value) do update set reason = excluded.reason;
    update wifi_activity set ended_at = coalesce(ended_at, now()), end_reason = coalesce(end_reason, 'akun diblokir') where code in (select code from wifi_sessions where user_id = v_user and ended_at is null);
    update wifi_sessions set ended_at = now() where user_id = v_user and ended_at is null; get diagnostics n = row_count;
  elsif p_action = 'unblock_user' then
    v_user := (a->>'user_id')::uuid; delete from wifi_blocks where kind = 'user' and value = v_user::text; get diagnostics n = row_count;
  else
    raise exception 'Tindakan tidak dikenal';
  end if;
  insert into wifi_events(kind, code, user_id, mac, detail) values ('admin_' || p_action, v_code, v_user, v_mac, jsonb_build_object('oleh', auth.uid(), 'args', a - 'reason', 'alasan', v_reason));
  insert into admin_audit(actor, action, target, detail) values (auth.uid(), 'wifi.' || p_action, v_user, a);
  return jsonb_build_object('ok', true, 'affected', n);
end $$;

create or replace function public.admin_wifi_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._wifi_owner();
  return coalesce((select jsonb_object_agg(key, value) from wifi_settings where key in ('ttl_minutes','idle_minutes','log_domains','retention_days','ads_walled')), '{}'::jsonb);
end $$;
create or replace function public.admin_wifi_setting_set(p_key text, p_value text) returns void
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  perform public._wifi_owner();
  if p_key in ('log_domains','ads_walled') then
    if p_value not in ('0','1') then raise exception 'Nilai harus 0 atau 1'; end if;
  elsif p_key in ('ttl_minutes','idle_minutes','retention_days') then
    if p_value !~ '^[0-9]{1,4}$' then raise exception 'Nilai harus angka'; end if; v := p_value::int;
    if p_key = 'ttl_minutes' and v not between 10 and 1440 then raise exception 'Durasi sesi 10 sampai 1440 menit'; end if;
    if p_key = 'idle_minutes' and v not between 2 and 240 then raise exception 'Batas diam 2 sampai 240 menit'; end if;
    if p_key = 'retention_days' and v not between 1 and 365 then raise exception 'Simpan data 1 sampai 365 hari'; end if;
  else raise exception 'Pengaturan tidak dikenal'; end if;
  insert into wifi_settings(key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value;
  insert into admin_audit(actor, action, detail) values (auth.uid(), 'wifi.setting', jsonb_build_object('key', p_key, 'value', p_value));
end $$;

create or replace function public.admin_wifi_rules() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._wifi_owner();
  return jsonb_build_object(
    'domains', coalesce((select jsonb_agg(to_jsonb(r) order by r.kind, r.domain) from wifi_domain_rules r), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'value', b.value, 'reason', b.reason, 'created_at', b.created_at,
        'nickname', p.nickname, 'email', u.email, 'hostname', d.hostname) order by b.created_at desc)
      from wifi_blocks b left join auth.users u on b.kind = 'user' and u.id::text = b.value
      left join profiles p on b.kind = 'user' and p.id::text = b.value left join wifi_devices d on b.kind = 'mac' and d.mac = b.value), '[]'::jsonb));
end $$;
create or replace function public.admin_wifi_rule_save(p_domain text, p_kind text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare dm text := lower(trim(coalesce(p_domain,'')));
begin
  perform public._wifi_owner();
  dm := regexp_replace(dm, '^https?://', ''); dm := regexp_replace(dm, '[/?#].*$', ''); dm := regexp_replace(dm, '^www\.', '');
  if dm !~ '^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$' or dm !~ '\.' then raise exception 'Nama domain tidak valid (contoh: contoh.com)'; end if;
  if p_kind not in ('block','allow') then raise exception 'Jenis harus block atau allow'; end if;
  if p_kind = 'block' and (dm = 'gowithdme.com' or dm like '%.gowithdme.com' or dm = 'supabase.co') then raise exception 'Domain ini dibutuhkan portal, tidak boleh diblokir'; end if;
  insert into wifi_domain_rules(domain, kind, note) values (dm, p_kind, nullif(left(trim(coalesce(p_note,'')),120),''))
  on conflict (domain) do update set kind = excluded.kind, note = excluded.note;
  insert into admin_audit(actor, action, detail) values (auth.uid(), 'wifi.rule', jsonb_build_object('domain', dm, 'kind', p_kind));
end $$;
create or replace function public.admin_wifi_rule_delete(p_domain text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._wifi_owner();
  delete from wifi_domain_rules where domain = lower(trim(p_domain));
  insert into admin_audit(actor, action, detail) values (auth.uid(), 'wifi.rule.hapus', jsonb_build_object('domain', p_domain));
end $$;

-- ---------- Iklan portal ----------
create or replace view public.wifi_ads_live as
select id, slot, title, body, label, url, tone, weight from wifi_ads
where active and (starts_on is null or starts_on <= (now() at time zone 'Asia/Jakarta')::date)
              and (ends_on   is null or ends_on   >= (now() at time zone 'Asia/Jakarta')::date);
grant select on public.wifi_ads_live to anon, authenticated;

create or replace function public.wifi_ad_event(p_id uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare v int := (p_kind = 'view')::int; c int := (p_kind = 'click')::int;
begin
  if p_kind is null or p_kind not in ('view','click') then return; end if;
  update wifi_ads set views = views + v, clicks = clicks + c where id = p_id and active;
  if not found then return; end if;
  insert into wifi_ad_daily(ad_id, day, views, clicks) values (p_id, (now() at time zone 'Asia/Jakarta')::date, v, c)
  on conflict (ad_id, day) do update set views = wifi_ad_daily.views + excluded.views, clicks = wifi_ad_daily.clicks + excluded.clicks;
end $$;

create or replace function public.admin_wifi_ads() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  perform public._wifi_owner();
  return coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object(
      'views_7', coalesce((select sum(views) from wifi_ad_daily d where d.ad_id = a.id and d.day > today - 7), 0),
      'clicks_7', coalesce((select sum(clicks) from wifi_ad_daily d where d.ad_id = a.id and d.day > today - 7), 0),
      'daily', coalesce((select jsonb_agg(jsonb_build_object('d', d.day::text, 'views', d.views, 'clicks', d.clicks) order by d.day) from wifi_ad_daily d where d.ad_id = a.id and d.day > today - 14), '[]'::jsonb))
    order by a.active desc, a.created_at desc) from wifi_ads a), '[]'::jsonb);
end $$;

create or replace function public.admin_wifi_ad_save(
  p_id uuid, p_slot text, p_title text, p_body text, p_label text, p_url text, p_tone text, p_weight int, p_starts date, p_ends date, p_active boolean
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_title text := trim(coalesce(p_title,'')); v_body text := nullif(trim(coalesce(p_body,'')),''); v_url text := trim(coalesce(p_url,'')); v_id uuid;
begin
  perform public._wifi_owner();
  if p_slot not in ('top','login') then raise exception 'Tempat pemasangan tidak dikenal'; end if;
  if char_length(v_title) < 2 or char_length(v_title) > 60 then raise exception 'Judul 2 sampai 60 karakter'; end if;
  if v_body is not null and char_length(v_body) > 140 then raise exception 'Teks pendukung maksimal 140 karakter'; end if;
  if p_label not in ('ad','sponsor','partner','promo') then raise exception 'Label tidak dikenal'; end if;
  if v_url !~* '^https://[^[:space:]"''<>]+$' or char_length(v_url) > 500 then raise exception 'Tautan harus diawali https://'; end if;
  if p_tone not in ('brand','accent','sky','ink') then raise exception 'Warna tidak dikenal'; end if;
  if p_weight is null or p_weight < 1 or p_weight > 10 then raise exception 'Bobot 1 sampai 10'; end if;
  if p_starts is not null and p_ends is not null and p_ends < p_starts then raise exception 'Tanggal akhir sebelum tanggal mulai'; end if;
  if p_id is null then
    insert into wifi_ads(slot, title, body, label, url, tone, weight, starts_on, ends_on, active, created_by)
    values (p_slot, v_title, v_body, p_label, v_url, p_tone, p_weight, p_starts, p_ends, coalesce(p_active, true), auth.uid()) returning id into v_id;
  else
    update wifi_ads set slot = p_slot, title = v_title, body = v_body, label = p_label, url = v_url, tone = p_tone, weight = p_weight,
      starts_on = p_starts, ends_on = p_ends, active = coalesce(p_active, true), updated_at = now() where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Iklan tidak ditemukan'; end if;
  end if;
  insert into admin_audit(actor, action, detail) values (auth.uid(), 'wifi.iklan.simpan', jsonb_build_object('id', v_id, 'judul', v_title));
  return v_id;
end $$;
create or replace function public.admin_wifi_ad_toggle(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._wifi_owner();
  update wifi_ads set active = coalesce(p_active,false), updated_at = now() where id = p_id;
  if not found then raise exception 'Iklan tidak ditemukan'; end if;
end $$;
create or replace function public.admin_wifi_ad_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._wifi_owner();
  delete from wifi_ads where id = p_id;
  if not found then raise exception 'Iklan tidak ditemukan'; end if;
  insert into admin_audit(actor, action, detail) values (auth.uid(), 'wifi.iklan.hapus', jsonb_build_object('id', p_id));
end $$;

-- ---------- izin eksekusi ----------
revoke all on function public.wifi_authorize(text), public.wifi_gateway_poll(text,text[]), public.wifi_gateway_sync(text,jsonb), public.wifi_gateway_end(text,text),
  public.admin_wifi_live(), public.admin_wifi_history(int,text,int,int), public.admin_wifi_events(text,int,bigint), public.admin_wifi_daily(int),
  public.admin_wifi_action(text,jsonb), public.admin_wifi_settings(), public.admin_wifi_setting_set(text,text), public.admin_wifi_rules(),
  public.admin_wifi_rule_save(text,text,text), public.admin_wifi_rule_delete(text), public.wifi_ad_event(uuid,text), public.admin_wifi_ads(),
  public.admin_wifi_ad_save(uuid,text,text,text,text,text,text,int,date,date,boolean), public.admin_wifi_ad_toggle(uuid,boolean), public.admin_wifi_ad_delete(uuid)
  from public, anon, authenticated;
grant execute on function public.wifi_authorize(text) to authenticated;
grant execute on function public.wifi_gateway_poll(text,text[]), public.wifi_gateway_sync(text,jsonb), public.wifi_gateway_end(text,text) to anon, authenticated;
grant execute on function public.wifi_ad_event(uuid,text) to anon, authenticated;
grant execute on function public.admin_wifi_live(), public.admin_wifi_history(int,text,int,int), public.admin_wifi_events(text,int,bigint), public.admin_wifi_daily(int),
  public.admin_wifi_action(text,jsonb), public.admin_wifi_settings(), public.admin_wifi_setting_set(text,text), public.admin_wifi_rules(),
  public.admin_wifi_rule_save(text,text,text), public.admin_wifi_rule_delete(text), public.admin_wifi_ads(),
  public.admin_wifi_ad_save(uuid,text,text,text,text,text,text,int,date,date,boolean), public.admin_wifi_ad_toggle(uuid,boolean), public.admin_wifi_ad_delete(uuid) to authenticated;
