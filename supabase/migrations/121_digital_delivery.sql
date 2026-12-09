-- ============================================================
-- PRECY+ — Migration 121: Entrega digital automática
-- ============================================================
-- Liberação dos arquivos comprados depois da confirmação REAL do pagamento
-- (nunca pelo retorno do checkout) — ver lib/orders/catalogPaymentCascade.ts.
--
-- `digital_deliveries`: uma linha por arquivo liberado para aquele pedido —
-- carrega o token opaco usado pela página pública "Meus arquivos" (mesmo
-- padrão de public_token usado em orcamentos/cobranças/recibos: nunca a
-- URL do Storage direto, sempre mediada pelo servidor com signed URL de
-- curta duração).
-- `digital_download_events`: histórico de downloads (auditoria/suporte).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.digital_deliveries (
  id              UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id      UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,
  order_id        UUID REFERENCES public.orders(id) ON DELETE CASCADE NOT NULL,
  order_item_id   UUID REFERENCES public.order_items(id) ON DELETE CASCADE NOT NULL,
  product_id      UUID REFERENCES public.products(id) NOT NULL,
  file_id         UUID REFERENCES public.product_digital_files(id) NOT NULL,
  customer_id     UUID REFERENCES public.customers(id),
  download_count  INTEGER NOT NULL DEFAULT 0,
  last_downloaded_at TIMESTAMPTZ,
  revoked         BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE (order_item_id, file_id)
);

CREATE INDEX IF NOT EXISTS idx_digital_deliveries_order ON public.digital_deliveries(order_id);
CREATE INDEX IF NOT EXISTS idx_digital_deliveries_company ON public.digital_deliveries(company_id);

ALTER TABLE public.digital_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "digital_deliveries_company_select" ON public.digital_deliveries;
CREATE POLICY "digital_deliveries_company_select" ON public.digital_deliveries
  FOR SELECT USING (company_id = public.get_user_company_id());

CREATE TABLE IF NOT EXISTS public.digital_download_events (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  delivery_id   UUID REFERENCES public.digital_deliveries(id) ON DELETE CASCADE NOT NULL,
  downloaded_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  ip            TEXT
);

CREATE INDEX IF NOT EXISTS idx_digital_download_events_delivery ON public.digital_download_events(delivery_id);

ALTER TABLE public.digital_download_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "digital_download_events_company_select" ON public.digital_download_events;
CREATE POLICY "digital_download_events_company_select" ON public.digital_download_events
  FOR SELECT USING (
    delivery_id IN (SELECT id FROM public.digital_deliveries WHERE company_id = public.get_user_company_id())
  );

-- Token opaco por pedido para a página pública "Meus arquivos" — só é
-- gerado quando o pedido tem ao menos 1 item digital/híbrido pago.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS digital_access_token TEXT UNIQUE;

COMMENT ON COLUMN public.orders.digital_access_token IS
  'Token opaco público da página "Meus arquivos" (app/loja/meus-arquivos/[token]) — gerado só quando o pedido tem item digital/híbrido pago. Nunca expõe o id sequencial do pedido.';
