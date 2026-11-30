-- V1 NFC, identidade do menu, incremento M2.2 (docs/nfc-identidade-schema.md, secao 17): identidade por UNIDADE publicada.
-- Alternativa simples APROVADA: snapshot especifico SOMENTE para unidades com substituicao EFETIVA (foto propria, capa
-- propria ou capa oculta), com a identidade EFETIVA ja resolvida contra o padrao da mesma revisao. Unidades que herdam
-- tudo (inclusive associadas depois) usam a identidade padrao imutavel da MESMA publicacao. Regra de leitura do M3,
-- somente sobre o publicado: linha da unidade se existir; senao, padrao da publicacao.
-- (1) nfc_menus.location_identity_revision: contador agregado monotonico, avancado a cada salvamento de unidade;
--     confirmado pela publicacao (PT409). Revisoes por unidade preservadas; padrao e unidades seguem independentes.
-- (2) nfc_menu_publication_location_identities: imutavel, FKs compostas pela empresa (publicacao, unidade, imagens) com
--     RESTRICT; contagem conferida no pacote da publicacao.
-- (3) imagens usadas por qualquer snapshot (inclusive so de unidade) continuam referenciadas.
-- M5 preservado: o dono dos menus NAO recebe acesso a unidades, placas ou configuracoes (nenhuma funcao de alcance).
-- Fora: resolvedor/entrega publica (M3), limpeza (M4), Pix, Wi-Fi e barra P3.
begin;

-- 1. Contador agregado das substituicoes por unidade.
alter table public.nfc_menus
  add column location_identity_revision bigint not null default 0,
  add constraint nfc_menus_location_identity_revision_check check (location_identity_revision between 0 and 9007199254740991);
grant update (location_identity_revision) on public.nfc_menus to nfc_menu_owner;

-- 2. Publicacao registra o agregado confirmado e quantas unidades tem substituicao efetiva. Publicacoes antigas
-- (anteriores ao M2.1) e do M2.1 ficam com as duas colunas nulas: todas as unidades usam o padrao publicado.
alter table public.nfc_menu_publications
  add column location_identity_revision bigint,
  add column location_override_count integer,
  add constraint nfc_menu_publications_location_identity_check check (
    (location_identity_revision is null and location_override_count is null)
    or (location_identity_revision is not null and location_override_count is not null and identity_revision is not null
        and location_identity_revision between 0 and 9007199254740991 and location_override_count >= 0));
grant insert (location_identity_revision, location_override_count) on public.nfc_menu_publications to nfc_menu_owner;

