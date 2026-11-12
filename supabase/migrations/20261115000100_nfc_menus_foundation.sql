-- V1 NFC, incremento 08A: fundacao de dados do Menu Digital Inteligente.
-- P1: rascunho mutavel por menu + publicacoes completas e imutaveis + ponteiro da vigente, trocado na
-- mesma transacao. P2: revisao monotonica do rascunho, publicacao com revisoes esperadas e idempotencia.
-- Mesmo padrao dos incrementos anteriores: wrapper INVOKER serializable -> corpo DEFINER privado de dono
-- tecnico EXCLUSIVO (M5: nfc_menu_owner nunca toca placas/configuracoes).
-- Fora do 08A: placas usando menus (modo MENU), alcance, resolver, interface, logo/Storage, canais,
-- tipos alem de WEBSITE/SCHEDULING/FOOD_MENU (Google previsto estruturalmente, cadastro indisponivel - M3),
-- Pix/Wi-Fi, eventos e exclusao de menus.
begin;

-- 1. Dono tecnico exclusivo dos menus: sem login, sem BYPASSRLS, sem tabelas.
create role nfc_menu_owner nologin noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant usage on schema nfc_private to nfc_menu_owner;
grant usage on schema public to nfc_menu_owner;

-- 2. Texto do menu (nome, descricao, titulo): Unicode NFC, contagem por PONTOS DE CODIGO (char_length em
-- UTF-8), linha unica (D1). Recusa controles C0/C1 (inclui quebras de linha), separadores de linha/paragrafo,
-- marcas/controles bidirecionais (U+061C, U+200E-200F, U+202A-202E, U+2066-2069) e invisiveis que permitem
-- disfarce (U+200B, U+2060-2064, U+FEFF), e espaco nas pontas. U+200C/U+200D continuam aceitos (escritas e
-- sequencias de emoji). O modulo TypeScript (src/lib/nfc/menu-text.ts) aplica a MESMA regra; a equivalencia e testada.
create function nfc_private.is_menu_text(candidate text, max_length integer) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select candidate is not null and max_length is not null
    and candidate is nfc normalized
    and char_length(candidate) between 1 and max_length
    and candidate !~ '[\x01-\x1F\x7F-\x9F\x061C\x200B\x200E\x200F\x2028\x2029\x202A-\x202E\x2060-\x2064\x2066-\x2069\xFEFF]'
    and candidate !~ '^[\x20\xA0\x1680\x2000-\x200A\x202F\x205F\x3000]'
    and candidate !~ '[\x20\xA0\x1680\x2000-\x200A\x202F\x205F\x3000]$'
$$;
revoke all on function nfc_private.is_menu_text(text, integer) from public, anon, authenticated, service_role;
grant execute on function nfc_private.is_menu_text(text, integer) to nfc_menu_owner;

