-- V1 NFC, incremento 08C: resolver e pagina publica do Menu Digital Inteligente.
-- Tres camadas (C4): (1) INVARIANTE ESTRUTURAL no trigger - placa ACTIVE em MENU sempre aponta para menu com publicacao
-- vigente (o ponteiro nunca volta a nulo); (2) VALIDACAO DAS RPCs - ativacao, reativacao e troca para MENU em placa
-- ACTIVE exigem, no instante da confirmacao, >= 1 botao visivel, valido e desbloqueado (PT422/PT423); (3) VERIFICACAO
-- DINAMICA do resolver - a cada acesso, somente a publicacao vigente, botoes visiveis, validos e sem bloqueio aberto;
-- nenhum botao utilizavel => indisponibilidade neutra. Publicacoes nunca sao alteradas por bloqueios.
-- C9: impacto de bloqueio de destino conta placas DIRECT e MENU (publicacao vigente, botoes visiveis), uma vez por placa.
-- DIRECT preservado integralmente (mesmas regras, ordem de verificacoes, codigos e assinaturas de idempotencia).
begin;

-- 1. Resolver (C1/C2 do 07): leitura MINIMA e somente de linhas resolviveis. Nada de rascunhos, historico,
-- ocultos, autoria, chaves, hashes ou alcance.
grant select (menu_id) on public.nfc_plate_configurations to nfc_resolver_owner;
grant select (id, organization_id, current_publication_id, publication_revision) on public.nfc_menus to nfc_resolver_owner;
grant select (id, organization_id, menu_id, revision, display_name, description, theme) on public.nfc_menu_publications to nfc_resolver_owner;
grant select (organization_id, publication_id, position, button_type, title, destination_url, visible)
  on public.nfc_menu_publication_buttons to nfc_resolver_owner;
-- Menu alvo da configuracao VIGENTE de alguma placa ACTIVE (as policies de placas/configuracoes do resolver ja restringem).
create policy nfc_menus_resolver_owner_select on public.nfc_menus for select to nfc_resolver_owner
  using (exists (select 1 from public.nfc_plate_configurations c join public.nfc_plates p
    on p.organization_id = c.organization_id and p.id = c.plate_id and p.current_configuration_id = c.id and p.configuration_revision = c.revision
    where c.organization_id = nfc_menus.organization_id and c.menu_id = nfc_menus.id and c.mode = 'MENU' and p.status = 'ACTIVE'));
-- Somente a publicacao APONTADA pelo ponteiro de um desses menus (nunca historico).
create policy nfc_menu_publications_resolver_owner_select on public.nfc_menu_publications for select to nfc_resolver_owner
  using (exists (select 1 from public.nfc_menus m where m.organization_id = nfc_menu_publications.organization_id
    and m.id = nfc_menu_publications.menu_id and m.current_publication_id = nfc_menu_publications.id
    and m.publication_revision = nfc_menu_publications.revision));
-- Somente botoes VISIVEIS da publicacao vigente.
create policy nfc_menu_publication_buttons_resolver_owner_select on public.nfc_menu_publication_buttons for select to nfc_resolver_owner
  using (visible and exists (select 1 from public.nfc_menu_publications p
    where p.organization_id = nfc_menu_publication_buttons.organization_id and p.id = nfc_menu_publication_buttons.publication_id));

-- 2. Leitura minima para as validacoes das RPCs (C4) e para a contagem de impacto (C9).
-- Dono do ciclo de vida: somente ADMIN (mesmo criterio das demais policies dele).
grant select (id, organization_id, current_publication_id, publication_revision) on public.nfc_menus to nfc_lifecycle_owner;
grant select (id, organization_id, menu_id, revision) on public.nfc_menu_publications to nfc_lifecycle_owner, nfc_configuration_owner;
grant select (organization_id, publication_id, button_type, title, destination_url, visible)
  on public.nfc_menu_publication_buttons to nfc_lifecycle_owner, nfc_configuration_owner;
create policy nfc_menus_lifecycle_owner_select on public.nfc_menus for select to nfc_lifecycle_owner
  using (nfc_private.is_global_admin());
create policy nfc_menu_publications_lifecycle_owner_select on public.nfc_menu_publications for select to nfc_lifecycle_owner
  using (nfc_private.is_global_admin());
create policy nfc_menu_publication_buttons_lifecycle_owner_select on public.nfc_menu_publication_buttons for select to nfc_lifecycle_owner
  using (nfc_private.is_global_admin());
