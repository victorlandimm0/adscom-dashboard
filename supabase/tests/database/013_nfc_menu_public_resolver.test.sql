-- SOMENTE LOCAL. Incremento 08C: resolver e pagina publica do menu, ativacao em MENU e impacto de bloqueios (C9).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- Expectativa dos registros preexistentes, derivada do contrato (nao da visibilidade
-- observada do papel sob teste). Nao fixa quantidades/IDs da homologacao.
create temp table existing_resolver_menus on commit drop as
select m.id, m.organization_id, m.current_publication_id, m.publication_revision
from public.nfc_menus m where exists (
  select 1 from public.nfc_plate_configurations c join public.nfc_plates p
    on p.id=c.plate_id and p.organization_id=c.organization_id
    and p.current_configuration_id=c.id and p.configuration_revision=c.revision
  where c.menu_id=m.id and c.organization_id=m.organization_id and c.mode='MENU' and p.status='ACTIVE');
create temp table existing_resolver_publications on commit drop as
select p.id from public.nfc_menu_publications p join existing_resolver_menus m
  on p.id=m.current_publication_id and p.organization_id=m.organization_id and p.revision=m.publication_revision;
create temp table existing_resolver_buttons on commit drop as
select b.* from public.nfc_menu_publication_buttons b join existing_resolver_publications p on p.id=b.publication_id where b.visible;

-- M2.1: foto de perfil obrigatoria em NOVAS publicacoes. FIXTURE DE TESTE (desfeita pelo rollback deste arquivo):
-- todo menu criado aqui recebe uma foto valida da propria empresa, para que os cenarios do 08A-08D continuem
-- focados no que testam (base de identidade = 1). Foto obrigatoria e snapshots: 019_nfc_menu_identity_publication.
create function pg_temp.m21_give_photo() returns trigger language plpgsql security definer set search_path = '' as $f$
declare asset uuid := gen_random_uuid();
begin
  insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
  values (asset, new.organization_id, new.organization_id::text || '/' || asset::text || '/master.webp', repeat('f', 64), 'webp', 512, 512, new.created_by);
  update public.nfc_menus m set profile_asset_id = asset, profile_focus_x = 0.5, profile_focus_y = 0.5, profile_zoom = 1 where m.id = new.id;
  return null;
end $f$;
create trigger m21_fixture_photo after insert on public.nfc_menus for each row execute function pg_temp.m21_give_photo();


-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo.
insert into auth.users(id) values ('1c000000-0000-4000-8000-000000000001'), ('1c000000-0000-4000-8000-000000000002'),
  ('1c000000-0000-4000-8000-000000000003');
insert into public.organizations(id,name) values
('2c000000-0000-4000-8000-000000000001','TESTE RESOLVER MENU A'), ('2c000000-0000-4000-8000-000000000002','TESTE RESOLVER MENU B');
insert into public.organization_members(organization_id,user_id) values
('2c000000-0000-4000-8000-000000000001','1c000000-0000-4000-8000-000000000001'),
('2c000000-0000-4000-8000-000000000002','1c000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values ('1c000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
-- P1/P2/P6/P7 PREPARED, P3 ACTIVE DIRECT (URL compartilhada), P4 INACTIVE, PB PREPARED em B.
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('4c000000-0000-4000-8000-000000000001','2c000000-0000-4000-8000-000000000001','rsmAAAAAAAAAAAAAAAAAAQ','PREPARED','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000002','2c000000-0000-4000-8000-000000000001','rsmBBBBBBBBBBBBBBBBBBQ','PREPARED','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000003','2c000000-0000-4000-8000-000000000001','rsmCCCCCCCCCCCCCCCCCCQ','ACTIVE','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000004','2c000000-0000-4000-8000-000000000001','rsmDDDDDDDDDDDDDDDDDDQ','INACTIVE','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000006','2c000000-0000-4000-8000-000000000001','rsmFFFFFFFFFFFFFFFFFFQ','PREPARED','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000007','2c000000-0000-4000-8000-000000000001','rsmGGGGGGGGGGGGGGGGGGQ','PREPARED','1c000000-0000-4000-8000-000000000003'),
('4c000000-0000-4000-8000-000000000005','2c000000-0000-4000-8000-000000000002','rsmEEEEEEEEEEEEEEEEEEQ','PREPARED','1c000000-0000-4000-8000-000000000003');
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by) values
('5c000000-0000-4000-8000-000000000003','2c000000-0000-4000-8000-000000000001','4c000000-0000-4000-8000-000000000003',1,'DIRECT','https://shared.example.com/x','rsm-fix-3',repeat('a',64),'1c000000-0000-4000-8000-000000000003');
update public.nfc_plates set configuration_revision=1, current_configuration_id='5c000000-0000-4000-8000-000000000003' where id='4c000000-0000-4000-8000-000000000003';

