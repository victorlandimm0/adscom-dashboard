-- V1 NFC, identidade do menu, incremento M1.6 (docs/nfc-identidade-schema.md, secoes 12 e 13): gravacao segura das
-- imagens-mestre por um GRAVADOR tecnico (usuario comum do Supabase Auth, sem vinculo empresarial nem papel global).
-- (1) registro privado de gravadores por ambiente, com travas contra elevacao; (2) policies minimas do bucket privado:
--     INSERT so do gravador e so no padrao; SELECT/DELETE do gravador so dos PROPRIOS objetos nao registrados (limpeza
--     sem chave administrativa); NENHUM UPDATE (sem upsert/move); (3) registro do ativo chamado com o JWT do USUARIO:
--     revalida can_manage, exige objeto existente gravado por gravador (prova de processamento = posse da credencial
--     do gravador, exclusiva do servidor; metadados declarados sao apenas descritivos) e copia formato do Storage;
--     (4) candidatos a orfao (sem registro, mais de 24 h), sem rotina periodica.
-- Dono tecnico DEDICADO (nfc_identity_storage_owner): separa o Storage do dono dos menus (M5 e M1 preservados).
-- Fora do M1.6: endpoint de upload, editor, entrega publica, resolvedor e rotina periodica de limpeza.
begin;

-- 1. Dono tecnico do Storage: sem login, sem BYPASSRLS.
create role nfc_identity_storage_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant usage on schema nfc_private to nfc_identity_storage_owner;
grant usage on schema public to nfc_identity_storage_owner;
grant usage on schema storage to nfc_identity_storage_owner;

-- 2. Registro de gravadores (um ou mais usuarios de Auth por ambiente). Preenchido SOMENTE pelo proprietario
-- (preparacao do ambiente). Nenhum papel de aplicacao le ou escreve.
create table nfc_private.identity_storage_writers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table nfc_private.identity_storage_writers enable row level security;
revoke all on table nfc_private.identity_storage_writers from public, anon, authenticated, service_role;
grant select on nfc_private.identity_storage_writers to nfc_identity_storage_owner;
create policy identity_storage_writers_owner_select on nfc_private.identity_storage_writers for select
  to nfc_identity_storage_owner using (true);

-- Trava 1 (INVOKER, avaliada pelo proprietario que preenche a tabela, sem RLS): quem ja tem vinculo ou papel
-- global nao vira gravador.
create function nfc_private.guard_identity_storage_writer() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.organization_members m where m.user_id = new.user_id)
     or exists (select 1 from public.user_global_roles g where g.user_id = new.user_id) then
    raise exception 'identity storage writer must not have links or global roles' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger identity_storage_writers_guard before insert or update on nfc_private.identity_storage_writers
  for each row execute function nfc_private.guard_identity_storage_writer();
revoke all on function nfc_private.guard_identity_storage_writer() from public, anon, authenticated, service_role;

-- 3. Acesso minimo do dono tecnico.
-- Ativos: leitura do necessario (idempotencia e "objeto registrado?") e registro com autoria do chamador.
grant select (id, organization_id, master_object, format, width, height) on public.nfc_identity_assets to nfc_identity_storage_owner;
grant insert (id, organization_id, master_object, content_sha256, format, width, height, created_by)
  on public.nfc_identity_assets to nfc_identity_storage_owner;
create policy nfc_identity_assets_storage_owner_select on public.nfc_identity_assets for select
  to nfc_identity_storage_owner using (true);
create policy nfc_identity_assets_storage_owner_insert on public.nfc_identity_assets for insert
  to nfc_identity_storage_owner
  with check (nfc_private.can_manage(organization_id) and created_by = (select nfc_private.request_uid()));
-- Storage: leitura minima das mestres e "toque" do objeto no registro. Uma trava so de bloqueio (FOR SHARE/UPDATE)
-- NAO basta: a exclusao concorrente que ja passou pela policy espera e apaga sem reavaliar. Uma ATUALIZACAO real cria
-- nova versao da linha e obriga a exclusao a reavaliar a policy (EvalPlanQual), que ve o registro confirmado.
-- O dono so altera last_accessed_at, e somente nas mestres.
grant select (bucket_id, name, owner_id, metadata, user_metadata, created_at) on storage.objects to nfc_identity_storage_owner;
grant update (last_accessed_at) on storage.objects to nfc_identity_storage_owner;
create policy nfc_identity_masters_storage_owner_select on storage.objects for select to nfc_identity_storage_owner
  using (bucket_id = 'nfc-identity-masters');
create policy nfc_identity_masters_storage_owner_touch on storage.objects for update to nfc_identity_storage_owner
  using (bucket_id = 'nfc-identity-masters') with check (bucket_id = 'nfc-identity-masters');