-- 3. Menu: identidade + campos do RASCUNHO (incompleto permitido: D3) + ponteiro da publicacao vigente.
create table public.nfc_menus (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  display_name text,
  description text,
  theme text not null default 'LIGHT',
  draft_revision bigint not null default 1,
  current_publication_id uuid,
  publication_revision bigint not null default 0,
  creation_idempotency_key text not null,
  creation_request_hash text not null,
  created_at timestamptz not null default now(),
  -- Autoria minima sem FK, como nas demais tabelas NFC: sobrevive a exclusao do usuario Auth.
  created_by uuid not null,
  -- Ultima alteracao do registro do menu (rascunho OU ponteiro de publicacao).
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  -- Autoria do RASCUNHO: somente criacao e salvamento alteram; a publicacao preserva (opcao B).
  draft_updated_at timestamptz not null default now(),
  draft_updated_by uuid not null,
  constraint nfc_menus_display_name_check check (display_name is null or nfc_private.is_menu_text(display_name, 80)),
  constraint nfc_menus_description_check check (description is null or nfc_private.is_menu_text(description, 160)),
  constraint nfc_menus_theme_check check (theme in ('LIGHT', 'DARK')),
  constraint nfc_menus_draft_revision_check check (draft_revision between 1 and 9007199254740991),
  constraint nfc_menus_publication_revision_check check (publication_revision between 0 and 9007199254740991),
  constraint nfc_menus_current_publication_check check ((publication_revision = 0) = (current_publication_id is null)),
  constraint nfc_menus_creation_idempotency_key_check
    check (creation_idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_menus_creation_request_hash_check check (creation_request_hash ~ '^[0-9a-f]{64}$'),
  constraint nfc_menus_creation_idempotency_key_key unique (creation_idempotency_key),
  constraint nfc_menus_organization_id_id_key unique (organization_id, id),
  constraint nfc_menus_organization_fkey foreign key (organization_id) references public.organizations(id)
    on delete restrict on update no action not deferrable
);

-- Tipos do catalogo fechado V1 (8). Somente WEBSITE, SCHEDULING e FOOD_MENU sao aceitos pelas funcoes no 08A;
-- titulo configuravel existe apenas nesses tres tipos (os demais terao titulo padronizado ADSCOM).
-- Posicoes 1-10 unicas por menu (ocultos e Google contam): um 11o botao e estruturalmente impossivel.
create table public.nfc_menu_draft_buttons (
  organization_id uuid not null,
  menu_id uuid not null,
  position smallint not null,
  button_type text not null,
  title text,
  destination_url text,
  visible boolean not null,
  constraint nfc_menu_draft_buttons_pkey primary key (organization_id, menu_id, position),
  constraint nfc_menu_draft_buttons_position_check check (position between 1 and 10),
  constraint nfc_menu_draft_buttons_type_check check (button_type in
    ('GOOGLE_REVIEW', 'WHATSAPP', 'INSTAGRAM', 'WEBSITE', 'LOCATION', 'PHONE', 'SCHEDULING', 'FOOD_MENU')),
  constraint nfc_menu_draft_buttons_title_check check (title is null
    or (button_type in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU') and nfc_private.is_menu_text(title, 40))),
  -- Barreira estrutural (mesma das configuracoes); a validacao completa e feita pelo corpo privado.
  constraint nfc_menu_draft_buttons_destination_check check (destination_url is null or (
    char_length(destination_url) between 12 and 2048
    and destination_url ~ '^https://[a-z0-9.-]+/'
    and destination_url !~ '[[:space:][:cntrl:]\\#]')),
  -- Q4.1: Google visivel somente na posicao 1; oculto ocupa vaga em qualquer posicao.
  constraint nfc_menu_draft_buttons_google_position_check
    check (button_type <> 'GOOGLE_REVIEW' or not visible or position = 1),
  constraint nfc_menu_draft_buttons_menu_fkey foreign key (organization_id, menu_id)
    references public.nfc_menus(organization_id, id) on delete restrict on update no action not deferrable
);
create unique index nfc_menu_draft_buttons_one_google_idx
  on public.nfc_menu_draft_buttons (organization_id, menu_id) where button_type = 'GOOGLE_REVIEW';

-- 4. Publicacoes imutaveis: copia completa do rascunho validado (inclui ocultos; o publico vera so visiveis).
create table public.nfc_menu_publications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  menu_id uuid not null,
  revision bigint not null,
  draft_revision bigint not null,
  display_name text not null,
  description text,
  theme text not null,
  button_count smallint not null,
  -- Autoria historica do rascunho publicado (copia de nfc_menus.draft_updated_*).
  draft_updated_at timestamptz not null,
  draft_updated_by uuid not null,
  idempotency_key text not null,
  request_hash text not null,
  created_at timestamptz not null default now(),
  -- Autor efetivo da publicacao.
  created_by uuid not null,
  constraint nfc_menu_publications_revision_check check (revision between 1 and 9007199254740991),
  constraint nfc_menu_publications_draft_revision_check check (draft_revision between 1 and 9007199254740991),
  constraint nfc_menu_publications_display_name_check check (nfc_private.is_menu_text(display_name, 80)),
  constraint nfc_menu_publications_description_check check (description is null or nfc_private.is_menu_text(description, 160)),
  constraint nfc_menu_publications_theme_check check (theme in ('LIGHT', 'DARK')),
  constraint nfc_menu_publications_button_count_check check (button_count between 1 and 10),
  constraint nfc_menu_publications_idempotency_key_check check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'),
  constraint nfc_menu_publications_request_hash_check check (request_hash ~ '^[0-9a-f]{64}$'),
  -- Chave global: repeticao legitima e tratada pela funcao; colisao alheia falha aqui.
  constraint nfc_menu_publications_idempotency_key_key unique (idempotency_key),
  constraint nfc_menu_publications_menu_revision_key unique (organization_id, menu_id, revision),
  constraint nfc_menu_publications_pointer_target_key unique (organization_id, menu_id, id, revision),
  constraint nfc_menu_publications_organization_id_id_key unique (organization_id, id),
  constraint nfc_menu_publications_menu_fkey foreign key (organization_id, menu_id)
    references public.nfc_menus(organization_id, id) on delete restrict on update no action not deferrable
);

create table public.nfc_menu_publication_buttons (
  organization_id uuid not null,
  publication_id uuid not null,
  position smallint not null,
  button_type text not null,
  title text,
  destination_url text,
  visible boolean not null,
  constraint nfc_menu_publication_buttons_pkey primary key (organization_id, publication_id, position),
  constraint nfc_menu_publication_buttons_position_check check (position between 1 and 10),
  constraint nfc_menu_publication_buttons_type_check check (button_type in
    ('GOOGLE_REVIEW', 'WHATSAPP', 'INSTAGRAM', 'WEBSITE', 'LOCATION', 'PHONE', 'SCHEDULING', 'FOOD_MENU')),
  constraint nfc_menu_publication_buttons_title_check check (title is null
    or (button_type in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU') and nfc_private.is_menu_text(title, 40))),
  constraint nfc_menu_publication_buttons_destination_check check (destination_url is null or (
    char_length(destination_url) between 12 and 2048
    and destination_url ~ '^https://[a-z0-9.-]+/'
    and destination_url !~ '[[:space:][:cntrl:]\\#]')),
  -- Tipos de titulo configuravel publicados sempre completos.
  constraint nfc_menu_publication_buttons_complete_check check (button_type not in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU')
    or (title is not null and destination_url is not null)),
  constraint nfc_menu_publication_buttons_google_position_check
    check (button_type <> 'GOOGLE_REVIEW' or not visible or position = 1),
  constraint nfc_menu_publication_buttons_publication_fkey foreign key (organization_id, publication_id)
    references public.nfc_menu_publications(organization_id, id) on delete restrict on update no action not deferrable
);
create unique index nfc_menu_publication_buttons_one_google_idx
  on public.nfc_menu_publication_buttons (organization_id, publication_id) where button_type = 'GOOGLE_REVIEW';

-- Ponteiro da publicacao vigente: mesma empresa, mesmo menu e revisao exata.
alter table public.nfc_menus
  add constraint nfc_menus_current_publication_fkey
    foreign key (organization_id, id, current_publication_id, publication_revision)
    references public.nfc_menu_publications(organization_id, menu_id, id, revision) match simple
    on delete restrict on update no action not deferrable;

-- 5. Imutabilidade, identidade e pacotes completos (funcoes de trigger nao sao chamaveis diretamente).
create function nfc_private.deny_menu_publication_mutation() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'immutable menu publication' using errcode = '23514';
end $$;
create trigger nfc_menu_publications_immutable
  before update or delete on public.nfc_menu_publications
  for each row execute function nfc_private.deny_menu_publication_mutation();
create trigger nfc_menu_publication_buttons_immutable
  before update or delete on public.nfc_menu_publication_buttons
  for each row execute function nfc_private.deny_menu_publication_mutation();

-- M9: sem exclusao de menus no 08A. Identidade, tenant e autoria imutaveis; revisoes nunca regridem.
create function nfc_private.guard_menu() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'menu deletion not supported' using errcode = '23514';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_by <> old.created_by
     or new.created_at <> old.created_at or new.creation_idempotency_key <> old.creation_idempotency_key
     or new.creation_request_hash <> old.creation_request_hash
     or new.draft_revision < old.draft_revision or new.publication_revision < old.publication_revision then
    raise exception 'immutable menu identity' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger nfc_menus_guard
  before update or delete on public.nfc_menus
  for each row execute function nfc_private.guard_menu();

-- Ao confirmar: cada publicacao e a vigente do menu OU tem sucessora imediata (cadeia termina no ponteiro),
-- tem exatamente button_count botoes e pelo menos um visivel (minimo publicavel tambem no banco).
create function nfc_private.check_menu_publication_bundle() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  publication public.nfc_menu_publications%rowtype;
  target uuid;
begin
  -- Comandos separados: cada referencia a NEW so e planejada na tabela que a possui.
  if tg_table_name = 'nfc_menu_publications' then target := new.id; else target := new.publication_id; end if;
  select * into publication from public.nfc_menu_publications p
    where p.organization_id = new.organization_id and p.id = target;
  if publication.id is null then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.nfc_menus m
    where m.organization_id = publication.organization_id and m.id = publication.menu_id
      and m.current_publication_id = publication.id and m.publication_revision = publication.revision
  ) and not exists (
    select 1 from public.nfc_menu_publications s
    where s.organization_id = publication.organization_id and s.menu_id = publication.menu_id
      and s.revision = publication.revision + 1
  ) then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  if (select count(*) from public.nfc_menu_publication_buttons b
      where b.organization_id = publication.organization_id and b.publication_id = publication.id) <> publication.button_count
     or not exists (select 1 from public.nfc_menu_publication_buttons b
      where b.organization_id = publication.organization_id and b.publication_id = publication.id and b.visible) then
    raise exception 'incomplete menu publication bundle' using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger nfc_menu_publications_complete
  after insert on public.nfc_menu_publications
  deferrable initially deferred
  for each row execute function nfc_private.check_menu_publication_bundle();
create constraint trigger nfc_menu_publication_buttons_complete
  after insert on public.nfc_menu_publication_buttons
  deferrable initially deferred
  for each row execute function nfc_private.check_menu_publication_bundle();
revoke all on function nfc_private.deny_menu_publication_mutation(), nfc_private.guard_menu(),
  nfc_private.check_menu_publication_bundle() from public, anon, authenticated, service_role;

-- 6. Helpers existentes (do dono de configuracao) liberados ao novo dono, pelo PROPRIO dono.
grant nfc_configuration_owner to postgres with inherit false, set true;
set local role nfc_configuration_owner;
grant execute on function nfc_private.request_uid(), nfc_private.is_global_admin(), nfc_private.is_current_member(uuid),
  nfc_private.can_manage(uuid), nfc_private.is_https_destination(text),
  nfc_private.configuration_destination_blocked(uuid, text) to nfc_menu_owner;
reset role;
revoke nfc_configuration_owner from postgres;
-- H7: destino no host publico do resolver e recusado (mesma regra das configuracoes).
grant select (host) on nfc_private.public_hosts to nfc_menu_owner;
create policy public_hosts_select_menu_owner on nfc_private.public_hosts for select to nfc_menu_owner using (true);
grant execute on function nfc_private.is_public_host_destination(text) to nfc_menu_owner;

-- 7. Corpos privilegiados. Codigos: 42501 negado, 22023 pedido invalido, 23505 conflito de idempotencia,
-- PT409 revisao desatualizada, PT422 menu nao publicavel, PT423 destino visivel bloqueado,
-- 55000 isolamento insuficiente. NUNCA 40001 manual (o PostgREST retenta 40001).
grant create on schema nfc_private to nfc_menu_owner;
grant nfc_menu_owner to postgres with inherit false, set true;
set local role nfc_menu_owner;
alter default privileges revoke execute on functions from public;

-- Criacao: menu vazio (rascunho incompleto), tenant informado e autorizado no banco.
create function nfc_private.create_menu(target_organization uuid, idempotency_key text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  digest text;
  next_id uuid := gen_random_uuid();
  outcome text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_organization is null or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if not nfc_private.can_manage(target_organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-create-v1', uid::text,
    target_organization::text, idempotency_key), 'UTF8')), 'hex');
  select * into menu from public.nfc_menus m where m.creation_idempotency_key = create_menu.idempotency_key;
  if menu.id is not null then
    if menu.creation_request_hash <> digest or menu.created_by <> uid or menu.organization_id <> target_organization then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    insert into public.nfc_menus(id, organization_id, creation_idempotency_key, creation_request_hash, created_by, updated_by,
      draft_updated_by)
    values (next_id, target_organization, idempotency_key, digest, uid, uid, uid);
    select * into menu from public.nfc_menus m where m.id = next_id;
    outcome := 'COMMITTED';
  end if;
  return jsonb_build_object('outcome', outcome,
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id));
end $$;

