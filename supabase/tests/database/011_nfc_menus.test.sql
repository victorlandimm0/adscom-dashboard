-- SOMENTE LOCAL. Incremento 08A: fundacao de dados do Menu Digital Inteligente. Fixtures proprias e rollback.
-- SERIALIZABLE: as funcoes de menu recusam isolamento mais fraco (55000).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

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


-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo, 4 sem vinculo, 5 outro CLIENTE A.
insert into auth.users(id) values
('1a000000-0000-4000-8000-000000000001'), ('1a000000-0000-4000-8000-000000000002'),
('1a000000-0000-4000-8000-000000000003'), ('1a000000-0000-4000-8000-000000000004'),
('1a000000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values
('2a000000-0000-4000-8000-000000000001','TESTE MENU A'), ('2a000000-0000-4000-8000-000000000002','TESTE MENU B');
insert into public.organization_members(organization_id,user_id) values
('2a000000-0000-4000-8000-000000000001','1a000000-0000-4000-8000-000000000001'),
('2a000000-0000-4000-8000-000000000002','1a000000-0000-4000-8000-000000000002'),
('2a000000-0000-4000-8000-000000000001','1a000000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values ('1a000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');

-- ===== Catalogo: privilegio minimo e superficie exposta =====
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.nfc_menus'::regclass,
  'public.nfc_menu_draft_buttons'::regclass,'public.nfc_menu_publications'::regclass,'public.nfc_menu_publication_buttons'::regclass)),
  'RLS habilitada nas quatro tabelas de menu');
select ok(has_table_privilege('authenticated',t,'SELECT'),'authenticated le '||t||' (via RLS)')
  from unnest(array['public.nfc_menus','public.nfc_menu_draft_buttons','public.nfc_menu_publications','public.nfc_menu_publication_buttons']) t;