create temp table mn(n text primary key, id uuid) on commit drop;
create temp table res(n text primary key, v jsonb) on commit drop;
create temp table own(n text primary key, v text) on commit drop;
grant select, insert on mn to authenticated;
grant select, insert on res to nfc_resolver_executor;
grant select, insert on own to nfc_resolver_owner;
grant nfc_resolver_executor, nfc_resolver_owner to postgres with inherit false, set true;
create function pg_temp.button(p int, t text, ti text, u text, v boolean) returns jsonb language sql as
  $$ select jsonb_build_object('position',p,'type',t,'title',ti,'destinationUrl',u,'visible',v) $$;

-- ===== Catalogo: privilegios minimos =====
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_menus',c,'SELECT'),'Resolver le nfc_menus.'||c)
  from unnest(array['id','organization_id','current_publication_id','publication_revision']) c;
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_menus',c,'SELECT'),'Resolver NAO le nfc_menus.'||c)
  from unnest(array['display_name','description','draft_revision','scope_revision','created_by','updated_by','draft_updated_by','creation_idempotency_key']) c;
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_menu_publications',c,'SELECT'),'Resolver NAO le publicacao.'||c)
  from unnest(array['created_by','draft_updated_by','draft_updated_at','idempotency_key','request_hash','scope_revision','draft_revision','created_at']) c;
select ok(not has_any_column_privilege(r,'public.nfc_menu_draft_buttons','SELECT') and not has_any_column_privilege(r,'public.nfc_menus','UPDATE,INSERT')
  and not has_any_column_privilege(r,'public.nfc_menu_publications','UPDATE,INSERT') and not has_any_column_privilege(r,'public.nfc_menu_publication_buttons','UPDATE,INSERT'),
  r||': sem rascunhos e sem escrita em menus') from unnest(array['nfc_resolver_owner','nfc_resolver_executor','nfc_lifecycle_owner']) r;
select ok(not has_any_column_privilege('nfc_resolver_executor',t,'SELECT'),'Executor continua sem tabela de menu: '||t)
  from unnest(array['public.nfc_menus','public.nfc_menu_publications','public.nfc_menu_publication_buttons']) t;
select ok(not has_column_privilege(r,'public.nfc_menu_publications',c,'SELECT'),r||' NAO le publicacao.'||c)
  from unnest(array['nfc_lifecycle_owner','nfc_configuration_owner']) r, unnest(array['display_name','created_by','request_hash','idempotency_key']) c;
select ok(not has_function_privilege(r,'nfc_private.menu_public_state(uuid,uuid)','EXECUTE'),'menu_public_state fora de '||r)
  from unnest(array['authenticated','anon','service_role','nfc_resolver_owner','nfc_resolver_executor','nfc_menu_owner']) r;
select ok(has_function_privilege('nfc_lifecycle_owner','nfc_private.menu_public_state(uuid,uuid)','EXECUTE')
  and has_function_privilege('nfc_configuration_owner','nfc_private.menu_public_state(uuid,uuid)','EXECUTE'),'menu_public_state para os donos das RPCs');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.proname in ('menu_public_state','guard_plate_menu_published','resolve_plate') and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas do 08C');
select ok(to_regprocedure('nfc_private.guard_plate_menu_not_public()') is null
  and exists (select 1 from pg_trigger where tgname='nfc_plates_menu_published' and tgrelid='public.nfc_plates'::regclass and tgenabled='O')
  and not exists (select 1 from pg_trigger where tgname='nfc_plates_menu_not_public'),'Barreira do 08B substituida pelo invariante estrutural');