-- Rascunho: substituicao COMPLETA e atomica (cabecalho + todos os botoes) sobre a revisao esperada.
-- Valida o FORMATO de tudo o que foi enviado; campos ausentes (null) sao permitidos (D3).
-- JSON e somente transporte: o conteudo e gravado em colunas e linhas relacionais.
create function nfc_private.save_menu_draft(target_menu uuid, base_revision bigint, content jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  menu public.nfc_menus%rowtype;
  button jsonb;
  positions integer[] := '{}';
  position_value integer;
  new_name text;
  new_description text;
  new_theme text;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_menu is null or base_revision is null or base_revision not between 1 and 9007199254740990
     or content is null or jsonb_typeof(content) <> 'object'
     or (select array_agg(k collate "C" order by k collate "C") from jsonb_object_keys(content) k)
        is distinct from array['buttons', 'description', 'displayName', 'theme']
     or jsonb_typeof(content -> 'buttons') <> 'array' or jsonb_array_length(content -> 'buttons') > 10
     or jsonb_typeof(content -> 'displayName') not in ('string', 'null')
     or jsonb_typeof(content -> 'description') not in ('string', 'null')
     or jsonb_typeof(content -> 'theme') <> 'string' or content ->> 'theme' not in ('LIGHT', 'DARK') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  new_name := content ->> 'displayName';
  new_description := content ->> 'description';
  new_theme := content ->> 'theme';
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
    -- M3: Google e os demais tipos do catalogo ainda nao podem ser cadastrados (falha fechada).
    if button ->> 'type' not in ('WEBSITE', 'SCHEDULING', 'FOOD_MENU') then
      raise exception 'button type unavailable' using errcode = '22023';
    end if;
    if (button ->> 'title' is not null and not nfc_private.is_menu_text(button ->> 'title', 40))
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
    draft_revision = base_revision + 1, updated_at = now(), updated_by = uid,
    draft_updated_at = now(), draft_updated_by = uid
    where m.id = menu.id and m.draft_revision = base_revision;
  if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
  select * into menu from public.nfc_menus m where m.id = target_menu;
  return jsonb_build_object('outcome', 'COMMITTED',
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id));
end $$;