select ok(not has_table_privilege(r,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege(r,t,'INSERT,UPDATE'),r||' sem escrita direta em '||t)
  from unnest(array['public.nfc_menus','public.nfc_menu_draft_buttons','public.nfc_menu_publications','public.nfc_menu_publication_buttons']) t,
       unnest(array['authenticated','anon','service_role']) r;
select ok(not has_table_privilege(r,t,'SELECT') and not has_any_column_privilege(r,t,'SELECT'),r||' sem leitura de '||t)
  from unnest(array['public.nfc_menus','public.nfc_menu_draft_buttons','public.nfc_menu_publications','public.nfc_menu_publication_buttons']) t,
       unnest(array['anon','service_role','nfc_resolver_executor']) r;
-- 08C: resolver, ciclo de vida e configuracao leem colunas MINIMAS de menus/publicacoes (013); rascunhos nunca.
select ok(not has_table_privilege(r,'public.nfc_menu_draft_buttons','SELECT') and not has_any_column_privilege(r,'public.nfc_menu_draft_buttons','SELECT'),
  r||' sem leitura de rascunhos') from unnest(array['nfc_resolver_owner','nfc_lifecycle_owner','nfc_configuration_owner']) r;
-- 08B: o dono de configuracao le somente colunas minimas de nfc_menus (alcance); nada das demais tabelas de menu.
select ok(not has_table_privilege('nfc_configuration_owner',t,'SELECT') and not has_any_column_privilege('nfc_configuration_owner',t,'SELECT'),
  'nfc_configuration_owner sem leitura de '||t)
  from unnest(array['public.nfc_menu_draft_buttons']) t;
select ok(has_function_privilege('authenticated',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE')
  and not has_function_privilege('service_role',f,'EXECUTE'),'Somente authenticated executa '||f)
  from unnest(array['public.nfc_create_menu(uuid,text)','public.nfc_save_menu_draft(uuid,bigint,jsonb)',
    'public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)']) f;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace)
    and p.proname in ('nfc_create_menu','nfc_save_menu_draft','nfc_publish_menu','create_menu','save_menu_draft','publish_menu',
      'is_menu_text','deny_menu_publication_mutation','guard_menu','check_menu_publication_bundle')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas de menu');
select ok(not has_function_privilege('authenticated','nfc_private.is_menu_text(text,integer)','EXECUTE')
  and not has_function_privilege('anon','nfc_private.is_menu_text(text,integer)','EXECUTE'),'Regra de texto privada');
select ok((select not rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb and not rolreplication
  from pg_roles where rolname='nfc_menu_owner'),'nfc_menu_owner sem login, superusuario, BYPASSRLS ou criacao');
select ok(not exists (select 1 from pg_class where relowner=(select oid from pg_roles where rolname='nfc_menu_owner')),'nfc_menu_owner nao possui tabelas');
-- PostgreSQL 16+: o criador (postgres) guarda somente ADMIN OPTION implicito, sem INHERIT nem SET.
select ok(not exists (select 1 from pg_auth_members where roleid=(select oid from pg_roles where rolname='nfc_menu_owner')
  and (inherit_option or set_option)),'Nenhum papel herda ou assume nfc_menu_owner');
select ok(not exists (select 1 from pg_auth_members where member=(select oid from pg_roles where rolname='nfc_menu_owner')),
  'nfc_menu_owner nao e membro de outro papel');
select ok(not has_schema_privilege('nfc_menu_owner','nfc_private','CREATE') and not has_schema_privilege('nfc_menu_owner','public','CREATE'),
  'CREATE temporario revogado');
select ok(not has_schema_privilege('nfc_menu_owner','auth','USAGE'),'nfc_menu_owner sem acesso ao schema auth');
-- M5: o dono dos menus nao alcanca placas, configuracoes, transicoes nem escreve bloqueios.
select ok(not has_table_privilege('nfc_menu_owner',t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_any_column_privilege('nfc_menu_owner',t,'SELECT,INSERT,UPDATE'),'nfc_menu_owner sem acesso a '||t)
  from unnest(array['public.nfc_plates','public.nfc_plate_configurations','public.nfc_plate_status_transitions','public.locations',
    'public.digital_channels','public.organizations']) t;
select ok(not has_any_column_privilege('nfc_menu_owner','public.nfc_security_blocks','INSERT,UPDATE')
  and not has_table_privilege('nfc_menu_owner','public.nfc_security_blocks','DELETE')
  and not has_column_privilege('nfc_menu_owner','public.nfc_security_blocks','applied_reason','SELECT')
  and not has_column_privilege('nfc_menu_owner','public.nfc_security_blocks','applied_by','SELECT'),
  'Bloqueios: somente leitura minima, sem motivo/autoria');
select ok(not has_table_privilege('nfc_menu_owner','public.nfc_menu_publications','UPDATE,DELETE')
  and not has_table_privilege('nfc_menu_owner','public.nfc_menu_publication_buttons','UPDATE,DELETE')
  and not has_any_column_privilege('nfc_menu_owner','public.nfc_menu_publications','UPDATE')
  and not has_table_privilege('nfc_menu_owner','public.nfc_menus','DELETE')
  and not has_column_privilege('nfc_menu_owner','public.nfc_menus','organization_id','UPDATE')
  and not has_column_privilege('nfc_menu_owner','public.nfc_menus','created_by','UPDATE'),'Dono: publicacoes so INSERT; tenant/autoria do menu imutaveis');
select ok((select bool_and(prosecdef and pg_get_userbyid(proowner)='nfc_menu_owner' and proconfig @> array['search_path=""'])
  from pg_proc where oid in ('nfc_private.create_menu(uuid,text)'::regprocedure,'nfc_private.save_menu_draft(uuid,bigint,jsonb)'::regprocedure,
    'nfc_private.publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure)),'Corpos DEFINER do nfc_menu_owner, search_path fixo');
select ok((select bool_and(not prosecdef and proconfig @> array['default_transaction_isolation=serializable','search_path=""'])
  from pg_proc where oid in ('public.nfc_create_menu(uuid,text)'::regprocedure,'public.nfc_save_menu_draft(uuid,bigint,jsonb)'::regprocedure,
    'public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure)),'Wrappers INVOKER declaram SERIALIZABLE');
select ok(not exists (select 1 from pg_proc where pronamespace='nfc_private'::regnamespace and prosrc ~ '40001'),'Nenhum 40001 manual');
select ok((select provolatile='i' and not prosecdef from pg_proc where oid='nfc_private.is_menu_text(text,integer)'::regprocedure),'Regra de texto IMMUTABLE e INVOKER');

-- ===== Regra de texto (NFC, pontos de codigo, linha unica) =====
select ok(nfc_private.is_menu_text(v,80),'Texto aceito: '||d) from (values
  ('Café da Praça','acentos NFC'), (repeat(chr(233),80),'80 pontos de codigo'),
  ('Pizza '||chr(127829),'emoji'), (chr(128104)||chr(8205)||chr(128105)||chr(8205)||chr(128103),'sequencia ZWJ'),
  (chr(1575)||chr(1604)||chr(1593)||chr(1585)||chr(1576)||chr(1610)||chr(1577),'arabe'),('日本語 メニュー','CJK')) t(v,d);
select ok(not nfc_private.is_menu_text(v,80),'Texto recusado: '||d) from (values
  ('Cafe'||chr(769),'NFD (nao NFC)'), (repeat(chr(233),81),'81 pontos de codigo'), ('',''||'vazio'),
  (' x','espaco inicial'), ('x'||chr(160),'NBSP final'), ('x'||chr(12288),'espaco ideografico final'),
  ('a'||chr(10)||'b','quebra de linha (D1)'), ('a'||chr(13)||'b','retorno de carro'), ('a'||chr(9)||'b','tabulacao'),
  ('a'||chr(133)||'b','NEL (C1)'), ('a'||chr(8232)||'b','separador de linha'), ('a'||chr(8238)||'b','RLO bidi'),
  ('a'||chr(8207)||'b','RLM'), ('a'||chr(8294)||'b','isolador bidi'), ('a'||chr(1564)||'b','ALM'),
  ('a'||chr(8203)||'b','espaco de largura zero'), ('a'||chr(65279)||'b','BOM'), ('a'||chr(8288)||'b','word joiner'),
  (chr(63744),'compatibilidade CJK (NFC muda)')) t(v,d);
select ok(nfc_private.is_menu_text('a'||chr(160)||'b',80),'NBSP interno aceito (somente pontas recusadas)');
select is(char_length(chr(128104)||chr(8205)||chr(128105)),3,'Contagem por pontos de codigo: ZWJ conta');

-- ===== Estrutura (como proprietario, sem as funcoes): invariantes no proprio banco =====
insert into public.nfc_menus(id,organization_id,creation_idempotency_key,creation_request_hash,created_by,updated_by,draft_updated_by) values
('3a000000-0000-4000-8000-000000000001','2a000000-0000-4000-8000-000000000001','st-1',repeat('a',64),'1a000000-0000-4000-8000-000000000003','1a000000-0000-4000-8000-000000000003','1a000000-0000-4000-8000-000000000003'),
('3a000000-0000-4000-8000-000000000002','2a000000-0000-4000-8000-000000000002','st-2',repeat('a',64),'1a000000-0000-4000-8000-000000000003','1a000000-0000-4000-8000-000000000003','1a000000-0000-4000-8000-000000000003');
insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,title,destination_url,visible)
select '2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',p,'WEBSITE','B'||p,'https://loja.example.com/'||p,true
from generate_series(2,10) p;
-- Google oculto ocupa vaga fora do topo (Q4.1).
insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,title,destination_url,visible) values
('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',1,'GOOGLE_REVIEW',null,null,false);
select is((select count(*)::int from public.nfc_menu_draft_buttons where menu_id='3a000000-0000-4000-8000-000000000001'),10,'10 configurados, incluindo Google oculto');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',11,'WEBSITE',false)$$,'23514',null,'11o botao impossivel (posicao 11)');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',0,'WEBSITE',false)$$,'23514',null,'Posicao 0 recusada');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',5,'WEBSITE',false)$$,'23505',null,'Posicao duplicada recusada');
select lives_ok($$update public.nfc_menu_draft_buttons set visible=true where menu_id='3a000000-0000-4000-8000-000000000001' and position=1$$,
  'Google visivel na posicao 1 aceito');
select throws_ok($$update public.nfc_menu_draft_buttons set position=1, visible=false where menu_id='3a000000-0000-4000-8000-000000000001' and position=2$$,
  '23505',null,'Posicao 1 ocupada pelo Google');
delete from public.nfc_menu_draft_buttons where menu_id='3a000000-0000-4000-8000-000000000001' and position=10;
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',10,'GOOGLE_REVIEW',false)$$,'23505',null,'Segundo Google no menu recusado');
update public.nfc_menu_draft_buttons set position=10, visible=false where menu_id='3a000000-0000-4000-8000-000000000001' and position=1;
select throws_ok($$update public.nfc_menu_draft_buttons set visible=true where menu_id='3a000000-0000-4000-8000-000000000001' and position=10$$,
  '23514',null,'Google visivel fora da posicao 1 recusado');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,title,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',1,'INSTAGRAM','Insta',false)$$,'23514',null,'Titulo so nos tipos configuraveis');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',1,'TIKTOK',false)$$,'23514',null,'Tipo fora do catalogo recusado');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,destination_url,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000001',1,'WEBSITE','http://loja.example.com/',false)$$,'23514',null,'Destino nao HTTPS recusado');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001','3a000000-0000-4000-8000-000000000002',1,'WEBSITE',false)$$,'23503',null,'Botao nao cruza empresa (FK composta)');
select throws_ok($$update public.nfc_menus set display_name='Cafe'||chr(769) where id='3a000000-0000-4000-8000-000000000001'$$,'23514',null,'Nome NFD recusado pelo banco');
select throws_ok($$update public.nfc_menus set description='a'||chr(10)||'b' where id='3a000000-0000-4000-8000-000000000001'$$,'23514',null,'Descricao multilinha recusada (D1)');
select throws_ok($$update public.nfc_menus set theme='BLUE' where id='3a000000-0000-4000-8000-000000000001'$$,'23514',null,'Tema fora de CLARO/ESCURO recusado');
select throws_ok($$update public.nfc_menus set organization_id='2a000000-0000-4000-8000-000000000002' where id='3a000000-0000-4000-8000-000000000001'$$,'23514',null,'Tenant do menu imutavel');
select throws_ok($$update public.nfc_menus set draft_revision=0 where id='3a000000-0000-4000-8000-000000000001'$$,'23514',null,'Revisao nao regride');
select throws_ok($$delete from public.nfc_menus where id='3a000000-0000-4000-8000-000000000002'$$,'23514',null,'Sem exclusao de menus (M9)');
-- Publicacao fora do pacote completo: falha no COMMIT (gatilho adiado), aqui forcada com SET CONSTRAINTS.
savepoint orphan;
insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,theme,button_count,draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by)
values ('4a000000-0000-4000-8000-000000000001','2a000000-0000-4000-8000-000000000002','3a000000-0000-4000-8000-000000000002',1,1,'Orfa','LIGHT',1,now(),'1a000000-0000-4000-8000-000000000003','st-pub-1',repeat('a',64),'1a000000-0000-4000-8000-000000000003');
insert into public.nfc_menu_publication_buttons(organization_id,publication_id,position,button_type,title,destination_url,visible)
values ('2a000000-0000-4000-8000-000000000002','4a000000-0000-4000-8000-000000000001',1,'WEBSITE','Site','https://b.example.com/',true);
select throws_ok($$set constraints all immediate$$,'23514',null,'Publicacao sem ponteiro e recusada no commit');
rollback to savepoint orphan;
set constraints all deferred;
select throws_ok($$update public.nfc_menus set current_publication_id='4a000000-0000-4000-8000-000000000099', publication_revision=1
  where id='3a000000-0000-4000-8000-000000000002'$$,'23503',null,'Ponteiro exige publicacao existente do mesmo menu');

-- ===== ADMIN sem vinculo (gestao digital global): ciclo completo =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','adm-menu-1'))->>'outcome','COMMITTED','Admin cria menu em A');
select is((public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','adm-menu-1'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave: replay');
select throws_ok($$select public.nfc_create_menu('2a000000-0000-4000-8000-000000000002','adm-menu-1')$$,'23505',null,'Mesma chave em outra empresa: conflito');
select throws_ok($$select public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','chave invalida')$$,'22023',null,'Chave malformada');
create temp table m as select id from public.nfc_menus where creation_idempotency_key='adm-menu-1';
grant select on m to authenticated;
select is((select draft_revision::int from public.nfc_menus where id=(select id from m)),1,'Menu nasce com rascunho revisao 1');

-- Rascunho incompleto aceito (D3) e formato validado.
select is((public.nfc_save_menu_draft((select id from m),1,'{"displayName":null,"description":null,"theme":"LIGHT","buttons":[]}'))->'menu'->>'draftRevision','2','Rascunho vazio aceito');
select throws_ok($$select public.nfc_save_menu_draft((select id from m),1,'{"displayName":null,"description":null,"theme":"LIGHT","buttons":[]}')$$,'PT409',null,'Base desatualizada: PT409');
select throws_ok(format($$select public.nfc_save_menu_draft((select id from m),2,%L)$$,c),'22023',null,'Rascunho recusado: '||d) from (values
  ('{"displayName":null,"description":null,"theme":"LIGHT"}','sem buttons'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[],"x":1}','chave extra'),
  ('{"displayName":null,"description":null,"theme":"BLUE","buttons":[]}','tema'),
  ('{"displayName":"","description":null,"theme":"LIGHT","buttons":[]}','nome vazio'),
  ('{"displayName":" Loja","description":null,"theme":"LIGHT","buttons":[]}','espaco inicial'),
  ('{"displayName":"Loja","description":"linha\nnova","theme":"LIGHT","buttons":[]}','descricao multilinha'),
  ('{"displayName":"'||repeat('x',81)||'","description":null,"theme":"LIGHT","buttons":[]}','nome com 81'),
  ('{"displayName":null,"description":"'||repeat('x',161)||'","theme":"LIGHT","buttons":[]}','descricao com 161'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WHATSAPP","title":null,"destinationUrl":null,"visible":false}]}','WhatsApp indisponivel'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"PHONE","title":null,"destinationUrl":null,"visible":false}]}','Telefone indisponivel'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":11,"type":"WEBSITE","title":null,"destinationUrl":null,"visible":true}]}','posicao 11'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1.5,"type":"WEBSITE","title":null,"destinationUrl":null,"visible":true}]}','posicao fracionaria'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":"1","type":"WEBSITE","title":null,"destinationUrl":null,"visible":true}]}','posicao texto'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":null,"visible":"sim"}]}','visivel nao booleano'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":null}]}','botao sem chave'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":null,"visible":true},{"position":1,"type":"SCHEDULING","title":null,"destinationUrl":null,"visible":true}]}','posicao repetida'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":"'||repeat('t',41)||'","destinationUrl":null,"visible":true}]}','titulo com 41'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":"http://loja.example.com/","visible":true}]}','destino http'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":"https://localhost/","visible":true}]}','destino local'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":null,"destinationUrl":"https://loja.test/","visible":true}]}','sufixo reservado (H8)'),
  ('{"displayName":null,"description":null,"theme":"LIGHT","buttons":['||(select string_agg('{"position":'||p||',"type":"WEBSITE","title":null,"destinationUrl":null,"visible":false}',',') from generate_series(1,10) p)||',{"position":10,"type":"WEBSITE","title":null,"destinationUrl":null,"visible":false}]}','11 botoes'),
  ('[]','conteudo nao objeto')) t(c,d);
