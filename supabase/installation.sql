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
alter table cyclofantasy.lobbies add column if not exists admins jsonb not null default '[]'::jsonb;   -- comptes admin, en plus du créateur
alter table cyclofantasy.lobbies enable row level security;

-- Équipes d'amis : on y entre avec un code, on s'invite en un clic, on compare ses statistiques
create table if not exists cyclofantasy.equipes (
  id         text primary key default substr(md5(random()::text || clock_timestamp()::text), 1, 12),
  code       text not null unique,
  nom        text not null,
  host       uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists cyclofantasy.membres (
  id        text not null default substr(md5(random()::text || clock_timestamp()::text), 1, 12),   -- identifiant montré aux autres, jamais le compte
  equipe    text not null references cyclofantasy.equipes (id) on delete cascade,
  compte    uuid not null references auth.users (id) on delete cascade,
  pseudo    text not null,
  admin     boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (equipe, compte)
);
alter table cyclofantasy.equipes enable row level security;
alter table cyclofantasy.membres enable row level security;
alter table cyclofantasy.lobbies add column if not exists equipe text references cyclofantasy.equipes (id) on delete set null;
alter table cyclofantasy.lobbies add column if not exists invites jsonb not null default '{}'::jsonb;   -- places réservées { joueur : compte }

-- Notifications : appareils abonnés, et clés du site (créées par la fonction « prevenir », jamais montrées)
create table if not exists cyclofantasy.appareils (
  endpoint text primary key,
  compte   uuid not null references auth.users (id) on delete cascade,
  p256dh   text not null,
  auth     text not null
);
create table if not exists cyclofantasy.cles (seule boolean primary key default true check (seule), publique text not null, privee jsonb not null);
alter table cyclofantasy.appareils enable row level security;
alter table cyclofantasy.cles enable row level security;
alter table cyclofantasy.lobbies add column if not exists prevenus jsonb not null default '{}'::jsonb;   -- { tour : n, invites : [comptes] } déjà prévenus

-- Pronostics : chaque joueur classe tous les joueurs du lobby. Secrets jusqu'à la fermeture.
create table if not exists cyclofantasy.pronos (
  code   text not null references cyclofantasy.lobbies (code) on delete cascade,
  joueur text not null,
  compte uuid not null references auth.users (id) on delete cascade,
  ordre  jsonb not null,
  primary key (code, joueur)
);
alter table cyclofantasy.pronos enable row level security;

-- Liste de coureurs favoris, une par compte, visible de lui seul
create table if not exists cyclofantasy.favoris (
  compte uuid primary key references auth.users (id) on delete cascade,
  liste  jsonb not null default '[]'::jsonb
);
alter table cyclofantasy.favoris enable row level security;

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
      return jsonb_build_object('code', c, 'version', 1, 'now', cyclofantasy.now_ms(), 'rotation', true, 'inverse', true, 'subs', true, 'prono', true);
    exception when unique_violation then null;
    end;
  end loop;
end $$;

-- Le compte connecté a-t-il les droits d'admin sur ce lobby ? (le créateur les a toujours)
create or replace function cyclofantasy.is_admin(l cyclofantasy.lobbies) returns boolean
language sql stable set search_path = '' as $$
  select l.host = cyclofantasy.me() or l.admins ? cyclofantasy.me()::text
$$;

-- Pronostics fermés ? Par un admin, ou à l'heure limite (départ de la course)
create or replace function cyclofantasy.prono_clos(d jsonb) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((d ->> 'pronoClos')::boolean, false) or coalesce(cyclofantasy.now_ms() >= (d #>> '{prono,limit}')::bigint, false)
$$;

-- Lire un lobby ; les données ne sont renvoyées que si elles ont changé
create or replace function public.cf_get(p_code text, p_version integer default 0) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', l.version, 'now', cyclofantasy.now_ms(), 'host', l.host = u.id or l.admins ? u.id::text, 'owner', l.host = u.id,
    'admins', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_each_text(l.seats) e(k, v) where v = l.host::text or l.admins ? v),
    'creator', (select k from jsonb_each_text(l.seats) e(k, v) where v = l.host::text limit 1),
    'seat', (select k from jsonb_each_text(l.seats) e(k, v) where v = u.id::text limit 1),
    'seats', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(l.seats) k),
    'invited', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(l.invites) k),
    'invite', (select k from jsonb_each_text(l.invites) e(k, v) where v = u.id::text limit 1),
    'team', (select jsonb_build_object('id', q.id, 'nom', q.nom) from cyclofantasy.equipes q join cyclofantasy.membres m on m.equipe = q.id and m.compte = u.id where q.id = l.equipe),
    'pronos_faits', (select coalesce(jsonb_agg(r.joueur), '[]'::jsonb) from cyclofantasy.pronos r where r.code = l.code),
    'prono_moi', (select r.ordre from cyclofantasy.pronos r where r.code = l.code and r.compte = u.id limit 1),
    'pronos', case when cyclofantasy.prono_clos(l.data) then (select coalesce(jsonb_object_agg(r.joueur, r.ordre), '{}'::jsonb) from cyclofantasy.pronos r where r.code = l.code) end,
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
  if (l.seats ? p_player and l.seats ->> p_player <> u) or (l.invites ? p_player and l.invites ->> p_player <> u) then return jsonb_build_object('error', 'pris'); end if;
  update cyclofantasy.lobbies set seats =
    (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(l.seats) e(k, v) where v <> u) || jsonb_build_object(p_player, u),
    invites = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(l.invites) e(k, v) where v <> u)
    where code = l.code;
  return jsonb_build_object('ok', true);
