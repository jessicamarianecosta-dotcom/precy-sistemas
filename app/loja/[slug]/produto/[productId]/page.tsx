'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { createClient } from '@/lib/supabase/client'
import { formatCurrency } from '@/lib/utils/format'
import { ArrowLeft, Clock, Store, Loader2, CheckCircle, X, ZoomIn, MessageCircle, Truck, ListChecks, Play, Download } from 'lucide-react'
import { useCart } from '@/lib/catalog/useCart'
import { OBSERVATION_MAX, cleanObservation } from '@/lib/catalog/observation'
import { useToast } from '@/components/ui/Toaster'
import { StoreFooter } from '@/components/catalog/storefront/StoreFooter'
import { StoreHeader } from '@/components/catalog/storefront/StoreHeader'
import { useProductFavorites } from '@/lib/catalog/useProductFavorites'
import { StoreThemeRoot } from '@/components/catalog/storefront/StoreThemeRoot'
import { resolvePalettes } from '@/lib/catalog/theme/palette'
import { ProductDescription } from '@/components/catalog/storefront/ProductDescription'
import { calcOptionsAdjustment } from '@/lib/produtos/variantPricing'
import { isCapaGroup, resolveDefaultImageId } from '@/lib/catalog/variationCombos'
import { CoverPickerModal } from '@/components/catalog/storefront/CoverPickerModal'
import type { StorefrontSettings } from '@/components/catalog/storefront/types'
import Link from 'next/link'
import Image from 'next/image'

interface ProductDetail {
  id: string; name: string; description: string | null; final_price: number
  catalog_starting_price: number | null; catalog_promo_price: number | null; catalog_photos: string[]
  catalog_lead_time_days: number | null; catalog_checkout_mode: 'buy' | 'quote' | null
  catalog_category_id: string | null
  finishings: string[] | null; finishing_type: string | null; technical_notes: string | null
  sample_file_url?: string | null; sample_file_name?: string | null
}
interface ProductImageRow { id: string; url: string; sort_order: number; media_type: 'image' | 'video'; is_primary: boolean; gallery_visible?: boolean }
interface OptionRow {
  id: string; group_id: string; value: string; sort_order: number
  price_adjustment_type?: 'fixed' | 'percent' | null
  price_adjustment_value?: number | null
  default_image_id?: string | null
}
interface GroupRow { id: string; name: string; sort_order: number; is_required: boolean; options: OptionRow[] }
interface VariantRow {
  id: string
  sku: string | null
  price: number | null
  stock_quantity: number | null
  lead_time_days: number | null
  image_id: string | null
  /** Posição = índice do grupo em `groups`; undefined = grupo opcional sem opção nesta combinação. Nunca compactar. */
  optionIds: (string | undefined)[]
}

const SETTINGS_COLUMNS = `
  company_id, slug, logo_url, banner_url, description, whatsapp, instagram,
  facebook, tiktok, youtube, pinterest, website, city, state, address,
  business_hours, theme_color, theme_palette, checkout_mode, companies(name)
`

function comboKey(optionIds: (string | undefined)[]) { return optionIds.join('|') }

