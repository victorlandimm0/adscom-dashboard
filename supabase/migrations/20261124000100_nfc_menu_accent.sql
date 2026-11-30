-- V1 NFC, direcao "Chegada" etapa 4 (solucao aprovada em 24/11/2026): COR DO MENU confirmada e CONGELADA na publicacao.
-- A extracao automatica da foto e apenas SUGESTAO no editor; o estabelecimento confirma e o rascunho guarda o TRIO final ja
-- calculado (cor, texto sobre ela, tinta para icones/bordas). A publicacao copia o trio (imutavel pelo gatilho existente);
-- o resolvedor devolve somente o trio da publicacao VIGENTE e a pagina publica nao recalcula nada. Publicacoes antigas: sem
-- trio (Cobalt ADSCOM). Aditivo: nenhuma coluna ou regra existente muda; chave "accent" opcional no conteudo do rascunho.
-- Contraste validado no banco: texto da acao-heroi >= 4.5:1 e tinta >= 3.5:1 sobre a folha do tema (#F7F7F4 / #161921).
begin;

-- 1. Validacao de cor (funcoes puras, sem tabelas).
create function nfc_private.hex_luminance(color text) returns double precision
language sql immutable security invoker set search_path = '' as $$
  select 0.2126 * c[1] + 0.7152 * c[2] + 0.0722 * c[3]
  from (select array(select case when v <= 0.03928 then v / 12.92 else power((v + 0.055) / 1.055, 2.4) end
    from unnest(array[('x' || substr(color, 2, 2))::bit(8)::int, ('x' || substr(color, 4, 2))::bit(8)::int,
      ('x' || substr(color, 6, 2))::bit(8)::int]) with ordinality as t(raw, i), lateral (select raw / 255.0 as v) s order by i) as c) x
$$;
create function nfc_private.color_contrast(a text, b text) returns double precision
language sql immutable security invoker set search_path = '' as $$
  select (greatest(la, lb) + 0.05) / (least(la, lb) + 0.05)
  from (select nfc_private.hex_luminance(a) as la, nfc_private.hex_luminance(b) as lb) t
$$;
-- Trio inteiro ou nada; formato #RRGGBB maiusculo; contraste por tema.
create function nfc_private.is_menu_accent(theme text, color text, on_color text, ink_color text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select case
    when color is null and on_color is null and ink_color is null then true
    when color is null or on_color is null or ink_color is null or theme is null or theme not in ('LIGHT', 'DARK') then false
    when color !~ '^#[0-9A-F]{6}$' or on_color !~ '^#[0-9A-F]{6}$' or ink_color !~ '^#[0-9A-F]{6}$' then false
    else nfc_private.color_contrast(color, on_color) >= 4.5 - 1e-9
      and nfc_private.color_contrast(ink_color, case theme when 'LIGHT' then '#F7F7F4' else '#161921' end) >= 3.5 - 1e-9
  end
$$;
revoke all on function nfc_private.hex_luminance(text), nfc_private.color_contrast(text, text),
  nfc_private.is_menu_accent(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.hex_luminance(text), nfc_private.color_contrast(text, text),
  nfc_private.is_menu_accent(text, text, text, text) to nfc_menu_owner, nfc_configuration_owner;
-- As restricoes abaixo executam a validacao como o papel que grava a linha: dono dos menus (rascunho/publicacao) e dono das
-- configuracoes (avanca scope_revision). Funcoes puras, sem acesso a dados.

-- 2. Colunas (aditivas, nulas = Cobalt ADSCOM) com a mesma regra no rascunho e na publicacao.
alter table public.nfc_menus
  add column accent_color text, add column accent_on_color text, add column accent_ink_color text,
  add constraint nfc_menus_accent_check check (nfc_private.is_menu_accent(theme, accent_color, accent_on_color, accent_ink_color));
alter table public.nfc_menu_publications
  add column accent_color text, add column accent_on_color text, add column accent_ink_color text,
  add constraint nfc_menu_publications_accent_check check (nfc_private.is_menu_accent(theme, accent_color, accent_on_color, accent_ink_color));
grant update (accent_color, accent_on_color, accent_ink_color) on public.nfc_menus to nfc_menu_owner;
grant insert (accent_color, accent_on_color, accent_ink_color) on public.nfc_menu_publications to nfc_menu_owner;
grant select (accent_color, accent_on_color, accent_ink_color) on public.nfc_menu_publications to nfc_resolver_owner;

-- 3. Rascunho, leitura do rascunho e publicacao (dono nfc_menu_owner).
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
CREATE OR REPLACE FUNCTION nfc_private.save_menu_draft(target_menu uuid, base_revision bigint, content jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  button jsonb;
  positions integer[] := '{}';
  position_value integer;
  new_name text;
  new_description text;
  new_theme text;
  has_accent boolean;
  accent jsonb;
  google_count integer := 0;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_revision is null or base_revision not between 1 and 9007199254740990
     or content is null or jsonb_typeof(content) <> 'object'
     -- Cor do menu: chave "accent" OPCIONAL (ausente = mantem a cor atual do rascunho).
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(content) k)
        not in (array['buttons', 'description', 'displayName', 'theme'], array['accent', 'buttons', 'description', 'displayName', 'theme'])
     or jsonb_typeof(content -> 'buttons') <> 'array' or jsonb_array_length(content -> 'buttons') > 10
     or jsonb_typeof(content -> 'displayName') not in ('string', 'null')
     or jsonb_typeof(content -> 'description') not in ('string', 'null')
     or jsonb_typeof(content -> 'theme') <> 'string' or content ->> 'theme' not in ('LIGHT', 'DARK') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  new_name := content ->> 'displayName';
  new_description := content ->> 'description';
  new_theme := content ->> 'theme';
  has_accent := content ? 'accent';
  accent := content -> 'accent';
  -- Trio final ja calculado pelo servidor (cor, texto sobre ela e tinta); o banco revalida formato e contraste no tema.
  if has_accent and jsonb_typeof(accent) <> 'null' and (jsonb_typeof(accent) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(accent) k) is distinct from array['color', 'inkColor', 'onColor']
     or not nfc_private.is_menu_accent(new_theme, accent ->> 'color', accent ->> 'onColor', accent ->> 'inkColor')) then
    raise exception 'invalid accent' using errcode = '22023';
  end if;
  if (new_name is not null and not nfc_private.is_menu_text(new_name, 80))
     or (new_description is not null and not nfc_private.is_menu_text(new_description, 160)) then
    raise exception 'invalid text' using errcode = '22023';
  end if;
  for button in select value from jsonb_array_elements(content -> 'buttons') loop
    if jsonb_typeof(button) <> 'object'
       or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(button) k)
          is distinct from array['destinationUrl', 'position', 'title', 'type', 'visible']
       or jsonb_typeof(button -> 'position') <> 'number' or (button ->> 'position') !~ '^([1-9]|10)$'
       or jsonb_typeof(button -> 'type') <> 'string' or jsonb_typeof(button -> 'visible') <> 'boolean'
       or jsonb_typeof(button -> 'title') not in ('string', 'null')
       or jsonb_typeof(button -> 'destinationUrl') not in ('string', 'null') then
      raise exception 'invalid button' using errcode = '22023';
    end if;
    position_value := (button ->> 'position')::integer;
    if position_value = any(positions) then raise exception 'duplicate position' using errcode = '22023'; end if;
    positions := positions || position_value;
    -- 08F.1: Google aceito; os demais tipos fora dos 3 comuns continuam indisponiveis (falha fechada).
    if button ->> 'type' not in ('GOOGLE_REVIEW', 'WEBSITE', 'SCHEDULING', 'FOOD_MENU') then
      raise exception 'button type unavailable' using errcode = '22023';
    end if;
    if button ->> 'type' = 'GOOGLE_REVIEW' then
      -- Rotulo padronizado (sem titulo), link somente nos formatos oficiais aprovados, no maximo um por menu e,
      -- quando visivel, na posicao 1 (as constraints da tabela repetem as duas ultimas regras).
      google_count := google_count + 1;
      if google_count > 1 or button ->> 'title' is not null
         or ((button ->> 'visible')::boolean and position_value <> 1)
         or (button ->> 'destinationUrl' is not null and (not nfc_private.is_google_review_url(button ->> 'destinationUrl')
             or not nfc_private.is_https_destination(button ->> 'destinationUrl')
             or nfc_private.is_public_host_destination(button ->> 'destinationUrl'))) then
        raise exception 'invalid button content' using errcode = '22023';
      end if;
    elsif (button ->> 'title' is not null and not nfc_private.is_menu_text(button ->> 'title', 40))
       or (button ->> 'destinationUrl' is not null and (not nfc_private.is_https_destination(button ->> 'destinationUrl')
           or nfc_private.is_public_host_destination(button ->> 'destinationUrl'))) then
      raise exception 'invalid button content' using errcode = '22023';
    end if;
  end loop;

  -- RLS do dono tecnico so retorna menus de organizacoes que o chamador pode gerir.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if menu.draft_revision <> base_revision then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  delete from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
  insert into public.nfc_menu_draft_buttons(organization_id, menu_id, position, button_type, title, destination_url, visible)
  select menu.organization_id, menu.id, (e.value ->> 'position')::smallint, e.value ->> 'type', e.value ->> 'title',
    e.value ->> 'destinationUrl', (e.value ->> 'visible')::boolean
  from jsonb_array_elements(content -> 'buttons') e;
  update public.nfc_menus m set display_name = new_name, description = new_description, theme = new_theme,
    accent_color = case when has_accent then accent ->> 'color' else m.accent_color end,
    accent_on_color = case when has_accent then accent ->> 'onColor' else m.accent_on_color end,
    accent_ink_color = case when has_accent then accent ->> 'inkColor' else m.accent_ink_color end,
    draft_revision = base_revision + 1, updated_at = now(), updated_by = uid,
    draft_updated_at = now(), draft_updated_by = uid
    where m.id = menu.id and m.draft_revision = base_revision;
  if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  return jsonb_build_object('outcome', 'COMMITTED',
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id));
end $function$;

