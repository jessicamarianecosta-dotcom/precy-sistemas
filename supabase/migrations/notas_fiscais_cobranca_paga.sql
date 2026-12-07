-- Registra o momento em que uma parcela (conta a receber no Bling) foi
-- identificada como paga, pra poder mostrar o alerta "boleto pago" no sino
-- de notificações (useFinancialAlerts) sem precisar refazer a consulta ao
-- Bling toda hora. Ver lib/notasFiscais/cobrancaSync.ts.
ALTER TABLE public.fiscal_invoice_installments
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- Acelera a varredura do cron diário e do refresh ao abrir a tela da nota,
-- que buscam parcelas com conta a receber criada e ainda não finalizadas.
CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_installments_situacao
  ON public.fiscal_invoice_installments(company_id, situacao)
  WHERE bling_conta_receber_id IS NOT NULL;

-- Inscrição Estadual + situação do cliente perante o ICMS — faltavam no
-- cadastro de cliente (ver comentário em lib/notasFiscais/fieldMapping.ts,
-- que já previa isso: "todo cliente vira não contribuinte (9)... se a
-- Bling rejeitar isso para algum cliente pessoa jurídica específico, vale
-- adicionar Inscrição Estadual ao cadastro"). Foi exatamente o que
-- aconteceu: SEFAZ rejeitou a nota do pedido PED-1372 com "232 - IE do
-- destinatário não informada". `contribuinte_icms` guarda o código já no
-- formato que a NF-e espera (1 Contribuinte do ICMS / 2 Isento / 9 Não
-- contribuinte — ver NotasFiscaisContatoDTO), evitando tradução depois.
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS inscricao_estadual TEXT,
  ADD COLUMN IF NOT EXISTS contribuinte_icms TEXT
    CHECK (contribuinte_icms IS NULL OR contribuinte_icms IN ('1', '2', '9'));
