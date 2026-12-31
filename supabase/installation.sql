-- Sans Oreillette Fantasy : multijoueur en ligne.
-- À coller une seule fois dans Supabase > SQL Editor, puis « Run ». Peut être relancé sans rien effacer.
--
-- La table n'est accessible à personne directement : le site passe par les fonctions ci-dessous,
-- qui vérifient le compte connecté, le code du lobby et le tour de jeu.

create schema if not exists cyclofantasy;
revoke all on schema cyclofantasy from public;

-- Première version (sans comptes) : ses tables et fonctions ne servent plus.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'cyclofantasy' and column_name = 'host_hash') then
    drop table cyclofantasy.lobbies;
  end if;
end $$;
drop function if exists public.cf_create(jsonb, text);
drop function if exists public.cf_join(text, text, text);
drop function if exists public.cf_pick(text, text, text, text, integer);
drop function if exists public.cf_save(text, text, integer, jsonb);
drop function if exists public.cf_release(text, text, text);
drop function if exists public.cf_delete(text, text);
drop function if exists cyclofantasy.h(text);

create table if not exists cyclofantasy.lobbies (
  code       text primary key,
  data       jsonb not null,
  version    integer not null default 1,
  host       uuid not null references auth.users (id) on delete cascade,
  seats      jsonb not null default '{}'::jsonb,   -- { joueur : compte }
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table cyclofantasy.lobbies enable row level security;

create or replace function cyclofantasy.me() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'connexion requise' using errcode = '42501'; end if;
  return auth.uid();
end $$;

create or replace function cyclofantasy.now_ms() returns bigint
language sql stable set search_path = '' as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;

-- Créer un lobby : renvoie son code à 6 caractères
create or replace function public.cf_create(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c text; abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if (select count(*) from cyclofantasy.lobbies where host = cyclofantasy.me()) >= 100 then raise exception 'trop de lobbies'; end if;
  if jsonb_typeof(p_data -> 'order') is distinct from 'array' or jsonb_typeof(p_data -> 'riders') is distinct from 'array'
     or length(p_data::text) > 600000 then raise exception 'lobby invalide'; end if;
  loop
    c := '';
    for i in 1..6 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    begin
      insert into cyclofantasy.lobbies (code, data, host) values (c, p_data, cyclofantasy.me());
      return jsonb_build_object('code', c, 'version', 1, 'now', cyclofantasy.now_ms());
    exception when unique_violation then null;
    end;
  end loop;
end $$;

-- Lire un lobby ; les données ne sont renvoyées que si elles ont changé
create or replace function public.cf_get(p_code text, p_version integer default 0) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', l.version, 'now', cyclofantasy.now_ms(), 'host', l.host = u.id,
    'seat', (select k from jsonb_each_text(l.seats) e(k, v) where v = u.id::text limit 1),
    'seats', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(l.seats) k),
    'data', case when l.version = p_version then null else l.data end)
  from (select cyclofantasy.me() as id) u, cyclofantasy.lobbies l where l.code = upper(p_code)
$$;

-- Codes des lobbies du compte connecté (pour les retrouver sur un autre appareil)
create or replace function public.cf_mine() returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.code), '[]'::jsonb) from (
    select l.code from (select cyclofantasy.me() as id) u, cyclofantasy.lobbies l
    where l.host = u.id or exists (select 1 from jsonb_each_text(l.seats) e(k, v) where v = u.id::text)
    order by l.created_at desc limit 60) x
$$;

