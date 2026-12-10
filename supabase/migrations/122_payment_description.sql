-- ============================================================
-- PRECY+ — Migration 122: descrição livre da forma de pagamento
-- ============================================================
-- Além da modalidade (PIX, Boleto, Cartão de crédito, Cartão de débito,
-- Dinheiro, Transferência bancária, Outros), o lojista pode escrever uma
-- descrição específica (ex.: "Boleto bancário — vencimento em 15 dias",
-- "Cartão de crédito em até 3x sem juros"). 100% aditivo/nullable: não
-- altera nenhum dado existente.
-- ============================================================

ALTER TABLE public.budgets
  ADD COLUMN IF NOT EXISTS payment_description TEXT;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_description TEXT;