select ok((select prosecdef and provolatile='s' and pg_get_userbyid(proowner)='nfc_resolver_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.resolve_plate(text)'::regprocedure),'Resolver: DEFINER STABLE do dono do resolver');

-- ===== Fixtures pelas proprias funcoes (ADMIN) =====
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
insert into mn select n, ((public.nfc_create_menu(o::uuid,'rsm-create-'||n))->'menu'->>'id')::uuid from (values
  ('MA','2c000000-0000-4000-8000-000000000001'),('MZ','2c000000-0000-4000-8000-000000000001'),('MH','2c000000-0000-4000-8000-000000000001'),
  ('MU','2c000000-0000-4000-8000-000000000001'),('MB','2c000000-0000-4000-8000-000000000002')) t(n,o);
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),1,jsonb_build_object('displayName','Menu A','description','Desc A','theme','DARK','buttons',
  jsonb_build_array(pg_temp.button(1,'WEBSITE','Site','https://a.example.com/1',true), pg_temp.button(2,'SCHEDULING','Agenda','https://shared.example.com/x',true),
    pg_temp.button(3,'FOOD_MENU','Cardapio','https://hidden.example.com/',false), pg_temp.button(4,'WEBSITE','Site 2','https://shared.example.com/x',true)))))->'menu'->>'draftRevision','2','MA salvo');
select is((public.nfc_save_menu_draft((select id from mn where n=k),1,jsonb_build_object('displayName','Menu '||k,'description',null,'theme','LIGHT','buttons',
  jsonb_build_array(pg_temp.button(1,'WEBSITE',k,u,true)))))->'menu'->>'draftRevision','2',k||' salvo')
  from (values ('MZ','https://z.example.com/'),('MH','https://zz.example.com/'),('MB','https://shared.example.com/x')) t(k,u);
select is((public.nfc_publish_menu(id,2,0,0,1,0,'rsm-pub-'||n))->>'outcome','COMMITTED','Publicado '||n) from mn where n in ('MA','MZ','MH','MB') order by n;
select is((public.nfc_configure_plate_menu(p::uuid,0,(select id from mn where n=k),'rsm-assoc-'||p))->'current'->>'mode','MENU','Associacao '||k||' '||p)
  from (values ('4c000000-0000-4000-8000-000000000001','MA'),('4c000000-0000-4000-8000-000000000002','MA'),('4c000000-0000-4000-8000-000000000005','MB'),
    ('4c000000-0000-4000-8000-000000000004','MA'),('4c000000-0000-4000-8000-000000000006','MZ'),('4c000000-0000-4000-8000-000000000007','MH')) t(p,k);
-- C2: ativacao em MENU com publicacao vigente e botao utilizavel.
select is((public.nfc_activate_plate('4c000000-0000-4000-8000-000000000001','PREPARED',1,'rsm-act-1'))->>'outcome','COMMITTED','Ativacao de P1 em MENU');
select is((public.nfc_activate_plate('4c000000-0000-4000-8000-000000000005','PREPARED',1,'rsm-act-b'))->>'outcome','COMMITTED','Ativacao de PB (empresa B) em MENU');
select is((public.nfc_activate_plate('4c000000-0000-4000-8000-000000000004','INACTIVE',1,'rsm-react-4'))->>'outcome','COMMITTED','Reativacao de P4 em MENU');
reset role;

-- ===== Resolver: somente publicacao vigente, botoes visiveis e utilizaveis =====
set local role nfc_resolver_executor;
insert into res values ('r1-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ')), ('r1-P2', nfc_private.resolve_plate('rsmBBBBBBBBBBBBBBBBBBQ')),
  ('r1-P3', nfc_private.resolve_plate('rsmCCCCCCCCCCCCCCCCCCQ')), ('r1-PB', nfc_private.resolve_plate('rsmEEEEEEEEEEEEEEEEEEQ'));
