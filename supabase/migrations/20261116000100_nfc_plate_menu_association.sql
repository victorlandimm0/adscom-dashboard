-- V1 NFC, incremento 08B: associacao entre placas e menus (modo MENU na configuracao imutavel da placa).
-- N1 (opcao A): ate o 08C, MENU e somente ADMINISTRATIVO - configurado apenas por ADMIN em placa PREPARED/INACTIVE;
-- ativacao/reativacao de placa em MENU continua recusada (activate_plate ja exige DIRECT, PT422) e uma barreira no
-- banco impede qualquer combinacao ACTIVE + MENU. O resolver NAO muda: MENU continua indisponivel publicamente.
-- N3: scope_revision monotonica no menu, publicacao confirma o alcance (PT409 se desatualizado).
-- N4: desassociar = reconfigurar para DIRECT. N5: associacao pelo nfc_configuration_owner com grants minimos em
-- nfc_menus; nfc_menu_owner continua sem acesso a placas. Configuracoes DIRECT mantem a assinatura de idempotencia v1.
begin;

-- 1. Configuracao imutavel: modo MENU aditivo, exclusivo com DIRECT, menu da MESMA empresa (FK composta).
alter table public.nfc_plate_configurations
  add column menu_id uuid,
  alter column destination_url drop not null,
  drop constraint nfc_plate_configurations_mode_check,
  add constraint nfc_plate_configurations_mode_check check (mode in ('DIRECT', 'MENU')),
  drop constraint nfc_plate_configurations_destination_check,
  add constraint nfc_plate_configurations_destination_check check (destination_url is null or (
    char_length(destination_url) between 12 and 2048
    and destination_url ~ '^https://[a-z0-9.-]+/'
    and destination_url !~ '[[:space:][:cntrl:]\\#]')),
  add constraint nfc_plate_configurations_mode_target_check check (
    (mode = 'DIRECT' and destination_url is not null and menu_id is null)
    or (mode = 'MENU' and menu_id is not null and destination_url is null)),
  add constraint nfc_plate_configurations_menu_fkey foreign key (organization_id, menu_id)
    references public.nfc_menus(organization_id, id) match simple on delete restrict on update no action not deferrable;
create index nfc_plate_configurations_menu_idx on public.nfc_plate_configurations (organization_id, menu_id)
  where menu_id is not null;

-- 2. Alcance do menu (N3): incrementada a cada associacao/desassociacao/troca, na transacao da nova configuracao.
alter table public.nfc_menus
  add column scope_revision bigint not null default 0,
  add constraint nfc_menus_scope_revision_check check (scope_revision between 0 and 9007199254740991);
-- Alcance confirmado por cada publicacao (auditoria).
alter table public.nfc_menu_publications
  add column scope_revision bigint not null default 0,
  add constraint nfc_menu_publications_scope_revision_check check (scope_revision between 0 and 9007199254740991);

-- Revisoes do menu nunca regridem (inclui o alcance).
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
     or new.scope_revision < old.scope_revision then
    raise exception 'immutable menu identity' using errcode = '23514';
  end if;
  return new;
end $$;

-- 3. N1 no banco (defesa em profundidade): nenhuma placa ACTIVE com configuracao vigente em MENU ate o 08C,
-- por qualquer caminho que altere estado ou ponteiro (ativacao, reativacao, nova configuracao ou DML direto).
-- INVOKER e falha fechada: configuracao vigente invisivel ao papel que altera a placa tambem e recusada.
-- Limite: o proprietario das tabelas (postgres) pode desabilitar o trigger; isso nao e fluxo normal.
create function nfc_private.guard_plate_menu_not_public() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  current_mode text;
begin
  if new.status = 'ACTIVE' and new.current_configuration_id is not null then
    select c.mode into current_mode from public.nfc_plate_configurations c
      where c.id = new.current_configuration_id and c.organization_id = new.organization_id and c.plate_id = new.id;
    if current_mode is null or current_mode <> 'DIRECT' then
      raise exception 'menu mode not publicly available' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger nfc_plates_menu_not_public
  before update of status, current_configuration_id on public.nfc_plates
  for each row execute function nfc_private.guard_plate_menu_not_public();
revoke all on function nfc_private.guard_plate_menu_not_public(), nfc_private.guard_menu()
  from public, anon, authenticated, service_role;

-- 4. Grants minimos do dono de configuracao em nfc_menus (N5): ler identidade/publicacao/alcance e
-- incrementar SOMENTE scope_revision, nas organizacoes que o chamador pode gerir.
grant select (id, organization_id, current_publication_id, publication_revision, scope_revision)
  on public.nfc_menus to nfc_configuration_owner;