export default function ProdutoLojaPage() {
  const { slug, productId } = useParams<{ slug: string; productId: string }>()
  const router = useRouter()
  const supabase = createClient()
  const { toast } = useToast()
  const { items: cartItems, addItem } = useCart(slug)
  const { favoriteIds } = useProductFavorites(slug)
  const cartCount = cartItems.reduce((s, i) => s + i.quantity, 0)
  const [activePhoto, setActivePhoto] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({})
  const [coverModalGroupId, setCoverModalGroupId] = useState<string | null>(null)
  const [showQuoteForm, setShowQuoteForm] = useState(false)
  const [quoteData, setQuoteData] = useState({ name: '', phone: '', message: '' })
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const touchStartX = useRef<number | null>(null)

  // Observação do cliente sobre ESTE produto — guardada por loja+produto, então
  // não se mistura com a de outro produto e continua preenchida ao voltar.
  const noteKey = `precy-catalogo-obs-${slug}-${productId}`
  const [note, setNote] = useState('')
  useEffect(() => {
    try { setNote(localStorage.getItem(noteKey) ?? '') } catch { setNote('') }
  }, [noteKey])
  function changeNote(value: string) {
    const next = value.slice(0, OBSERVATION_MAX)
    setNote(next)
    try {
      if (next) localStorage.setItem(noteKey, next)
      else localStorage.removeItem(noteKey)
    } catch { /* ignore */ }
  }

  const { data: settings, isLoading: loadingSettings } = useQuery<(StorefrontSettings & { checkout_mode: 'buy' | 'quote'; companies: { name: string } | null }) | null>({
    // Chave própria (NÃO 'loja-settings', usada por app/loja/[slug]/page.tsx):
    // aquela página busca um conjunto de colunas menor, sem `checkout_mode`.
    // Com a mesma chave, navegar da loja para o produto reaproveitava esse
    // cache incompleto (checkout_mode undefined) até o usuário atualizar a
    // página manualmente — o botão caía sempre em "Solicitar orçamento"
    // mesmo com a loja configurada em modo "buy".
    queryKey: ['loja-product-page-settings', slug],
    queryFn: async () => {
      // Antes isto engolia qualquer erro (sempre devolvia `data ?? null`, nunca
      // olhava `error`) — uma falha de rede silenciosa fazia `settings` ficar
      // null pra sempre, sem nenhum log, e o checkout caía permanentemente no
      // modo 'quote' (fallback de `mode` abaixo) mesmo com a loja configurada
      // como 'buy'. Agora propaga o erro pro React Query (fica visível no
      // console do navegador e habilita retry automático).
      const { data, error } = await (supabase.from('catalog_settings') as any).select(SETTINGS_COLUMNS).eq('slug', slug).maybeSingle()
      if (error) throw error
      return data ?? null
    },
  })

  const { data: product, isLoading } = useQuery<ProductDetail | null>({
    queryKey: ['loja-product', productId],
    queryFn: async () => {
      const { data, error } = await (supabase.from('products') as any)
        .select('id, name, description, final_price, catalog_starting_price, catalog_promo_price, catalog_photos, catalog_lead_time_days, catalog_checkout_mode, catalog_category_id, finishings, finishing_type, technical_notes, sample_file_url, sample_file_name')
        .eq('id', productId).eq('is_published_catalog', true).maybeSingle()
      if (error) throw error
      return data ?? null
    },
  })

  const { data: imageRows } = useQuery<ProductImageRow[]>({
    queryKey: ['loja-product-images', productId],
    queryFn: async () => {
      const { data } = await (supabase.from('product_images') as any)
        .select('id, url, sort_order, media_type, is_primary, gallery_visible').eq('product_id', productId).order('sort_order')
      return data ?? []
    },
  })

  const { data: groupRows } = useQuery<GroupRow[]>({
    queryKey: ['loja-product-groups', productId],
    queryFn: async () => {
      const { data } = await (supabase.from('product_variation_groups') as any)
        .select('id, name, sort_order, is_required, product_variation_options(id, group_id, value, sort_order, price_adjustment_type, price_adjustment_value, default_image_id)')
        .eq('product_id', productId)
        .order('sort_order')
        .order('sort_order', { foreignTable: 'product_variation_options' })
      return (data ?? []).map((g: any) => ({
        id: g.id, name: g.name, sort_order: g.sort_order, is_required: g.is_required ?? true,
        options: g.product_variation_options ?? [],
      }))
    },
  })

  const { data: variantRows } = useQuery<VariantRow[]>({
    queryKey: ['loja-product-variants', productId],
    queryFn: async () => {
      const { data } = await (supabase.from('product_variants') as any)
        .select('id, sku, price, stock_quantity, lead_time_days, image_id, sort_order, product_variant_option_values(option_id, group_id)')
        .eq('product_id', productId).eq('is_active', true).order('sort_order')
      return (data ?? []).map((v: any) => ({
        id: v.id, sku: v.sku, price: v.price, stock_quantity: v.stock_quantity,
        lead_time_days: v.lead_time_days, image_id: v.image_id,
        optionIds: (v.product_variant_option_values ?? []).map((ov: any) => ({ group_id: ov.group_id, option_id: ov.option_id })),
      }))
    },
  })

  // Regras de dependência (ex: "Triplex/Offset" só existe em 300g) — usadas
  // pra desabilitar, em vez de deixar clicar e falhar, as opções que
  // levariam a uma combinação que não existe de verdade.
  const { data: depRows } = useQuery<{ option_id: string; depends_on_option_id: string }[]>({
    queryKey: ['loja-product-variation-deps', productId],
    queryFn: async () => {
      const { data } = await (supabase.from('product_variation_dependencies') as any)
        .select('option_id, depends_on_option_id').eq('product_id', productId)
      return data ?? []
    },
  })

  const groups = useMemo(() => groupRows ?? [], [groupRows])
  // Vídeo nunca entra na lista de fotos — é um item de galeria separado,
  // sempre exibido por último, com player próprio. Imagens enviadas direto
  // para uma opção de variação (ex: cada capa de um grupo "Capa") têm
  // gallery_visible = false — não aparecem no carrossel principal, só são
  // usadas para resolver a foto da combinação/capa selecionada (via
  // imageById, que usa a lista completa, sem este filtro).
  const images = useMemo(
    () => (imageRows ?? [])
      .filter(i => i.media_type !== 'video' && i.gallery_visible !== false)
      .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0) || a.sort_order - b.sort_order),
    [imageRows]
  )
  const videoRow = (imageRows ?? []).find(i => i.media_type === 'video') ?? null
  const imageById = useMemo(() => new Map((imageRows ?? []).map(i => [i.id, i])), [imageRows])

  const parentsByOption = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const d of depRows ?? []) {
      if (!map.has(d.option_id)) map.set(d.option_id, new Set())
      map.get(d.option_id)!.add(d.depends_on_option_id)
    }
    return map
  }, [depRows])

  // Normaliza optionIds na ordem dos grupos (necessário porque a query retorna pares group_id/option_id soltos)
  const variantsNormalized = useMemo<VariantRow[]>(() => {
    return (variantRows ?? []).map((v: any) => {
      const byGroup = new Map<string, string>((v.optionIds ?? []).map((ov: any) => [ov.group_id, ov.option_id]))
      return { ...v, optionIds: groups.map(g => byGroup.get(g.id)) }
    })
  }, [variantRows, groups])

  function isAllowedGiven(optionId: string, selection: Record<string, string>): boolean {
    const parents = parentsByOption.get(optionId)
    if (!parents || parents.size === 0) return true
    const chosen = Object.values(selection)
    return [...parents].some(p => chosen.includes(p))
  }

  /**
   * Checagem "fina" (por combinação real) além da checagem por regra de
   * dependência acima: uma opção com regra cadastrada (ex: "950 un." só
   * depende de "Oferta Especial") também precisa corresponder a uma
   * combinação que exista de verdade para TODOS os grupos já decididos — não
   * só o grupo-pai declarado na regra. Sem isso, "950 un." ficaria
   * clicável em qualquer Medida dentro de "Oferta Especial" (a regra só
   * sabe de Modalidade), em vez de só na Medida com que foi cadastrada.
   * Só se aplica a opções que já têm alguma regra (`parentsByOption`) — um
   * produto sem nenhuma regra configurada mantém o comportamento cartesiano
   * de sempre (nenhuma mudança de comportamento pra quem não usa dependências).
   */
  function matchesExistingVariant(groupIdx: number, optionId: string, selection: Record<string, string>): boolean {
    return variantsNormalized.some(v => {
      if (v.optionIds[groupIdx] !== optionId) return false
      return groups.every((g, k) => {
        if (k === groupIdx) return true
        const sel = selection[g.id]
        if (sel === undefined) return true // grupo ainda sem seleção decidida — não restringe
        if (sel === '') return v.optionIds[k] == null // grupo opcional deliberadamente sem opção
        return v.optionIds[k] === sel
      })
    })
  }

  /** Combina as duas checagens acima contra uma seleção qualquer (estado atual ou parcial, dentro de computeSelection). */
  function isOptionAllowedInSelection(groupIdx: number, optionId: string, selection: Record<string, string>): boolean {
    if (!isAllowedGiven(optionId, selection)) return false
    if (!parentsByOption.has(optionId)) return true
    return matchesExistingVariant(groupIdx, optionId, selection)
  }

  function isOptionAllowed(groupIdx: number, optionId: string): boolean {
    return isOptionAllowedInSelection(groupIdx, optionId, selectedOptions)
  }

  /**
   * Recalcula a seleção grupo a grupo (na ordem de sort_order): mantém a
   * escolha de `base` para um grupo só se ela ainda for válida dado o que já
   * foi processado; senão troca pela primeira opção permitida. Usado tanto
   * na seleção automática inicial quanto ao clicar numa opção — nesse caso,
   * se ela invalidar a opção já escolhida de um grupo seguinte (ex: trocar
   * o Papel para "Triplex/Offset" quando a Gramatura escolhida era 180g),
   * o grupo seguinte é reajustado automaticamente em vez de ficar num estado
   * de combinação inexistente.
   */
  function computeSelection(base: Record<string, string>): Record<string, string> {
    const next: Record<string, string> = {}
    groups.forEach((g, idx) => {
      // '' = grupo opcional desmarcado de propósito (ver pills abaixo) — ao
      // contrário de "ainda não escolhido" (chave ausente), não deve ser
      // reatribuído automaticamente à primeira opção. Preserva a marcação
      // (em vez de simplesmente omitir a chave) pra não ser desfeita no
      // próximo recálculo (useEffect abaixo, que roda de novo a cada render).
      if (g.is_required === false && base[g.id] === '') { next[g.id] = ''; return }
      const current = g.options.find(o => o.id === base[g.id])
      if (current && isOptionAllowedInSelection(idx, current.id, next)) {
        // Mantém a escolha atual (inclusive de um grupo opcional já marcado
        // pelo cliente), enquanto ela continuar válida.
        next[g.id] = current.id
      } else if (g.is_required === false) {
        // Grupo opcional sem seleção válida: fica assim por padrão (o cliente
        // precisa clicar pra marcar) — nunca escolhido automaticamente, ao
        // contrário dos grupos obrigatórios logo abaixo. Cobre tanto o
        // carregamento inicial quanto um clique que desmarcou a opção.
        next[g.id] = ''
      } else {
        const firstAllowed = g.options.find(o => isOptionAllowedInSelection(idx, o.id, next))
        if (firstAllowed) next[g.id] = firstAllowed.id
      }
    })
    return next
  }

  // Seleciona a primeira opção válida de cada grupo automaticamente
  // (comportamento padrão de e-commerce) e corrige qualquer seleção que as
  // regras de dependência tenham invalidado.
  useEffect(() => {
    if (groups.length === 0) return
    setSelectedOptions(prev => {
      const next = computeSelection(prev)
      const same = groups.every(g => next[g.id] === prev[g.id]) && Object.keys(prev).length === Object.keys(next).length
      return same ? prev : next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, parentsByOption])

  const selectedVariant = useMemo(() => {
    if (groups.length === 0) return null
    // Só bloqueia por falta de seleção em grupo obrigatório — grupo opcional
    // sem opção (selectedOptions[g.id] === '' ou ausente) é uma combinação
    // válida, desde que exista cadastrada (ver nota em comboKey).
    if (groups.some(g => g.is_required !== false && !selectedOptions[g.id])) return null
    const key = comboKey(groups.map(g => selectedOptions[g.id]))
    return variantsNormalized.find(v => comboKey(v.optionIds) === key) ?? null
  }, [groups, selectedOptions, variantsNormalized])

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setLightboxOpen(false) }
    if (lightboxOpen) document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [lightboxOpen])

  // Espera settings também, não só product — senão `mode` abaixo é calculado
  // com settings ainda undefined e o botão pisca "Solicitar orçamento" antes
  // de corrigir para "Comprar" assim que a config da loja chega.
  if (isLoading || loadingSettings) return <div className="min-h-screen flex items-center justify-center text-text-muted">Carregando…</div>
  if (!product) return <div className="min-h-screen flex items-center justify-center text-text-muted">Produto não encontrado.</div>

  const price = product.catalog_starting_price ?? product.final_price
  const hasPromo = product.catalog_promo_price != null && product.catalog_promo_price < price
  const baseEffectivePrice = hasPromo ? product.catalog_promo_price! : price
  const basePriceBeforeAdjustment = selectedVariant?.price ?? baseEffectivePrice
  // Acréscimo das opções selecionadas (ex: "Personalizar +10%") — calculado em
  // tempo real sobre o preço-base acima, nunca congelado em product_variants.price.
  const selectedOptionRecords = groups.map(g => g.options.find(o => o.id === selectedOptions[g.id]))
  const priceAdjustment = calcOptionsAdjustment(basePriceBeforeAdjustment, selectedOptionRecords)
  const effectivePrice = priceAdjustment.finalPrice
  const variantHasPromo = selectedVariant?.price == null && hasPromo

  const photos = images.length ? images.map(i => i.url) : (product.catalog_photos?.length ? product.catalog_photos : [])
  // Imagem da combinação selecionada: usa a imagem gravada na própria
  // combinação (product_variants.image_id) quando ela existe — mas a
  // maioria dos produtos (como este) nunca teve combinações geradas (zero
  // linhas em product_variants), então antes disso a foto principal NUNCA
  // trocava, por mais opções com imagem própria (ex: "Modelo" 1 a 5) que o
  // produto tivesse. Agora, sem combinação, cai pro default_image_id de cada
  // opção selecionada (resolveDefaultImageId já resolve prioridade: grupo
  // mais à frente na tela, ex. "Capa", vence sobre um mais genérico, ex.
  // "Modelo" — mesma regra já usada ao gerar combinações no admin).
  const selectedOptionImageId = resolveDefaultImageId(groups, groups.map(g => selectedOptions[g.id]))
  const variantImage = selectedVariant?.image_id
    ? imageById.get(selectedVariant.image_id)?.url ?? null
    : selectedOptionImageId
    ? imageById.get(selectedOptionImageId)?.url ?? null
    : null
  const displayPhotos = variantImage ? [variantImage, ...photos.filter(p => p !== variantImage)] : photos

  // Galeria exibida: fotos + (quando houver) o vídeo como último item —
  // nunca entra no lightbox de zoom nem é reordenado pela seleção de variação.
  type GalleryItem = { type: 'image'; url: string } | { type: 'video'; url: string }
  const galleryItems: GalleryItem[] = [
    ...displayPhotos.map(url => ({ type: 'image' as const, url })),
    ...(videoRow ? [{ type: 'video' as const, url: videoRow.url }] : []),
  ]

  const effectiveStock = selectedVariant?.stock_quantity ?? null
  const isSoldOut = effectiveStock != null && effectiveStock <= 0
  const needsSelection = groups.length > 0 && !selectedVariant
  const effectiveLeadTime = selectedVariant?.lead_time_days ?? product.catalog_lead_time_days

  const mode = product.catalog_checkout_mode ?? settings?.checkout_mode ?? 'quote'
  const storeName = settings?.companies?.name ?? slug
  const palettes = resolvePalettes(settings ?? { theme_color: '#8B6C4F', theme_palette: null })

  const variantLabel = groups.length > 0 && selectedVariant
    ? groups
        .filter(g => !!selectedOptions[g.id])
        .map(g => `${g.name}: ${g.options.find(o => o.id === selectedOptions[g.id])?.value ?? ''}`)
        .join(' · ')
    : null

  function goToPhoto(delta: number) {
    setActivePhoto(prev => {
      const len = galleryItems.length
      if (len === 0) return prev
      return (prev + delta + len) % len
    })
  }

  function onTouchStart(e: React.TouchEvent) { touchStartX.current = e.touches[0].clientX }
  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current == null) return
    const delta = e.changedTouches[0].clientX - touchStartX.current
    if (Math.abs(delta) > 40) goToPhoto(delta < 0 ? 1 : -1)
    touchStartX.current = null
  }

  async function submitQuote(e: React.FormEvent) {
    e.preventDefault()
    setSending(true)
    try {
      const res = await fetch('/api/loja/orcamento', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, productId, variantId: selectedVariant?.id ?? null, variantLabel, customer: quoteData, observation: cleanObservation(note) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Erro ao enviar solicitação')
      changeNote('')
      setSent(true)
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <StoreThemeRoot palettes={palettes}>
    <div className="min-h-screen bg-[var(--store-bg)] text-[var(--store-text)]">
      <StoreHeader slug={slug} storeName={storeName} logoUrl={settings?.logo_url} cartCount={cartCount} favoriteCount={favoriteIds.length} />
      <div className="max-w-4xl mx-auto px-4 py-6">
        <Link href={`/loja/${slug}`} className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-[var(--store-primary)] mb-4">
          <ArrowLeft size={15} /> Voltar à loja
        </Link>

        <div className="grid sm:grid-cols-2 gap-6">
          <div>
            {/* Desktop/tablet: item grande + miniaturas ao lado */}
            <div className="hidden sm:block">
              <div className="relative w-full aspect-square rounded-2xl bg-surface dark:bg-white/5 overflow-hidden flex items-center justify-center mb-2 group">
                {galleryItems[activePhoto] ? (
                  galleryItems[activePhoto].type === 'video' ? (
                    <video
                      key={galleryItems[activePhoto].url}
                      src={galleryItems[activePhoto].url}
                      controls
                      preload="metadata"
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <button type="button" onClick={() => setLightboxOpen(true)} className="w-full h-full">
                      <motion.img
                        key={galleryItems[activePhoto].url}
                        src={galleryItems[activePhoto].url}
                        alt={product.name}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.2 }}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-black/50 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                        <ZoomIn size={14} />
                      </span>
                    </button>
                  )
                ) : <Store size={40} className="text-text-muted" />}
              </div>
              {galleryItems.length > 1 && (
                <div className="flex gap-2">
                  {galleryItems.map((item, i) => (
                    <button key={item.url + i} onClick={() => setActivePhoto(i)} className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 transition-colors bg-black ${activePhoto === i ? 'border-[var(--store-primary)]' : 'border-transparent'}`}>
                      {item.type === 'video' ? (
                        <span className="absolute inset-0 flex items-center justify-center">
                          <Play size={18} className="text-white" fill="white" />
                        </span>
                      ) : (
                        <Image src={item.url} alt="" fill sizes="56px" className="object-cover" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Mobile: slider com swipe + dots */}
            <div className="sm:hidden">
              <div
                className="relative w-full aspect-square rounded-2xl bg-surface dark:bg-white/5 overflow-hidden flex items-center justify-center mb-2"
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
                onClick={() => galleryItems[activePhoto]?.type === 'image' && setLightboxOpen(true)}
              >
                {galleryItems[activePhoto] ? (
                  galleryItems[activePhoto].type === 'video' ? (
                    <video
                      key={galleryItems[activePhoto].url}
                      src={galleryItems[activePhoto].url}
                      controls
                      preload="metadata"
                      className="w-full h-full object-contain bg-black"
                      onClick={e => e.stopPropagation()}
                    />
                  ) : (
                    <AnimatePresence mode="wait">
                      <motion.img
                        key={galleryItems[activePhoto].url}
                        src={galleryItems[activePhoto].url}
                        alt={product.name}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="w-full h-full object-cover"
                      />
                    </AnimatePresence>
                  )
                ) : <Store size={40} className="text-text-muted" />}
              </div>
              {galleryItems.length > 1 && (
                <div className="flex items-center justify-center gap-1.5">
                  {galleryItems.map((_, i) => (
                    <span key={i} className={`w-1.5 h-1.5 rounded-full transition-colors ${activePhoto === i ? 'bg-[var(--store-primary)]' : 'bg-border dark:bg-border-dark'}`} />
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <h1 className="text-xl font-bold text-text-primary dark:text-stone-100 mb-2">{product.name}</h1>
            {variantHasPromo ? (
              <div className="flex items-baseline gap-2 mb-3">
                <p className="text-2xl font-bold text-error">{formatCurrency(effectivePrice)}</p>
                <p className="text-base text-text-muted line-through">{formatCurrency(price)}</p>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-error text-white">Promoção</span>
              </div>
            ) : (
              <p className="text-2xl font-bold text-[var(--store-primary)] mb-3">{formatCurrency(effectivePrice)}</p>
            )}

            {effectiveLeadTime && (
              <p className="flex items-center gap-1.5 text-sm text-text-secondary dark:text-stone-400 mb-3">
                <Clock size={14} /> Prazo estimado: {effectiveLeadTime} dia(s)
              </p>
            )}
            {groups.length > 0 && (
              <div className="space-y-3 mb-5">
                {groups.map((g, groupIdx) => {
                  if (isCapaGroup(g.name)) {
                    const selectedOpt = g.options.find(o => o.id === selectedOptions[g.id])
                    const selectedImageUrl = selectedOpt?.default_image_id ? imageById.get(selectedOpt.default_image_id)?.url ?? null : null
                    return (
                      <div key={g.id}>
                        <p className="text-xs font-semibold text-text-primary dark:text-stone-100 mb-1.5">Escolha sua {g.name.toLowerCase()}</p>
                        {selectedOpt ? (
                          <div className="flex items-center gap-3">
                            {selectedImageUrl && (
                              <div className="w-12 h-12 rounded-xl overflow-hidden flex-shrink-0 border border-border dark:border-border-dark">
                                <img src={selectedImageUrl} alt="" className="w-full h-full object-cover" />
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-text-primary dark:text-stone-100 truncate">
                                {g.name} selecionada: {selectedOpt.value}
                              </p>
                              <button
                                type="button"
                                onClick={() => setCoverModalGroupId(g.id)}
                                className="text-xs font-semibold underline underline-offset-2"
                                style={{ color: 'var(--store-primary)' }}
                              >
                                Alterar {g.name.toLowerCase()}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setCoverModalGroupId(g.id)}
                            className="px-4 py-2 rounded-xl text-sm font-semibold border-2 transition-colors hover:opacity-90"
                            style={{ borderColor: 'var(--store-primary)', color: 'var(--store-primary)' }}
                          >
                            Selecionar {g.name.toLowerCase()}
                          </button>
                        )}
                      </div>
                    )
                  }
                  return (
                    <div key={g.id}>
                      <p className="text-xs font-semibold text-text-primary dark:text-stone-100 mb-1.5">
                        {g.name} {g.is_required === false && <span className="font-normal text-text-muted">(opcional)</span>}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {g.options.map(opt => {
                          const active = selectedOptions[g.id] === opt.id
                          const allowed = isOptionAllowed(groupIdx, opt.id)
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!allowed}
                              title={!allowed ? 'Combinação indisponível' : g.is_required === false && active ? 'Clique para remover' : undefined}
                              onClick={() => setSelectedOptions(prev => {
                                const willDeselect = g.is_required === false && active
                                return computeSelection({ ...prev, [g.id]: willDeselect ? '' : opt.id })
                              })}
                              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                                !allowed
                                  ? 'bg-surface dark:bg-white/5 text-text-muted/40 dark:text-stone-600 border-border dark:border-border-dark cursor-not-allowed opacity-50'
                                  : active
                                  ? 'text-[var(--store-button-text)] border-[var(--store-primary)] bg-[var(--store-primary)]'
                                  : 'bg-surface dark:bg-white/5 text-text-secondary dark:text-stone-400 border-border dark:border-border-dark hover:border-[var(--store-primary)]'
                              }`}
                            >
                              {opt.value}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
                {selectedVariant?.sku && (
                  <p className="text-[11px] text-text-muted">SKU: {selectedVariant.sku}</p>
                )}
                {effectiveStock != null && !isSoldOut && (
                  <p className="text-[11px] text-text-muted">{effectiveStock} em estoque</p>
                )}
              </div>
            )}

            <div className="mb-5">
              <label htmlFor="loja-observacoes" className="block text-xs font-semibold text-text-primary dark:text-stone-100 mb-1.5">
                Observações
              </label>
              <textarea
                id="loja-observacoes"
                className="input"
                rows={3}
                maxLength={OBSERVATION_MAX}
                placeholder="Digite aqui alguma observação sobre este produto..."
                value={note}
                onChange={e => changeNote(e.target.value)}
              />
              <p className="text-[11px] text-text-muted mt-1 text-right">{note.length}/{OBSERVATION_MAX}</p>
            </div>

            {mode === 'buy' ? (
              <div className="space-y-2">
                <button
                  disabled={needsSelection || isSoldOut}
                  onClick={() => {
                    addItem({
                      productId: product.id,
                      variantId: selectedVariant?.id ?? null,
                      variantLabel,
                      variantSku: selectedVariant?.sku ?? null,
                      name: product.name,
                      price: effectivePrice,
                      quantity: 1,
                      photo: displayPhotos[0] ?? null,
                      notes: cleanObservation(note),
                    })
                    toast('success', 'Adicionado ao carrinho!')
                    router.push(`/loja/${slug}/checkout`)
                  }}
                  className="w-full disabled:opacity-50 disabled:cursor-not-allowed px-4 py-3 rounded-xl font-semibold text-center transition-opacity hover:opacity-90" style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}
                >
                  {isSoldOut ? 'Esgotado' : needsSelection ? 'Selecione as opções' : 'Comprar'}
                </button>
                {settings?.whatsapp && !isSoldOut && (
                  <button
                    type="button"
                    disabled={needsSelection}
                    onClick={() => {
                      const lines = [
                        `Olá! Tenho interesse neste produto da loja ${storeName}:`,
                        '',
                        `${product.name}${variantLabel ? ` (${variantLabel})` : ''}`,
                        `Valor: ${formatCurrency(effectivePrice)}`,
                        cleanObservation(note) ? `Observação: ${cleanObservation(note)}` : null,
                        '',
                        'Podem me ajudar a finalizar a compra?',
                      ].filter(Boolean)
                      window.open(`https://wa.me/${settings.whatsapp!.replace(/\D/g, '')}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noreferrer')
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold border-2 border-[#25D366] text-[#25D366] hover:bg-[#25D366]/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <MessageCircle size={16} /> Comprar pelo WhatsApp
                  </button>
                )}
              </div>
            ) : sent ? (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-success-light text-success-dark text-sm">
                <CheckCircle size={16} /> Solicitação enviada! Em breve entraremos em contato.
              </div>
            ) : showQuoteForm ? (
              <form onSubmit={submitQuote} className="space-y-2.5">
                <input required className="input" placeholder="Seu nome" value={quoteData.name} onChange={e => setQuoteData({ ...quoteData, name: e.target.value })} />
                <input required className="input" placeholder="Telefone / WhatsApp" value={quoteData.phone} onChange={e => setQuoteData({ ...quoteData, phone: e.target.value })} />
                <textarea className="input" rows={3} placeholder="Detalhes do que você precisa (opcional)" value={quoteData.message} onChange={e => setQuoteData({ ...quoteData, message: e.target.value })} />
                <button type="submit" disabled={sending} className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold disabled:opacity-50 transition-opacity hover:opacity-90" style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}>
                  {sending && <Loader2 size={15} className="animate-spin" />}
                  Enviar solicitação
                </button>
              </form>
            ) : (
              <button disabled={needsSelection} onClick={() => setShowQuoteForm(true)} className="w-full disabled:opacity-50 disabled:cursor-not-allowed px-4 py-3 rounded-xl font-semibold text-center transition-opacity hover:opacity-90" style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}>
                {needsSelection ? 'Selecione as opções' : 'Solicitar orçamento'}
              </button>
            )}

            {product.sample_file_url && (
              <a
                href={product.sample_file_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold border-2 transition-opacity hover:opacity-80"
                style={{ borderColor: 'var(--store-primary)', color: 'var(--store-primary)' }}
              >
                <Download size={16} /> Baixar página de teste
              </a>
            )}
          </div>
        </div>

        <ProductDetailsSection product={product} effectiveLeadTime={effectiveLeadTime} />
      </div>

      <AnimatePresence>
        {lightboxOpen && galleryItems[activePhoto]?.type === 'image' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
            onClick={() => setLightboxOpen(false)}
          >
            <button onClick={() => setLightboxOpen(false)} className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20">
              <X size={18} />
            </button>
            <motion.img
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ duration: 0.2 }}
              src={galleryItems[activePhoto].url}
              alt={product.name}
              className="max-w-full max-h-full object-contain rounded-lg"
              onClick={e => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {settings && <StoreFooter settings={settings as any} storeName={storeName} />}

      {coverModalGroupId && (() => {
        const groupIdx = groups.findIndex(g => g.id === coverModalGroupId)
        const group = groupIdx !== -1 ? groups[groupIdx] : undefined
        if (!group) return null
        return (
          <CoverPickerModal
            title={`Escolha sua ${group.name.toLowerCase()}`}
            options={group.options.map(opt => ({
              id: opt.id,
              value: opt.value,
              imageUrl: opt.default_image_id ? imageById.get(opt.default_image_id)?.url ?? null : null,
              allowed: isOptionAllowed(groupIdx, opt.id),
            }))}
            selectedId={selectedOptions[group.id] ?? null}
            onSelect={optionId => {
              setSelectedOptions(prev => computeSelection({ ...prev, [group.id]: optionId }))
              setCoverModalGroupId(null)
            }}
            onClose={() => setCoverModalGroupId(null)}
          />
        )
      })()}
    </div>
    </StoreThemeRoot>
  )
}

type DetailTabId = 'description' | 'specs' | 'delivery'

/**
 * Descrição completa abaixo da área de compra — em blocos/abas, só com o que
 * o produto de fato tem cadastrado (description, finishings/finishing_type/
 * technical_notes já existentes no cadastro, prazo). Nenhum campo novo foi
 * criado; nenhuma característica é inventada aqui.
 */
function ProductDetailsSection({ product, effectiveLeadTime }: { product: ProductDetail; effectiveLeadTime: number | null }) {
  const [tab, setTab] = useState<DetailTabId | null>(null)

  const hasSpecs = (product.finishings && product.finishings.length > 0) || !!product.finishing_type || !!product.technical_notes
  const tabs: { id: DetailTabId; label: string; icon: React.ElementType }[] = [
    ...(product.description ? [{ id: 'description' as const, label: 'Descrição', icon: Store }] : []),
    ...(hasSpecs ? [{ id: 'specs' as const, label: 'Características', icon: ListChecks }] : []),
    ...(effectiveLeadTime ? [{ id: 'delivery' as const, label: 'Entrega e prazo', icon: Truck }] : []),
  ]

  const activeTab = tab && tabs.some(t => t.id === tab) ? tab : tabs[0]?.id

  if (tabs.length === 0) return null

  return (
    <div className="mt-8 border-t border-border dark:border-border-dark pt-6">
      <div className="flex gap-1 mb-4 overflow-x-auto no-scrollbar">
        {tabs.map(t => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium transition-colors ${
                activeTab === t.id
                  ? 'text-[var(--store-button-text)] bg-[var(--store-primary)]'
                  : 'bg-surface dark:bg-white/5 text-text-secondary dark:text-stone-400 hover:text-[var(--store-primary)]'
              }`}
            >
              <Icon size={14} /> {t.label}
            </button>
          )
        })}
      </div>

      {activeTab === 'description' && product.description && <ProductDescription text={product.description} />}

      {activeTab === 'specs' && (
        <div className="space-y-3 text-sm text-text-secondary dark:text-stone-300">
          {product.finishing_type && (
            <p><span className="font-semibold text-text-primary dark:text-stone-100">Acabamento: </span>{product.finishing_type}</p>
          )}
          {product.finishings && product.finishings.length > 0 && (
            <ul className="list-disc list-inside space-y-0.5">
              {product.finishings.map((f, i) => <li key={i}>{f}</li>)}
            </ul>
          )}
          {product.technical_notes && (
            <p className="whitespace-pre-line">{product.technical_notes}</p>
          )}
        </div>
      )}

      {activeTab === 'delivery' && effectiveLeadTime && (
        <p className="text-sm text-text-secondary dark:text-stone-300 flex items-center gap-2">
          <Clock size={14} /> Prazo estimado de produção: {effectiveLeadTime} dia(s) útil(eis)
        </p>
      )}
    </div>
  )
}
