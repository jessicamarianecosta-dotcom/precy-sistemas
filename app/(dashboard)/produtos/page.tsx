'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Header } from '@/components/layout/Header'
import { SkeletonTable } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useToast } from '@/components/ui/Toaster'
import { useCompanyId } from '@/hooks/useCompanyId'
import {
  Package, Plus, Search, Edit2, Trash2, X, Loader2,
  Copy, ExternalLink, DollarSign, Clock, Layers,
  TrendingUp, ChevronRight, Tag, Zap, Ruler, FileText,
  Images, SlidersHorizontal, Save, AlertCircle, Upload,
  Globe, Check, Store, Settings, Tags, CreditCard, Link2,
} from 'lucide-react'
import { ProductGalleryUpload } from '@/components/catalog/ProductGalleryUpload'
import { DigitalFilesManager } from '@/components/catalog/DigitalFilesManager'
import { SampleFileManager } from '@/components/catalog/SampleFileManager'
import { CheckoutLinkManager } from '@/components/catalog/CheckoutLinkManager'
import { VariationsEditor, type VariationsEditorHandle } from '@/components/catalog/VariationsEditor'
import { ImportCatalogModal } from '@/components/catalog/ImportCatalogModal'
import { ImportProductsCsvModal } from '@/components/catalog/ImportProductsCsvModal'
import { isCatalogImportAdmin } from '@/lib/catalog/importAccess'
import { calculateAreaM2, formatAreaM2, formatDimDisplay, getDimBlock } from '@/lib/utils/dimensions'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import React, { useEffect, useRef, useState } from 'react'
import { clsx } from 'clsx'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CategorySelect } from '@/components/ui/CategorySelect'
import { formatCurrency } from '@/lib/utils/format'
import { useSubscription } from '@/hooks/useSubscription'
import { canAccessCatalog } from '@/lib/catalog/betaAccess'
import { deleteProduct, duplicateProduct } from '@/lib/produtos/actions'

/* ─── Types ─── */
type FinishingCalcType = 'fixed' | 'percent' | 'per_m2' | 'per_unit' | 'per_meter'
interface FinishingItem {
  id: string
  name: string
  calc_type: FinishingCalcType
  value: number
  quantity?: number
  subtotal?: number
}

const CALC_TYPE_LABELS: Record<FinishingCalcType, string> = {
  fixed:     'Valor fixo',
  percent:   'Percentual',
  per_m2:    'Por m²',
  per_meter: 'Por metro linear',
  per_unit:  'Por unidade',
}

function computeFinishingSubtotal(item: FinishingItem, area: number, materialCost: number): number {
  switch (item.calc_type) {
    case 'fixed':    return item.value
    case 'percent':  return materialCost * item.value / 100
    case 'per_m2':   return area * item.value
    case 'per_unit':
    case 'per_meter': return (item.quantity ?? 1) * item.value
    default:         return item.value
  }
}

interface Product {
  id:                    string
  company_id:            string
  name:                  string
  description?:          string | null
  category:              string
  unit:                  string
  product_type?:         string | null
  production_time_hours: number
  material_cost:         number
  labor_cost?:           number
  extra_cost?:           number
  total_cost?:           number
  purchase_cost?:        number
  markup_percentage:     number
  final_price:           number
  is_active:             boolean
  created_at:            string
  // Especificações técnicas
  width?:            number | null
  height?:           number | null
  area?:             number | null
  measurement_unit?: string | null
  finishings?:       string[] | null
  finishing_items?:  FinishingItem[] | null
  finishing_type?:   string | null
  technical_notes?:  string | null
  // Catálogo Online
  is_published_catalog?:   boolean | null
  catalog_requires_customization?: boolean | null
  catalog_category_id?:    string | null
  catalog_lead_time_days?: number | null
  catalog_starting_price?: number | null
  catalog_promo_price?:    number | null
  // Peso/dimensões de embalagem — usados na cotação de frete (SuperFrete)
  weight_kg?: number | null
  length_cm?: number | null
  width_cm?:  number | null
  height_cm?: number | null
  package_format?: 'box' | 'tube' | 'envelope' | null
  // Loja Digital — NÃO confundir com `product_type` acima (natureza de
  // custo: produced/service/resale/meter_product). Este é o tipo de
  // ENTREGA (físico/digital/híbrido).
  delivery_type?: 'fisico' | 'digital' | 'hibrido' | null
  digital_license_note?: string | null
}

interface ProductMaterial {
  id:            string
  inventory_id?: string | null
  material_name: string
  quantity:      number
  unit:          string
  unit_cost:     number
  subtotal:      number
}

// Números opcionais/nulos (campos do Catálogo Online): '', null e undefined viram
// undefined (coluna não é tocada no update), nunca 0 — z.coerce.number() sozinho
// converteria null/'' em 0 e sobrescreveria silenciosamente o valor salvo.
const optionalNumber = z.preprocess(
  v => (v === '' || v === null || v === undefined ? undefined : Number(v)),
  z.number().optional()
)

// catalog_promo_price é diferente: esta tela PRECISA conseguir apagar um
// preço promocional já salvo (botão "Remover promoção"), então null aqui
// tem que chegar como null no payload — ao contrário de optionalNumber
// acima (usado por campos que só são sobrescritos quando preenchidos,
// nunca apagados por este formulário). '' e undefined continuam virando
// undefined (campo nunca tocado nesta sessão — ex: criação de produto novo).
const clearableNumber = z.preprocess(
  v => (v === '' || v === undefined ? undefined : v === null ? null : Number(v)),
  z.number().nullable().optional()
)

/* ─── Schema (form de criação/edição básica) ─── */
const schema = z.object({
  name:                  z.string().min(2, 'Nome obrigatório'),
  description:           z.string().optional(),
  category:              z.string().min(1, 'Categoria obrigatória'),
  unit:                  z.string().default('un'),
  production_time_hours: z.coerce.number().min(0),
  material_cost:         z.coerce.number().min(0),
  markup_percentage:     z.coerce.number().min(0),
  final_price:           z.coerce.number().min(0),
  // Campos do Catálogo Online são OPCIONAIS e vêm como null do banco ao editar
  // (openEdit faz setValue com o valor salvo). z.string().optional() rejeitava
  // null e a validação falhava em silêncio quando o produto não estava
  // publicado — o seletor de categoria do catálogo nem está na tela nesse caso.
  is_published_catalog:  z.boolean().nullish(),
  // Individual por produto — nunca presume "não personalizado"; default
  // seguro é true (exige arte), igual ao que já acontecia antes desta
  // configuração existir, até o lojista revisar cada produto.
  catalog_requires_customization: z.boolean().default(true),
  catalog_category_id:   z.string().nullish(),
  catalog_lead_time_days: optionalNumber,
  catalog_starting_price: optionalNumber,
  catalog_promo_price: clearableNumber,
  weight_kg: optionalNumber,
  length_cm: optionalNumber,
  width_cm:  optionalNumber,
  height_cm: optionalNumber,
  package_format: z.enum(['box', 'tube', 'envelope']).default('box'),
  delivery_type: z.enum(['fisico', 'digital', 'hibrido']).default('fisico'),
  digital_license_note: z.string().nullish(),
})
type FormData = z.infer<typeof schema>

/* ─── Helpers ─── */
function fmt(v: number | null | undefined) {
  return formatCurrency(v)
}
function safeNum(v: unknown) { return Number(v ?? 0) }

/* ─── Sub-component: Ficha section ─── */
function FichaSection({
  icon: Icon, title, color = 'text-primary', bg = 'bg-primary-50 dark:bg-primary/10', children,
}: {
  icon: React.ElementType; title: string; color?: string; bg?: string; children: React.ReactNode
}) {
  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2.5 pb-2 border-b border-border dark:border-border-dark">
        <div className={clsx('p-1.5 rounded-lg flex-shrink-0', bg)}>
          <Icon size={15} className={color} />
        </div>
        <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">{title}</h3>
      </div>
      {children}
    </div>
  )
}

/* 'service' só existe para produtos criados pela calculadora do Essencial
   (ver components/precificacao/EssencialPricingCalculator.tsx) — produced e
   resale continuam exatamente como antes. */
function productTypeLabel(type: string | null | undefined): string {
  if (type === 'produced') return 'Produzido'
  if (type === 'service')  return 'Serviço'
  return 'Revenda'
}

