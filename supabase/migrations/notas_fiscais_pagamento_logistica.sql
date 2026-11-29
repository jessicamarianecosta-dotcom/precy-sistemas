-- Notas Fiscais — suporte à seção "Pagamento" (prioridade máxima no pedido
-- de correção) e ao registro do contato Bling do cliente.
--
-- Puramente aditivo: não altera bling_connections, fiscal_invoices (fluxo
-- de pedido) nem nenhuma coluna existente de customers.

-- `id` do contato já resolvido/criado na conta Bling para este cliente —
-- evita buscar/criar de novo a cada nota avulsa (ver
-- lib/notasFiscais/blingContato.ts). Nullable: cliente que nunca gerou
-- conta a receber via Notas Fiscais continua sem isso, normalmente.
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS bling_contact_id TEXT;

-- Uma linha por parcela de pagamento da nota avulsa que teve uma conta a
-- receber criada na conta Bling (POST /contas/receber) — é essa conta a
-- receber, não a NF-e em si, que carrega forma de pagamento (Boleto/Pix/
-- Dinheiro/Conta a receber), categoria financeira, e os links de
-- boleto/Pix. Guardamos aqui pra exibir isso na tela da nota sem precisar
-- re-consultar o Bling toda vez.
CREATE TABLE IF NOT EXISTS public.fiscal_invoice_installments (
  id                    UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  company_id            UUID REFERENCES public.companies(id)       ON DELETE CASCADE NOT NULL,
  fiscal_invoice_id     UUID REFERENCES public.fiscal_invoices(id)  ON DELETE CASCADE NOT NULL,

  vencimento            DATE NOT NULL,
  valor                 NUMERIC NOT NULL,
  forma_pagamento_id    TEXT,
  forma_pagamento_nome  TEXT,
  categoria_id          TEXT,
  categoria_nome        TEXT,

  -- Preenchidos só depois de criada com sucesso (POST /contas/receber).
  bling_conta_receber_id TEXT,
  link_boleto            TEXT,
  link_qrcode_pix         TEXT,
  situacao                TEXT,  -- texto cru devolvido pelo Bling (mesmo espírito de fiscal_invoices.bling_status — nunca presumimos tradução de enum não confirmado)

  error_message         TEXT,   -- preenchido quando a criação desta parcela falhou (a nota em si não é bloqueada por isso)

  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.fiscal_invoice_installments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fiscal_invoice_installments_tenant" ON public.fiscal_invoice_installments;
CREATE POLICY "fiscal_invoice_installments_tenant" ON public.fiscal_invoice_installments FOR ALL
  USING      (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_installments_invoice ON public.fiscal_invoice_installments(fiscal_invoice_id);

DROP TRIGGER IF EXISTS set_updated_at_fiscal_invoice_installments ON public.fiscal_invoice_installments;
CREATE TRIGGER set_updated_at_fiscal_invoice_installments
  BEFORE UPDATE ON public.fiscal_invoice_installments
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
