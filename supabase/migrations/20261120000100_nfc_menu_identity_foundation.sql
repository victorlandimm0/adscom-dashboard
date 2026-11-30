-- V1 NFC, identidade do menu, incremento M1 (docs/nfc-identidade-schema.md): estruturas ADITIVAS.
-- (1) ativos de identidade ja processados (imagem-mestre privada; sem versoes, limites numericos ou registro pelo
--     pipeline de upload, que ficam para incrementos proprios); (2) identidade padrao do menu em colunas de nfc_menus,
--     com revisao PROPRIA (identity_revision), independente de draft_revision; (3) substituicoes por unidade com
--     revisao independente por unidade; (4) marcacao de referencia (unreferenced_since) para a limpeza de 15 dias.
-- Fora do M1: bucket e policies de Storage, upload/processamento, publicacao da identidade (snapshots e nova
-- assinatura de nfc_publish_menu), editor, resolvedor publico e rotina de limpeza.
-- Padrao dos incrementos anteriores: wrapper INVOKER serializable -> corpo DEFINER privado do dono tecnico
-- nfc_menu_owner; RLS e grants minimos na mesma migration; FKs compostas por empresa (P5).
begin;

-- 1. Ativos de identidade. Registro somente por funcao futura do pipeline (nenhum papel de aplicacao insere).
create table public.nfc_identity_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  -- Caminho da imagem-mestre no bucket PRIVADO, sempre sob o prefixo da propria empresa.
  master_object text not null,
  content_sha256 text not null,
  format text not null,
  width integer not null,
  height integer not null,
  created_at timestamptz not null default now(),
  created_by uuid not null,
  -- Inicio da contagem dos 15 dias: nasce marcado (sem referencia) e e limpo ao ser referenciado.
  unreferenced_since timestamptz default now(),
  constraint nfc_identity_assets_master_object_check check (
    master_object like organization_id::text || '/%'
    and master_object ~ '^[0-9a-f-]{36}(/[A-Za-z0-9_][A-Za-z0-9_.-]*)+$'
    and master_object !~ '(^|/)\.\.?(/|$)'),
  constraint nfc_identity_assets_content_sha256_check check (content_sha256 ~ '^[0-9a-f]{64}$'),
  -- Mesmo conjunto aceito pelo validador de bytes (src/lib/nfc/identity-image.ts); formato da mestre PENDENTE.
  constraint nfc_identity_assets_format_check check (format in ('png', 'jpeg', 'webp')),
  -- Somente limites matematicos; limites de produto ainda nao homologados.
  constraint nfc_identity_assets_dimensions_check check (width > 0 and height > 0),
  constraint nfc_identity_assets_organization_id_id_key unique (organization_id, id),
  constraint nfc_identity_assets_master_object_key unique (organization_id, master_object),
  constraint nfc_identity_assets_organization_fkey foreign key (organization_id) references public.organizations(id)
    on delete restrict on update no action not deferrable
);
create index nfc_identity_assets_unreferenced_idx on public.nfc_identity_assets (unreferenced_since)
  where unreferenced_since is not null;

