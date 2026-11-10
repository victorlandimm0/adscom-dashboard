-- V1 NFC, incremento 2: configuracao publicada da placa em modo DIRETO (destino HTTPS).
-- Decisao 6: revisoes imutaveis + referencia atual. Publicacao por RPC transacional unica
-- (direcao P4 aprovada; mecanismo comprovado no ADSCOM NFC LAB, P3-C execucao 3, 9/9).
-- Sem menus, ativacao, bloqueios, URL publica ou eventos neste incremento.
begin;

-- 1. Dono tecnico das funcoes privilegiadas: sem login, sem BYPASSRLS, sem tabelas.
-- (No Supabase, postgres tem BYPASSRLS; por isso o corpo DEFINER nao pertence a ele.)
create role nfc_configuration_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;

-- Schema privado, NAO exposto pela API (config.toml expoe somente public).
create schema nfc_private;
revoke all on schema nfc_private from public, anon, authenticated, service_role;
-- authenticated precisa de USAGE porque o wrapper INVOKER chama o corpo como o usuario;
-- o schema continua fora da API e os helpers nao tem EXECUTE para authenticated.
grant usage on schema nfc_private to nfc_configuration_owner, authenticated;
grant usage on schema public to nfc_configuration_owner;
-- Sem acesso ao schema auth: postgres nao possui GRANT OPTION nele (dono supabase_admin).
-- A identidade vem de nfc_private.request_uid(), copia exata de auth.uid() (secao 5).

-- 2. Revisoes imutaveis da configuracao (P5: tenant obrigatorio e FK composta).
create table public.nfc_plate_configurations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  plate_id uuid not null,
  revision bigint not null,
  mode text not null,
  destination_url text not null,
  -- Unidade da placa no momento da publicacao (historico; a placa pode mudar depois).
  location_id uuid,
  idempotency_key text not null,
  request_hash text not null,
  created_at timestamptz not null default now(),
  -- Autoria minima sem FK, como em nfc_plates: sobrevive a exclusao do usuario Auth.
  created_by uuid not null,
  constraint nfc_plate_configurations_revision_check check (revision between 1 and 9007199254740991),
  -- MENU entra em incremento futuro, por alteracao aditiva desta constraint.
  constraint nfc_plate_configurations_mode_check check (mode = 'DIRECT'),
  -- Barreira estrutural; a validacao completa e feita pelo corpo privado.
  constraint nfc_plate_configurations_destination_check check (
    char_length(destination_url) between 12 and 2048
    and destination_url ~ '^https://[a-z0-9.-]+/'
    and destination_url !~ '[[:space:][:cntrl:]\\#]'),
  constraint nfc_plate_configurations_idempotency_key_check
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_plate_configurations_request_hash_check check (request_hash ~ '^[0-9a-f]{64}$'),
  -- Chave global: repeticao legitima e tratada pela funcao; colisao alheia falha aqui.
  constraint nfc_plate_configurations_idempotency_key_key unique (idempotency_key),
  constraint nfc_plate_configurations_plate_revision_key unique (organization_id, plate_id, revision),
  constraint nfc_plate_configurations_pointer_target_key unique (organization_id, plate_id, id, revision),
  constraint nfc_plate_configurations_plate_fkey
    foreign key (organization_id, plate_id) references public.nfc_plates(organization_id, id)
    on delete restrict on update no action not deferrable,
  constraint nfc_plate_configurations_location_fkey
    foreign key (organization_id, location_id) references public.locations(organization_id, id) match simple
    on delete restrict on update no action not deferrable
);

-- 3. Referencia atual na placa (aditivo; placas existentes ficam sem configuracao).
alter table public.nfc_plates
  add column configuration_revision bigint not null default 0,
  add column current_configuration_id uuid,
  add constraint nfc_plates_configuration_revision_check
    check (configuration_revision between 0 and 9007199254740991),
  add constraint nfc_plates_current_configuration_check
    check ((configuration_revision = 0) = (current_configuration_id is null)),
  add constraint nfc_plates_current_configuration_fkey
    foreign key (organization_id, id, current_configuration_id, configuration_revision)
    references public.nfc_plate_configurations(organization_id, plate_id, id, revision) match simple
    on delete restrict on update no action not deferrable;

