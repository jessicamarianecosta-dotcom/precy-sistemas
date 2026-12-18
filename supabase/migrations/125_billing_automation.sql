-- ==============================
-- Parte 3 — Cobrança e baixa automática (CONFIGURADO, desligado por
-- configuração). Três peças:
--
-- 1. generate_order_charge(...) — o ÚNICO gerador de cobrança (mesma regra
--    que já existia em app/api/pedidos/[id]/cobrancas, agora em SQL para
--    poder ser chamado tanto pelo painel quanto pela bolha da Lumi sem
--    duplicar a lógica em dois lugares).
--
-- 2. company_billing_integrations — campos de configuração da API oficial
--    do WhatsApp e do Open Finance (Pluggy), 1 linha por empresa, tudo
--    desligado por padrão (*_enabled = false). Colunas de credencial
--    (*_access_token, *_client_secret, *_webhook_secret) nunca são
--    devolvidas pelo endpoint de configurações — só gravadas.
--
-- 3. unmatched_payments — fila de "pagamentos não identificados": todo Pix
--    recebido via Open Finance que não casou com segurança (valor e nome
--    do pagador) com nenhuma cobrança/pedido em aberto cai aqui, para a
--    dona resolver com 1 toque no painel. A baixa automática em si (regra,
--    sem LLM) fica no webhook app/api/webhooks/open-finance.
-- ==============================

CREATE OR REPLACE FUNCTION public.generate_order_charge(
  p_order_id uuid,
  p_company_id uuid,
  p_amount numeric,
  p_due_date date,
  p_notes text DEFAULT NULL,
  p_created_by uuid DEFAULT NULL
)
RETURNS public.order_charges
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_order    RECORD;
  v_company  RECORD;
  v_received numeric;
  v_balance  numeric;
  v_existing public.order_charges;
  v_txid     text;
  v_charge   public.order_charges;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Informe um valor válido para a cobrança.';
  END IF;
  IF p_due_date IS NULL THEN
    RAISE EXCEPTION 'Informe uma data de vencimento válida.';
  END IF;

  SELECT id, customer_id, order_number, total
    INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  SELECT id, name, pix_type, pix_key, pix_label
    INTO v_company
  FROM public.companies
  WHERE id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada';
  END IF;
  IF v_company.pix_key IS NULL OR btrim(v_company.pix_key) = '' THEN
    RAISE EXCEPTION 'Configure a Chave Pix em Configurações antes de gerar uma cobrança.';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_received
  FROM public.payment_history
  WHERE order_id = p_order_id AND company_id = p_company_id;

  v_balance := round((v_order.total - v_received)::numeric, 2);
  IF v_balance <= 0 THEN
    RAISE EXCEPTION 'Este pedido já está quitado — não há saldo pendente para cobrar.';
  END IF;
  IF p_amount > v_balance + 0.01 THEN
    RAISE EXCEPTION 'Valor da cobrança não pode ser maior que o saldo pendente (%).', v_balance;
  END IF;

  -- Reaproveita a cobrança ativa mais recente deste pedido (nunca duplica).
  SELECT * INTO v_existing
  FROM public.order_charges
  WHERE order_id = p_order_id AND company_id = p_company_id AND status = 'ativa'
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.order_charges SET
      amount    = p_amount,
      due_date  = p_due_date,
      notes     = p_notes,
      pix_type  = COALESCE(v_company.pix_type, 'outro'),
      pix_key   = btrim(v_company.pix_key),
      pix_label = COALESCE(NULLIF(btrim(v_company.pix_label), ''), v_company.name, '')
    WHERE id = v_existing.id
    RETURNING * INTO v_charge;
  ELSE
    v_txid := upper(regexp_replace(COALESCE(NULLIF(v_order.order_number, ''), p_order_id::text), '[^A-Za-z0-9]', '', 'g'));
    IF v_txid = '' THEN v_txid := '***'; END IF;
    v_txid := left(v_txid, 25);

    INSERT INTO public.order_charges (
      company_id, order_id, customer_id, amount, due_date, notes,
      pix_type, pix_key, pix_label, pix_txid, created_by
    ) VALUES (
      p_company_id, p_order_id, v_order.customer_id, p_amount, p_due_date, p_notes,
      COALESCE(v_company.pix_type, 'outro'), btrim(v_company.pix_key),
      COALESCE(NULLIF(btrim(v_company.pix_label), ''), v_company.name, ''),
      v_txid, p_created_by
    )
    RETURNING * INTO v_charge;
  END IF;

  RETURN v_charge;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.generate_order_charge(uuid, uuid, numeric, date, text, uuid) TO authenticated, service_role;

-- ==============================
-- 2. Configuração das integrações (desligadas por padrão)
-- ==============================
CREATE TABLE IF NOT EXISTS public.company_billing_integrations (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,

  whatsapp_enabled          BOOLEAN NOT NULL DEFAULT false,
  whatsapp_provider         TEXT NOT NULL DEFAULT 'cloud_api',
  whatsapp_phone_number_id  TEXT,
  whatsapp_waba_id          TEXT,
  whatsapp_template_name    TEXT NOT NULL DEFAULT 'cobranca_padrao',
  whatsapp_access_token     TEXT, -- secreto: nunca devolvido pela API de configurações

  openfinance_enabled         BOOLEAN NOT NULL DEFAULT false,
  openfinance_provider        TEXT NOT NULL DEFAULT 'pluggy',
  openfinance_client_id       TEXT,
  openfinance_client_secret   TEXT, -- secreto
  openfinance_webhook_secret  TEXT, -- secreto
  openfinance_account_id      TEXT, -- conta recebedora (ex.: C6 Empresas) no provedor
  openfinance_account_label   TEXT, -- rótulo exibido no painel (nunca o segredo)
  openfinance_item_id         TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.company_billing_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "company_billing_integrations_tenant" ON public.company_billing_integrations;
CREATE POLICY "company_billing_integrations_tenant" ON public.company_billing_integrations FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

DROP TRIGGER IF EXISTS set_updated_at_company_billing_integrations ON public.company_billing_integrations;
CREATE TRIGGER set_updated_at_company_billing_integrations
  BEFORE UPDATE ON public.company_billing_integrations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ==============================
-- 3. Fila de pagamentos não identificados (Open Finance)
-- ==============================
CREATE TABLE IF NOT EXISTS public.unmatched_payments (
  id              UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id      UUID REFERENCES public.companies(id) ON DELETE CASCADE NOT NULL,

  provider                TEXT NOT NULL DEFAULT 'open_finance',
  provider_transaction_id TEXT NOT NULL,

  amount           NUMERIC(12,2) NOT NULL,
  paid_at          TIMESTAMPTZ NOT NULL,
  payer_name_raw   TEXT,
  description_raw  TEXT,

  -- pedidos candidatos (mesmo valor, cobrança ativa criada antes do
  -- pagamento) — só preenchido quando houve candidato, mesmo que ambíguo.
  candidate_order_ids UUID[] NOT NULL DEFAULT '{}',

  status          TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'resolvido', 'ignorado')),
  resolved_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  resolved_by       UUID,
  resolved_at       TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.unmatched_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "unmatched_payments_tenant" ON public.unmatched_payments;
CREATE POLICY "unmatched_payments_tenant" ON public.unmatched_payments FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

CREATE UNIQUE INDEX IF NOT EXISTS idx_unmatched_payments_dedupe
  ON public.unmatched_payments(company_id, provider, provider_transaction_id);

CREATE INDEX IF NOT EXISTS idx_unmatched_payments_status ON public.unmatched_payments(company_id, status);
