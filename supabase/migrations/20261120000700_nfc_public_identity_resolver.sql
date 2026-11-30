-- V1 NFC, identidade do menu, incremento M3.0 (docs/nfc-identidade-schema.md, secoes 18 e 19): banco do menu publico.
-- (1) Resolucao interna UNICA (resolve_plate_effective): verificacoes do 08C + identidade EFETIVA somente da publicacao
--     VIGENTE (linha da unidade da configuracao ou padrao da mesma publicacao). resolve_plate devolve a projecao publica
--     (versao = prefixo do sha256, enquadramento), sem IDs nem caminhos. resolve_plate_identity_image devolve AO SERVIDOR
--     o caminho da imagem efetiva (placa ativa e desbloqueada, menu disponivel), e nada mais.
-- (2) Permissoes minimas do dono do resolvedor: unidade da configuracao, colunas de identidade da publicacao, linhas por
--     unidade da publicacao VIGENTE e ativos referenciados por publicacao VIGENTE. Nunca o rascunho.
-- (3) Identidade LEITORA (usuario de Auth, sem vinculo nem papel, distinta do gravador): uma unica policy de SELECT no
--     bucket privado, somente para objetos referenciados por publicacao vigente.
-- Fora do M3.0: rota de imagem (M3.1), pagina publica Variante B e CSP (M3.2).
begin;

-- 1. Dono do resolvedor: leitura minima do PUBLICADO.
grant select (location_id) on public.nfc_plate_configurations to nfc_resolver_owner;
grant select (identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
  cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom) on public.nfc_menu_publications to nfc_resolver_owner;
grant select (organization_id, publication_id, location_id, location_revision, profile_mode, profile_asset_id, profile_focus_x,
  profile_focus_y, profile_zoom, cover_mode, cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom, created_at)
  on public.nfc_menu_publication_location_identities to nfc_resolver_owner;
create policy nfc_menu_publication_location_identities_resolver_owner_select on public.nfc_menu_publication_location_identities
  for select to nfc_resolver_owner
  using (exists (select 1 from public.nfc_menus m where m.organization_id = nfc_menu_publication_location_identities.organization_id
    and m.current_publication_id = nfc_menu_publication_location_identities.publication_id));
grant select (id, organization_id, content_sha256, format, master_object) on public.nfc_identity_assets to nfc_resolver_owner;
-- Somente ativos referenciados por uma publicacao VIGENTE (padrao ou linha de unidade).
create policy nfc_identity_assets_resolver_owner_select on public.nfc_identity_assets for select to nfc_resolver_owner
  using (exists (select 1 from public.nfc_menus m join public.nfc_menu_publications p
      on p.organization_id = m.organization_id and p.id = m.current_publication_id
    where p.organization_id = nfc_identity_assets.organization_id and (p.profile_asset_id = nfc_identity_assets.id or p.cover_asset_id = nfc_identity_assets.id))
    or exists (select 1 from public.nfc_menus m join public.nfc_menu_publication_location_identities u
      on u.organization_id = m.organization_id and u.publication_id = m.current_publication_id
    where u.organization_id = nfc_identity_assets.organization_id and (u.profile_asset_id = nfc_identity_assets.id or u.cover_asset_id = nfc_identity_assets.id)));

-- 2. Identidade LEITORA: registro privado, travas (sem vinculo, sem papel, nunca gravador) e helpers da policy.
create table nfc_private.identity_storage_readers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table nfc_private.identity_storage_readers enable row level security;
revoke all on table nfc_private.identity_storage_readers from public, anon, authenticated, service_role;
grant select on nfc_private.identity_storage_readers to nfc_identity_storage_owner;
create policy identity_storage_readers_owner_select on nfc_private.identity_storage_readers for select
  to nfc_identity_storage_owner using (true);
create function nfc_private.guard_identity_storage_reader() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.organization_members m where m.user_id = new.user_id)
     or exists (select 1 from public.user_global_roles g where g.user_id = new.user_id)
     or exists (select 1 from nfc_private.identity_storage_writers w where w.user_id = new.user_id) then
    raise exception 'identity storage reader must not have links, roles or writer registration' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger identity_storage_readers_guard before insert or update on nfc_private.identity_storage_readers
  for each row execute function nfc_private.guard_identity_storage_reader();