-- Publicacao: valida o rascunho INTEGRALMENTE, copia para publicacao imutavel e troca o ponteiro na mesma
-- transacao. D2: todo botao configurado precisa ser valido; bloqueio de destino impede publicar botao VISIVEL.
-- Botao oculto com destino bloqueado e publicado oculto (nunca exibido) e nao pode virar visivel sem nova
-- publicacao, que repete esta verificacao.
create function nfc_private.publish_menu(target_menu uuid, base_draft_revision bigint, base_publication_revision bigint,
  idempotency_key text)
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
     or idempotency_key is null or idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  select * into menu from public.nfc_menus m where m.id = target_menu for update;
  if menu.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  digest := encode(sha256(convert_to(concat_ws(chr(10), 'nfc-menu-publish-v1', uid::text, menu.organization_id::text,
    menu.id::text, base_draft_revision::text, base_publication_revision::text, idempotency_key), 'UTF8')), 'hex');

  select * into previous from public.nfc_menu_publications p where p.idempotency_key = publish_menu.idempotency_key;
  if previous.id is not null then
    if previous.request_hash <> digest or previous.created_by <> uid or previous.menu_id <> menu.id then
      raise exception 'idempotency conflict' using errcode = '23505';
    end if;
    outcome := 'IDEMPOTENT_REPLAY';
  else
    if menu.draft_revision <> base_draft_revision or menu.publication_revision <> base_publication_revision then
      raise exception 'revision conflict' using errcode = 'PT409';
    end if;
    -- Revalidacao integral (regras podem ter mudado desde o salvamento, ex.: hosts publicos).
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
    if exists (select 1 from public.nfc_menu_draft_buttons b
         where b.organization_id = menu.organization_id and b.menu_id = menu.id and b.visible
           and nfc_private.configuration_destination_blocked(menu.organization_id, b.destination_url)) then
      raise exception 'destination blocked' using errcode = 'PT423';
    end if;
    insert into public.nfc_menu_publications(id, organization_id, menu_id, revision, draft_revision, display_name,
      description, theme, button_count, draft_updated_at, draft_updated_by, idempotency_key, request_hash, created_by)
    values (next_id, menu.organization_id, menu.id, base_publication_revision + 1, menu.draft_revision, menu.display_name,
      menu.description, menu.theme, total, menu.draft_updated_at, menu.draft_updated_by, idempotency_key, digest, uid);
    insert into public.nfc_menu_publication_buttons(organization_id, publication_id, position, button_type, title,
      destination_url, visible)
    select b.organization_id, next_id, b.position, b.button_type, b.title, b.destination_url, b.visible
      from public.nfc_menu_draft_buttons b where b.organization_id = menu.organization_id and b.menu_id = menu.id;
    -- updated_* registram a ultima alteracao do menu (rascunho OU ponteiro); a policy exige o autor atual.
    -- draft_updated_* NAO mudam: a autoria do rascunho e preservada e copiada para a publicacao.
    update public.nfc_menus m set current_publication_id = next_id, publication_revision = base_publication_revision + 1,
      updated_at = now(), updated_by = uid
      where m.id = menu.id and m.publication_revision = base_publication_revision and m.draft_revision = base_draft_revision;
    if not found then raise exception 'revision conflict' using errcode = 'PT409'; end if;
    outcome := 'COMMITTED';
  end if;
  -- Retorna a referencia ATUAL (um replay nunca reativa publicacao antiga).
  select * into menu from public.nfc_menus m where m.id = target_menu;
  select * into current_publication from public.nfc_menu_publications p where p.id = menu.current_publication_id;
  return jsonb_build_object('outcome', outcome, 'publicationId', coalesce(previous.id, next_id),
    'menu', jsonb_build_object('id', menu.id, 'organizationId', menu.organization_id, 'draftRevision', menu.draft_revision,
      'publicationRevision', menu.publication_revision, 'currentPublicationId', menu.current_publication_id),
    'current', jsonb_build_object('id', current_publication.id, 'revision', current_publication.revision,
      'draftRevision', current_publication.draft_revision));