-- Dono de configuracao: organizacoes que o chamador pode gerir (CLIENTE vinculado ou ADMIN).
create policy nfc_menu_publications_configuration_owner_select on public.nfc_menu_publications for select to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_publication_buttons_configuration_owner_select on public.nfc_menu_publication_buttons for select to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id));

-- Estado publico do menu NO INSTANTE (mesmas condicoes do resolver): USABLE (>= 1 botao visivel, valido e
-- desbloqueado), BLOCKED (ha validos, todos bloqueados) ou NONE (sem publicacao vigente ou sem botao valido).
-- INVOKER e falha fechada: linhas invisiveis ao papel que chama resultam em NONE (recusa).
create function nfc_private.menu_public_state(target_organization uuid, target_menu uuid) returns text
language sql stable security invoker set search_path = '' as $$
  with publication as (
    select p.id from public.nfc_menus m join public.nfc_menu_publications p
      on p.organization_id = m.organization_id and p.menu_id = m.id and p.id = m.current_publication_id and p.revision = m.publication_revision
    where m.organization_id = target_organization and m.id = target_menu),
  valid as (
    select b.destination_url from public.nfc_menu_publication_buttons b join publication p on p.id = b.publication_id
    where b.organization_id = target_organization and b.visible and b.button_type in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU')
      and b.title is not null and nfc_private.is_https_destination(b.destination_url)
      and not nfc_private.is_public_host_destination(b.destination_url))
  select case
    when not exists (select 1 from valid) then 'NONE'
    when exists (select 1 from valid v where not exists (select 1 from public.nfc_security_blocks s
      where s.organization_id = target_organization and s.target_type = 'DESTINATION'
        and s.destination_url = v.destination_url and s.released_at is null)) then 'USABLE'
    else 'BLOCKED' end