select throws_ok($$select public.nfc_save_menu_draft((select id from m),2,jsonb_build_object('displayName','Loja'||chr(8238)||'x','description',null,'theme','LIGHT','buttons','[]'::jsonb))$$,
  '22023',null,'Nome com controle bidi recusado');
select throws_ok($$select public.nfc_save_menu_draft((select id from m),2,jsonb_build_object('displayName','Cafe'||chr(769),'description',null,'theme','LIGHT','buttons','[]'::jsonb))$$,
  '22023',null,'Nome NFD recusado (servidor normaliza antes)');

-- Rascunho com botao oculto incompleto: nao publicavel (todos os configurados precisam ser validos).
select is((public.nfc_save_menu_draft((select id from m),2,jsonb_build_object('displayName','Café Central','description','Aberto todos os dias '||chr(9749),
  'theme','DARK','buttons',jsonb_build_array(
    jsonb_build_object('position',3,'type','WEBSITE','title','Site','destinationUrl','https://cafe.example.com/','visible',true),
    jsonb_build_object('position',7,'type','FOOD_MENU','title',null,'destinationUrl',null,'visible',false)))))->'menu'->>'draftRevision','3',
  'Rascunho incompleto com lacunas de posicao aceito');
select throws_ok($$select public.nfc_publish_menu((select id from m),3,0,0,1,0,'adm-pub-0')$$,'PT422',null,'Oculto incompleto impede publicar');
select is((public.nfc_save_menu_draft((select id from m),3,jsonb_build_object('displayName','Café Central','description',null,'theme','DARK','buttons',jsonb_build_array(
    jsonb_build_object('position',3,'type','WEBSITE','title','Site','destinationUrl','https://cafe.example.com/','visible',false)))))->'menu'->>'draftRevision','4','Somente botao oculto');