end $$;
revoke all on function nfc_private.create_menu(uuid, text), nfc_private.save_menu_draft(uuid, bigint, jsonb),
  nfc_private.publish_menu(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function nfc_private.create_menu(uuid, text), nfc_private.save_menu_draft(uuid, bigint, jsonb),
  nfc_private.publish_menu(uuid, bigint, bigint, text) to authenticated;
reset role;
revoke create on schema nfc_private from nfc_menu_owner;
revoke nfc_menu_owner from postgres;

-- 8. Wrappers expostos: INVOKER, sem logica propria, SERIALIZABLE declarado.
create function public.nfc_create_menu(organization_id uuid, idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.create_menu($1, $2) $$;
create function public.nfc_save_menu_draft(menu_id uuid, base_revision bigint, content jsonb)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.save_menu_draft($1, $2, $3) $$;
create function public.nfc_publish_menu(menu_id uuid, base_draft_revision bigint, base_publication_revision bigint,
  idempotency_key text)
returns jsonb language sql security invoker set search_path = '' set default_transaction_isolation = 'serializable'
as $$ select nfc_private.publish_menu($1, $2, $3, $4) $$;
revoke all on function public.nfc_create_menu(uuid, text), public.nfc_save_menu_draft(uuid, bigint, jsonb),
  public.nfc_publish_menu(uuid, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.nfc_create_menu(uuid, text), public.nfc_save_menu_draft(uuid, bigint, jsonb),
  public.nfc_publish_menu(uuid, bigint, bigint, text) to authenticated;

-- 9. RLS e grants minimos. Leitura (rascunho e publicacoes) somente para CLIENTE vinculado ou ADMIN;
-- nenhuma escrita direta pela API. Resolver/anon sem qualquer acesso (08C decidira a projecao publica).
alter table public.nfc_menus enable row level security;
alter table public.nfc_menu_draft_buttons enable row level security;
alter table public.nfc_menu_publications enable row level security;
alter table public.nfc_menu_publication_buttons enable row level security;
revoke all on table public.nfc_menus, public.nfc_menu_draft_buttons, public.nfc_menu_publications,
  public.nfc_menu_publication_buttons from public, anon, authenticated, service_role;
grant select on public.nfc_menus, public.nfc_menu_draft_buttons, public.nfc_menu_publications,
  public.nfc_menu_publication_buttons to authenticated;

create policy nfc_menus_select_member_or_admin on public.nfc_menus for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menus.organization_id and user_id = (select auth.uid())));
create policy nfc_menu_draft_buttons_select_member_or_admin on public.nfc_menu_draft_buttons for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menu_draft_buttons.organization_id and user_id = (select auth.uid())));
create policy nfc_menu_publications_select_member_or_admin on public.nfc_menu_publications for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menu_publications.organization_id and user_id = (select auth.uid())));
create policy nfc_menu_publication_buttons_select_member_or_admin on public.nfc_menu_publication_buttons for select to authenticated
  using (exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (select 1 from public.organization_members
      where organization_id = nfc_menu_publication_buttons.organization_id and user_id = (select auth.uid())));

