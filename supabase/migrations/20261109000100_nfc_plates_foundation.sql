-- Identidade das placas NFC (P7 / decisao 8). Somente cadastro administrativo em PREPARED.
-- Sem modos, menus, configuracoes, URL publica, eventos ou transicoes de estado.
begin;

create table public.nfc_plates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  location_id uuid,
  -- 16 bytes aleatorios em Base64URL canonico sem padding: 21 caracteres livres e
  -- o ultimo carregando apenas 2 bits (A, Q, g ou w). Comparacao sensivel a caixa.
  public_code text not null,
  status text not null default 'PREPARED',
  created_at timestamptz not null default now(),
  -- Autoria minima sem FK: o identificador sobrevive a exclusao do usuario Auth.
  created_by uuid not null default auth.uid(),
  constraint nfc_plates_public_code_check
    check (public_code ~ '^[A-Za-z0-9_-]{21}[AQgw]$'),
  constraint nfc_plates_status_check
    check (status in ('PREPARED', 'ACTIVE', 'INACTIVE')),
  -- Unicidade global; sem DELETE, codigos emitidos nunca sao reutilizados.
  constraint nfc_plates_public_code_key unique (public_code),
  -- Atende consultas por tenant e futuras FKs compostas.
  constraint nfc_plates_organization_id_id_key unique (organization_id, id),
  constraint nfc_plates_organization_id_fkey
    foreign key (organization_id) references public.organizations(id)
    on delete restrict on update no action not deferrable,
  constraint nfc_plates_organization_location_fkey
    foreign key (organization_id, location_id)
    references public.locations(organization_id, id) match simple
    on delete restrict on update no action not deferrable
);

create index nfc_plates_organization_location_idx
  on public.nfc_plates (organization_id, location_id);

alter table public.nfc_plates enable row level security;
revoke all on table public.nfc_plates from public, anon, authenticated;
grant select on public.nfc_plates to authenticated;
-- id, status, created_at e created_by vem sempre dos defaults.
grant insert (organization_id, location_id, public_code) on public.nfc_plates to authenticated;

-- Mesmo grafo existente: papeis e membros nao dependem de placas.
create policy nfc_plates_select_member_or_admin on public.nfc_plates
  for select to authenticated
  using (
    exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    or exists (
      select 1 from public.organization_members
      where organization_id = nfc_plates.organization_id and user_id = (select auth.uid())
    )
  );
create policy nfc_plates_insert_admin on public.nfc_plates
  for insert to authenticated
  with check (
    exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
    and created_by = (select auth.uid())
    and status = 'PREPARED'
  );

-- Sem UPDATE nem DELETE pela API: identidade, codigo, tenant, unidade e estado
-- ficam imutaveis ate etapas autorizadas de ativacao/transferencia.
commit;