-- 3. Snapshot por unidade (somente substituicoes efetivas), com a identidade EFETIVA resolvida.
create table public.nfc_menu_publication_location_identities (
  organization_id uuid not null,
  publication_id uuid not null,
  location_id uuid not null,
  -- Revisao da substituicao da unidade confirmada nesta publicacao.
  location_revision bigint not null,
  profile_mode text not null,
  profile_asset_id uuid,
  profile_focus_x numeric,
  profile_focus_y numeric,
  profile_zoom numeric,
  cover_mode text not null,
  cover_asset_id uuid,
  cover_focus_x numeric,
  cover_focus_y numeric,
  cover_zoom numeric,
  created_at timestamptz not null default now(),
  constraint nfc_menu_publication_location_identities_pkey primary key (publication_id, location_id),
  constraint nfc_menu_publication_location_identities_revision_check check (location_revision between 1 and 9007199254740991),
  constraint nfc_menu_publication_location_identities_modes_check check (
    profile_mode in ('INHERIT', 'REPLACE') and cover_mode in ('INHERIT', 'REPLACE', 'HIDE')),
  -- Somente substituicao EFETIVA: herdar tudo nao gera linha.
  constraint nfc_menu_publication_location_identities_effective_check check (profile_mode = 'REPLACE' or cover_mode <> 'INHERIT'),
  -- Foto EFETIVA sempre presente (herdada ou propria).
  constraint nfc_menu_publication_location_identities_profile_check check (
    profile_asset_id is not null and profile_focus_x is not null and profile_focus_y is not null and profile_zoom is not null
    and profile_focus_x between 0 and 1 and profile_focus_y between 0 and 1 and profile_zoom >= 1),
  -- Capa oculta: sem imagem. Propria: com imagem. Herdada: igual ao padrao (com ou sem capa).
  constraint nfc_menu_publication_location_identities_cover_check check (
    (cover_mode = 'HIDE' and cover_asset_id is null and cover_focus_x is null and cover_focus_y is null and cover_zoom is null)
    or (cover_mode in ('REPLACE', 'INHERIT') and cover_asset_id is not null and cover_focus_x is not null and cover_focus_y is not null
        and cover_zoom is not null and cover_focus_x between 0 and 1 and cover_focus_y between 0 and 1 and cover_zoom >= 1)
    or (cover_mode = 'INHERIT' and cover_asset_id is null and cover_focus_x is null and cover_focus_y is null and cover_zoom is null)),
  constraint nfc_menu_publication_location_identities_publication_fkey foreign key (organization_id, publication_id)
    references public.nfc_menu_publications(organization_id, id) on delete restrict on update no action not deferrable,
  constraint nfc_menu_publication_location_identities_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable,
  constraint nfc_menu_publication_location_identities_profile_asset_fkey foreign key (organization_id, profile_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable,
  constraint nfc_menu_publication_location_identities_cover_asset_fkey foreign key (organization_id, cover_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable
);
create index nfc_menu_publication_location_identities_location_idx on public.nfc_menu_publication_location_identities (organization_id, location_id);
create index nfc_menu_publication_location_identities_profile_asset_idx on public.nfc_menu_publication_location_identities (organization_id, profile_asset_id);
create index nfc_menu_publication_location_identities_cover_asset_idx on public.nfc_menu_publication_location_identities (organization_id, cover_asset_id)
  where cover_asset_id is not null;
alter table public.nfc_menu_publication_location_identities enable row level security;
revoke all on table public.nfc_menu_publication_location_identities from public, anon, authenticated, service_role;
grant select on public.nfc_menu_publication_location_identities to authenticated;
create policy nfc_menu_publication_location_identities_select_member_or_admin on public.nfc_menu_publication_location_identities
  for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menu_publication_location_identities.organization_id and user_id = (select auth.uid())));
grant select, insert on public.nfc_menu_publication_location_identities to nfc_menu_owner;
create policy nfc_menu_publication_location_identities_owner_select on public.nfc_menu_publication_location_identities
  for select to nfc_menu_owner using (nfc_private.can_manage(organization_id));
create policy nfc_menu_publication_location_identities_owner_insert on public.nfc_menu_publication_location_identities
  for insert to nfc_menu_owner with check (nfc_private.can_manage(organization_id));
-- Imutavel (mesmo gatilho das publicacoes). A garantia contra superusuario vem das FKs RESTRICT e da ausencia de grants,
-- nao do gatilho (um superusuario pode desligar gatilhos).
create trigger nfc_menu_publication_location_identities_immutable before update or delete on public.nfc_menu_publication_location_identities
  for each row execute function nfc_private.deny_menu_publication_mutation();

create or replace function nfc_private.guard_menu() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'menu deletion not supported' using errcode = '23514';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_by <> old.created_by
     or new.created_at <> old.created_at or new.creation_idempotency_key <> old.creation_idempotency_key
     or new.creation_request_hash <> old.creation_request_hash
     or new.draft_revision < old.draft_revision or new.publication_revision < old.publication_revision
     or new.scope_revision < old.scope_revision or new.identity_revision < old.identity_revision
     or new.location_identity_revision < old.location_identity_revision then
    raise exception 'immutable menu identity' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function nfc_private.track_identity_asset_references() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  added uuid[] := array_remove(array[new.profile_asset_id, new.cover_asset_id], null);
  removed uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then
    removed := array_remove(array[old.profile_asset_id, old.cover_asset_id], null);
  end if;
  update public.nfc_identity_assets a set unreferenced_since = null
    where a.organization_id = new.organization_id and a.id = any(added) and a.unreferenced_since is not null;
  update public.nfc_identity_assets a set unreferenced_since = now()
    where a.organization_id = new.organization_id and a.id = any(removed) and not (a.id = any(added))
      and a.unreferenced_since is null
      and not exists (select 1 from public.nfc_menus m where m.organization_id = a.organization_id
        and (m.profile_asset_id = a.id or m.cover_asset_id = a.id))
      and not exists (select 1 from public.nfc_menu_location_identities l where l.organization_id = a.organization_id
        and (l.profile_asset_id = a.id or l.cover_asset_id = a.id))
      -- M2.1: ativo de qualquer publicacao (vigente ou historica) continua referenciado (fora da limpeza de 15 dias).
      and not exists (select 1 from public.nfc_menu_publications p where p.organization_id = a.organization_id
        and (p.profile_asset_id = a.id or p.cover_asset_id = a.id))
      -- M2.2: imagem usada (mesmo que SO) por snapshot de unidade continua referenciada.
      and not exists (select 1 from public.nfc_menu_publication_location_identities u where u.organization_id = a.organization_id
        and (u.profile_asset_id = a.id or u.cover_asset_id = a.id));
  return null;
