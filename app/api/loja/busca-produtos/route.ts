import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveStoreCompanyId } from '@/lib/catalog/server-auth'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { calcOptionsAdjustment } from '@/lib/produtos/variantPricing'

/**
 * GET /api/loja/busca-produtos?slug=&q=
 *
 * Rota pública (visitante anônimo da loja) que busca, por texto livre, os
 * produtos publicados de uma loja — devolvendo nome e preço já revalidados
 * no servidor (nunca inventados), junto das variações de cada produto
 * encontrado. Pensada para ser consumida por fora da página da loja (ex.:
 * assistente de WhatsApp), que hoje só carrega o catálogo inteiro — não
 * existe ainda uma busca por texto reaproveitável.
 */
export async function GET(request: Request) {
  if (!checkRateLimit(`loja-busca-produtos:${getClientIp(request)}`, 30, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas solicitações. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const url = new URL(request.url)
  const slug = String(url.searchParams.get('slug') ?? '')
  const q = String(url.searchParams.get('q') ?? '').trim()

  if (!slug || !q) {
    return NextResponse.json({ produtos: [] })
  }

  const companyId = await resolveStoreCompanyId(slug)
  if (!companyId) {
    return NextResponse.json({ produtos: [] })
  }

  const { data: products } = await (supabaseAdmin.from('products') as any)
    .select('id, name, final_price, catalog_starting_price, catalog_promo_price')
    .eq('company_id', companyId)
    .eq('is_published_catalog', true)
    .ilike('name', `%${q}%`)
    .limit(20)

  const produtos = await Promise.all((products ?? []).map(async (p: any) => {
    const basePrice = Number(p.catalog_starting_price ?? p.final_price ?? 0)
    const promoPrice = p.catalog_promo_price != null ? Number(p.catalog_promo_price) : null
    const preco = promoPrice != null && promoPrice < basePrice ? promoPrice : basePrice

    // Variações ativas do produto, com o mesmo acréscimo de opções
    // revalidado no servidor (igual ao checkout/orçamento da loja).
    const { data: variants } = await (supabaseAdmin.from('product_variants') as any)
      .select(`
        id, price,
        product_variant_option_values(
          product_variation_options(value, price_adjustment_type, price_adjustment_value)
        )
      `)
      .eq('product_id', p.id).eq('is_active', true)

    const variacoes = (variants ?? []).map((v: any) => {
      const options = (v.product_variant_option_values ?? []).map((ov: any) => ov.product_variation_options)
      const nome = options.map((o: any) => o?.value).filter(Boolean).join(' · ')
      const variantBasePrice = v.price != null ? Number(v.price) : preco
      return { nome, preco: calcOptionsAdjustment(variantBasePrice, options).finalPrice }
    })

    return { nome: p.name, preco, ...(variacoes.length > 0 ? { variacoes } : {}) }
  }))

  return NextResponse.json({ produtos })
}
