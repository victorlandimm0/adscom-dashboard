-- V1 NFC, incremento 4: ativacao (PREPARED -> ACTIVE) e reativacao (INACTIVE -> ACTIVE) de placas.
-- Q3/Q3.2: exclusivas de ADMIN_ADSCOM, com precondicoes revalidadas na transacao. Mesmo padrao
-- do incremento 2: wrapper INVOKER serializable -> corpo DEFINER privado de dono tecnico proprio.
-- Fora deste incremento: desativacao, pedidos, BLOQUEIOS, resolver publico, menus e metricas.
--
-- DEPENDENCIA OBRIGATORIA (D1): o mecanismo de bloqueios ainda NAO existe e esta RPC NAO verifica
-- bloqueios de placa ou de destino. O incremento de bloqueios deve incluir essa verificacao NESTA
-- MESMA transacao (recusar ativacao/reativacao de placa bloqueada ou com destino bloqueado; desbloquear
-- nunca reativa). Ativacao e reativacao NAO estao prontas para producao antes disso.
begin;

-- 1. Dono tecnico exclusivo do ciclo de vida: sem login, sem BYPASSRLS, sem tabelas.
-- Separado de nfc_configuration_owner, cujas policies tambem aceitam CLIENTE (D7).
create role nfc_lifecycle_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant usage on schema nfc_private to nfc_lifecycle_owner;
grant usage on schema public to nfc_lifecycle_owner;

-- 2. Revisao do ciclo de vida na placa (D4): cada transicao incrementa exatamente uma vez.
alter table public.nfc_plates
  add column lifecycle_revision bigint not null default 0,
  add constraint nfc_plates_lifecycle_revision_check check (lifecycle_revision between 0 and 9007199254740991);

-- 3. Historico imutavel de transicoes (auditoria). Nome distinto dos "eventos" de acesso (P8).
create table public.nfc_plate_status_transitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  plate_id uuid not null,
  lifecycle_revision bigint not null,
  from_status text not null,
  to_status text not null,
  -- Configuracao vigente observada e revalidada na transicao.
  configuration_id uuid not null,
  configuration_revision bigint not null,
  idempotency_key text not null,
  request_hash text not null,
  created_at timestamptz not null default now(),
  -- Autoria minima sem FK, como nas demais tabelas NFC: sobrevive a exclusao do usuario Auth.
  created_by uuid not null,
  constraint nfc_plate_status_transitions_lifecycle_revision_check check (lifecycle_revision between 1 and 9007199254740991),
  -- Somente as transicoes implementadas; desativacao entrara por alteracao aditiva.
  constraint nfc_plate_status_transitions_transition_check
    check (to_status = 'ACTIVE' and from_status in ('PREPARED', 'INACTIVE')),
  constraint nfc_plate_status_transitions_idempotency_key_check
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_plate_status_transitions_request_hash_check check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint nfc_plate_status_transitions_idempotency_key_key unique (idempotency_key),
  -- Uma unica transicao por revisao da placa: concorrentes nao duplicam.
  constraint nfc_plate_status_transitions_plate_revision_key unique (organization_id, plate_id, lifecycle_revision),
  constraint nfc_plate_status_transitions_plate_fkey
    foreign key (organization_id, plate_id) references public.nfc_plates(organization_id, id)
    on delete restrict on update no action not deferrable,
  -- A configuracao registrada pertence a MESMA placa e empresa, na revisao indicada.
  constraint nfc_plate_status_transitions_configuration_fkey
    foreign key (organization_id, plate_id, configuration_id, configuration_revision)
    references public.nfc_plate_configurations(organization_id, plate_id, id, revision)
    on delete restrict on update no action not deferrable
);

create function nfc_private.deny_transition_mutation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'immutable plate status transition' using errcode = '23514';
end $$;
create trigger nfc_plate_status_transitions_immutable
  before update or delete on public.nfc_plate_status_transitions
  for each row execute function nfc_private.deny_transition_mutation();

-- 4. Helpers existentes (do dono de configuracao) liberados ao novo dono, pelo PROPRIO dono.
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
grant execute on function nfc_private.request_uid(), nfc_private.is_global_admin(),
  nfc_private.is_https_destination(text) to nfc_lifecycle_owner;
reset role;
revoke nfc_configuration_owner from postgres;

-- 5. Corpo privilegiado. Codigos: 42501 negado, 22023 invalido, 23505 conflito de idempotencia,
-- PT409 estado/revisao desatualizados ou transicao ja efetiva, PT422 precondicao nao atendida,
-- 55000 isolamento insuficiente. NUNCA 40001 manual (o PostgREST retenta 40001).
grant create on schema nfc_private to nfc_lifecycle_owner;
grant nfc_lifecycle_owner to postgres with inherit false, set true;
set local role nfc_lifecycle_owner;
alter default privileges revoke execute on functions from public;

