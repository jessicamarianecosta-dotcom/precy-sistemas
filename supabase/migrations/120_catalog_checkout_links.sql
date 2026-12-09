-- ============================================================
-- PRECY+ — Migration 120: Checkout por link direto
-- ============================================================
-- Link público e exclusivo para um checkout específico (um produto ou um
-- carrinho com vários produtos), gerado pela lojista e enviado direto pelo
-- WhatsApp — o cliente abre e já cai na finalização, sem navegar pela loja.
--
-- `items` é a fonte de verdade do que aquele link vende (produto, variação,
-- quantidade) — o preço NUNCA é lido daqui: a rota de checkout sempre
-- revalida produto/variação/preço no banco no momento da compra, igual ao
-- checkout normal da loja (/api/loja/checkout).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.catalog_checkout_links (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id    UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  token         TEXT NOT NULL UNIQUE,
  name          TEXT,
  items         JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Preenchido só quando o link tem exatamente 1 produto — permite listar
  -- rapidamente os links de um produto na própria Ficha Técnica (filtro
  -- direto por coluna, sem precisar de query dentro do JSONB). Links com
  -- vários produtos (carrinho) deixam esta coluna NULL.
  primary_product_id UUID REFERENCES public.products(id) ON DELETE CASCADE,
  is_reusable   BOOLEAN NOT NULL DEFAULT true,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  use_count     INTEGER NOT NULL DEFAULT 0,
  last_used_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_checkout_links_company ON public.catalog_checkout_links(company_id);
CREATE INDEX IF NOT EXISTS idx_catalog_checkout_links_product ON public.catalog_checkout_links(primary_product_id);

ALTER TABLE public.catalog_checkout_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "catalog_checkout_links_company_select" ON public.catalog_checkout_links;
CREATE POLICY "catalog_checkout_links_company_select" ON public.catalog_checkout_links
  FOR SELECT USING (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "catalog_checkout_links_company_insert" ON public.catalog_checkout_links;
CREATE POLICY "catalog_checkout_links_company_insert" ON public.catalog_checkout_links
  FOR INSERT WITH CHECK (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "catalog_checkout_links_company_update" ON public.catalog_checkout_links;
CREATE POLICY "catalog_checkout_links_company_update" ON public.catalog_checkout_links
  FOR UPDATE USING (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "catalog_checkout_links_company_delete" ON public.catalog_checkout_links;
CREATE POLICY "catalog_checkout_links_company_delete" ON public.catalog_checkout_links
  FOR DELETE USING (company_id = public.get_user_company_id());

COMMENT ON TABLE public.catalog_checkout_links IS
  'Link público reutilizável de checkout direto (1 ou N produtos). Acesso público de leitura só via service role (app/api/loja/checkout-link/[token]) — sem policy anônima, mesmo padrão de customer_charges/orcamentos.';
COMMENT ON COLUMN public.catalog_checkout_links.items IS
  'Array JSON [{productId, variantId, quantity}] — preço sempre revalidado no banco no momento do checkout, nunca lido daqui.';

-- Identifica pedidos originados de um link direto (sem mudar o significado
-- de `source`, que já distingue manual/catalog) e amplia o CHECK existente
-- para aceitar o novo valor.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS checkout_link_id UUID REFERENCES public.catalog_checkout_links(id);

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_source_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_source_check CHECK (source IN ('manual', 'catalog', 'direct_link'));

COMMENT ON COLUMN public.orders.checkout_link_id IS
  'Preenchido quando o pedido veio de um checkout por link direto (catalog_checkout_links) — permite identificar/filtrar esses pedidos.';