-- 4. Imutabilidade e pacote completo (trigger functions nao sao chamaveis diretamente).
create function nfc_private.deny_configuration_mutation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'immutable plate configuration' using errcode = '23514';
end $$;
create trigger nfc_plate_configurations_immutable
  before update or delete on public.nfc_plate_configurations
  for each row execute function nfc_private.deny_configuration_mutation();

-- Ao confirmar, nenhuma revisao fica orfa: cada revisao inserida e a referencia atual da
-- placa OU tem sucessora imediata (revision + 1) da mesma placa. Como cada sucessora passa
-- pela mesma verificacao, a cadeia sempre termina no ponteiro atual, por qualquer caminho.
create function nfc_private.check_configuration_bundle() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (
    select 1 from public.nfc_plates p
    where p.organization_id = new.organization_id and p.id = new.plate_id
      and p.current_configuration_id = new.id and p.configuration_revision = new.revision
  ) and not exists (
    select 1 from public.nfc_plate_configurations c
    where c.organization_id = new.organization_id and c.plate_id = new.plate_id and c.revision = new.revision + 1
  ) then
    raise exception 'incomplete plate configuration bundle' using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger nfc_plate_configurations_complete
  after insert on public.nfc_plate_configurations
  deferrable initially deferred
  for each row execute function nfc_private.check_configuration_bundle();

-- 5. Autorizacao (Opcao A): concessao ADMIN_ADSCOM propria OU vinculo CLIENTE atual.
-- Comparacao explicita com a identidade da requisicao nos dois ramos; executada como o dono tecnico.
grant usage on schema nfc_private to nfc_configuration_owner;
grant create on schema nfc_private to nfc_configuration_owner;
-- Pertencimento TEMPORARIO, so para criar as rotinas como o dono; revogado na secao 6.
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
-- Fecha o EXECUTE padrao de PUBLIC antes de qualquer rotina deste dono existir.
alter default privileges revoke execute on functions from public;