$$;
revoke all on function nfc_private.menu_public_state(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function nfc_private.menu_public_state(uuid, uuid) to nfc_lifecycle_owner, nfc_configuration_owner;

-- 3. Invariante ESTRUTURAL (substitui a barreira temporaria do 08B): placa ACTIVE em MENU aponta para menu com
-- publicacao vigente. Nao avalia bloqueios (dinamicos: ficam com as RPCs e com o resolver).
-- Limite: o proprietario das tabelas (postgres) pode desabilitar o trigger; isso nao e fluxo normal.
drop trigger nfc_plates_menu_not_public on public.nfc_plates;
drop function nfc_private.guard_plate_menu_not_public();
create function nfc_private.guard_plate_menu_published() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  current_mode text;
  current_menu uuid;
begin
  if new.status = 'ACTIVE' and new.current_configuration_id is not null then
    select c.mode, c.menu_id into current_mode, current_menu from public.nfc_plate_configurations c
      where c.id = new.current_configuration_id and c.organization_id = new.organization_id and c.plate_id = new.id;
    -- Falha fechada: configuracao vigente invisivel ao papel que altera a placa tambem e recusada.
    if current_mode is null then raise exception 'menu plate requires published menu' using errcode = '23514'; end if;
    if current_mode = 'MENU' and not exists (select 1 from public.nfc_menus m
        where m.organization_id = new.organization_id and m.id = current_menu and m.current_publication_id is not null) then
      raise exception 'menu plate requires published menu' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger nfc_plates_menu_published
  before update of status, current_configuration_id on public.nfc_plates
  for each row execute function nfc_private.guard_plate_menu_published();
revoke all on function nfc_private.guard_plate_menu_published() from public, anon, authenticated, service_role;

-- 4. Resolver com o ramo MENU. STABLE: todas as leituras na MESMA visao do banco (nunca mistura versoes).
grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
create or replace function nfc_private.resolve_plate(code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  unavailable constant jsonb := jsonb_build_object('kind', 'UNAVAILABLE');
  found_plate uuid; plate_organization uuid; plate_status text; config_id uuid; config_revision bigint;
  config_mode text; destination text; config_menu uuid;
  current_publication uuid; publication_name text; publication_description text; publication_theme text; buttons jsonb;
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
  select c.mode, c.destination_url, c.menu_id into config_mode, destination, config_menu from public.nfc_plate_configurations c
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
  return jsonb_build_object('kind', 'MENU', 'menu', jsonb_build_object('name', publication_name,
    'description', publication_description, 'theme', publication_theme, 'buttons', buttons));
end $$;
reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

-- 5. Troca para MENU (C3): CLIENTE vinculado em placa ACTIVE (Opcao A) e ADMIN em qualquer estado.
-- Placa ACTIVE exige, na confirmacao, menu com >= 1 botao visivel, valido e desbloqueado (C4).
grant create on schema nfc_private to nfc_configuration_owner;
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
create or replace function nfc_private.configure_plate_menu(
  target_plate uuid, base_revision bigint, target_menu uuid, idempotency_key text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  previous public.nfc_plate_configurations%rowtype;
  current_config public.nfc_plate_configurations%rowtype;
  previous_menu uuid;
  menu_published boolean;
  public_state text;
  locked integer;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_plate is null or target_menu is null or base_revision is null or base_revision not between 0 and 9007199254740990
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- RLS do dono tecnico so retorna placas de organizacoes que o chamador pode gerir.
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Mesma regra do DIRECT: CLIENTE somente em placa ACTIVE; ADMIN em qualquer estado.
  if not nfc_private.is_global_admin() and plate.status <> 'ACTIVE' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-menu-configuration-v1', uid::text,
    plate.organization_id::text, plate.id::text, base_revision::text, idempotency_key, 'MENU', target_menu::text), 'UTF8')), 'hex');

  select * into previous from public.nfc_plate_configurations c where c.idempotency_key = configure_plate_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if plate.configuration_revision <> base_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
    end if;
    select c.menu_id into previous_menu from public.nfc_plate_configurations c
      where c.id = plate.current_configuration_id and c.organization_id = plate.organization_id and c.plate_id = plate.id;
    -- Trava os menus envolvidos em ordem deterministica (id crescente), sempre depois da placa.
    select count(*) into locked from (
      select m.id from public.nfc_menus m
      where m.organization_id = plate.organization_id and m.id in (target_menu, previous_menu)
      order by m.id for update) t;
    select m.current_publication_id is not null into menu_published from public.nfc_menus m
      where m.id = target_menu and m.organization_id = plate.organization_id;
    if menu_published is null then raise exception 'forbidden' using errcode = '42501'; end if;
    if not menu_published then raise exception 'menu not published' using errcode = 'PT422'; end if;
    -- C4: placa ACTIVE passa a servir o menu imediatamente: exige botao utilizavel NESTE instante.
    if plate.status = 'ACTIVE' then
      public_state := nfc_private.menu_public_state(plate.organization_id, target_menu);
      if public_state = 'BLOCKED' then raise exception 'menu destinations blocked' using errcode = 'PT423'; end if;
      if public_state <> 'USABLE' then raise exception 'menu not usable' using errcode = 'PT422'; end if;
    end if;
    insert into public.nfc_plate_configurations(id, organization_id, plate_id, revision, mode, destination_url, menu_id,
      location_id, idempotency_key, request_hash, created_by)
    values (next_id, plate.organization_id, plate.id, base_revision + 1, 'MENU', null, target_menu,
      plate.location_id, idempotency_key, digest, uid);
    update public.nfc_plates p set configuration_revision = base_revision + 1, current_configuration_id = next_id
      where p.id = plate.id and p.configuration_revision = base_revision
        and p.current_configuration_id is not distinct from plate.current_configuration_id;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    if previous_menu is distinct from target_menu then
      update public.nfc_menus m set scope_revision = m.scope_revision + 1
        where m.organization_id = plate.organization_id and m.id in (target_menu, previous_menu);
      if not found then raise exception 'inconsistent menu scope' using errcode = '23514'; end if;
    end if;
    outcome := 'COMMITTED';
  end if;
  select * into plate from public.nfc_plates p where p.id = target_plate;
  select * into current_config from public.nfc_plate_configurations c where c.id = plate.current_configuration_id;
  return jsonb_build_object(
    'outcome', outcome,
    'configurationId', coalesce(previous.id, next_id),
    'plate', jsonb_build_object('id', plate.id, 'organizationId', plate.organization_id, 'status', plate.status,
      'configurationRevision', plate.configuration_revision, 'currentConfigurationId', plate.current_configuration_id),
    'current', jsonb_build_object('id', current_config.id, 'revision', current_config.revision,
      'mode', current_config.mode, 'destinationUrl', current_config.destination_url, 'menuId', current_config.menu_id));
end $$;
reset role;
revoke create on schema nfc_private from nfc_configuration_owner;
revoke nfc_configuration_owner from postgres;

