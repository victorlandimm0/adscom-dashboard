-- V1 NFC, incremento 08F.3: Wi-Fi Inteligente POR UNIDADE (decisoes do usuario em 25/11/2026: mesmo modelo do Pix).
-- (1) Rascunho privado por unidade (uma rede por unidade), revisao monotonica (PT409). SSID e senha CIFRADOS pelo
--     servidor (AES-256-GCM, mesmo chaveiro do Pix com finalidade "wifi-data" na AAD); o banco nunca ve SSID ou senha.
--     Perfil em claro: 'WPA' (rede com senha WPA/WPA2/WPA3 pessoal) ou 'OPEN' (rede aberta). WEP e rede oculta: fora.
-- (2) Versoes publicadas IMUTAVEIS; vigente = numero igual ao contador publication_revision da unidade, trocado na
--     MESMA transacao serializavel da insercao. Versao desativada = ausencia explicita. Idempotencia por chave + hash.
-- (3) Dono tecnico exclusivo nfc_wifi_owner (sem login): toca somente as tabelas do Wi-Fi e le unidades.
-- (4) Resolvedor: nfc_private.resolve_plate_wifi(code) (dono nfc_resolver_owner, executavel so pelo executor) devolve o
--     envelope da versao VIGENTE somente se a placa resolve para MENU agora; nunca le o rascunho. Decifrar e gerar o QR
--     acontecem no servidor, e SSID/senha so saem por acao explicita do visitante (POST /p/{codigo}/wifi).
-- Fora: rede oculta, WEP, metricas, rotacao automatica de senha.
begin;

-- 1. Dono tecnico.
create role nfc_wifi_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant usage on schema nfc_private to nfc_wifi_owner;
grant usage on schema public to nfc_wifi_owner;

-- Envelope: o MESMO formato do Pix (pix-crypto.ts, finalidade "wifi-data" na AAD). Reutiliza o validador do 08F.2.
grant execute on function nfc_private.is_pix_envelope(jsonb) to nfc_wifi_owner;

-- 2. Rascunho por unidade.
create table public.nfc_location_wifi_drafts (
  organization_id uuid not null,
  location_id uuid not null,
  id uuid not null default gen_random_uuid(),
  draft_revision bigint not null,
  -- Numero da versao publicada vigente (0 = nunca publicado).
  publication_revision bigint not null default 0,
  enabled boolean not null,
  security text not null,
  envelope jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  constraint nfc_location_wifi_drafts_pkey primary key (organization_id, location_id),
  constraint nfc_location_wifi_drafts_id_key unique (organization_id, id),
  constraint nfc_location_wifi_drafts_revision_check check (draft_revision between 1 and 9007199254740991
    and publication_revision between 0 and 9007199254740991),
  constraint nfc_location_wifi_drafts_security_check check (security in ('WPA', 'OPEN')),
  constraint nfc_location_wifi_drafts_envelope_check check (nfc_private.is_pix_envelope(envelope)),
  constraint nfc_location_wifi_drafts_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable
);
alter table public.nfc_location_wifi_drafts enable row level security;
revoke all on table public.nfc_location_wifi_drafts from public, anon, authenticated, service_role;
-- Membros leem o rascunho da propria empresa (envelope opaco; decifrar exige o chaveiro do servidor).
grant select on public.nfc_location_wifi_drafts to authenticated;
create policy nfc_location_wifi_drafts_select_member_or_admin on public.nfc_location_wifi_drafts for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_location_wifi_drafts.organization_id and user_id = (select auth.uid())));

-- 3. Versoes publicadas (imutaveis).
create table public.nfc_location_wifi_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  location_id uuid not null,
  version_number bigint not null,
  draft_id uuid not null,
  draft_revision bigint not null,
  enabled boolean not null,
  security text,
  envelope jsonb,
  idempotency_key text not null,
  request_hash text not null,
  published_at timestamptz not null default now(),
  published_by uuid not null,
  constraint nfc_location_wifi_versions_organization_id_id_key unique (organization_id, id),
  constraint nfc_location_wifi_versions_number_key unique (organization_id, location_id, version_number),
  constraint nfc_location_wifi_versions_idempotency_key unique (idempotency_key),
  constraint nfc_location_wifi_versions_number_check check (version_number between 1 and 9007199254740991
    and draft_revision between 1 and 9007199254740991),
  -- Ativa: dados completos. Desativada: ausencia explicita, sem dados.
  constraint nfc_location_wifi_versions_content_check check (
    (enabled and security in ('WPA', 'OPEN') and nfc_private.is_pix_envelope(envelope))
    or (not enabled and security is null and envelope is null)),
  constraint nfc_location_wifi_versions_location_fkey foreign key (organization_id, location_id)
    references public.locations(organization_id, id) on delete restrict on update no action not deferrable,
  constraint nfc_location_wifi_versions_draft_fkey foreign key (organization_id, draft_id)
    references public.nfc_location_wifi_drafts(organization_id, id) on delete restrict on update no action not deferrable
);
create index nfc_location_wifi_versions_draft_idx on public.nfc_location_wifi_versions (organization_id, draft_id);
alter table public.nfc_location_wifi_versions enable row level security;
revoke all on table public.nfc_location_wifi_versions from public, anon, authenticated, service_role;
grant select on public.nfc_location_wifi_versions to authenticated;
create policy nfc_location_wifi_versions_select_member_or_admin on public.nfc_location_wifi_versions for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_location_wifi_versions.organization_id and user_id = (select auth.uid())));