-- Dono tecnico: somente tabelas de menu, colunas necessarias e organizacoes que o chamador pode gerir.
grant select on public.nfc_menus, public.nfc_menu_draft_buttons, public.nfc_menu_publications,
  public.nfc_menu_publication_buttons to nfc_menu_owner;
grant insert (id, organization_id, creation_idempotency_key, creation_request_hash, created_by, updated_by, draft_updated_by)
  on public.nfc_menus to nfc_menu_owner;
grant update (display_name, description, theme, draft_revision, current_publication_id, publication_revision,
  updated_at, updated_by, draft_updated_at, draft_updated_by) on public.nfc_menus to nfc_menu_owner;
grant insert, delete on public.nfc_menu_draft_buttons to nfc_menu_owner;
grant insert (id, organization_id, menu_id, revision, draft_revision, display_name, description, theme, button_count,
  draft_updated_at, draft_updated_by, idempotency_key, request_hash, created_by) on public.nfc_menu_publications to nfc_menu_owner;
grant insert on public.nfc_menu_publication_buttons to nfc_menu_owner;

create policy nfc_menus_owner_select on public.nfc_menus for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menus_owner_insert on public.nfc_menus for insert to nfc_menu_owner
  with check (nfc_private.can_manage(organization_id) and created_by = (select nfc_private.request_uid())
    and updated_by = (select nfc_private.request_uid()) and draft_updated_by = (select nfc_private.request_uid()));
