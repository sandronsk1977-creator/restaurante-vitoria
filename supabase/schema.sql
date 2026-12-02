-- Restaurante Vitória - Supabase/PostgreSQL Schema (revisão)
-- NÃO executar em produção sem revisão/aprovação.
-- Não inclui service_role/sb_secret/senhas.

begin;

create extension if not exists pgcrypto;

-- =========================
-- ENUMS
-- =========================
do $$ begin
  create type public.user_role as enum ('customer', 'staff', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.order_status as enum (
    'Aguardando confirmação', 'Confirmado', 'Em preparação', 'Pronto',
    'Saiu para entrega', 'Entregue', 'Cancelado'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.order_origin as enum ('cardapio', 'pdv', 'balcao');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.service_type as enum ('Retirada', 'Entrega', 'Mesa', 'Balcão');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_status as enum ('Pendente', 'Pago', 'Parcial', 'Estornado', 'Cancelado');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.cash_register_status as enum ('Aberto', 'Fechado');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.cash_movement_type as enum ('Venda', 'Entrada', 'Sangria', 'Suprimento', 'Estorno', 'Ajuste');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.print_job_status as enum ('Pendente', 'Impresso', 'Erro', 'Cancelado');
exception when duplicate_object then null; end $$;

-- =========================
-- HELPERS
-- =========================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create sequence if not exists public.order_seq_seq start 1;

-- Gera seq de pedido via trigger SECURITY DEFINER para não expor nextval/currval a clientes autenticados.
create or replace function public.set_order_seq()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'set_order_seq só pode ser executada por trigger.';
  end if;
  -- Sempre gera seq no servidor, ignorando qualquer valor informado pelo cliente.
  new.seq := nextval('public.order_seq_seq');
  return new;
end;
$$;

-- =========================
-- PROFILES (1:1 com auth.users)
-- =========================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  name text not null default '',
  phone text not null default '',
  role public.user_role not null default 'customer',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Índice único case-insensitive para e-mail (não destrutivo).
-- Se já existirem duplicidades por diferença de caixa, o índice é apenas ignorado com aviso,
-- permitindo que a correção seja feita manualmente antes de recriar.
do $$
begin
  if exists (
    select 1 from public.profiles
    where email is not null
    group by lower(email)
    having count(*) > 1
  ) then
    raise warning 'Índice único case-insensitive de profiles.email não criado: existem e-mails duplicados por caixa.';
  else
    create unique index if not exists profiles_email_lower_key
      on public.profiles (lower(email))
      where email is not null;
  end if;
end $$;

-- =========================
-- CATEGORIES / PRODUCTS
-- =========================
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text unique,
  name text not null,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  external_id text unique, -- compatibilidade com catálogo atual (ex.: file-frango)
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  description text not null default '',
  price numeric(12,2) not null check (price >= 0),
  image_url text not null default '',
  alt text not null default '',
  active boolean not null default true,
  featured boolean not null default false,
  allow_addons boolean not null default false,
  options jsonb not null default '[]'::jsonb, -- opções/variantes do cardápio
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_category on public.products(category_id);
create index if not exists idx_products_active on public.products(active);

-- =========================
-- CUSTOMERS (cadastro opcional / CRM)
-- =========================
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null default '',
  phone text not null default '',
  email text,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_phone on public.customers(phone);
create index if not exists idx_customers_user on public.customers(user_id);

-- =========================
-- MESAS / COMANDAS
-- =========================
create table if not exists public.tables (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  capacity int,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.commands (
  id uuid primary key default gen_random_uuid(),
  table_id uuid references public.tables(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  identifier text not null, -- ex.: Mesa 4 / Comanda 12
  status text not null default 'Aberta' check (status in ('Aberta','Fechada','Cancelada')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  opened_by uuid references auth.users(id) on delete set null,
  closed_by uuid references auth.users(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_commands_status on public.commands(status);
create index if not exists idx_commands_table on public.commands(table_id);

-- =========================
-- CAIXA
-- =========================
create table if not exists public.cash_registers (
  id uuid primary key default gen_random_uuid(),
  opened_by uuid references auth.users(id) on delete set null,
  closed_by uuid references auth.users(id) on delete set null,
  status public.cash_register_status not null default 'Aberto',
  opening_amount numeric(12,2) not null default 0 check (opening_amount >= 0),
  closing_amount_informed numeric(12,2),
  closing_amount_expected numeric(12,2),
  difference_amount numeric(12,2),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_cash_registers_status on public.cash_registers(status);

-- =========================
-- ORDERS
-- =========================
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  seq bigint not null unique,
  access_token uuid not null default gen_random_uuid() unique, -- acompanhamento seguro de visitante
  user_id uuid references auth.users(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  command_id uuid references public.commands(id) on delete set null,
  table_id uuid references public.tables(id) on delete set null,
  cash_register_id uuid references public.cash_registers(id) on delete set null,
  origin public.order_origin not null default 'cardapio',
  status public.order_status not null default 'Aguardando confirmação',
  service_type public.service_type not null default 'Retirada',
  customer_name text not null default '',
  customer_phone text not null default '',
  delivery_address jsonb not null default '{}'::jsonb,
  table_ref text not null default '',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  surcharge numeric(12,2) not null default 0 check (surcharge >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null, -- atendente/admin no PDV
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_total_consistency_check check (total = greatest(0, subtotal - discount + surcharge))
);

create index if not exists idx_orders_user on public.orders(user_id);
create index if not exists idx_orders_customer on public.orders(customer_id);
create index if not exists idx_orders_status on public.orders(status);
create index if not exists idx_orders_created_at on public.orders(created_at desc);
create index if not exists idx_orders_seq on public.orders(seq desc);
create index if not exists idx_orders_command on public.orders(command_id);
create index if not exists idx_orders_cash_register on public.orders(cash_register_id);

-- =========================
-- ORDER ITEMS (snapshot de preço)
-- =========================
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_external_id text, -- compatibilidade
  name_snapshot text not null,
  quantity int not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  options jsonb not null default '{}'::jsonb,
  addons jsonb not null default '[]'::jsonb,
  notes text not null default '',
  line_subtotal numeric(12,2) not null check (line_subtotal >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_order_items_order on public.order_items(order_id);
create index if not exists idx_order_items_product on public.order_items(product_id);

-- =========================
-- PAYMENTS
-- =========================
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  cash_register_id uuid references public.cash_registers(id) on delete set null,
  method text not null, -- Dinheiro, Pix, Cartão de crédito, Cartão de débito...
  amount numeric(12,2) not null check (amount >= 0),
  status public.payment_status not null default 'Pendente',
  change_for numeric(12,2) check (change_for is null or change_for >= 0),
  metadata jsonb not null default '{}'::jsonb,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_order on public.payments(order_id);
create index if not exists idx_payments_cash_register on public.payments(cash_register_id);
create index if not exists idx_payments_status on public.payments(status);

-- =========================
-- CASH MOVEMENTS
-- =========================
create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  cash_register_id uuid not null references public.cash_registers(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  type public.cash_movement_type not null,
  amount numeric(12,2) not null check (amount >= 0),
  method text,
  description text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_cash_movements_register on public.cash_movements(cash_register_id);
create index if not exists idx_cash_movements_created_at on public.cash_movements(created_at desc);

-- =========================
-- PRINT JOBS (térmica 80mm)
-- =========================
create table if not exists public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete cascade,
  command_id uuid references public.commands(id) on delete cascade,
  cash_register_id uuid references public.cash_registers(id) on delete cascade,
  type text not null check (type in ('order','kitchen','command','cash_close','receipt')),
  status public.print_job_status not null default 'Pendente',
  paper_width_mm int not null default 80 check (paper_width_mm in (58,80)),
  payload jsonb not null default '{}'::jsonb, -- dados normalizados para renderização
  rendered_text text not null default '', -- texto/escpos pronto ou base para impressão
  attempts int not null default 0 check (attempts >= 0),
  last_error text,
  requested_by uuid references auth.users(id) on delete set null,
  printed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_print_jobs_status on public.print_jobs(status);
create index if not exists idx_print_jobs_order on public.print_jobs(order_id);

-- =========================
-- AUDIT LOGS
-- =========================
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_role public.user_role,
  action text not null,
  table_name text not null,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_table_record on public.audit_logs(table_name, record_id);
create index if not exists idx_audit_logs_created_at on public.audit_logs(created_at desc);


-- =========================
-- UPDATED_AT TRIGGERS
-- =========================
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='trg_profiles_updated_at') then
    create trigger trg_profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_categories_updated_at') then
    create trigger trg_categories_updated_at before update on public.categories for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_products_updated_at') then
    create trigger trg_products_updated_at before update on public.products for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_customers_updated_at') then
    create trigger trg_customers_updated_at before update on public.customers for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_tables_updated_at') then
    create trigger trg_tables_updated_at before update on public.tables for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_commands_updated_at') then
    create trigger trg_commands_updated_at before update on public.commands for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_cash_registers_updated_at') then
    create trigger trg_cash_registers_updated_at before update on public.cash_registers for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_orders_set_seq') then
    create trigger trg_orders_set_seq before insert on public.orders for each row execute function public.set_order_seq();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_orders_updated_at') then
    create trigger trg_orders_updated_at before update on public.orders for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_payments_updated_at') then
    create trigger trg_payments_updated_at before update on public.payments for each row execute function public.set_updated_at();
  end if;
  if not exists (select 1 from pg_trigger where tgname='trg_print_jobs_updated_at') then
    create trigger trg_print_jobs_updated_at before update on public.print_jobs for each row execute function public.set_updated_at();
  end if;
end $$;

-- =========================
-- AUTH / PROFILE / ROLE SAFETY
-- =========================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, phone, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', ''),
    'customer'::public.user_role
  )
  on conflict (id) do update
    set email = excluded.email,
        name = case when public.profiles.name = '' then excluded.name else public.profiles.name end,
        phone = case when public.profiles.phone = '' then excluded.phone else public.profiles.phone end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Mantém email do perfil sincronizado com auth.users (fonte confiável).
create or replace function public.handle_user_email_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if lower(new.email) is distinct from lower(old.email) then
    update public.profiles
       set email = lower(new.email)
     where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_sync on auth.users;
create trigger on_auth_user_email_sync
after update of email on auth.users
for each row execute function public.handle_user_email_sync();

-- Impede auto-promoção de role/admin e bloqueia alterações sensíveis pelo próprio cliente
create or replace function public.prevent_profile_privilege_escalation()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor_role public.user_role;
  v_auth_email text;
begin
  -- service role / contexto sem JWT (SQL Editor/admin) pode gerenciar.
  if auth.uid() is null then
    return new;
  end if;

  select role into actor_role from public.profiles where id = auth.uid();
  select lower(u.email) into v_auth_email from auth.users u where u.id = new.id;

  -- Email do perfil deve corresponder ao email confiável de auth.users (comparação case-insensitive).
  if tg_op = 'INSERT' then
    if lower(new.email) is distinct from v_auth_email then
      raise exception 'Email do perfil deve corresponder ao email confiável de auth.users.';
    end if;
    if new.role is distinct from 'customer'::public.user_role then
      raise exception 'Não é permitido criar perfil com papel privilegiado.';
    end if;
    if new.active is distinct from true then
      raise exception 'Não é permitido criar perfil inativo.';
    end if;
    return new;
  end if;

  -- UPDATE: bloquear alterações arbitrárias de email.
  if lower(new.email) is distinct from lower(old.email) then
    if lower(new.email) is distinct from v_auth_email then
      raise exception 'Não é permitido alterar o email do perfil arbitrariamente.';
    end if;
  end if;

  -- UPDATE: o id do perfil nunca muda (nem por admin). Evita troca de identidade.
  if new.id is distinct from old.id then
    raise exception 'Alteração inválida.';
  end if;

  if actor_role is distinct from 'admin' then
    if new.role is distinct from old.role then
      raise exception 'Não é permitido alterar o próprio papel/permissão.';
    end if;
    if new.active is distinct from old.active then
      raise exception 'Não é permitido alterar status de ativação.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_prevent_escalation on public.profiles;
create trigger trg_profiles_prevent_escalation
before insert or update on public.profiles
for each row execute function public.prevent_profile_privilege_escalation();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.active = true
  );
$$;

create or replace function public.is_staff_or_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('staff','admin') and p.active = true
  );
$$;

-- Promoção segura do primeiro admin (bootstrap controlado)
-- Procedimento recomendado:
-- 1) Criar o usuário administrador no Supabase Auth por canal controlado (Dashboard > Authentication > Users > Add user,
--    ou Admin API com service_role). Isso evita que cadastro público antecipado ocupe a identidade do admin.
-- 2) Garantir que o usuário tenha email confirmado em auth.users (email_confirmed_at IS NOT NULL). No MVP com confirmação
--    de email desativada, criar o usuário pelo Dashboard/Admin API (que confirma) antes de expor cadastro público.
-- 3) Fazer login ao menos uma vez no app para que o trigger on_auth_user_created crie o perfil em public.profiles.
-- 4) No Supabase SQL Editor (contexto postgres/service_role), executar:
--      select public.bootstrap_first_admin('<EMAIL-DO-ADMIN>');
--      -- opcional/recomendado: informar target_user_id para evitar ambiguidade
--      -- select public.bootstrap_first_admin('<EMAIL-DO-ADMIN>', 'UUID-DO-AUTH-USERS');
-- 5) Validar: select id, email, role, active from public.profiles where lower(email)=lower('<EMAIL-DO-ADMIN>');
-- 6) Depois disso, novos admins devem ser promovidos apenas por um admin autenticado (fluxo administrativo/RLS),
--    nunca por auto-promoção de cliente.
-- Segurança:
-- - EXECUTE revogado de PUBLIC/anon/authenticated; concedido apenas a postgres/service_role.
-- - Bloqueio transacional advisory impede corrida entre chamadas concorrentes.
-- - Só promove quando NÃO existe nenhum admin.
-- - Exige auth.users existente, email confirmado, provider email e perfil correspondente com email confiável.
-- - Não cria usuário Auth; apenas promove perfil existente.
drop function if exists public.bootstrap_first_admin(text);
create or replace function public.bootstrap_first_admin(target_email text, target_user_id uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  admins_count int;
  v_target_email text;
  v_auth_user_id uuid;
  v_auth_email text;
  v_auth_email_confirmed_at timestamptz;
  v_auth_provider text;
  v_profile_id uuid;
  v_profile_email text;
begin
  -- Bloqueio transacional: protege contra chamadas concorrentes de bootstrap.
  perform pg_advisory_xact_lock(hashtext('public.bootstrap_first_admin'));

  v_target_email := lower(btrim(coalesce(target_email, '')));
  if v_target_email = '' or position('@' in v_target_email) = 0 then
    raise exception 'E-mail inválido.';
  end if;

  select count(*) into admins_count from public.profiles where role = 'admin';
  if admins_count > 0 then
    raise exception 'Já existe administrador. Promoção deve ser feita por um admin.';
  end if;

  -- Fonte confiável: auth.users. Impede que cadastro público antecipado em profiles ocupe a identidade.
  if target_user_id is not null then
    select u.id, lower(u.email), u.email_confirmed_at, coalesce(u.raw_app_meta_data->>'provider', '')
      into v_auth_user_id, v_auth_email, v_auth_email_confirmed_at, v_auth_provider
      from auth.users u
     where u.id = target_user_id
       and lower(u.email) = v_target_email
     limit 1;
  else
    select u.id, lower(u.email), u.email_confirmed_at, coalesce(u.raw_app_meta_data->>'provider', '')
      into v_auth_user_id, v_auth_email, v_auth_email_confirmed_at, v_auth_provider
      from auth.users u
     where lower(u.email) = v_target_email
     limit 1;
  end if;

  if v_auth_user_id is null then
    raise exception 'Usuário Auth não encontrado. Crie o usuário administrador por canal controlado antes do bootstrap.';
  end if;
  if v_auth_email_confirmed_at is null then
    raise exception 'Email do usuário Auth não está confirmado. Confirme/crie o usuário por canal controlado antes do bootstrap.';
  end if;
  if v_auth_provider <> 'email' then
    raise exception 'Provedor de autenticação inválido para bootstrap de admin.';
  end if;

  select p.id, lower(p.email)
    into v_profile_id, v_profile_email
    from public.profiles p
   where p.id = v_auth_user_id;

  if v_profile_id is null then
    raise exception 'Perfil não encontrado. Crie a conta e faça login antes de promover.';
  end if;
  if v_profile_email is distinct from v_auth_email then
    raise exception 'Email do perfil não corresponde ao email confiável de auth.users.';
  end if;

  update public.profiles
     set role = 'admin', active = true, email = v_auth_email
   where id = v_auth_user_id
     and lower(email) = v_auth_email;

  if not found then
    raise exception 'Não foi possível promover o perfil administrador.';
  end if;
end;
$$;

revoke all on function public.bootstrap_first_admin(text, uuid) from public, anon, authenticated;
grant execute on function public.bootstrap_first_admin(text, uuid) to postgres, service_role;

-- =========================
-- ORDER TRACKING SEGURO (VISITANTE)
-- =========================
-- Não expõe tabela orders publicamente; acompanhamento por token via RPC.
create or replace function public.get_order_by_token(p_token uuid)
returns table (
  id uuid, seq bigint, status public.order_status, service_type public.service_type,
  customer_name text, total numeric, created_at timestamptz, updated_at timestamptz,
  items jsonb
) language sql stable security definer set search_path = public as $$
  select o.id, o.seq, o.status, o.service_type, o.customer_name, o.total, o.created_at, o.updated_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', oi.name_snapshot,
        'quantity', oi.quantity,
        'unit_price', oi.unit_price,
        'line_subtotal', oi.line_subtotal,
        'options', oi.options,
        'addons', oi.addons,
        'notes', oi.notes
      ) order by oi.created_at)
      from public.order_items oi where oi.order_id = o.id
    ), '[]'::jsonb) as items
  from public.orders o
  where o.access_token = p_token
  limit 1;
