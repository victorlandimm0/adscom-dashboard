-- V1 NFC, incremento 6: bloqueio de SEGURANCA de DESTINOS especificos dentro da organizacao (ADMIN_ADSCOM).
-- F1 identidade = URL canonica (comparacao exata); F2 extensao aditiva de nfc_security_blocks e RPCs
-- proprias; F3 validador endurecido; F5 publicacao recusa destino bloqueado (PT423); F6 contagem de
-- placas afetadas gravada na aplicacao; F8 dono nfc_lifecycle_owner. Sem bloqueio por dominio,
-- sem resolver publico. Bloquear/desbloquear nunca altera estado nem reescreve configuracoes.
begin;

-- 1. F3: validador endurecido, substituido PELO dono (mantem ACL). Execucao concedida ao postgres
-- (validador puro e imutavel) para a verificacao abaixo e para testes locais.
grant create on schema nfc_private to nfc_configuration_owner;
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
create or replace function nfc_private.is_https_destination(candidate text) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  host text;
  labels text[];
  label text;
begin
  if candidate is null or octet_length(candidate) > 2048 or candidate !~ '^https://[a-z0-9.-]+/' then return false; end if;
  if candidate ~ '[^\x21-\x7E]' or candidate ~ '[\\#]'
     or candidate ~ '%(?![0-9A-F]{2})' or candidate ~* '%(0[0-9a-f]|1[0-9a-f]|7f|25|2f|5c)'
     or candidate ~ '/\.\.?(/|\?|$)'
     -- F3 (incremento 6): caractere nao reservado codificado (ALPHA, DIGIT, - . _ ~) e equivalente
     -- ao literal (RFC 3986); recusado para que a URL canonica seja a unica identidade do destino.
     or candidate ~ '%(3[0-9]|4[1-9A-F]|5[0-9A]|6[1-9A-F]|7[0-9A]|2D|2E|5F|7E)' then
    return false;
  end if;
  host := substring(candidate from '^https://([a-z0-9.-]+)/');
  if host is null or char_length(host) > 253 then return false; end if;
  labels := string_to_array(host, '.');
  if coalesce(array_length(labels, 1), 0) < 2 or labels[array_length(labels, 1)] !~ '^[a-z]{2,63}$' then return false; end if;
  foreach label in array labels loop
    if label !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' or label like 'xn--%'
       or label in ('localhost', 'local', 'internal', 'lan', 'home', 'corp', 'invalid', 'onion') then
      return false;
    end if;
  end loop;
  return true;
end $$;
grant execute on function nfc_private.is_https_destination(text) to postgres;
reset role;

-- Compatibilidade: aborta a migration INTEIRA (nada e alterado) se alguma configuracao existente
-- deixar de ser valida. Nenhum dado e normalizado ou corrigido silenciosamente.
do $$
declare invalid bigint;
begin
  select count(*) into invalid from public.nfc_plate_configurations c where not nfc_private.is_https_destination(c.destination_url);
  if invalid > 0 then
    raise exception 'F3: % configuracao(oes) existente(s) deixariam de ser validas com o novo contrato de URL; migration abortada sem alteracoes', invalid
      using errcode = '23514', hint = 'Revise essas configuracoes com aprovacao explicita antes de reaplicar.';
  end if;
end $$;

-- 2. Extensao aditiva dos episodios: alvo DESTINATION com URL canonica e contagem de impacto.
alter table public.nfc_security_blocks
  add column destination_url text,
  add column affected_plates_at_apply integer,
  drop constraint nfc_security_blocks_target_check,
  add constraint nfc_security_blocks_target_check check (
    (target_type = 'PLATE' and plate_id is not null and destination_url is null and affected_plates_at_apply is null)
    or (target_type = 'DESTINATION' and plate_id is null and destination_url is not null
        and affected_plates_at_apply is not null and affected_plates_at_apply >= 0)),
  -- Barreira estrutural (mesma da tabela de configuracoes); validacao completa no corpo da RPC.
  add constraint nfc_security_blocks_destination_check check (destination_url is null or (
    char_length(destination_url) between 12 and 2048 and destination_url ~ '^https://[a-z0-9.-]+/'
    and destination_url !~ '[[:space:][:cntrl:]\\#]')),
  -- Destino nao tem placa: a organizacao precisa de FK propria.
  add constraint nfc_security_blocks_organization_fkey
    foreign key (organization_id) references public.organizations(id) on delete restrict on update no action not deferrable;
