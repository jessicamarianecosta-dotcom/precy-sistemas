-- ============================================================
-- PRECY+ — Migration 125: Taxa do cartão/maquininha/link em R$ fixo
-- ============================================================
-- Até aqui, payment_schedule.card_fee_percent só guardava uma
-- porcentagem informada manualmente, e essa taxa SUBTRAÍA do total do
-- pedido (simulava "a maquininha desconta X% do que eu recebo").
--
-- Passa a existir uma 2ª forma de informar a taxa — valor fixo em R$,
-- para quando não se sabe a porcentagem cobrada, só o valor adicional
-- cobrado no pagamento — e o sentido da conta se inverte: a taxa é
-- SOMADA ao valor original (o cliente paga a mais para cobrir a taxa
-- da maquininha/link de pagamento), sem nunca alterar orders.total
-- (valor do produto/pedido continua intocado — ver lib/orders/recalc.ts
-- e lib/orders/paymentSchedule.ts).
--
-- fee_type guarda qual campo foi preenchido pelo usuário ('percentual'
-- ou 'fixo'); card_fee_percent passa a sempre guardar o equivalente em
-- % (calculado quando fee_type = 'fixo'); fee_amount guarda o
-- equivalente em R$ (calculado quando fee_type = 'percentual').
-- Pedidos existentes (sem fee_type) continuam lidos como antes.
-- ============================================================

ALTER TABLE public.payment_schedule
  ADD COLUMN IF NOT EXISTS fee_type   TEXT CHECK (fee_type IN ('percentual', 'fixo')),
  ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(12,2);
