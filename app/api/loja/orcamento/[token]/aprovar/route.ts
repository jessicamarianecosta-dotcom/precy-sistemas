import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { convertBudgetToOrder } from '@/lib/orders/convertBudgetToOrder'

/**
 * POST /api/loja/orcamento/[token]/aprovar
 * Aprovação pelo cliente no link público. Idempotente: clicar várias vezes
 * (ou recarregar a página) nunca cria mais de um pedido — reaproveita a
 * mesma lógica de conversão usada pelo painel administrativo.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = String((await params).token ?? '')
  if (!token) return NextResponse.json({ error: 'Orçamento não encontrado' }, { status: 404 })

  if (!checkRateLimit(`loja-orcamento-aprovar:${getClientIp(request)}`, 10, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas requisições. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const db = supabaseAdmin as any

  // selections: { [budget_item_id]: variation_id } — opcional, só para itens
  // com `variations`. Qualquer outro campo do corpo é ignorado.
  let selections: Record<string, string> = {}
  try {
    const body = await request.json()
    if (body && typeof body.selections === 'object' && body.selections !== null) {
      selections = body.selections
    }
  } catch { /* corpo vazio/ausente — aprovação sem variações */ }

  const { data: budget, error } = await db
    .from('budgets')
    .select('id, company_id, status, valid_until, converted_to_order_id, discount, delivery_fee')
    .eq('public_token', token)
    .maybeSingle()

  if (error || !budget || budget.status === 'draft') {
    return NextResponse.json({ error: 'Orçamento não encontrado' }, { status: 404 })
  }

  if (budget.status === 'approved' || budget.status === 'converted' || budget.converted_to_order_id) {
    const result = await convertBudgetToOrder(db, budget.id, budget.company_id)
    if (result.ok) {
      return NextResponse.json({ ok: true, alreadyApproved: true, orderNumber: result.orderNumber })
    }
    return NextResponse.json({ ok: true, alreadyApproved: true })
  }

  if (budget.status === 'rejected') {
    return NextResponse.json({ error: 'Este orçamento já foi reprovado. Entre em contato com a empresa para reemissão.' }, { status: 409 })
  }

  const isExpired = !!budget.valid_until && new Date(budget.valid_until) < new Date()
  if (isExpired) {
    return NextResponse.json({ error: 'Este orçamento está vencido. Entre em contato com a empresa para revalidação.' }, { status: 409 })
  }

  // Resolve a variação escolhida em cada item com `variations` (a enviada
  // pelo cliente, se válida; senão a já gravada; senão a 1ª da lista) e
  // grava quantity/unit_price/subtotal/selected_variation_id efetivos —
  // dali em diante tudo (conversão em pedido, PDF, painel) lê só essas
  // colunas, sem precisar saber de `variations` de novo.
  const { data: budgetItems, error: itemsErr } = await db
    .from('budget_items')
    .select('id, quantity, unit_price, subtotal, variations, selected_variation_id')
    .eq('budget_id', budget.id)
  if (itemsErr) {
    return NextResponse.json({ error: 'Erro ao carregar itens do orçamento' }, { status: 500 })
  }

  let newSubtotal = 0
  const itemUpdates: { id: string; quantity: number; unit_price: number; subtotal: number; selected_variation_id: string }[] = []
  for (const item of budgetItems ?? []) {
    const variations = Array.isArray(item.variations) ? item.variations : []
    if (variations.length > 0) {
      const chosenId = selections[item.id]
      const chosen = variations.find((v: any) => v.id === chosenId)
        ?? variations.find((v: any) => v.id === item.selected_variation_id)
        ?? variations[0]
      const quantity = Number(chosen.quantity) || 1
      const subtotal = Number(chosen.total_price) || 0
      const unit_price = quantity > 0 ? subtotal / quantity : 0
      itemUpdates.push({ id: item.id, quantity, unit_price, subtotal, selected_variation_id: String(chosen.id) })
      newSubtotal += subtotal
    } else {
      newSubtotal += Number(item.subtotal) || 0
    }
  }
  for (const u of itemUpdates) {
    await db.from('budget_items').update({
      quantity: u.quantity, unit_price: u.unit_price, subtotal: u.subtotal,
      selected_variation_id: u.selected_variation_id,
    }).eq('id', u.id)
  }
  const newTotal = Math.max(0, newSubtotal + (Number(budget.delivery_fee) || 0) - (Number(budget.discount) || 0))

  const { error: approveErr } = await db
    .from('budgets')
    .update({
      status: 'approved', approved_at: new Date().toISOString(),
      subtotal: newSubtotal, total: newTotal,
    })
    .eq('id', budget.id)
    .in('status', ['sent', 'viewed'])
  if (approveErr) {
    return NextResponse.json({ error: 'Erro ao aprovar orçamento' }, { status: 500 })
  }

  const result = await convertBudgetToOrder(db, budget.id, budget.company_id)
  if (!result.ok) {
    // Orçamento já está marcado como aprovado mesmo que a conversão falhe —
    // o lojista consegue converter manualmente pelo painel depois.
    console.error('[loja/orcamento/aprovar] falha ao converter', result.error)
    return NextResponse.json({ ok: true, orderNumber: null })
  }

  return NextResponse.json({ ok: true, orderNumber: result.orderNumber })
}