end $$;

-- Quitter un lobby : la place redevient libre
create or replace function public.cf_leave(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u text := cyclofantasy.me()::text;
begin
  update cyclofantasy.lobbies set seats = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(seats) e(k, v) where v <> u), admins = admins - u
    where code = upper(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- Joueur du pick numéro i (à partir de 0), selon l'ordre des tours du lobby
create or replace function cyclofantasy.a_qui(d jsonb, i integer) returns text
language plpgsql immutable set search_path = '' as $$
declare n int := jsonb_array_length(d -> 'order'); pos int := i % n;
begin
  if d ->> 'turn' = 'rotation' then pos := (pos + i / n) % n;                    -- le 1er passe dernier au tour suivant
  elsif d ->> 'turn' = 'inverse' and i >= n then pos := n - 1 - pos;               -- 1-2-3, puis toujours 3-2-1
  elsif coalesce(d ->> 'turn' = 'serpent', (d ->> 'snake')::boolean, false) and (i / n) % 2 = 1 then pos := n - 1 - pos;   -- aller-retour
  end if;
  return d -> 'order' ->> pos;
end $$;

-- Choisir un coureur : seulement à son tour (un admin peut choisir pour un absent)
create or replace function public.cf_pick(p_code text, p_player text, p_rider text, p_n integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l cyclofantasy.lobbies; n int; done int; total int; cur text; d jsonb; u uuid := cyclofantasy.me();
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  d := l.data;
  if d ->> 'status' <> 'draft' then return jsonb_build_object('error', 'ferme'); end if;
  n := jsonb_array_length(d -> 'order');
  done := jsonb_array_length(d -> 'picks');
  total := n * ((d ->> 'maxPicks')::int + coalesce((d ->> 'subs')::int, 0));   -- coureurs + remplaçants
  if done >= total then return jsonb_build_object('error', 'ferme'); end if;
  cur := cyclofantasy.a_qui(d, done);
  if done <> p_n or cur <> p_player then return jsonb_build_object('error', 'tour'); end if;
  if not cyclofantasy.is_admin(l) and u::text is distinct from l.seats ->> p_player then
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

-- Enregistrer le lobby (admins seulement), sauf si quelqu'un l'a modifié entre-temps
create or replace function public.cf_save(p_code text, p_version integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  if not cyclofantasy.is_admin(l) then return jsonb_build_object('error', 'interdit'); end if;
  if l.version <> p_version then return jsonb_build_object('error', 'version'); end if;
  if jsonb_typeof(p_data -> 'order') is distinct from 'array' or length(p_data::text) > 600000 then return jsonb_build_object('error', 'invalide'); end if;
  update cyclofantasy.lobbies set data = p_data, version = version + 1, updated_at = now() where code = l.code;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

-- Déposer ou changer son pronostic : tous les joueurs, chacun une fois
create or replace function public.cf_prono(p_code text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies; u uuid := cyclofantasy.me(); j text;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for share;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  select k into j from jsonb_each_text(l.seats) e(k, v) where v = u::text limit 1;
  if j is null then return jsonb_build_object('error', 'place'); end if;
  if coalesce(jsonb_typeof(l.data -> 'prono'), 'null') <> 'object' or cyclofantasy.prono_clos(l.data) then return jsonb_build_object('error', 'clos'); end if;
  if jsonb_typeof(p_order) is distinct from 'array' or jsonb_array_length(p_order) <> jsonb_array_length(l.data -> 'order')
     or not (p_order @> (l.data -> 'order') and (l.data -> 'order') @> p_order) then return jsonb_build_object('error', 'invalide'); end if;
  delete from cyclofantasy.pronos where code = l.code and compte = u and joueur <> j;
  insert into cyclofantasy.pronos values (l.code, j, u, p_order) on conflict (code, joueur) do update set ordre = excluded.ordre, compte = excluded.compte;
  return jsonb_build_object('ok', true);
end $$;

-- Libérer la place d'un joueur qui change d'appareil (admins seulement ; celle du créateur : lui seul)
create or replace function public.cf_release(p_code text, p_player text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies; v text;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  v := l.seats ->> p_player;
  if not cyclofantasy.is_admin(l) or (v = l.host::text and l.host <> cyclofantasy.me()) then return jsonb_build_object('error', 'interdit'); end if;
  update cyclofantasy.lobbies set seats = seats - p_player, invites = invites - p_player, admins = case when v is null then admins else admins - v end where code = l.code;
  return jsonb_build_object('ok', true);
end $$;

-- Donner ou retirer le rôle d'admin au compte assis à une place. Un admin peut en nommer d'autres ;
-- seul le créateur peut retirer le rôle à quelqu'un (chacun peut y renoncer pour soi).
create or replace function public.cf_role(p_code text, p_player text, p_admin boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies; v text; u text := cyclofantasy.me()::text;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  v := l.seats ->> p_player;
  if v is null then return jsonb_build_object('error', 'absent'); end if;
  if not cyclofantasy.is_admin(l) or v = l.host::text or (not p_admin and l.host::text <> u and v <> u) then return jsonb_build_object('error', 'role'); end if;
  update cyclofantasy.lobbies set admins = (admins - v) || case when p_admin then jsonb_build_array(v) else '[]'::jsonb end where code = l.code;
  return jsonb_build_object('ok', true);
end $$;

-- Favoris du compte connecté : lire (sans argument) ou enregistrer
create or replace function public.cf_favs(p_data jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me();
begin
  if p_data is not null then
    if jsonb_typeof(p_data) <> 'array' or length(p_data::text) > 30000 then return jsonb_build_object('error', 'invalide'); end if;
    insert into cyclofantasy.favoris (compte, liste) values (u, p_data) on conflict (compte) do update set liste = excluded.liste;
  end if;
  return jsonb_build_object('liste', (select liste from cyclofantasy.favoris where compte = u));
end $$;

-- Supprimer le lobby pour tout le monde (créateur seulement)
create or replace function public.cf_delete(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from cyclofantasy.lobbies where code = upper(p_code) and host = cyclofantasy.me();
  return case when found then jsonb_build_object('ok', true) else jsonb_build_object('error', 'interdit') end;
end $$;

-- ---------------------------------------------------------------- Notifications

-- Clé publique du site (null tant que la fonction « prevenir » n'a jamais servi)
create or replace function public.cf_push_key() returns text
language sql security definer set search_path = '' as $$ select publique from cyclofantasy.cles where cyclofantasy.me() is not null $$;

-- Abonner cet appareil, ou le désabonner (p_off). Seuls les services de notification des navigateurs sont acceptés.
create or replace function public.cf_push_sub(p_endpoint text, p_p256dh text, p_auth text, p_off boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me();
begin
  if p_off then delete from cyclofantasy.appareils where endpoint = p_endpoint and compte = u; return jsonb_build_object('ok', true); end if;
  if length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100
     or p_endpoint !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|mozilla\.com|windows\.com|apple\.com)/' then return jsonb_build_object('error', 'invalide'); end if;
  delete from cyclofantasy.appareils where compte = u and endpoint not in (select endpoint from cyclofantasy.appareils where compte = u limit 9);
  insert into cyclofantasy.appareils values (p_endpoint, u, p_p256dh, p_auth)
    on conflict (endpoint) do update set compte = excluded.compte, p256dh = excluded.p256dh, auth = excluded.auth;
  return jsonb_build_object('ok', true);
end $$;

-- Pour la fonction « prevenir » seulement : qui prévenir pour ce lobby ? Chaque personne n'est renvoyée qu'une fois par tour.
create or replace function cyclofantasy.a_prevenir(p_code text) returns table (endpoint text, p256dh text, auth text, titre text, message text, code text)
language plpgsql set search_path = '' as $$
declare l cyclofantasy.lobbies; d jsonb; n int; j text; qui text; nouveaux jsonb;
begin
  select * into l from cyclofantasy.lobbies x where x.code = upper(p_code) for update;
  if not found then return; end if;
  d := l.data; n := jsonb_array_length(d -> 'picks');
  if d ->> 'status' = 'draft' and n < jsonb_array_length(d -> 'order') * ((d ->> 'maxPicks')::int + coalesce((d ->> 'subs')::int, 0))
     and (l.prevenus ->> 'tour') is distinct from n || ':' || coalesce(d #>> array['picks', (n - 1)::text, 'riderId'], '') then
    update cyclofantasy.lobbies x set prevenus = x.prevenus || jsonb_build_object('tour', n || ':' || coalesce(d #>> array['picks', (n - 1)::text, 'riderId'], '')) where x.code = l.code;
    j := cyclofantasy.a_qui(d, n); qui := l.seats ->> j;
    if n = 0 or d #>> array['picks', (n - 1)::text, 'playerId'] <> j then      -- deux choix de suite : il est déjà devant l'écran
      return query select a.endpoint, a.p256dh, a.auth, 'C''est à toi de choisir !'::text, (coalesce(d ->> 'nom', 'Draft') || ' · choix n° ' || (n + 1))::text, l.code from cyclofantasy.appareils a where a.compte::text = qui;
    end if;
  end if;
  nouveaux := (select coalesce(jsonb_agg(v), '[]'::jsonb) from jsonb_each_text(l.invites) e(k, v) where not coalesce(l.prevenus -> 'invites', '[]'::jsonb) ? v);
  if jsonb_array_length(nouveaux) > 0 then
    update cyclofantasy.lobbies x set prevenus = x.prevenus || jsonb_build_object('invites', coalesce(x.prevenus -> 'invites', '[]'::jsonb) || nouveaux) where x.code = l.code;
    return query select a.endpoint, a.p256dh, a.auth, 'Tu es invité à un draft'::text, (coalesce(d ->> 'nom', '') || coalesce(' · ' || nullif(d ->> 'course', ''), ''))::text, l.code from cyclofantasy.appareils a where nouveaux ? a.compte::text;
  end if;
end $$;

-- ---------------------------------------------------------------- Équipes

create or replace function cyclofantasy.new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare c text; abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  loop
    c := '';
    for i in 1..8 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    if not exists (select 1 from cyclofantasy.equipes where code = c) then return c; end if;
  end loop;
end $$;

create or replace function cyclofantasy.pseudo(p text) returns text
language sql immutable set search_path = '' as $$ select coalesce(nullif(left(btrim(p), 24), ''), 'Joueur') $$;

-- Membre de l'équipe ? 2 = créateur, 1 = admin, 0 = membre, null = non
create or replace function cyclofantasy.team_role(p_team text) returns integer
language sql stable set search_path = '' as $$
  select case when q.host = m.compte then 2 when m.admin then 1 else 0 end
  from cyclofantasy.membres m join cyclofantasy.equipes q on q.id = m.equipe
  where m.equipe = p_team and m.compte = cyclofantasy.me()
$$;

create or replace function public.cf_team_create(p_nom text, p_pseudo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me(); q cyclofantasy.equipes;
begin
  if (select count(*) from cyclofantasy.membres where compte = u) >= 20 then return jsonb_build_object('error', 'trop'); end if;
  if coalesce(btrim(p_nom), '') = '' then return jsonb_build_object('error', 'nom'); end if;
  insert into cyclofantasy.equipes (code, nom, host) values (cyclofantasy.new_code(), left(btrim(p_nom), 40), u) returning * into q;
  insert into cyclofantasy.membres (equipe, compte, pseudo, admin) values (q.id, u, cyclofantasy.pseudo(p_pseudo), true);
  return jsonb_build_object('ok', true, 'id', q.id);
end $$;

-- Voir le nom d'une équipe avant d'entrer (il faut avoir le code)
create or replace function public.cf_team_peek(p_code text) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object('id', q.id, 'nom', q.nom, 'membres', (select count(*) from cyclofantasy.membres m where m.equipe = q.id),
    'dedans', exists (select 1 from cyclofantasy.membres m where m.equipe = q.id and m.compte = u.id))
  from (select cyclofantasy.me() as id) u, cyclofantasy.equipes q where q.code = upper(p_code)
$$;

create or replace function public.cf_team_join(p_code text, p_pseudo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me(); q cyclofantasy.equipes;
begin
  select * into q from cyclofantasy.equipes where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'equipe'); end if;
  if exists (select 1 from cyclofantasy.membres where equipe = q.id and compte = u) then return jsonb_build_object('ok', true, 'id', q.id); end if;
  if (select count(*) from cyclofantasy.membres where equipe = q.id) >= 50 or (select count(*) from cyclofantasy.membres where compte = u) >= 20 then
    return jsonb_build_object('error', 'trop');
  end if;
  insert into cyclofantasy.membres (equipe, compte, pseudo) values (q.id, u, cyclofantasy.pseudo(p_pseudo));
  if q.host is null then update cyclofantasy.equipes set host = u where id = q.id and not exists (select 1 from cyclofantasy.membres where equipe = q.id and admin); end if;
  return jsonb_build_object('ok', true, 'id', q.id);
end $$;

-- Mes équipes et leurs membres (pseudos seulement). Met aussi à jour mon pseudo.
create or replace function public.cf_teams(p_pseudo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me();
begin
  update cyclofantasy.membres set pseudo = cyclofantasy.pseudo(p_pseudo) where compte = u and pseudo <> cyclofantasy.pseudo(p_pseudo);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nom', q.nom, 'code', q.code, 'role', cyclofantasy.team_role(q.id),
      'membres', (select jsonb_agg(jsonb_build_object('id', m.id, 'pseudo', m.pseudo, 'moi', m.compte = u,
        'role', case when m.compte = q.host then 2 when m.admin then 1 else 0 end) order by m.joined_at) from cyclofantasy.membres m where m.equipe = q.id)
    ) order by q.created_at), '[]'::jsonb)
    from cyclofantasy.equipes q where exists (select 1 from cyclofantasy.membres m where m.equipe = q.id and m.compte = u));
end $$;

-- Lobbies de l'équipe, pour ses membres. p_known = { code : version } déjà connus : les données ne sont renvoyées que si elles ont changé.
-- La liste des coureurs est réduite à ceux qui ont été choisis.
create or replace function public.cf_team_lobbies(p_team text, p_known jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if cyclofantasy.team_role(p_team) is null then return jsonb_build_object('error', 'membre'); end if;
  return (select jsonb_build_object('lobbies', coalesce(jsonb_agg(jsonb_build_object('code', l.code, 'version', l.version,
      'who', (select coalesce(jsonb_object_agg(e.k, m.id), '{}'::jsonb) from jsonb_each_text(l.seats) e(k, v) join cyclofantasy.membres m on m.equipe = p_team and m.compte::text = e.v),
      'data', case when p_known ->> l.code = l.version::text then null else
        jsonb_set(l.data, '{riders}', (select coalesce(jsonb_agg(r), '[]'::jsonb) from jsonb_array_elements(l.data -> 'riders') r
          where r ->> 'id' in (select x ->> 'riderId' from jsonb_array_elements(l.data -> 'picks') x))) end) order by l.created_at), '[]'::jsonb))
    from (select * from cyclofantasy.lobbies where equipe = p_team order by created_at desc limit 150) l);
end $$;

-- Rattacher un lobby à une équipe (null : le détacher) et réserver des places { joueur : membre }. Admin du lobby et membre de l'équipe.
create or replace function public.cf_team_link(p_code text, p_team text, p_invites jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l cyclofantasy.lobbies; k text; v text; a text; n int := 0;
begin
  select * into l from cyclofantasy.lobbies where code = upper(p_code) for update;
  if not found then return jsonb_build_object('error', 'introuvable'); end if;
  if p_team is null then
    if not cyclofantasy.is_admin(l) and coalesce(cyclofantasy.team_role(l.equipe), 0) < 1 then return jsonb_build_object('error', 'interdit'); end if;
    update cyclofantasy.lobbies set equipe = null where code = l.code;
    return jsonb_build_object('ok', true, 'invites', 0);
  end if;
  if not cyclofantasy.is_admin(l) then return jsonb_build_object('error', 'interdit'); end if;
  if cyclofantasy.team_role(p_team) is null then return jsonb_build_object('error', 'membre'); end if;
  for k, v in select * from jsonb_each_text(coalesce(p_invites, '{}'::jsonb)) loop
    select m.compte::text into a from cyclofantasy.membres m where m.equipe = p_team and m.id = v;
    continue when a is null or not (l.data -> 'order') ? k or l.seats ? k or l.invites ? k
      or exists (select 1 from jsonb_each_text(l.seats || l.invites) e(x, y) where y = a);
    l.invites := l.invites || jsonb_build_object(k, a); n := n + 1;
  end loop;
  update cyclofantasy.lobbies set equipe = p_team, invites = l.invites where code = l.code;
  return jsonb_build_object('ok', true, 'invites', n);
end $$;

-- Mes invitations en attente ; avec un code, refuse celle-là
create or replace function public.cf_invites(p_refuse text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u text := cyclofantasy.me()::text;
begin
  if p_refuse is not null then
    update cyclofantasy.lobbies set invites = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(invites) e(k, v) where v <> u) where code = upper(p_refuse);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('code', l.code, 'nom', l.data ->> 'nom', 'course', l.data ->> 'course', 'equipe', q.nom, 'joueur', i.k,
      'par', (select m.pseudo from cyclofantasy.membres m where m.equipe = l.equipe and m.compte = l.host)) order by l.created_at desc), '[]'::jsonb)
    from cyclofantasy.lobbies l cross join lateral (select k from jsonb_each_text(l.invites) e(k, v) where v = u limit 1) i
    left join cyclofantasy.equipes q on q.id = l.equipe);
end $$;

-- Gérer l'équipe. Admin : nom, code (nouveau lien), admin, retirer. Créateur seulement : simple, supprimer. Tout le monde : quitter.
create or replace function public.cf_team_edit(p_team text, p_action text, p_arg text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me(); r int := cyclofantasy.team_role(p_team); m cyclofantasy.membres; q cyclofantasy.equipes;
begin
  if r is null then return jsonb_build_object('error', 'membre'); end if;
  select * into q from cyclofantasy.equipes where id = p_team for update;
  if p_action = 'quitter' then
    delete from cyclofantasy.membres where equipe = p_team and compte = u;
    if not exists (select 1 from cyclofantasy.membres where equipe = p_team) then delete from cyclofantasy.equipes where id = p_team;
    elsif r = 2 then       -- le créateur part : l'équipe passe à un admin, sinon au plus ancien
      update cyclofantasy.equipes set host = (select compte from cyclofantasy.membres where equipe = p_team order by admin desc, joined_at limit 1) where id = p_team;
      update cyclofantasy.membres x set admin = true from cyclofantasy.equipes e where e.id = p_team and x.equipe = e.id and x.compte = e.host;
    end if;
    return jsonb_build_object('ok', true);
  end if;
  if r < 1 or (r < 2 and p_action in ('simple', 'supprimer')) then return jsonb_build_object('error', 'droits'); end if;
  if p_action = 'nom' then
    if coalesce(btrim(p_arg), '') = '' then return jsonb_build_object('error', 'nom'); end if;
    update cyclofantasy.equipes set nom = left(btrim(p_arg), 40) where id = p_team;
  elsif p_action = 'code' then update cyclofantasy.equipes set code = cyclofantasy.new_code() where id = p_team;
  elsif p_action = 'supprimer' then delete from cyclofantasy.equipes where id = p_team;
  elsif p_action in ('admin', 'simple', 'retirer') then
    select * into m from cyclofantasy.membres where equipe = p_team and id = p_arg;
    if not found or m.compte = q.host or m.compte = u or (p_action = 'retirer' and m.admin and r < 2) then return jsonb_build_object('error', 'droits'); end if;
    if p_action = 'retirer' then      -- nouveau code, sinon la personne pourrait revenir avec l'ancien lien
      delete from cyclofantasy.membres where equipe = p_team and compte = m.compte;
      update cyclofantasy.equipes set code = cyclofantasy.new_code() where id = p_team;
    else update cyclofantasy.membres set admin = (p_action = 'admin') where equipe = p_team and compte = m.compte; end if;
  else return jsonb_build_object('error', 'droits'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Supprimer son compte, ses lobbies et ses places
create or replace function public.cf_delete_me() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := cyclofantasy.me();
begin
  perform public.cf_team_edit(m.equipe, 'quitter', null) from cyclofantasy.membres m where m.compte = u;
  update cyclofantasy.lobbies set invites = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(invites) e(k, v) where v <> u::text)
    where exists (select 1 from jsonb_each_text(invites) e(k, v) where v = u::text);
  update cyclofantasy.lobbies set seats = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each_text(seats) e(k, v) where v <> u::text), admins = admins - u::text
    where admins ? u::text or exists (select 1 from jsonb_each_text(seats) e(k, v) where v = u::text);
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
    'cf_pick(text,text,text,integer)', 'cf_save(text,integer,jsonb)', 'cf_release(text,text)', 'cf_delete(text)', 'cf_delete_me()',
    'cf_role(text,text,boolean)', 'cf_favs(jsonb)', 'cf_prono(text,jsonb)',
    'cf_team_create(text,text)', 'cf_team_peek(text)', 'cf_team_join(text,text)', 'cf_teams(text)', 'cf_team_lobbies(text,jsonb)',
    'cf_team_link(text,text,jsonb)', 'cf_push_key()', 'cf_push_sub(text,text,text,boolean)', 'cf_invites(text)', 'cf_team_edit(text,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  grant execute on function public.cf_ping() to anon, authenticated;
end $$;

notify pgrst, 'reload schema';
select 'Installation réussie' as resultat;