select throws_ok($$select public.nfc_publish_menu((select id from m),4,0,0,1,0,'adm-pub-0')$$,'PT422',null,'Sem botao visivel: nao publicavel');
select is((public.nfc_save_menu_draft((select id from m),4,jsonb_build_object('displayName',null,'description',null,'theme','DARK','buttons',jsonb_build_array(
    jsonb_build_object('position',3,'type','WEBSITE','title','Site','destinationUrl','https://cafe.example.com/','visible',true)))))->'menu'->>'draftRevision','5','Sem nome');
select throws_ok($$select public.nfc_publish_menu((select id from m),5,0,0,1,0,'adm-pub-0')$$,'PT422',null,'Sem nome: nao publicavel');
select is((public.nfc_save_menu_draft((select id from m),5,jsonb_build_object('displayName','Café Central','description','Desde 1990','theme','DARK','buttons',jsonb_build_array(
    jsonb_build_object('position',3,'type','WEBSITE','title','Site','destinationUrl','https://cafe.example.com/','visible',true),
    jsonb_build_object('position',1,'type','SCHEDULING','title','Reservas','destinationUrl','https://agenda.example.com/r?x=1','visible',true),
    jsonb_build_object('position',9,'type','FOOD_MENU','title','Cardápio','destinationUrl','https://cardapio.example.com/','visible',false)))))->'menu'->>'draftRevision','6','Rascunho completo');
