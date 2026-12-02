begin;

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