-- No maximo UM bloqueio aberto por organizacao e URL canonica.
create unique index nfc_security_blocks_open_destination_key on public.nfc_security_blocks (organization_id, destination_url)
  where released_at is null and target_type = 'DESTINATION';

-- Guarda de imutabilidade: agora tambem protege destination_url e affected_plates_at_apply.
create or replace function nfc_private.guard_security_block() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'security block episodes cannot be deleted' using errcode = '23514';
  end if;
  if old.released_at is not null or new.released_at is null
     or (new.id, new.organization_id, new.target_type, new.plate_id, new.applied_reason, new.applied_at,
         new.applied_by, new.apply_idempotency_key, new.apply_request_hash, new.destination_url, new.affected_plates_at_apply)
        is distinct from
        (old.id, old.organization_id, old.target_type, old.plate_id, old.applied_reason, old.applied_at,
         old.applied_by, old.apply_idempotency_key, old.apply_request_hash, old.destination_url, old.affected_plates_at_apply) then
    raise exception 'security block episode is immutable' using errcode = '23514';
  end if;
  return new;
end $$;

-- 3. F5: leitura MINIMA para o dono de configuracao: somente colunas necessarias para saber se
-- ha bloqueio aberto (sem motivo, autoria, datas ou chaves), na organizacao que o chamador gerencia.
grant select (organization_id, target_type, destination_url, released_at) on public.nfc_security_blocks to nfc_configuration_owner;
create policy nfc_security_blocks_configuration_owner_select on public.nfc_security_blocks
  for select to nfc_configuration_owner
  using (target_type = 'DESTINATION' and nfc_private.can_manage(organization_id));

set local role nfc_configuration_owner;
-- Fail-closed: fora de contexto autorizado para a organizacao recusa (42501), nunca "sem bloqueio".
create function nfc_private.configuration_destination_blocked(target_organization uuid, destination text) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
begin
  if target_organization is null or destination is null or not nfc_private.can_manage(target_organization) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return exists (select 1 from public.nfc_security_blocks b
    where b.organization_id = target_organization and b.target_type = 'DESTINATION'
      and b.destination_url = destination and b.released_at is null);
end $$;
revoke all on function nfc_private.configuration_destination_blocked(uuid, text) from public, anon, authenticated, service_role;
create or replace function nfc_private.configure_plate_direct(
  target_plate uuid, base_revision bigint, idempotency_key text, destination_url text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  previous public.nfc_plate_configurations%rowtype;
  current_config public.nfc_plate_configurations%rowtype;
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
  if not nfc_private.is_https_destination(destination_url) then
    raise exception 'invalid destination' using errcode = '22023';
  end if;
  -- Campos sem quebra de linha (validados acima), unidos por LF: serializacao inequivoca.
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
    -- Replay (acima) devolve o resultado original e nao publica nada novo.
    if nfc_private.configuration_destination_blocked(plate.organization_id, destination_url) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    if plate.configuration_revision <> base_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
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
      'mode', current_config.mode, 'destinationUrl', current_config.destination_url));
end $$;
reset role;
revoke create on schema nfc_private from nfc_configuration_owner;
revoke nfc_configuration_owner from postgres;

-- 4. Rotinas do dono do ciclo de vida.
grant insert (destination_url, affected_plates_at_apply) on public.nfc_security_blocks to nfc_lifecycle_owner;
drop policy nfc_security_blocks_lifecycle_owner_insert on public.nfc_security_blocks;
create policy nfc_security_blocks_lifecycle_owner_insert on public.nfc_security_blocks
  for insert to nfc_lifecycle_owner
  with check (nfc_private.is_global_admin() and applied_by = (select nfc_private.request_uid()) and released_at is null);

grant create on schema nfc_private to nfc_lifecycle_owner;
grant nfc_lifecycle_owner to postgres with inherit false, set true;
set local role nfc_lifecycle_owner;

-- Contrato de referencia para o futuro resolver: fail-closed fora de contexto ADMIN.
create function nfc_private.destination_has_open_block(target_organization uuid, destination text) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
begin
  if target_organization is null or destination is null or not nfc_private.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return exists (select 1 from public.nfc_security_blocks b
    where b.organization_id = target_organization and b.target_type = 'DESTINATION'
      and b.destination_url = destination and b.released_at is null);
end $$;

