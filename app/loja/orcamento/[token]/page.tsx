'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Image from 'next/image'
import {
  CheckCircle2, XCircle, Clock, Copy, Check, Package,
  Truck, CreditCard, AlertTriangle, Building2, X as CloseIcon,
  MapPin, FileText, Download, Printer,
} from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'
import { pixTypeLabel } from '@/lib/company/pix'
import { formatDimDisplay } from '@/lib/utils/dimensions'
import { getFileKind, getDownloadUrl } from '@/lib/utils/fileIcons'
import { generatePublicBudgetPDF } from '@/lib/pdf/generatePublicBudgetPDF'
import type { PaymentConditionsSnapshot } from '@/lib/orders/paymentConditions'

interface BudgetItemVariationOut {
  id: string
  label: string
  quantity: number
  total_price: number
}

interface BudgetItemOut {
  id: string
  name: string
  description: string | null
  quantity: number
  unit_price: number
  subtotal: number
  variant_label: string | null
  finishings: string[] | null
  finishing_type: string | null
  width: number | null
  height: number | null
  area: number | null
  measurement_unit: string | null
  technical_notes: string | null
  image: string | null
  variations: BudgetItemVariationOut[] | null
  selected_variation_id: string | null
}

interface BudgetOut {
  id: string
  budget_number: string
  status: string
  subtotal: number
  discount: number
  total: number
  notes: string | null
  valid_until: string | null
  created_at: string
  payment_method: string | null
  pay_condition: string | null
  installments: number | null
  signal_amount: number | null
  delivery_type: string | null
  delivery_fee: number | null
  delivery_addr: string | null
  delivery_days: string | null
  production_days: string | null
  prazo_type: string | null
  prazo_dias: number | null
  prazo_due_date: string | null
  payment_status: string
  payment_pix_enabled: boolean
  payment_card_enabled: boolean
  payment_choice: { method: 'pix' | 'cartao'; installments: number; installment_amount: number; total: number; original_value: number } | null
  approved_at: string | null
  rejected_at: string | null
  rejection_reason: string | null
  converted: boolean
  is_expired: boolean
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  customer_cpf_cnpj: string | null
  customer_city: string | null
  customer_state: string | null
  customer_address: string | null
}

interface CompanyOut {
  name: string
  email: string | null
  phone: string | null
  cnpj: string | null
  logo_url: string | null
  primary_color: string
  secondary_color: string
  pickup_address_lines: string[]
}

interface PixOut {
  key: string
  type: string | null
  label: string | null
  amount: number
  payload: string
  qrCodeBase64: string
}

interface ArtFileOut {
  file_name: string
  file_url: string
  file_size: number | null
  is_image: boolean
}

interface ApiResponse {
  budget: BudgetOut
  company: CompanyOut
  items: BudgetItemOut[]
  art_files: ArtFileOut[]
  pix: PixOut | null
  payment_conditions: PaymentConditionsSnapshot | null
}

const STATUS_LABELS: Record<string, { label: string; icon: typeof Clock; className: string }> = {
  sent: { label: 'Aguardando sua análise', icon: Clock, className: 'text-amber-600 dark:text-amber-400' },
  viewed: { label: 'Aguardando sua análise', icon: Clock, className: 'text-amber-600 dark:text-amber-400' },
  approved: { label: 'Aprovado', icon: CheckCircle2, className: 'text-emerald-600 dark:text-emerald-400' },
  rejected: { label: 'Reprovado', icon: XCircle, className: 'text-red-600 dark:text-red-400' },
  converted: { label: 'Aprovado', icon: CheckCircle2, className: 'text-emerald-600 dark:text-emerald-400' },
}

const DELIVERY_LABELS: Record<string, string> = {
  pickup: 'Retirada',
  delivery: 'Entrega',
  motoboy: 'Motoboy',
  correios: 'Correios',
  carrier: 'Transportadora',
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        } catch { /* clipboard indisponível — ignora */ }
      }}
      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-medium bg-stone-900 text-white hover:bg-stone-800 dark:bg-white dark:text-stone-900 transition-colors w-full sm:w-auto"
    >
      {copied ? <Check size={16} /> : <Copy size={16} />}
      {copied ? 'Copiado!' : label}
    </button>
  )
}