select throws_ok($$select public.nfc_publish_menu((select id from m),5,0,0,1,0,'adm-pub-1')$$,'PT409',null,'Rascunho desatualizado: PT409');
select throws_ok($$select public.nfc_publish_menu((select id from m),6,1,0,1,0,'adm-pub-1')$$,'PT409',null,'Publicacao vigente desatualizada: PT409');
select is((public.nfc_publish_menu((select id from m),6,0,0,1,0,'adm-pub-1'))->>'outcome','COMMITTED','Admin publica');
select is((public.nfc_publish_menu((select id from m),6,0,0,1,0,'adm-pub-1'))->>'outcome','IDEMPOTENT_REPLAY','Mesma publicacao: replay');
select throws_ok($$select public.nfc_publish_menu((select id from m),6,1,0,1,0,'adm-pub-1')$$,'23505',null,'Mesma chave, outra intencao: conflito');
select is((select (publication_revision, draft_revision, current_publication_id is not null)::text from public.nfc_menus where id=(select id from m)),
  '(1,6,t)','Ponteiro na publicacao 1; rascunho preservado');
select is((select (p.revision, p.draft_revision, p.display_name, p.description, p.theme, p.button_count)::text
  from public.nfc_menu_publications p join public.nfc_menus mm on mm.current_publication_id=p.id where mm.id=(select id from m)),
  '(1,6,"Café Central","Desde 1990",DARK,3)','Publicacao copia o cabecalho');