-- Prendre la place d'un joueur (une seule place par compte)
create or replace function public.cf_join(p_code text, p_player text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies; u text := cyclofantasy.me()::text;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  if not (l.data -> 'order') ? p_player then return jsonb_build_object('error', 'joueur'); end if;
  if l.seats ? p_player and l.seats ->> p_player <> u then return jsonb_build_object('error', 'pris'); end if;
  update cyclofantasy.lobbies set seats =
    (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(l.seats) e(k, v) where v <> u) || jsonb_build_object(p_player, u)
    where code = l.code;
  return jsonb_build_object('ok', true);
end $$;

-- Quitter un lobby : la place redevient libre
create or replace function public.cf_leave(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u text := cyclofantasy.me()::text;
begin
  update cyclofantasy.lobbies set seats = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(seats) e(k, v) where v <> u)
    where code = upper(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- Choisir un coureur : seulement à son tour (l'hôte peut choisir pour un absent)
create or replace function public.cf_pick(p_code text, p_player text, p_rider text, p_n integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l cyclofantasy.lobbies; n int; done int; total int; pos int; cur text; d jsonb; u uuid := cyclofantasy.me();
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  d := l.data;
  if d ->> 'status' <> 'draft' then return jsonb_build_object('error', 'ferme'); end if;
  n := jsonb_array_length(d -> 'order');
  done := jsonb_array_length(d -> 'picks');
  total := n * (d ->> 'maxPicks')::int;
  if done >= total then return jsonb_build_object('error', 'ferme'); end if;
  pos := done % n;
  if coalesce((d ->> 'snake')::boolean, false) and (done / n) % 2 = 1 then pos := n - 1 - pos; end if;
  cur := d -> 'order' ->> pos;
  if done <> p_n or cur <> p_player then return jsonb_build_object('error', 'tour'); end if;
  if u <> l.host and u::text is distinct from l.seats ->> p_player then
    return jsonb_build_object('error', 'interdit');
  end if;
  if not (d -> 'riders') @> jsonb_build_array(jsonb_build_object('id', p_rider)) then return jsonb_build_object('error', 'coureur'); end if;
  if (d -> 'picks') @> jsonb_build_array(jsonb_build_object('riderId', p_rider)) then return jsonb_build_object('error', 'deja'); end if;
  d := jsonb_set(d, '{picks}', (d -> 'picks') || jsonb_build_object('n', done + 1, 'playerId', cur, 'riderId', p_rider, 'at', cyclofantasy.now_ms()));
  d := jsonb_set(d, '{turnStartedAt}', to_jsonb(cyclofantasy.now_ms()));
  if done + 1 >= total then d := jsonb_set(d, '{status}', '"termine"'); end if;
  update cyclofantasy.lobbies set data = d, version = version + 1, updated_at = now() where code = l.code;
  return jsonb_build_object('ok', true);
end $$;

-- Enregistrer le lobby (hôte seulement), sauf si quelqu'un l'a modifié entre-temps
create or replace function public.cf_save(p_code text, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  if l.host <> cyclofantasy.me() then return jsonb_build_object('error', 'interdit'); end if;
  if l.version <> p_version then return jsonb_build_object('error', 'version'); end if;
  if jsonb_typeof(p_data -> 'order') is distinct from 'array' or length(p_data::text) > 600000 then return jsonb_build_object('error', 'invalide'); end if;
  update cyclofantasy.lobbies set data = p_data, version = version + 1, updated_at = now() where code = l.code;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

-- Libérer la place d'un joueur qui change d'appareil (hôte seulement)
create or replace function public.cf_release(p_code text, p_player text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update cyclofantasy.lobbies set seats = seats - p_player where code = upper(p_code) and host = cyclofantasy.me();
  return case when found then jsonb_build_object('ok', true) else jsonb_build_object('error', 'interdit') end;
end $$;

-- Supprimer le lobby pour tout le monde (hôte seulement)
create or replace function public.cf_delete(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from cyclofantasy.lobbies where code = upper(p_code) and host = cyclofantasy.me();
  return case when found then jsonb_build_object('ok', true) else jsonb_build_object('error', 'interdit') end;
end $$;

-- Supprimer son compte, ses lobbies et ses places
create or replace function public.cf_delete_me() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me();
begin
  update cyclofantasy.lobbies set seats = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(seats) e(k, v) where v <> u::text)
    where exists (select 1 from jsonb_each_text(seats) e(k, v) where v = u::text);
  delete from auth.users where id = u;
  return jsonb_build_object('ok', true);
end $$;

-- Petit signe de vie quotidien, pour limiter la mise en pause du projet gratuit
create or replace function public.cf_ping() returns integer
language sql security definer set search_path = '' as $$ select count(*)::int from cyclofantasy.lobbies $$;

do $$
declare f text;
begin
  foreach f in array array['cf_create(jsonb)', 'cf_get(text,integer)', 'cf_mine()', 'cf_join(text,text)', 'cf_leave(text)',
    'cf_pick(text,text,text,integer)', 'cf_save(text,integer,jsonb)', 'cf_release(text,text)', 'cf_delete(text)', 'cf_delete_me()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  grant execute on function public.cf_ping() to anon, authenticated;
end $$;

notify pgrst, 'reload schema';
select 'Installation réussie' as resultat;