function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <button className="absolute top-4 right-4 text-white" onClick={onClose} aria-label="Fechar">
        <CloseIcon size={28} />
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="max-w-full max-h-full object-contain rounded-lg" onClick={e => e.stopPropagation()} />
    </div>
  )
}

function paymentConditionText(b: BudgetOut, scale = 1): string {
  const base = b.payment_method || ''
  if (b.pay_condition === 'avista') return (base ? base + ' — ' : '') + 'À vista'
  if (b.pay_condition === 'parcelado' && b.installments && b.installments > 1) {
    return (base ? base + ' — ' : '') + `${b.installments}x de ${formatCurrency((b.total * scale) / b.installments)}`
  }
  if (b.pay_condition === 'entrada' && b.signal_amount) {
    const pct = b.total > 0 ? Math.round((Number(b.signal_amount) / b.total) * 1000) / 10 : 0
    return (base ? base + ' — ' : '') + `Entrada de ${formatCurrency(Number(b.signal_amount) * scale)} (${pct}%)`
  }
  if (b.pay_condition === 'prazo') {
    if (b.prazo_type === 'data' && b.prazo_due_date) return 'Até ' + new Date(b.prazo_due_date).toLocaleDateString('pt-BR')
    if (b.prazo_dias) return `${b.prazo_dias} dias`
    return 'A prazo'
  }
  return base || b.pay_condition || ''
}