CREATE OR REPLACE FUNCTION nfc_private.menu_draft_status(target_menu uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'accent', case when menu.accent_color is null then null
        else jsonb_build_object('color', menu.accent_color, 'onColor', menu.accent_on_color, 'inkColor', menu.accent_ink_color) end,
      'buttons', buttons));
end $function$;

CREATE OR REPLACE FUNCTION nfc_private.publish_menu(target_menu uuid, base_draft_revision bigint, base_publication_revision bigint, base_scope_revision bigint, base_identity_revision bigint, base_location_identity_revision bigint, idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  previous public.nfc_menu_publications%rowtype;
  current_publication public.nfc_menu_publications%rowtype;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
  total integer;
  overrides integer;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_draft_revision is null or base_draft_revision not between 1 and 9007199254740991
     or base_publication_revision is null or base_publication_revision not between 0 and 9007199254740990
     or base_scope_revision is null or base_scope_revision not between 0 and 9007199254740991
     or base_identity_revision is null or base_identity_revision not between 1 and 9007199254740991
     or base_location_identity_revision is null or base_location_identity_revision not between 0 and 9007199254740991
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- A publicacao trava somente o menu (nunca placas): sem ciclo com a ordem placa -> menu.
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-publish-v4', uid::text, menu.organization_id::text,
    menu.id::text, base_draft_revision::text, base_publication_revision::text, base_scope_revision::text,
    base_identity_revision::text, base_location_identity_revision::text, idempotency_key),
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
       or menu.scope_revision <> base_scope_revision or menu.identity_revision <> base_identity_revision
       or menu.location_identity_revision <> base_location_identity_revision then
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
           and (case when b.button_type = 'GOOGLE_REVIEW'
                  -- 08F.1: Google completo = link oficial aprovado, sem titulo (rotulo padronizado).
                  then b.title is not null or b.destination_url is null or not nfc_private.is_google_review_url(b.destination_url)
                    or not nfc_private.is_https_destination(b.destination_url) or nfc_private.is_public_host_destination(b.destination_url)
                  else b.button_type not in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU')
                    or b.title is null or not nfc_private.is_menu_text(b.title, 40)
                    or b.destination_url is null or not nfc_private.is_https_destination(b.destination_url)
                    or nfc_private.is_public_host_destination(b.destination_url) end)) then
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
    -- M2.2: unidades com substituicao EFETIVA (foto propria, capa propria ou oculta). As demais herdam o padrao
    -- da MESMA publicacao. Lidas na mesma transacao serializavel, com o menu travado (o salvamento trava o menu antes).
    select count(*) into overrides from public.nfc_menu_location_identities l
      where l.organization_id = menu.organization_id and l.menu_id = menu.id and (l.profile_mode = 'REPLACE' or l.cover_mode <> 'INHERIT');
    -- Snapshot IMUTAVEL da identidade padrao copiado da MESMA linha travada (FOR UPDATE): foto, capa e enquadramento.
    insert into public.nfc_menu_publications(id, organization_id, menu_id, revision, draft_revision, display_name,
      description, theme, button_count, draft_updated_at, draft_updated_by, scope_revision, idempotency_key, request_hash, created_by,
      identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
      cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom, location_identity_revision, location_override_count,
      accent_color, accent_on_color, accent_ink_color)
    values (next_id, menu.organization_id, menu.id, base_publication_revision + 1, menu.draft_revision, menu.display_name,
      menu.description, menu.theme, total, menu.draft_updated_at, menu.draft_updated_by, menu.scope_revision,
      idempotency_key, digest, uid,
      menu.identity_revision, menu.profile_asset_id, menu.profile_focus_x, menu.profile_focus_y, menu.profile_zoom,
      menu.cover_asset_id, menu.cover_focus_x, menu.cover_focus_y, menu.cover_zoom, menu.location_identity_revision, overrides,
      menu.accent_color, menu.accent_on_color, menu.accent_ink_color);
    -- Identidade EFETIVA de cada unidade com substituicao, resolvida contra o padrao desta mesma revisao.
    insert into public.nfc_menu_publication_location_identities(organization_id, publication_id, location_id, location_revision,
      profile_mode, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom,
      cover_mode, cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom)
    select l.organization_id, next_id, l.location_id, l.revision,
      l.profile_mode,
      case when l.profile_mode = 'REPLACE' then l.profile_asset_id else menu.profile_asset_id end,
      case when l.profile_mode = 'REPLACE' then l.profile_focus_x else menu.profile_focus_x end,
      case when l.profile_mode = 'REPLACE' then l.profile_focus_y else menu.profile_focus_y end,
      case when l.profile_mode = 'REPLACE' then l.profile_zoom else menu.profile_zoom end,
      l.cover_mode,
      case l.cover_mode when 'REPLACE' then l.cover_asset_id when 'INHERIT' then menu.cover_asset_id end,
      case l.cover_mode when 'REPLACE' then l.cover_focus_x when 'INHERIT' then menu.cover_focus_x end,
      case l.cover_mode when 'REPLACE' then l.cover_focus_y when 'INHERIT' then menu.cover_focus_y end,
      case l.cover_mode when 'REPLACE' then l.cover_zoom when 'INHERIT' then menu.cover_zoom end
    from public.nfc_menu_location_identities l
    where l.organization_id = menu.organization_id and l.menu_id = menu.id and (l.profile_mode = 'REPLACE' or l.cover_mode <> 'INHERIT');
    insert into public.nfc_menu_publication_buttons(organization_id, publication_id, position, button_type, title,
      destination_url, visible)
    select b.organization_id, next_id, b.position, b.button_type, b.title, b.destination_url, b.visible
      from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    -- updated_* registram a ultima alteracao do menu (rascunho OU ponteiro); a policy exige o autor atual.
    -- draft_updated_* NAO mudam: a autoria do rascunho e preservada e copiada para a publicacao.
    update public.nfc_menus m set current_publication_id = next_id, publication_revision = base_publication_revision + 1,
      updated_at = now(), updated_by = uid
      where m.id = menu.id and m.publication_revision = base_publication_revision and m.draft_revision = base_draft_revision
        and m.scope_revision = base_scope_revision and m.identity_revision = base_identity_revision
        and m.location_identity_revision = base_location_identity_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  select * into current_publication from public.nfc_menu_publications p where p.id = menu.current_publication_id;
  return jsonb_build_object('outcome', outcome, 'publicationId', coalesce(previous.id, next_id),
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id,
      'scopeRevision', menu.scope_revision, 'identityRevision', menu.identity_revision,
      'locationIdentityRevision', menu.location_identity_revision),
    'current', jsonb_build_object('id', current_publication.id, 'revision', current_publication.revision,
      'draftRevision', current_publication.draft_revision, 'scopeRevision', current_publication.scope_revision,
      'identityRevision', current_publication.identity_revision,
      'locationIdentityRevision', current_publication.location_identity_revision));
