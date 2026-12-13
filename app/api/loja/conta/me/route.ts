import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { verifyCustomerAccount, customerAccountCookieName } from '@/lib/catalog/customerAccountCookie'

/**
 * GET /api/loja/conta/me?slug=
 *
 * Dados da área "Minha conta": cadastro + todos os pedidos do cliente
 * (sempre filtrados por customer_id do cookie — nunca por telefone/slug
 * vindos de novo da query, pra um cliente jamais ver pedido de outro) com
 * uma linha do tempo simples montada só a partir de campos reais do
 * pedido (status/payment_status/tracking_code), nunca inventada.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const slug = String(url.searchParams.get('slug') ?? '')
  if (!slug) return NextResponse.json({ error: 'slug é obrigatório' }, { status: 400 })

  const cookieStore = await cookies()
  const token = cookieStore.get(customerAccountCookieName(slug))?.value
  const session = token ? verifyCustomerAccount(token, slug) : null
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const db = supabaseAdmin as any

  const { data: customer } = await db
    .from('customers')
    .select('id, name, phone, email, cpf_cnpj, address, city, state')
    .eq('id', session.customerId)
    .eq('company_id', session.companyId)
    .maybeSingle()

  if (!customer) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const { data: orders } = await db
    .from('orders')
    .select(`
      id, order_number, status, payment_status, subtotal, delivery_fee, total,
      shipping_service, shipping_days, tracking_code, created_at,
      delivery_city, delivery_state, fulfillment_method, pickup_choice,
      catalog_checkout_ref, source
    `)
    .eq('customer_id', customer.id)
    .in('source', ['catalog', 'direct_link'])
    .order('created_at', { ascending: false })

  const orderIds = (orders ?? []).map((o: any) => o.id)
  const { data: items } = orderIds.length
    ? await db.from('order_items').select('order_id, name, variant_label, quantity, unit_price, subtotal').in('order_id', orderIds)
    : { data: [] }

  const itemsByOrder = new Map<string, any[]>()
  for (const it of items ?? []) {
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, [])
    itemsByOrder.get(it.order_id)!.push(it)
  }

  const result = (orders ?? []).map((o: any) => ({
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    paymentStatus: o.payment_status,
    subtotal: o.subtotal,
    deliveryFee: o.delivery_fee,
    total: o.total,
    createdAt: o.created_at,
    shippingService: o.shipping_service,
    shippingDays: o.shipping_days,
    trackingCode: o.tracking_code,
    fulfillmentMethod: o.fulfillment_method,
    deliveryCity: o.delivery_city,
    deliveryState: o.delivery_state,
    checkoutRef: o.catalog_checkout_ref,
    items: (itemsByOrder.get(o.id) ?? []).map((i: any) => ({
      name: i.name, variantLabel: i.variant_label, quantity: i.quantity, unitPrice: i.unit_price, subtotal: i.subtotal,
    })),
    timeline: buildTimeline(o),
  }))

  return NextResponse.json({
    customer: {
      name: customer.name, phone: customer.phone, email: customer.email ?? '',
      cpfCnpj: customer.cpf_cnpj ?? '', address: customer.address ?? '', city: customer.city ?? '', state: customer.state ?? '',
    },
    orders: result,
  })
}

/**
 * Linha do tempo construída só com campos reais do pedido — nunca inventa
 * estágio que não corresponde a um dado registrado.
 */
function buildTimeline(o: any): { key: string; label: string; done: boolean; current: boolean }[] {
  if (o.status === 'cancelled') {
    return [
      { key: 'recebido', label: 'Pedido recebido', done: true, current: false },
      { key: 'cancelado', label: 'Pedido cancelado', done: true, current: true },
    ]
  }

  const paid = o.payment_status === 'paid'
  const isPickup = o.fulfillment_method === 'pickup'
  const steps: { key: string; label: string; done: boolean }[] = [
    { key: 'recebido', label: 'Pedido recebido', done: true },
    { key: 'pagamento', label: paid ? 'Pagamento confirmado' : 'Aguardando pagamento', done: paid },
    { key: 'producao', label: 'Em produção', done: paid && (o.status === 'production' || o.status === 'ready' || o.status === 'delivered') },
  ]

  if (isPickup) {
    steps.push({ key: 'pronto', label: 'Pronto para retirada', done: o.status === 'ready' || o.status === 'delivered' })
    steps.push({ key: 'concluido', label: 'Concluído', done: o.status === 'delivered' })
  } else {
    steps.push({ key: 'pronto', label: 'Pronto para envio', done: o.status === 'ready' || o.status === 'delivered' })
    // "Enviado" só aparece quando existe um código de rastreio real.
    if (o.tracking_code) steps.push({ key: 'enviado', label: 'Enviado', done: o.status === 'ready' || o.status === 'delivered' })
    steps.push({ key: 'concluido', label: 'Concluído', done: o.status === 'delivered' })
  }

  const lastDoneIdx = steps.reduce((acc, s, i) => (s.done ? i : acc), 0)
  return steps.map((s, i) => ({ ...s, current: i === lastDoneIdx && !(i === steps.length - 1 && s.done) }))
}
