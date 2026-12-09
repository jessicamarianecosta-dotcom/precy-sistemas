-- ============================================================
-- PRECY+ — Migration 119: Produtos digitais e híbridos
-- ============================================================
-- Loja Digital + Checkout Direto (Precy+ / LumiLife).
--
-- IMPORTANTE: products.product_type JÁ EXISTE (migrations 003/011/016) e
-- significa a NATUREZA DE CUSTO do produto (produced/service/resale/
-- meter_product), usada em toda a Precificação — não pode ser reaproveitada
-- aqui. O novo conceito (entrega física/digital/híbrida) ganha coluna
-- própria: `delivery_type`.
--
-- Não apaga nem recria nada existente — só ADD COLUMN IF NOT EXISTS / CREATE
-- TABLE IF NOT EXISTS. Produtos já cadastrados continuam 'fisico' (mesmo
-- comportamento de hoje).
-- ============================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_type TEXT NOT NULL DEFAULT 'fisico'
    CHECK (delivery_type IN ('fisico', 'digital', 'hibrido')),
  ADD COLUMN IF NOT EXISTS digital_license_note TEXT;

COMMENT ON COLUMN public.products.delivery_type IS
  'fisico (produção/estoque/entrega), digital (só arquivos para download) ou hibrido (físico + arquivos digitais). Não confundir com product_type (natureza de custo: produced/service/resale/meter_product).';
COMMENT ON COLUMN public.products.digital_license_note IS
  'Texto livre da licença de uso pessoal exibido ao cliente antes/depois da compra de produto digital/híbrido.';

-- Arquivos digitais do produto (PDF, PNG, JPG, SVG, ZIP, arquivos editáveis).
-- Guardados em bucket PRIVADO (product-digital-files) — nunca com getPublicUrl,
-- só via signed URL de curta duração, gerada depois de validar a compra.
CREATE TABLE IF NOT EXISTS public.product_digital_files (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id    UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  product_id    UUID REFERENCES public.products(id) ON DELETE CASCADE NOT NULL,
  file_name     TEXT NOT NULL,
  storage_path  TEXT NOT NULL,
  mime_type     TEXT,
  file_size     BIGINT NOT NULL DEFAULT 0,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_product_digital_files_product ON public.product_digital_files(product_id);
CREATE INDEX IF NOT EXISTS idx_product_digital_files_company ON public.product_digital_files(company_id);

ALTER TABLE public.product_digital_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "product_digital_files_company_select" ON public.product_digital_files;
CREATE POLICY "product_digital_files_company_select" ON public.product_digital_files
  FOR SELECT USING (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "product_digital_files_company_insert" ON public.product_digital_files;
CREATE POLICY "product_digital_files_company_insert" ON public.product_digital_files
  FOR INSERT WITH CHECK (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "product_digital_files_company_update" ON public.product_digital_files;
CREATE POLICY "product_digital_files_company_update" ON public.product_digital_files
  FOR UPDATE USING (company_id = public.get_user_company_id());

DROP POLICY IF EXISTS "product_digital_files_company_delete" ON public.product_digital_files;
CREATE POLICY "product_digital_files_company_delete" ON public.product_digital_files
  FOR DELETE USING (company_id = public.get_user_company_id());

COMMENT ON TABLE public.product_digital_files IS
  'Arquivos digitais vendáveis de um produto digital/híbrido. Bucket privado (product-digital-files) — acesso só via signed URL emitida pelo servidor após validar a compra.';