reset role;
select is((select v from res where n='r1-P1'),jsonb_build_object('kind','MENU','menu',jsonb_build_object('name','Menu A','description','Desc A','theme','DARK','accent',null,'buttons',
  jsonb_build_array(jsonb_build_object('type','WEBSITE','title','Site','url','https://a.example.com/1'),
    jsonb_build_object('type','SCHEDULING','title','Agenda','url','https://shared.example.com/x'),
    jsonb_build_object('type','WEBSITE','title','Site 2','url','https://shared.example.com/x')),
  -- M3.0: identidade EFETIVA da publicacao vigente (foto da fixture M2.1, sem capa).
  'identity',jsonb_build_object('profile',jsonb_build_object('version','ffffffffffffffff','framing',jsonb_build_object('focusX',0.5,'focusY',0.5,'zoom',1)),'cover',null))),'MENU: cabecalho e botoes visiveis em ordem, sem oculto');
select ok((select v::text from res where n='r1-P1') !~ '([0-9a-f]{8}-[0-9a-f]{4}-|hidden|revision|position|visible|created)','Resposta sem identificadores, ocultos, revisoes ou autoria');
select is((select v from res where n='r1-P2'),'{"kind": "UNAVAILABLE"}'::jsonb,'Placa PREPARED em MENU indisponivel');
select is((select v from res where n='r1-P3'),'{"kind": "REDIRECT", "url": "https://shared.example.com/x"}'::jsonb,'DIRECT preservado');
select is((select v->'menu'->>'name' from res where n='r1-PB'),'Menu MB','Empresa B serve o proprio menu');

-- RLS do DONO do resolver: somente publicacoes vigentes de menus usados por placa ACTIVE e somente botoes visiveis.
set local role nfc_resolver_owner;
insert into own values ('menus', (select string_agg(id::text, ',' order by id::text) from public.nfc_menus)),
  ('pubs', (select count(*)::text from public.nfc_menu_publications)),
  ('btns', (select count(*)::text || '/' || bool_and(visible)::text from public.nfc_menu_publication_buttons));
do $$ begin
  begin perform 1 from public.nfc_menu_draft_buttons limit 1; insert into own values ('drafts','OK');
  exception when others then insert into own values ('drafts', sqlstate); end;
end $$;
reset role;
select is((select v from own where n='menus'),(select string_agg(id::text, ',' order by id::text) from
  (select id from mn where n in ('MA','MB') union all select id from existing_resolver_menus) expected),'Dono do resolver ve exatamente menus ACTIVE da fixture e preexistentes autorizados');
select is((select v from own where n='pubs'),(select (2+count(*))::text from existing_resolver_publications),'Dono ve as 2 publicacoes da fixture mais as preexistentes vigentes');
select is((select v from own where n='btns'),(select (4+count(*))::text||'/true' from existing_resolver_buttons),'Dono ve exatamente os 4 botoes da fixture mais os preexistentes visiveis');
select is((select v from own where n='drafts'),'42501','Dono do resolver nao le rascunhos');

-- ===== C9 + bloqueios dinamicos =====
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_destination('2c000000-0000-4000-8000-000000000001','https://shared.example.com/x','rsm-blk-shared','Golpe reportado no destino'))#>>'{block,affectedPlatesAtApply}',
  '4','C9: P1, P2 e P4 (MENU, todos os estados; mesma URL em 2 botoes conta 1) + P3 (DIRECT); empresa B fora');
select is((public.nfc_block_destination('2c000000-0000-4000-8000-000000000001','https://hidden.example.com/','rsm-blk-hidden','Golpe reportado no destino'))#>>'{block,affectedPlatesAtApply}',
  '0','C9: botao oculto nao conta');
create temp table pub_before on commit drop as select current_publication_id, publication_revision from public.nfc_menus where id=(select id from mn where n='MA');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r2-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ')), ('r2-P3', nfc_private.resolve_plate('rsmCCCCCCCCCCCCCCCCCCQ')),
  ('r2-PB', nfc_private.resolve_plate('rsmEEEEEEEEEEEEEEEEEEQ'));
