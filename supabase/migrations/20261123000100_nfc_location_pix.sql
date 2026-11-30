-- V1 NFC, incremento 08F.2: Pix Inteligente POR UNIDADE (docs/nfc-contratos-tecnicos.md, secao 08F.2).
-- (1) Rascunho privado por unidade (um Pix por unidade), revisao monotonica (PT409), dados do recebedor CIFRADOS pelo
--     servidor (AES-256-GCM, envelope opaco); o banco nunca ve chave, nome ou cidade em claro. Tipo da chave em claro.
-- (2) Versoes publicadas IMUTAVEIS (copia do envelope e da revisao de origem); vigente = a de numero igual ao contador
--     publication_revision da unidade, trocado na MESMA transacao serializavel da insercao (publicacao atomica). Versao
--     desativada = ausencia explicita (o Pix sai do publico). Idempotencia por chave + hash do pedido.
-- (3) Dono tecnico exclusivo nfc_pix_owner (sem login): toca somente as tabelas do Pix e le unidades.
-- (4) Resolvedor: nfc_private.resolve_plate_pix(code) (dono nfc_resolver_owner, executavel so pelo executor) devolve o
--     envelope da versao VIGENTE somente se a placa resolve para MENU agora (ativa, desbloqueada, publicacao vigente);
--     nunca le o rascunho. Decifrar e gerar BR Code/QR acontecem no servidor.
-- Fora: Wi-Fi (08F.3), metricas, integracao bancaria, consulta ao DICT.
begin;

-- 1. Dono tecnico.
create role nfc_pix_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant usage on schema nfc_private to nfc_pix_owner;
grant usage on schema public to nfc_pix_owner;

-- Envelope do pix-crypto.ts: objeto fechado, base64url canonico, limites do modulo (4096 bytes de texto).
create function nfc_private.is_pix_envelope(candidate jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select candidate is not null and jsonb_typeof(candidate) = 'object'
    and (select array_agg(k order by k) from jsonb_object_keys(candidate) k) = array['ciphertext', 'keyId', 'nonce', 'tag', 'version']
    and candidate -> 'version' = '1'::jsonb
    and coalesce(candidate ->> 'keyId' ~ '^[a-zA-Z0-9_-]{1,64}$', false)
    and coalesce(candidate ->> 'nonce' ~ '^[A-Za-z0-9_-]{16}$', false)
    and coalesce(candidate ->> 'tag' ~ '^[A-Za-z0-9_-]{22}$', false)
    and coalesce(candidate ->> 'ciphertext' ~ '^[A-Za-z0-9_-]+$' and length(candidate ->> 'ciphertext') between 2 and 5462, false)
$$;
revoke all on function nfc_private.is_pix_envelope(jsonb) from public, anon, authenticated, service_role;
grant execute on function nfc_private.is_pix_envelope(jsonb) to nfc_pix_owner;

-- 2. Rascunho por unidade.
create table public.nfc_location_pix_drafts (
  organization_id uuid not null,
  location_id uuid not null,
  id uuid not null default gen_random_uuid(),
  draft_revision bigint not null,
  -- Numero da versao publicada vigente (0 = nunca publicado).
  publication_revision bigint not null default 0,
  enabled boolean not null,
  key_type text not null,
  envelope jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  constraint nfc_location_pix_drafts_pkey primary key (organization_id, location_id),
  constraint nfc_location_pix_drafts_id_key unique (organization_id, id),
  constraint nfc_location_pix_drafts_revision_check check (draft_revision between 1 and 9007199254740991
    and publication_revision between 0 and 9007199254740991),
  constraint nfc_location_pix_drafts_key_type_check check (key_type in ('CPF', 'CNPJ', 'EMAIL', 'EVP')),
  constraint nfc_location_pix_drafts_envelope_check check (nfc_private.is_pix_envelope(envelope)),
  constraint nfc_location_pix_drafts_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable
);
alter table public.nfc_location_pix_drafts enable row level security;
revoke all on table public.nfc_location_pix_drafts from public, anon, authenticated, service_role;
-- Membros leem o rascunho da propria empresa (envelope opaco; decifrar exige o chaveiro do servidor).
grant select on public.nfc_location_pix_drafts to authenticated;
create policy nfc_location_pix_drafts_select_member_or_admin on public.nfc_location_pix_drafts for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_location_pix_drafts.organization_id and user_id = (select auth.uid())));