create policy nfc_menus_owner_update on public.nfc_menus for update to nfc_menu_owner
  using (nfc_private.can_manage(organization_id))
  with check (nfc_private.can_manage(organization_id) and updated_by = (select nfc_private.request_uid()));
create policy nfc_menu_draft_buttons_owner_select on public.nfc_menu_draft_buttons for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_draft_buttons_owner_insert on public.nfc_menu_draft_buttons for insert to nfc_menu_owner
  with check (nfc_private.can_manage(organization_id));
create policy nfc_menu_draft_buttons_owner_delete on public.nfc_menu_draft_buttons for delete to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_publications_owner_select on public.nfc_menu_publications for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_publications_owner_insert on public.nfc_menu_publications for insert to nfc_menu_owner
  with check (nfc_private.can_manage(organization_id) and created_by = (select nfc_private.request_uid()));
create policy nfc_menu_publication_buttons_owner_select on public.nfc_menu_publication_buttons for select to nfc_menu_owner
  using (nfc_private.can_manage(organization_id));
create policy nfc_menu_publication_buttons_owner_insert on public.nfc_menu_publication_buttons for insert to nfc_menu_owner
  with check (nfc_private.can_manage(organization_id));

-- Bloqueios de destino: leitura MINIMA (sem motivo, autoria, datas ou chaves), como o dono de configuracao.
grant select (organization_id, target_type, destination_url, released_at) on public.nfc_security_blocks to nfc_menu_owner;
create policy nfc_security_blocks_menu_owner_select on public.nfc_security_blocks for select to nfc_menu_owner
  using (target_type = 'DESTINATION' and nfc_private.can_manage(organization_id));

-- Autorizacao: o dono le apenas as PROPRIAS linhas do chamador (policies existentes inalteradas).
grant select on public.organization_members, public.user_global_roles to nfc_menu_owner;
create policy organization_members_select_own_for_nfc_menu_owner on public.organization_members
  for select to nfc_menu_owner using (user_id = (select nfc_private.request_uid()));
create policy user_global_roles_select_own_for_nfc_menu_owner on public.user_global_roles
  for select to nfc_menu_owner using (user_id = (select nfc_private.request_uid()));

commit;
