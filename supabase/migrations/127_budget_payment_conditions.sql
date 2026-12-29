-- ============================================================
-- PRECY+ — Migration 127: Condições de pagamento nos orçamentos
-- (PIX à vista com desconto / Cartão de crédito parcelado com acréscimo)
-- ============================================================
-- Não altera preços do catálogo, custos, margens nem orçamentos/pedidos
-- antigos — tudo aqui é aditivo (ADD COLUMN IF NOT EXISTS / CREATE TABLE
-- IF NOT EXISTS) e os valores calculados (cartão/PIX/parcelas) são sempre
-- derivados em tempo de execução por lib/orders/paymentConditions.ts a
-- partir de um SNAPSHOT gravado no próprio orçamento/pedido — nunca
-- recalculados a partir das Configurações atuais.
--
-- 1) payment_condition_settings — taxas/regras padrão por empresa,
--    editável em Configurações → Taxas e condições de pagamento.
-- 2) budgets — toggles por orçamento (PIX / Cartão) + snapshot das
--    condições calculadas (payment_terms) + escolha do cliente na
--    aprovação pelo link público (payment_choice).
-- 3) orders — mesmas colunas de snapshot/escolha, copiadas do orçamento
--    no momento da conversão em pedido (convertBudgetToOrder.ts).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_condition_settings (
  id                      UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id              UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL UNIQUE,
  card_surcharge_percent  NUMERIC(6,2) NOT NULL DEFAULT 5,
  pix_discount_percent    NUMERIC(6,2) NOT NULL DEFAULT 5,
  min_installment_amount  NUMERIC(12,2) NOT NULL DEFAULT 100,
  max_installments_cap    INTEGER NOT NULL DEFAULT 6,
  installment_tiers       JSONB NOT NULL DEFAULT '[
    {"min": 0,   "max": 199.99, "max_installments": 1},
    {"min": 200, "max": 299.99, "max_installments": 2},
    {"min": 300, "max": 399.99, "max_installments": 3},
    {"min": 400, "max": 499.99, "max_installments": 4},
    {"min": 500, "max": 599.99, "max_installments": 5},
    {"min": 600, "max": null,   "max_installments": 6}
  ]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payment_condition_settings_max_installments_cap_check'
  ) THEN
    ALTER TABLE public.payment_condition_settings
      ADD CONSTRAINT payment_condition_settings_max_installments_cap_check
      CHECK (max_installments_cap BETWEEN 1 AND 6);
  END IF;
END $$;

ALTER TABLE public.payment_condition_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'payment_condition_settings' AND policyname = 'Users can manage own payment condition settings'
  ) THEN
    EXECUTE '
      CREATE POLICY "Users can manage own payment condition settings"
      ON public.payment_condition_settings FOR ALL
      USING (EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_id AND c.user_id = auth.uid()))
      WITH CHECK (EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_id AND c.user_id = auth.uid()))
    ';
  END IF;
END $$;

-- budgets: toggles independentes + snapshot congelado + escolha do cliente
ALTER TABLE public.budgets
  ADD COLUMN IF NOT EXISTS payment_pix_enabled  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_card_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_terms        JSONB,
  ADD COLUMN IF NOT EXISTS payment_choice       JSONB;

-- orders: mesmas colunas, preenchidas na conversão (convertBudgetToOrder.ts)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_terms  JSONB,
  ADD COLUMN IF NOT EXISTS payment_choice JSONB;
