-- V1 NFC, incremento 7: resolver publico NFC/QR (rota /p/[code]) com identidade de banco dedicada (P4/H2).
-- O visitante nao recebe acesso ao banco: o servidor Next.js conecta como nfc_resolver_executor, que so
-- executa nfc_private.resolve_plate(text). O corpo (nfc_resolver_owner) le somente colunas e linhas
-- necessarias e devolve apenas a decisao ({"kind":"REDIRECT","url"} ou {"kind":"UNAVAILABLE"}).
-- Tambem: H8 (sufixos reservados no validador) e H7 (hosts publicos do resolver, tabela inicialmente vazia).
-- Sem senha nesta migration; sem dominio definitivo; sem menus, metricas ou eventos.
begin;

-- 1. H8: validador endurecido, substituido PELO dono (mantem ACL).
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
  -- H8 (incremento 7): dominios de topo reservados/nao publicos sao recusados como sufixo final;
  -- rotulos intermediarios com essas palavras (ex.: test.loja.com.br) continuam permitidos.
  if labels[array_length(labels, 1)] in ('test', 'example', 'alt', 'arpa') then return false; end if;
  foreach label in array labels loop
    if label !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' or label like 'xn--%'
       or label in ('localhost', 'local', 'internal', 'lan', 'home', 'corp', 'invalid', 'onion') then
      return false;
    end if;
  end loop;
  return true;
end $$;
reset role;

-- Compatibilidade: aborta a migration INTEIRA se alguma configuracao ou bloqueio de destino deixar de ser
-- valido com o novo contrato. Nenhum dado e normalizado ou corrigido silenciosamente.
do $$
declare invalid_configs bigint; invalid_blocks bigint;
begin
  select count(*) into invalid_configs from public.nfc_plate_configurations c where not nfc_private.is_https_destination(c.destination_url);
  select count(*) into invalid_blocks from public.nfc_security_blocks b
    where b.target_type = 'DESTINATION' and not nfc_private.is_https_destination(b.destination_url);
  if invalid_configs > 0 or invalid_blocks > 0 then
    raise exception 'H8: % configuracao(oes) e % bloqueio(s) de destino deixariam de ser validos; migration abortada sem alteracoes',
      invalid_configs, invalid_blocks using errcode = '23514', hint = 'Revise esses registros com aprovacao explicita antes de reaplicar.';
  end if;
end $$;

