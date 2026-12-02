-- Restaurante Vitória - Seed inicial do catálogo
-- Fonte: assets/js/products.js (14 produtos, 3 categorias)
-- Idempotente: não sobrescreve registros existentes (on conflict do nothing).
-- Não inclui credenciais, dados pessoais ou pedidos.
--
-- Executar somente após revisão/aprovação, no projeto Supabase correto.

begin;

-- =========================
-- CATEGORIAS
-- =========================
insert into public.categories (slug, name, sort_order, active)
values
  ('executivos', 'Executivos', 1, true),
  ('porcoes',    'Porções',    2, true),
  ('adicionais', 'Adicionais', 3, true)
on conflict (slug) do nothing;

-- =========================
-- PRODUTOS
-- external_id é o id estável usado pelo cardápio/PDV (products.js).
-- Preços, descrições e imagens preservados exatamente do catálogo atual.
-- =========================
insert into public.products (
  external_id, category_id, name, description, price, image_url, alt,
  active, featured, allow_addons, options, sort_order
)
select
  v.external_id,
  c.id,
  v.name,
  v.description,
  v.price,
  v.image_url,
  v.alt,
  true,
  false,
  v.allow_addons,
  v.options,
  v.sort_order
from (values
  (
    'file-frango', 'executivos', 'Filé de Frango',
    'Arroz branco, feijão de caldo, batata frita, farofa e salada.',
    18.00, 'assets/images/file-frango.webp',
    'Prato de frango grelhado com arroz, batatas fritas e molho',
    true, '[]'::jsonb, 1
  ),
  (
    'bife-acebolado', 'executivos', 'Bife Acebolado',
    'Arroz branco, feijão de caldo, batata frita, farofa e salada.',
    18.00, 'assets/images/bife-acebolado.webp',
    'Bife grelhado servido em prato de cerâmica com guarnição',
    true, '[]'::jsonb, 2
  ),
  (
    'frango-milanesa', 'executivos', 'Filé de Frango à Milanesa',
    'Arroz branco, feijão de caldo, batata palha, farofa e salada.',
    18.00, 'assets/images/frango-milanesa.webp',
    'Frango empanado e frito servido com molho',
    true, '[]'::jsonb, 3
  ),
  (
    'bife-cavalo', 'executivos', 'Bife à Cavalo',
    'Arroz branco, feijão de caldo, batata frita, farofa, ovo e salada.',
    20.00, 'assets/images/bife-cavalo.webp',
    'Prato com carne, feijão e ovo frito',
    true, '[]'::jsonb, 4
  ),
  (
    'strogonoff', 'executivos', 'Strogonoff de Carne ou Frango',
    'Arroz branco, batata palha e salada.',
    20.00, 'assets/images/strogonoff.webp',
    'Prato com arroz branco e strogonoff cremoso com molho',
    true,
    '[{"id":"proteina","label":"Escolha a proteína","required":true,"values":[{"id":"carne","label":"Carne"},{"id":"frango","label":"Frango"}]}]'::jsonb,
    5
  ),
  (
    'strogonoff-camarao', 'executivos', 'Strogonoff de Camarão',
    'Arroz branco, batata palha e salada.',
    30.00, 'assets/images/strogonoff-camarao.webp',
    'Camarão com molho cremoso servido com arroz',
    true, '[]'::jsonb, 6
  ),
  (
    'tilapia', 'executivos', 'Filé de Tilápia',
    'Arroz branco, feijão de caldo, batata frita, farofa e salada.',
    30.00, 'assets/images/tilapia.webp',
    'Filé de peixe frito servido em prato branco',
    true, '[]'::jsonb, 7
  ),
  (
    'parmegiana', 'executivos', 'Parmegiana (Frango ou Bovino)',
    'Arroz branco, molho vermelho, presunto, mussarela, batata frita e salada.',
    25.00, 'assets/images/parmegiana.webp',
    'Prato de frango com queijo e molho de tomate',
    true,
    '[{"id":"proteina","label":"Escolha a proteína","required":true,"values":[{"id":"frango","label":"Frango"},{"id":"bovino","label":"Bovino"}]}]'::jsonb,
    8
  ),
  (
    'tropeiro', 'porcoes', 'Tropeiro',
    'Feijão tropeiro preparado no estilo da casa, para compartilhar.',
    20.00, 'assets/images/tropeiro.webp',
    'Porção de feijão tropeiro com carne em prato branco',
    false, '[]'::jsonb, 9
  ),
  (
    'frango-passarinho', 'porcoes', 'Frango a Passarinho',
    'Pedaços de frango bem crocantes, servidos com limão.',
    25.00, 'assets/images/frango-passarinho.webp',
    'Porção de pedaços de frango frito crocante',
    false, '[]'::jsonb, 10
  ),
  (
    'batata-frita', 'porcoes', 'Batata Frita',
    'Porção generosa de batatas fritas crocantes.',
    20.00, 'assets/images/batata-frita.webp',
    'Cesta de batatas fritas crocantes',
    false, '[]'::jsonb, 11
  ),
  (
    'ovo-frito', 'adicionais', 'Ovo Frito',
    'Ovo frito para completar seu prato.',
    2.00, 'assets/images/ovo-frito.webp',
    'Ovo frito fresco em prato branco',
    false, '[]'::jsonb, 12
  ),
  (
    'batata-frita-adicional', 'adicionais', 'Batata Frita',
    'Porção extra de batata frita.',
    3.00, 'assets/images/batata-frita.webp',
    'Porção pequena de batatas fritas',
    false, '[]'::jsonb, 13
  ),
  (
    'feijao-tropeiro-adicional', 'adicionais', 'Feijão Tropeiro',
    'Porção extra de feijão tropeiro.',
    4.00, 'assets/images/tropeiro.webp',
    'Porção extra de feijão tropeiro',
    false, '[]'::jsonb, 14
  )
) as v(external_id, category_slug, name, description, price, image_url, alt, allow_addons, options, sort_order)
join public.categories c on c.slug = v.category_slug
on conflict (external_id) do nothing;

-- =========================
-- CONFERÊNCIA (somente leitura)
-- =========================
select
  (select count(*) from public.categories) as categorias_total,
  (select count(*) from public.products) as produtos_total,
  (select count(*) from public.products where external_id is not null) as produtos_com_external_id;

commit;
