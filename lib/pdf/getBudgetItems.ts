/**
 * Fonte única de verdade para os itens de um orçamento.
 *
 * - Se existirem itens em budget_items → retorna os itens enriquecidos com dados do produto.
 * - Se não existirem itens (orçamento legado com product_id NOT NULL quebrado) →
 *   cria um item sintético usando budget.notes (último recurso) para não exibir
 *   "Nenhum item cadastrado" quando existe um orçamento válido com valor.
 *
 * Utilizado em: PDF, impressão, download e visualização.
 */

function withVariantLabel(desc: string, label?: string | null): string {
  if (!label) return desc
  const line = `Variação: ${label}`
  return desc.includes(line) ? desc : (desc ? `${line} — ${desc}` : line)
}

export interface EffectiveItemVariation {
  id: string
  label: string
  quantity: number
  total_price: number
}

export interface EffectiveItem {
  name: string
  description: string
  quantity: number
  unit_price: number
  subtotal: number
  // Especificações técnicas (opcionais)
  width?: number
  height?: number
  area?: number
  measurement_unit?: string
  finishings?: string[]
  finishing_type?: string
  technical_notes?: string
  // Variações de quantidade/valor do item (ex.: "10 kits", "20 kits"...)
  variations?: EffectiveItemVariation[]
  selected_variation_id?: string | null
}

export function getBudgetItems(
  budget: Record<string, unknown>,
  dbItems: Record<string, unknown>[]
): EffectiveItem[] {
  const b = budget as any

  // Caminho principal: itens reais salvos em budget_items
  const enriched: EffectiveItem[] = dbItems.map((item: any) => ({
    name:             item.name             || item.products?.name        || 'Item',
    // A descrição do PRODUTO (products.description) é editorial, só para a
    // loja online — nunca deve aparecer em orçamento/PDF. Só a descrição
    // própria do item do orçamento (editada manualmente) é usada aqui.
    // Variação escolhida sempre aparece, mesmo se a descrição foi editada depois
    description:      withVariantLabel(item.description || '', item.variant_label),
    quantity:         Number(item.quantity)   || 1,
    unit_price:       Number(item.unit_price) || 0,
    subtotal:         Number(item.subtotal)   || 0,
    width:            item.width             ?? item.products?.width         ?? undefined,
    height:           item.height            ?? item.products?.height        ?? undefined,
    area:             item.area              ?? item.products?.area          ?? undefined,
    measurement_unit: item.measurement_unit  ?? item.products?.measurement_unit ?? undefined,
    finishings:       Array.isArray(item.finishings)          ? item.finishings
                    : Array.isArray(item.products?.finishings) ? item.products.finishings
                    : undefined,
    finishing_type:   item.finishing_type   ?? item.products?.finishing_type   ?? undefined,
    technical_notes:  item.technical_notes  ?? item.products?.technical_notes  ?? undefined,
    variations:       Array.isArray(item.variations) && item.variations.length > 0 ? item.variations : undefined,
    selected_variation_id: item.selected_variation_id ?? null,
  }))

  if (enriched.length > 0) return enriched

  // Fallback: orçamento legado sem itens salvos mas com valor definido
  const total    = Number(b.total)    || 0
  const subtotal = Number(b.subtotal) || total
  if (total <= 0) return []

  // Usa o campo notes como descrição do serviço/produto (melhor dado disponível)
  const fallbackName = String(b.notes || '').trim() || `Orçamento ${b.budget_number || ''}`.trim()
  return [{
    name:       fallbackName,
    description: '',
    quantity:   1,
    unit_price: subtotal,
    subtotal:   subtotal,
  }]
}