create function nfc_private.deny_wifi_version_mutation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'published wifi versions are immutable' using errcode = '23514';
end $$;
create trigger nfc_location_wifi_versions_immutable before update or delete on public.nfc_location_wifi_versions
  for each row execute function nfc_private.deny_wifi_version_mutation();

create function nfc_private.guard_wifi_draft() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'wifi draft deletion not supported' using errcode = '23514'; end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.location_id <> old.location_id
     or new.created_at <> old.created_at or new.created_by <> old.created_by
     or new.draft_revision < old.draft_revision or new.publication_revision < old.publication_revision then
    raise exception 'immutable wifi draft identity' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger nfc_location_wifi_drafts_guard before update or delete on public.nfc_location_wifi_drafts
  for each row execute function nfc_private.guard_wifi_draft();
revoke all on function nfc_private.deny_wifi_version_mutation(), nfc_private.guard_wifi_draft() from public, anon, authenticated, service_role;

-- 4. Acesso do dono tecnico (somente pelas funcoes; recorte por can_manage).
grant select, insert on public.nfc_location_wifi_drafts to nfc_wifi_owner;
grant update (draft_revision, publication_revision, enabled, security, envelope, updated_at, updated_by)
  on public.nfc_location_wifi_drafts to nfc_wifi_owner;
grant select, insert on public.nfc_location_wifi_versions to nfc_wifi_owner;
grant select (id, organization_id) on public.locations to nfc_wifi_owner;
create policy nfc_location_wifi_drafts_owner_select on public.nfc_location_wifi_drafts for select to nfc_wifi_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_location_wifi_drafts_owner_insert on public.nfc_location_wifi_drafts for insert to nfc_wifi_owner
  with check (nfc_private.can_manage(organization_id));
create policy nfc_location_wifi_drafts_owner_update on public.nfc_location_wifi_drafts for update to nfc_wifi_owner
  using (nfc_private.can_manage(organization_id)) with check (nfc_private.can_manage(organization_id));
create policy nfc_location_wifi_versions_owner_select on public.nfc_location_wifi_versions for select to nfc_wifi_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_location_wifi_versions_owner_insert on public.nfc_location_wifi_versions for insert to nfc_wifi_owner
  with check (nfc_private.can_manage(organization_id));
create policy locations_select_for_nfc_wifi_owner on public.locations for select to nfc_wifi_owner
  using (nfc_private.can_manage(organization_id));
grant select on public.organization_members, public.user_global_roles to nfc_wifi_owner;
create policy organization_members_select_own_for_nfc_wifi_owner on public.organization_members
  for select to nfc_wifi_owner using (user_id = (select nfc_private.request_uid()));
create policy user_global_roles_select_own_for_nfc_wifi_owner on public.user_global_roles
  for select to nfc_wifi_owner using (user_id = (select nfc_private.request_uid()));

grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
grant execute on function nfc_private.request_uid(), nfc_private.is_global_admin(), nfc_private.is_current_member(uuid),
  nfc_private.can_manage(uuid) to nfc_wifi_owner;
reset role;
revoke nfc_configuration_owner from postgres;

-- 5. Funcoes do dono. Codigos: 42501 negado, 22023 pedido invalido, PT409 revisao desatualizada, 23505 conflito de
-- idempotencia, 55000 isolamento insuficiente.
grant create on schema nfc_private to nfc_wifi_owner;
grant nfc_wifi_owner to postgres with inherit false, set true;
set local role nfc_wifi_owner;