select is((select string_agg(position||':'||button_type||':'||title||':'||visible, ',' order by position) from public.nfc_menu_publication_buttons b
  join public.nfc_menus mm on mm.current_publication_id=b.publication_id where mm.id=(select id from m)),
  '1:SCHEDULING:Reservas:true,3:WEBSITE:Site:true,9:FOOD_MENU:Cardápio:false','Publicacao copia todos os botoes, inclusive ocultos (M6)');
select lives_ok($$set constraints all immediate$$,'Pacote publicado pelas funcoes passa nas verificacoes de commit');
set constraints all deferred;

-- Edicao posterior nao altera a publicacao vigente.
select is((public.nfc_save_menu_draft((select id from m),6,jsonb_build_object('displayName','Novo nome','description',null,'theme','LIGHT','buttons',jsonb_build_array(
    jsonb_build_object('position',2,'type','WEBSITE','title','Novo','destinationUrl','https://novo.example.com/','visible',true)))))->'menu'->>'draftRevision','7','Edicao apos publicar');
select is((select p.display_name from public.nfc_menu_publications p join public.nfc_menus mm on mm.current_publication_id=p.id where mm.id=(select id from m)),
  'Café Central','Publicacao vigente intacta durante a edicao');

-- ===== Bloqueios (D2/M7): visivel bloqueado impede; oculto bloqueado e publicado oculto; isolamento por empresa =====
select is((public.nfc_block_destination('2a000000-0000-4000-8000-000000000001','https://novo.example.com/','blk-menu-1','Golpe reportado pelo cliente'))->>'outcome',
  'COMMITTED','Admin bloqueia destino em A');
select throws_ok($$select public.nfc_publish_menu((select id from m),7,1,0,1,0,'adm-pub-2')$$,'PT423',null,'Destino visivel bloqueado: PT423');
select is((public.nfc_save_menu_draft((select id from m),7,jsonb_build_object('displayName','Novo nome','description',null,'theme','LIGHT','buttons',jsonb_build_array(
    jsonb_build_object('position',2,'type','WEBSITE','title','Novo','destinationUrl','https://novo.example.com/','visible',false),
    jsonb_build_object('position',4,'type','WEBSITE','title','Outro','destinationUrl','https://outro.example.com/','visible',true)))))->'menu'->>'draftRevision','8','Bloqueado agora oculto');