-- 6. Dono do ciclo de vida: ativacao/reativacao em MENU (C2/C4) e impacto de bloqueios (C9).
grant create on schema nfc_private to nfc_lifecycle_owner;
grant nfc_lifecycle_owner to postgres with inherit false, set true;
set local role nfc_lifecycle_owner;
create or replace function nfc_private.activate_plate(
  target_plate uuid, expected_status text, base_configuration_revision bigint, idempotency_key text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  config public.nfc_plate_configurations%rowtype;
  transition public.nfc_plate_status_transitions%rowtype;
  public_state text;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_plate is null or expected_status is null or expected_status not in ('PREPARED', 'INACTIVE')
     or base_configuration_revision is null or base_configuration_revision not between 0 and 9007199254740991
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if not nfc_private.is_global_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Mesma ordem de travamento do bloqueio/desbloqueio: linha da placa primeiro.
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-lifecycle-v1', uid::text,
    plate.organization_id::text, plate.id::text, expected_status, base_configuration_revision::text,
    idempotency_key), 'UTF8')), 'hex');

  select * into transition from public.nfc_plate_status_transitions t where t.idempotency_key = activate_plate.idempotency_key;
  if transition.id is not null then
    -- Replay devolve a transicao original e nao cria outra (nem contorna bloqueio posterior).
    if transition.request_hash <> digest or transition.created_by <> uid or transition.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- Bloqueio de SEGURANCA da placa vigente impede ativacao e reativacao (incremento 5).
    if nfc_private.plate_has_open_block(plate.id) then
      raise exception 'plate blocked' using errcode = 'PT423';
    end if;
    if plate.status <> expected_status or plate.configuration_revision <> base_configuration_revision then
      raise exception 'stale lifecycle state' using errcode = 'PT409';
    end if;
    if plate.current_configuration_id is null then
      raise exception 'usable configuration required' using errcode = 'PT422';
    end if;
    select * into config from public.nfc_plate_configurations c
      where c.organization_id = plate.organization_id and c.plate_id = plate.id
        and c.id = plate.current_configuration_id and c.revision = plate.configuration_revision;
    if config.id is null then
      raise exception 'usable configuration required' using errcode = 'PT422';
    elsif config.mode = 'DIRECT' then
      -- DIRECT: exatamente as verificacoes dos incrementos 6 e 7.
      if not nfc_private.is_https_destination(config.destination_url)
         or nfc_private.is_public_host_destination(config.destination_url) then
        raise exception 'usable configuration required' using errcode = 'PT422';
      end if;
      if nfc_private.destination_has_open_block(plate.organization_id, config.destination_url) then
        raise exception 'destination blocked' using errcode = 'PT423';
      end if;
    elsif config.mode = 'MENU' then
      -- C4: menu publicado com >= 1 botao visivel, valido e desbloqueado NO INSTANTE da confirmacao.
      public_state := nfc_private.menu_public_state(plate.organization_id, config.menu_id);
      if public_state = 'BLOCKED' then raise exception 'menu destinations blocked' using errcode = 'PT423'; end if;
      if public_state <> 'USABLE' then raise exception 'usable configuration required' using errcode = 'PT422'; end if;
    else
      raise exception 'usable configuration required' using errcode = 'PT422';
    end if;
    insert into public.nfc_plate_status_transitions(id, organization_id, plate_id, lifecycle_revision, from_status,
      to_status, configuration_id, configuration_revision, idempotency_key, request_hash, created_by)
    values (next_id, plate.organization_id, plate.id, plate.lifecycle_revision + 1, plate.status,
      'ACTIVE', config.id, config.revision, idempotency_key, digest, uid);
    update public.nfc_plates p set status = 'ACTIVE', lifecycle_revision = plate.lifecycle_revision + 1
      where p.id = plate.id and p.status = plate.status and p.lifecycle_revision = plate.lifecycle_revision;
    if not found then raise exception 'stale lifecycle state' using errcode = 'PT409'; end if;
    select * into transition from public.nfc_plate_status_transitions t where t.id = next_id;
    outcome := 'COMMITTED';
  end if;
  select * into plate from public.nfc_plates p where p.id = target_plate;
  return jsonb_build_object(
    'outcome', outcome,
    'plate', jsonb_build_object('id', plate.id, 'organizationId', plate.organization_id, 'status', plate.status,
      'lifecycleRevision', plate.lifecycle_revision, 'configurationRevision', plate.configuration_revision,
      'currentConfigurationId', plate.current_configuration_id),
    'transition', jsonb_build_object('id', transition.id, 'lifecycleRevision', transition.lifecycle_revision,
      'fromStatus', transition.from_status, 'toStatus', transition.to_status,
      'configurationId', transition.configuration_id, 'configurationRevision', transition.configuration_revision));