-- Identidade da requisicao: MESMO corpo de auth.uid() (claims definidos pelo PostgREST
-- apos verificar o JWT). Copia necessaria porque o dono tecnico nao recebe USAGE em auth;
-- o pgTAP compara os dois corpos e falha se auth.uid() divergir.
create function nfc_private.request_uid() returns uuid
language sql stable security invoker set search_path = '' as $$
 select coalesce( nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub') )::uuid
$$;
create function nfc_private.is_global_admin() returns boolean
language sql stable security invoker set search_path = '' as $$
  select (select nfc_private.request_uid()) is not null and exists (
    select 1 from public.user_global_roles g
    where g.user_id = (select nfc_private.request_uid()) and g.role = 'ADMIN_ADSCOM')
$$;
create function nfc_private.is_current_member(target_organization uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select (select nfc_private.request_uid()) is not null and target_organization is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization and m.user_id = (select nfc_private.request_uid()) and m.role = 'CLIENTE')
$$;
create function nfc_private.can_manage(target_organization uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select nfc_private.is_global_admin() or nfc_private.is_current_member(target_organization)
$$;

-- Destino HTTPS conservador (normalizacao aprovada): somente forma canonica, sem reparo.
-- Host DNS minusculo com varios rotulos e TLD alfabetico (sem IP literal), sem porta,
-- credenciais, fragmento, IDN/punycode, nomes locais/internos, espacos, barras invertidas,
-- percent-encoding invalido/minusculo, controles/barras codificados ou segmentos de ponto.
create function nfc_private.is_https_destination(candidate text) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  host text;
  labels text[];
  label text;
begin
  if candidate is null or octet_length(candidate) > 2048 or candidate !~ '^https://[a-z0-9.-]+/' then return false; end if;
  if candidate ~ '[^\x21-\x7E]' or candidate ~ '[\\#]'
     or candidate ~ '%(?![0-9A-F]{2})' or candidate ~* '%(0[0-9a-f]|1[0-9a-f]|7f|25|2f|5c)'
     or candidate ~ '/\.\.?(/|\?|$)' then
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

-- 6. Corpo privilegiado. Identidade somente de request_uid() (= auth.uid()); tenant derivado da placa
-- travada (nunca enviado pelo cliente). Codigos de erro: 42501 negado, 22023 invalido,
-- 55000 isolamento insuficiente, 23505 conflito de idempotencia, PT409 base desatualizada.
-- NUNCA 40001 manual: o PostgREST retenta 40001 automaticamente (laco comprovado no LAB).
create function nfc_private.configure_plate_direct(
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
-- ACL das rotinas do dono feitas PELO dono (um nao dono sem privilegio receberia ERRO).
revoke all on function nfc_private.request_uid(), nfc_private.is_global_admin(), nfc_private.is_current_member(uuid),
  nfc_private.can_manage(uuid), nfc_private.is_https_destination(text),
  nfc_private.configure_plate_direct(uuid, bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function nfc_private.configure_plate_direct(uuid, bigint, text, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_configuration_owner;
revoke nfc_configuration_owner from postgres;

-- 7. Wrapper exposto: INVOKER, sem logica propria. O PostgREST abre a transacao com o
-- isolamento declarado aqui (H1 comprovada na v14.5); o corpo recusa nivel mais fraco.
create function public.nfc_configure_plate_direct(
  plate_id uuid, base_revision bigint, idempotency_key text, destination_url text)
returns jsonb
language sql security invoker
set search_path = ''
set default_transaction_isolation = 'serializable'
as $$ select nfc_private.configure_plate_direct($1, $2, $3, $4) $$;

-- 8. Grants minimos. Defaults do Supabase concedem EXECUTE em public a anon/authenticated/
-- service_role: revogar na MESMA transacao, antes de expor qualquer coisa.
-- Rotinas de propriedade do postgres (wrapper e funcoes de trigger), ajustadas pelo dono.
revoke all on function public.nfc_configure_plate_direct(uuid, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_configure_plate_direct(uuid, bigint, text, text) to authenticated;
revoke all on function nfc_private.deny_configuration_mutation(), nfc_private.check_configuration_bundle()
  from public, anon, authenticated, service_role;

alter table public.nfc_plate_configurations enable row level security;
revoke all on table public.nfc_plate_configurations from public, anon, authenticated;
grant select on public.nfc_plate_configurations to authenticated;
-- Dono tecnico: leitura, INSERT por coluna e somente as colunas de referencia da placa.
grant select on public.nfc_plates, public.nfc_plate_configurations to nfc_configuration_owner;
grant insert (id, organization_id, plate_id, revision, mode, destination_url, location_id,
  idempotency_key, request_hash, created_by) on public.nfc_plate_configurations to nfc_configuration_owner;
grant update (configuration_revision, current_configuration_id) on public.nfc_plates to nfc_configuration_owner;

-- Leitura para CLIENTE/ADMIN pelo mesmo grafo das demais tabelas; sem escrita direta.
create policy nfc_plate_configurations_select_member_or_admin on public.nfc_plate_configurations
  for select to authenticated
  using (
    exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (
      select 1 from public.organization_members
      where organization_id = nfc_plate_configurations.organization_id and user_id = (select auth.uid())
    )
  );
-- RLS do dono tecnico: so alcanca organizacoes que o chamador atual pode gerir.
create policy nfc_plates_owner_select on public.nfc_plates for select to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_plates_owner_update_pointer on public.nfc_plates for update to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id)) with check (nfc_private.can_manage(organization_id));
create policy nfc_plate_configurations_owner_select on public.nfc_plate_configurations for select to nfc_configuration_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_plate_configurations_owner_insert on public.nfc_plate_configurations for insert to nfc_configuration_owner
  with check (nfc_private.can_manage(organization_id) and created_by = (select nfc_private.request_uid()));

-- 9. Delta de fundacao (autorizado): o dono tecnico le apenas as PROPRIAS linhas do
-- chamador. Policies existentes nao mudam; leitura de clientes nao e ampliada.
grant select on public.organization_members, public.user_global_roles to nfc_configuration_owner;
create policy organization_members_select_own_for_nfc_owner on public.organization_members
  for select to nfc_configuration_owner using (user_id = (select nfc_private.request_uid()));
create policy user_global_roles_select_own_for_nfc_owner on public.user_global_roles
  for select to nfc_configuration_owner using (user_id = (select nfc_private.request_uid()));

commit;