-- Salvar o rascunho: base_revision = revisao atual (0 se nao existe); o envelope foi cifrado pelo servidor com a
-- revisao base_revision + 1 na AAD.
create function nfc_private.save_location_wifi_draft(target_location uuid, base_revision bigint, enabled boolean,
  security text, envelope jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  organization uuid;
  draft public.nfc_location_wifi_drafts%rowtype;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then raise exception 'serializable required' using errcode = '55000'; end if;
  if target_location is null or base_revision is null or base_revision < 0 or enabled is null
     or security is null or security not in ('WPA', 'OPEN') or not nfc_private.is_pix_envelope(envelope) then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select l.organization_id into organization from public.locations l where l.id = target_location;
  if organization is null or not nfc_private.can_manage(organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into draft from public.nfc_location_wifi_drafts d where d.organization_id = organization and d.location_id = target_location for update;
  if coalesce(draft.draft_revision, 0) <> base_revision then raise exception 'stale revision' using errcode = 'PT409'; end if;
  if draft.id is null then
    insert into public.nfc_location_wifi_drafts(organization_id, location_id, draft_revision, enabled, security, envelope, created_by, updated_by)
      values (organization, target_location, 1, save_location_wifi_draft.enabled, save_location_wifi_draft.security, save_location_wifi_draft.envelope, uid, uid);
  else
    update public.nfc_location_wifi_drafts d set draft_revision = base_revision + 1, enabled = save_location_wifi_draft.enabled,
      security = save_location_wifi_draft.security, envelope = save_location_wifi_draft.envelope, updated_at = now(), updated_by = uid
      where d.organization_id = organization and d.location_id = target_location;
  end if;
  return jsonb_build_object('status', 'SAVED', 'revision', base_revision + 1);
end $$;

-- Publicar: copia o rascunho confirmado (revisoes base) para uma nova versao imutavel e troca a vigente na mesma
-- transacao. Rascunho desativado publica a AUSENCIA explicita (Wi-Fi sai do publico).
create function nfc_private.publish_location_wifi(target_location uuid, base_draft_revision bigint,
  base_publication_revision bigint, idempotency_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  organization uuid;
  draft public.nfc_location_wifi_drafts%rowtype;
  existing public.nfc_location_wifi_versions%rowtype;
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
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-wifi-publish-v1', uid::text, organization::text, target_location::text,
    base_draft_revision::text, base_publication_revision::text), 'UTF8')), 'hex');
  select * into existing from public.nfc_location_wifi_versions v where v.idempotency_key = publish_location_wifi.idempotency_key;
  if existing.id is not null then
    if existing.request_hash <> digest then raise exception 'idempotency conflict' using errcode = '23505'; end if;
    return jsonb_build_object('status', 'IDEMPOTENT_REPLAY', 'version', existing.version_number, 'enabled', existing.enabled);
  end if;
  select * into draft from public.nfc_location_wifi_drafts d where d.organization_id = organization and d.location_id = target_location for update;
  if draft.id is null or draft.draft_revision <> base_draft_revision or draft.publication_revision <> base_publication_revision then
    raise exception 'stale revision' using errcode = 'PT409';
  end if;
  next_number := draft.publication_revision + 1;
  insert into public.nfc_location_wifi_versions(organization_id, location_id, version_number, draft_id, draft_revision, enabled,
    security, envelope, idempotency_key, request_hash, published_by)
  values (organization, target_location, next_number, draft.id, draft.draft_revision, draft.enabled,
    case when draft.enabled then draft.security end, case when draft.enabled then draft.envelope end,
    publish_location_wifi.idempotency_key, digest, uid);
  update public.nfc_location_wifi_drafts d set publication_revision = next_number
    where d.organization_id = organization and d.location_id = target_location;
  return jsonb_build_object('status', 'PUBLISHED', 'version', next_number, 'enabled', draft.enabled);
end $$;
revoke all on function nfc_private.save_location_wifi_draft(uuid, bigint, boolean, text, jsonb),
  nfc_private.publish_location_wifi(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.save_location_wifi_draft(uuid, bigint, boolean, text, jsonb),
  nfc_private.publish_location_wifi(uuid, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_wifi_owner;
revoke nfc_wifi_owner from postgres;

create function public.nfc_save_location_wifi_draft(location_id uuid, base_revision bigint, enabled boolean, security text, envelope jsonb)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.save_location_wifi_draft($1, $2, $3, $4, $5) $$;
create function public.nfc_publish_location_wifi(location_id uuid, base_draft_revision bigint, base_publication_revision bigint, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_location_wifi($1, $2, $3, $4) $$;
revoke all on function public.nfc_save_location_wifi_draft(uuid, bigint, boolean, text, jsonb),
  public.nfc_publish_location_wifi(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_save_location_wifi_draft(uuid, bigint, boolean, text, jsonb),
  public.nfc_publish_location_wifi(uuid, bigint, bigint, text) to authenticated;

-- 6. Resolvedor: somente a versao VIGENTE e somente quando a placa resolve para MENU agora (mesmas regras do Pix).
grant select (organization_id, location_id, publication_revision) on public.nfc_location_wifi_drafts to nfc_resolver_owner;
grant select (id, organization_id, location_id, version_number, draft_revision, enabled, security, envelope)
  on public.nfc_location_wifi_versions to nfc_resolver_owner;
create policy nfc_location_wifi_drafts_resolver_owner_select on public.nfc_location_wifi_drafts for select to nfc_resolver_owner
  using (publication_revision > 0);
create policy nfc_location_wifi_versions_resolver_owner_select on public.nfc_location_wifi_versions for select to nfc_resolver_owner
  using (enabled);

grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
create function nfc_private.resolve_plate_wifi(code text) returns jsonb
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
  select v.id, v.version_number, v.draft_revision, v.security, v.envelope into version
    from public.nfc_location_wifi_drafts d join public.nfc_location_wifi_versions v
      on v.organization_id = d.organization_id and v.location_id = d.location_id and v.version_number = d.publication_revision
    where d.organization_id = organization and d.location_id = location and v.enabled;
  if version.id is null then return null; end if;
  return jsonb_build_object('version', version.id, 'organization', organization, 'location', location,
    'revision', version.draft_revision, 'security', version.security, 'envelope', version.envelope);
end $$;
revoke all on function nfc_private.resolve_plate_wifi(text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.resolve_plate_wifi(text) to nfc_resolver_executor;
reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

commit;