-- 3. Versoes publicadas (imutaveis).
create table public.nfc_location_pix_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  location_id uuid not null,
  version_number bigint not null,
  draft_id uuid not null,
  draft_revision bigint not null,
  enabled boolean not null,
  key_type text,
  envelope jsonb,
  idempotency_key text not null,
  request_hash text not null,
  published_at timestamptz not null default now(),
  published_by uuid not null,
  constraint nfc_location_pix_versions_organization_id_id_key unique (organization_id, id),
  constraint nfc_location_pix_versions_number_key unique (organization_id, location_id, version_number),
  constraint nfc_location_pix_versions_idempotency_key unique (idempotency_key),
  constraint nfc_location_pix_versions_number_check check (version_number between 1 and 9007199254740991
    and draft_revision between 1 and 9007199254740991),
  -- Ativa: dados completos. Desativada: ausencia explicita, sem dados.
  constraint nfc_location_pix_versions_content_check check (
    (enabled and key_type in ('CPF', 'CNPJ', 'EMAIL', 'EVP') and nfc_private.is_pix_envelope(envelope))
    or (not enabled and key_type is null and envelope is null)),
  constraint nfc_location_pix_versions_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable,
  constraint nfc_location_pix_versions_draft_fkey foreign key (organization_id, draft_id)
    references public.nfc_location_pix_drafts(organization_id, id) on delete restrict on update no action not deferrable
);
create index nfc_location_pix_versions_draft_idx on public.nfc_location_pix_versions (organization_id, draft_id);
alter table public.nfc_location_pix_versions enable row level security;
revoke all on table public.nfc_location_pix_versions from public, anon, authenticated, service_role;
grant select on public.nfc_location_pix_versions to authenticated;
create policy nfc_location_pix_versions_select_member_or_admin on public.nfc_location_pix_versions for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_location_pix_versions.organization_id and user_id = (select auth.uid())));

create function nfc_private.deny_pix_version_mutation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'published pix versions are immutable' using errcode = '23514';
end $$;
create trigger nfc_location_pix_versions_immutable before update or delete on public.nfc_location_pix_versions
  for each row execute function nfc_private.deny_pix_version_mutation();

create function nfc_private.guard_pix_draft() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'pix draft deletion not supported' using errcode = '23514'; end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.location_id <> old.location_id
     or new.created_at <> old.created_at or new.created_by <> old.created_by
     or new.draft_revision < old.draft_revision or new.publication_revision < old.publication_revision then
    raise exception 'immutable pix draft identity' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger nfc_location_pix_drafts_guard before update or delete on public.nfc_location_pix_drafts
  for each row execute function nfc_private.guard_pix_draft();
revoke all on function nfc_private.deny_pix_version_mutation(), nfc_private.guard_pix_draft() from public, anon, authenticated, service_role;

-- 4. Acesso do dono tecnico (somente pelas funcoes; recorte por can_manage).
grant select, insert on public.nfc_location_pix_drafts to nfc_pix_owner;
grant update (draft_revision, publication_revision, enabled, key_type, envelope, updated_at, updated_by)
  on public.nfc_location_pix_drafts to nfc_pix_owner;
grant select, insert on public.nfc_location_pix_versions to nfc_pix_owner;
grant select (id, organization_id) on public.locations to nfc_pix_owner;
create policy nfc_location_pix_drafts_owner_select on public.nfc_location_pix_drafts for select to nfc_pix_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_location_pix_drafts_owner_insert on public.nfc_location_pix_drafts for insert to nfc_pix_owner
  with check (nfc_private.can_manage(organization_id));
create policy nfc_location_pix_drafts_owner_update on public.nfc_location_pix_drafts for update to nfc_pix_owner
  using (nfc_private.can_manage(organization_id)) with check (nfc_private.can_manage(organization_id));
create policy nfc_location_pix_versions_owner_select on public.nfc_location_pix_versions for select to nfc_pix_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_location_pix_versions_owner_insert on public.nfc_location_pix_versions for insert to nfc_pix_owner
  with check (nfc_private.can_manage(organization_id));