-- Helpers do dono de configuracao liberados pelo PROPRIO dono (mesmo padrao do 08A).
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
grant execute on function nfc_private.request_uid(), nfc_private.is_global_admin(), nfc_private.is_current_member(uuid),
  nfc_private.can_manage(uuid) to nfc_identity_storage_owner;
reset role;
revoke nfc_configuration_owner from postgres;
-- can_manage e INVOKER: o dono le SOMENTE as proprias linhas do chamador (mesmo recorte dos demais donos tecnicos).
grant select on public.organization_members, public.user_global_roles to nfc_identity_storage_owner;
create policy organization_members_select_own_for_nfc_identity_storage_owner on public.organization_members
  for select to nfc_identity_storage_owner using (user_id = (select nfc_private.request_uid()));
create policy user_global_roles_select_own_for_nfc_identity_storage_owner on public.user_global_roles
  for select to nfc_identity_storage_owner using (user_id = (select nfc_private.request_uid()));

-- 4. Funcoes do dono tecnico. Codigos: 42501 negado, 22023 pedido invalido, PT409 conflito, 55000 isolamento.
grant create on schema nfc_private to nfc_identity_storage_owner;
grant nfc_identity_storage_owner to postgres with inherit false, set true;
set local role nfc_identity_storage_owner;
alter default privileges revoke execute on functions from public;

create function nfc_private.is_identity_storage_writer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nfc_private.identity_storage_writers w where w.user_id = nfc_private.request_uid())
$$;

-- VOLATILE de proposito: na reavaliacao de uma exclusao concorrente (EvalPlanQual), enxerga o registro ja confirmado.
create function nfc_private.identity_object_registered(object_name text) returns boolean
language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from public.nfc_identity_assets a
    where a.master_object = object_name and a.organization_id::text = split_part(object_name, '/', 1))
$$;

-- Trava 2 (DEFINER): gravador nao pode receber vinculo empresarial nem papel global.
create function nfc_private.deny_identity_writer_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from nfc_private.identity_storage_writers w where w.user_id = new.user_id) then
    raise exception 'identity storage writer cannot be linked' using errcode = '23514';
  end if;
  return new;
end $$;

