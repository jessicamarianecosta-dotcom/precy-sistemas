import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { quoteCartShipping } from '@/lib/catalog/shipping/quoteCart'
import { calcOptionsAdjustment } from '@/lib/produtos/variantPricing'

/**
 * GET /api/loja/checkout-link/[token]
 * Rota pública — resolve um link de checkout direto e devolve os itens já
 * revalidados no banco (preço/variação/estoque atuais), para a página
 * pública montar o resumo antes de pedir os dados do cliente.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = String((await params).token ?? '')
  if (!token) return NextResponse.json({ error: 'Link não encontrado' }, { status: 404 })

  if (!checkRateLimit(`loja-checkout-link-ver:${getClientIp(request)}`, 60, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas requisições. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const db = supabaseAdmin as any

  const { data: link, error } = await db
    .from('catalog_checkout_links')
    .select('id, company_id, items, is_active')
    .eq('token', token)
    .maybeSingle()

  if (error || !link) return NextResponse.json({ error: 'Link não encontrado' }, { status: 404 })
  if (!link.is_active) return NextResponse.json({ error: 'Este link de checkout foi desativado.' }, { status: 410 })

  const { data: settings } = await db
    .from('catalog_settings')
    .select('slug, whatsapp, companies(name)')
    .eq('company_id', link.company_id)
    .maybeSingle()
  if (!settings?.slug) return NextResponse.json({ error: 'Loja não encontrada' }, { status: 404 })

  const linkItems: Array<{ productId: string; variantId?: string | null; quantity: number }> = Array.isArray(link.items) ? link.items : []
  const productIds = linkItems.map(i => i.productId)

  const { data: products } = await db
    .from('products')
    .select('id, name, catalog_starting_price, catalog_promo_price, final_price, is_published_catalog, delivery_type, package_format, weight_kg')
    .in('id', productIds)
    .eq('company_id', link.company_id)

  const productById = new Map<string, any>((products ?? []).map((p: any) => [p.id, p]))

  const variantIds = [...new Set(linkItems.map(i => i.variantId).filter(Boolean))] as string[]
  const variantById = new Map<string, any>()
  if (variantIds.length > 0) {
    const { data: variants } = await db
      .from('product_variants')
      .select(`
        id, product_id, sku, price, stock_quantity, is_active,
        product_variant_option_values(
          option_id,
          product_variation_options(value, price_adjustment_type, price_adjustment_value, product_variation_groups(name))
        )
      `)
      .in('id', variantIds)
      .eq('company_id', link.company_id)
    for (const v of variants ?? []) variantById.set(v.id, v)
  }

  const resolvedItems = linkItems.map(i => {
    const product = productById.get(i.productId)
    if (!product || !product.is_published_catalog) return null
    const variant = i.variantId ? variantById.get(i.variantId) : null
    const basePrice = Number(product.catalog_starting_price ?? product.final_price ?? 0)
    const promoPrice = product.catalog_promo_price != null ? Number(product.catalog_promo_price) : null
    const effectiveBase = promoPrice != null && promoPrice < basePrice ? promoPrice : basePrice
    const variantBasePrice = variant?.price != null ? Number(variant.price) : effectiveBase
    const optionAdjustments = (variant?.product_variant_option_values ?? []).map((ov: any) => ov.product_variation_options)
    const unitPrice = calcOptionsAdjustment(variantBasePrice, optionAdjustments).finalPrice
    const variantLabel = variant
      ? (variant.product_variant_option_values ?? [])
          .map((ov: any) => `${ov.product_variation_options?.product_variation_groups?.name}: ${ov.product_variation_options?.value}`)
          .join(' · ')
      : null
    return {
      productId: i.productId,
      variantId: i.variantId ?? null,
      name: product.name as string,
      variantLabel,
      quantity: i.quantity,
      unitPrice,
      subtotal: unitPrice * i.quantity,
      deliveryType: product.delivery_type ?? 'fisico',
      requiresShipping: (product.delivery_type ?? 'fisico') !== 'digital',
    }
  }).filter(Boolean) as any[]

  if (resolvedItems.length === 0) {
    return NextResponse.json({ error: 'Este link não tem itens disponíveis no momento.' }, { status: 410 })
  }

  const total = resolvedItems.reduce((s, i) => s + i.subtotal, 0)
  const anyPhysical = resolvedItems.some(i => i.requiresShipping)

  return NextResponse.json({
    slug: settings.slug,
    storeName: settings.companies?.name ?? null,
    whatsapp: settings.whatsapp ?? null,
    items: resolvedItems,
    total,
    requiresShipping: anyPhysical,
  })
}

/**
 * POST /api/loja/checkout-link/[token]
 * body: { customer, shippingService?, shippingCep?, fulfillmentMethod?, pickupChoice? }
 *
 * Cria o pedido pendente a partir dos itens TRAVADOS no link (nunca aceita
 * `items` do client) — mesma validação de preço/estoque/publicação de
 * /api/loja/checkout. Marca source='direct_link' e checkout_link_id, para
 * identificar pedidos originados de link direto.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = String((await params).token ?? '')
  if (!token) return NextResponse.json({ error: 'Link não encontrado' }, { status: 404 })

  if (!checkRateLimit(`loja-checkout-link:${getClientIp(request)}`, 20, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas solicitações. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const db = supabaseAdmin as any
  const body = await request.json().catch(() => null)
  const customer = body?.customer ?? {}
  const fulfillmentMethod: 'shipping' | 'pickup' = body?.fulfillmentMethod === 'pickup' ? 'pickup' : 'shipping'
  const pickupChoice: 'self' | 'uber_flash' | null = body?.pickupChoice === 'uber_flash' ? 'uber_flash' : body?.pickupChoice === 'self' ? 'self' : null
  const shippingService: string | null = body?.shippingService ? String(body.shippingService) : null
  const shippingCep: string = String(body?.shippingCep ?? '').replace(/\D/g, '')

  if (!customer.name || !customer.phone) {
    return NextResponse.json({ error: 'Nome e telefone são obrigatórios' }, { status: 400 })
  }

  const { data: link, error: linkError } = await db
    .from('catalog_checkout_links')
    .select('id, company_id, items, is_active')
    .eq('token', token)
    .maybeSingle()
  if (linkError || !link) return NextResponse.json({ error: 'Link não encontrado' }, { status: 404 })
  if (!link.is_active) return NextResponse.json({ error: 'Este link de checkout foi desativado.' }, { status: 410 })

  const companyId = link.company_id as string
  const linkItems: Array<{ productId: string; variantId?: string | null; quantity: number }> = Array.isArray(link.items) ? link.items : []
  const productIds = linkItems.map(i => i.productId)

  const { data: products } = await db
    .from('products')
    .select('id, name, catalog_starting_price, catalog_promo_price, final_price, delivery_type, catalog_requires_customization')
    .in('id', productIds)
    .eq('company_id', companyId)
    .eq('is_published_catalog', true)

  if (!products || products.length === 0) {
    return NextResponse.json({ error: 'Produtos indisponíveis' }, { status: 400 })
  }
  const productById = new Map<string, any>((products as any[]).map(p => [p.id, p]))

  const variantIds = [...new Set(linkItems.map(i => i.variantId).filter(Boolean))] as string[]
  const variantById = new Map<string, any>()
  if (variantIds.length > 0) {
    const { data: variants } = await db
      .from('product_variants')
      .select(`
        id, product_id, sku, price, stock_quantity, image_id, is_active,
        product_variant_option_values(
          option_id,
          product_variation_options(value, price_adjustment_type, price_adjustment_value, product_variation_groups(name))
        )
      `)
      .in('id', variantIds)
      .eq('company_id', companyId)
      .eq('is_active', true)
    for (const v of variants ?? []) variantById.set(v.id, v)
  }

  for (const i of linkItems) {
    if (!i.variantId) continue
    const variant = variantById.get(i.variantId)
    if (!variant || variant.product_id !== i.productId) {
      return NextResponse.json({ error: 'Variação indisponível' }, { status: 400 })
    }
    if (variant.stock_quantity != null && variant.stock_quantity < i.quantity) {
      return NextResponse.json({ error: 'Estoque insuficiente para este item' }, { status: 400 })
    }
  }

  function buildVariantLabel(variant: any): string {
    return (variant.product_variant_option_values ?? [])
      .map((ov: any) => `${ov.product_variation_options?.product_variation_groups?.name}: ${ov.product_variation_options?.value}`)
      .join(' · ')
  }

  const orderItems = linkItems.map(i => {
    const product = productById.get(i.productId)
    const variant = i.variantId ? variantById.get(i.variantId) : null
    const basePrice = Number(product.catalog_starting_price ?? product.final_price ?? 0)
    const promoPrice = product.catalog_promo_price != null ? Number(product.catalog_promo_price) : null
    const effectiveBase = promoPrice != null && promoPrice < basePrice ? promoPrice : basePrice
    const variantBasePrice = variant?.price != null ? Number(variant.price) : effectiveBase
    const optionAdjustments = (variant?.product_variant_option_values ?? []).map((ov: any) => ov.product_variation_options)
    const unitPrice = calcOptionsAdjustment(variantBasePrice, optionAdjustments).finalPrice
    return {
      product_id: i.productId,
      name: product.name,
      quantity: i.quantity,
      unit_price: unitPrice,
      subtotal: unitPrice * i.quantity,
      variant_id: variant?.id ?? null,
      variant_label: variant ? buildVariantLabel(variant) : null,
      variant_sku: variant?.sku ?? null,
      // Checkout por link direto não passa pela etapa de arte/personalização
      // (fluxo enxuto, pensado para venda rápida) — produto que exige
      // personalização segue vendável, mas a arte é combinada depois pela
      // lojista (igual a um pedido manual).
      art_origin: null,
      art_brief: null,
    }
  })

  const anyPhysical = linkItems.some(i => (productById.get(i.productId)?.delivery_type ?? 'fisico') !== 'digital')

  let shippingPrice = 0
  let shippingDays: number | null = null
  if (anyPhysical && fulfillmentMethod === 'shipping') {
    if (!shippingService || shippingCep.length !== 8) {
      return NextResponse.json({ error: 'Calcule e escolha uma opção de frete antes de finalizar' }, { status: 400 })
    }
    const physicalLines = linkItems
      .filter(i => (productById.get(i.productId)?.delivery_type ?? 'fisico') !== 'digital')
      .map(i => ({ productId: i.productId, quantity: i.quantity }))
    let quotes
    try {
      quotes = await quoteCartShipping(companyId, shippingCep, physicalLines)
    } catch (err: any) {
      return NextResponse.json({ error: err?.message ?? 'Erro ao validar o frete' }, { status: 502 })
    }
    const matched = (quotes ?? []).find(q => q.service === shippingService)
    if (!matched) {
      return NextResponse.json({ error: 'A opção de frete escolhida não está mais disponível. Calcule o frete novamente.' }, { status: 409 })
    }
    shippingPrice = matched.price
    shippingDays = matched.days
  }

  const subtotal = orderItems.reduce((s, i) => s + i.subtotal, 0)
  const total = subtotal + shippingPrice

  const addressLine = [
    [customer.street, customer.number].filter(Boolean).join(', '),
    customer.complement,
  ].filter(Boolean).join(' - ') || null

  const phone = String(customer.phone).replace(/\D/g, '')
  let customerId: string
  const { data: existingCustomer } = await db
    .from('customers').select('id').eq('company_id', companyId).eq('phone', phone).maybeSingle()

  if (existingCustomer) {
    customerId = existingCustomer.id
    await db.from('customers').update({
      name: customer.name, email: customer.email || undefined, address: addressLine,
      city: customer.city || null, state: customer.state || null, cpf_cnpj: customer.cpfCnpj ?? null,
      updated_at: new Date().toISOString(),
    }).eq('id', customerId)
  } else {
    const { data: newCustomer, error: customerError } = await db
      .from('customers')
      .insert([{
        company_id: companyId, name: customer.name, phone, email: customer.email || null,
        address: addressLine, city: customer.city || null, state: customer.state || null, cpf_cnpj: customer.cpfCnpj ?? null,
      }])
      .select('id').single()
    if (customerError) return NextResponse.json({ error: `Erro ao registrar cliente: ${customerError.message}` }, { status: 500 })
    customerId = newCustomer.id
  }

  const checkoutRef = randomUUID()

  const { data: order, error: orderError } = await db
    .from('orders')
    .insert([{
      company_id: companyId,
      customer_id: customerId,
      order_number: '',
      status: 'pending',
      payment_status: 'pending',
      service_name: orderItems[0].name,
      subtotal,
      delivery_fee: shippingPrice,
      total,
      source: 'direct_link',
      checkout_link_id: link.id,
      catalog_checkout_ref: checkoutRef,
      art_status: 'nao_enviada',
      description: 'Pedido via Checkout por Link Direto',
      delivery_email: customer.email || null,
      delivery_cep: customer.cep ? customer.cep.replace(/\D/g, '') : null,
      delivery_street: customer.street || null,
      delivery_number: customer.number || null,
      delivery_complement: customer.complement || null,
      delivery_neighborhood: customer.neighborhood || null,
      delivery_city: customer.city || null,
      delivery_state: customer.state || null,
      shipping_service: shippingService,
      shipping_days: shippingDays,
      fulfillment_method: anyPhysical ? fulfillmentMethod : 'shipping',
      pickup_choice: anyPhysical && fulfillmentMethod === 'pickup' ? pickupChoice : null,
    }])
    .select('id, order_number')
    .single()

  if (orderError) return NextResponse.json({ error: `Erro ao criar pedido: ${orderError.message}` }, { status: 500 })

  const { error: itemsError } = await db.from('order_items').insert(orderItems.map(i => ({ ...i, order_id: order.id })))
  if (itemsError) return NextResponse.json({ error: `Erro ao registrar itens do pedido: ${itemsError.message}` }, { status: 500 })

  // Contagem de uso é só estatística exibida no admin — best-effort, nunca
  // bloqueia a criação do pedido se falhar.
  try {
    const { data: linkRow } = await db.from('catalog_checkout_links').select('use_count').eq('id', link.id).single()
    await db
      .from('catalog_checkout_links')
      .update({ use_count: Number(linkRow?.use_count ?? 0) + 1, last_used_at: new Date().toISOString() })
      .eq('id', link.id)
  } catch (err) {
    console.error('[checkout-link] falha ao atualizar use_count (pedido já criado):', err)
  }

  return NextResponse.json({ orderId: order.id, orderNumber: order.order_number, checkoutRef, total })
}