end $function$;

reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

-- 4. Resolvedor (dono nfc_resolver_owner): trio SOMENTE da publicacao vigente.
grant create on schema nfc_private to nfc_resolver_owner;
grant nfc_resolver_owner to postgres with inherit false, set true;
set local role nfc_resolver_owner;
CREATE OR REPLACE FUNCTION nfc_private.resolve_plate_effective(code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  unavailable constant jsonb := jsonb_build_object('kind', 'UNAVAILABLE');
  found_plate uuid; plate_organization uuid; plate_status text; config_id uuid; config_revision bigint;
  config_mode text; destination text; config_menu uuid;
  current_publication uuid; publication_name text; publication_description text; publication_theme text; buttons jsonb; publication_accent jsonb;
  config_location uuid; pub record; unit record; has_unit boolean := false;
  profile_asset uuid; profile_framing jsonb; cover_asset uuid; cover_framing jsonb; identity jsonb := 'null'::jsonb; assets jsonb := 'null'::jsonb;
  profile_version text; cover_version text;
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
  select c.mode, c.destination_url, c.menu_id, c.location_id into config_mode, destination, config_menu, config_location from public.nfc_plate_configurations c
    where c.id = config_id and c.organization_id = plate_organization and c.plate_id = found_plate
      and c.revision = config_revision;
  if config_mode is null then return unavailable; end if;

  -- DIRECT: exatamente o comportamento do incremento 7.
  if config_mode = 'DIRECT' then
    if not nfc_private.is_https_destination(destination) or nfc_private.is_public_host_destination(destination) then
      return unavailable;
    end if;
    if exists (select 1 from public.nfc_security_blocks b where b.organization_id = plate_organization
               and b.target_type = 'DESTINATION' and b.destination_url = destination and b.released_at is null) then
      return unavailable;
    end if;
    return jsonb_build_object('kind', 'REDIRECT', 'url', destination);
  end if;
  if config_mode <> 'MENU' or config_menu is null then return unavailable; end if;

  -- MENU (C1): somente a publicacao VIGENTE do menu da MESMA organizacao da placa.
  select p.id, p.display_name, p.description, p.theme,
      case when p.accent_color is null then null
        else jsonb_build_object('color', p.accent_color, 'onColor', p.accent_on_color, 'inkColor', p.accent_ink_color) end
    into current_publication, publication_name, publication_description, publication_theme, publication_accent
    from public.nfc_menus m join public.nfc_menu_publications p
      on p.organization_id = m.organization_id and p.menu_id = m.id and p.id = m.current_publication_id
        and p.revision = m.publication_revision
    where m.organization_id = plate_organization and m.id = config_menu;
  if current_publication is null then return unavailable; end if;
  -- Botoes visiveis, validos e SEM bloqueio aberto agora (bloqueio nunca altera a publicacao: so filtra).
  select jsonb_agg(jsonb_build_object('type', b.button_type, 'title', b.title, 'url', b.destination_url) order by b.position)
    into buttons
    from public.nfc_menu_publication_buttons b
    where b.organization_id = plate_organization and b.publication_id = current_publication and b.visible
      and ((b.button_type in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU') and b.title is not null)
        or (b.button_type = 'GOOGLE_REVIEW' and b.title is null and nfc_private.is_google_review_url(b.destination_url)))
      and nfc_private.is_https_destination(b.destination_url) and not nfc_private.is_public_host_destination(b.destination_url)
      and not exists (select 1 from public.nfc_security_blocks s where s.organization_id = plate_organization
        and s.target_type = 'DESTINATION' and s.destination_url = b.destination_url and s.released_at is null);
  if buttons is null then return unavailable; end if;
  -- M3.0: identidade EFETIVA, somente do PUBLICADO. Linha da unidade da configuracao (se houver) ou padrao da MESMA
  -- publicacao. Publicacao sem identidade (anterior ao M2.1): identidade nula (a pagina mostra a inicial).
  -- Somente as colunas concedidas ao dono do resolvedor (nunca chaves de idempotencia, autoria ou hashes de pedido).
  select p.identity_revision, p.profile_asset_id, p.profile_focus_x, p.profile_focus_y, p.profile_zoom,
      p.cover_asset_id, p.cover_focus_x, p.cover_focus_y, p.cover_zoom
    into pub from public.nfc_menu_publications p where p.organization_id = plate_organization and p.id = current_publication;
  if pub.identity_revision is not null then
    if config_location is not null then
      select u.publication_id, u.profile_asset_id, u.profile_focus_x, u.profile_focus_y, u.profile_zoom,
          u.cover_asset_id, u.cover_focus_x, u.cover_focus_y, u.cover_zoom
        into unit from public.nfc_menu_publication_location_identities u
        where u.organization_id = plate_organization and u.publication_id = current_publication and u.location_id = config_location;
      has_unit := found;
    end if;
    if has_unit then
      profile_asset := unit.profile_asset_id;
      profile_framing := jsonb_build_object('focusX', unit.profile_focus_x, 'focusY', unit.profile_focus_y, 'zoom', unit.profile_zoom);
      cover_asset := unit.cover_asset_id;
      cover_framing := case when unit.cover_asset_id is null then null
        else jsonb_build_object('focusX', unit.cover_focus_x, 'focusY', unit.cover_focus_y, 'zoom', unit.cover_zoom) end;
    else
      profile_asset := pub.profile_asset_id;
      profile_framing := jsonb_build_object('focusX', pub.profile_focus_x, 'focusY', pub.profile_focus_y, 'zoom', pub.profile_zoom);
      cover_asset := pub.cover_asset_id;
      cover_framing := case when pub.cover_asset_id is null then null
        else jsonb_build_object('focusX', pub.cover_focus_x, 'focusY', pub.cover_focus_y, 'zoom', pub.cover_zoom) end;
    end if;
    -- Versao publica = prefixo do sha256 do CONTEUDO (nunca IDs ou caminhos).
    select left(a.content_sha256, 16) into profile_version from public.nfc_identity_assets a
      where a.organization_id = plate_organization and a.id = profile_asset;
    if cover_asset is not null then
      select left(a.content_sha256, 16) into cover_version from public.nfc_identity_assets a
        where a.organization_id = plate_organization and a.id = cover_asset;
    end if;
    if profile_version is null or (cover_asset is not null and cover_version is null) then return unavailable; end if;
    identity := jsonb_build_object('profile', jsonb_build_object('version', profile_version, 'framing', profile_framing),
      'cover', case when cover_asset is null then null else jsonb_build_object('version', cover_version, 'framing', cover_framing) end);
    assets := jsonb_build_object('organization', plate_organization, 'PROFILE', profile_asset, 'COVER', cover_asset);
  end if;
  return jsonb_build_object('kind', 'MENU', 'menu', jsonb_build_object('name', publication_name,
    'description', publication_description, 'theme', publication_theme, 'accent', publication_accent, 'buttons', buttons, 'identity', identity), '_assets', assets);
end $function$;

reset role;
revoke create on schema nfc_private from nfc_resolver_owner;
revoke nfc_resolver_owner from postgres;

commit;