-- 2. H7: hosts publicos do resolver. Privada (fora da API), INICIALMENTE VAZIA, sem interface; alteracoes
-- somente por migration ou operacao administrativa expressamente autorizada. Host canonico exato.
create table nfc_private.public_hosts (
  host text primary key,
  created_at timestamptz not null default now(),
  constraint public_hosts_host_check check (char_length(host) <= 253
    and host ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')
);
alter table nfc_private.public_hosts enable row level security;
revoke all on table nfc_private.public_hosts from public, anon, authenticated, service_role;

-- Destino aponta EXATAMENTE para um host publico configurado? (sem DNS; subdominios nao sao inferidos).
create function nfc_private.is_public_host_destination(destination text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from nfc_private.public_hosts h
    where h.host = substring(destination from '^https://([a-z0-9.-]+)/'))
$$;
revoke all on function nfc_private.is_public_host_destination(text) from public, anon, authenticated, service_role;

-- 3. Papeis do resolver.
create role nfc_resolver_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
-- Executor: LOGIN SEM SENHA aqui (inutilizavel ate uma operacao local/autorizada definir a senha).
create role nfc_resolver_executor login noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication connection limit 5;
-- H6: limites e somente leitura definidos no proprio papel (valem tambem atras do pooler em modo transacao).
alter role nfc_resolver_executor set statement_timeout = '1s';
alter role nfc_resolver_executor set idle_in_transaction_session_timeout = '5s';
alter role nfc_resolver_executor set default_transaction_read_only = on;

grant usage on schema nfc_private to nfc_resolver_owner, nfc_resolver_executor;
grant usage on schema public to nfc_resolver_owner;

-- Hosts publicos: leitura pelos tres donos que aplicam a regra.
grant select (host) on nfc_private.public_hosts to nfc_configuration_owner, nfc_lifecycle_owner, nfc_resolver_owner;
create policy public_hosts_select_owners on nfc_private.public_hosts for select
  to nfc_configuration_owner, nfc_lifecycle_owner, nfc_resolver_owner using (true);
grant execute on function nfc_private.is_public_host_destination(text) to nfc_configuration_owner, nfc_lifecycle_owner, nfc_resolver_owner;

-- Dono do resolver: SOMENTE as colunas necessarias e SOMENTE as linhas resolviveis (sem historico):
-- placas, configuracao VIGENTE de placa ACTIVE e bloqueios ABERTOS. Sem motivos, autores, chaves ou datas.
grant select (id, organization_id, public_code, status, current_configuration_id, configuration_revision)
  on public.nfc_plates to nfc_resolver_owner;
grant select (id, organization_id, plate_id, revision, mode, destination_url) on public.nfc_plate_configurations to nfc_resolver_owner;
grant select (organization_id, target_type, plate_id, destination_url, released_at) on public.nfc_security_blocks to nfc_resolver_owner;
create policy nfc_plates_resolver_owner_select on public.nfc_plates for select to nfc_resolver_owner using (status = 'ACTIVE');
create policy nfc_plate_configurations_resolver_owner_select on public.nfc_plate_configurations for select to nfc_resolver_owner
  using (exists (select 1 from public.nfc_plates p where p.organization_id = nfc_plate_configurations.organization_id
    and p.id = nfc_plate_configurations.plate_id and p.current_configuration_id = nfc_plate_configurations.id
    and p.configuration_revision = nfc_plate_configurations.revision and p.status = 'ACTIVE'));
create policy nfc_security_blocks_resolver_owner_select on public.nfc_security_blocks for select to nfc_resolver_owner
  using (released_at is null);

-- 4. Funcoes substituidas pelos proprios donos (H7 na publicacao e na ativacao).
set local role nfc_configuration_owner;
grant execute on function nfc_private.is_https_destination(text) to nfc_resolver_owner;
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
  -- H7 (incremento 7): destino no host publico do resolver e recusado como destino invalido.
  if not nfc_private.is_https_destination(destination_url) or nfc_private.is_public_host_destination(destination_url) then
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
    if config.id is null or config.mode <> 'DIRECT' or not nfc_private.is_https_destination(config.destination_url)
       or nfc_private.is_public_host_destination(config.destination_url) then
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
reset role;
revoke create on schema nfc_private from nfc_lifecycle_owner;
revoke nfc_lifecycle_owner from postgres;

-- 5. Resolver: STABLE (uma unica visao consistente do banco), DEFINER do dono do resolver, search_path fixo.
-- Mesmas condicoes de plate_has_open_block/destination_has_open_block (pgTAP compara as decisoes).
grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
alter default privileges revoke execute on functions from public;
create function nfc_private.resolve_plate(code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  unavailable constant jsonb := jsonb_build_object('kind', 'UNAVAILABLE');
  found_plate uuid; plate_organization uuid; plate_status text; config_id uuid; config_revision bigint;
  config_mode text; destination text;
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
  select c.mode, c.destination_url into config_mode, destination from public.nfc_plate_configurations c
    where c.id = config_id and c.organization_id = plate_organization and c.plate_id = found_plate
      and c.revision = config_revision;
  if config_mode is null then return unavailable; end if;
  -- H9: somente DIRECT encaminha; modos futuros (ex.: MENU) devolverao outro kind quando existirem.
  if config_mode <> 'DIRECT' then return unavailable; end if;
  if not nfc_private.is_https_destination(destination) or nfc_private.is_public_host_destination(destination) then
    return unavailable;
  end if;
  if exists (select 1 from public.nfc_security_blocks b where b.organization_id = plate_organization
             and b.target_type = 'DESTINATION' and b.destination_url = destination and b.released_at is null) then
    return unavailable;
  end if;
  return jsonb_build_object('kind', 'REDIRECT', 'url', destination);
end $$;
revoke all on function nfc_private.resolve_plate(text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.resolve_plate(text) to nfc_resolver_executor;
reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

commit;
