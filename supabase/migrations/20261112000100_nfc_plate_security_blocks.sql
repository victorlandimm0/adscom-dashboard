-- V1 NFC, incremento 5: bloqueio e desbloqueio de SEGURANCA de placas (somente ADMIN_ADSCOM).
-- Bloqueio e independente do estado operacional: bloquear nao muda o estado, desbloquear nao
-- ativa nem reativa, placa bloqueada nao pode ser ativada/reativada (Q3/Q3.2, contratos §7/§8).
-- Modelo de episodios (E2): dados da aplicacao imutaveis; encerramento gravado uma unica vez.
-- Fora deste incremento: bloqueio de DESTINO (pendente), resolver publico, desativacao, menus, metricas.
begin;

-- 1. Normalizacao e validacao deterministicas do motivo (E4/E6), espelhadas em
-- src/lib/nfc/plate-blocks.ts. Normalizar: NFC; cada sequencia de espacos Unicode (inclui
-- tab/CR/LF/NBSP) vira UM espaco; remover espacos nas extremidades. Nada mais e alterado.
-- Valido: 10 a 500 caracteres apos normalizar, em NFC, sem controles, sem caracteres de
-- formatacao invisiveis/bidirecionais e ja na forma normalizada (motivo nunca e "consertado").
create function nfc_private.normalize_block_reason(reason text) returns text
language sql immutable security invoker set search_path = '' as $$
  select btrim(regexp_replace(normalize(reason, NFC),
    '[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+', ' ', 'g'), ' ')