revoke all on function nfc_private.guard_identity_storage_reader() from public, anon, authenticated, service_role;
-- Gravador e leitora nunca sao a mesma identidade.
create or replace function nfc_private.guard_identity_storage_writer() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.organization_members m where m.user_id = new.user_id)
     or exists (select 1 from public.user_global_roles g where g.user_id = new.user_id)
     or exists (select 1 from nfc_private.identity_storage_readers r where r.user_id = new.user_id) then
    raise exception 'identity storage writer must not have links, roles or reader registration' using errcode = '23514';
  end if;
  return new;
end $$;

-- Leitura minima do dono do Storage para decidir "publicado vigente".
grant select (id, organization_id, current_publication_id) on public.nfc_menus to nfc_identity_storage_owner;
create policy nfc_menus_storage_owner_select on public.nfc_menus for select to nfc_identity_storage_owner using (true);
grant select (id, organization_id, profile_asset_id, cover_asset_id) on public.nfc_menu_publications to nfc_identity_storage_owner;
create policy nfc_menu_publications_storage_owner_select on public.nfc_menu_publications for select to nfc_identity_storage_owner using (true);
grant select (organization_id, publication_id, profile_asset_id, cover_asset_id) on public.nfc_menu_publication_location_identities to nfc_identity_storage_owner;
create policy nfc_menu_publication_location_identities_storage_owner_select on public.nfc_menu_publication_location_identities
  for select to nfc_identity_storage_owner using (true);

grant create on schema nfc_private to nfc_identity_storage_owner;
grant nfc_identity_storage_owner to postgres with inherit false, set true;
set local role nfc_identity_storage_owner;
create function nfc_private.is_identity_storage_reader() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nfc_private.identity_storage_readers r where r.user_id = nfc_private.request_uid())
$$;
-- Objeto do bucket referenciado por uma publicacao VIGENTE (identidade padrao ou linha de unidade).
create function nfc_private.identity_object_currently_published(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.nfc_identity_assets a
    where a.master_object = object_name and a.organization_id::text = split_part(object_name, '/', 1)
      and (exists (select 1 from public.nfc_menus m join public.nfc_menu_publications p
            on p.organization_id = m.organization_id and p.id = m.current_publication_id
          where p.organization_id = a.organization_id and (p.profile_asset_id = a.id or p.cover_asset_id = a.id))
        or exists (select 1 from public.nfc_menus m join public.nfc_menu_publication_location_identities u
            on u.organization_id = m.organization_id and u.publication_id = m.current_publication_id
          where u.organization_id = a.organization_id and (u.profile_asset_id = a.id or u.cover_asset_id = a.id))))
$$;
-- Trava de vinculo/papel passa a cobrir gravador E leitora.
create or replace function nfc_private.deny_identity_writer_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from nfc_private.identity_storage_writers w where w.user_id = new.user_id)
     or exists (select 1 from nfc_private.identity_storage_readers r where r.user_id = new.user_id) then
    raise exception 'identity storage technical user cannot be linked' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function nfc_private.is_identity_storage_reader(), nfc_private.identity_object_currently_published(text)
  from public, anon, authenticated, service_role;