export default function OrcamentoPublicoPage() {
  const { token } = useParams<{ token: string }>()
  const qc = useQueryClient()
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [confirmAction, setConfirmAction] = useState<'approve' | 'reject' | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [resultMessage, setResultMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  // Variação escolhida pelo cliente por item (só itens com `variations`).
  // Inicializada com selected_variation_id já gravado (reabriu o link) ou
  // a 1ª variação (padrão), e o cliente pode trocar antes de aprovar.
  const [selections, setSelections] = useState<Record<string, string>>({})
  // Escolha do cliente entre PIX à vista e cartão de crédito parcelado —
  // só relevante quando o orçamento tem pelo menos uma modalidade habilitada.
  const [payMethodChoice, setPayMethodChoice] = useState<'pix' | 'cartao' | null>(null)
  const [cardInstallmentsChoice, setCardInstallmentsChoice] = useState(1)

  const { data, isLoading, error } = useQuery<ApiResponse>({
    queryKey: ['loja-orcamento-publico', token],
    queryFn: async () => {
      const res = await fetch(`/api/loja/orcamento/${token}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Orçamento não encontrado')
      return json
    },
    retry: false,
  })

  // Preenche a seleção padrão (1ª variação, ou a já escolhida antes caso o
  // cliente reabra o link) assim que os itens chegam — sem sobrescrever uma
  // escolha que o próprio cliente já tenha feito nesta visita.
  useEffect(() => {
    if (!data) return
    setSelections(prev => {
      let changed = false
      const next = { ...prev }
      for (const item of data.items) {
        if (item.variations && item.variations.length > 0 && !next[item.id]) {
          next[item.id] = item.selected_variation_id ?? item.variations[0].id
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [data])

  // Pré-seleciona a única modalidade disponível (quando só uma está ativa).
  useEffect(() => {
    if (!data?.payment_conditions || payMethodChoice) return
    const pc = data.payment_conditions
    if (pc.pix_enabled && !pc.card_enabled) setPayMethodChoice('pix')
    else if (pc.card_enabled && !pc.pix_enabled) { setPayMethodChoice('cartao'); setCardInstallmentsChoice(1) }
  }, [data, payMethodChoice])

  function effectiveItemSubtotal(item: BudgetItemOut): number {
    if (item.variations && item.variations.length > 0) {
      const selId = selections[item.id] ?? item.selected_variation_id ?? item.variations[0].id
      const v = item.variations.find(v => v.id === selId) ?? item.variations[0]
      return v.total_price
    }
    return item.subtotal
  }

  async function submitDecision(action: 'approve' | 'reject') {
    setSubmitting(true)
    try {
      const path = action === 'approve' ? 'aprovar' : 'reprovar'
      const paymentChoice = action === 'approve' && payMethodChoice
        ? { method: payMethodChoice, installments: payMethodChoice === 'cartao' ? cardInstallmentsChoice : 1 }
        : undefined
      const res = await fetch(`/api/loja/orcamento/${token}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: action === 'reject'
          ? JSON.stringify({ reason: rejectReason })
          : JSON.stringify({ selections, paymentChoice }),
      })
      const json = await res.json()
      if (!res.ok) {
        setResultMessage({ type: 'error', text: json.error ?? 'Não foi possível concluir a ação.' })
      } else if (action === 'approve') {
        setResultMessage(json.alreadyApproved
          ? { type: 'success', text: 'Este orçamento já havia sido aprovado.' }
          : { type: 'success', text: 'Orçamento aprovado! Em breve entraremos em contato.' })
      } else {
        setResultMessage({ type: 'success', text: 'Orçamento reprovado. Obrigado pelo retorno.' })
      }
      qc.invalidateQueries({ queryKey: ['loja-orcamento-publico', token] })
    } catch {
      setResultMessage({ type: 'error', text: 'Erro de conexão. Tente novamente.' })
    } finally {
      setSubmitting(false)
      setConfirmAction(null)
    }
  }

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">Carregando orçamento…</div>
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-2 px-4 text-center">
        <AlertTriangle size={32} className="text-stone-400" />
        <p className="text-base font-medium text-stone-700 dark:text-stone-300">Orçamento não encontrado</p>
        <p className="text-sm text-stone-500">Verifique se o link está completo e correto.</p>
      </div>
    )
  }

  const { budget: b, company, items, art_files: artFiles, pix, payment_conditions: pc } = data
  const requiresPaymentChoice = !!pc && (pc.pix_enabled || pc.card_enabled) && !b.payment_choice

  // Quando "Cartão de crédito" está habilitado, o preço que o cliente vê (itens,
  // subtotal, total) passa a ser o valor já com o acréscimo do cartão — o PIX
  // aparece como desconto em relação a esse valor. Só PIX (sem cartão) não tem
  // valor de referência mais alto para comparar, então o total exibido continua
  // sendo o valor normal do orçamento. Isto é só apresentação: o valor original
  // gravado no orçamento nunca muda.
  const payDisplayScale = (pc?.card_enabled && Number(pc.original_value) > 0)
    ? Number(pc.card_total) / Number(pc.original_value)
    : 1
  const statusInfo = STATUS_LABELS[b.status] ?? STATUS_LABELS.sent
  const StatusIcon = statusInfo.icon
  const finalized = b.status === 'approved' || b.status === 'converted' || b.status === 'rejected'
  const canDecide = !finalized && !resultMessage

  // Enquanto o cliente ainda pode decidir, o total exibido reflete a variação
  // escolhida em cada item (pode mudar antes de aprovar). Depois de
  // aprovado/convertido, usa o total já gravado (a conversão em pedido já
  // consolidou o valor da variação escolhida).
  const hasAnyVariation = items.some(i => (i.variations?.length ?? 0) > 0)
  const effectiveSubtotalRaw = canDecide && hasAnyVariation
    ? items.reduce((s, i) => s + effectiveItemSubtotal(i), 0)
    : b.subtotal
  const effectiveTotalRaw = canDecide && hasAnyVariation
    ? Math.max(0, effectiveSubtotalRaw + (Number(b.delivery_fee) || 0) - (Number(b.discount) || 0))
    : b.total
  const effectiveSubtotal = effectiveSubtotalRaw * payDisplayScale
  const effectiveTotal = payDisplayScale !== 1 ? Number(pc!.card_total) : effectiveTotalRaw

  // Quando a "Forma de pagamento" clássica já diz PIX ou Cartão, a entrada/saldo
  // é calculada em cima do valor DAQUELE método (PIX com desconto ou cartão com
  // acréscimo), e não do valor "vitrine" usado no total exibido acima.
  const paymentMethodLower = String(b.payment_method ?? '').toLowerCase()
  const classicBasisTotal = pc && paymentMethodLower.includes('pix') && pc.pix_enabled
    ? Number(pc.pix_total)
    : pc && paymentMethodLower.includes('cart') && pc.card_enabled
    ? Number(pc.card_total)
    : effectiveTotal
  const sigPctRaw = effectiveTotalRaw > 0 && b.pay_condition === 'entrada'
    ? (Number(b.signal_amount) || 0) / effectiveTotalRaw
    : 0
  const sig = classicBasisTotal * sigPctRaw
  const sigPct = Math.round(sigPctRaw * 1000) / 10
  const remaining = Math.max(0, classicBasisTotal - sig)
  const classicScale = effectiveTotalRaw > 0 ? classicBasisTotal / effectiveTotalRaw : 1

  const hasPaymentOrDelivery = !!(b.payment_method || b.pay_condition || b.delivery_type || b.production_days || b.delivery_days)
  const hasClientInfo = !!(b.customer_name || b.customer_phone || b.customer_email || b.customer_cpf_cnpj || b.customer_city || b.customer_address)

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100">
      <header
        className="py-6 px-4 text-white"
        style={{ backgroundColor: company.primary_color || '#8B6C4F' }}
      >
        <div className="max-w-2xl mx-auto flex items-start gap-3">
          {company.logo_url ? (
            <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-white/10 flex-shrink-0">
              <Image src={company.logo_url} alt={company.name} fill sizes="48px" className="object-contain" />
            </div>
          ) : (
            <div className="w-12 h-12 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
              <Building2 size={22} />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-bold break-words leading-snug">{company.name}</h1>
            <p className="text-xs opacity-80 break-words leading-relaxed mt-0.5">
              {[company.cnpj ? `CNPJ: ${company.cnpj}` : null, company.phone, company.email].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6 space-y-5">
        {/* Cabeçalho do orçamento */}
        <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm space-y-2">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <h2 className="text-lg font-bold break-words">Orçamento {b.budget_number}</h2>
            <span className={`inline-flex items-center gap-1.5 text-sm font-medium flex-shrink-0 ${statusInfo.className}`}>
              <StatusIcon size={16} /> {statusInfo.label}
            </span>
          </div>
          <div className="text-sm text-stone-500 dark:text-stone-400 space-y-0.5">
            <p>Emitido em {new Date(b.created_at).toLocaleDateString('pt-BR')}</p>
            {b.valid_until && (
              <p className={b.is_expired ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                Válido até {new Date(b.valid_until).toLocaleDateString('pt-BR')}
                {b.is_expired ? ' — vencido' : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => generatePublicBudgetPDF(data as any)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-medium bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-200 hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors w-full sm:w-auto"
          >
            <Printer size={16} /> Imprimir / Salvar PDF
          </button>
        </div>

        {/* Dados do cliente */}
        {hasClientInfo && (
          <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-stone-400 mb-3">Dados do Cliente</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-400 mb-1">Cliente</p>
                <p className="font-medium break-words">{b.customer_name || '—'}</p>
                {b.customer_cpf_cnpj && <p className="text-xs text-stone-500 mt-0.5 break-words">CPF/CNPJ: {b.customer_cpf_cnpj}</p>}
                {b.customer_address && <p className="text-xs text-stone-500 mt-0.5 break-words">{b.customer_address}</p>}
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-400 mb-1">Contato</p>
                <p className="font-medium break-words">{b.customer_phone || '—'}</p>
                {b.customer_email && <p className="text-xs text-stone-500 mt-0.5 break-words">{b.customer_email}</p>}
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-400 mb-1">Localidade</p>
                <p className="font-medium break-words">
                  {[b.customer_city, b.customer_state].filter(Boolean).join(' / ') || '—'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Itens */}
        <div className="bg-white dark:bg-stone-900 rounded-xl shadow-sm divide-y divide-stone-100 dark:divide-stone-800">
          {items.map((item, idx) => {
            const dim = item.width && item.height
              ? formatDimDisplay(Number(item.width), Number(item.height), item.measurement_unit || 'm')
              : null
            const finishings = (item.finishings ?? []).filter(Boolean)
            const hasVariations = (item.variations?.length ?? 0) > 0
            const selectedVarId = hasVariations ? (selections[item.id] ?? item.selected_variation_id ?? item.variations![0].id) : null
            const itemSubtotal = effectiveItemSubtotal(item) * payDisplayScale
            return (
              <div key={item.id} className="flex gap-3 p-4">
                <span className="text-xs text-stone-300 dark:text-stone-600 w-4 flex-shrink-0 pt-0.5">{idx + 1}</span>
                {item.image && (
                  <button
                    type="button"
                    onClick={() => setLightboxSrc(item.image)}
                    className="relative w-16 h-16 rounded-lg overflow-hidden bg-stone-100 dark:bg-stone-800 flex-shrink-0"
                  >
                    <Image src={item.image} alt={item.name} fill sizes="64px" className="object-contain" />
                  </button>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-sm break-words">{item.name}</p>
                    <p className="text-sm font-semibold whitespace-nowrap flex-shrink-0">{formatCurrency(itemSubtotal)}</p>
                  </div>
                  {item.variant_label && <p className="text-xs text-stone-500 break-words mt-0.5">{item.variant_label}</p>}
                  {item.description && <p className="text-xs text-stone-500 mt-0.5 break-words">{item.description}</p>}
                  {dim && <p className="text-xs text-stone-500 mt-1 break-words">📐 Medidas: {dim}</p>}
                  {finishings.length > 0 && <p className="text-xs text-stone-500 mt-1 break-words">✂ Acabamento: {finishings.join(' · ')}</p>}
                  {item.finishing_type && <p className="text-xs text-stone-500 mt-1 break-words">📦 Finalização: {item.finishing_type}</p>}
                  {item.technical_notes && <p className="text-xs text-stone-500 italic mt-1 break-words">ℹ {item.technical_notes}</p>}
                  {hasVariations ? (
                    <div className="mt-2 space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-stone-400">Escolha uma opção</p>
                      {item.variations!.map(v => {
                        const isSel = v.id === selectedVarId
                        return (
                          <button
                            key={v.id}
                            type="button"
                            disabled={!canDecide}
                            onClick={() => setSelections(prev => ({ ...prev, [item.id]: v.id }))}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-colors ${
                              isSel
                                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-600'
                                : 'border-stone-200 dark:border-stone-700 hover:border-stone-300 dark:hover:border-stone-600'
                            } ${canDecide ? '' : 'cursor-default'}`}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              {isSel ? <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 flex-shrink-0" /> : <span className="w-[13px] h-[13px] rounded-full border border-stone-300 dark:border-stone-600 flex-shrink-0" />}
                              <span className="break-words font-medium">{v.label || `${v.quantity} un.`}</span>
                              <span className="text-stone-400">({v.quantity} un.)</span>
                            </span>
                            <span className="font-semibold whitespace-nowrap flex-shrink-0">{formatCurrency(v.total_price * payDisplayScale)}</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-stone-500 mt-1">
                      {item.quantity}x {formatCurrency(item.unit_price * payDisplayScale)}
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Totais e condições */}
        <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm space-y-1.5 text-sm">
          <div className="flex justify-between text-stone-500 dark:text-stone-400">
            <span>Subtotal</span><span>{formatCurrency(effectiveSubtotal)}</span>
          </div>
          {b.discount > 0 && (
            <div className="flex justify-between text-stone-500 dark:text-stone-400">
              <span>Desconto</span><span>- {formatCurrency(Number(b.discount) * payDisplayScale)}</span>
            </div>
          )}
          {!!b.delivery_fee && (
            <div className="flex justify-between text-stone-500 dark:text-stone-400">
              <span>Frete</span><span>{formatCurrency(Number(b.delivery_fee) * payDisplayScale)}</span>
            </div>
          )}
          <div className="flex justify-between text-lg font-bold pt-1.5 border-t border-stone-100 dark:border-stone-800">
            <span>Total</span><span>{formatCurrency(effectiveTotal)}</span>
          </div>

          {sig > 0 && (
            <div className="pt-1.5 space-y-1 text-sm">
              <div className="flex justify-between font-medium">
                <span>Entrada a pagar ({sigPct}%)</span><span>{formatCurrency(sig)}</span>
              </div>
              <div className="flex justify-between font-medium">
                <span>Saldo a pagar ({Math.round((100 - sigPct) * 10) / 10}%)</span><span>{formatCurrency(remaining)}</span>
              </div>
            </div>
          )}

          {hasPaymentOrDelivery && (
            <div className="pt-2 space-y-1.5 text-xs text-stone-500 dark:text-stone-400 border-t border-stone-100 dark:border-stone-800 mt-1">
              {(b.payment_method || b.pay_condition) && (
                <p className="flex items-start gap-1.5"><CreditCard size={13} className="flex-shrink-0 mt-0.5" />
                  <span className="break-words">Pagamento: {paymentConditionText(b, classicScale)}</span>
                </p>
              )}
              {b.delivery_type === 'pickup' ? (
                <>
                  <p className="flex items-start gap-1.5"><MapPin size={13} className="flex-shrink-0 mt-0.5" /><span>Entrega: Retirada</span></p>
                  {company.pickup_address_lines.length > 0 ? (
                    <p className="pl-5 break-words">{company.pickup_address_lines.join(' - ')}</p>
                  ) : (
                    <p className="pl-5 text-red-500">Endereço da empresa não cadastrado</p>
                  )}
                </>
              ) : b.delivery_type ? (
                <p className="flex items-start gap-1.5"><Truck size={13} className="flex-shrink-0 mt-0.5" />
                  <span className="break-words">
                    Entrega: {DELIVERY_LABELS[b.delivery_type] || b.delivery_type}
                    {b.delivery_addr ? ` — ${b.delivery_addr}` : ''}
                  </span>
                </p>
              ) : null}
              {b.production_days && (
                <p className="flex items-start gap-1.5"><Package size={13} className="flex-shrink-0 mt-0.5" /><span>Produção: {b.production_days}</span></p>
              )}
              {b.delivery_days && (
                <p className="flex items-start gap-1.5"><Truck size={13} className="flex-shrink-0 mt-0.5" /><span>Prazo de entrega: {b.delivery_days}</span></p>
              )}
            </div>
          )}

          {b.notes && (
            <div className="pt-2 mt-2 border-t border-stone-100 dark:border-stone-800">
              <p className="text-xs font-medium text-stone-600 dark:text-stone-300 mb-0.5">Observações</p>
              <p className="text-xs text-stone-500 dark:text-stone-400 whitespace-pre-wrap break-words">{b.notes}</p>
            </div>
          )}
        </div>

        {/* Condições de pagamento (PIX à vista / Cartão parcelado) */}
        {pc && (pc.pix_enabled || pc.card_enabled) && (
          <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm space-y-3">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-stone-400">Formas de pagamento</h3>

            {b.payment_choice ? (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm">
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                  {b.payment_choice.method === 'pix' ? 'PIX à vista' : `Cartão de crédito — ${b.payment_choice.installments}x de ${formatCurrency(b.payment_choice.installment_amount)}`}
                </p>
                <p className="text-emerald-700/80 dark:text-emerald-300/80">Total: {formatCurrency(b.payment_choice.total)}</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {pc.pix_enabled && (
                  <button type="button" disabled={!canDecide}
                    onClick={() => setPayMethodChoice('pix')}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-left text-sm transition-colors ${
                      payMethodChoice === 'pix'
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-600'
                        : 'border-stone-200 dark:border-stone-700 hover:border-stone-300 dark:hover:border-stone-600'
                    } ${canDecide ? '' : 'cursor-default opacity-70'}`}>
                    <span className="flex items-center gap-2">
                      {payMethodChoice === 'pix' ? <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 flex-shrink-0" /> : <span className="w-[15px] h-[15px] rounded-full border border-stone-300 dark:border-stone-600 flex-shrink-0" />}
                      <span>
                        <span className="font-semibold block">PIX à vista</span>
                        {pc.card_enabled && (
                          <span className="text-xs text-stone-500">Com desconto de {pc.rates.pix_discount_percent}%</span>
                        )}
                      </span>
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">{formatCurrency(pc.card_enabled ? pc.pix_total : pc.original_value)}</span>
                  </button>
                )}
                {pc.card_enabled && (
                  <div className={`rounded-lg border p-3 transition-colors ${
                    payMethodChoice === 'cartao'
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-600'
                      : 'border-stone-200 dark:border-stone-700'
                  }`}>
                    <button type="button" disabled={!canDecide}
                      onClick={() => setPayMethodChoice('cartao')}
                      className={`w-full flex items-center justify-between gap-2 text-left text-sm ${canDecide ? '' : 'cursor-default opacity-70'}`}>
                      <span className="flex items-center gap-2">
                        {payMethodChoice === 'cartao' ? <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 flex-shrink-0" /> : <span className="w-[15px] h-[15px] rounded-full border border-stone-300 dark:border-stone-600 flex-shrink-0" />}
                        <span>
                          <span className="font-semibold block">Cartão de crédito</span>
                          {pc.max_installments > 1 && (
                            <span className="text-xs text-stone-500">Em até {pc.max_installments}x</span>
                          )}
                        </span>
                      </span>
                      <span className="font-bold whitespace-nowrap">{formatCurrency(pc.card_total)}</span>
                    </button>
                    {payMethodChoice === 'cartao' && (
                      <div className="mt-2.5 pt-2.5 border-t border-emerald-200 dark:border-emerald-800 flex flex-wrap gap-1.5">
                        {pc.installment_options.map(o => (
                          <button key={o.count} type="button" disabled={!canDecide}
                            onClick={() => setCardInstallmentsChoice(o.count)}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                              cardInstallmentsChoice === o.count
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                            }`}>
                            {o.count}x de {formatCurrency(o.installment_amount)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* PIX */}
        <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm">
          <h3 className="font-bold text-sm mb-3">Pagamento via Pix</h3>
          {pix ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="text-2xl font-bold" style={{ color: company.primary_color }}>
                {formatCurrency(pix.amount)}
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={pix.qrCodeBase64} alt="QR Code Pix" className="w-48 h-48 rounded-lg border border-stone-200 dark:border-stone-700" />
              <div className="text-xs text-stone-500 dark:text-stone-400 space-y-0.5">
                {pix.label && <p className="break-words">Beneficiário: <b className="text-stone-700 dark:text-stone-200">{pix.label}</b></p>}
                <p className="break-all">Chave {pixTypeLabel(pix.type)}: <b className="text-stone-700 dark:text-stone-200">{pix.key}</b></p>
              </div>
              <div className="w-full">
                <CopyButton value={pix.key} label="Copiar chave Pix" />
              </div>
            </div>
          ) : (
            <p className="text-sm text-stone-500">Esta empresa ainda não configurou uma chave Pix para pagamento online. Entre em contato para combinar a forma de pagamento.</p>
          )}
        </div>

        {/* Arte enviada pelo cliente */}
        {artFiles.length > 0 && (
          <div className="bg-white dark:bg-stone-900 rounded-xl p-4 shadow-sm">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-stone-400 mb-3">Arte enviada pelo cliente</h3>
            <div className="flex flex-wrap gap-3">
              {artFiles.map((f, idx) => {
                if (f.is_image) {
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setLightboxSrc(f.file_url)}
                      className="flex flex-col rounded-lg overflow-hidden border border-stone-200 dark:border-stone-700 w-28"
                    >
                      <span className="relative w-28 h-28 bg-stone-100 dark:bg-stone-800 block">
                        <Image src={f.file_url} alt={f.file_name} fill sizes="112px" className="object-contain" />
                      </span>
                      <span className="text-[10px] text-stone-500 px-1.5 py-1 break-all leading-tight">{f.file_name}</span>
                    </button>
                  )
                }
                const kind = getFileKind(f.file_name)
                return (
                  <a
                    key={idx}
                    href={getDownloadUrl(f.file_url, f.file_name)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col items-center justify-center gap-1 rounded-lg border border-stone-200 dark:border-stone-700 w-28 h-28 bg-stone-50 dark:bg-stone-800 text-center px-2"
                  >
                    <kind.Icon size={22} className="text-stone-400" />
                    <span className="text-[10px] font-semibold text-stone-500">{kind.label}</span>
                    <span className="text-[9px] text-stone-400 flex items-center gap-0.5"><Download size={10} />baixar</span>
                  </a>
                )
              })}
            </div>
          </div>
        )}

        {/* Mensagem de resultado */}
        {resultMessage && (
          <div className={`rounded-xl p-4 text-sm font-medium ${resultMessage.type === 'success' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'}`}>
            {resultMessage.text}
          </div>
        )}

        {/* Já decidido anteriormente */}
        {!resultMessage && b.status === 'approved' && b.approved_at && (
          <div className="rounded-xl p-4 text-sm font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            Este orçamento foi aprovado em {new Date(b.approved_at).toLocaleString('pt-BR')}.
          </div>
        )}
        {!resultMessage && b.status === 'rejected' && b.rejected_at && (
          <div className="rounded-xl p-4 text-sm font-medium bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300">
            Este orçamento foi reprovado em {new Date(b.rejected_at).toLocaleString('pt-BR')}.
            {b.rejection_reason && <> Motivo: {b.rejection_reason}</>}
          </div>
        )}

        {/* Ações */}
        {canDecide && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-6">
            <button
              type="button"
              disabled={b.is_expired || requiresPaymentChoice}
              onClick={() => setConfirmAction('approve')}
              className="py-3.5 rounded-xl font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {b.is_expired ? 'Orçamento vencido' : 'Aprovar orçamento'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction('reject')}
              className="py-3.5 rounded-xl font-semibold text-stone-700 dark:text-stone-200 bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
            >
              Reprovar orçamento
            </button>
            {b.is_expired && (
              <p className="sm:col-span-2 text-xs text-center text-stone-500">
                Orçamento vencido — entre em contato com a empresa para revalidação.
              </p>
            )}
            {!b.is_expired && requiresPaymentChoice && (
              <p className="sm:col-span-2 text-xs text-center text-amber-600 dark:text-amber-400">
                Escolha uma forma de pagamento acima antes de aprovar.
              </p>
            )}
          </div>
        )}

        <p className="text-center text-[11px] text-stone-400 flex items-center justify-center gap-1 pb-4">
          <FileText size={11} /> Documento comercial — sem validade fiscal como Nota Fiscal.
        </p>
      </main>

      {lightboxSrc && <Lightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}

      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white dark:bg-stone-900 rounded-2xl sm:rounded-xl p-5 w-full sm:max-w-sm space-y-4">
            <h3 className="font-bold text-base">
              {confirmAction === 'approve' ? 'Confirmar aprovação do orçamento?' : 'Confirmar reprovação do orçamento?'}
            </h3>
            {confirmAction === 'reject' && (
              <textarea
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="Motivo (opcional)"
                maxLength={500}
                rows={3}
                className="w-full rounded-lg border border-stone-200 dark:border-stone-700 bg-transparent p-2.5 text-sm"
              />
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={submitting}
                className="flex-1 py-2.5 rounded-lg font-medium text-sm bg-stone-100 dark:bg-stone-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => submitDecision(confirmAction)}
                disabled={submitting}
                className={`flex-1 py-2.5 rounded-lg font-medium text-sm text-white disabled:opacity-50 ${confirmAction === 'approve' ? 'bg-emerald-600' : 'bg-red-600'}`}
              >
                {submitting ? 'Enviando…' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