end $$;

create or replace function nfc_private.check_menu_publication_bundle()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  publication public.nfc_menu_publications%rowtype;
  target uuid;
begin
  -- Comandos separados: cada referencia a NEW so e planejada na tabela que a possui.
  if tg_table_name = 'nfc_menu_publications' then target := new.id; else target := new.publication_id; end if;
  select * into publication from public.nfc_menu_publications p
    where p.organization_id = new.organization_id and p.id = target;
  if publication.id is null then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.nfc_menus m
    where m.organization_id = publication.organization_id and m.id = publication.menu_id
      and m.current_publication_id = publication.id and m.publication_revision = publication.revision
  ) and not exists (
    select 1 from public.nfc_menu_publications s
    where s.organization_id = publication.organization_id and s.menu_id = publication.menu_id
      and s.revision = publication.revision + 1
  ) then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  if (select count(*) from public.nfc_menu_publication_buttons b
      where b.organization_id = publication.organization_id and b.publication_id = publication.id) <> publication.button_count
     or not exists (select 1 from public.nfc_menu_publication_buttons b
      where b.organization_id = publication.organization_id and b.publication_id = publication.id and b.visible) then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  -- M2.2: snapshot por unidade completo (somente publicacoes com agregado registrado).
  if publication.location_override_count is not null
     and (select count(*) from public.nfc_menu_publication_location_identities u
       where u.organization_id = publication.organization_id and u.publication_id = publication.id) <> publication.location_override_count then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  return null;
end $function$;

create constraint trigger nfc_menu_publication_location_identities_complete
  after insert on public.nfc_menu_publication_location_identities
  deferrable initially deferred
  for each row execute function nfc_private.check_menu_publication_bundle();

