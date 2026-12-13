'use client'

import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useCart } from '@/lib/catalog/useCart'
import { useProductFavorites } from '@/lib/catalog/useProductFavorites'
import { formatCurrency } from '@/lib/utils/format'
import { ArrowLeft, Minus, Plus, Trash2, ShoppingBag } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { StoreThemeRoot } from '@/components/catalog/storefront/StoreThemeRoot'
import { StoreHeader } from '@/components/catalog/storefront/StoreHeader'
import { resolvePalettes } from '@/lib/catalog/theme/palette'

/**
 * Carrinho — o que o ícone de sacola abre a partir de agora. Antes ele
 * levava direto pra Etapa 1 (Cadastro) do checkout, então "abrir o
 * carrinho" na prática pulava a revisão dos produtos e caía num formulário
 * — o cliente só revia os itens na Etapa 2 (Produto e arte), depois de já
 * ter preenchido o cadastro. Esta página mostra só os produtos (ver,
 * alterar quantidade, remover) e manda pro checkout (Etapa 1) só quando o
 * cliente de fato decide continuar.
 */
export default function CarrinhoPage() {
  const { slug } = useParams<{ slug: string }>()
  const router = useRouter()
  const supabase = createClient()
  const { items, updateQty, removeItem, total } = useCart(slug)
  const { favoriteIds } = useProductFavorites(slug)
  const cartCount = items.reduce((s, i) => s + i.quantity, 0)

  const { data: settings } = useQuery({
    queryKey: ['loja-carrinho-settings', slug],
    queryFn: async () => {
      const { data } = await (supabase.from('catalog_settings') as any)
        .select('logo_url, theme_color, theme_palette, companies(name)').eq('slug', slug).maybeSingle()
      return data ?? null
    },
  })
  const storeName = settings?.companies?.name ?? slug
  const palettes = resolvePalettes(settings ?? { theme_color: '#8B6C4F', theme_palette: null })

  return (
    <StoreThemeRoot palettes={palettes}>
      <div className="min-h-screen bg-[var(--store-bg)] text-[var(--store-text)]">
        <StoreHeader slug={slug} storeName={storeName} logoUrl={settings?.logo_url} cartCount={cartCount} favoriteCount={favoriteIds.length} />
        <div className="max-w-2xl mx-auto px-4 py-6">
          <Link href={`/loja/${slug}`} className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-[var(--store-primary)] mb-4">
            <ArrowLeft size={15} /> Continuar comprando
          </Link>

          <h1 className="text-lg font-bold mb-4 flex items-center gap-2" style={{ color: 'var(--store-text)' }}>
            <ShoppingBag size={18} /> Meu carrinho
          </h1>

          {items.length === 0 ? (
            <div className="flex flex-col items-center text-center gap-3 py-16">
              <p className="text-sm text-text-muted">Seu carrinho está vazio.</p>
              <Link
                href={`/loja/${slug}`}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold"
                style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}
              >
                Continuar comprando
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-3">
                {items.map(item => (
                  <div key={`${item.productId}:${item.variantId ?? ''}`} className="card p-4 flex items-center gap-3">
                    <div className="relative w-14 h-14 rounded-lg bg-surface dark:bg-white/5 overflow-hidden flex-shrink-0">
                      {item.photo && <Image src={item.photo} alt="" fill sizes="56px" className="object-cover" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--store-text)' }}>{item.name}</p>
                      {item.variantLabel && <p className="text-[11px] truncate" style={{ color: 'var(--store-text-secondary)' }}>{item.variantLabel}</p>}
                      <p className="text-xs" style={{ color: 'var(--store-text-secondary)' }}>{formatCurrency(item.price)}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => updateQty(item.productId, item.variantId, item.quantity - 1)} className="p-1.5 rounded hover:bg-[var(--store-surface)]" aria-label="Diminuir quantidade">
                        <Minus size={14} />
                      </button>
                      <span className="text-sm w-6 text-center" style={{ color: 'var(--store-text)' }}>{item.quantity}</span>
                      <button type="button" onClick={() => updateQty(item.productId, item.variantId, item.quantity + 1)} className="p-1.5 rounded hover:bg-[var(--store-surface)]" aria-label="Aumentar quantidade">
                        <Plus size={14} />
                      </button>
                    </div>
                    <button type="button" onClick={() => removeItem(item.productId, item.variantId)} className="p-1.5 hover:opacity-70 text-error" aria-label="Remover item">
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="card p-4 space-y-2">
                <div className="flex justify-between text-sm font-bold" style={{ color: 'var(--store-text)' }}>
                  <span>Subtotal</span><span>{formatCurrency(total)}</span>
                </div>
                <p className="text-[11px] text-text-muted">Frete e prazo são calculados na próxima etapa.</p>
              </div>

              <button
                type="button"
                onClick={() => router.push(`/loja/${slug}/checkout`)}
                className="w-full px-4 py-3 rounded-xl font-semibold text-center transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}
              >
                Continuar para o pedido
              </button>
            </div>
          )}
        </div>
      </div>
    </StoreThemeRoot>
  )
}