select is((public.nfc_publish_menu((select id from m),8,1,0,1,0,'adm-pub-2'))->'current'->>'revision','2','Oculto bloqueado nao impede publicar (D2)');
select is((select visible from public.nfc_menu_publication_buttons b join public.nfc_menus mm on mm.current_publication_id=b.publication_id
  where mm.id=(select id from m) and b.destination_url='https://novo.example.com/'),false,'Bloqueado publicado somente como oculto');
select is((select count(*)::int from public.nfc_menu_publications where menu_id=(select id from m)),2,'Historico: duas publicacoes');

-- ===== CLIENTE A (Opcao A: mesma autonomia digital, sem permissao por usuario) =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.nfc_publish_menu((select id from m),8,2,0,1,0,'cli-a-pub-1'))->'current'->>'revision','3','CLIENTE A publica rascunho salvo por outro usuario');
select is((select updated_by::text from public.nfc_menus where id=(select id from m)),'1a000000-0000-4000-8000-000000000001','Autor da ultima alteracao registrado');
select is((public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','cli-a-menu'))->>'outcome','COMMITTED','CLIENTE A cria menu em A');
select throws_ok($$select public.nfc_create_menu('2a000000-0000-4000-8000-000000000002','cli-a-menu-b')$$,'42501',null,'CLIENTE A nao cria menu em B');
select is((public.nfc_save_menu_draft((select id from m),8,jsonb_build_object('displayName','Editado por A','description',null,'theme','LIGHT','buttons','[]'::jsonb)))->'menu'->>'draftRevision',
  '9','CLIENTE A edita menu da propria empresa criado pelo admin');
select throws_ok($$select public.nfc_save_menu_draft('3a000000-0000-4000-8000-000000000002',1,'{"displayName":null,"description":null,"theme":"LIGHT","buttons":[]}')$$,
  '42501',null,'CLIENTE A nao edita menu de B com ID conhecido');
select throws_ok($$select public.nfc_publish_menu('3a000000-0000-4000-8000-000000000002',1,0,0,1,0,'cli-a-pub-b')$$,'42501',null,'CLIENTE A nao publica menu de B');
select is((select count(*)::int from public.nfc_menus where organization_id='2a000000-0000-4000-8000-000000000002'),0,'CLIENTE A nao le menus de B');
select ok((select count(*) from public.nfc_menu_publications where menu_id=(select id from m))=3
  and (select count(*) from public.nfc_menu_draft_buttons where menu_id=(select id from m))=0,'CLIENTE A le rascunho e historico de A');
select throws_ok($$insert into public.nfc_menus(organization_id,creation_idempotency_key,creation_request_hash,created_by,updated_by)
  values ('2a000000-0000-4000-8000-000000000001','direct-1',repeat('a',64),'1a000000-0000-4000-8000-000000000001','1a000000-0000-4000-8000-000000000001')$$,'42501',null,'CLIENTE sem INSERT direto em menus');
select throws_ok($$update public.nfc_menus set display_name='X' where id=(select id from m)$$,'42501',null,'CLIENTE sem UPDATE direto');
select throws_ok($$update public.nfc_menus set current_publication_id=null, publication_revision=0 where id=(select id from m)$$,'42501',null,'CLIENTE nao move o ponteiro');
select throws_ok($$insert into public.nfc_menu_draft_buttons(organization_id,menu_id,position,button_type,visible)
  values ('2a000000-0000-4000-8000-000000000001',(select id from m),1,'WEBSITE',true)$$,'42501',null,'CLIENTE sem INSERT direto em botoes');
select throws_ok($$delete from public.nfc_menu_publications where menu_id=(select id from m)$$,'42501',null,'CLIENTE nao exclui publicacoes');
select throws_ok($$insert into public.nfc_menu_publication_buttons(organization_id,publication_id,position,button_type,title,destination_url,visible)
  select organization_id,current_publication_id,10,'WEBSITE','X','https://x.example.com/',true from public.nfc_menus where id=(select id from m)$$,'42501',null,'CLIENTE nao acrescenta botao publicado');

-- ===== Outro CLIENTE A: revogacao do vinculo com o mesmo JWT =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((public.nfc_save_menu_draft((select id from m),9,'{"displayName":"Por 5","description":null,"theme":"LIGHT","buttons":[]}'))->'menu'->>'draftRevision','10','Segundo CLIENTE A edita');
-- Autoria (opcao B): menu criado por 1, rascunho salvo por 5, publicado por 3 (ADMIN).
select is((public.nfc_save_menu_draft((select id from public.nfc_menus where creation_idempotency_key='cli-a-menu'),1,
  '{"displayName":"Autoria","description":null,"theme":"LIGHT","buttons":[{"position":1,"type":"WEBSITE","title":"Site","destinationUrl":"https://autoria.example.com/","visible":true}]}'))
  ->'menu'->>'draftRevision','2','Usuario 5 salva menu criado pelo usuario 1');
select is((select (created_by, draft_updated_by, updated_by)::text from public.nfc_menus where creation_idempotency_key='cli-a-menu'),
  '(1a000000-0000-4000-8000-000000000001,1a000000-0000-4000-8000-000000000005,1a000000-0000-4000-8000-000000000005)','Salvar registra o editor do rascunho');
create temp table draft_time as select draft_updated_at from public.nfc_menus where creation_idempotency_key='cli-a-menu';
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((public.nfc_publish_menu((select id from public.nfc_menus where creation_idempotency_key='cli-a-menu'),2,0,0,1,0,'aut-pub-3'))->>'outcome','COMMITTED','ADMIN publica rascunho do usuario 5');
select is((select (mm.created_by, mm.draft_updated_by, mm.updated_by, p.created_by, p.draft_updated_by, p.draft_updated_at = mm.draft_updated_at,
  mm.draft_updated_at = (select draft_updated_at from draft_time))::text
  from public.nfc_menus mm join public.nfc_menu_publications p on p.id = mm.current_publication_id where mm.creation_idempotency_key='cli-a-menu'),
  '(1a000000-0000-4000-8000-000000000001,1a000000-0000-4000-8000-000000000005,1a000000-0000-4000-8000-000000000003,1a000000-0000-4000-8000-000000000003,1a000000-0000-4000-8000-000000000005,t,t)',
  'Criador preservado; editor do rascunho preservado e copiado na publicacao; publicador registrado');
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000005","role":"authenticated"}';
reset role;
delete from public.organization_members where user_id='1a000000-0000-4000-8000-000000000005';
set local role authenticated;
select throws_ok($$select public.nfc_save_menu_draft((select id from m),10,'{"displayName":"Revogado","description":null,"theme":"LIGHT","buttons":[]}')$$,
  '42501',null,'Vinculo revogado: edicao negada com o mesmo JWT');
select is((select count(*)::int from public.nfc_menus where id=(select id from m)),0,'Vinculo revogado: leitura negada');

-- ===== CLIENTE B, sem vinculo e anonimo =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.nfc_save_menu_draft((select id from m),10,'{"displayName":"B","description":null,"theme":"LIGHT","buttons":[]}')$$,'42501',null,'CLIENTE B nao edita menu de A');
select throws_ok($$select public.nfc_publish_menu((select id from m),10,3,0,1,0,'cli-b-pub')$$,'42501',null,'CLIENTE B nao publica menu de A');
select is((select count(*)::int from public.nfc_menu_publications where menu_id=(select id from m))
  + (select count(*)::int from public.nfc_menu_publication_buttons b where b.organization_id='2a000000-0000-4000-8000-000000000001'),0,'CLIENTE B nao le publicacoes de A');
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','none-menu')$$,'42501',null,'Sem vinculo nao cria');
select throws_ok($$select public.nfc_save_menu_draft((select id from m),10,'{"displayName":"N","description":null,"theme":"LIGHT","buttons":[]}')$$,'42501',null,'Sem vinculo nao edita');
select is((select count(*)::int from public.nfc_menus),0,'Sem vinculo nao le menus');
reset role;
set local role anon;
select throws_ok($$select public.nfc_create_menu('2a000000-0000-4000-8000-000000000001','anon-menu')$$,'42501',null,'Anonimo nao executa');
select throws_ok($$select id from public.nfc_menus$$,'42501',null,'Anonimo nao le menus');
reset role;

-- ===== Imutabilidade mesmo para o proprietario =====
select throws_ok($$update public.nfc_menu_publications set display_name='Alterada'$$,'23514',null,'Publicacao imutavel (UPDATE)');
select throws_ok($$delete from public.nfc_menu_publication_buttons$$,'23514',null,'Botoes publicados imutaveis (DELETE)');
select throws_ok($$update public.nfc_menu_publication_buttons set visible=true$$,'23514',null,'Bloqueado oculto nao vira visivel sem nova publicacao');

select * from finish();
rollback;