-- Registro do ativo, chamado com o JWT do USUARIO depois que o servidor processou e o gravador gravou o objeto.
create function nfc_private.register_identity_asset(target_organization uuid, target_asset uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  prefix text;
  found_name text;
  found_owner text;
  found_meta jsonb;
  declared jsonb;
  ext text;
  asset_format text;
  existing record;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_organization is null or target_asset is null then raise exception 'invalid request' using errcode = '22023'; end if;
  -- Autorizacao consultada no banco a cada chamada (revogacao vale mesmo com JWT antigo).
  if not nfc_private.can_manage(target_organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  prefix := target_organization::text || '/' || target_asset::text || '/';
  -- Exatamente um objeto do ativo, TOCADO (nova versao da linha) ate o fim da transacao: exclusao concorrente espera e
  -- reavalia a policy (ve o registro) ou, se veio antes, este registro falha por serializacao (erro do proprio PostgreSQL, nunca levantado aqui).
  begin
    update storage.objects o set last_accessed_at = now()
      where o.bucket_id = 'nfc-identity-masters' and o.name in (prefix || 'master.webp', prefix || 'master.png', prefix || 'master.jpg')
      returning o.name, o.owner_id, o.metadata, o.user_metadata into strict found_name, found_owner, found_meta, declared;
  exception when no_data_found or too_many_rows then
    raise exception 'object not registrable' using errcode = '22023';
  end;
  -- Prova de processamento: o objeto foi gravado por um gravador (credencial exclusiva do servidor).
  if found_owner is null or not exists (select 1 from nfc_private.identity_storage_writers w where w.user_id::text = found_owner) then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  -- Formato pelo Storage (tipo aceito pelo bucket) e coerente com a extensao.
  ext := substring(found_name from '\.([a-z]+)$');
  asset_format := case ext when 'webp' then 'webp' when 'png' then 'png' when 'jpg' then 'jpeg' end;
  if asset_format is null or found_meta ->> 'mimetype' is distinct from 'image/' || asset_format
     or coalesce(found_meta ->> 'size', '') !~ '^[1-9][0-9]*$' then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  -- Metadados DECLARADOS pelo gravador: so dados descritivos, validados quanto a forma.
  -- Comparacoes NULL-seguras: chave ausente precisa recusar (NULL nao pode virar "valido").
  if jsonb_typeof(declared) is distinct from 'object'
     or jsonb_typeof(declared -> 'sha256') is distinct from 'string' or coalesce(declared ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(declared -> 'width') is distinct from 'number' or coalesce(declared ->> 'width', '') !~ '^[1-9][0-9]{0,8}$'
     or jsonb_typeof(declared -> 'height') is distinct from 'number' or coalesce(declared ->> 'height', '') !~ '^[1-9][0-9]{0,8}$' then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  select a.id, a.organization_id, a.master_object, a.format, a.width, a.height into existing
    from public.nfc_identity_assets a where a.id = target_asset;
  if found then
    if existing.organization_id = target_organization and existing.master_object = found_name then
      return jsonb_build_object('outcome', 'IDEMPOTENT_REPLAY', 'asset', jsonb_build_object('id', existing.id,
        'organizationId', existing.organization_id, 'format', existing.format, 'width', existing.width, 'height', existing.height));
    end if;
    raise exception 'asset conflict' using errcode = '22023';
  end if;
  begin
    insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
    values (target_asset, target_organization, found_name, declared ->> 'sha256', asset_format,
      (declared ->> 'width')::integer, (declared ->> 'height')::integer, uid);
  exception when unique_violation then
    raise exception 'registration conflict' using errcode = 'PT409';
  end;
  return jsonb_build_object('outcome', 'COMMITTED', 'asset', jsonb_build_object('id', target_asset,
    'organizationId', target_organization, 'format', asset_format,
    'width', (declared ->> 'width')::integer, 'height', (declared ->> 'height')::integer));
end $$;

-- Candidatos a orfao: objetos de gravador sem registro ha mais de 24 h (parametro inicial APROVADO).
-- Somente o gravador consulta; nenhuma rotina periodica nesta etapa.
create function nfc_private.identity_orphan_candidates() returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not nfc_private.is_identity_storage_writer() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select o.name from storage.objects o
    where o.bucket_id = 'nfc-identity-masters' and o.created_at < now() - interval '24 hours'
      and exists (select 1 from nfc_private.identity_storage_writers w where w.user_id::text = o.owner_id)
      and not exists (select 1 from public.nfc_identity_assets a where a.master_object = o.name)
    order by o.name;
end $$;

revoke all on function nfc_private.is_identity_storage_writer(), nfc_private.identity_object_registered(text),
  nfc_private.deny_identity_writer_link(), nfc_private.register_identity_asset(uuid, uuid), nfc_private.identity_orphan_candidates()
  from public, anon, authenticated, service_role;
-- As policies de Storage sao avaliadas como authenticated: os dois helpers booleanos precisam de EXECUTE.
grant execute on function nfc_private.is_identity_storage_writer(), nfc_private.identity_object_registered(text),
  nfc_private.register_identity_asset(uuid, uuid), nfc_private.identity_orphan_candidates() to authenticated;
-- O proprietario das tabelas cria os triggers abaixo.
grant execute on function nfc_private.deny_identity_writer_link() to postgres;
reset role;
revoke create on schema nfc_private from nfc_identity_storage_owner;
revoke nfc_identity_storage_owner from postgres;

create trigger organization_members_deny_identity_writer before insert or update of user_id on public.organization_members
  for each row execute function nfc_private.deny_identity_writer_link();
create trigger user_global_roles_deny_identity_writer before insert or update of user_id on public.user_global_roles
  for each row execute function nfc_private.deny_identity_writer_link();

-- 5. Policies do bucket das mestres para o gravador (a leitura de membro/ADMIN do M1.5 continua igual).
create policy nfc_identity_masters_insert_writer on storage.objects for insert to authenticated
  with check (
    bucket_id = 'nfc-identity-masters'
    and nfc_private.is_identity_storage_writer()
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/master\.(webp|png|jpg)$'
  );
-- A API do Storage exige SELECT para excluir: o gravador le e exclui SOMENTE os proprios objetos ainda nao registrados.
create policy nfc_identity_masters_select_writer_orphan on storage.objects for select to authenticated
  using (
    bucket_id = 'nfc-identity-masters'
    and nfc_private.is_identity_storage_writer()
    and owner_id = (select auth.uid())::text
    and not nfc_private.identity_object_registered(name)
  );
create policy nfc_identity_masters_delete_writer_orphan on storage.objects for delete to authenticated
  using (
    bucket_id = 'nfc-identity-masters'
    and nfc_private.is_identity_storage_writer()
    and owner_id = (select auth.uid())::text
    and not nfc_private.identity_object_registered(name)
  );

-- 6. Wrappers expostos: INVOKER, sem logica propria; registro declara SERIALIZABLE.
create function public.nfc_register_identity_asset(organization_id uuid, asset_id uuid)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.register_identity_asset($1, $2) $$;
create function public.nfc_identity_orphan_candidates()
returns setof text language sql stable security invoker set search_path = ''
as $$ select nfc_private.identity_orphan_candidates() $$;
revoke all on function public.nfc_register_identity_asset(uuid, uuid), public.nfc_identity_orphan_candidates()
  from public, anon, authenticated, service_role;
grant execute on function public.nfc_register_identity_asset(uuid, uuid), public.nfc_identity_orphan_candidates() to authenticated;

commit;