/* ─── Page ─── */
export default function ProdutosPage() {
  const supabase      = createClient()
  const qc            = useQueryClient()
  const { toast }     = useToast()
  const { companyId } = useCompanyId()
  const sub           = useSubscription()
  const router        = useRouter()

  // "Importar Catálogo": exclusivo desta conta (ver lib/catalog/importAccess.ts).
  // Esconder o botão é só UX — a checagem que realmente protege a função
  // roda de novo no servidor, em toda rota de /api/produtos/importar-catalogo.
  const { data: userEmail } = useQuery({
    queryKey: ['auth-user-email'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser()
      return user?.email ?? null
    },
  })
  const canImportCatalog = isCatalogImportAdmin(userEmail)
  const [showImportModal, setShowImportModal] = useState(false)
  // "Importar produtos" (CSV com nome/preço/descrição): diferente de "Importar
  // Catálogo" (PDF) acima, não é exclusivo desta conta — qualquer empresa pode
  // cadastrar produtos em massa, só cria produtos novos, nunca atualiza.
  const [showImportCsvModal, setShowImportCsvModal] = useState(false)

  // Catálogo Online: Basic e Essencial, não Pro (ver lib/catalog/betaAccess.ts
  // e a decisão comercial do projeto Precy Essencial) — trial ativo libera
  // em qualquer plano. Esconder/desabilitar aqui é só UX; a checagem que
  // realmente protege é requireCatalogAccess() no servidor.
  const hasCatalogAccess = (sub?.data?.isTrial ?? false) || canAccessCatalog(userEmail, sub?.data?.plan)
  const isPro = sub?.data?.isPro ?? false

  // Projeto "Reestruturação do Precy Essencial" (seção 3): pra quem tem
  // Catálogo Online (nunca o Pro — hasCatalogAccess já exclui), Produtos e
  // Catálogo viram o mesmo módulo. Foto de capa de cada produto + link da
  // loja direto aqui, sem precisar ir em outra tela.
  const { data: primaryImages } = useQuery<Record<string, string>>({
    queryKey: ['product-primary-images', companyId],
    enabled:  !!companyId && hasCatalogAccess,
    queryFn:  async () => {
      const { data } = await (supabase.from('product_images') as any)
        .select('product_id, url')
        .eq('company_id', companyId!)
        .eq('is_primary', true)
        .eq('media_type', 'image')
      const map: Record<string, string> = {}
      for (const row of data ?? []) map[row.product_id] = row.url
      return map
    },
  })

  const { data: storeSlug } = useQuery<string | null>({
    queryKey: ['catalogo-slug', companyId],
    enabled:  !!companyId && hasCatalogAccess,
    queryFn:  async () => {
      const { data } = await (supabase.from('catalog_settings') as any)
        .select('slug').eq('company_id', companyId!).maybeSingle()
      return (data?.slug as string | undefined) ?? null
    },
  })
  const [copiedLink, setCopiedLink] = useState(false)
  function copyStoreLink() {
    if (!storeSlug) return
    navigator.clipboard.writeText(`${window.location.origin}/loja/${storeSlug}`)
    setCopiedLink(true)
    setTimeout(() => setCopiedLink(false), 2000)
  }

  const { data: catalogCategories } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['catalog_categories', companyId],
    enabled:  !!companyId && hasCatalogAccess,
    queryFn:  async () => {
      const { data } = await (supabase.from('catalog_categories') as any)
        .select('id, name').eq('company_id', companyId!).order('name')
      return data ?? []
    },
  })

  /* ui state */
  const [showForm,      setShowForm]      = useState(false)
  const [editingId,     setEditingId]     = useState<string | null>(null)
  const [viewProduct,   setViewProduct]   = useState<Product | null>(null)
  const [search,        setSearch]        = useState('')
  const [deleteId,      setDeleteId]      = useState<string | null>(null)
  const [duplicating,   setDuplicating]   = useState(false)

  /* combinações: alterações não salvas na ficha técnica */
  const variationsEditorRef = useRef<VariationsEditorHandle>(null)
  const [combosDirty,        setCombosDirty]        = useState(false)
  const [savingCombos,       setSavingCombos]       = useState(false)
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false)
  const pendingCloseAction = useRef<(() => void) | null>(null)

  function requestCloseViewProduct(action: () => void) {
    if (combosDirty) {
      pendingCloseAction.current = action
      setShowUnsavedConfirm(true)
    } else {
      action()
    }
  }

  async function handleSaveCombos(): Promise<boolean> {
    if (!variationsEditorRef.current) return false
    setSavingCombos(true)
    try {
      await variationsEditorRef.current.saveChanges()
      return true
    } catch {
      return false
    } finally {
      setSavingCombos(false)
    }
  }

  /* ── Queries ── */
  const { data: products, isLoading } = useQuery<Product[]>({
    queryKey: ['products', companyId],
    enabled:  !!companyId,
    queryFn:  async () => {
      const { data, error } = await (supabase.from('products') as any)
        .select('*').eq('company_id', companyId!).eq('is_active', true).order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })

  /* Custo/hora — mesma fonte e fórmula da Precificação (queryKeys compartilhadas
     para reaproveitar cache), usado para recalcular labor_cost quando
     production_time_hours é editado aqui na edição rápida. */
  const { data: pricingCompany } = useQuery({
    queryKey: ['company-pricing', companyId],
    enabled:  !!companyId,
    queryFn:  async () => {
      const res: any = await supabase.from('companies')
        .select('work_hours_per_month, fixed_costs, prolabore').eq('id', companyId!).single()
      return res?.data
    },
  })
  const { data: fixedCostsData } = useQuery({
    queryKey: ['fixed_costs-pricing', companyId],
    enabled:  !!companyId,
    queryFn:  async () => {
      const { data } = await (supabase.from('fixed_costs') as any)
        .select('amount').eq('company_id', companyId!).eq('is_active', true)
      return (data ?? []) as { amount: number }[]
    },
  })
  const hourlyRate = (() => {
    const workHours = Number(pricingCompany?.work_hours_per_month ?? 160)
    const fixedFromTable = (fixedCostsData ?? []).reduce((s, c) => s + Number(c.amount), 0)
    const fixedLegacy    = Number(pricingCompany?.fixed_costs ?? 0)
    const fixedTotal     = fixedFromTable > 0 ? fixedFromTable : fixedLegacy
    const prolabore      = Number(pricingCompany?.prolabore ?? 0)
    return workHours > 0 ? (fixedTotal + prolabore) / workHours : 0
  })()

  /* Materiais do produto selecionado */
  const { data: productMaterials } = useQuery<ProductMaterial[]>({
    queryKey: ['product-materials', viewProduct?.id],
    enabled:  !!viewProduct?.id,
    queryFn:  async () => {
      const { data } = await (supabase.from('product_materials') as any)
        .select('*').eq('product_id', viewProduct!.id).order('created_at')
      return (data ?? []) as ProductMaterial[]
    },
  })

  /* ── Form ── */
  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { unit: 'un', markup_percentage: 100, production_time_hours: 1, material_cost: 0, final_price: 0, catalog_requires_customization: true, package_format: 'box' },
  })
  const categoryValue = watch('category') ?? ''

  /** Calculadora de desconto/acréscimo no formulário de edição — não é salva; só ajusta o campo "Preço Final" ao aplicar. */
  type PriceAdjKind = '' | 'fixed_add' | 'fixed_discount' | 'percent_add' | 'percent_discount'
  const [priceAdjKind,  setPriceAdjKind]  = useState<PriceAdjKind>('')
  const [priceAdjValue, setPriceAdjValue] = useState('')
  function resetPriceAdj() { setPriceAdjKind(''); setPriceAdjValue('') }
  /**
   * Desconto: NÃO altera o Preço Final — grava o valor calculado em
   * catalog_promo_price, mantendo o Preço Final como a referência "de" que a
   * loja já mostra riscada ao lado do preço promocional (ProductCard,
   * página do produto, favoritos — todos já leem catalog_promo_price).
   * Acréscimo: não tem equivalente de "promoção" pra mostrar na loja —
   * ajusta o próprio Preço Final, como antes.
   */
  function applyPriceAdj() {
    const magnitude = Math.abs(Number(priceAdjValue || 0))
    if (!priceAdjKind || magnitude === 0) return
    const current = Number(watch('final_price')) || 0
    const isDiscount = priceAdjKind.endsWith('_discount')
    const delta = priceAdjKind.startsWith('fixed') ? magnitude : current * (magnitude / 100)
    const next = Math.max(0, current + (isDiscount ? -delta : delta))
    const rounded = Math.round(next * 100) / 100
    if (isDiscount) setValue('catalog_promo_price', rounded)
    else setValue('final_price', rounded)
    resetPriceAdj()
  }
  function removePromoPrice() { setValue('catalog_promo_price', null) }

  /* ── Mutations ── */
  // Compatibilidade com dados antigos: a migration 119 (delivery_type /
  // digital_license_note) pode ainda não ter sido rodada em produção no
  // momento do deploy deste código. Sem essa checagem, TODO salvamento de
  // produto (não só o de produtos digitais) quebraria com "column does not
  // exist" até a migration ser aplicada manualmente no Supabase. Se o erro
  // for exatamente esse, removemos os dois campos novos e tentamos de novo —
  // o resto do salvamento (preço, custo, estoque etc.) continua funcionando
  // normalmente; só o tipo de entrega não é persistido até a migration rodar.
  function isMissingDigitalColumnsError(error: any) {
    const msg = String(error?.message || '')
    return error?.code === '42703' && (msg.includes('delivery_type') || msg.includes('digital_license_note'))
  }
  function stripDigitalColumns<T extends Record<string, any>>(obj: T) {
    const { delivery_type, digital_license_note, ...rest } = obj
    return rest
  }

  const saveMutation = useMutation({
    mutationFn: async (d: FormData) => {
      const payload = {
        ...d,
        catalog_category_id: d.catalog_category_id || null,
        // Coluna é NOT NULL: nunca mandar null; undefined não toca no valor salvo.
        is_published_catalog: d.is_published_catalog ?? undefined,
      }
      console.log('[produtos] dados do formulário:', d)
      console.log('[produtos] payload a enviar:', payload, '| editingId:', editingId)

      if (editingId) {
        // total_cost é a coluna que a Ficha Técnica e a listagem realmente exibem
        // (vpTotalCost dá prioridade a ela). Sem recalculá-la aqui, editar o Custo
        // de Material neste formulário rápido não se refletia em nenhum lugar da UI.
        const current = qc.getQueryData<Product[]>(['products', companyId])?.find(p => p.id === editingId)
        const extraCost = safeNum(current?.extra_cost)

        // Mesmo bug já corrigido para material_cost/total_cost: se as horas de
        // produção mudarem aqui na edição rápida, labor_cost precisa ser
        // recalculado com a mesma fórmula da Precificação (custo/hora × horas),
        // senão a Ficha Técnica mostra horas novas com custo de mão de obra
        // desatualizado.
        const hoursChanged = safeNum(current?.production_time_hours) !== payload.production_time_hours
        const appliesLabor = current?.product_type === 'produced' || current?.product_type === 'meter_product'
        const laborCost = hoursChanged && appliesLabor
          ? hourlyRate * payload.production_time_hours
          : safeNum(current?.labor_cost)
        const totalCost = payload.material_cost + laborCost + extraCost

        const updatePayload = { ...payload, labor_cost: laborCost, total_cost: totalCost, updated_at: new Date().toISOString() }
        let { data, error } = await (supabase.from('products') as any)
          .update(updatePayload)
          .eq('id', editingId)
          .select()

        if (error && isMissingDigitalColumnsError(error)) {
          ;({ data, error } = await (supabase.from('products') as any)
            .update(stripDigitalColumns(updatePayload))
            .eq('id', editingId)
            .select())
        }

        console.log('[produtos] resposta do Supabase (update):', { data, error })
        if (error) throw error
        if (!data || data.length === 0) {
          // update sem erro mas 0 linhas afetadas: id inexistente ou RLS bloqueou
          // silenciosamente (nenhuma linha satisfez a policy). Sem essa checagem,
          // isso parecia um "salvamento" bem-sucedido que não persistia nada.
          throw new Error('Nenhum produto foi atualizado — verifique se ele ainda existe ou se você tem permissão para editá-lo.')
        }
      } else {
        const insertPayload = { ...payload, total_cost: payload.material_cost, company_id: companyId!, is_active: true }
        let { data, error } = await (supabase.from('products') as any)
          .insert([insertPayload])
          .select()

        if (error && isMissingDigitalColumnsError(error)) {
          ;({ data, error } = await (supabase.from('products') as any)
            .insert([stripDigitalColumns(insertPayload)])
            .select())
        }

        console.log('[produtos] resposta do Supabase (insert):', { data, error })
        if (error) throw error
      }
    },
    onSuccess: () => {
      console.log('[produtos] produto salvo com sucesso, invalidando cache...')
      qc.invalidateQueries({ queryKey: ['products', companyId] })
      qc.invalidateQueries({ queryKey: ['dashboard', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo_produtos', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo-dashboard', companyId] })
      toast('success', editingId ? 'Produto atualizado com sucesso.' : 'Produto cadastrado!')
      closeForm()
    },
    onError: (err: Error) => {
      console.error('[produtos] erro ao salvar produto:', err)
      toast('error', `Erro ao atualizar produto: ${err.message}`)
    },
  })

  const deleteMutation = useMutation({
    // Lógica compartilhada com Catálogo Online → Produtos (lib/produtos/actions.ts):
    // sem histórico exclui de vez; com pedidos/orçamentos inativa e preserva o histórico.
    mutationFn: (id: string) => deleteProduct(supabase, companyId!, id),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['products', companyId] })
      qc.invalidateQueries({ queryKey: ['dashboard', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo_produtos', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo-dashboard', companyId] })
      toast('success', result.mode === 'archived'
        ? `Produto excluído. O histórico de ${result.linkedTo} foi preservado.`
        : 'Produto removido com sucesso.')
      setDeleteId(null)
      if (viewProduct?.id === deleteId) setViewProduct(null)
    },
    onError: (err: Error) => {
      console.error('[produtos] delete error:', err)
      toast('error', `Erro ao excluir: ${err.message}`)
      setDeleteId(null)
    },
  })

  /* ── Duplicar produto ── */
  // Lógica compartilhada com Catálogo Online → Produtos (lib/produtos/actions.ts):
  // novo id, nome "(cópia)" e SEMPRE não publicado.
  async function handleDuplicate(p: Product) {
    if (!companyId) return
    setDuplicating(true)
    try {
      const created = await duplicateProduct(supabase, companyId, p.id)
      qc.invalidateQueries({ queryKey: ['products', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo_produtos', companyId] })
      toast('success', `"${created.name}" criado! Ele começa não publicado no catálogo.`)
    } catch (err: unknown) {
      const e = err as Error
      console.error('[produtos] duplicate error:', e)
      toast('error', `Erro ao duplicar: ${e.message}`)
    } finally {
      setDuplicating(false)
    }
  }

  /* ── Publicar/despublicar no catálogo direto da lista ── */
  // Projeto "Reestruturação do Precy Essencial" (seção 3): Produtos +
  // Catálogo Online unificados pra quem não é Pro — Pro nem tem acesso ao
  // catálogo (hasCatalogAccess já reflete isso), então essa ação só
  // aparece pra Basic/Essencial. Antes só dava pra publicar abrindo a
  // ficha técnica inteira; agora é um clique na própria lista.
  const [togglingCatalogId, setTogglingCatalogId] = useState<string | null>(null)
  async function handleToggleCatalog(p: Product) {
    if (!companyId) return
    setTogglingCatalogId(p.id)
    try {
      const { error } = await (supabase.from('products') as any)
        .update({ is_published_catalog: !p.is_published_catalog })
        .eq('id', p.id)
      if (error) throw error
      qc.invalidateQueries({ queryKey: ['products', companyId] })
      qc.invalidateQueries({ queryKey: ['catalogo_produtos', companyId] })
      toast('success', p.is_published_catalog ? 'Produto despublicado do catálogo.' : 'Produto publicado no catálogo!')
    } catch (err: unknown) {
      toast('error', `Erro ao atualizar: ${(err as Error).message}`)
    } finally {
      setTogglingCatalogId(null)
    }
  }

  /* ── Handlers ── */
  function openEdit(p: Product) {
    setEditingId(p.id)
    resetPriceAdj()
    ;(['name','description','category','unit','production_time_hours','material_cost','markup_percentage','final_price',
       'is_published_catalog','catalog_category_id','catalog_lead_time_days','catalog_starting_price','catalog_promo_price',
       'weight_kg','length_cm','width_cm','height_cm','package_format',
       'digital_license_note'] as Array<keyof FormData>)
      .forEach(k => setValue(k, (p as unknown as Record<string, unknown>)[k] as string))
    // Produto já cadastrado sem o campo preenchido (null/undefined) ainda não
    // passou pela migration de backfill — trata como true (valor seguro).
    setValue('catalog_requires_customization', p.catalog_requires_customization !== false)
    setValue('delivery_type', (p.delivery_type as 'fisico' | 'digital' | 'hibrido') || 'fisico')
    setShowForm(true)
  }

  function closeForm() {
    setShowForm(false); reset(); setEditingId(null); resetPriceAdj()
    // Edição aberta a partir de Catálogo Online → Produtos: volta para a lista de lá
    // (já atualizada, pois salvar invalida a query do catálogo).
    if (returnToCatalog.current) {
      returnToCatalog.current = false
      router.push('/catalogo?aba=produtos')
    }
  }

  // Entrada vinda de Catálogo Online → Produtos → Editar: /produtos?editar=<id>&voltar=catalogo
  // abre este MESMO modal de edição para o produto indicado (nenhuma cópia é criada).
  const returnToCatalog = useRef(false)
  const editParamHandled = useRef(false)
  useEffect(() => {
    if (editParamHandled.current || !products) return
    const params = new URLSearchParams(window.location.search)
    const id = params.get('editar')
    if (!id) { editParamHandled.current = true; return }
    editParamHandled.current = true
    returnToCatalog.current = params.get('voltar') === 'catalogo'
    router.replace('/produtos')
    const target = products.find(p => p.id === id)
    if (target) openEdit(target)
    else {
      toast('error', 'Produto não encontrado.')
      if (returnToCatalog.current) { returnToCatalog.current = false; router.push('/catalogo?aba=produtos') }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products])

  const filtered = (products ?? []).filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.category.toLowerCase().includes(search.toLowerCase())
  )

  /* ── Dados derivados do produto em view ── */
  // Sincronizar viewProduct com dados frescos do banco (ex: após recalculo por trigger)
  const vp = viewProduct?.id
    ? (products?.find(p => p.id === viewProduct.id) ?? viewProduct)
    : viewProduct
  const vpMaterials  = productMaterials ?? []
  const vpTotalMats  = vpMaterials.reduce((s, m) => s + safeNum(m.subtotal), 0)
  const vpLaborCost  = safeNum(vp?.labor_cost)
  const vpExtraCost  = safeNum(vp?.extra_cost)
  const vpTotalCost  = safeNum(vp?.total_cost) || (vpTotalMats + vpLaborCost + vpExtraCost)
  const vpFinalPrice = safeNum(vp?.final_price)
  const vpProfit     = vpFinalPrice - vpTotalCost
  const vpMargin     = vpFinalPrice > 0 ? (vpProfit / vpFinalPrice) * 100 : 0
  const vpMarkup     = safeNum(vp?.markup_percentage)

  /* cenários calculados */
  const vpScenarios = vp ? [
    { label: 'Conservador', sub: 'Preço competitivo', markup: Math.max(30, Math.round(vpMarkup * 0.5)), color: 'text-warning', bg: 'bg-warning-light dark:bg-warning/10' },
    { label: 'Ideal',       sub: 'Lucro saudável',    markup: vpMarkup,                                 color: 'text-success', bg: 'bg-success-light dark:bg-success/10', active: true },
    { label: 'Premium',     sub: 'Posicionamento alto', markup: Math.round(vpMarkup * 1.6),             color: 'text-primary', bg: 'bg-primary-50 dark:bg-primary/10' },
  ] : []

  /* ══════════════════════════════════════════════ */
  return (
    <div className="page-enter">
      <Header title="Produtos" subtitle="Gerencie seu catálogo de produtos" />
      <div className="p-3 sm:p-5 lg:p-6 space-y-4">

        {/* Loja Online — Produtos e Catálogo no mesmo módulo (projeto
            "Reestruturação do Precy Essencial", seção 3). Pro não tem
            Catálogo Online (hasCatalogAccess já exclui), então este bloco
            nunca aparece pra ele. */}
        {hasCatalogAccess && (
          <div className="card p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-primary-50 dark:bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Store size={18} className="text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Sua loja online</p>
                {storeSlug ? (
                  <p className="text-xs text-text-muted truncate">{`${typeof window !== 'undefined' ? window.location.origin : 'precyplus.com.br'}/loja/${storeSlug}`}</p>
                ) : (
                  <p className="text-xs text-text-muted">Configure o endereço da sua loja pra publicar produtos</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap flex-shrink-0">
              {storeSlug && (
                <>
                  <button onClick={copyStoreLink} className="btn-secondary text-xs flex items-center gap-1.5 px-3 py-1.5">
                    {copiedLink ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                    {copiedLink ? 'Copiado!' : 'Copiar link'}
                  </button>
                  <a href={`/loja/${storeSlug}`} target="_blank" rel="noreferrer"
                    className="btn-secondary text-xs flex items-center gap-1.5 px-3 py-1.5">
                    <ExternalLink size={13} /> Ver loja
                  </a>
                </>
              )}
              <button onClick={() => router.push('/catalogo?aba=categorias')} title="Categorias do catálogo"
                className="p-2 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
                <Tags size={15} />
              </button>
              <button onClick={() => router.push('/catalogo?aba=pagamentos')} title="Pagamentos da loja"
                className="p-2 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
                <CreditCard size={15} />
              </button>
              <button onClick={() => router.push('/catalogo?aba=configuracoes')} title="Personalizar loja"
                className="p-2 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
                <Settings size={15} />
              </button>
            </div>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative w-full sm:w-72">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input type="text" placeholder="Buscar produtos..." className="input pl-9"
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-shrink-0 w-full sm:w-auto">
            {canImportCatalog && (
              <button onClick={() => setShowImportModal(true)}
                className="btn-secondary flex items-center gap-2 w-full sm:w-auto sm:flex-initial justify-center">
                <Upload size={16} /> Importar Catálogo
              </button>
            )}
            <button onClick={() => setShowImportCsvModal(true)}
              className="btn-secondary flex items-center gap-2 w-full sm:w-auto sm:flex-initial justify-center">
              <Upload size={16} /> Importar produtos
            </button>
            <button onClick={() => { reset(); setEditingId(null); resetPriceAdj(); setShowForm(true) }}
              className="btn-primary flex items-center gap-2 w-full sm:w-auto sm:flex-initial justify-center">
              <Plus size={16} /> Novo Produto
            </button>
          </div>
        </div>

        {/* Tabela — layout original, intocado para o Pro (regra absoluta do
            projeto). Essencial/Basic com Catálogo Online ganham um grid de
            cards com foto (seção 3); sem Catálogo Online, mesma lista de
            sempre em blocos/tabela (ninguém perde nada do que já existia). */}
        {!isPro && hasCatalogAccess ? (
          <ProdutosEssencialGrid
            isLoading={isLoading}
            filtered={filtered}
            primaryImages={primaryImages}
            fmt={fmt}
            safeNum={safeNum}
            productTypeLabel={productTypeLabel}
            onView={setViewProduct}
            onDuplicate={handleDuplicate}
            duplicating={duplicating}
            onDelete={setDeleteId}
            onToggleCatalog={handleToggleCatalog}
            togglingCatalogId={togglingCatalogId}
            onNew={() => setShowForm(true)}
          />
        ) : (
        <div className="card p-0 overflow-hidden">
          {isLoading ? (
            <div className="p-6"><SkeletonTable rows={5} /></div>
          ) : filtered.length === 0 ? (
            <EmptyState icon={Package} title="Nenhum produto cadastrado"
              description="Cadastre seus produtos para usar em pedidos e orçamentos."
              action={{ label: '+ Novo Produto', onClick: () => setShowForm(true) }} />
          ) : (
            <>
              {/* ── MOBILE: cards ── */}
              <div className="md:hidden divide-y divide-border dark:divide-border-dark">
                {filtered.map(p => (
                  <div key={p.id}
                    className="p-4 hover:bg-primary-50/20 dark:hover:bg-white/[0.02] transition-colors cursor-pointer"
                    onClick={() => setViewProduct(p)}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-primary-50 dark:bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Package size={16} className="text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-text-primary dark:text-stone-100 leading-snug break-words">{p.name}</p>
                            <div className="flex flex-wrap gap-1 mt-1">
                              <span className="badge badge-primary">{p.category}</span>
                              {p.product_type && (
                                <span className="badge badge-info text-[9px]">
                                  {productTypeLabel(p.product_type)}
                                </span>
                              )}
                              {hasCatalogAccess && (
                                <span className={clsx('badge text-[9px]', p.is_published_catalog ? 'badge-success' : 'bg-stone-100 text-stone-500 dark:bg-white/5 dark:text-stone-500')}>
                                  {p.is_published_catalog ? 'Publicado' : 'Não publicado'}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="text-base font-bold text-primary flex-shrink-0">{fmt(p.final_price)}</span>
                        </div>
                        <div className="flex items-center gap-4 mt-2 text-xs text-text-secondary dark:text-stone-400">
                          <span>Custo: {fmt(safeNum(p.total_cost) || safeNum(p.material_cost))}</span>
                          <span>Margem: {p.markup_percentage}%</span>
                        </div>
                        <div className="flex items-center gap-2 mt-3" onClick={e => e.stopPropagation()}>
                          <button onClick={() => setViewProduct(p)}
                            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-lg border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-colors">
                            <Edit2 size={12} /> Ficha técnica
                          </button>
                          {hasCatalogAccess && (
                            <button
                              onClick={() => handleToggleCatalog(p)}
                              disabled={togglingCatalogId === p.id}
                              title={p.is_published_catalog ? 'Despublicar do catálogo' : 'Publicar no catálogo'}
                              className="p-1.5 rounded-lg text-text-muted hover:text-success hover:bg-success-light transition-colors disabled:opacity-50"
                            >
                              {togglingCatalogId === p.id
                                ? <Loader2 size={14} className="animate-spin" />
                                : <Globe size={14} className={p.is_published_catalog ? 'text-success' : undefined} />}
                            </button>
                          )}
                          <button onClick={() => handleDuplicate(p)}
                            disabled={duplicating}
                            className="p-1.5 rounded-lg text-text-muted hover:text-info hover:bg-info-light transition-colors" title="Duplicar">
                            <Copy size={14} />
                          </button>
                          <button onClick={() => setDeleteId(p.id)}
                            className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-colors">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* ── DESKTOP: tabela ── */}
              <div className="hidden md:block overflow-x-auto w-full">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border dark:border-border-dark">
                      {['Produto', 'Categoria', 'Custo total', 'Margem', 'Preço Final', 'Ações'].map(h => (
                        <th key={h} className="text-left text-xs font-semibold text-text-muted uppercase tracking-wider p-4">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(p => (
                      <tr key={p.id}
                        className="border-b border-border dark:border-border-dark last:border-0 hover:bg-primary-50/30 dark:hover:bg-white/[0.02] transition-colors cursor-pointer"
                        onClick={() => setViewProduct(p)}
                      >
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-primary-50 dark:bg-primary/10 flex items-center justify-center flex-shrink-0">
                              <Package size={15} className="text-primary" />
                            </div>
                            <div>
                              <p className="text-sm font-medium text-text-primary dark:text-stone-100">{p.name}</p>
                              <p className="text-xs text-text-muted">{p.unit} · {p.production_time_hours}h</p>
                            </div>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="flex flex-wrap gap-1">
                            <span className="badge badge-primary">{p.category}</span>
                            {p.product_type && (
                              <span className="badge badge-info text-[9px]">
                                {productTypeLabel(p.product_type)}
                              </span>
                            )}
                            {hasCatalogAccess && (
                              <span className={clsx('badge text-[9px]', p.is_published_catalog ? 'badge-success' : 'bg-stone-100 text-stone-500 dark:bg-white/5 dark:text-stone-500')}>
                                {p.is_published_catalog ? 'Publicado' : 'Não publicado'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-4 text-sm text-text-secondary dark:text-stone-300">
                          {fmt(safeNum(p.total_cost) || safeNum(p.material_cost))}
                        </td>
                        <td className="p-4 text-sm text-text-secondary dark:text-stone-300">{p.markup_percentage}%</td>
                        <td className="p-4"><span className="text-sm font-bold text-primary">{fmt(p.final_price)}</span></td>
                        <td className="p-4" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            <button onClick={() => setViewProduct(p)}
                              className="p-1.5 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 transition-colors" title="Ver ficha técnica">
                              <Edit2 size={14} />
                            </button>
                            {hasCatalogAccess && (
                              <button
                                onClick={() => handleToggleCatalog(p)}
                                disabled={togglingCatalogId === p.id}
                                title={p.is_published_catalog ? 'Despublicar do catálogo' : 'Publicar no catálogo'}
                                className="p-1.5 rounded-lg text-text-muted hover:text-success hover:bg-success-light transition-colors disabled:opacity-50"
                              >
                                {togglingCatalogId === p.id
                                  ? <Loader2 size={14} className="animate-spin" />
                                  : <Globe size={14} className={p.is_published_catalog ? 'text-success' : undefined} />}
                              </button>
                            )}
                            <button onClick={() => handleDuplicate(p)}
                              disabled={duplicating}
                              className="p-1.5 rounded-lg text-text-muted hover:text-info hover:bg-info-light transition-colors" title="Duplicar">
                              <Copy size={14} />
                            </button>
                            <button onClick={() => setDeleteId(p.id)}
                              className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-colors" title="Excluir">
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        )}
      </div>

      {/* ═══════════════════════════════════════
          MODAL: FICHA TÉCNICA DO PRODUTO
      ════════════════════════════════════════ */}
      {viewProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => requestCloseViewProduct(() => setViewProduct(null))} />
          <div className="relative bg-background dark:bg-background-dark w-full max-w-2xl max-h-[95dvh] sm:max-h-[92vh] flex flex-col rounded-2xl shadow-modal animate-scaleIn overflow-hidden">

            {/* Header */}
            <div className="flex items-start justify-between p-4 sm:p-5 border-b border-border dark:border-border-dark flex-shrink-0"
              style={{ background: 'linear-gradient(135deg, rgba(var(--color-primary) / 0.07), rgba(var(--color-secondary) / 0.04))' }}>
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <Package size={18} className="text-primary" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-text-primary dark:text-stone-100 leading-snug break-words">{vp?.name}</h2>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    <span className="badge badge-primary">{vp?.category}</span>
                    {vp?.product_type && (
                      <span className={clsx('badge', vp.product_type === 'produced' ? 'badge-info' : 'badge-warning')}>
                        {vp.product_type === 'produced' ? '🔨 Produzido' : vp.product_type === 'service' ? '🧰 Serviço' : '🛍️ Revenda'}
                      </span>
                    )}
                    <span className="badge badge-primary text-[9px]">{vp?.unit}</span>
                  </div>
                </div>
              </div>
              <button onClick={() => requestCloseViewProduct(() => setViewProduct(null))}
                className="p-2 rounded-xl hover:bg-primary-50 dark:hover:bg-white/5 text-text-muted flex-shrink-0 ml-2">
                <X size={16} />
              </button>
            </div>

            {/* Body (scrollable) — pb extra garante que o último conteúdo (ex: fim das
                Variações) nunca fique espremido contra o rodapé fixo abaixo. */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 pb-8 sm:pb-10 space-y-3">

              {/* ── S1: Dados do produto ── */}
              <FichaSection icon={Tag} title="Dados do produto">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Categoria',   value: vp?.category },
                    { label: 'Unidade',     value: vp?.unit },
                    { label: 'Tipo',        value: vp?.product_type ? productTypeLabel(vp.product_type) : '—' },
                    { label: 'Prod. (horas)', value: vp?.production_time_hours ? `${vp.production_time_hours}h` : '—' },
                  ].map(item => (
                    <div key={item.label} className="rounded-xl p-2.5 bg-primary-50/50 dark:bg-primary/5">
                      <p className="text-[10px] text-text-muted uppercase tracking-wider mb-1">{item.label}</p>
                      <p className="text-sm font-semibold text-text-primary dark:text-stone-100">{item.value || '—'}</p>
                    </div>
                  ))}
                </div>
                {vp?.description && (
                  <p className="text-xs text-text-secondary dark:text-stone-400 mt-1 leading-relaxed">{vp.description}</p>
                )}
              </FichaSection>

              {/* ── Galeria de fotos e Variações (Catálogo Online — Basic e Essencial, não Pro) ── */}
              {hasCatalogAccess && vp?.id && companyId && (
                <>
                  <FichaSection icon={Images} title="Fotos e vídeo do produto"
                    color="text-primary" bg="bg-primary-50 dark:bg-primary/10">
                    <ProductGalleryUpload productId={vp.id} companyId={companyId} />
                  </FichaSection>

                  <FichaSection icon={Link2} title="Checkout por link direto"
                    color="text-primary" bg="bg-primary-50 dark:bg-primary/10">
                    <CheckoutLinkManager productId={vp.id} productName={vp.name} />
                  </FichaSection>

                  <FichaSection icon={SlidersHorizontal} title="Variações"
                    color="text-primary" bg="bg-primary-50 dark:bg-primary/10">
                    <VariationsEditor
                    ref={variationsEditorRef}
                    productId={vp.id}
                    companyId={companyId}
                    onDirtyChange={setCombosDirty}
                    productPrice={vpFinalPrice}
                  />
                  </FichaSection>
                </>
              )}

              {/* ── S2: Materiais ── */}
              <FichaSection icon={Layers} title="Materiais utilizados"
                color="text-info" bg="bg-info-light dark:bg-info/10">
                {vpMaterials.length > 0 ? (
                  <div className="space-y-1">
                    {/* Badge de sincronização quando há vínculos com estoque */}
                    {vpMaterials.some(m => m.inventory_id) && (
                      <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-success-light dark:bg-success/10 border border-success/20 mb-2">
                        <Zap size={11} className="text-success flex-shrink-0" />
                        <p className="text-[10px] text-success-dark dark:text-success font-medium">
                          Custos sincronizados com o estoque — atualizam automaticamente
                        </p>
                      </div>
                    )}
                    <div className="grid grid-cols-4 gap-2 px-1 pb-1 border-b border-border dark:border-border-dark">
                      {['Material', 'Qtd', 'Unit.', 'Subtotal'].map(h => (
                        <span key={h} className="text-[10px] font-semibold text-text-muted uppercase tracking-wider">{h}</span>
                      ))}
                    </div>
                    {vpMaterials.map(m => (
                      <div key={m.id} className="grid grid-cols-4 gap-2 px-1 py-1.5 rounded-lg hover:bg-primary-50/30 dark:hover:bg-white/[0.02]">
                        <div className="flex items-center gap-1 min-w-0 flex-wrap">
                          <span className="text-xs text-text-primary dark:text-stone-200 leading-snug break-words">{m.material_name}</span>
                          {m.inventory_id ? (
                            <Zap size={9} className="text-success flex-shrink-0" />
                          ) : (
                            <span className="badge badge-warning text-[8px] px-1.5 py-0 flex-shrink-0">Avulso</span>
                          )}
                        </div>
                        <span className="text-xs text-text-secondary dark:text-stone-400">{safeNum(m.quantity)} {m.unit}</span>
                        <span className="text-xs text-text-secondary dark:text-stone-400">{fmt(m.unit_cost)}</span>
                        <span className="text-xs font-semibold text-info-dark dark:text-info">{fmt(m.subtotal)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between pt-2 border-t border-border dark:border-border-dark px-1">
                      <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Total materiais</span>
                      <span className="text-sm font-bold text-info-dark dark:text-info">{fmt(vpTotalMats)}</span>
                    </div>
                  </div>
                ) : safeNum(vp?.material_cost) > 0 ? (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-xs text-text-secondary dark:text-stone-400">Custo de material registrado</span>
                    <span className="text-sm font-bold text-info-dark dark:text-info">{fmt(vp?.material_cost)}</span>
                  </div>
                ) : (
                  <p className="text-xs text-text-muted dark:text-stone-500 text-center py-2">Nenhum material vinculado.</p>
                )}
              </FichaSection>

              {/* ── S3: Mão de obra ── */}
              {vpLaborCost > 0 && (
                <FichaSection icon={Clock} title="Mão de obra"
                  color="text-warning" bg="bg-warning-light dark:bg-warning/10">
                  <div className="flex items-center justify-between py-1">
                    <div>
                      <p className="text-xs text-text-secondary dark:text-stone-400">
                        {vp?.production_time_hours
                          ? `${vp.production_time_hours}h de produção`
                          : 'Tempo de produção'}
                      </p>
                      <p className="text-[10px] text-text-muted dark:text-stone-500 mt-0.5">
                        Calculado com base no custo/hora configurado
                      </p>
                    </div>
                    <span className="text-sm font-bold text-warning-dark dark:text-warning">{fmt(vpLaborCost)}</span>
                  </div>
                </FichaSection>
              )}

              {/* ── S4: Custos extras ── */}
              {vpExtraCost > 0 && (
                <FichaSection icon={DollarSign} title="Custos extras"
                  color="text-error" bg="bg-error-light dark:bg-error/10">
                  <div className="flex items-center justify-between py-1">
                    <p className="text-xs text-text-secondary dark:text-stone-400">
                      Embalagem, entrega, etiquetas, etc.
                    </p>
                    <span className="text-sm font-bold text-error-dark dark:text-error">{fmt(vpExtraCost)}</span>
                  </div>
                </FichaSection>
              )}

              {/* ── S5: Composição do preço ── */}
              <FichaSection icon={DollarSign} title="Composição do preço"
                color="text-success" bg="bg-success-light dark:bg-success/10">
                <div className="space-y-2">
                  {[
                    { label: 'Materiais / Compra',  value: vpTotalMats > 0 ? vpTotalMats : safeNum(vp?.material_cost || vp?.purchase_cost), color: 'text-info-dark dark:text-info'       },
                    vpLaborCost > 0 && { label: 'Mão de obra',         value: vpLaborCost,  color: 'text-warning-dark dark:text-warning'   },
                    vpExtraCost > 0 && { label: 'Custos extras',        value: vpExtraCost,  color: 'text-error-dark dark:text-error'       },
                    { label: 'Custo total',          value: vpTotalCost,  color: 'text-text-primary dark:text-stone-100', bold: true },
                    vpProfit > 0 && { label: `Lucro (${vpMarkup}%)`,    value: vpProfit,     color: 'text-success-dark dark:text-success', bold: true },
                  ].filter(Boolean).map((row: unknown) => {
                    const r = row as { label: string; value: number; color: string; bold?: boolean }
                    return (
                      <div key={r.label} className="flex items-center justify-between py-1 border-b border-border dark:border-border-dark last:border-0">
                        <span className="text-xs text-text-secondary dark:text-stone-400">{r.label}</span>
                        <span className={clsx('text-sm', r.bold ? 'font-bold' : 'font-medium', r.color)}>{fmt(r.value)}</span>
                      </div>
                    )
                  })}
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-sm font-bold text-text-primary dark:text-stone-100">Preço Final</span>
                    <span className="text-xl font-bold text-primary">{fmt(vpFinalPrice)}</span>
                  </div>
                </div>
              </FichaSection>

              {/* ── S6: Cenários de preço ── */}
              <FichaSection icon={TrendingUp} title="Cenários de preço"
                color="text-primary" bg="bg-primary-50 dark:bg-primary/10">
                <div className="grid grid-cols-3 gap-2">
                  {vpScenarios.map(s => {
                    const price = vpTotalCost * (1 + s.markup / 100)
                    return (
                      <div key={s.label}
                        className={clsx(
                          'rounded-xl p-3 text-center border transition-all',
                          s.active
                            ? 'border-primary bg-primary-50 dark:bg-primary/10'
                            : 'border-border dark:border-border-dark'
                        )}
                      >
                        <p className={clsx('text-xs font-semibold mb-0.5', s.color)}>{s.label}</p>
                        <p className="text-[10px] text-text-muted dark:text-stone-500 mb-1.5">{s.sub}</p>
                        <p className={clsx('text-sm font-bold', s.active ? 'text-primary' : 'text-text-primary dark:text-stone-100')}>
                          {fmt(price)}
                        </p>
                        <p className="text-[9px] text-text-muted dark:text-stone-500 mt-0.5">{s.markup}% margem</p>
                      </div>
                    )
                  })}
                </div>
              </FichaSection>

              {/* ── S7: Dimensões ── */}
              {(vp?.width || vp?.height) && (
                <FichaSection icon={Ruler} title="Dimensões"
                  color="text-info" bg="bg-info-light dark:bg-info/10">
                  {(() => {
                    const w = Number(vp?.width)
                    const h = Number(vp?.height)
                    const u = vp?.measurement_unit ?? 'm'
                    if (!w || !h) return null
                    const block = getDimBlock(w, h, u, Number(vp?.area) || null)
                    const wFmt = block.wM.toFixed(4).replace('.', ',')
                    const hFmt = block.hM.toFixed(4).replace('.', ',')
                    return (
                      <div className="rounded-xl border border-info/20 overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2.5">
                          <div>
                            <p className="text-[10px] font-semibold text-info/50 uppercase tracking-wider mb-0.5">Dimensões</p>
                            <p className="text-base font-bold text-info-dark dark:text-info">{block.original}</p>
                          </div>
                          {block.areaValue > 0 && (
                            <div className="text-right">
                              <p className="text-[10px] font-semibold text-info/50 uppercase tracking-wider mb-0.5">Área</p>
                              <p className="text-sm font-bold text-info-dark dark:text-info">{block.area} m²</p>
                            </div>
                          )}
                        </div>
                        {block.meters && (
                          <details className="border-t border-info/15">
                            <summary className="px-3 py-1.5 text-[11px] text-info/60 cursor-pointer select-none hover:text-info transition-colors list-none flex items-center gap-1">
                              <span className="text-[9px]">▶</span> Ver detalhes do cálculo
                            </summary>
                            <div className="px-3 pb-2.5 space-y-1.5 bg-info/5">
                              <div>
                                <p className="text-[10px] font-semibold text-info/50 uppercase tracking-wider">Conversão para metros</p>
                                <p className="text-xs text-info-dark/70 dark:text-info/70">{block.meters}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-semibold text-info/50 uppercase tracking-wider">Fórmula</p>
                                <p className="text-xs text-info-dark/60 dark:text-info/60">{wFmt} × {hFmt} = <span className="font-semibold text-info-dark dark:text-info">{block.area} m²</span></p>
                              </div>
                            </div>
                          </details>
                        )}
                      </div>
                    )
                  })()}
                </FichaSection>
              )}

              {/* ── S8: Acabamentos ── */}
              {(() => {
                const structuredItems = Array.isArray(vp?.finishing_items) ? (vp!.finishing_items as FinishingItem[]) : []
                const legacyItems = Array.isArray(vp?.finishings) ? (vp!.finishings as string[]) : []
                const areaM2 = safeNum(vp?.area)
                const matCost = vpTotalMats > 0 ? vpTotalMats : safeNum(vp?.material_cost)

                if (structuredItems.length === 0 && legacyItems.length === 0) return null
                return (
                  <FichaSection icon={Tag} title="Acabamentos"
                    color="text-warning" bg="bg-warning-light dark:bg-warning/10">
                    {structuredItems.length > 0 ? (
                      <div className="space-y-2">
                        {structuredItems.map(item => {
                          const subtotal = item.subtotal != null
                            ? item.subtotal
                            : computeFinishingSubtotal(item, areaM2, matCost)
                          const configuredLabel = (() => {
                            switch (item.calc_type) {
                              case 'fixed':    return `R$ ${item.value.toFixed(2).replace('.', ',')}`
                              case 'percent':  return `${item.value}% do material`
                              case 'per_m2':   return `R$ ${item.value.toFixed(2).replace('.', ',')} / m²`
                              case 'per_meter': return `R$ ${item.value.toFixed(2).replace('.', ',')} / m × ${item.quantity ?? 1}`
                              case 'per_unit': return `R$ ${item.value.toFixed(2).replace('.', ',')} × ${item.quantity ?? 1} un`
                              default:         return `R$ ${item.value.toFixed(2).replace('.', ',')}`
                            }
                          })()
                          return (
                            <div key={item.id}
                              className="rounded-xl border border-warning/20 bg-warning-light/30 dark:bg-warning/5 overflow-hidden">
                              <div className="flex items-center justify-between px-3 py-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-warning-dark dark:text-warning leading-snug">{item.name}</p>
                                  <p className="text-[10px] text-text-muted dark:text-stone-500 mt-0.5">
                                    {CALC_TYPE_LABELS[item.calc_type]} · {configuredLabel}
                                  </p>
                                </div>
                                <span className="text-sm font-bold text-warning-dark dark:text-warning ml-3 flex-shrink-0">{fmt(subtotal)}</span>
                              </div>
                            </div>
                          )
                        })}
                        {structuredItems.length > 1 && (
                          <div className="flex items-center justify-between px-1 pt-1 border-t border-warning/20">
                            <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Total acabamentos</span>
                            <span className="text-sm font-bold text-warning-dark dark:text-warning">
                              {fmt(structuredItems.reduce((s, i) => {
                                const sub = i.subtotal != null ? i.subtotal : computeFinishingSubtotal(i, areaM2, matCost)
                                return s + sub
                              }, 0))}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {legacyItems.map((f: string) => (
                          <span key={f} className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-warning-light dark:bg-warning/15 text-warning-dark dark:text-warning border border-warning/30">
                            <span className="opacity-70">✓</span> {f}
                          </span>
                        ))}
                      </div>
                    )}
                  </FichaSection>
                )
              })()}

              {/* ── S9: Finalização ── */}
              {vp?.finishing_type && (
                <FichaSection icon={Tag} title="Finalização"
                  color="text-success" bg="bg-success-light dark:bg-success/10">
                  {(() => {
                    const ft = vp!.finishing_type as string
                    const isOthers = ft.startsWith('Outros: ')
                    return isOthers ? (
                      <div>
                        <p className="text-xs font-semibold text-success-dark dark:text-success">Outros</p>
                        <p className="text-xs text-text-secondary dark:text-stone-400 mt-0.5 italic">{ft.slice(8)}</p>
                      </div>
                    ) : (
                      <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium bg-success-light dark:bg-success/15 text-success-dark dark:text-success border border-success/30 w-fit">
                        <span className="opacity-70">✓</span> {ft}
                      </span>
                    )
                  })()}
                </FichaSection>
              )}

              {/* ── S10: Observações Técnicas ── */}
              {vp?.technical_notes && (
                <FichaSection icon={FileText} title="Observações Técnicas"
                  color="text-text-muted" bg="bg-primary-50/40 dark:bg-white/[0.03]">
                  <p className="text-xs text-text-secondary dark:text-stone-400 leading-relaxed whitespace-pre-wrap">
                    {vp.technical_notes}
                  </p>
                </FichaSection>
              )}

              {/* ── S11: Resumo de custos ── */}
              {(() => {
                const structuredItems = Array.isArray(vp?.finishing_items) ? (vp!.finishing_items as FinishingItem[]) : []
                const areaM2 = safeNum(vp?.area)
                const matCost = vpTotalMats > 0 ? vpTotalMats : safeNum(vp?.material_cost)
                const finishingTotal = structuredItems.reduce((s, i) => {
                  const sub = i.subtotal != null ? i.subtotal : computeFinishingSubtotal(i, areaM2, matCost)
                  return s + sub
                }, 0)
                // Only show if there are finishing items (adds info beyond the existing S5)
                if (structuredItems.length === 0) return null
                const rows = [
                  { label: 'Materiais',    value: matCost,       color: 'text-info-dark dark:text-info' },
                  { label: 'Acabamentos',  value: finishingTotal, color: 'text-warning-dark dark:text-warning' },
                  vpLaborCost > 0 && { label: 'Mão de obra',   value: vpLaborCost,  color: 'text-warning-dark dark:text-warning' },
                  vpExtraCost > 0 && { label: 'Custos extras', value: vpExtraCost,  color: 'text-error-dark dark:text-error' },
                ].filter(Boolean) as { label: string; value: number; color: string }[]
                const total = rows.reduce((s, r) => s + r.value, 0)
                return (
                  <FichaSection icon={DollarSign} title="Resumo de custos"
                    color="text-success" bg="bg-success-light dark:bg-success/10">
                    <div className="space-y-1.5">
                      {rows.map(r => (
                        <div key={r.label} className="flex items-center justify-between py-0.5">
                          <span className="text-xs text-text-secondary dark:text-stone-400">{r.label}</span>
                          <span className={`text-xs font-medium ${r.color}`}>{fmt(r.value)}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-2 border-t border-border dark:border-border-dark">
                        <span className="text-xs font-bold text-text-primary dark:text-stone-100">Custo total</span>
                        <span className="text-sm font-bold text-success-dark dark:text-success">{fmt(total)}</span>
                      </div>
                    </div>
                  </FichaSection>
                )
              })()}

            </div>

            {/* Footer: ações */}
            <div className="flex-shrink-0 border-t border-border dark:border-border-dark">
              {hasCatalogAccess && vp?.id && companyId && (
                <div className="px-3 sm:px-4 pt-3 sm:pt-4 flex items-center justify-between gap-2">
                  <span className={clsx(
                    'flex items-center gap-1 text-[11px] font-medium text-warning-dark dark:text-warning transition-opacity',
                    combosDirty ? 'opacity-100' : 'opacity-0 select-none'
                  )}>
                    <AlertCircle size={11} /> Alterações não salvas
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveCombos}
                    disabled={!combosDirty || savingCombos}
                    className="btn-primary flex items-center justify-center gap-1.5 text-xs py-2 px-3.5 flex-shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {savingCombos ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                    {savingCombos ? 'Salvando...' : 'Salvar alterações'}
                  </button>
                </div>
              )}
              <div className="p-3 sm:p-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  onClick={() => { openEdit(viewProduct!); }}
                  className="btn-secondary flex items-center justify-center gap-1.5 text-xs py-2.5"
                >
                  <Edit2 size={13} /> Editar dados
                </button>

                <Link
                  href={`/precificacao?productId=${viewProduct?.id}`}
                  className="btn-secondary flex items-center justify-center gap-1.5 text-xs py-2.5"
                  onClick={e => {
                    if (combosDirty) {
                      e.preventDefault()
                      requestCloseViewProduct(() => {
                        setViewProduct(null)
                        router.push(`/precificacao?productId=${viewProduct?.id}`)
                      })
                    } else {
                      setViewProduct(null)
                    }
                  }}
                >
                  <ExternalLink size={13} /> Editar Precificação
                </Link>

                <button
                  onClick={() => { handleDuplicate(viewProduct!); }}
                  disabled={duplicating}
                  className="btn-secondary flex items-center justify-center gap-1.5 text-xs py-2.5 col-span-1"
                >
                  {duplicating ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
                  {duplicating ? 'Duplicando...' : 'Duplicar'}
                </button>

                <button
                  onClick={() => requestCloseViewProduct(() => { setDeleteId(viewProduct!.id); setViewProduct(null) })}
                  className="flex items-center justify-center gap-1.5 text-xs py-2.5 px-3 rounded-xl text-error border border-error/30 hover:bg-error-light dark:hover:bg-error/10 transition-all"
                >
                  <Trash2 size={13} /> Excluir
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════
          MODAL: ALTERAÇÕES NÃO SALVAS (combinações)
      ════════════════════════════════════════ */}
      {showUnsavedConfirm && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowUnsavedConfirm(false)} />
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-sm p-5">
            <h2 className="text-sm font-semibold text-text-primary dark:text-stone-100 mb-2">Você tem alterações não salvas</h2>
            <p className="text-xs text-text-muted dark:text-stone-500 mb-4">
              As combinações deste produto têm alterações que ainda não foram salvas. O que deseja fazer?
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setShowUnsavedConfirm(false)}
                className="btn-secondary w-full text-xs py-2.5"
              >
                Continuar editando
              </button>
              <button
                type="button"
                onClick={() => {
                  variationsEditorRef.current?.discardChanges()
                  setShowUnsavedConfirm(false)
                  const action = pendingCloseAction.current
                  pendingCloseAction.current = null
                  action?.()
                }}
                className="w-full text-xs py-2.5 rounded-xl text-error border border-error/30 hover:bg-error-light dark:hover:bg-error/10 transition-all"
              >
                Sair sem salvar
              </button>
              <button
                type="button"
                disabled={savingCombos}
                onClick={async () => {
                  const ok = await handleSaveCombos()
                  if (ok) {
                    setShowUnsavedConfirm(false)
                    const action = pendingCloseAction.current
                    pendingCloseAction.current = null
                    action?.()
                  }
                }}
                className="btn-primary w-full text-xs py-2.5 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {savingCombos && <Loader2 size={13} className="animate-spin" />} Salvar alterações
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════
          MODAL: FORM CRIAR / EDITAR BÁSICO
      ════════════════════════════════════════ */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={closeForm} />
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-lg animate-scaleIn max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-surface-dark p-4 sm:p-5 pb-3 border-b border-border dark:border-border-dark rounded-t-2xl z-10 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-text-primary dark:text-stone-100">
                  {editingId ? 'Editar dados básicos' : 'Novo Produto'}
                </h2>
                {editingId && (
                  <p className="text-xs text-text-muted mt-0.5">
                    Para editar materiais e composição, use{' '}
                    <button className="text-primary underline" onClick={() => { closeForm(); setViewProduct(products?.find(p => p.id === editingId) ?? null) }}>
                      a ficha técnica
                    </button>
                    {' '}ou a Precificação.
                  </p>
                )}
              </div>
              <button onClick={closeForm} className="p-2 rounded-xl hover:bg-primary-50 dark:hover:bg-white/5 text-text-muted ml-2"><X size={16} /></button>
            </div>
            <form
              onSubmit={handleSubmit(
                d => saveMutation.mutate(d),
                // Nunca falhar em silêncio: se algum campo for inválido, avisa qual.
                errs => {
                  const first = Object.values(errs)[0] as { message?: string } | undefined
                  toast('error', first?.message || 'Confira os campos do formulário e tente novamente.')
                },
              )}
              className="p-4 sm:p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Nome *</label>
                  <input className="input" placeholder="Ex: Copo personalizado" {...register('name')} />
                  {errors.name && <p className="mt-1 text-xs text-error">{errors.name.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Categoria *</label>
                  <CategorySelect
                    value={categoryValue}
                    onChange={v => setValue('category', v, { shouldValidate: true })}
                    placeholder="Selecione ou crie..."
                  />
                  {errors.category && <p className="mt-1 text-xs text-error">{errors.category.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Unidade</label>
                  <select className="input" {...register('unit')}>
                    {['un','kg','g','ml','m','par'].map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Custo de Material (R$)</label>
                  <input type="number" step="0.01" className="input" placeholder="0,00" {...register('material_cost')} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Tempo de Produção (h)</label>
                  <input type="number" step="0.1" className="input" placeholder="1" {...register('production_time_hours')} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Margem de Lucro (%)</label>
                  <input type="number" step="1" className="input" placeholder="100" {...register('markup_percentage')} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Preço Final (R$)</label>
                  <input type="number" step="0.01" className="input" placeholder="0,00" {...register('final_price')} />
                </div>
                <div className="sm:col-span-2">
                  <p className="text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">Aplicar desconto ou acréscimo</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={priceAdjKind}
                      onChange={e => setPriceAdjKind(e.target.value as PriceAdjKind)}
                      className="input py-1.5 text-xs h-9 flex-1 min-w-[160px]"
                    >
                      <option value="">Nenhum</option>
                      <option value="fixed_add">Acréscimo fixo (R$)</option>
                      <option value="fixed_discount">Desconto fixo (R$)</option>
                      <option value="percent_add">Acréscimo percentual (%)</option>
                      <option value="percent_discount">Desconto percentual (%)</option>
                    </select>
                    {priceAdjKind && (
                      <input
                        type="number" step="0.01" min="0"
                        placeholder={priceAdjKind.startsWith('percent') ? '0' : '0,00'}
                        value={priceAdjValue}
                        onChange={e => setPriceAdjValue(e.target.value)}
                        className="input py-1.5 text-xs h-9 w-24"
                      />
                    )}
                    <button
                      type="button"
                      disabled={!priceAdjKind || !priceAdjValue}
                      onClick={applyPriceAdj}
                      className="btn-secondary text-xs h-9 px-3 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Aplicar
                    </button>
                  </div>
                  <p className="text-[11px] text-text-muted dark:text-stone-500 mt-1">
                    Desconto: mostra na loja como promoção — &ldquo;de {fmt(Number(watch('final_price')) || 0)} por&rdquo; o novo preço, sem alterar o Preço Final. Acréscimo: ajusta o próprio Preço Final.
                  </p>
                  {watch('catalog_promo_price') != null && (
                    <p className="flex items-center gap-2 text-xs mt-2 px-2.5 py-1.5 rounded-lg bg-error-light dark:bg-error/10 text-error dark:text-red-400">
                      Promoção ativa: de {fmt(Number(watch('final_price')) || 0)} por {fmt(Number(watch('catalog_promo_price')))}
                      <button type="button" onClick={removePromoPrice} className="font-medium underline flex-shrink-0">Remover</button>
                    </p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">Descrição</label>
                  <textarea rows={2} className="input resize-none" placeholder="Descrição opcional" {...register('description')} />
                </div>
              </div>

              {/* ── Personalização do produto ── */}
              <div className="border-t border-border dark:border-border-dark pt-4">
                <h3 className="text-sm font-medium text-text-primary dark:text-stone-200 mb-2.5">Personalização do produto</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setValue('catalog_requires_customization', true)}
                    className={clsx(
                      'text-left p-3 rounded-xl border-2 transition-colors',
                      watch('catalog_requires_customization')
                        ? 'border-primary bg-primary-50 dark:bg-primary/10'
                        : 'border-border dark:border-border-dark hover:border-primary/40'
                    )}
                  >
                    <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Produto personalizado</p>
                    <p className="text-xs text-text-muted dark:text-stone-500 mt-0.5">
                      Este produto exige personalização, envio de arte ou criação de arte pela LumiLife.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setValue('catalog_requires_customization', false)}
                    className={clsx(
                      'text-left p-3 rounded-xl border-2 transition-colors',
                      watch('catalog_requires_customization') === false
                        ? 'border-primary bg-primary-50 dark:bg-primary/10'
                        : 'border-border dark:border-border-dark hover:border-primary/40'
                    )}
                  >
                    <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Produto não personalizado</p>
                    <p className="text-xs text-text-muted dark:text-stone-500 mt-0.5">
                      Este produto é vendido pronto, sem necessidade de envio de arquivos ou criação de arte.
                    </p>
                  </button>
                </div>
              </div>

              {/* ── Tipo de entrega (Loja Digital) ── */}
              <div className="border-t border-border dark:border-border-dark pt-4">
                <h3 className="text-sm font-medium text-text-primary dark:text-stone-200 mb-2.5">Tipo de entrega</h3>
                <div className="grid sm:grid-cols-3 gap-2.5">
                  {([
                    { value: 'fisico', title: 'Físico', desc: 'Produção, estoque e entrega.' },
                    { value: 'digital', title: 'Digital', desc: 'Só arquivos para download, sem estoque/frete.' },
                    { value: 'hibrido', title: 'Híbrido', desc: 'Produto físico + arquivos digitais.' },
                  ] as const).map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setValue('delivery_type', opt.value)}
                      className={clsx(
                        'text-left p-3 rounded-xl border-2 transition-colors',
                        watch('delivery_type') === opt.value
                          ? 'border-primary bg-primary-50 dark:bg-primary/10'
                          : 'border-border dark:border-border-dark hover:border-primary/40'
                      )}
                    >
                      <p className="text-sm font-semibold text-text-primary dark:text-stone-100">{opt.title}</p>
                      <p className="text-xs text-text-muted dark:text-stone-500 mt-0.5">{opt.desc}</p>
                    </button>
                  ))}
                </div>
                {(watch('delivery_type') === 'digital' || watch('delivery_type') === 'hibrido') && (
                  <div className="mt-3">
                    <label className="block text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">
                      Licença de uso pessoal (opcional)
                    </label>
                    <textarea rows={2} className="input resize-none"
                      placeholder="Ex.: Uso pessoal apenas. Proibida a revenda ou redistribuição do arquivo."
                      {...register('digital_license_note')} />
                    {editingId ? (
                      <div className="mt-3 p-3 rounded-xl bg-primary-50/50 dark:bg-primary/5">
                        <p className="text-xs font-medium text-text-primary dark:text-stone-200 mb-2">Arquivos digitais</p>
                        <DigitalFilesManager productId={editingId} />
                      </div>
                    ) : (
                      <p className="text-[11px] text-text-muted dark:text-stone-500 mt-2">
                        Salve o produto primeiro para poder enviar os arquivos digitais.
                      </p>
                    )}
                    {editingId && (
                      <div className="mt-3 p-3 rounded-xl bg-primary-50/50 dark:bg-primary/5">
                        <p className="text-xs font-medium text-text-primary dark:text-stone-200 mb-2">Folha de teste (pública)</p>
                        <p className="text-[11px] text-text-muted dark:text-stone-500 mb-2">
                          Uma página de amostra que você pode mandar pro cliente testar antes de comprar — aparece com um link público na página do produto na loja.
                        </p>
                        <SampleFileManager productId={editingId} storeSlug={storeSlug} />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ── Catálogo Online ── */}
              <div className="border-t border-border dark:border-border-dark pt-4">
                <label className={clsx('flex items-center gap-2.5 text-sm font-medium', !hasCatalogAccess && 'opacity-50 cursor-not-allowed')} title={!hasCatalogAccess ? 'Catálogo Online não disponível no seu plano atual' : undefined}>
                  <input type="checkbox" disabled={!hasCatalogAccess} className="w-4 h-4 rounded accent-primary" {...register('is_published_catalog')} />
                  Publicar no Catálogo Online
                  {!hasCatalogAccess && <span className="badge badge-primary text-[10px]">Essencial</span>}
                </label>

                {watch('is_published_catalog') && hasCatalogAccess && (
                  <div className="grid sm:grid-cols-2 gap-4 mt-3">
                    <div>
                      <label className="block text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">Categoria do catálogo</label>
                      <select className="input" {...register('catalog_category_id')}>
                        <option value="">Sem categoria</option>
                        {(catalogCategories ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">Prazo de entrega (dias)</label>
                      <input type="number" step="1" className="input" placeholder="3" {...register('catalog_lead_time_days')} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">Preço inicial (opcional — se vazio, usa o Preço Final)</label>
                      <input type="number" step="0.01" className="input" placeholder="0,00" {...register('catalog_starting_price')} />
                    </div>
                    <div className="sm:col-span-2">
                      <p className="text-xs font-medium text-text-secondary dark:text-stone-400 mb-1.5">Peso e dimensões da embalagem (para calcular o frete)</p>
                      <div className="flex gap-1.5 mb-2">
                        {([
                          { value: 'box', label: 'Caixa' },
                          { value: 'tube', label: 'Tubo' },
                          { value: 'envelope', label: 'Envelope' },
                        ] as const).map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setValue('package_format', opt.value)}
                            className={clsx(
                              'px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                              watch('package_format') === opt.value
                                ? 'border-primary bg-primary-50 dark:bg-primary/10 text-primary'
                                : 'border-border dark:border-border-dark text-text-secondary dark:text-stone-400 hover:border-primary/40'
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {watch('package_format') === 'tube' ? (
                        <div className="grid grid-cols-3 gap-2">
                          <input type="number" step="0.001" className="input" placeholder="Peso (kg)" {...register('weight_kg')} />
                          <input type="number" step="0.1" className="input" placeholder="Compr. (cm)" {...register('length_cm')} />
                          <input
                            type="number" step="0.1" className="input" placeholder="Diâmetro (cm)"
                            value={(watch('width_cm') as number | string | undefined) ?? ''}
                            onChange={e => {
                              const v = e.target.value
                              setValue('width_cm', v === '' ? undefined : Number(v))
                              setValue('height_cm', v === '' ? undefined : Number(v))
                            }}
                          />
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <input type="number" step="0.001" className="input" placeholder="Peso (kg)" {...register('weight_kg')} />
                          <input type="number" step="0.1" className="input" placeholder="Compr. (cm)" {...register('length_cm')} />
                          <input type="number" step="0.1" className="input" placeholder="Larg. (cm)" {...register('width_cm')} />
                          <input
                            type="number" step="0.1" className="input"
                            placeholder={watch('package_format') === 'envelope' ? 'Alt. (cm) — ex: 1 a 5' : 'Alt. (cm)'}
                            {...register('height_cm')}
                          />
                        </div>
                      )}
                      {watch('package_format') === 'envelope' && (
                        <p className="text-[11px] text-text-muted dark:text-stone-500 mt-1">
                          Um envelope fino e real (altura baixa) resulta em frete mais barato — a SuperFrete calcula a partir das medidas informadas, não existe uma tarifa fixa de &ldquo;envelope&rdquo;.
                        </p>
                      )}
                      {watch('package_format') === 'tube' && (
                        <p className="text-[11px] text-text-muted dark:text-stone-500 mt-1">
                          Diâmetro é usado como largura e altura da embalagem no cálculo do frete.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button type="button" onClick={closeForm} className="btn-secondary flex-1">Cancelar</button>
                <button type="submit" disabled={saveMutation.isPending} className="btn-primary flex-1 flex items-center justify-center gap-2">
                  {saveMutation.isPending && <Loader2 size={15} className="animate-spin" />}
                  {saveMutation.isPending ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════
          MODAL: CONFIRMAR EXCLUSÃO
      ════════════════════════════════════════ */}
      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !deleteMutation.isPending && setDeleteId(null)} />
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-sm animate-scaleIn p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-error-light flex items-center justify-center mx-auto mb-4">
              <Trash2 size={20} className="text-error" />
            </div>
            <h3 className="text-base font-semibold text-text-primary dark:text-stone-100 mb-2">Excluir produto?</h3>
            <p className="text-sm text-text-secondary dark:text-stone-400 mb-1">Esta ação não pode ser desfeita.</p>
            <p className="text-xs text-text-muted dark:text-stone-500 mb-6">
              Os materiais vinculados serão removidos. Pedidos e orçamentos que já usaram este produto serão preservados.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteId(null)}
                disabled={deleteMutation.isPending}
                className="btn-secondary flex-1">Cancelar</button>
              <button
                onClick={() => deleteMutation.mutate(deleteId!)}
                disabled={deleteMutation.isPending}
                className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white bg-error hover:opacity-90 disabled:opacity-50">
                {deleteMutation.isPending && <Loader2 size={14} className="animate-spin" />}
                {deleteMutation.isPending ? 'Verificando...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportModal && companyId && (
        <ImportCatalogModal companyId={companyId} onClose={() => setShowImportModal(false)} />
      )}

      {showImportCsvModal && companyId && (
        <ImportProductsCsvModal companyId={companyId} onClose={() => setShowImportCsvModal(false)} />
      )}
    </div>
  )
}

/* ─────────────────────────────────────────────
   Essencial/Basic: grid de blocos com foto do produto
   (projeto "Reestruturação do Precy Essencial", seção 3) —
   nunca renderizado pro Pro, que mantém a tabela original.
───────────────────────────────────────────── */
function ProdutosEssencialGrid({
  isLoading, filtered, primaryImages, fmt, safeNum, productTypeLabel,
  onView, onDuplicate, duplicating, onDelete, onToggleCatalog, togglingCatalogId, onNew,
}: any) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="card p-0 overflow-hidden animate-pulse">
            <div className="aspect-square bg-stone-100 dark:bg-white/5" />
            <div className="p-3 space-y-2">
              <div className="h-3 w-3/4 bg-stone-100 dark:bg-white/5 rounded" />
              <div className="h-3 w-1/2 bg-stone-100 dark:bg-white/5 rounded" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (filtered.length === 0) {
    return (
      <EmptyState icon={Package} title="Nenhum produto cadastrado"
        description="Cadastre seus produtos para usar em pedidos, orçamentos e no catálogo online."
        action={{ label: '+ Novo Produto', onClick: onNew }} />
    )
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {filtered.map((p: Product) => {
        const photo = primaryImages?.[p.id]
        return (
          <div key={p.id}
            className="card p-0 overflow-hidden group cursor-pointer hover:shadow-md transition-shadow"
            onClick={() => onView(p)}
          >
            <div className="aspect-square bg-primary-50 dark:bg-primary/10 relative flex items-center justify-center overflow-hidden">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt={p.name} className="w-full h-full object-cover" />
              ) : (
                <Package size={32} className="text-primary/40" />
              )}
              <span className={clsx(
                'absolute top-2 left-2 badge text-[9px]',
                p.is_published_catalog ? 'badge-success' : 'bg-white/90 dark:bg-black/60 text-text-secondary dark:text-stone-300'
              )}>
                {p.is_published_catalog ? 'Publicado' : 'Não publicado'}
              </span>
            </div>
            <div className="p-3">
              <p className="text-sm font-semibold text-text-primary dark:text-stone-100 leading-snug line-clamp-2 min-h-[2.5em]">{p.name}</p>
              <div className="flex items-center justify-between mt-1.5">
                <span className="badge badge-primary text-[9px]">{p.category}</span>
                <span className="text-sm font-bold text-primary">{fmt(p.final_price)}</span>
              </div>
              <div className="flex items-center gap-1 mt-2.5 pt-2.5 border-t border-border dark:border-border-dark" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                <button onClick={() => onView(p)}
                  className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium rounded-lg border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-colors">
                  <Edit2 size={11} /> Editar
                </button>
                <button
                  onClick={() => onToggleCatalog(p)}
                  disabled={togglingCatalogId === p.id}
                  title={p.is_published_catalog ? 'Despublicar do catálogo' : 'Publicar no catálogo'}
                  className="p-1.5 rounded-lg text-text-muted hover:text-success hover:bg-success-light transition-colors disabled:opacity-50"
                >
                  {togglingCatalogId === p.id
                    ? <Loader2 size={13} className="animate-spin" />
                    : <Globe size={13} className={p.is_published_catalog ? 'text-success' : undefined} />}
                </button>
                <button onClick={() => onDuplicate(p)} disabled={duplicating}
                  className="p-1.5 rounded-lg text-text-muted hover:text-info hover:bg-info-light transition-colors" title="Duplicar">
                  <Copy size={13} />
                </button>
                <button onClick={() => onDelete(p.id)}
                  className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-colors" title="Excluir">
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
