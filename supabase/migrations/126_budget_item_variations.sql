-- ============================================================
-- PRECY+ — Migration 126: Variações dentro do item do orçamento
-- Execute no SQL Editor: app.supabase.com
--
-- Permite que um único item de orçamento (ex.: "Kit bloco de anotações")
-- ofereça várias combinações de quantidade/valor (ex.: 10, 20, 30 kits),
-- sem precisar duplicar o item. `variations` guarda a lista; o item
-- continua tendo um único `quantity`/`unit_price`/`subtotal` "efetivo"
-- (o da 1ª variação até o cliente escolher outra, ou o da variação
-- escolhida depois da aprovação pelo link público).
-- ============================================================

ALTER TABLE public.budget_items
  ADD COLUMN IF NOT EXISTS variations           JSONB,
  ADD COLUMN IF NOT EXISTS selected_variation_id TEXT;

COMMENT ON COLUMN public.budget_items.variations IS
  'Array opcional de variações do item: [{id,label,quantity,unit_price}, ...]. NULL/vazio = item sem variações (comportamento de sempre).';
COMMENT ON COLUMN public.budget_items.selected_variation_id IS
  'id (dentro de "variations") da variação escolhida pelo cliente ao aprovar o orçamento pelo link público. NULL até a aprovação.';