create policy locations_select_for_nfc_pix_owner on public.locations for select to nfc_pix_owner
  using (nfc_private.can_manage(organization_id));
grant select on public.organization_members, public.user_global_roles to nfc_pix_owner;
create policy organization_members_select_own_for_nfc_pix_owner on public.organization_members
  for select to nfc_pix_owner using (user_id = (select nfc_private.request_uid()));
create policy user_global_roles_select_own_for_nfc_pix_owner on public.user_global_roles
  for select to nfc_pix_owner using (user_id = (select nfc_private.request_uid()));

grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
grant execute on function nfc_private.request_uid(), nfc_private.is_global_admin(), nfc_private.is_current_member(uuid),
  nfc_private.can_manage(uuid) to nfc_pix_owner;
reset role;
revoke nfc_configuration_owner from postgres;

-- 5. Funcoes do dono. Codigos: 42501 negado, 22023 pedido invalido, PT409 revisao desatualizada, 23505 conflito de
-- idempotencia, 55000 isolamento insuficiente.
grant create on schema nfc_private to nfc_pix_owner;
grant nfc_pix_owner to postgres with inherit false, set true;
set local role nfc_pix_owner;

-- Salvar o rascunho: base_revision = revisao atual (0 se nao existe); o envelope foi cifrado pelo servidor com a
-- revisao base_revision + 1 na AAD.
create function nfc_private.save_location_pix_draft(target_location uuid, base_revision bigint, enabled boolean,
  key_type text, envelope jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  organization uuid;
  draft public.nfc_location_pix_drafts%rowtype;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then raise exception 'serializable required' using errcode = '55000'; end if;
  if target_location is null or base_revision is null or base_revision < 0 or enabled is null
     or key_type is null or key_type not in ('CPF', 'CNPJ', 'EMAIL', 'EVP') or not nfc_private.is_pix_envelope(envelope) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select l.organization_id into organization from public.locations l where l.id = target_location;
  if organization is null or not nfc_private.can_manage(organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into draft from public.nfc_location_pix_drafts d where d.organization_id = organization and d.location_id = target_location for update;
  if coalesce(draft.draft_revision, 0) <> base_revision then raise exception 'stale revision' using errcode = 'PT409'; end if;
  if draft.id is null then
    insert into public.nfc_location_pix_drafts(organization_id, location_id, draft_revision, enabled, key_type, envelope, created_by, updated_by)
      values (organization, target_location, 1, save_location_pix_draft.enabled, save_location_pix_draft.key_type, save_location_pix_draft.envelope, uid, uid);
  else
    update public.nfc_location_pix_drafts d set draft_revision = base_revision + 1, enabled = save_location_pix_draft.enabled,
      key_type = save_location_pix_draft.key_type, envelope = save_location_pix_draft.envelope, updated_at = now(), updated_by = uid
      where d.organization_id = organization and d.location_id = target_location;
  end if;
  return jsonb_build_object('status', 'SAVED', 'revision', base_revision + 1);
end $$;

-- Publicar: copia o rascunho confirmado (revisoes base) para uma nova versao imutavel e troca a vigente na mesma
-- transacao. Rascunho desativado publica a AUSENCIA explicita (Pix sai do publico).
create function nfc_private.publish_location_pix(target_location uuid, base_draft_revision bigint,
  base_publication_revision bigint, idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  organization uuid;
  draft public.nfc_location_pix_drafts%rowtype;
  existing public.nfc_location_pix_versions%rowtype;
  digest text;
  next_number bigint;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then raise exception 'serializable required' using errcode = '55000'; end if;
  if target_location is null or base_draft_revision is null or base_draft_revision < 1 or base_publication_revision is null
     or base_publication_revision < 0 or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select l.organization_id into organization from public.locations l where l.id = target_location;
  if organization is null or not nfc_private.can_manage(organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-pix-publish-v1', uid::text, organization::text, target_location::text,
    base_draft_revision::text, base_publication_revision::text), 'UTF8')), 'hex');
  select * into existing from public.nfc_location_pix_versions v where v.idempotency_key = publish_location_pix.idempotency_key;
  if existing.id is not null then
    if existing.request_hash <> digest then raise exception 'idempotency conflict' using errcode = '23505'; end if;
    return jsonb_build_object('status', 'IDEMPOTENT_REPLAY', 'version', existing.version_number, 'enabled', existing.enabled);
  end if;
  select * into draft from public.nfc_location_pix_drafts d where d.organization_id = organization and d.location_id = target_location for update;
  if draft.id is null or draft.draft_revision <> base_draft_revision or draft.publication_revision <> base_publication_revision then
    raise exception 'stale revision' using errcode = 'PT409';
  end if;
  next_number := draft.publication_revision + 1;
  insert into public.nfc_location_pix_versions(organization_id, location_id, version_number, draft_id, draft_revision, enabled,
    key_type, envelope, idempotency_key, request_hash, published_by)
  values (organization, target_location, next_number, draft.id, draft.draft_revision, draft.enabled,
    case when draft.enabled then draft.key_type end, case when draft.enabled then draft.envelope end,
    publish_location_pix.idempotency_key, digest, uid);
  update public.nfc_location_pix_drafts d set publication_revision = next_number
    where d.organization_id = organization and d.location_id = target_location;
  return jsonb_build_object('status', 'PUBLISHED', 'version', next_number, 'enabled', draft.enabled);