-- CHECKs com IS NOT NULL explicito: NULL BETWEEN ... resulta NULL e um CHECK NULL seria aceito.
-- 2. Identidade padrao do menu: foto e capa opcionais NO RASCUNHO (a foto e exigida na publicacao, no M2),
-- enquadramento independente (foco 0..1, zoom >= 1, sem teto ate homologacao) e revisao propria.
alter table public.nfc_menus
  add column profile_asset_id uuid,
  add column profile_focus_x numeric,
  add column profile_focus_y numeric,
  add column profile_zoom numeric,
  add column cover_asset_id uuid,
  add column cover_focus_x numeric,
  add column cover_focus_y numeric,
  add column cover_zoom numeric,
  add column identity_revision bigint not null default 1,
  add column identity_updated_at timestamptz,
  add column identity_updated_by uuid,
  add constraint nfc_menus_identity_revision_check check (identity_revision between 1 and 9007199254740991),
  add constraint nfc_menus_identity_updated_check check ((identity_updated_at is null) = (identity_updated_by is null)),
  add constraint nfc_menus_profile_framing_check check (
    (profile_asset_id is null and profile_focus_x is null and profile_focus_y is null and profile_zoom is null)
    or (profile_asset_id is not null and profile_focus_x is not null and profile_focus_y is not null and profile_zoom is not null
        and profile_focus_x between 0 and 1 and profile_focus_y between 0 and 1 and profile_zoom >= 1)),
  add constraint nfc_menus_cover_framing_check check (
    (cover_asset_id is null and cover_focus_x is null and cover_focus_y is null and cover_zoom is null)
    or (cover_asset_id is not null and cover_focus_x is not null and cover_focus_y is not null and cover_zoom is not null
        and cover_focus_x between 0 and 1 and cover_focus_y between 0 and 1 and cover_zoom >= 1)),
  add constraint nfc_menus_profile_asset_fkey foreign key (organization_id, profile_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable,
  add constraint nfc_menus_cover_asset_fkey foreign key (organization_id, cover_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable;
create index nfc_menus_profile_asset_idx on public.nfc_menus (organization_id, profile_asset_id) where profile_asset_id is not null;
create index nfc_menus_cover_asset_idx on public.nfc_menus (organization_id, cover_asset_id) where cover_asset_id is not null;

-- Revisoes do menu nunca regridem (inclui a identidade).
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
     or new.scope_revision < old.scope_revision or new.identity_revision < old.identity_revision then
    raise exception 'immutable menu identity' using errcode = '23514';
  end if;
  return new;
end $$;

-- 3. Substituicoes por unidade. Foto: herdar ou substituir (NAO ha ocultar). Capa: herdar, substituir ou ocultar.
-- Voltar a herdar MANTEM a linha (revisao avanca); linha ausente = herdar tudo com revisao base 0.
create table public.nfc_menu_location_identities (
  organization_id uuid not null,
  menu_id uuid not null,
  location_id uuid not null,
  profile_mode text not null default 'INHERIT',
  profile_asset_id uuid,
  profile_focus_x numeric,
  profile_focus_y numeric,
  profile_zoom numeric,
  cover_mode text not null default 'INHERIT',
  cover_asset_id uuid,
  cover_focus_x numeric,
  cover_focus_y numeric,
  cover_zoom numeric,
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  created_by uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  constraint nfc_menu_location_identities_pkey primary key (organization_id, menu_id, location_id),
  constraint nfc_menu_location_identities_profile_mode_check check (profile_mode in ('INHERIT', 'REPLACE')),
  constraint nfc_menu_location_identities_cover_mode_check check (cover_mode in ('INHERIT', 'REPLACE', 'HIDE')),
  constraint nfc_menu_location_identities_profile_check check (
    (profile_mode = 'INHERIT' and profile_asset_id is null and profile_focus_x is null and profile_focus_y is null and profile_zoom is null)
    or (profile_mode = 'REPLACE' and profile_asset_id is not null and profile_focus_x is not null and profile_focus_y is not null
        and profile_zoom is not null and profile_focus_x between 0 and 1 and profile_focus_y between 0 and 1 and profile_zoom >= 1)),
  constraint nfc_menu_location_identities_cover_check check (
    (cover_mode in ('INHERIT', 'HIDE') and cover_asset_id is null and cover_focus_x is null and cover_focus_y is null and cover_zoom is null)
    or (cover_mode = 'REPLACE' and cover_asset_id is not null and cover_focus_x is not null and cover_focus_y is not null
        and cover_zoom is not null and cover_focus_x between 0 and 1 and cover_focus_y between 0 and 1 and cover_zoom >= 1)),
  constraint nfc_menu_location_identities_revision_check check (revision between 1 and 9007199254740991),
  constraint nfc_menu_location_identities_menu_fkey foreign key (organization_id, menu_id)
    references public.nfc_menus(organization_id, id) on delete restrict on update no action not deferrable,
  -- Unidade da MESMA empresa; exclusao de unidade com substituicao bloqueada (sem cascata em identidade/historico).
  constraint nfc_menu_location_identities_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable,
  constraint nfc_menu_location_identities_profile_asset_fkey foreign key (organization_id, profile_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable,
  constraint nfc_menu_location_identities_cover_asset_fkey foreign key (organization_id, cover_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable
);
create index nfc_menu_location_identities_location_idx on public.nfc_menu_location_identities (organization_id, location_id);
create index nfc_menu_location_identities_profile_asset_idx on public.nfc_menu_location_identities (organization_id, profile_asset_id)
  where profile_asset_id is not null;
create index nfc_menu_location_identities_cover_asset_idx on public.nfc_menu_location_identities (organization_id, cover_asset_id)
  where cover_asset_id is not null;

create function nfc_private.guard_menu_location_identity() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'location identity deletion not supported' using errcode = '23514';
  end if;
  if new.organization_id <> old.organization_id or new.menu_id <> old.menu_id or new.location_id <> old.location_id
     or new.created_at <> old.created_at or new.created_by <> old.created_by or new.revision < old.revision then
    raise exception 'immutable location identity' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger nfc_menu_location_identities_guard
  before update or delete on public.nfc_menu_location_identities
  for each row execute function nfc_private.guard_menu_location_identity();

-- 4. Marcacao de referencia: ao perder a ULTIMA referencia de rascunho, o ativo recebe unreferenced_since; ao ser
-- referenciado, a marca e limpa. A rotina de limpeza (futura) REVALIDA no momento da exclusao; as FKs restrict
-- impedem apagar ativo referenciado. M2 estendera as referencias com as publicacoes.
create function nfc_private.track_identity_asset_references() returns trigger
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
        and (l.profile_asset_id = a.id or l.cover_asset_id = a.id));
  return null;
end $$;
create trigger nfc_menus_identity_asset_references
  after update of profile_asset_id, cover_asset_id on public.nfc_menus
  for each row execute function nfc_private.track_identity_asset_references();
create trigger nfc_menu_location_identities_asset_references
  after insert or update of profile_asset_id, cover_asset_id on public.nfc_menu_location_identities
  for each row execute function nfc_private.track_identity_asset_references();
revoke all on function nfc_private.guard_menu_location_identity(), nfc_private.track_identity_asset_references()
  from public, anon, authenticated, service_role;

-- 5. RLS e grants minimos. Leitura somente para CLIENTE vinculado ou ADMIN; sem escrita direta pela API;
-- caminho privado, hash e autoria do ativo fora da leitura da aplicacao; resolvedor/anon sem acesso.
alter table public.nfc_identity_assets enable row level security;
alter table public.nfc_menu_location_identities enable row level security;
revoke all on table public.nfc_identity_assets, public.nfc_menu_location_identities from public, anon, authenticated, service_role;
grant select (id, organization_id, format, width, height, created_at) on public.nfc_identity_assets to authenticated;
grant select on public.nfc_menu_location_identities to authenticated;
create policy nfc_identity_assets_select_member_or_admin on public.nfc_identity_assets for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_identity_assets.organization_id and user_id = (select auth.uid())));
create policy nfc_menu_location_identities_select_member_or_admin on public.nfc_menu_location_identities for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menu_location_identities.organization_id and user_id = (select auth.uid())));