$$;
create function nfc_private.is_valid_block_reason(reason text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select reason is not null and char_length(reason) between 10 and 500 and reason is nfc normalized
    and reason !~ '^ | $|  |[\x01-\x1F\x7F-\x9F\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u2066-\u2069\u3000\uFEFF]'
$$;

-- 2. Episodios de bloqueio. target_type permite estender a DESTINATION sem nova tabela.
create table public.nfc_security_blocks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  target_type text not null,
  plate_id uuid,
  applied_reason text not null,
  applied_at timestamptz not null default now(),
  -- Autoria minima sem FK (sobrevive a exclusao do usuario Auth), como nas demais tabelas NFC.
  applied_by uuid not null,
  apply_idempotency_key text not null,
  apply_request_hash text not null,
  released_reason text,
  released_at timestamptz,
  released_by uuid,
  release_idempotency_key text,
  release_request_hash text,
  -- Somente bloqueio de placa neste incremento; DESTINATION entrara por alteracao aditiva.
  constraint nfc_security_blocks_target_check check (target_type = 'PLATE' and plate_id is not null),
  -- Mesmo contrato de nfc_private.is_valid_block_reason, inline (sem chamada de funcao privada).
  constraint nfc_security_blocks_applied_reason_check check (
    char_length(applied_reason) between 10 and 500 and applied_reason is nfc normalized
    and applied_reason !~ '^ | $|  |[\x01-\x1F\x7F-\x9F\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u2066-\u2069\u3000\uFEFF]'),
  constraint nfc_security_blocks_released_reason_check check (released_reason is null or (
    char_length(released_reason) between 10 and 500 and released_reason is nfc normalized
    and released_reason !~ '^ | $|  |[\x01-\x1F\x7F-\x9F\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u2066-\u2069\u3000\uFEFF]')),
  constraint nfc_security_blocks_apply_key_check check (apply_idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_security_blocks_release_key_check check (release_idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_security_blocks_apply_hash_check check (apply_request_hash ~ '^[0-9a-f]{64}$'),
  constraint nfc_security_blocks_release_hash_check check (release_request_hash ~ '^[0-9a-f]{64}$'),
  -- Encerramento completo e atomico: os cinco campos juntos ou nenhum.
  constraint nfc_security_blocks_release_complete_check check (
    num_nulls(released_reason, released_at, released_by, release_idempotency_key, release_request_hash) in (0, 5)),
  constraint nfc_security_blocks_release_after_apply_check check (released_at is null or released_at >= applied_at),
  constraint nfc_security_blocks_apply_key_key unique (apply_idempotency_key),
  constraint nfc_security_blocks_release_key_key unique (release_idempotency_key),
  -- Placa e organizacao do episodio coerentes (FK composta, P5).
  constraint nfc_security_blocks_plate_fkey
    foreign key (organization_id, plate_id) references public.nfc_plates(organization_id, id)
    on delete restrict on update no action not deferrable
);
-- No maximo UM bloqueio aberto por placa.
create unique index nfc_security_blocks_open_plate_key on public.nfc_security_blocks (organization_id, plate_id)
  where released_at is null and target_type = 'PLATE';

-- Aplicacao imutavel; encerramento gravado uma unica vez; sem exclusao (inclusive proprietario).
create function nfc_private.guard_security_block() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'security block episodes cannot be deleted' using errcode = '23514';
  end if;
  if old.released_at is not null or new.released_at is null
     or (new.id, new.organization_id, new.target_type, new.plate_id, new.applied_reason, new.applied_at,
         new.applied_by, new.apply_idempotency_key, new.apply_request_hash)
        is distinct from
        (old.id, old.organization_id, old.target_type, old.plate_id, old.applied_reason, old.applied_at,
         old.applied_by, old.apply_idempotency_key, old.apply_request_hash) then
    raise exception 'security block episode is immutable' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger nfc_security_blocks_guard
  before update or delete on public.nfc_security_blocks
  for each row execute function nfc_private.guard_security_block();

-- 3. Rotinas do dono do ciclo de vida (E3). Criadas e ajustadas PELO dono.
grant create on schema nfc_private to nfc_lifecycle_owner;
grant nfc_lifecycle_owner to postgres with inherit false, set true;
set local role nfc_lifecycle_owner;

-- Bloqueio vigente de placa. Fail-closed: fora de contexto ADMIN recusa (42501) em vez de
-- responder "sem bloqueio". O futuro resolver publico precisara de caminho proprio revisado
-- que preserve esta regra; esta funcao e o contrato de referencia.
create function nfc_private.plate_has_open_block(target_plate uuid) returns boolean
language plpgsql stable security invoker set search_path = '' as $$
begin
  if target_plate is null or not nfc_private.is_global_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return exists (select 1 from public.nfc_security_blocks b
    where b.target_type = 'PLATE' and b.plate_id = target_plate and b.released_at is null);
end $$;

-- Codigos: 42501 negado, 22023 invalido (inclui motivo), 23505 chave reutilizada com outros
-- parametros/operacao, PT409 bloqueio ja aberto ou episodio esperado desatualizado, 55000
-- isolamento insuficiente. Ordem de travamento: SEMPRE a linha da placa primeiro (igual a ativacao).
create function nfc_private.block_plate(target_plate uuid, idempotency_key text, reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
  episode public.nfc_security_blocks%rowtype;
  normalized text;
  digest text;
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
  if target_plate is null or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
     or not nfc_private.is_valid_block_reason(normalized) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Motivo normalizado sem LF: serializacao inequivoca por LF.
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-block-v1', uid::text, plate.organization_id::text,
    plate.id::text, 'BLOCK', normalized, idempotency_key), 'UTF8')), 'hex');

  select * into episode from public.nfc_security_blocks b where b.apply_idempotency_key = block_plate.idempotency_key;
  if episode.id is not null then
    if episode.apply_request_hash <> digest or episode.applied_by <> uid or episode.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if exists (select 1 from public.nfc_security_blocks b where b.release_idempotency_key = block_plate.idempotency_key) then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    if exists (select 1 from public.nfc_security_blocks b
               where b.target_type = 'PLATE' and b.plate_id = plate.id and b.released_at is null) then
      raise exception 'plate already blocked' using errcode = 'PT409';
    end if;
    begin
      insert into public.nfc_security_blocks(id, organization_id, target_type, plate_id, applied_reason, applied_by,
        apply_idempotency_key, apply_request_hash)
      values (next_id, plate.organization_id, 'PLATE', plate.id, normalized, uid, idempotency_key, digest);
    exception when unique_violation then
      -- Bloqueio aberto concorrente nao e conflito de chave: sinalizar como estado desatualizado.
      get stacked diagnostics violated = constraint_name;
      if violated = 'nfc_security_blocks_open_plate_key' then
        raise exception 'plate already blocked' using errcode = 'PT409';
      end if;
      raise;
    end;
    select * into episode from public.nfc_security_blocks b where b.id = next_id;
    outcome := 'COMMITTED';
  end if;
  -- O estado operacional nunca e alterado aqui. Motivo nao e devolvido (menor exposicao).
  return jsonb_build_object('outcome', outcome,
    'block', jsonb_build_object('id', episode.id, 'plateId', episode.plate_id, 'released', episode.released_at is not null),
    'plate', jsonb_build_object('id', plate.id, 'status', plate.status, 'lifecycleRevision', plate.lifecycle_revision));
end $$;