grant update (scope_revision) on public.nfc_menus to nfc_configuration_owner;
grant insert (menu_id) on public.nfc_plate_configurations to nfc_configuration_owner;
-- O PostgreSQL reavalia os CHECKs da linha (que usam is_menu_text) ao alterar scope_revision e exige EXECUTE do
-- papel que altera. Funcao pura e imutavel, sem acesso a dados.
grant execute on function nfc_private.is_menu_text(text, integer) to nfc_configuration_owner;
create policy nfc_menus_configuration_owner_select on public.nfc_menus for select to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menus_configuration_owner_update_scope on public.nfc_menus for update to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id)) with check (nfc_private.can_manage(organization_id));
-- Publicacoes guardam o alcance confirmado.
grant insert (scope_revision) on public.nfc_menu_publications to nfc_menu_owner;

-- 5. Corpos do dono de configuracao. Ordem de travas: PLACA -> MENUS (por id crescente).
grant create on schema nfc_private to nfc_configuration_owner;
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;

-- DIRECT: mesmo contrato e mesma assinatura de idempotencia (v1). Novo: ao sair de MENU (desassociacao, N4),
-- incrementa o alcance do menu anterior na mesma transacao.
create or replace function nfc_private.configure_plate_direct(
  target_plate uuid, base_revision bigint, idempotency_key text, destination_url text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  previous public.nfc_plate_configurations%rowtype;
  current_config public.nfc_plate_configurations%rowtype;
  previous_menu uuid;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_plate is null or base_revision is null or base_revision not between 0 and 9007199254740990
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- RLS do dono tecnico so retorna placas de organizacoes que o chamador pode gerir.
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- CLIENTE altera somente placa ACTIVE da propria organizacao; ADMIN em qualquer estado.
  if not nfc_private.is_global_admin() and plate.status <> 'ACTIVE' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- H7 (incremento 7): destino no host publico do resolver e recusado como destino invalido.
  if not nfc_private.is_https_destination(destination_url) or nfc_private.is_public_host_destination(destination_url) then
    raise exception 'invalid destination' using errcode = '22023';
  end if;
  -- Campos sem quebra de linha (validados acima), unidos por LF: serializacao inequivoca (v1 preservada).
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-configuration-v1', uid::text,
    plate.organization_id::text, plate.id::text, base_revision::text, idempotency_key, 'DIRECT', destination_url), 'UTF8')), 'hex');

  select * into previous from public.nfc_plate_configurations c where c.idempotency_key = configure_plate_direct.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- F5 (incremento 6): destino com bloqueio de seguranca vigente na organizacao nao e publicado.
    if nfc_private.configuration_destination_blocked(plate.organization_id, destination_url) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    if plate.configuration_revision <> base_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
    end if;
    -- 08B (N4): saindo de MENU, o menu anterior perde esta placa do alcance (trava placa -> menu).
    select c.menu_id into previous_menu from public.nfc_plate_configurations c
      where c.id = plate.current_configuration_id and c.organization_id = plate.organization_id and c.plate_id = plate.id;
    if previous_menu is not null then
      perform 1 from public.nfc_menus m where m.id = previous_menu and m.organization_id = plate.organization_id for update;
      update public.nfc_menus m set scope_revision = m.scope_revision + 1
        where m.id = previous_menu and m.organization_id = plate.organization_id;
      if not found then raise exception 'inconsistent menu scope' using errcode = '23514'; end if;
    end if;
    insert into public.nfc_plate_configurations(id, organization_id, plate_id, revision, mode, destination_url,
      location_id, idempotency_key, request_hash, created_by)
    values (next_id, plate.organization_id, plate.id, base_revision + 1, 'DIRECT', destination_url,
      plate.location_id, idempotency_key, digest, uid);
    update public.nfc_plates p set configuration_revision = base_revision + 1, current_configuration_id = next_id
      where p.id = plate.id and p.configuration_revision = base_revision
        and p.current_configuration_id is not distinct from plate.current_configuration_id;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  -- Retorna a referencia ATUAL (um replay nunca reativa revisao antiga).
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