end $$;
revoke all on function nfc_private.save_location_pix_draft(uuid, bigint, boolean, text, jsonb),
  nfc_private.publish_location_pix(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.save_location_pix_draft(uuid, bigint, boolean, text, jsonb),
  nfc_private.publish_location_pix(uuid, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_pix_owner;
revoke nfc_pix_owner from postgres;

create function public.nfc_save_location_pix_draft(location_id uuid, base_revision bigint, enabled boolean, key_type text, envelope jsonb)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.save_location_pix_draft($1, $2, $3, $4, $5) $$;
create function public.nfc_publish_location_pix(location_id uuid, base_draft_revision bigint, base_publication_revision bigint, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_location_pix($1, $2, $3, $4) $$;
revoke all on function public.nfc_save_location_pix_draft(uuid, bigint, boolean, text, jsonb),
  public.nfc_publish_location_pix(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_save_location_pix_draft(uuid, bigint, boolean, text, jsonb),
  public.nfc_publish_location_pix(uuid, bigint, bigint, text) to authenticated;

-- 6. Resolvedor: somente a versao VIGENTE e somente quando a placa resolve para MENU agora.
grant select (organization_id, location_id, publication_revision) on public.nfc_location_pix_drafts to nfc_resolver_owner;
grant select (id, organization_id, location_id, version_number, draft_revision, enabled, key_type, envelope)
  on public.nfc_location_pix_versions to nfc_resolver_owner;
create policy nfc_location_pix_drafts_resolver_owner_select on public.nfc_location_pix_drafts for select to nfc_resolver_owner
  using (publication_revision > 0);
create policy nfc_location_pix_versions_resolver_owner_select on public.nfc_location_pix_versions for select to nfc_resolver_owner
  using (enabled);

grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
create function nfc_private.resolve_plate_pix(code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  organization uuid;
  location uuid;
  version record;
begin
  if nfc_private.resolve_plate_effective(code) ->> 'kind' is distinct from 'MENU' then return null; end if;
  select p.organization_id, c.location_id into organization, location
    from public.nfc_plates p join public.nfc_plate_configurations c
      on c.id = p.current_configuration_id and c.organization_id = p.organization_id and c.plate_id = p.id and c.revision = p.configuration_revision
    where p.public_code = code;
  if location is null then return null; end if;
  select v.id, v.version_number, v.draft_revision, v.key_type, v.envelope into version
    from public.nfc_location_pix_drafts d join public.nfc_location_pix_versions v
      on v.organization_id = d.organization_id and v.location_id = d.location_id and v.version_number = d.publication_revision
    where d.organization_id = organization and d.location_id = location and v.enabled;
  if version.id is null then return null; end if;
  return jsonb_build_object('version', version.id, 'organization', organization, 'location', location,
    'revision', version.draft_revision, 'keyType', version.key_type, 'envelope', version.envelope);
end $$;
revoke all on function nfc_private.resolve_plate_pix(text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.resolve_plate_pix(text) to nfc_resolver_executor;
reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

commit;