reset role;
select is((select v->'menu'->'buttons' from res where n='r2-P1'),'[{"url": "https://a.example.com/1", "type": "WEBSITE", "title": "Site"}]'::jsonb,'Botoes bloqueados omitidos a cada acesso');
select is((select v from res where n='r2-P3'),'{"kind": "UNAVAILABLE"}'::jsonb,'DIRECT bloqueado continua indisponivel');
select is((select jsonb_array_length(v->'menu'->'buttons') from res where n='r2-PB'),1,'Bloqueio de A nao afeta o menu de B');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_destination('2c000000-0000-4000-8000-000000000001','https://a.example.com/1','rsm-blk-a1','Golpe reportado no destino'))#>>'{block,affectedPlatesAtApply}',
  '3','C9: P1, P2 e P4 (todos os estados) com a1 visivel');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r3-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v from res where n='r3-P1'),'{"kind": "UNAVAILABLE"}'::jsonb,'Todos os visiveis bloqueados: indisponibilidade neutra');
select is((select (current_publication_id, publication_revision)::text from public.nfc_menus where id=(select id from mn where n='MA')),
  (select (current_publication_id, publication_revision)::text from pub_before),'Bloqueio nao altera publicacao nem ponteiro');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_unblock_destination('2c000000-0000-4000-8000-000000000001',
  (select id from public.nfc_security_blocks where destination_url='https://a.example.com/1' and released_at is null),'rsm-unblk-a1','Analise concluida sem risco'))->>'outcome',
  'COMMITTED','Desbloqueio de a1');
-- Rascunho alterado sem publicar nao aparece; nova publicacao substitui a antiga por completo.
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),2,jsonb_build_object('displayName','Menu A v2','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(pg_temp.button(1,'WEBSITE','Novo','https://a.example.com/v2',true)))))->'menu'->>'draftRevision','3','MA v2 em rascunho');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r4-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v->'menu'->>'name' || '|' || (v->'menu'->'buttons'->0->>'url') from res where n='r4-P1'),'Menu A|https://a.example.com/1','Rascunho nao publicado nunca e exposto; desbloqueio volta o botao');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_publish_menu((select id from mn where n='MA'),3,1,(select scope_revision from public.nfc_menus where id=(select id from mn where n='MA')),1,0,'rsm-pub-ma2'))->>'outcome',
  'COMMITTED','MA v2 publicado');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r5-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ')), ('r5-P4', nfc_private.resolve_plate('rsmDDDDDDDDDDDDDDDDDDQ'));
reset role;
select is((select v from res where n='r5-P1'),jsonb_build_object('kind','MENU','menu',jsonb_build_object('name','Menu A v2','description',null,'theme','LIGHT','accent',null,'buttons',
  jsonb_build_array(jsonb_build_object('type','WEBSITE','title','Novo','url','https://a.example.com/v2')),'identity',jsonb_build_object('profile',jsonb_build_object('version','ffffffffffffffff','framing',jsonb_build_object('focusX',0.5,'focusY',0.5,'zoom',1)),'cover',null))),'Nova publicacao vigente substitui a anterior inteira');
select is((select v from res where n='r5-P1'),(select v from res where n='r5-P4'),'Placas que compartilham o menu servem a mesma publicacao');

-- ===== C4: pre-condicoes no instante da confirmacao =====
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_destination('2c000000-0000-4000-8000-000000000001','https://z.example.com/','rsm-blk-z','Golpe reportado no destino'))->>'outcome','COMMITTED','z bloqueado');
select throws_ok($$select public.nfc_activate_plate('4c000000-0000-4000-8000-000000000006','PREPARED',1,'rsm-act-6')$$,'PT423',null,'Ativacao: todos os botoes bloqueados (PT423)');
select is((select status from public.nfc_plates where id='4c000000-0000-4000-8000-000000000006'),'PREPARED','Ativacao recusada nao muda o estado');
select is((public.nfc_unblock_destination('2c000000-0000-4000-8000-000000000001',
  (select id from public.nfc_security_blocks where destination_url='https://z.example.com/' and released_at is null),'rsm-unblk-z','Analise concluida sem risco'))->>'outcome','COMMITTED','z desbloqueado');