end $$;

-- C9: mesma funcao, mesmo contrato; somente a CONTAGEM passa a incluir placas em MENU cuja publicacao VIGENTE tem
-- botao VISIVEL com esta URL. Uma vez por placa, todos os estados, somente esta organizacao. Registros ja gravados
-- (affected_plates_at_apply) sao imutaveis e mantem a regra da epoca (somente DIRECT).
create or replace function nfc_private.block_destination(target_organization uuid, destination text, idempotency_key text, reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  episode public.nfc_security_blocks%rowtype;
  normalized text;
  digest text;
  affected integer;
  next_id uuid := gen_random_uuid();
  outcome text;
  violated text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if not nfc_private.is_global_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  normalized := nfc_private.normalize_block_reason(reason);
  if target_organization is null or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
     or not nfc_private.is_https_destination(destination) or not nfc_private.is_valid_block_reason(normalized) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- URL e motivo normalizado sem LF: serializacao inequivoca por LF.
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-destination-block-v1', uid::text, target_organization::text,
    'BLOCK_DESTINATION', destination, normalized, idempotency_key), 'UTF8')), 'hex');

  select * into episode from public.nfc_security_blocks b where b.apply_idempotency_key = block_destination.idempotency_key;
  if episode.id is not null then
    if episode.apply_request_hash <> digest or episode.applied_by <> uid or episode.target_type <> 'DESTINATION'
       or episode.organization_id <> target_organization then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if exists (select 1 from public.nfc_security_blocks b where b.release_idempotency_key = block_destination.idempotency_key) then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    if exists (select 1 from public.nfc_security_blocks b where b.organization_id = target_organization
               and b.target_type = 'DESTINATION' and b.destination_url = destination and b.released_at is null) then
      raise exception 'destination already blocked' using errcode = 'PT409';
    end if;
    -- F6 + C9: placas DA ORGANIZACAO (todos os estados) cujo destino vigente e esta URL (DIRECT) ou cujo menu tem,
    -- na publicacao VIGENTE, botao VISIVEL com esta URL (MENU). Contagem por placa: cada uma conta uma vez.
    select count(*) into affected from public.nfc_plates p
      join public.nfc_plate_configurations c
        on c.organization_id = p.organization_id and c.plate_id = p.id and c.id = p.current_configuration_id
      where p.organization_id = target_organization and (
        (c.mode = 'DIRECT' and c.destination_url = destination)
        or (c.mode = 'MENU' and exists (select 1 from public.nfc_menus m
          join public.nfc_menu_publications pub on pub.organization_id = m.organization_id and pub.menu_id = m.id
            and pub.id = m.current_publication_id and pub.revision = m.publication_revision
          join public.nfc_menu_publication_buttons b on b.organization_id = pub.organization_id and b.publication_id = pub.id
          where m.organization_id = c.organization_id and m.id = c.menu_id and b.visible and b.destination_url = destination)));
    begin
      insert into public.nfc_security_blocks(id, organization_id, target_type, destination_url, affected_plates_at_apply,
        applied_reason, applied_by, apply_idempotency_key, apply_request_hash)
      values (next_id, target_organization, 'DESTINATION', destination, affected, normalized, uid, idempotency_key, digest);
    exception
      when unique_violation then
        get stacked diagnostics violated = constraint_name;
        if violated = 'nfc_security_blocks_open_destination_key' then
          raise exception 'destination already blocked' using errcode = 'PT409';
        end if;
        raise;
      when foreign_key_violation then
        -- Organizacao inexistente: mesma negacao uniforme.
        raise exception 'forbidden' using errcode = '42501';
    end;
    select * into episode from public.nfc_security_blocks b where b.id = next_id;
    outcome := 'COMMITTED';
  end if;
  -- Nenhum estado ou configuracao e alterado. Motivo nao e devolvido.
  return jsonb_build_object('outcome', outcome,
    'block', jsonb_build_object('id', episode.id, 'organizationId', episode.organization_id, 'targetType', episode.target_type,
      'released', episode.released_at is not null, 'affectedPlatesAtApply', episode.affected_plates_at_apply));
end $$;
reset role;
revoke create on schema nfc_private from nfc_lifecycle_owner;
revoke nfc_lifecycle_owner from postgres;

commit;