grant execute on function nfc_private.is_identity_storage_reader(), nfc_private.identity_object_currently_published(text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_identity_storage_owner;
revoke nfc_identity_storage_owner from postgres;

-- Unica policy da leitora: SELECT (download) de objetos de publicacoes vigentes. Sem INSERT, UPDATE ou DELETE.
create policy nfc_identity_masters_select_reader_published on storage.objects for select to authenticated
  using (bucket_id = 'nfc-identity-masters' and nfc_private.is_identity_storage_reader()
    and nfc_private.identity_object_currently_published(name));

-- 3. Resolvedor: resolucao interna unica, projecao publica e funcao de imagem (dono nfc_resolver_owner).
grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
-- Resolucao INTERNA unica (nao executavel pelo executor): mesmas verificacoes do 08C + identidade EFETIVA da publicacao
-- vigente. Devolve _assets (privado) para a funcao de imagem; resolve_plate remove _assets antes de responder.
create function nfc_private.resolve_plate_effective(code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  unavailable constant jsonb := jsonb_build_object('kind', 'UNAVAILABLE');
  found_plate uuid; plate_organization uuid; plate_status text; config_id uuid; config_revision bigint;
  config_mode text; destination text; config_menu uuid;
  current_publication uuid; publication_name text; publication_description text; publication_theme text; buttons jsonb;
  config_location uuid; pub record; unit record; has_unit boolean := false;
  profile_asset uuid; profile_framing jsonb; cover_asset uuid; cover_framing jsonb; identity jsonb := 'null'::jsonb; assets jsonb := 'null'::jsonb;
  profile_version text; cover_version text;
begin
  -- Codigo permanente (P7): 22 caracteres Base64URL canonicos. Malformado nao consulta tabelas.
  if code is null or code !~ '^[A-Za-z0-9_-]{21}[AQgw]$' then return unavailable; end if;
  select p.id, p.organization_id, p.status, p.current_configuration_id, p.configuration_revision
    into found_plate, plate_organization, plate_status, config_id, config_revision
    from public.nfc_plates p where p.public_code = code;
  if found_plate is null or plate_status <> 'ACTIVE' or config_id is null then return unavailable; end if;
  if exists (select 1 from public.nfc_security_blocks b
             where b.target_type = 'PLATE' and b.plate_id = found_plate and b.released_at is null) then
    return unavailable;
  end if;
  select c.mode, c.destination_url, c.menu_id, c.location_id into config_mode, destination, config_menu, config_location from public.nfc_plate_configurations c
    where c.id = config_id and c.organization_id = plate_organization and c.plate_id = found_plate
      and c.revision = config_revision;
  if config_mode is null then return unavailable; end if;

  -- DIRECT: exatamente o comportamento do incremento 7.
  if config_mode = 'DIRECT' then
    if not nfc_private.is_https_destination(destination) or nfc_private.is_public_host_destination(destination) then
      return unavailable;
    end if;
    if exists (select 1 from public.nfc_security_blocks b where b.organization_id = plate_organization
               and b.target_type = 'DESTINATION' and b.destination_url = destination and b.released_at is null) then
      return unavailable;
    end if;
    return jsonb_build_object('kind', 'REDIRECT', 'url', destination);
  end if;
  if config_mode <> 'MENU' or config_menu is null then return unavailable; end if;

  -- MENU (C1): somente a publicacao VIGENTE do menu da MESMA organizacao da placa.
  select p.id, p.display_name, p.description, p.theme
    into current_publication, publication_name, publication_description, publication_theme
    from public.nfc_menus m join public.nfc_menu_publications p
      on p.organization_id = m.organization_id and p.menu_id = m.id and p.id = m.current_publication_id
        and p.revision = m.publication_revision
    where m.organization_id = plate_organization and m.id = config_menu;
  if current_publication is null then return unavailable; end if;
  -- Botoes visiveis, validos e SEM bloqueio aberto agora (bloqueio nunca altera a publicacao: so filtra).
  select jsonb_agg(jsonb_build_object('type', b.button_type, 'title', b.title, 'url', b.destination_url) order by b.position)
    into buttons
    from public.nfc_menu_publication_buttons b
    where b.organization_id = plate_organization and b.publication_id = current_publication and b.visible
      and b.button_type in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU') and b.title is not null
      and nfc_private.is_https_destination(b.destination_url) and not nfc_private.is_public_host_destination(b.destination_url)
      and not exists (select 1 from public.nfc_security_blocks s where s.organization_id = plate_organization
        and s.target_type = 'DESTINATION' and s.destination_url = b.destination_url and s.released_at is null);
  if buttons is null then return unavailable; end if;
  -- M3.0: identidade EFETIVA, somente do PUBLICADO. Linha da unidade da configuracao (se houver) ou padrao da MESMA
  -- publicacao. Publicacao sem identidade (anterior ao M2.1): identidade nula (a pagina mostra a inicial).
  -- Somente as colunas concedidas ao dono do resolvedor (nunca chaves de idempotencia, autoria ou hashes de pedido).
  select p.identity_revision, p.profile_asset_id, p.profile_focus_x, p.profile_focus_y, p.profile_zoom,
      p.cover_asset_id, p.cover_focus_x, p.cover_focus_y, p.cover_zoom
    into pub from public.nfc_menu_publications p where p.organization_id = plate_organization and p.id = current_publication;
  if pub.identity_revision is not null then
    if config_location is not null then
      select u.publication_id, u.profile_asset_id, u.profile_focus_x, u.profile_focus_y, u.profile_zoom,
          u.cover_asset_id, u.cover_focus_x, u.cover_focus_y, u.cover_zoom
        into unit from public.nfc_menu_publication_location_identities u
        where u.organization_id = plate_organization and u.publication_id = current_publication and u.location_id = config_location;
      has_unit := found;
    end if;
    if has_unit then
      profile_asset := unit.profile_asset_id;
      profile_framing := jsonb_build_object('focusX', unit.profile_focus_x, 'focusY', unit.profile_focus_y, 'zoom', unit.profile_zoom);
      cover_asset := unit.cover_asset_id;
      cover_framing := case when unit.cover_asset_id is null then null
        else jsonb_build_object('focusX', unit.cover_focus_x, 'focusY', unit.cover_focus_y, 'zoom', unit.cover_zoom) end;
    else
      profile_asset := pub.profile_asset_id;
      profile_framing := jsonb_build_object('focusX', pub.profile_focus_x, 'focusY', pub.profile_focus_y, 'zoom', pub.profile_zoom);
      cover_asset := pub.cover_asset_id;
      cover_framing := case when pub.cover_asset_id is null then null
        else jsonb_build_object('focusX', pub.cover_focus_x, 'focusY', pub.cover_focus_y, 'zoom', pub.cover_zoom) end;
    end if;
    -- Versao publica = prefixo do sha256 do CONTEUDO (nunca IDs ou caminhos).
    select left(a.content_sha256, 16) into profile_version from public.nfc_identity_assets a
      where a.organization_id = plate_organization and a.id = profile_asset;
    if cover_asset is not null then
      select left(a.content_sha256, 16) into cover_version from public.nfc_identity_assets a
        where a.organization_id = plate_organization and a.id = cover_asset;
    end if;
    if profile_version is null or (cover_asset is not null and cover_version is null) then return unavailable; end if;
    identity := jsonb_build_object('profile', jsonb_build_object('version', profile_version, 'framing', profile_framing),
      'cover', case when cover_asset is null then null else jsonb_build_object('version', cover_version, 'framing', cover_framing) end);
    assets := jsonb_build_object('organization', plate_organization, 'PROFILE', profile_asset, 'COVER', cover_asset);
  end if;
  return jsonb_build_object('kind', 'MENU', 'menu', jsonb_build_object('name', publication_name,
    'description', publication_description, 'theme', publication_theme, 'buttons', buttons, 'identity', identity), '_assets', assets);
end $$;

-- Projecao PUBLICA: a mesma decisao, sem o bloco privado _assets.
create or replace function nfc_private.resolve_plate(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select nfc_private.resolve_plate_effective(code) - '_assets'
$$;

-- Imagem efetiva da publicacao vigente, para o SERVIDOR: somente se a versao pedida for a efetiva agora.
create function nfc_private.resolve_plate_identity_image(code text, part text, version text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  decision jsonb;
  asset uuid;
  organization uuid;
  image_row record;
begin
  if part is null or part not in ('PROFILE', 'COVER') or version is null or version !~ '^[0-9a-f]{16}$' then return null; end if;
  decision := nfc_private.resolve_plate_effective(code);
  if decision ->> 'kind' is distinct from 'MENU' or jsonb_typeof(decision -> 'menu' -> 'identity') is distinct from 'object' then return null; end if;
  if decision -> 'menu' -> 'identity' -> lower(part) ->> 'version' is distinct from version then return null; end if;
  asset := (decision -> '_assets' ->> part)::uuid;
  organization := (decision -> '_assets' ->> 'organization')::uuid;
  if asset is null then return null; end if;
  select a.master_object, a.format, a.content_sha256 into image_row from public.nfc_identity_assets a
    where a.organization_id = organization and a.id = asset;
  if not found then return null; end if;
  return jsonb_build_object('object', image_row.master_object, 'format', image_row.format, 'sha256', image_row.content_sha256);
end $$;
revoke all on function nfc_private.resolve_plate_effective(text), nfc_private.resolve_plate_identity_image(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function nfc_private.resolve_plate_identity_image(text, text, text) to nfc_resolver_executor;
reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

commit;