select is((public.nfc_activate_plate('4c000000-0000-4000-8000-000000000006','PREPARED',1,'rsm-act-6'))->>'outcome','COMMITTED','Ativacao apos desbloqueio');
reset role;
insert into nfc_private.public_hosts(host) values ('zz.example.com');
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('4c000000-0000-4000-8000-000000000007','PREPARED',1,'rsm-act-7')$$,'PT422',null,'Ativacao: nenhum botao valido (host publico) PT422');
reset role;
delete from nfc_private.public_hosts where host='zz.example.com';

-- Invariante estrutural (C4): mesmo o proprietario nao deixa placa ACTIVE apontar para menu sem publicacao.
savepoint inv;
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,menu_id,idempotency_key,request_hash,created_by)
select '5c000000-0000-4000-8000-000000000099','2c000000-0000-4000-8000-000000000001','4c000000-0000-4000-8000-000000000003',2,'MENU',id,'rsm-inv',repeat('a',64),'1c000000-0000-4000-8000-000000000003'
from mn where n='MU';
select throws_ok($$update public.nfc_plates set configuration_revision=2, current_configuration_id='5c000000-0000-4000-8000-000000000099'
  where id='4c000000-0000-4000-8000-000000000003'$$,'23514',null,'ACTIVE + MENU sem publicacao recusado pelo trigger');
rollback to savepoint inv;

-- ===== C3: CLIENTE troca placa ACTIVE para MENU com o mesmo criterio =====
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_destination('2c000000-0000-4000-8000-000000000001','https://z.example.com/','rsm-blk-z2','Golpe reportado no destino'))->>'outcome','COMMITTED','z bloqueado de novo');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.nfc_configure_plate_menu('4c000000-0000-4000-8000-000000000003',1,(select id from mn where n='MZ'),'rsm-c-mz')$$,'PT423',null,'CLIENTE: menu com todos os botoes bloqueados (PT423)');
select throws_ok($$select public.nfc_configure_plate_menu('4c000000-0000-4000-8000-000000000003',1,(select id from mn where n='MU'),'rsm-c-mu')$$,'PT422',null,'CLIENTE: menu nao publicado (PT422)');
select throws_ok($$select public.nfc_configure_plate_menu('4c000000-0000-4000-8000-000000000002',1,(select id from mn where n='MA'),'rsm-c-p2')$$,'42501',null,'CLIENTE: placa nao ativa continua exclusiva do ADMIN');
select is((public.nfc_configure_plate_menu('4c000000-0000-4000-8000-000000000003',1,(select id from mn where n='MA'),'rsm-c-ma'))->'current'->>'mode','MENU','CLIENTE troca placa ACTIVE para MENU');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.nfc_configure_plate_menu('4c000000-0000-4000-8000-000000000003',2,(select id from mn where n='MA'),'rsm-b-ma')$$,'42501',null,'CLIENTE B nao troca placa de A');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r6-P3', nfc_private.resolve_plate('rsmCCCCCCCCCCCCCCCCCCQ'));
reset role;
select is((select v->'menu'->>'name' from res where n='r6-P3'),'Menu A v2','Placa ACTIVE trocada pelo CLIENTE serve o menu imediatamente');
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct('4c000000-0000-4000-8000-000000000003',2,'rsm-c-direct','https://volta.example.com/'))->'current'->>'mode','DIRECT','CLIENTE volta para DIRECT');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r7-P3', nfc_private.resolve_plate('rsmCCCCCCCCCCCCCCCCCCQ'));
reset role;
select is((select v from res where n='r7-P3'),'{"kind": "REDIRECT", "url": "https://volta.example.com/"}'::jsonb,'De volta ao DIRECT: redirecionamento normal');

-- Bloqueio de placa vence o menu.
set local request.jwt.claims = '{"sub":"1c000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_plate('4c000000-0000-4000-8000-000000000001','rsm-blk-p1','Placa furtada na loja'))->>'outcome','COMMITTED','P1 bloqueada');
reset role;
set local role nfc_resolver_executor;
insert into res values ('r8-P1', nfc_private.resolve_plate('rsmAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v from res where n='r8-P1'),'{"kind": "UNAVAILABLE"}'::jsonb,'Placa bloqueada: indisponivel mesmo com menu utilizavel');

select * from finish();
rollback;