-- Dono tecnico dos menus: identidade padrao (colunas novas), substituicoes (sem DELETE), leitura minima do ativo
-- e somente a marca de referencia. M5 preservado: NENHUM acesso a public.locations (a unidade e validada pela FK
-- composta, executada pelo proprietario da tabela).
grant update (profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom, cover_asset_id, cover_focus_x, cover_focus_y,
  cover_zoom, identity_revision, identity_updated_at, identity_updated_by) on public.nfc_menus to nfc_menu_owner;
grant select (id, organization_id, unreferenced_since) on public.nfc_identity_assets to nfc_menu_owner;
grant update (unreferenced_since) on public.nfc_identity_assets to nfc_menu_owner;
create policy nfc_identity_assets_owner_select on public.nfc_identity_assets for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_identity_assets_owner_update on public.nfc_identity_assets for update to nfc_menu_owner
  using (nfc_private.can_manage(organization_id)) with check (nfc_private.can_manage(organization_id));
grant select, insert on public.nfc_menu_location_identities to nfc_menu_owner;
grant update (profile_mode, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom, cover_mode, cover_asset_id,
  cover_focus_x, cover_focus_y, cover_zoom, revision, updated_at, updated_by) on public.nfc_menu_location_identities to nfc_menu_owner;
create policy nfc_menu_location_identities_owner_select on public.nfc_menu_location_identities for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_location_identities_owner_insert on public.nfc_menu_location_identities for insert to nfc_menu_owner
  with check (nfc_private.can_manage(organization_id) and created_by = (select nfc_private.request_uid())
    and updated_by = (select nfc_private.request_uid()));