$$;

revoke all on function public.get_order_by_token(uuid) from public;
grant execute on function public.get_order_by_token(uuid) to anon, authenticated;

-- Criação de pedido por visitante/cliente (checkout). Calcula totais no backend.
-- Endurecido: preço somente do banco, produto deve existir/estar ativo, sem fallback de unitPrice do cliente.
-- Adicionais: permitidos somente quando products.allow_addons=true; apenas produtos ativos da categoria 'adicionais'.
-- Cálculo: addon.quantity é por unidade do produto principal; subtotal da linha = (unit_price + soma(addon.unitPrice*addon.quantity)) * quantity.
-- Compatível com assets/js/checkout.js e assets/js/cart.js/main.js.
create or replace function public.create_public_order(
  p_customer_name text,
  p_customer_phone text,
  p_service_type public.service_type,
  p_delivery_address jsonb,
  p_notes text,
  p_items jsonb,
  p_payment jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_seq bigint;
  v_token uuid;
  v_user_id uuid;
  v_subtotal numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_item jsonb;
  v_qty int;
  v_unit numeric(12,2);
  v_line numeric(12,2);
  v_name text;
  v_product_id uuid;
  v_product_allows_addons boolean := false;
  v_external_id text;
  v_addons jsonb := '[]'::jsonb;
  v_addon jsonb;
  v_addon_ext_id text;
  v_addon_product_id uuid;
  v_addon_name text;
  v_addon_qty int;
  v_addon_unit numeric(12,2);
  v_addon_line numeric(12,2);
  v_addon_category_slug text;
  v_addon_extras_per_unit numeric(12,2) := 0;
  v_options jsonb := '{}'::jsonb;
  v_payment_method text;
  v_change_for numeric(12,2);
  v_addr jsonb;
  v_street text;
  v_neighborhood text;
  v_reference text;
  v_city text;
  v_cep text;
  v_phone_digits text;
  v_recent_count int;
begin
  v_user_id := auth.uid();

  -- Limites e validações básicas
  if p_customer_name is null or btrim(p_customer_name) = '' then
    raise exception 'Nome do cliente é obrigatório.';
  end if;
  p_customer_name := left(btrim(p_customer_name), 120);

  if p_customer_phone is null then
    p_customer_phone := '';
  end if;
  p_customer_phone := left(regexp_replace(btrim(p_customer_phone), '[^0-9+()[:space:]-]', '', 'g'), 30);
  if p_customer_phone <> '' and length(regexp_replace(p_customer_phone, '[^0-9]', '', 'g')) < 8 then
    raise exception 'Telefone inválido.';
  end if;

  -- Proteção antiabuso (rate limit simples por telefone/usuário).
  -- Complementa (não substitui) limites de plataforma/reverse proxy.
  v_phone_digits := regexp_replace(p_customer_phone, '[^0-9]', '', 'g');
  if v_phone_digits <> '' then
    select count(*) into v_recent_count
      from public.orders o
     where regexp_replace(o.customer_phone, '[^0-9]', '', 'g') = v_phone_digits
       and o.created_at > now() - interval '2 minutes';
    if v_recent_count >= 3 then
      raise exception 'Muitos pedidos em sequência para este telefone. Aguarde alguns minutos.';
    end if;
  end if;

  if v_user_id is not null then
    select count(*) into v_recent_count
      from public.orders o
     where o.user_id = v_user_id
       and o.created_at > now() - interval '1 minute';
    if v_recent_count >= 5 then
      raise exception 'Muitos pedidos em sequência. Aguarde alguns instantes.';
    end if;
  end if;

  if p_notes is null then
    p_notes := '';
  end if;
  p_notes := left(btrim(p_notes), 500);

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Pedido sem itens.';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Pedido sem itens.';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Quantidade de itens excede o limite permitido.';
  end if;

  -- Checkout público: apenas Retirada e Entrega. Mesa/Balcão ficam para PDV/staff.
  if p_service_type not in ('Retirada', 'Entrega') then
    raise exception 'Tipo de atendimento inválido para checkout público.';
  end if;

  -- Endereço (validar quando entrega)
  v_addr := case when jsonb_typeof(p_delivery_address) = 'object' then p_delivery_address else '{}'::jsonb end;
  v_street := left(btrim(coalesce(v_addr->>'street','')), 160);
  v_neighborhood := left(btrim(coalesce(v_addr->>'neighborhood','')), 120);
  v_reference := left(btrim(coalesce(v_addr->>'reference','')), 160);
  v_city := left(btrim(coalesce(v_addr->>'city','')), 120);
  v_cep := left(regexp_replace(btrim(coalesce(v_addr->>'cep','')), '[^0-9-]', '', 'g'), 12);
  v_addr := jsonb_build_object(
    'street', v_street,
    'neighborhood', v_neighborhood,
    'reference', v_reference,
    'city', v_city,
    'cep', v_cep
  );
  if p_service_type = 'Entrega' then
    if v_street = '' or v_neighborhood = '' then
      raise exception 'Endereço incompleto para entrega.';
    end if;
  end if;

  -- Pagamento: método permitido
  if p_payment is null or jsonb_typeof(p_payment) <> 'object' then
    p_payment := '{}'::jsonb;
  end if;
  v_payment_method := left(btrim(coalesce(p_payment->>'method','')), 40);
  -- Compatibilidade exata com assets/js/checkout.js (PAYMENTS): Pix, Dinheiro, Cartão de crédito, Cartão de débito.
  -- Aceita "PIX" por tolerância a dados legados/variações.
  if v_payment_method = 'PIX' then
    v_payment_method := 'Pix';
  end if;
  if v_payment_method not in ('Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito') then
    raise exception 'Método de pagamento inválido.';
  end if;

  v_change_for := null;
  if v_payment_method <> 'Dinheiro' and coalesce(p_payment->>'changeFor','') <> '' then
    raise exception 'Troco só é permitido para pagamento em dinheiro.';
  end if;
  if coalesce(p_payment->>'changeFor','') <> '' then
    if coalesce(p_payment->>'changeFor','') !~ '^[0-9]+([.,][0-9]{1,2})?$' then
      raise exception 'Valor de troco inválido.';
    end if;
    v_change_for := round(replace(p_payment->>'changeFor', ',', '.')::numeric, 2);
    if v_change_for < 0 or v_change_for > 9999999999.99 then
      raise exception 'Valor de troco inválido.';
    end if;
  end if;

  insert into public.orders (
    user_id, origin, status, service_type, customer_name, customer_phone,
    delivery_address, subtotal, discount, surcharge, total, notes
  ) values (
    v_user_id, 'cardapio', 'Aguardando confirmação', p_service_type, p_customer_name, p_customer_phone,
    v_addr, 0, 0, 0, 0, p_notes
  ) returning id, seq, access_token into v_order_id, v_seq, v_token;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Item de pedido inválido.';
    end if;

    -- Quantidade validada no backend
    begin
      v_qty := (v_item->>'quantity')::int;
    exception when others then
      raise exception 'Quantidade inválida para item do pedido.';
    end;
    if v_qty < 1 or v_qty > 99 then
      raise exception 'Quantidade inválida para item do pedido.';
    end if;

    v_external_id := nullif(btrim(coalesce(v_item->>'productId','')), '');
    if v_external_id is null then
      raise exception 'Produto do catálogo sem identificador (productId).';
    end if;
    v_external_id := left(v_external_id, 80);

    -- Produto deve existir e estar ativo; preço/nome vêm exclusivamente do banco
    select p.id, p.price, p.name, p.allow_addons
      into v_product_id, v_unit, v_name, v_product_allows_addons
      from public.products p
     where p.external_id = v_external_id
       and p.active = true;

    if not found or v_product_id is null or v_unit is null then
      raise exception 'Produto inválido ou indisponível: %', v_external_id;
    end if;

    v_unit := round(v_unit::numeric, 2);
    if v_unit < 0 or v_unit > 9999999999.99 then
      raise exception 'Preço inválido para produto: %', v_external_id;
    end if;

    -- Adicionais: somente produtos cadastrados/ativos na categoria adicionais, preço do banco.
    -- Regra de cálculo (compatível com assets/js/cart.js e assets/js/main.js):
    -- addon.quantity é por unidade do produto principal; o extra por unidade é
    -- sum(addon.unitPrice * addon.quantity), e o subtotal da linha é
    -- (unitPrice + extra_per_unit) * item.quantity.
    v_addons := '[]'::jsonb;
    v_addon_extras_per_unit := 0;
    if (v_item ? 'addons') and jsonb_typeof(v_item->'addons') <> 'null' and jsonb_typeof(v_item->'addons') <> 'array' then
      raise exception 'Formato inválido para adicionais: esperado array.';
    end if;
    if jsonb_typeof(v_item->'addons') = 'array' then
      if jsonb_array_length(v_item->'addons') > 0 and coalesce(v_product_allows_addons, false) = false then
        raise exception 'Produto não permite adicionais: %', v_external_id;
      end if;
      if jsonb_array_length(v_item->'addons') > 20 then
        raise exception 'Quantidade de adicionais excede o limite permitido.';
      end if;
      for v_addon in select * from jsonb_array_elements(v_item->'addons')
      loop
        if jsonb_typeof(v_addon) <> 'object' then
          raise exception 'Adicional inválido.';
        end if;

        v_addon_ext_id := nullif(btrim(coalesce(v_addon->>'productId', v_addon->>'id', '')), '');
        if v_addon_ext_id is null then
          raise exception 'Adicional não cadastrado ou sem identificador.';
        end if;
        v_addon_ext_id := left(v_addon_ext_id, 80);

        begin
          v_addon_qty := coalesce((v_addon->>'quantity')::int, 1);
        exception when others then
          raise exception 'Quantidade inválida de adicional.';
        end;
        if v_addon_qty < 1 or v_addon_qty > 20 then
          raise exception 'Quantidade inválida de adicional.';
        end if;

        select p.id, p.price, p.name, c.slug
          into v_addon_product_id, v_addon_unit, v_addon_name, v_addon_category_slug
          from public.products p
          left join public.categories c on c.id = p.category_id
         where p.external_id = v_addon_ext_id
           and p.active = true;

        if not found or v_addon_product_id is null or v_addon_unit is null then
          raise exception 'Adicional inválido ou indisponível: %', v_addon_ext_id;
        end if;
        if coalesce(v_addon_category_slug, '') <> 'adicionais' then
          raise exception 'Item não permitido como adicional: %', v_addon_ext_id;
        end if;

        v_addon_unit := round(v_addon_unit::numeric, 2);
        if v_addon_unit < 0 or v_addon_unit > 9999999999.99 then
          raise exception 'Preço inválido de adicional: %', v_addon_ext_id;
        end if;
        v_addon_line := round((v_addon_unit * v_addon_qty)::numeric, 2); -- por unidade do produto principal
        v_addon_extras_per_unit := round((v_addon_extras_per_unit + v_addon_line)::numeric, 2);

        v_addons := v_addons || jsonb_build_array(jsonb_build_object(
          'productId', v_addon_ext_id,
          'name', left(v_addon_name, 120),
          'quantity', v_addon_qty,
          'unitPrice', v_addon_unit,
          'total', v_addon_line
        ));
      end loop;
    end if;

    v_line := round(((v_unit + v_addon_extras_per_unit) * v_qty)::numeric, 2);

    if v_line < 0 or v_line > 9999999999.99 then
      raise exception 'Subtotal inválido para item.';
    end if;
    v_subtotal := round((v_subtotal + v_line)::numeric, 2);
    if v_subtotal < 0 or v_subtotal > 9999999999.99 then
      raise exception 'Subtotal do pedido excede limite permitido.';
    end if;

    -- options: validar estrutura e limitar tamanho para evitar dados arbitrários.
    v_options := '{}'::jsonb;
    if (v_item ? 'options') and jsonb_typeof(v_item->'options') <> 'null' then
      if jsonb_typeof(v_item->'options') <> 'object' then
        raise exception 'Formato inválido para options: esperado objeto.';
      end if;
      v_options := v_item->'options';
      if pg_column_size(v_options) > 4096 then
        raise exception 'Campo options excede o limite permitido.';
      end if;
    end if;

    insert into public.order_items (
      order_id, product_id, product_external_id, name_snapshot, quantity, unit_price,
      options, addons, notes, line_subtotal
    ) values (
      v_order_id, v_product_id, v_external_id, left(v_name, 160), v_qty, v_unit,
      v_options,
      v_addons,
      left(btrim(coalesce(v_item->>'notes','')), 500),
      v_line
    );
  end loop;

  v_total := round(v_subtotal::numeric, 2);
  if v_total < 0 or v_total > 9999999999.99 then
    raise exception 'Total inválido.';
  end if;
  if v_change_for is not null and v_change_for < v_total then
    raise exception 'Valor para troco deve ser maior ou igual ao total.';
  end if;

  -- Totais calculados exclusivamente no servidor. A proteção contra escrita
  -- direta em pedidos/pagamentos é feita por trigger (guard_financial_write).
  update public.orders
     set subtotal = v_subtotal,
         discount = 0,
         surcharge = 0,
         total = v_total
   where id = v_order_id;

  -- Pagamento declarado (não confirma recebimento; status pendente)
  insert into public.payments (order_id, method, amount, status, change_for, metadata, created_by)
  values (
    v_order_id,
    v_payment_method,
    v_total,
    'Pendente',
    v_change_for,
    jsonb_build_object(
      'method', v_payment_method,
      'changeFor', v_change_for
    ),
    v_user_id
  );

  return jsonb_build_object(
    'order_id', v_order_id,
    'seq', v_seq,
    'access_token', v_token,
    'status', 'Aguardando confirmação'
  );
end;
$$;

revoke all on function public.create_public_order(text,text,public.service_type,jsonb,text,jsonb,jsonb) from public;
grant execute on function public.create_public_order(text,text,public.service_type,jsonb,text,jsonb,jsonb) to anon, authenticated;

-- =========================
-- CRIAÇÃO DE PEDIDO POR STAFF/PDV
-- =========================
-- Mesa/Balcão/Retirada/Entrega internos. Preços, adicionais e totais são sempre
-- calculados no servidor. Somente staff/admin ativos podem executar.
-- Remove assinatura antiga (9 parâmetros) para evitar sobrecarga ambígua.
drop function if exists public.create_staff_order(text,text,public.service_type,text,text,jsonb,jsonb,numeric,numeric);

create or replace function public.create_staff_order(
  p_customer_name text,
  p_customer_phone text,
  p_service_type public.service_type,
  p_table_ref text,
  p_notes text,
  p_items jsonb,
  p_payments jsonb,
  p_discount numeric default 0,
  p_surcharge numeric default 0,
  p_delivery_address jsonb default '{}'::jsonb,
  p_cash_register_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
  v_seq bigint;
  v_token uuid;
  v_user_id uuid := auth.uid();
  v_subtotal numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_discount numeric(12,2) := 0;
  v_surcharge numeric(12,2) := 0;
  v_item jsonb;
  v_qty int;
  v_unit numeric(12,2);
  v_line numeric(12,2);
  v_name text;
  v_product_id uuid;
  v_product_allows_addons boolean := false;
  v_external_id text;
  v_addons jsonb := '[]'::jsonb;
  v_addon jsonb;
  v_addon_ext_id text;
  v_addon_product_id uuid;
  v_addon_name text;
  v_addon_qty int;
  v_addon_unit numeric(12,2);
  v_addon_line numeric(12,2);
  v_addon_category_slug text;
  v_addon_extras_per_unit numeric(12,2) := 0;
  v_options jsonb := '{}'::jsonb;
  v_payment jsonb;
  v_payment_method text;
  v_payment_amount numeric(12,2);
  v_payment_sum numeric(12,2) := 0;
  v_payment_count int := 0;
  v_change_for numeric(12,2);
  v_payment_id uuid;
  v_phone_digits text;
  v_addr jsonb;
  v_street text;
  v_neighborhood text;
  v_reference text;
  v_city text;
  v_cep text;
  v_cash_register_id uuid := p_cash_register_id;
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;

  if p_customer_name is null or btrim(p_customer_name) = '' then
    raise exception 'Nome do cliente é obrigatório.';
  end if;
  p_customer_name := left(btrim(p_customer_name), 120);

  if p_customer_phone is null then
    p_customer_phone := '';
  end if;
  p_customer_phone := left(regexp_replace(btrim(p_customer_phone), '[^0-9+()[:space:]-]', '', 'g'), 30);
  v_phone_digits := regexp_replace(p_customer_phone, '[^0-9]', '', 'g');
  if p_customer_phone <> '' and length(v_phone_digits) < 8 then
    raise exception 'Telefone inválido.';
  end if;

  if p_notes is null then
    p_notes := '';
  end if;
  p_notes := left(btrim(p_notes), 500);

  if p_service_type not in ('Mesa', 'Balcão', 'Retirada', 'Entrega') then
    raise exception 'Tipo de atendimento inválido.';
  end if;

  p_table_ref := left(btrim(coalesce(p_table_ref, '')), 120);
  if p_service_type = 'Mesa' and p_table_ref = '' then
    raise exception 'Informe a mesa/referência.';
  end if;

  -- Endereço opcional, obrigatório para entrega.
  v_addr := case when jsonb_typeof(p_delivery_address) = 'object' then p_delivery_address else '{}'::jsonb end;
  v_street := left(btrim(coalesce(v_addr->>'street','')), 160);
  v_neighborhood := left(btrim(coalesce(v_addr->>'neighborhood','')), 120);
  v_reference := left(btrim(coalesce(v_addr->>'reference','')), 160);
  v_city := left(btrim(coalesce(v_addr->>'city','')), 120);
  v_cep := left(regexp_replace(btrim(coalesce(v_addr->>'cep','')), '[^0-9-]', '', 'g'), 12);
  v_addr := jsonb_build_object(
    'street', v_street,
    'neighborhood', v_neighborhood,
    'reference', v_reference,
    'city', v_city,
    'cep', v_cep
  );
  if p_service_type = 'Entrega' and (v_street = '' or v_neighborhood = '') then
    raise exception 'Endereço incompleto para entrega.';
  end if;

  -- Caixa é opcional, mas se informado precisa estar aberto.
  if v_cash_register_id is not null then
    if not exists (
      select 1 from public.cash_registers cr
      where cr.id = v_cash_register_id and cr.status = 'Aberto'
    ) then
      raise exception 'Caixa informado não existe ou não está aberto.';
    end if;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Pedido sem itens.';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Pedido sem itens.';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Quantidade de itens excede o limite permitido.';
  end if;

  -- Itens: preço e nome sempre do banco.
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Item de pedido inválido.';
    end if;

    begin
      v_qty := (v_item->>'quantity')::int;
    exception when others then
      raise exception 'Quantidade inválida para item do pedido.';
    end;
    if v_qty < 1 or v_qty > 99 then
      raise exception 'Quantidade inválida para item do pedido.';
    end if;

    v_external_id := nullif(btrim(coalesce(v_item->>'productId', '')), '');
    if v_external_id is null then
      raise exception 'Produto do catálogo sem identificador (productId).';
    end if;
    v_external_id := left(v_external_id, 80);

    select p.id, p.price, p.name, p.allow_addons
      into v_product_id, v_unit, v_name, v_product_allows_addons
      from public.products p
     where p.external_id = v_external_id
       and p.active = true;

    if not found or v_product_id is null or v_unit is null then
      raise exception 'Produto inválido ou indisponível: %', v_external_id;
    end if;

    v_unit := round(v_unit::numeric, 2);
    if v_unit < 0 or v_unit > 9999999999.99 then
      raise exception 'Preço inválido para produto: %', v_external_id;
    end if;

    v_addons := '[]'::jsonb;
    v_addon_extras_per_unit := 0;
    if (v_item ? 'addons') and jsonb_typeof(v_item->'addons') <> 'null' and jsonb_typeof(v_item->'addons') <> 'array' then
      raise exception 'Formato inválido para adicionais: esperado array.';
    end if;
    if jsonb_typeof(v_item->'addons') = 'array' then
      if jsonb_array_length(v_item->'addons') > 0 and coalesce(v_product_allows_addons, false) = false then
        raise exception 'Produto não permite adicionais: %', v_external_id;
      end if;
      if jsonb_array_length(v_item->'addons') > 20 then
        raise exception 'Quantidade de adicionais excede o limite permitido.';
      end if;
      for v_addon in select * from jsonb_array_elements(v_item->'addons')
      loop
        if jsonb_typeof(v_addon) <> 'object' then
          raise exception 'Adicional inválido.';
        end if;

        v_addon_ext_id := nullif(btrim(coalesce(v_addon->>'productId', v_addon->>'id', '')), '');
        if v_addon_ext_id is null then
          raise exception 'Adicional não cadastrado ou sem identificador.';
        end if;
        v_addon_ext_id := left(v_addon_ext_id, 80);

        begin
          v_addon_qty := coalesce((v_addon->>'quantity')::int, 1);
        exception when others then
          raise exception 'Quantidade inválida de adicional.';
        end;
        if v_addon_qty < 1 or v_addon_qty > 20 then
          raise exception 'Quantidade inválida de adicional.';
        end if;

        select p.id, p.price, p.name, c.slug
          into v_addon_product_id, v_addon_unit, v_addon_name, v_addon_category_slug
          from public.products p
          left join public.categories c on c.id = p.category_id
         where p.external_id = v_addon_ext_id
           and p.active = true;

        if not found or v_addon_product_id is null or v_addon_unit is null then
          raise exception 'Adicional inválido ou indisponível: %', v_addon_ext_id;
        end if;
        if coalesce(v_addon_category_slug, '') <> 'adicionais' then
          raise exception 'Item não permitido como adicional: %', v_addon_ext_id;
        end if;

        v_addon_unit := round(v_addon_unit::numeric, 2);
        if v_addon_unit < 0 or v_addon_unit > 9999999999.99 then
          raise exception 'Preço inválido de adicional: %', v_addon_ext_id;
        end if;
        v_addon_line := round((v_addon_unit * v_addon_qty)::numeric, 2);
        v_addon_extras_per_unit := round((v_addon_extras_per_unit + v_addon_line)::numeric, 2);

        v_addons := v_addons || jsonb_build_array(jsonb_build_object(
          'productId', v_addon_ext_id,
          'name', left(v_addon_name, 120),
          'quantity', v_addon_qty,
          'unitPrice', v_addon_unit,
          'total', v_addon_line
        ));
      end loop;
    end if;

    v_line := round(((v_unit + v_addon_extras_per_unit) * v_qty)::numeric, 2);
    if v_line < 0 or v_line > 9999999999.99 then
      raise exception 'Subtotal inválido para item.';
    end if;
    v_subtotal := round((v_subtotal + v_line)::numeric, 2);
    if v_subtotal < 0 or v_subtotal > 9999999999.99 then
      raise exception 'Subtotal do pedido excede limite permitido.';
    end if;

    v_options := '{}'::jsonb;
    if (v_item ? 'options') and jsonb_typeof(v_item->'options') <> 'null' then
      if jsonb_typeof(v_item->'options') <> 'object' then
        raise exception 'Formato inválido para options: esperado objeto.';
      end if;
      v_options := v_item->'options';
      if pg_column_size(v_options) > 4096 then
        raise exception 'Campo options excede o limite permitido.';
      end if;
    end if;
  end loop;

  -- Desconto/acréscimo validados e total recalculado no servidor.
  v_discount := round(coalesce(p_discount, 0)::numeric, 2);
  v_surcharge := round(coalesce(p_surcharge, 0)::numeric, 2);
  if v_discount < 0 or v_discount > 9999999999.99 then
    raise exception 'Desconto inválido.';
  end if;
  if v_surcharge < 0 or v_surcharge > 9999999999.99 then
    raise exception 'Acréscimo inválido.';
  end if;
  if v_discount > v_subtotal then
    raise exception 'Desconto não pode ser maior que o subtotal.';
  end if;
  -- Política conservadora: desconto exige administrador. Staff pode usar acréscimo,
  -- mas não conceder desconto sem autorização explícita.
  if v_discount > 0 and auth.uid() is not null and not public.is_admin() then
    raise exception 'Desconto requer autorização de administrador.';
  end if;

  v_total := round((v_subtotal - v_discount + v_surcharge)::numeric, 2);
  if v_total < 0 or v_total > 9999999999.99 then
    raise exception 'Total inválido.';
  end if;

  -- Pagamentos: valida métodos/valores antes de gravar.
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then
    raise exception 'Informe ao menos uma forma de pagamento.';
  end if;
  if jsonb_array_length(p_payments) = 0 then
    raise exception 'Informe ao menos uma forma de pagamento.';
  end if;
  if jsonb_array_length(p_payments) > 10 then
    raise exception 'Quantidade de pagamentos excede o limite permitido.';
  end if;

  for v_payment in select * from jsonb_array_elements(p_payments)
  loop
    if jsonb_typeof(v_payment) <> 'object' then
      raise exception 'Forma de pagamento inválida.';
    end if;
    v_payment_method := left(btrim(coalesce(v_payment->>'method', '')), 40);
    if v_payment_method not in ('Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito') then
      raise exception 'Método de pagamento inválido.';
    end if;
    begin
      v_payment_amount := round(coalesce((v_payment->>'amount')::numeric, 0), 2);
    exception when others then
      raise exception 'Valor de pagamento inválido.';
    end;
    if v_payment_amount <= 0 or v_payment_amount > 9999999999.99 then
      raise exception 'Valor de pagamento inválido.';
    end if;
    v_payment_sum := round((v_payment_sum + v_payment_amount)::numeric, 2);
    v_payment_count := v_payment_count + 1;
  end loop;

  if v_payment_count = 1 then
    v_payment := p_payments->0;
    v_payment_method := left(btrim(coalesce(v_payment->>'method', '')), 40);
    v_payment_amount := round(coalesce((v_payment->>'amount')::numeric, 0), 2);
    v_change_for := null;
    if v_payment_method = 'Dinheiro' then
      if v_payment_amount < v_total then
        raise exception 'Pagamento em dinheiro insuficiente. Informe valor recebido maior ou igual ao total.';
      end if;
      v_change_for := v_payment_amount;
      v_payment_amount := v_total;
    elsif v_payment_amount <> v_total then
      raise exception 'Pagamento único deve ser exatamente igual ao total do pedido.';
    end if;
  else
    if round(v_payment_sum::numeric, 2) <> v_total then
      raise exception 'Pagamentos devem somar exatamente o total do pedido.';
    end if;
    v_change_for := null;
  end if;

  insert into public.orders (
    user_id, origin, status, service_type, customer_name, customer_phone,
    delivery_address, table_ref, cash_register_id, subtotal, discount, surcharge, total, notes, created_by
  ) values (
    null, 'pdv', 'Confirmado', p_service_type, p_customer_name, p_customer_phone,
    v_addr, p_table_ref, v_cash_register_id, v_subtotal, v_discount, v_surcharge, v_total, p_notes, v_user_id
  ) returning id, seq, access_token into v_order_id, v_seq, v_token;

  -- Reaproveita a validação dos itens já feita: grava os itens calculados.
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_external_id := left(nullif(btrim(coalesce(v_item->>'productId', '')), ''), 80);
    begin
      v_qty := (v_item->>'quantity')::int;
    exception when others then
      raise exception 'Quantidade inválida para item do pedido.';
    end;

    select p.id, p.price, p.name, p.allow_addons
      into v_product_id, v_unit, v_name, v_product_allows_addons
      from public.products p
     where p.external_id = v_external_id
       and p.active = true;

    if not found or v_product_id is null or v_unit is null then
      raise exception 'Produto inválido ou indisponível: %', v_external_id;
    end if;

    v_unit := round(v_unit::numeric, 2);
    v_addons := '[]'::jsonb;
    v_addon_extras_per_unit := 0;
    if jsonb_typeof(v_item->'addons') = 'array' then
      for v_addon in select * from jsonb_array_elements(v_item->'addons')
      loop
        v_addon_ext_id := left(nullif(btrim(coalesce(v_addon->>'productId', v_addon->>'id', '')), ''), 80);
        v_addon_qty := coalesce((v_addon->>'quantity')::int, 1);
        select p.id, p.price, p.name
          into v_addon_product_id, v_addon_unit, v_addon_name
          from public.products p
         where p.external_id = v_addon_ext_id
           and p.active = true;
        if not found or v_addon_product_id is null then
          raise exception 'Adicional inválido ou indisponível: %', v_addon_ext_id;
        end if;
        v_addon_unit := round(v_addon_unit::numeric, 2);
        v_addon_line := round((v_addon_unit * v_addon_qty)::numeric, 2);
        v_addon_extras_per_unit := round((v_addon_extras_per_unit + v_addon_line)::numeric, 2);
        v_addons := v_addons || jsonb_build_array(jsonb_build_object(
          'productId', v_addon_ext_id,
          'name', left(v_addon_name, 120),
          'quantity', v_addon_qty,
          'unitPrice', v_addon_unit,
          'total', v_addon_line
        ));
      end loop;
    end if;

    v_line := round(((v_unit + v_addon_extras_per_unit) * v_qty)::numeric, 2);
    v_options := '{}'::jsonb;
    if jsonb_typeof(v_item->'options') = 'object' then
      v_options := v_item->'options';
    end if;

    insert into public.order_items (
      order_id, product_id, product_external_id, name_snapshot, quantity, unit_price,
      options, addons, notes, line_subtotal
    ) values (
      v_order_id, v_product_id, v_external_id, left(v_name, 160), v_qty, v_unit,
      v_options, v_addons, left(btrim(coalesce(v_item->>'notes', '')), 500), v_line
    );
  end loop;

  if v_payment_count = 1 then
    insert into public.payments (
      order_id, cash_register_id, method, amount, status, change_for, metadata, paid_at, created_by
    ) values (
      v_order_id, v_cash_register_id, v_payment_method, v_payment_amount, 'Pago', v_change_for,
      jsonb_build_object(
        'source', 'pdv',
        'tendered', coalesce(v_change_for, v_payment_amount)
      ),
      now(), v_user_id
    ) returning id into v_payment_id;

    if v_cash_register_id is not null then
      insert into public.cash_movements (
        cash_register_id, order_id, payment_id, type, amount, method, description, created_by
      ) values (
        v_cash_register_id, v_order_id, v_payment_id, 'Venda', v_payment_amount,
        v_payment_method, left('Venda PDV #' || v_seq, 200), v_user_id
      );
    end if;
  else
    for v_payment in select * from jsonb_array_elements(p_payments)
    loop
      v_payment_method := left(btrim(coalesce(v_payment->>'method', '')), 40);
      v_payment_amount := round(coalesce((v_payment->>'amount')::numeric, 0), 2);
      insert into public.payments (
        order_id, cash_register_id, method, amount, status, metadata, paid_at, created_by
      ) values (
        v_order_id, v_cash_register_id, v_payment_method, v_payment_amount, 'Pago',
        jsonb_build_object('source', 'pdv', 'split', true), now(), v_user_id
      ) returning id into v_payment_id;

      if v_cash_register_id is not null then
        insert into public.cash_movements (
          cash_register_id, order_id, payment_id, type, amount, method, description, created_by
        ) values (
          v_cash_register_id, v_order_id, v_payment_id, 'Venda', v_payment_amount,
          v_payment_method, left('Venda PDV #' || v_seq, 200), v_user_id
        );
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'order_id', v_order_id,
    'seq', v_seq,
    'access_token', v_token,
    'status', 'Confirmado',
    'total', v_total,
    'change', case
      when v_change_for is null then 0
      else greatest(0, round((v_change_for - v_total)::numeric, 2))
    end,
    'change_for', v_change_for,
    'cash_register_id', v_cash_register_id
  );
end;
$$;

revoke all on function public.create_staff_order(text,text,public.service_type,text,text,jsonb,jsonb,numeric,numeric,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.create_staff_order(text,text,public.service_type,text,text,jsonb,jsonb,numeric,numeric,jsonb,uuid) to authenticated;

-- =========================
-- PROTEÇÃO FINANCEIRA (GUARD)
-- =========================
-- Funções SECURITY INVOKER: quando a escrita vem diretamente do PostgREST,
-- current_user é anon/authenticated e a operação é bloqueada. As RPCs do
-- sistema são SECURITY DEFINER e gravam com o owner (postgres), permitindo
-- apenas os fluxos validados no servidor.
create or replace function public.guard_financial_write()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'Escrita direta em dados financeiros não é permitida. Use as funções do sistema.'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_financial_write() from public;
grant execute on function public.guard_financial_write() to anon, authenticated, service_role;

-- =========================
-- RPCs DE CAIXA (staff/admin)
-- =========================
create or replace function public.open_cash_register(
  p_opening_amount numeric,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_id uuid;
  v_amount numeric(12,2) := round(coalesce(p_opening_amount, 0)::numeric, 2);
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;
  if v_amount < 0 or v_amount > 9999999999.99 then
    raise exception 'Valor de abertura inválido.';
  end if;
  -- Serializa a abertura por transação para impedir dois caixas abertos em corrida.
  perform pg_advisory_xact_lock(hashtext('rv_open_cash_register'));
  if exists (select 1 from public.cash_registers where status = 'Aberto') then
    raise exception 'Já existe um caixa aberto. Feche o caixa atual antes de abrir outro.';
  end if;

  insert into public.cash_registers (opened_by, status, opening_amount, notes)
  values (v_user_id, 'Aberto', v_amount, left(btrim(coalesce(p_notes, '')), 500))
  returning id into v_id;

  return jsonb_build_object(
    'cash_register_id', v_id,
    'status', 'Aberto',
    'opening_amount', v_amount
  );
end;
$$;

revoke all on function public.open_cash_register(numeric, text) from public, anon, authenticated;
grant execute on function public.open_cash_register(numeric, text) to authenticated;

create or replace function public.close_cash_register(
  p_cash_register_id uuid,
  p_closing_amount_informed numeric,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_reg public.cash_registers%rowtype;
  v_expected numeric(12,2);
  v_informed numeric(12,2) := round(coalesce(p_closing_amount_informed, 0)::numeric, 2);
  v_diff numeric(12,2);
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;
  if p_cash_register_id is null then
    raise exception 'Informe o caixa a fechar.';
  end if;
  if v_informed < 0 or v_informed > 9999999999.99 then
    raise exception 'Valor de fechamento inválido.';
  end if;

  select * into v_reg from public.cash_registers where id = p_cash_register_id for update;
  if not found then
    raise exception 'Caixa não encontrado.';
  end if;
  if v_reg.status <> 'Aberto' then
    raise exception 'Caixa já está fechado.';
  end if;

  -- Esperado na gaveta: apenas dinheiro físico.
  -- Vendas em Pix/cartão e entradas não-dinheiro não alteram o saldo da gaveta.
  select round((
    v_reg.opening_amount + coalesce(sum(
      case
        when cm.type = 'Venda' and cm.method = 'Dinheiro' then cm.amount
        when cm.type in ('Entrada', 'Suprimento', 'Ajuste') and cm.method = 'Dinheiro' then cm.amount
        when cm.type in ('Sangria', 'Estorno') then -cm.amount
        else 0
      end
    ), 0)
  )::numeric, 2)
  into v_expected
  from public.cash_movements cm
  where cm.cash_register_id = p_cash_register_id;

  v_diff := round((v_informed - v_expected)::numeric, 2);

  update public.cash_registers
     set status = 'Fechado',
         closed_by = v_user_id,
         closed_at = now(),
         closing_amount_informed = v_informed,
         closing_amount_expected = v_expected,
         difference_amount = v_diff,
         notes = case
           when btrim(coalesce(p_notes, '')) = '' then notes
           else left(btrim(coalesce(notes, '') || E'\n' || btrim(p_notes)), 1000)
         end
   where id = p_cash_register_id;

  return jsonb_build_object(
    'cash_register_id', p_cash_register_id,
    'status', 'Fechado',
    'closing_amount_informed', v_informed,
    'closing_amount_expected', v_expected,
    'difference_amount', v_diff
  );
end;
$$;

revoke all on function public.close_cash_register(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.close_cash_register(uuid, numeric, text) to authenticated;

create or replace function public.add_cash_movement(
  p_cash_register_id uuid,
  p_type public.cash_movement_type,
  p_amount numeric,
  p_description text default '',
  p_method text default 'Dinheiro'
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_reg public.cash_registers%rowtype;
  v_amount numeric(12,2) := round(coalesce(p_amount, 0)::numeric, 2);
  v_method text := left(btrim(coalesce(p_method, '')), 40);
  v_id uuid;
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;
  if p_type is null or p_type not in ('Entrada', 'Sangria', 'Suprimento', 'Estorno') then
    raise exception 'Tipo de movimento inválido para lançamento manual.';
  end if;
  if p_type = 'Estorno' and not public.is_admin() then
    raise exception 'Estorno requer administrador.';
  end if;
  if v_amount <= 0 or v_amount > 9999999999.99 then
    raise exception 'Valor do movimento inválido.';
  end if;
  if p_cash_register_id is null then
    raise exception 'Informe o caixa.';
  end if;

  select * into v_reg from public.cash_registers where id = p_cash_register_id for update;
  if not found then
    raise exception 'Caixa não encontrado.';
  end if;
  if v_reg.status <> 'Aberto' then
    raise exception 'Caixa não está aberto.';
  end if;
  if v_method = '' then
    v_method := 'Dinheiro';
  end if;

  insert into public.cash_movements (
    cash_register_id, type, amount, method, description, created_by
  ) values (
    p_cash_register_id, p_type, v_amount, v_method,
    left(btrim(coalesce(p_description, '')), 300), v_user_id
  ) returning id into v_id;

  return jsonb_build_object(
    'movement_id', v_id,
    'cash_register_id', p_cash_register_id,
    'type', p_type,
    'amount', v_amount
  );
end;
$$;

revoke all on function public.add_cash_movement(uuid, public.cash_movement_type, numeric, text, text) from public, anon, authenticated;
grant execute on function public.add_cash_movement(uuid, public.cash_movement_type, numeric, text, text) to authenticated;

-- =========================
-- RPCs DE PEDIDO (staff/admin)
-- =========================
create or replace function public.update_order_status(
  p_order_id uuid,
  p_status public.order_status
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;
  if p_order_id is null or p_status is null then
    raise exception 'Informe pedido e status.';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido não encontrado.';
  end if;
  if p_status = 'Cancelado' and not public.is_admin() then
    raise exception 'Cancelamento requer administrador.';
  end if;
  if v_order.status = 'Cancelado' and p_status <> 'Cancelado' and not public.is_admin() then
    raise exception 'Reabertura de pedido cancelado requer administrador.';
  end if;

  update public.orders set status = p_status where id = p_order_id;

  return jsonb_build_object(
    'order_id', p_order_id,
    'previous_status', v_order.status,
    'status', p_status
  );
end;
$$;

revoke all on function public.update_order_status(uuid, public.order_status) from public, anon, authenticated;
grant execute on function public.update_order_status(uuid, public.order_status) to authenticated;

create or replace function public.confirm_order_payment(
  p_order_id uuid,
  p_cash_register_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
  v_count int := 0;
  v_amount numeric(12,2) := 0;
  v_register_id uuid;
begin
  if not public.is_staff_or_admin() then
    raise exception 'Acesso restrito a staff/admin ativos.';
  end if;
  if p_order_id is null then
    raise exception 'Informe o pedido.';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Pedido não encontrado.';
  end if;
  if v_order.status = 'Cancelado' then
    raise exception 'Pedido cancelado não pode receber pagamento.';
  end if;

  if p_cash_register_id is not null and not exists (
    select 1 from public.cash_registers
    where id = p_cash_register_id and status = 'Aberto'
  ) then
    raise exception 'Caixa informado não existe ou não está aberto.';
  end if;

  for v_payment in
    select * from public.payments
    where order_id = p_order_id and status in ('Pendente', 'Parcial')
    for update
  loop
    v_register_id := coalesce(p_cash_register_id, v_payment.cash_register_id);
    update public.payments
       set status = 'Pago',
           paid_at = now(),
           cash_register_id = v_register_id
     where id = v_payment.id;

    if v_register_id is not null then
      insert into public.cash_movements (
        cash_register_id, order_id, payment_id, type, amount, method, description, created_by
      ) values (
        v_register_id, p_order_id, v_payment.id, 'Venda', v_payment.amount,
        v_payment.method, left('Pagamento pedido #' || v_order.seq, 200), v_user_id
      );
    end if;

    v_count := v_count + 1;
    v_amount := round((v_amount + v_payment.amount)::numeric, 2);
  end loop;

  if v_count = 0 then
    raise exception 'Pedido não possui pagamento pendente.';
  end if;

  return jsonb_build_object(
    'order_id', p_order_id,
    'payments_confirmed', v_count,
    'amount', v_amount
  );
end;
$$;

revoke all on function public.confirm_order_payment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.confirm_order_payment(uuid, uuid) to authenticated;

-- =========================
-- TRIGGERS DE PROTEÇÃO FINANCEIRA
-- =========================
drop trigger if exists trg_orders_guard_write on public.orders;
create trigger trg_orders_guard_write before insert or update or delete on public.orders
for each row execute function public.guard_financial_write();

drop trigger if exists trg_order_items_guard_write on public.order_items;
create trigger trg_order_items_guard_write before insert or update or delete on public.order_items
for each row execute function public.guard_financial_write();

drop trigger if exists trg_payments_guard_write on public.payments;
create trigger trg_payments_guard_write before insert or update or delete on public.payments
for each row execute function public.guard_financial_write();

drop trigger if exists trg_cash_registers_guard_write on public.cash_registers;
create trigger trg_cash_registers_guard_write before insert or update or delete on public.cash_registers
for each row execute function public.guard_financial_write();

drop trigger if exists trg_cash_movements_guard_write on public.cash_movements;
create trigger trg_cash_movements_guard_write before insert or update or delete on public.cash_movements
for each row execute function public.guard_financial_write();

-- =========================
-- AUDIT LOG
-- =========================
create or replace function public.log_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_role public.user_role;
  v_action text;
  v_record_id uuid;
  v_old jsonb;
  v_new jsonb;
  v_sensitive_keys text[] := array[
    'access_token', 'customer_name', 'customer_phone', 'delivery_address',
    'phone', 'email', 'name', 'notes', 'description', 'rendered_text',
    'payload', 'change_for', 'metadata'
  ];
  v_key text;
begin
  if tg_op not in ('INSERT', 'UPDATE', 'DELETE') then
    raise exception 'log_audit só pode ser executada por trigger.';
  end if;
  v_actor := auth.uid();
  select role into v_role from public.profiles where id = v_actor;
  v_action := TG_OP;
  if TG_OP = 'DELETE' then
    v_old := to_jsonb(old);
    v_record_id := coalesce((v_old->>'id')::uuid, null);
  elsif TG_OP = 'INSERT' then
    v_new := to_jsonb(new);
    v_record_id := coalesce((v_new->>'id')::uuid, null);
  else
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    v_record_id := coalesce((v_new->>'id')::uuid, (v_old->>'id')::uuid, null);
  end if;

  -- Sanitiza dados sensíveis/pessoais desnecessários da auditoria.
  -- access_token nunca é persistido em audit_logs; PII/dados volumosos são redigidos.
  if v_old is not null then
    foreach v_key in array v_sensitive_keys loop
      if v_old ? v_key then
        v_old := jsonb_set(v_old, array[v_key], to_jsonb('[redacted]'::text), true);
      end if;
    end loop;
  end if;
  if v_new is not null then
    foreach v_key in array v_sensitive_keys loop
      if v_new ? v_key then
        v_new := jsonb_set(v_new, array[v_key], to_jsonb('[redacted]'::text), true);
      end if;
    end loop;
  end if;

  insert into public.audit_logs(actor_user_id, actor_role, action, table_name, record_id, old_data, new_data)
  values (v_actor, v_role, v_action, TG_TABLE_NAME, v_record_id, v_old, v_new);

  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- Auditoria em tabelas sensíveis
drop trigger if exists trg_audit_orders on public.orders;
create trigger trg_audit_orders after insert or update or delete on public.orders for each row execute function public.log_audit();
drop trigger if exists trg_audit_payments on public.payments;
create trigger trg_audit_payments after insert or update or delete on public.payments for each row execute function public.log_audit();
drop trigger if exists trg_audit_cash_registers on public.cash_registers;
create trigger trg_audit_cash_registers after insert or update or delete on public.cash_registers for each row execute function public.log_audit();
drop trigger if exists trg_audit_cash_movements on public.cash_movements;
create trigger trg_audit_cash_movements after insert or update or delete on public.cash_movements for each row execute function public.log_audit();
drop trigger if exists trg_audit_products on public.products;
create trigger trg_audit_products after insert or update or delete on public.products for each row execute function public.log_audit();
drop trigger if exists trg_audit_profiles on public.profiles;
create trigger trg_audit_profiles after update or delete on public.profiles for each row execute function public.log_audit();

-- =========================
-- RLS ENABLE
-- =========================
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.customers enable row level security;
alter table public.tables enable row level security;
alter table public.commands enable row level security;
alter table public.cash_registers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.cash_movements enable row level security;
alter table public.print_jobs enable row level security;
alter table public.audit_logs enable row level security;

-- =========================
-- PROFILES POLICIES
-- =========================
drop policy if exists profiles_select_own_or_staff on public.profiles;
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
for select using (auth.uid() = id or public.is_admin());

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
for insert with check (
  auth.uid() = id
  and role = 'customer'
  and active = true
);

drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
for update using (auth.uid() = id or public.is_admin())
with check (auth.uid() = id or public.is_admin());
-- Observação: trigger impede cliente de mudar role/active/id.

-- =========================
-- CATALOG (public read, admin write)
-- =========================
drop policy if exists categories_select_public on public.categories;
create policy categories_select_public on public.categories for select using (active = true or public.is_staff_or_admin());
drop policy if exists categories_admin_write on public.categories;
create policy categories_admin_write on public.categories for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists products_select_public on public.products;
create policy products_select_public on public.products for select using (active = true or public.is_staff_or_admin());
drop policy if exists products_admin_write on public.products;
create policy products_admin_write on public.products for all using (public.is_admin()) with check (public.is_admin());

-- =========================
-- CUSTOMERS (staff/admin; próprio cliente pode ver o seu)
-- =========================
drop policy if exists customers_select_own_or_staff on public.customers;
create policy customers_select_own_or_staff on public.customers
for select using (user_id = auth.uid() or public.is_staff_or_admin());
drop policy if exists customers_insert_staff_or_own on public.customers;
create policy customers_insert_staff_or_own on public.customers
for insert with check (user_id = auth.uid() or public.is_staff_or_admin());
drop policy if exists customers_update_staff_or_own on public.customers;
create policy customers_update_staff_or_own on public.customers
for update using (user_id = auth.uid() or public.is_staff_or_admin())
with check (user_id = auth.uid() or public.is_staff_or_admin());
drop policy if exists customers_delete_admin on public.customers;
create policy customers_delete_admin on public.customers for delete using (public.is_admin());

-- =========================
-- TABLES / COMMANDS (staff/admin)
-- =========================
drop policy if exists tables_staff_all on public.tables;
create policy tables_staff_all on public.tables for all using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());

drop policy if exists commands_staff_all on public.commands;
create policy commands_staff_all on public.commands for all using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());

-- =========================
-- CASH (staff/admin, ajustes sensíveis preferencialmente admin)
-- =========================
drop policy if exists cash_registers_staff_select on public.cash_registers;
create policy cash_registers_staff_select on public.cash_registers for select using (public.is_staff_or_admin());
drop policy if exists cash_registers_staff_insert on public.cash_registers;
drop policy if exists cash_registers_staff_update on public.cash_registers;
drop policy if exists cash_registers_admin_delete on public.cash_registers;

drop policy if exists cash_movements_staff_select on public.cash_movements;
create policy cash_movements_staff_select on public.cash_movements for select using (public.is_staff_or_admin());
drop policy if exists cash_movements_staff_insert on public.cash_movements;
drop policy if exists cash_movements_admin_update on public.cash_movements;
drop policy if exists cash_movements_admin_delete on public.cash_movements;

-- =========================
-- ORDERS / ITEMS (sem exposição pública ampla)
-- =========================
drop policy if exists orders_select_own_or_staff on public.orders;
create policy orders_select_own_or_staff on public.orders
for select using (
  public.is_staff_or_admin()
  or (auth.uid() is not null and user_id = auth.uid())
);

-- Insert/update/delete diretos são bloqueados por trigger (guard_financial_write).
-- Staff/admin usam create_staff_order, update_order_status e confirm_order_payment.
drop policy if exists orders_insert_staff on public.orders;
drop policy if exists orders_update_staff on public.orders;
drop policy if exists orders_delete_admin on public.orders;

drop policy if exists order_items_insert_staff on public.order_items;
drop policy if exists order_items_update_staff on public.order_items;
drop policy if exists order_items_delete_admin on public.order_items;

drop policy if exists payments_insert_staff on public.payments;
drop policy if exists payments_update_staff on public.payments;
drop policy if exists payments_delete_admin on public.payments;

drop policy if exists order_items_select_own_or_staff on public.order_items;
create policy order_items_select_own_or_staff on public.order_items
for select using (
  public.is_staff_or_admin()
  or exists (
    select 1 from public.orders o
    where o.id = order_items.order_id and o.user_id = auth.uid()
  )
);

-- =========================
-- PAYMENTS (staff/admin; cliente vê pagamento do próprio pedido)
-- =========================
drop policy if exists payments_select_own_or_staff on public.payments;
create policy payments_select_own_or_staff on public.payments
for select using (
  public.is_staff_or_admin()
  or exists (select 1 from public.orders o where o.id = payments.order_id and o.user_id = auth.uid())
);

-- =========================
-- PRINT JOBS (staff/admin)
-- =========================
drop policy if exists print_jobs_staff_all on public.print_jobs;
create policy print_jobs_staff_all on public.print_jobs for all using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());

-- =========================
-- AUDIT LOGS (somente admin leitura; inserts por triggers)
-- =========================
drop policy if exists audit_logs_admin_select on public.audit_logs;
create policy audit_logs_admin_select on public.audit_logs for select using (public.is_admin());
-- Sem policy de insert/update/delete para clientes; trigger security definer insere.

-- =========================
-- GRANTS / PRIVILEGES (coerentes com RLS)
-- =========================
-- Princípio: revogar amplo, conceder mínimo necessário. RLS continua sendo a barreira principal.
-- service_role é usado por operações administrativas/server-side no Supabase; recebe acesso amplo.
-- anon/authenticated recebem apenas privilégios compatíveis com os fluxos públicos/autenticados.

-- Tabelas: remover privilégios padrão amplos
revoke all on table
  public.profiles,
  public.categories,
  public.products,
  public.customers,
  public.tables,
  public.commands,
  public.cash_registers,
  public.orders,
  public.order_items,
  public.payments,
  public.cash_movements,
  public.print_jobs,
  public.audit_logs
from public, anon, authenticated;

-- Sequências
-- order_seq_seq não é exposta a authenticated/anon: o seq é gerado pelo trigger SECURITY DEFINER set_order_seq().
revoke all on sequence public.order_seq_seq from public, anon, authenticated;
grant usage, select on sequence public.order_seq_seq to service_role;

-- Catálogo: leitura pública (RLS restringe a ativos/staff/admin)
grant select on table public.categories, public.products to anon, authenticated;

-- Profiles: usuário autenticado precisa ler/atualizar próprio perfil; insert próprio perfil (RLS controla)
grant select, insert, update on table public.profiles to authenticated;

-- Customers: cliente autenticado pode ver/criar/atualizar próprio registro; staff/admin via RLS
grant select, insert, update on table public.customers to authenticated;

-- Orders / order_items / payments: clientes autenticados leem próprios pedidos via RLS.
-- Escritas diretas são bloqueadas por trigger e sem grants de escrita; usuários
-- usam create_public_order (visitante) ou as RPCs create_staff_order,
-- update_order_status e confirm_order_payment (staff/admin).
grant select on table public.orders, public.order_items, public.payments to authenticated;

-- Tabelas operacionais PDV/comandas/mesas/impressão: sem acesso para anon;
-- authenticated recebe privilégios, mas RLS limita a staff/admin.
grant select, insert, update, delete on table public.tables, public.commands, public.print_jobs to authenticated;

-- Caixa: leitura por staff/admin; escrita somente via RPCs (open/close/add_cash_movement)
-- e create_staff_order/confirm_order_payment.
grant select on table public.cash_registers, public.cash_movements to authenticated;

-- Audit logs: somente leitura por admin via RLS; sem grants de escrita para clientes
grant select on table public.audit_logs to authenticated;

-- service_role: acesso administrativo/server-side (bypassa RLS no Supabase, mas mantém privilégios SQL explícitos)
-- Concessões explícitas apenas aos objetos do Restaurante Vitória (sem ALL TABLES/SEQUENCES IN SCHEMA public).
grant usage on schema public to anon, authenticated, service_role;
grant all privileges on table
  public.profiles,
  public.categories,
  public.products,
  public.customers,
  public.tables,
  public.commands,
  public.cash_registers,
  public.orders,
  public.order_items,
  public.payments,
  public.cash_movements,
  public.print_jobs,
  public.audit_logs
to service_role;
grant all privileges on sequence public.order_seq_seq to service_role;

-- Funções: revogar padrão e conceder explicitamente
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.set_order_seq() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_sync() from public, anon, authenticated;
revoke all on function public.prevent_profile_privilege_escalation() from public, anon, authenticated;
revoke all on function public.is_admin() from public, anon, authenticated;
revoke all on function public.is_staff_or_admin() from public, anon, authenticated;
revoke all on function public.bootstrap_first_admin(text, uuid) from public, anon, authenticated;
revoke all on function public.get_order_by_token(uuid) from public, anon, authenticated;
revoke all on function public.create_public_order(text,text,public.service_type,jsonb,text,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.log_audit() from public, anon, authenticated;
revoke all on function public.guard_financial_write() from public, anon, authenticated;
revoke all on function public.open_cash_register(numeric, text) from public, anon, authenticated;
revoke all on function public.close_cash_register(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.add_cash_movement(uuid, public.cash_movement_type, numeric, text, text) from public, anon, authenticated;
revoke all on function public.update_order_status(uuid, public.order_status) from public, anon, authenticated;
revoke all on function public.confirm_order_payment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.create_staff_order(text,text,public.service_type,text,text,jsonb,jsonb,numeric,numeric,jsonb,uuid) from public, anon, authenticated;

-- Funções de trigger: EXECUTE necessário para roles que disparam triggers; funções sensíveis têm guarda TG_OP.
grant execute on function public.set_updated_at() to authenticated, service_role;
grant execute on function public.set_order_seq() to authenticated, service_role;
grant execute on function public.handle_new_user() to service_role;
grant execute on function public.handle_user_email_sync() to service_role;
grant execute on function public.prevent_profile_privilege_escalation() to authenticated, service_role;
grant execute on function public.log_audit() to authenticated, service_role;
grant execute on function public.guard_financial_write() to anon, authenticated, service_role;

-- Funções helper usadas por RLS/policies: precisam ser executáveis nos contextos avaliados.
-- anon precisa executar is_staff_or_admin()/is_admin() em policies de catálogo/tabelas com leitura pública;
-- as funções são SECURITY DEFINER e retornam apenas boolean baseado em auth.uid()/role, sem vazar dados.
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_staff_or_admin() to anon, authenticated;

-- RPCs públicas/auth: checkout visitante e acompanhamento por token
grant execute on function public.get_order_by_token(uuid) to anon, authenticated;
grant execute on function public.create_public_order(text,text,public.service_type,jsonb,text,jsonb,jsonb) to anon, authenticated;

-- RPCs operacionais (staff/admin validado dentro de cada função)
grant execute on function public.open_cash_register(numeric, text) to authenticated;
grant execute on function public.close_cash_register(uuid, numeric, text) to authenticated;
grant execute on function public.add_cash_movement(uuid, public.cash_movement_type, numeric, text, text) to authenticated;
grant execute on function public.update_order_status(uuid, public.order_status) to authenticated;
grant execute on function public.confirm_order_payment(uuid, uuid) to authenticated;
grant execute on function public.create_staff_order(text,text,public.service_type,text,text,jsonb,jsonb,numeric,numeric,jsonb,uuid) to authenticated;

-- Bootstrap do primeiro admin: somente postgres/service_role (execução via SQL Editor/ambiente controlado)
grant execute on function public.bootstrap_first_admin(text, uuid) to postgres, service_role;

-- =========================
-- REALTIME
-- =========================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='order_items'
  ) then
    alter publication supabase_realtime add table public.order_items;
  end if;
end $$;

-- =========================================================
-- MATRIZ DE PERFIS: ADMIN / STAFF / CUSTOMER (ENDURECIMENTO)
-- =========================================================
-- Regras aplicadas nesta seção (validadas no banco, não apenas na interface):
-- * admin: gestão completa, catálogo, relatórios, auditoria e fechamento de caixa.
-- * staff: operação do PDV, pedidos, pagamentos presenciais e impressão;
--   sem fechamento de caixa, sem catálogo/preços, sem configurações,
--   sem relatórios financeiros e sem exclusão de histórico.
-- * customer: cardápio, próprios pedidos e próprio perfil; sem acesso ao PDV.
-- =========================================================

-- 1) Fechamento de caixa: exclusivo do administrador.
create or replace function public.close_cash_register(
  p_cash_register_id uuid,
  p_closing_amount_informed numeric,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_reg public.cash_registers%rowtype;
  v_expected numeric(12,2);
  v_informed numeric(12,2) := round(coalesce(p_closing_amount_informed, 0)::numeric, 2);
  v_diff numeric(12,2);
begin
  if not public.is_admin() then
    raise exception 'Fechamento de caixa restrito ao administrador.';
  end if;
  if p_cash_register_id is null then
    raise exception 'Informe o caixa a fechar.';
  end if;
  if v_informed < 0 or v_informed > 9999999999.99 then
    raise exception 'Valor de fechamento inválido.';
  end if;

  select * into v_reg from public.cash_registers where id = p_cash_register_id for update;
  if not found then
    raise exception 'Caixa não encontrado.';
  end if;
  if v_reg.status <> 'Aberto' then
    raise exception 'Caixa já está fechado.';
  end if;

  -- Esperado na gaveta: apenas dinheiro físico.
  -- Vendas em Pix/cartão e entradas não-dinheiro não alteram o saldo da gaveta.
  select round((
    v_reg.opening_amount + coalesce(sum(
      case
        when cm.type = 'Venda' and cm.method = 'Dinheiro' then cm.amount
        when cm.type in ('Entrada', 'Suprimento', 'Ajuste') and cm.method = 'Dinheiro' then cm.amount
        when cm.type in ('Sangria', 'Estorno') then -cm.amount
        else 0
      end
    ), 0)
  )::numeric, 2)
  into v_expected
  from public.cash_movements cm
  where cm.cash_register_id = p_cash_register_id;

  v_diff := round((v_informed - v_expected)::numeric, 2);

  update public.cash_registers
     set status = 'Fechado',
         closed_by = v_user_id,
         closed_at = now(),
         closing_amount_informed = v_informed,
         closing_amount_expected = v_expected,
         difference_amount = v_diff,
         notes = case
           when btrim(coalesce(p_notes, '')) = '' then notes
           else left(btrim(coalesce(notes, '') || E'\n' || btrim(p_notes)), 1000)
         end
   where id = p_cash_register_id;

  return jsonb_build_object(
    'cash_register_id', p_cash_register_id,
    'status', 'Fechado',
    'closing_amount_informed', v_informed,
    'closing_amount_expected', v_expected,
    'difference_amount', v_diff
  );
end;
$$;

revoke all on function public.close_cash_register(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.close_cash_register(uuid, numeric, text) to authenticated;

-- 2) Clientes: staff somente leitura; escrita pelo próprio cliente ou admin.
drop policy if exists customers_insert_staff_or_own on public.customers;
drop policy if exists customers_insert_own_or_admin on public.customers;
create policy customers_insert_own_or_admin on public.customers
for insert with check (
  user_id = auth.uid() or public.is_admin()
);

drop policy if exists customers_update_staff_or_own on public.customers;
drop policy if exists customers_update_own_or_admin on public.customers;
create policy customers_update_own_or_admin on public.customers
for update using (
  user_id = auth.uid() or public.is_admin()
) with check (
  user_id = auth.uid() or public.is_admin()
);

-- 3) Mesas: somente admin altera cadastro; staff consulta.
drop policy if exists tables_staff_all on public.tables;
drop policy if exists tables_staff_select on public.tables;
drop policy if exists tables_admin_write on public.tables;
create policy tables_staff_select on public.tables
for select using (public.is_staff_or_admin());
create policy tables_admin_write on public.tables
for all using (public.is_admin()) with check (public.is_admin());

-- 4) Comandas: staff abre e atualiza; exclusão de histórico é exclusiva do admin.
drop policy if exists commands_staff_all on public.commands;
drop policy if exists commands_staff_select on public.commands;
drop policy if exists commands_staff_insert on public.commands;
drop policy if exists commands_staff_update on public.commands;
drop policy if exists commands_admin_delete on public.commands;
create policy commands_staff_select on public.commands
for select using (public.is_staff_or_admin());
create policy commands_staff_insert on public.commands
for insert with check (public.is_staff_or_admin());
create policy commands_staff_update on public.commands
for update using (public.is_staff_or_admin()) with check (public.is_staff_or_admin());
create policy commands_admin_delete on public.commands
for delete using (public.is_admin());

-- 5) Catálogo: admin pode cadastrar/editar (RLS admin); staff não altera preços.
-- A política products_admin_write/categories_admin_write já exige is_admin().
-- Sem GRANT de DELETE: desativação é feita por active=false, preservando histórico.
grant insert, update on table public.categories, public.products to authenticated;

commit;