create function nfc_private.unblock_plate(target_plate uuid, expected_block uuid, idempotency_key text, reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  plate public.nfc_plates%rowtype;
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
  if target_plate is null or expected_block is null or idempotency_key is null
     or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' or not nfc_private.is_valid_block_reason(normalized) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-unblock-v1', uid::text, plate.organization_id::text,
    plate.id::text, 'UNBLOCK', expected_block::text, normalized, idempotency_key), 'UTF8')), 'hex');

  select * into episode from public.nfc_security_blocks b where b.release_idempotency_key = unblock_plate.idempotency_key;
  if episode.id is not null then
    if episode.release_request_hash <> digest or episode.released_by <> uid or episode.plate_id <> plate.id
       or episode.id <> expected_block then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if exists (select 1 from public.nfc_security_blocks b where b.apply_idempotency_key = unblock_plate.idempotency_key) then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    -- Exige o episodio EXATO revisado e ainda aberto, da mesma placa.
    update public.nfc_security_blocks b
      set released_reason = normalized, released_at = now(), released_by = uid,
          release_idempotency_key = unblock_plate.idempotency_key, release_request_hash = digest
      where b.id = expected_block and b.plate_id = plate.id and b.target_type = 'PLATE' and b.released_at is null
      returning * into episode;
    if episode.id is null then raise exception 'stale security block' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  -- Desbloquear nunca ativa nem reativa: o estado operacional nao e tocado.
  return jsonb_build_object('outcome', outcome,
    'block', jsonb_build_object('id', episode.id, 'plateId', episode.plate_id, 'released', episode.released_at is not null),
    'plate', jsonb_build_object('id', plate.id, 'status', plate.status, 'lifecycleRevision', plate.lifecycle_revision));
end $$;

-- 4. Ativacao/reativacao (incremento 4) com verificacao de bloqueio de placa na MESMA transacao.
-- Assinatura, codigos e demais contratos preservados; acrescenta PT423 (placa bloqueada, E5).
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
    -- BLOQUEIOS DE DESTINO NAO VERIFICADOS: o bloqueio organizacional de destino ainda nao existe.
    -- Dependencia obrigatoria: integrar aqui, nesta transacao, recusando destino vigente bloqueado.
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

revoke all on function nfc_private.plate_has_open_block(uuid), nfc_private.block_plate(uuid, text, text),
  nfc_private.unblock_plate(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.block_plate(uuid, text, text), nfc_private.unblock_plate(uuid, uuid, text, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_lifecycle_owner;
revoke nfc_lifecycle_owner from postgres;

-- Helpers de motivo (dono postgres): somente o dono do ciclo os executa.
revoke all on function nfc_private.normalize_block_reason(text), nfc_private.is_valid_block_reason(text),
  nfc_private.guard_security_block() from public, anon, authenticated, service_role;
grant execute on function nfc_private.normalize_block_reason(text), nfc_private.is_valid_block_reason(text) to nfc_lifecycle_owner;

-- 5. Wrappers expostos: INVOKER, sem logica propria, isolamento serializable.
create function public.nfc_block_plate(plate_id uuid, idempotency_key text, reason text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.block_plate($1, $2, $3) $$;
create function public.nfc_unblock_plate(plate_id uuid, expected_block_id uuid, idempotency_key text, reason text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.unblock_plate($1, $2, $3, $4) $$;
revoke all on function public.nfc_block_plate(uuid, text, text), public.nfc_unblock_plate(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.nfc_block_plate(uuid, text, text), public.nfc_unblock_plate(uuid, uuid, text, text) to authenticated;

-- 6. Grants minimos e RLS. Historico e motivos: somente ADMIN_ADSCOM. service_role sem acesso.
alter table public.nfc_security_blocks enable row level security;
revoke all on table public.nfc_security_blocks from public, anon, authenticated, service_role;
grant select on public.nfc_security_blocks to authenticated;
create policy nfc_security_blocks_select_admin on public.nfc_security_blocks
  for select to authenticated
  using (exists (
    select 1 from public.user_global_roles g
    where g.user_id = (select auth.uid()) and g.role = 'ADMIN_ADSCOM'));

grant select on public.nfc_security_blocks to nfc_lifecycle_owner;
grant insert (id, organization_id, target_type, plate_id, applied_reason, applied_by, apply_idempotency_key,
  apply_request_hash) on public.nfc_security_blocks to nfc_lifecycle_owner;
grant update (released_reason, released_at, released_by, release_idempotency_key, release_request_hash)
  on public.nfc_security_blocks to nfc_lifecycle_owner;
create policy nfc_security_blocks_lifecycle_owner_select on public.nfc_security_blocks
  for select to nfc_lifecycle_owner using (nfc_private.is_global_admin());
create policy nfc_security_blocks_lifecycle_owner_insert on public.nfc_security_blocks
  for insert to nfc_lifecycle_owner
  with check (nfc_private.is_global_admin() and applied_by = (select nfc_private.request_uid())
    and released_at is null and target_type = 'PLATE');
create policy nfc_security_blocks_lifecycle_owner_release on public.nfc_security_blocks
  for update to nfc_lifecycle_owner
  using (nfc_private.is_global_admin() and released_at is null)
  with check (nfc_private.is_global_admin() and released_by = (select nfc_private.request_uid()));

commit;
