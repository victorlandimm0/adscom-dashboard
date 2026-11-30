-- V1 NFC, identidade do menu, incremento M2.1 (docs/nfc-identidade-schema.md, secao 16): publicacao da identidade padrao.
-- (1) snapshot IMUTAVEL da identidade (foto, capa e enquadramento) em nfc_menu_publications, colunas NULAS para as
--     publicacoes antigas (sem foto, preservadas); FKs compostas pela empresa impedem ativo de outra empresa;
-- (2) nfc_publish_menu ganha base_identity_revision (PT409 quando a identidade mudou desde a revisao) e exige foto de
--     perfil em NOVAS publicacoes (PT422); a assinatura anterior (sem identidade) e removida;
-- (3) ativos referenciados por qualquer publicacao ficam fora da limpeza de nao referenciados.
-- Fora do M2.1: resolvedor/entrega publica (o papel do resolvedor NAO le as colunas novas), substituicoes por unidade
-- (M2.2; nao entram no snapshot), Pix, Wi-Fi e barra P3.
begin;

-- 1. Snapshot da identidade. Imutavel pelo gatilho existente (deny_menu_publication_mutation).
alter table public.nfc_menu_publications
  add column identity_revision bigint,
  add column profile_asset_id uuid,
  add column profile_focus_x numeric,
  add column profile_focus_y numeric,
  add column profile_zoom numeric,
  add column cover_asset_id uuid,
  add column cover_focus_x numeric,
  add column cover_focus_y numeric,
  add column cover_zoom numeric,
  -- Antiga: sem identidade alguma. Nova: revisao da identidade e foto obrigatorias.
  add constraint nfc_menu_publications_identity_check check (
    (identity_revision is null and profile_asset_id is null and cover_asset_id is null)
    or (identity_revision is not null and identity_revision between 1 and 9007199254740991 and profile_asset_id is not null)),
  add constraint nfc_menu_publications_profile_framing_check check (
    (profile_asset_id is null and profile_focus_x is null and profile_focus_y is null and profile_zoom is null)
    or (profile_asset_id is not null and profile_focus_x is not null and profile_focus_y is not null and profile_zoom is not null
        and profile_focus_x between 0 and 1 and profile_focus_y between 0 and 1 and profile_zoom >= 1)),
  add constraint nfc_menu_publications_cover_framing_check check (
    (cover_asset_id is null and cover_focus_x is null and cover_focus_y is null and cover_zoom is null)
    or (cover_asset_id is not null and cover_focus_x is not null and cover_focus_y is not null and cover_zoom is not null
        and cover_focus_x between 0 and 1 and cover_focus_y between 0 and 1 and cover_zoom >= 1)),
  add constraint nfc_menu_publications_profile_asset_fkey foreign key (organization_id, profile_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable,
  add constraint nfc_menu_publications_cover_asset_fkey foreign key (organization_id, cover_asset_id)
    references public.nfc_identity_assets(organization_id, id) match simple on delete restrict on update no action not deferrable;
create index nfc_menu_publications_profile_asset_idx on public.nfc_menu_publications (organization_id, profile_asset_id)
  where profile_asset_id is not null;
create index nfc_menu_publications_cover_asset_idx on public.nfc_menu_publications (organization_id, cover_asset_id)
  where cover_asset_id is not null;
-- Somente o dono dos menus grava o snapshot (INSERT); leitura de membros/ADMIN pela RLS existente. Resolvedor: sem grant.
grant insert (identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom, cover_asset_id, cover_focus_x,
  cover_focus_y, cover_zoom) on public.nfc_menu_publications to nfc_menu_owner;

-- 2. Marcacao de referencia considera tambem as publicacoes.
create or replace function nfc_private.track_identity_asset_references() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  added uuid[] := array_remove(array[new.profile_asset_id, new.cover_asset_id], null);
  removed uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then
    removed := array_remove(array[old.profile_asset_id, old.cover_asset_id], null);
  end if;
  update public.nfc_identity_assets a set unreferenced_since = null
    where a.organization_id = new.organization_id and a.id = any(added) and a.unreferenced_since is not null;
  update public.nfc_identity_assets a set unreferenced_since = now()
    where a.organization_id = new.organization_id and a.id = any(removed) and not (a.id = any(added))
      and a.unreferenced_since is null
      and not exists (select 1 from public.nfc_menus m where m.organization_id = a.organization_id
        and (m.profile_asset_id = a.id or m.cover_asset_id = a.id))
      and not exists (select 1 from public.nfc_menu_location_identities l where l.organization_id = a.organization_id
        and (l.profile_asset_id = a.id or l.cover_asset_id = a.id))
      -- M2.1: ativo de qualquer publicacao (vigente ou historica) continua referenciado (fora da limpeza de 15 dias).
      and not exists (select 1 from public.nfc_menu_publications p where p.organization_id = a.organization_id
        and (p.profile_asset_id = a.id or p.cover_asset_id = a.id));
  return null;
end $$;

-- 3. Nova assinatura da publicacao (wrapper e corpo); a anterior, sem identidade, e removida.
drop function public.nfc_publish_menu(uuid, bigint, bigint, bigint, text);
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
drop function nfc_private.publish_menu(uuid, bigint, bigint, bigint, text);
create function nfc_private.publish_menu(target_menu uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, base_identity_revision bigint, idempotency_key text)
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
     or base_identity_revision is null or base_identity_revision not between 1 and 9007199254740991
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- A publicacao trava somente o menu (nunca placas): sem ciclo com a ordem placa -> menu.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-publish-v3', uid::text, menu.organization_id::text,
    menu.id::text, base_draft_revision::text, base_publication_revision::text, base_scope_revision::text,
    base_identity_revision::text, idempotency_key),
    'UTF8')), 'hex');

  select * into previous from public.nfc_menu_publications p where p.idempotency_key = publish_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.menu_id <> menu.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    -- Rascunho, publicacao vigente, ALCANCE (todas as placas associadas) e IDENTIDADE precisam ser os revisados.
    if menu.draft_revision <> base_draft_revision or menu.publication_revision <> base_publication_revision
       or menu.scope_revision <> base_scope_revision or menu.identity_revision <> base_identity_revision then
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
    -- M2.1: foto de perfil OBRIGATORIA em novas publicacoes (publicacoes antigas sem foto continuam validas).
    -- Ativos precisam existir na MESMA empresa (as FKs compostas tambem garantem; aqui a recusa e explicita).
    if menu.profile_asset_id is null
       or not exists (select 1 from public.nfc_identity_assets a where a.organization_id = menu.organization_id and a.id = menu.profile_asset_id)
       or (menu.cover_asset_id is not null
         and not exists (select 1 from public.nfc_identity_assets a where a.organization_id = menu.organization_id and a.id = menu.cover_asset_id)) then
      raise exception 'menu not publishable' using errcode = 'PT422';
    end if;
    if exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id and b.visible
           and nfc_private.configuration_destination_blocked(menu.organization_id, b.destination_url)) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    -- Snapshot IMUTAVEL da identidade padrao copiado da MESMA linha travada (FOR UPDATE): foto, capa e enquadramento.
    insert into public.nfc_menu_publications(id, organization_id, menu_id, revision, draft_revision, display_name,
      description, theme, button_count, draft_updated_at, draft_updated_by, scope_revision, idempotency_key, request_hash, created_by,
      identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
      cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom)
    values (next_id, menu.organization_id, menu.id, base_publication_revision + 1, menu.draft_revision, menu.display_name,
      menu.description, menu.theme, total, menu.draft_updated_at, menu.draft_updated_by, menu.scope_revision,
      idempotency_key, digest, uid,
      menu.identity_revision, menu.profile_asset_id, menu.profile_focus_x, menu.profile_focus_y, menu.profile_zoom,
      menu.cover_asset_id, menu.cover_focus_x, menu.cover_focus_y, menu.cover_zoom);
    insert into public.nfc_menu_publication_buttons(organization_id, publication_id, position, button_type, title,
      destination_url, visible)
    select b.organization_id, next_id, b.position, b.button_type, b.title, b.destination_url, b.visible
      from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    -- updated_* registram a ultima alteracao do menu (rascunho OU ponteiro); a policy exige o autor atual.
    -- draft_updated_* NAO mudam: a autoria do rascunho e preservada e copiada para a publicacao.
    update public.nfc_menus m set current_publication_id = next_id, publication_revision = base_publication_revision + 1,
      updated_at = now(), updated_by = uid
      where m.id = menu.id and m.publication_revision = base_publication_revision and m.draft_revision = base_draft_revision
        and m.scope_revision = base_scope_revision and m.identity_revision = base_identity_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  select * into current_publication from public.nfc_menu_publications p where p.id = menu.current_publication_id;
  return jsonb_build_object('outcome', outcome, 'publicationId', coalesce(previous.id, next_id),
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id,
      'scopeRevision', menu.scope_revision, 'identityRevision', menu.identity_revision),
    'current', jsonb_build_object('id', current_publication.id, 'revision', current_publication.revision,
      'draftRevision', current_publication.draft_revision, 'scopeRevision', current_publication.scope_revision,
      'identityRevision', current_publication.identity_revision));
end $$;
revoke all on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.publish_menu(uuid, bigint, bigint, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

create function public.nfc_publish_menu(menu_id uuid, base_draft_revision bigint, base_publication_revision bigint,
  base_scope_revision bigint, base_identity_revision bigint, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_menu($1, $2, $3, $4, $5, $6) $$;
revoke all on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_publish_menu(uuid, bigint, bigint, bigint, bigint, text) to authenticated;

commit;