create function nfc_private.activate_plate(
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
  -- Exclusivo de ADMIN_ADSCOM (concessao propria e atual). CLIENTE nunca altera estado.
  if not nfc_private.is_global_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  -- RLS do dono tecnico tambem exige ADMIN: segunda barreira se o corpo falhar.
  select * into plate from public.nfc_plates p where p.id = target_plate for update;
  if plate.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-plate-lifecycle-v1', uid::text,
    plate.organization_id::text, plate.id::text, expected_status, base_configuration_revision::text,
    idempotency_key), 'UTF8')), 'hex');

  select * into transition from public.nfc_plate_status_transitions t where t.idempotency_key = activate_plate.idempotency_key;
  if transition.id is not null then
    if transition.request_hash <> digest or transition.created_by <> uid or transition.plate_id <> plate.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- Estado ou configuracao mudaram desde a revisao (inclui placa ja ACTIVE: sem transicao duplicada).
    if plate.status <> expected_status or plate.configuration_revision <> base_configuration_revision then
      raise exception 'stale lifecycle state' using errcode = 'PT409';
    end if;
    -- Configuracao vigente utilizavel, revalidada aqui (nao confia na validacao da publicacao).
    if plate.current_configuration_id is null then
      raise exception 'usable configuration required' using errcode = 'PT422';
    end if;
    select * into config from public.nfc_plate_configurations c
      where c.organization_id = plate.organization_id and c.plate_id = plate.id
        and c.id = plate.current_configuration_id and c.revision = plate.configuration_revision;
    if config.id is null or config.mode <> 'DIRECT' or not nfc_private.is_https_destination(config.destination_url) then
      raise exception 'usable configuration required' using errcode = 'PT422';
    end if;
    -- BLOQUEIOS NAO VERIFICADOS: mecanismo inexistente (D1). Integrar aqui, nesta transacao.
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
  -- Retorna o estado ATUAL da placa e a transicao original (replay nunca cria outra).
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
revoke all on function nfc_private.activate_plate(uuid, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.activate_plate(uuid, text, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_lifecycle_owner;
revoke nfc_lifecycle_owner from postgres;

-- 6. Wrapper exposto: INVOKER, sem logica propria, isolamento serializable (H1 comprovada).
create function public.nfc_activate_plate(
  plate_id uuid, expected_status text, base_configuration_revision bigint, idempotency_key text)
returns jsonb
language sql security invoker
set search_path = ''
set default_transaction_isolation = 'serializable'
as $$ select nfc_private.activate_plate($1, $2, $3, $4) $$;

revoke all on function public.nfc_activate_plate(uuid, text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_activate_plate(uuid, text, bigint, text) to authenticated;
revoke all on function nfc_private.deny_transition_mutation() from public, anon, authenticated, service_role;

-- 7. Grants minimos e RLS. authenticated: somente leitura, e somente ADMIN (D6).
alter table public.nfc_plate_status_transitions enable row level security;
revoke all on table public.nfc_plate_status_transitions from public, anon, authenticated, service_role;
grant select on public.nfc_plate_status_transitions to authenticated;
create policy nfc_plate_status_transitions_select_admin on public.nfc_plate_status_transitions
  for select to authenticated
  using (exists (
    select 1 from public.user_global_roles g
    where g.user_id = (select auth.uid()) and g.role = 'ADMIN_ADSCOM'));

-- Dono tecnico: leituras necessarias, UPDATE so de estado/revisao e INSERT por coluna.
grant select on public.nfc_plates, public.nfc_plate_configurations, public.nfc_plate_status_transitions,
  public.user_global_roles to nfc_lifecycle_owner;
grant update (status, lifecycle_revision) on public.nfc_plates to nfc_lifecycle_owner;
grant insert (id, organization_id, plate_id, lifecycle_revision, from_status, to_status, configuration_id,
  configuration_revision, idempotency_key, request_hash, created_by) on public.nfc_plate_status_transitions to nfc_lifecycle_owner;

-- RLS do dono tecnico: so alcanca linhas quando o chamador ATUAL e ADMIN_ADSCOM.
create policy nfc_plates_lifecycle_owner_select on public.nfc_plates for select to nfc_lifecycle_owner
  using (nfc_private.is_global_admin());
create policy nfc_plates_lifecycle_owner_update on public.nfc_plates for update to nfc_lifecycle_owner
  using (nfc_private.is_global_admin()) with check (nfc_private.is_global_admin() and status = 'ACTIVE');
create policy nfc_plate_configurations_lifecycle_owner_select on public.nfc_plate_configurations
  for select to nfc_lifecycle_owner using (nfc_private.is_global_admin());
create policy nfc_plate_status_transitions_lifecycle_owner_select on public.nfc_plate_status_transitions
  for select to nfc_lifecycle_owner using (nfc_private.is_global_admin());
create policy nfc_plate_status_transitions_lifecycle_owner_insert on public.nfc_plate_status_transitions
  for insert to nfc_lifecycle_owner
  with check (nfc_private.is_global_admin() and created_by = (select nfc_private.request_uid()));
-- Delta de fundacao (mesmo padrao do incremento 2): somente as PROPRIAS concessoes do chamador.
create policy user_global_roles_select_own_for_nfc_lifecycle_owner on public.user_global_roles
  for select to nfc_lifecycle_owner using (user_id = (select nfc_private.request_uid()));

commit;
