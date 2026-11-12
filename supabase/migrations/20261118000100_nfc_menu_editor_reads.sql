-- V1 NFC, incremento 08D.1: leituras de seguranca do editor do Menu Digital (somente leitura, nenhuma escrita nova).
-- O CLIENTE continua SEM acesso a nfc_security_blocks (somente ADMIN le a tabela). As duas funcoes devolvem apenas
-- booleanos de bloqueio, sem motivo, autoria, datas ou identificadores de bloqueio.
-- (1) nfc_menu_draft_status: rascunho COMPLETO + revisoes numa unica visao (dono nfc_menu_owner, sem novos grants).
-- (2) nfc_menu_scope: alcance (scope_revision) + TODAS as placas associadas numa unica visao (dono
--     nfc_configuration_owner; unica ampliacao: plate_id dos bloqueios de PLACA da organizacao do chamador).
begin;

-- Leitura minima de bloqueios de PLACA para o dono de configuracao (alvo, placa e liberacao; sem motivo/autoria).
grant select (plate_id) on public.nfc_security_blocks to nfc_configuration_owner;
create policy nfc_security_blocks_configuration_owner_select_plate on public.nfc_security_blocks
  for select to nfc_configuration_owner
  using (target_type = 'PLATE' and nfc_private.can_manage(organization_id));

-- 1. Rascunho + revisoes (dono dos menus). STABLE: todas as leituras na mesma visao do banco.
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
create function nfc_private.menu_draft_status(target_menu uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  buttons jsonb;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if target_menu is null then raise exception 'invalid request' using errcode = '22023'; end if;
  -- RLS do dono: somente menus de organizacoes que o chamador pode gerir AGORA (vinculo/papel consultados no banco).
  select * into menu from public.nfc_menus m where m.id = target_menu;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('position', b.position, 'type', b.button_type, 'title', b.title,
      'destinationUrl', b.destination_url, 'visible', b.visible,
      'destinationBlocked', b.destination_url is not null and exists (select 1 from public.nfc_security_blocks s
        where s.organization_id = menu.organization_id and s.target_type = 'DESTINATION'
          and s.destination_url = b.destination_url and s.released_at is null)) order by b.position), '[]'::jsonb)
    into buttons
    from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
  return jsonb_build_object(
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'scopeRevision', menu.scope_revision,
      'currentPublicationId', menu.current_publication_id),
    'draft', jsonb_build_object('displayName', menu.display_name, 'description', menu.description, 'theme', menu.theme,
      'buttons', buttons));
end $$;
revoke all on function nfc_private.menu_draft_status(uuid) from public, anon, authenticated, service_role;
grant execute on function nfc_private.menu_draft_status(uuid) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

-- 2. Alcance + placas (dono de configuracao). Inclui TODAS as placas cuja configuracao vigente aponta para o menu
-- (PREPARED, ACTIVE, INACTIVE, bloqueadas). activeAndUnblocked descreve somente a PLACA; a utilidade do menu
-- (botao utilizavel) e avaliada a parte pela aplicacao a partir do rascunho/publicacao.
grant create on schema nfc_private to nfc_configuration_owner;
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
create function nfc_private.menu_scope(target_menu uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu_organization uuid;
  scope bigint;
  plates jsonb;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if target_menu is null then raise exception 'invalid request' using errcode = '22023'; end if;
  select m.organization_id, m.scope_revision into menu_organization, scope from public.nfc_menus m where m.id = target_menu;
  if menu_organization is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('plateId', t.id, 'publicCode', t.public_code, 'status', t.status,
      'locationId', t.location_id, 'plateBlocked', t.blocked, 'activeAndUnblocked', t.status = 'ACTIVE' and not t.blocked)
      order by t.public_code), '[]'::jsonb)
    into plates
    from (select p.id, p.public_code, p.status, p.location_id,
            exists (select 1 from public.nfc_security_blocks s where s.organization_id = p.organization_id
              and s.target_type = 'PLATE' and s.plate_id = p.id and s.released_at is null) as blocked
          from public.nfc_plates p join public.nfc_plate_configurations c
            on c.organization_id = p.organization_id and c.plate_id = p.id and c.id = p.current_configuration_id
              and c.revision = p.configuration_revision
          where p.organization_id = menu_organization and c.mode = 'MENU' and c.menu_id = target_menu) t;
  return jsonb_build_object('menuId', target_menu, 'scopeRevision', scope, 'plates', plates);
end $$;
revoke all on function nfc_private.menu_scope(uuid) from public, anon, authenticated, service_role;
grant execute on function nfc_private.menu_scope(uuid) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_configuration_owner;
revoke nfc_configuration_owner from postgres;

-- 3. Wrappers expostos: INVOKER, STABLE, sem logica propria.
create function public.nfc_menu_draft_status(menu_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select nfc_private.menu_draft_status($1) $$;
create function public.nfc_menu_scope(menu_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select nfc_private.menu_scope($1) $$;
revoke all on function public.nfc_menu_draft_status(uuid), public.nfc_menu_scope(uuid) from public, anon, authenticated, service_role;
grant execute on function public.nfc_menu_draft_status(uuid), public.nfc_menu_scope(uuid) to authenticated;

commit;