-- 4. Corpos do dono dos menus: salvamento por unidade (agregado), leitura (agregado) e nova assinatura da publicacao.
drop function public.nfc_publish_menu(uuid, bigint, bigint, bigint, bigint, text);
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
create or replace function nfc_private.save_menu_location_identity(target_menu uuid, target_location uuid, base_revision bigint, content jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu_organization uuid;
  current_revision bigint;
  aggregate bigint;
  profile jsonb := content -> 'profile';
  cover jsonb := content -> 'cover';
  profile_image jsonb;
  cover_image jsonb;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or target_location is null or base_revision is null or base_revision not between 0 and 9007199254740990
     or content is null or jsonb_typeof(content) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(content) k) is distinct from array['cover', 'profile']
     or jsonb_typeof(profile) <> 'object' or jsonb_typeof(cover) <> 'object' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- M2.2: o menu e travado ANTES da unidade (mesma ordem da publicacao, sem ciclo de travas).
  select m.organization_id into menu_organization from public.nfc_menus m where m.id = target_menu for update;
  if menu_organization is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Foto: INHERIT | REPLACE+image (sem HIDE). Capa: INHERIT | HIDE | REPLACE+image. Chaves exatas.
  if profile = jsonb_build_object('mode', 'INHERIT') then profile_image := null;
  elsif (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(profile) k) = array['image', 'mode']
        and profile ->> 'mode' = 'REPLACE' and nfc_private.identity_image_valid(profile -> 'image', menu_organization) then
    profile_image := profile -> 'image';
  else raise exception 'invalid identity image' using errcode = '22023';
  end if;
  if cover in (jsonb_build_object('mode', 'INHERIT'), jsonb_build_object('mode', 'HIDE')) then cover_image := null;
  elsif (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(cover) k) = array['image', 'mode']
        and cover ->> 'mode' = 'REPLACE' and nfc_private.identity_image_valid(cover -> 'image', menu_organization) then
    cover_image := cover -> 'image';
  else raise exception 'invalid identity image' using errcode = '22023';
  end if;

  select l.revision into current_revision from public.nfc_menu_location_identities l
    where l.organization_id = menu_organization and l.menu_id = target_menu and l.location_id = target_location for update;
  if coalesce(current_revision, 0) <> base_revision then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  if current_revision is null then
    begin
      insert into public.nfc_menu_location_identities(organization_id, menu_id, location_id, profile_mode, profile_asset_id,
        profile_focus_x, profile_focus_y, profile_zoom, cover_mode, cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom,
        revision, created_by, updated_by)
      values (menu_organization, target_menu, target_location, profile ->> 'mode', (profile_image ->> 'assetId')::uuid,
        (profile_image #>> '{framing,focusX}')::numeric, (profile_image #>> '{framing,focusY}')::numeric, (profile_image #>> '{framing,zoom}')::numeric,
        cover ->> 'mode', (cover_image ->> 'assetId')::uuid, (cover_image #>> '{framing,focusX}')::numeric,
        (cover_image #>> '{framing,focusY}')::numeric, (cover_image #>> '{framing,zoom}')::numeric, 1, uid, uid);
    exception
      when unique_violation then raise exception 'revision conflict' using errcode = 'PT409';
      -- Unidade inexistente ou de outra empresa: a FK composta recusa (o dono nao le public.locations - M5).
      when foreign_key_violation then raise exception 'invalid location' using errcode = '22023';
    end;
  else
    update public.nfc_menu_location_identities l set profile_mode = profile ->> 'mode', profile_asset_id = (profile_image ->> 'assetId')::uuid,
      profile_focus_x = (profile_image #>> '{framing,focusX}')::numeric, profile_focus_y = (profile_image #>> '{framing,focusY}')::numeric,
      profile_zoom = (profile_image #>> '{framing,zoom}')::numeric, cover_mode = cover ->> 'mode', cover_asset_id = (cover_image ->> 'assetId')::uuid,
      cover_focus_x = (cover_image #>> '{framing,focusX}')::numeric, cover_focus_y = (cover_image #>> '{framing,focusY}')::numeric,
      cover_zoom = (cover_image #>> '{framing,zoom}')::numeric, revision = base_revision + 1, updated_at = now(), updated_by = uid
      where l.organization_id = menu_organization and l.menu_id = target_menu and l.location_id = target_location and l.revision = base_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  end if;
  -- Contador agregado: QUALQUER mudanca de unidade invalida uma revisao de publicacao anterior (PT409 na confirmacao).
  update public.nfc_menus m set location_identity_revision = m.location_identity_revision + 1, updated_at = now(), updated_by = uid
    where m.id = target_menu returning m.location_identity_revision into aggregate;
  return jsonb_build_object('outcome', 'COMMITTED', 'locationIdentityRevision', aggregate,
    'identity', jsonb_build_object('menuId', target_menu, 'locationId', target_location, 'revision', base_revision + 1));
end $$;

create or replace function nfc_private.menu_identity_status(target_menu uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  overrides jsonb;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if target_menu is null then raise exception 'invalid request' using errcode = '22023'; end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('locationId', l.location_id, 'revision', l.revision,
      'profile', case when l.profile_mode = 'INHERIT' then jsonb_build_object('mode', 'INHERIT')
        else jsonb_build_object('mode', 'REPLACE', 'image', nfc_private.identity_image_json(l.profile_asset_id, l.profile_focus_x, l.profile_focus_y, l.profile_zoom)) end,
      'cover', case when l.cover_mode = 'REPLACE'
        then jsonb_build_object('mode', 'REPLACE', 'image', nfc_private.identity_image_json(l.cover_asset_id, l.cover_focus_x, l.cover_focus_y, l.cover_zoom))
        else jsonb_build_object('mode', l.cover_mode) end) order by l.location_id), '[]'::jsonb)
    into overrides
    from public.nfc_menu_location_identities l where l.organization_id = menu.organization_id and l.menu_id = menu.id;
  return jsonb_build_object('menuId', menu.id, 'identityRevision', menu.identity_revision,
    'locationIdentityRevision', menu.location_identity_revision,
    'profile', nfc_private.identity_image_json(menu.profile_asset_id, menu.profile_focus_x, menu.profile_focus_y, menu.profile_zoom),
    'cover', nfc_private.identity_image_json(menu.cover_asset_id, menu.cover_focus_x, menu.cover_focus_y, menu.cover_zoom),
    'locations', overrides);
end $$;

drop function nfc_private.publish_menu(uuid, bigint, bigint, bigint, bigint, text);
create function nfc_private.publish_menu(target_menu uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, base_identity_revision bigint, base_location_identity_revision bigint, idempotency_key text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  previous public.nfc_menu_publications%rowtype;
  current_publication public.nfc_menu_publications%rowtype;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
  total integer;
  overrides integer;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_draft_revision is null or base_draft_revision not between 1 and 9007199254740991
     or base_publication_revision is null or base_publication_revision not between 0 and 9007199254740990
     or base_scope_revision is null or base_scope_revision not between 0 and 9007199254740991
     or base_identity_revision is null or base_identity_revision not between 1 and 9007199254740991
     or base_location_identity_revision is null or base_location_identity_revision not between 0 and 9007199254740991
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- A publicacao trava somente o menu (nunca placas): sem ciclo com a ordem placa -> menu.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-publish-v4', uid::text, menu.organization_id::text,
    menu.id::text, base_draft_revision::text, base_publication_revision::text, base_scope_revision::text,
    base_identity_revision::text, base_location_identity_revision::text, idempotency_key),
    'UTF8')), 'hex');

  select * into previous from public.nfc_menu_publications p where p.idempotency_key = publish_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.menu_id <> menu.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- Rascunho, publicacao vigente, ALCANCE (todas as placas associadas) e IDENTIDADE precisam ser os revisados.
    if menu.draft_revision <> base_draft_revision or menu.publication_revision <> base_publication_revision
       or menu.scope_revision <> base_scope_revision or menu.identity_revision <> base_identity_revision
       or menu.location_identity_revision <> base_location_identity_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
    end if;
    select count(*) into total from public.nfc_menu_draft_buttons b
      where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    if menu.display_name is null or not nfc_private.is_menu_text(menu.display_name, 80)
       or (menu.description is not null and not nfc_private.is_menu_text(menu.description, 160))
       or menu.theme not in ('LIGHT', 'DARK')
       or total not between 1 and 10
       or not exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id and b.visible)
       or exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id
           and (b.button_type not in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU')
             or b.title is null or not nfc_private.is_menu_text(b.title, 40)
             or b.destination_url is null or not nfc_private.is_https_destination(b.destination_url)
             or nfc_private.is_public_host_destination(b.destination_url))) then
      raise exception 'menu not publishable' using errcode = 'PT422';
    end if;
    -- M2.1: foto de perfil OBRIGATORIA em novas publicacoes (publicacoes antigas sem foto continuam validas).
    -- Ativos precisam existir na MESMA empresa (as FKs compostas tambem garantem; aqui a recusa e explicita).
    if menu.profile_asset_id is null
       or not exists (select 1 from public.nfc_identity_assets a where a.organization_id = menu.organization_id and a.id = menu.profile_asset_id)
       or (menu.cover_asset_id is not null
         and not exists (select 1 from public.nfc_identity_assets a where a.organization_id = menu.organization_id and a.id = menu.cover_asset_id)) then
      raise exception 'menu not publishable' using errcode = 'PT422';
    end if;
    if exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id and b.visible
           and nfc_private.configuration_destination_blocked(menu.organization_id, b.destination_url)) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    -- M2.2: unidades com substituicao EFETIVA (foto propria, capa propria ou oculta). As demais herdam o padrao
    -- da MESMA publicacao. Lidas na mesma transacao serializavel, com o menu travado (o salvamento trava o menu antes).
    select count(*) into overrides from public.nfc_menu_location_identities l
      where l.organization_id = menu.organization_id and l.menu_id = menu.id and (l.profile_mode = 'REPLACE' or l.cover_mode <> 'INHERIT');
    -- Snapshot IMUTAVEL da identidade padrao copiado da MESMA linha travada (FOR UPDATE): foto, capa e enquadramento.
    insert into public.nfc_menu_publications(id, organization_id, menu_id, revision, draft_revision, display_name,
      description, theme, button_count, draft_updated_at, draft_updated_by, scope_revision, idempotency_key, request_hash, created_by,
      identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
      cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom, location_identity_revision, location_override_count)
    values (next_id, menu.organization_id, menu.id, base_publication_revision + 1, menu.draft_revision, menu.display_name,
      menu.description, menu.theme, total, menu.draft_updated_at, menu.draft_updated_by, menu.scope_revision,
      idempotency_key, digest, uid,
      menu.identity_revision, menu.profile_asset_id, menu.profile_focus_x, menu.profile_focus_y, menu.profile_zoom,
      menu.cover_asset_id, menu.cover_focus_x, menu.cover_focus_y, menu.cover_zoom, menu.location_identity_revision, overrides);
    -- Identidade EFETIVA de cada unidade com substituicao, resolvida contra o padrao desta mesma revisao.
    insert into public.nfc_menu_publication_location_identities(organization_id, publication_id, location_id, location_revision,
      profile_mode, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
      cover_mode, cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom)
    select l.organization_id, next_id, l.location_id, l.revision,
      l.profile_mode,
      case when l.profile_mode = 'REPLACE' then l.profile_asset_id else menu.profile_asset_id end,
      case when l.profile_mode = 'REPLACE' then l.profile_focus_x else menu.profile_focus_x end,
      case when l.profile_mode = 'REPLACE' then l.profile_focus_y else menu.profile_focus_y end,
      case when l.profile_mode = 'REPLACE' then l.profile_zoom else menu.profile_zoom end,
      l.cover_mode,
      case l.cover_mode when 'REPLACE' then l.cover_asset_id when 'INHERIT' then menu.cover_asset_id end,
      case l.cover_mode when 'REPLACE' then l.cover_focus_x when 'INHERIT' then menu.cover_focus_x end,
      case l.cover_mode when 'REPLACE' then l.cover_focus_y when 'INHERIT' then menu.cover_focus_y end,
      case l.cover_mode when 'REPLACE' then l.cover_zoom when 'INHERIT' then menu.cover_zoom end
    from public.nfc_menu_location_identities l
    where l.organization_id = menu.organization_id and l.menu_id = menu.id and (l.profile_mode = 'REPLACE' or l.cover_mode <> 'INHERIT');
    insert into public.nfc_menu_publication_buttons(organization_id, publication_id, position, button_type, title,
      destination_url, visible)
    select b.organization_id, next_id, b.position, b.button_type, b.title, b.destination_url, b.visible
      from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    -- updated_* registram a ultima alteracao do menu (rascunho OU ponteiro); a policy exige o autor atual.
    -- draft_updated_* NAO mudam: a autoria do rascunho e preservada e copiada para a publicacao.
    update public.nfc_menus m set current_publication_id = next_id, publication_revision = base_publication_revision + 1,
      updated_at = now(), updated_by = uid
      where m.id = menu.id and m.publication_revision = base_publication_revision and m.draft_revision = base_draft_revision
        and m.scope_revision = base_scope_revision and m.identity_revision = base_identity_revision
        and m.location_identity_revision = base_location_identity_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  select * into current_publication from public.nfc_menu_publications p where p.id = menu.current_publication_id;
  return jsonb_build_object('outcome', outcome, 'publicationId', coalesce(previous.id, next_id),
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id,
      'scopeRevision', menu.scope_revision, 'identityRevision', menu.identity_revision,
      'locationIdentityRevision', menu.location_identity_revision),
    'current', jsonb_build_object('id', current_publication.id, 'revision', current_publication.revision,
      'draftRevision', current_publication.draft_revision, 'scopeRevision', current_publication.scope_revision,
      'identityRevision', current_publication.identity_revision,
      'locationIdentityRevision', current_publication.location_identity_revision));
end $$;
revoke all on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

create function public.nfc_publish_menu(menu_id uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, base_identity_revision bigint, base_location_identity_revision bigint, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_menu($1, $2, $3, $4, $5, $6, $7) $$;
revoke all on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, bigint, bigint, text) to authenticated;

commit;