create policy nfc_menu_location_identities_owner_update on public.nfc_menu_location_identities for update to nfc_menu_owner
  using (nfc_private.can_manage(organization_id))
  with check (nfc_private.can_manage(organization_id) and updated_by = (select nfc_private.request_uid()));

-- 6. Corpos privilegiados. Codigos: 42501 negado, 22023 pedido invalido, PT409 revisao desatualizada,
-- 55000 isolamento insuficiente. NUNCA 40001 manual (o PostgREST retenta 40001).
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
alter default privileges revoke execute on functions from public;

-- Imagem de identidade {assetId, framing:{focusX, focusY, zoom}}: chaves exatas, numeros JSON, ativo da empresa.
-- Retorna null quando invalida (o chamador responde 22023). Leitura do ativo sob RLS do dono (can_manage).
create function nfc_private.identity_image_valid(candidate jsonb, target_organization uuid) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  framing jsonb := candidate -> 'framing';
begin
  if candidate is null or jsonb_typeof(candidate) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(candidate) k) is distinct from array['assetId', 'framing']
     or jsonb_typeof(candidate -> 'assetId') <> 'string'
     or (candidate ->> 'assetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or jsonb_typeof(framing) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(framing) k) is distinct from array['focusX', 'focusY', 'zoom']
     or jsonb_typeof(framing -> 'focusX') <> 'number' or jsonb_typeof(framing -> 'focusY') <> 'number'
     or jsonb_typeof(framing -> 'zoom') <> 'number' then
    return false;
  end if;
  if (framing ->> 'focusX')::numeric not between 0 and 1 or (framing ->> 'focusY')::numeric not between 0 and 1
     or (framing ->> 'zoom')::numeric < 1 then
    return false;
  end if;
  return exists (select 1 from public.nfc_identity_assets a
    where a.organization_id = target_organization and a.id = (candidate ->> 'assetId')::uuid);
end $$;

create function nfc_private.identity_image_json(asset uuid, focus_x numeric, focus_y numeric, zoom numeric) returns jsonb
language sql immutable security invoker set search_path = '' as $$
  select case when asset is null then null else jsonb_build_object('assetId', asset,
    'framing', jsonb_build_object('focusX', focus_x, 'focusY', focus_y, 'zoom', zoom)) end
$$;

-- Identidade padrao: grava SOMENTE foto e capa do menu; confere identity_revision (independente dos botoes).
create function nfc_private.save_menu_identity(target_menu uuid, base_revision bigint, content jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  profile jsonb := content -> 'profile';
  cover jsonb := content -> 'cover';
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_revision is null or base_revision not between 1 and 9007199254740990
     or content is null or jsonb_typeof(content) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(content) k) is distinct from array['cover', 'profile'] then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- RLS do dono tecnico so retorna menus de organizacoes que o chamador pode gerir.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if (jsonb_typeof(profile) <> 'null' and not nfc_private.identity_image_valid(profile, menu.organization_id))
     or (jsonb_typeof(cover) <> 'null' and not nfc_private.identity_image_valid(cover, menu.organization_id)) then
    raise exception 'invalid identity image' using errcode = '22023';
  end if;
  if menu.identity_revision <> base_revision then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  update public.nfc_menus m set
    profile_asset_id = (profile ->> 'assetId')::uuid, profile_focus_x = (profile #>> '{framing,focusX}')::numeric,
    profile_focus_y = (profile #>> '{framing,focusY}')::numeric, profile_zoom = (profile #>> '{framing,zoom}')::numeric,
    cover_asset_id = (cover ->> 'assetId')::uuid, cover_focus_x = (cover #>> '{framing,focusX}')::numeric,
    cover_focus_y = (cover #>> '{framing,focusY}')::numeric, cover_zoom = (cover #>> '{framing,zoom}')::numeric,
    identity_revision = base_revision + 1, identity_updated_at = now(), identity_updated_by = uid,
    updated_at = now(), updated_by = uid
    where m.id = menu.id and m.identity_revision = base_revision;
  if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  return jsonb_build_object('outcome', 'COMMITTED',
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'identityRevision', base_revision + 1));
end $$;

-- Substituicao de UMA unidade: base 0 cria; base n atualiza a linha existente. Revisao independente por unidade.
create function nfc_private.save_menu_location_identity(target_menu uuid, target_location uuid, base_revision bigint, content jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu_organization uuid;
  current_revision bigint;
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
  select m.organization_id into menu_organization from public.nfc_menus m where m.id = target_menu;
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
  return jsonb_build_object('outcome', 'COMMITTED',
    'identity', jsonb_build_object('menuId', target_menu, 'locationId', target_location, 'revision', base_revision + 1));
end $$;

-- Leitura do editor/previa: identidade padrao, substituicoes e revisoes; NUNCA caminho privado, hash ou autoria do ativo.
create function nfc_private.menu_identity_status(target_menu uuid) returns jsonb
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
    'profile', nfc_private.identity_image_json(menu.profile_asset_id, menu.profile_focus_x, menu.profile_focus_y, menu.profile_zoom),
    'cover', nfc_private.identity_image_json(menu.cover_asset_id, menu.cover_focus_x, menu.cover_focus_y, menu.cover_zoom),
    'locations', overrides);
end $$;
revoke all on function nfc_private.identity_image_valid(jsonb, uuid), nfc_private.identity_image_json(uuid, numeric, numeric, numeric),
  nfc_private.save_menu_identity(uuid, bigint, jsonb), nfc_private.save_menu_location_identity(uuid, uuid, bigint, jsonb),
  nfc_private.menu_identity_status(uuid) from public, anon, authenticated, service_role;
grant execute on function nfc_private.save_menu_identity(uuid, bigint, jsonb),
  nfc_private.save_menu_location_identity(uuid, uuid, bigint, jsonb), nfc_private.menu_identity_status(uuid) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

-- 7. Wrappers expostos: INVOKER, sem logica propria; escrita declara SERIALIZABLE.
create function public.nfc_save_menu_identity(menu_id uuid, base_revision bigint, content jsonb)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.save_menu_identity($1, $2, $3) $$;
create function public.nfc_save_menu_location_identity(menu_id uuid, location_id uuid, base_revision bigint, content jsonb)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.save_menu_location_identity($1, $2, $3, $4) $$;
create function public.nfc_menu_identity_status(menu_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nfc_private.menu_identity_status($1) $$;
revoke all on function public.nfc_save_menu_identity(uuid, bigint, jsonb), public.nfc_save_menu_location_identity(uuid, uuid, bigint, jsonb),
  public.nfc_menu_identity_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.nfc_save_menu_identity(uuid, bigint, jsonb), public.nfc_save_menu_location_identity(uuid, uuid, bigint, jsonb),
  public.nfc_menu_identity_status(uuid) to authenticated;

commit;
