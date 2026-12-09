import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'

function generateToken() {
  // URL-safe, curto o bastante para WhatsApp mas com entropia suficiente
  // (12 bytes = 96 bits) para não ser adivinhável.
  return randomBytes(12).toString('base64url')
}

/**
 * GET /api/catalogo/checkout-links?productId=...
 * Lista os links de checkout direto já criados para um produto da própria empresa.
 */
export async function GET(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(request.url)
  const productId = searchParams.get('productId') ?? ''
  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })

  const { data, error } = await (supabaseAdmin.from('catalog_checkout_links') as any)
    .select('id, token, name, items, is_reusable, is_active, use_count, last_used_at, created_at')
    .eq('company_id', auth.companyId)
    .eq('primary_product_id', productId)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ links: data ?? [] })
}

/**
 * POST /api/catalogo/checkout-links
 * body: { productId, variantId?, quantity? }
 * Cria um link de checkout direto para 1 produto (com variação/quantidade
 * pré-definidas, opcionais). Confere que o produto pertence à empresa.
 */
export async function POST(request: Request) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const body = await request.json().catch(() => null)
  const productId = String(body?.productId ?? '')
  const variantId = body?.variantId ? String(body.variantId) : null
  const quantity = Math.max(1, Number(body?.quantity ?? 1))
  const name = body?.name ? String(body.name).slice(0, 120) : null

  if (!productId) return NextResponse.json({ error: 'productId é obrigatório' }, { status: 400 })

  const { data: product, error: productError } = await (supabaseAdmin.from('products') as any)
    .select('id, is_published_catalog')
    .eq('id', productId)
    .eq('company_id', auth.companyId)
    .single()
  if (productError || !product) {
    return NextResponse.json({ error: 'Produto não encontrado' }, { status: 404 })
  }
  if (!product.is_published_catalog) {
    return NextResponse.json({ error: 'Publique o produto no Catálogo Online antes de gerar um link de checkout.' }, { status: 400 })
  }

  if (variantId) {
    const { data: variant } = await (supabaseAdmin.from('product_variants') as any)
      .select('id').eq('id', variantId).eq('product_id', productId).eq('company_id', auth.companyId).maybeSingle()
    if (!variant) return NextResponse.json({ error: 'Variação não encontrada' }, { status: 404 })
  }

  let token = generateToken()
  // Colisão de token é praticamente impossível (96 bits), mas tenta de novo
  // uma vez em caso de violação do UNIQUE em vez de falhar a requisição.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await (supabaseAdmin.from('catalog_checkout_links') as any)
      .insert([{
        company_id: auth.companyId,
        token,
        name,
        items: [{ productId, variantId, quantity }],
        primary_product_id: productId,
      }])
      .select('id, token, name, items, is_reusable, is_active, use_count, last_used_at, created_at')
      .single()

    if (!error) return NextResponse.json({ ok: true, link: data })
    if (error.code !== '23505') return NextResponse.json({ error: error.message }, { status: 500 })
    token = generateToken()
  }
  return NextResponse.json({ error: 'Não foi possível gerar um link único. Tente novamente.' }, { status: 500 })
}
