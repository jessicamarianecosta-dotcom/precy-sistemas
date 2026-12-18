import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'
import { recalcOrderPaymentStatus, recalcCustomerTotalPurchases } from '@/lib/orders/recalc'

/**
 * Fila "Pagamentos não identificados" (Parte 3, item 3) — todo Pix que o
 * motor de baixa automática (Open Finance) não conseguiu casar com
 * segurança cai aqui. A dona resolve com 1 toque: escolhe o pedido certo
 * (baixa igual ao "Registrar Recebimento" de sempre) ou ignora (ex.:
 * cliente nova, Pix de outra coisa).
 */

async function requireCompany() {
  const serverClient = createServerComponentClient({ cookies })
  const { data: { user } } = await serverClient.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }
  const companyId = await resolveCompanyIdForUser(user.id)
  if (!companyId) return { error: NextResponse.json({ error: 'Empresa não encontrada para este usuário' }, { status: 404 }) }
  return { userId: user.id, companyId }
}

export async function GET() {
  const auth = await requireCompany()
  if ('error' in auth) return auth.error

  const db = supabaseAdmin as any
  const { data: rows, error } = await db
    .from('unmatched_payments')
    .select('*')
    .eq('company_id', auth.companyId)
    .eq('status', 'pendente')
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const orderIds = Array.from(new Set((rows ?? []).flatMap((r: any) => r.candidate_order_ids || [])))
  let ordersById: Record<string, any> = {}
  if (orderIds.length > 0) {
    const { data: orders } = await db
      .from('orders')
      .select('id, order_number, service_name, customers(name)')
      .in('id', orderIds)
    ordersById = Object.fromEntries((orders ?? []).map((o: any) => [o.id, o]))
  }

  const items = (rows ?? []).map((r: any) => ({
    ...r,
    candidates: (r.candidate_order_ids || []).map((id: string) => ordersById[id]).filter(Boolean),
  }))

  return NextResponse.json({ items })
}

export async function POST(request: Request) {
  const auth = await requireCompany()
  if ('error' in auth) return auth.error
  const { companyId, userId } = auth

  let body: { id?: string; action?: 'resolver' | 'ignorar'; order_id?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo inválido' }, { status: 400 })
  }

  if (!body.id || (body.action !== 'resolver' && body.action !== 'ignorar')) {
    return NextResponse.json({ error: 'Parâmetros inválidos' }, { status: 400 })
  }

  const db = supabaseAdmin as any
  const { data: item, error: itemError } = await db
    .from('unmatched_payments')
    .select('*')
    .eq('id', body.id)
    .eq('company_id', companyId)
    .eq('status', 'pendente')
    .maybeSingle()
  if (itemError || !item) return NextResponse.json({ error: 'Pagamento não encontrado ou já resolvido' }, { status: 404 })

  if (body.action === 'ignorar') {
    const { error } = await db.from('unmatched_payments')
      .update({ status: 'ignorado', resolved_by: userId, resolved_at: new Date().toISOString() })
      .eq('id', item.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // ----- resolver: dona escolheu o pedido certo manualmente -----
  if (!body.order_id) return NextResponse.json({ error: 'Informe o pedido para resolver.' }, { status: 400 })

  const { data: order, error: orderError } = await db
    .from('orders')
    .select('id, company_id, customer_id, total, order_number, service_name, paid_at, customers(name)')
    .eq('id', body.order_id)
    .eq('company_id', companyId)
    .maybeSingle()
  if (orderError || !order) return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 })

  const checkoutRef = `openfinance:${item.provider_transaction_id}`
  const { error: rpcError } = await db.rpc('register_order_payment', {
    p_order_id: order.id,
    p_company_id: companyId,
    p_customer_id: order.customer_id,
    p_amount: item.amount,
    p_payment_date: String(item.paid_at).slice(0, 10),
    p_payment_method: 'pix',
    p_observation: `Pix identificado manualmente na fila de pagamentos não identificados (${item.payer_name_raw || 'pagador não informado'}).`,
    p_percentage: null,
    p_order_number: order.order_number ?? '',
    p_service_name: order.service_name ?? null,
    p_client_name: order.customers?.name ?? null,
    p_created_by: userId,
    p_catalog_checkout_ref: checkoutRef,
  })
  if (rpcError && rpcError.code !== '23505') {
    return NextResponse.json({ error: rpcError.message }, { status: 500 })
  }

  await recalcOrderPaymentStatus(db, order.id, companyId, Number(order.total), order.paid_at)
  if (order.customer_id) await recalcCustomerTotalPurchases(db, order.customer_id, companyId)

  const { error: updateError } = await db.from('unmatched_payments')
    .update({ status: 'resolvido', resolved_order_id: order.id, resolved_by: userId, resolved_at: new Date().toISOString() })
    .eq('id', item.id)
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