-- Codigos: 42501 negado (inclui organizacao inexistente), 22023 invalido (URL fora do contrato ou
-- motivo), 23505 chave reutilizada com outros parametros/operacao, PT409 destino ja bloqueado ou
-- episodio esperado desatualizado, 55000 isolamento. Nao trava placas: conflitos com publicacao e
-- ativacao sao resolvidos pelo SERIALIZABLE (a ordem de confirmacao no banco decide).
create function nfc_private.block_destination(target_organization uuid, destination text, idempotency_key text, reason text)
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
    -- F6: placas DA ORGANIZACAO cujo destino vigente e exatamente esta URL, neste instante.
    select count(*) into affected from public.nfc_plates p
      join public.nfc_plate_configurations c
        on c.organization_id = p.organization_id and c.plate_id = p.id and c.id = p.current_configuration_id
      where p.organization_id = target_organization and c.destination_url = destination;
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

create function nfc_private.unblock_destination(target_organization uuid, expected_block uuid, idempotency_key text, reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  episode public.nfc_security_blocks%rowtype;
  normalized text;
  digest text;
  outcome text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if not nfc_private.is_global_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  normalized := nfc_private.normalize_block_reason(reason);
  if target_organization is null or expected_block is null or idempotency_key is null
     or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' or not nfc_private.is_valid_block_reason(normalized) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-destination-unblock-v1', uid::text, target_organization::text,
    'UNBLOCK_DESTINATION', expected_block::text, normalized, idempotency_key), 'UTF8')), 'hex');

  select * into episode from public.nfc_security_blocks b where b.release_idempotency_key = unblock_destination.idempotency_key;
  if episode.id is not null then
    if episode.release_request_hash <> digest or episode.released_by <> uid or episode.id <> expected_block
       or episode.organization_id <> target_organization or episode.target_type <> 'DESTINATION' then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if exists (select 1 from public.nfc_security_blocks b where b.apply_idempotency_key = unblock_destination.idempotency_key) then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    -- Exige o episodio EXATO revisado, aberto, de destino e da mesma organizacao.
    update public.nfc_security_blocks b
      set released_reason = normalized, released_at = now(), released_by = uid,
          release_idempotency_key = unblock_destination.idempotency_key, release_request_hash = digest
      where b.id = expected_block and b.organization_id = target_organization and b.target_type = 'DESTINATION'
        and b.released_at is null
      returning * into episode;
    if episode.id is null then raise exception 'stale security block' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  return jsonb_build_object('outcome', outcome,
    'block', jsonb_build_object('id', episode.id, 'organizationId', episode.organization_id, 'targetType', episode.target_type,
      'released', episode.released_at is not null, 'affectedPlatesAtApply', episode.affected_plates_at_apply));
end $$;

-- Ativacao/reativacao: assinatura e contratos preservados; acrescenta bloqueio de destino (PT423).
create or replace function nfc_private.activate_plate(
  target_plate uuid, expected_status text, base_configuration_revision bigint, idempotency_key text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  config public.nfc_plate_configurations%rowtype;
  transition public.nfc_plate_status_transitions%rowtype;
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
    if config.id is null or config.mode <> 'DIRECT' or not nfc_private.is_https_destination(config.destination_url) then
      raise exception 'usable configuration required' using errcode = 'PT422';
    end if;
    -- Bloqueio de seguranca do DESTINO vigente na organizacao (incremento 6) tambem impede.
    if nfc_private.destination_has_open_block(plate.organization_id, config.destination_url) then
      raise exception 'destination blocked' using errcode = 'PT423';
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

revoke all on function nfc_private.destination_has_open_block(uuid, text), nfc_private.block_destination(uuid, text, text, text),
  nfc_private.unblock_destination(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.block_destination(uuid, text, text, text),
  nfc_private.unblock_destination(uuid, uuid, text, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_lifecycle_owner;
revoke nfc_lifecycle_owner from postgres;

-- 5. Wrappers expostos: INVOKER, sem logica propria, isolamento serializable.
create function public.nfc_block_destination(organization_id uuid, destination_url text, idempotency_key text, reason text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.block_destination($1, $2, $3, $4) $$;
create function public.nfc_unblock_destination(organization_id uuid, expected_block_id uuid, idempotency_key text, reason text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.unblock_destination($1, $2, $3, $4) $$;
revoke all on function public.nfc_block_destination(uuid, text, text, text), public.nfc_unblock_destination(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.nfc_block_destination(uuid, text, text, text), public.nfc_unblock_destination(uuid, uuid, text, text) to authenticated;

commit;