-- MENU (N1/N2/N8): somente ADMIN, placa PREPARED/INACTIVE, menu da mesma empresa ja publicado.
-- Associar ou trocar incrementa o alcance dos menus envolvidos; mesmo menu nao altera o alcance.
create function nfc_private.configure_plate_menu(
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
  -- N1: modo MENU e administrativo ate o 08C.
  if not nfc_private.is_global_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-menu-configuration-v1', uid::text,
    plate.organization_id::text, plate.id::text, base_revision::text, idempotency_key, 'MENU', target_menu::text), 'UTF8')), 'hex');

  select * into previous from public.nfc_plate_configurations c where c.idempotency_key = configure_plate_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if plate.status not in ('PREPARED', 'INACTIVE') then
      raise exception 'menu mode unavailable for active plate' using errcode = 'PT422';
    end if;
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
    -- Menu inexistente ou de outra empresa: negacao uniforme (nao revela existencia).
    if menu_published is null then raise exception 'forbidden' using errcode = '42501'; end if;
    if not menu_published then raise exception 'menu not published' using errcode = 'PT422'; end if;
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
revoke all on function nfc_private.configure_plate_menu(uuid, bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.configure_plate_menu(uuid, bigint, uuid, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_configuration_owner;
revoke nfc_configuration_owner from postgres;

create function public.nfc_configure_plate_menu(plate_id uuid, base_revision bigint, menu_id uuid, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.configure_plate_menu($1, $2, $3, $4) $$;
revoke all on function public.nfc_configure_plate_menu(uuid, bigint, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_configure_plate_menu(uuid, bigint, uuid, text) to authenticated;

-- 6. Publicacao confirma o alcance (N3): nova assinatura com base_scope_revision; a do 08A (somente local,
-- nunca aplicada no remoto) e removida. Assinatura de idempotencia v2 inclui o alcance.
drop function public.nfc_publish_menu(uuid, bigint, bigint, text);
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
drop function nfc_private.publish_menu(uuid, bigint, bigint, text);
create function nfc_private.publish_menu(target_menu uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, idempotency_key text)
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
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_draft_revision is null or base_draft_revision not between 1 and 9007199254740991
     or base_publication_revision is null or base_publication_revision not between 0 and 9007199254740990
     or base_scope_revision is null or base_scope_revision not between 0 and 9007199254740991
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- A publicacao trava somente o menu (nunca placas): sem ciclo com a ordem placa -> menu.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-publish-v2', uid::text, menu.organization_id::text,
    menu.id::text, base_draft_revision::text, base_publication_revision::text, base_scope_revision::text, idempotency_key),
    'UTF8')), 'hex');

  select * into previous from public.nfc_menu_publications p where p.idempotency_key = publish_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.menu_id <> menu.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- Rascunho, publicacao vigente e ALCANCE (todas as placas associadas) precisam ser os revisados.
    if menu.draft_revision <> base_draft_revision or menu.publication_revision <> base_publication_revision
       or menu.scope_revision <> base_scope_revision then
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
    if exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id and b.visible
           and nfc_private.configuration_destination_blocked(menu.organization_id, b.destination_url)) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    insert into public.nfc_menu_publications(id, organization_id, menu_id, revision, draft_revision, display_name,
      description, theme, button_count, draft_updated_at, draft_updated_by, scope_revision, idempotency_key, request_hash, created_by)
    values (next_id, menu.organization_id, menu.id, base_publication_revision + 1, menu.draft_revision, menu.display_name,
      menu.description, menu.theme, total, menu.draft_updated_at, menu.draft_updated_by, menu.scope_revision,
      idempotency_key, digest, uid);
    insert into public.nfc_menu_publication_buttons(organization_id, publication_id, position, button_type, title,
      destination_url, visible)
    select b.organization_id, next_id, b.position, b.button_type, b.title, b.destination_url, b.visible
      from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    -- updated_* registram a ultima alteracao do menu (rascunho OU ponteiro); a policy exige o autor atual.
    -- draft_updated_* NAO mudam: a autoria do rascunho e preservada e copiada para a publicacao.
    update public.nfc_menus m set current_publication_id = next_id, publication_revision = base_publication_revision + 1,
      updated_at = now(), updated_by = uid
      where m.id = menu.id and m.publication_revision = base_publication_revision and m.draft_revision = base_draft_revision
        and m.scope_revision = base_scope_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  select * into current_publication from public.nfc_menu_publications p where p.id = menu.current_publication_id;
  return jsonb_build_object('outcome', outcome, 'publicationId', coalesce(previous.id, next_id),
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id,
      'scopeRevision', menu.scope_revision),
    'current', jsonb_build_object('id', current_publication.id, 'revision', current_publication.revision,
      'draftRevision', current_publication.draft_revision, 'scopeRevision', current_publication.scope_revision));
end $$;
revoke all on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

create function public.nfc_publish_menu(menu_id uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_menu($1, $2, $3, $4, $5) $$;
revoke all on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, text) to authenticated;

commit;
