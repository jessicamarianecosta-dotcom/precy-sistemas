'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useToast } from '@/components/ui/Toaster'
import { useCompanyId } from '@/hooks/useCompanyId'
import { clsx } from 'clsx'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { formatCurrency } from '@/lib/utils/format'
import {
  ArrowLeft, Edit2, Download, Share2, Copy, ShoppingBag, Trash2, Loader2,
  User, Package, CreditCard, Truck, Eye, CheckCircle, Clock, Send, XCircle,
  Paperclip, ExternalLink, MessageCircle, Check, Monitor, X, Info, MoreVertical,
} from 'lucide-react'
import {
  isDesktopForWhatsapp, getDesktopWhatsappMode, setDesktopWhatsappMode,
  normalizePhoneToWhatsapp, openWhatsappConversation,
  type DesktopWhatsappMode,
} from '@/lib/orders/whatsapp'
import { useEffect } from 'react'
import {
  DEFAULT_PAYMENT_CONDITION_RATES, type PaymentConditionRates,
  buildPaymentConditionsSnapshot,
} from '@/lib/orders/paymentConditions'

const STATUS_CONFIG: Record<string,{label:string;badge:string;icon:React.ElementType}> = {
  draft:     { label:'Rascunho',     badge:'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300',    icon:Clock       },
  sent:      { label:'Enviado',      badge:'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',     icon:Send        },
  viewed:    { label:'Visualizado',  badge:'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300', icon:Eye     },
  approved:  { label:'Aprovado',   badge:'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', icon:CheckCircle },
  rejected:  { label:'Recusado',  badge:'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',          icon:XCircle     },
  converted: { label:'Convertido', badge:'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300', icon:CheckCircle },
}
function fmt(v:number){ return formatCurrency(v) }

interface Props {
  budgetId: string
  onEdit: () => void
}

/**
 * Visualização completa (somente leitura) de um orçamento — abre ao clicar
 * num orçamento na listagem. "Editar" leva ao modo de edição (BudgetFormPage),
 * no mesmo lugar; aqui ficam as demais ações (PDF, compartilhar, duplicar,
 * converter em pedido, excluir), preservadas da listagem.
 */
export function BudgetView({ budgetId, onEdit }: Props) {
  const supabase = createClient(), qc = useQueryClient(), { toast } = useToast(), { companyId } = useCompanyId()
  const router = useRouter()
  const [companyData,setCompanyData]=useState<Record<string,unknown>|null>(null)
  const [generating,setGenerating]=useState(false)
  const [converting,setConverting]=useState(false)
  const [duplicating,setDuplicating]=useState(false)
  const [deleting,setDeleting]=useState(false)
  const [confirmDelete,setConfirmDelete]=useState(false)
  const [showShare,setShowShare]=useState(false)
  const [linkCopied,setLinkCopied]=useState(false)
  const [markingPaid,setMarkingPaid]=useState(false)
  const [isDesktop,setIsDesktop]=useState(false)
  const [desktopWaMode,setDesktopWaModeState]=useState<DesktopWhatsappMode>('web')
  const [showMoreMenu,setShowMoreMenu]=useState(false)

  useEffect(()=>{
    setIsDesktop(isDesktopForWhatsapp())
    setDesktopWaModeState(getDesktopWhatsappMode())
  },[])
  useEffect(()=>{
    async function load(){
      const {data:{user}}=await supabase.auth.getUser()
      if(!user)return
      const r:any=await supabase.from('companies').select('*').eq('user_id',user.id).single()
      if(r?.data?.id)setCompanyData(r.data)
    }
    load()
  },[])

  const {data:budget,isLoading,refetch}=useQuery<any>({
    queryKey:['budget-detail',budgetId],
    queryFn:async()=>{
      const r:any=await supabase.from('budgets').select('*,customers(id,name,email,phone,city,state,cpf_cnpj,address)').eq('id',budgetId).single()
      if(r.error)throw r.error
      return r.data
    },
  })
  const {data:items}=useQuery<any[]>({
    queryKey:['budget-detail-items',budgetId],
    queryFn:async()=>{
      const r:any=await supabase.from('budget_items').select('*').eq('budget_id',budgetId).order('created_at')
      return r?.data??[]
    },
  })
  const {data:itemFiles}=useQuery<any[]>({
    queryKey:['budget-item-files',budgetId],
    queryFn:async()=>{
      const r:any=await supabase.from('budget_item_files').select('*').eq('budget_id',budgetId).order('created_at',{ascending:false})
      return r?.data??[]
    },
  })
  const {data:companyPayCondSettings}=useQuery<any|null>({
    queryKey:['payment-condition-settings',companyId],enabled:!!companyId,
    queryFn:async()=>{
      const r:any=await supabase.from('payment_condition_settings').select('*').eq('company_id',companyId!).maybeSingle()
      return r?.data??null
    },
  })
  const liveRates:PaymentConditionRates = companyPayCondSettings ? {
    card_surcharge_percent: Number(companyPayCondSettings.card_surcharge_percent)||0,
    pix_discount_percent:   Number(companyPayCondSettings.pix_discount_percent)||0,
    min_installment_amount: Number(companyPayCondSettings.min_installment_amount)||100,
    max_installments_cap:   Number(companyPayCondSettings.max_installments_cap)||6,
    installment_tiers:      Array.isArray(companyPayCondSettings.installment_tiers)&&companyPayCondSettings.installment_tiers.length>0
      ? companyPayCondSettings.installment_tiers : DEFAULT_PAYMENT_CONDITION_RATES.installment_tiers,
  } : DEFAULT_PAYMENT_CONDITION_RATES
  const filesByItem=(itemFiles??[]).reduce((acc:Record<string,any>,f:any)=>{
    if(!acc[f.budget_item_id])acc[f.budget_item_id]=f
    return acc
  },{})

  function publicBudgetUrl(b: any): string {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    return `${origin}/loja/orcamento/${b.public_token}`
  }
  function changeDesktopWaMode(mode: DesktopWhatsappMode) {
    setDesktopWhatsappMode(mode)
    setDesktopWaModeState(mode)
  }
  async function openShare() {
    setLinkCopied(false)
    if (budget.status === 'draft') {
      await (supabase.from('budgets') as any).update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', budget.id)
      refetch()
    }
    setShowShare(true)
  }
  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(publicBudgetUrl(budget))
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2000)
    } catch { /* clipboard indisponível */ }
  }
  function shareOnWhatsApp() {
    const customerName = (budget.customers as any)?.name ?? ''
    const text = `Olá${customerName ? ' ' + customerName : ''}! Segue o orçamento ${budget.budget_number || ''} para sua análise: ${publicBudgetUrl(budget)}`
    const phoneDigits = normalizePhoneToWhatsapp((budget.customers as any)?.phone)
    if (phoneDigits) { openWhatsappConversation(phoneDigits, text); return }
    const encodedText = encodeURIComponent(text)
    if (isDesktop && desktopWaMode === 'app') {
      const appUrl = `whatsapp://send?text=${encodedText}`
      let switched = false
      const onHide = () => { switched = true }
      document.addEventListener('visibilitychange', onHide, { once: true })
      window.location.href = appUrl
      window.setTimeout(() => {
        document.removeEventListener('visibilitychange', onHide)
        if (!switched && !document.hidden) {
          const w = window.open(`https://web.whatsapp.com/send?text=${encodedText}`, '_blank')
          if (w) w.opener = null
        }
      }, 1200)
      return
    }
    const url = isDesktop ? `https://web.whatsapp.com/send?text=${encodedText}` : `https://wa.me/?text=${encodedText}`
    const w = window.open(url, '_blank')
    if (w) w.opener = null
  }
  async function handleMarkPaid() {
    setMarkingPaid(true)
    try {
      await (supabase.from('budgets') as any).update({ payment_status: 'paid' }).eq('id', budget.id)
      refetch()
      toast('success', 'Pagamento marcado como recebido.')
    } catch (err: unknown) {
      toast('error', `Erro: ${(err as Error).message}`)
    } finally { setMarkingPaid(false) }
  }

  async function handleGeneratePDF() {
    setGenerating(true)
    try {
      const [{generateBudgetPDF},{getBudgetItems},{getOrderArtFiles}] = await Promise.all([
        import('@/lib/pdf/generateBudgetPDF'),
        import('@/lib/pdf/getBudgetItems'),
        import('@/lib/pdf/getOrderArtFiles'),
      ])
      const { data: budgetFiles } = await (supabase.from('budget_item_files') as any)
        .select('id, file_name, file_url, file_path, file_size, mime_type')
        .eq('budget_id', budget.id)
      const convertedOrderId = budget?.converted_to_order_id as string | undefined
      const artFiles = (budgetFiles && budgetFiles.length > 0) ? budgetFiles : (convertedOrderId ? await getOrderArtFiles(convertedOrderId) : [])
      const { data: bi } = await (supabase.from('budget_items') as any)
        .select('*,products(name,description,category,width,height,area,measurement_unit,finishings,finishing_type,technical_notes)')
        .eq('budget_id', budget.id)
      const effectiveItems = getBudgetItems(budget, bi ?? [])
      await generateBudgetPDF({ budget, items: effectiveItems as any, company: companyData, artFiles })
    } catch (err) {
      console.error('[pdf]', err)
      toast('error', 'Erro ao gerar PDF.')
    } finally { setGenerating(false) }
  }

  async function handleConvertToOrder() {
    if (!companyId || converting) return
    if (budget.converted_to_order_id) {
      toast('info', 'Este orçamento já foi convertido. Abrindo o pedido vinculado…')
      router.push('/pedidos')
      return
    }
    setConverting(true)
    try {
      const res = await fetch(`/api/orcamentos/${budget.id}/converter`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Erro ao criar pedido')
      if (json.alreadyConverted) toast('info', 'Este orçamento já foi convertido. Abrindo o pedido vinculado…')
      else toast('success', `✔ Pedido ${json.orderNumber} criado com sucesso!`)
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      qc.invalidateQueries({ queryKey: ['orders', companyId] })
      qc.invalidateQueries({ queryKey: ['dashboard', companyId] })
      qc.invalidateQueries({ queryKey: ['transactions', companyId] })
      refetch()
    } catch (err: unknown) {
      toast('error', `Erro ao criar pedido: ${(err as Error).message}`)
    } finally { setConverting(false) }
  }

  async function handleDuplicate() {
    if (!companyId) return
    setDuplicating(true)
    let createdBudgetId: string | null = null
    try {
      const { data: bi, error: biErr } = await (supabase.from('budget_items') as any).select('*').eq('budget_id', budget.id)
      if (biErr) throw biErr
      const basePayload = {
        company_id: companyId, customer_id: budget.customer_id ?? null,
        budget_number: '', status: 'draft',
        subtotal: budget.subtotal ?? 0, discount: budget.discount ?? 0, total: budget.total ?? 0,
        notes: budget.notes ? `Cópia de ${budget.budget_number || 'ORC'} — ${budget.notes}` : null,
        valid_until: budget.valid_until ?? null,
      }
      const extraPayload = {
        payment_method: budget.payment_method ?? null, pay_condition: budget.pay_condition ?? null,
        installments: budget.installments ?? null, signal_amount: budget.signal_amount ?? null,
        prazo_type: budget.prazo_type ?? null, prazo_dias: budget.prazo_dias ?? null, prazo_due_date: budget.prazo_due_date ?? null,
        delivery_type: budget.delivery_type ?? null, delivery_fee: budget.delivery_fee ?? 0,
        delivery_addr: budget.delivery_addr ?? null, delivery_days: budget.delivery_days ?? null,
        production_days: budget.production_days ?? null,
        // Mantém os toggles PIX/Cartão escolhidos no original, mas recalcula
        // o snapshot com as taxas ATUAIS (duplicar é criar um novo documento,
        // não deveria carregar taxas antigas congeladas)
        payment_pix_enabled:  !!budget.payment_pix_enabled,
        payment_card_enabled: !!budget.payment_card_enabled,
        payment_terms: (budget.payment_pix_enabled||budget.payment_card_enabled)
          ? buildPaymentConditionsSnapshot(liveRates, budget.total ?? 0, !!budget.payment_card_enabled, !!budget.payment_pix_enabled)
          : null,
      }
      const { extractPixSnapshot } = await import('@/lib/company/pix')
      const pixSnapshot = extractPixSnapshot(companyData)
      let insRes: any = await (supabase.from('budgets') as any).insert([{ ...basePayload, ...extraPayload, ...pixSnapshot }]).select('id').single()
      if (insRes?.error?.code === '42703' || insRes?.error?.code === 'PGRST204') {
        insRes = await (supabase.from('budgets') as any).insert([basePayload]).select('id').single()
      }
      if (insRes?.error) throw insRes.error
      const newBudget = insRes.data
      createdBudgetId = newBudget?.id ?? null
      if ((bi ?? []).length > 0 && newBudget?.id) {
        const rows = (bi as any[]).map(({ id: _iid, budget_id: _bid, created_at: _ic, updated_at: _iu, ...item }) => ({ ...item, budget_id: newBudget.id }))
        const { error: itemsErr } = await (supabase.from('budget_items') as any).insert(rows)
        if (itemsErr) throw itemsErr
      }
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      toast('success', 'Orçamento duplicado com sucesso!')
      router.push(`/orcamentos/${newBudget.id}`)
    } catch (err: unknown) {
      if (createdBudgetId) await (supabase.from('budgets') as any).delete().eq('id', createdBudgetId)
      console.error('[handleDuplicate]', err)
      toast('error', 'Não foi possível duplicar o orçamento. Tente novamente.')
    } finally { setDuplicating(false) }
  }

  const deleteMutation = useMutation({
    mutationFn: async () => { await (supabase.from('budgets') as any).delete().eq('id', budget.id) },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      toast('success', 'Removido.')
      router.push('/orcamentos')
    },
    onError: (err: Error) => { toast('error', `Erro: ${err.message}`); setDeleting(false) },
  })

  if (isLoading || !budget) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={24} className="animate-spin text-primary" />
      </div>
    )
  }

  const cfg = STATUS_CONFIG[budget.status] ?? STATUS_CONFIG.draft
  const StatusIcon = cfg.icon
  const customer = budget.customers as any

  return (
    <div className="pb-6">
      {/* Header */}
      <div className="flex items-start sm:items-center justify-between gap-3 mb-5 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={()=>router.push('/orcamentos')} className="p-2 rounded-xl text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors flex-shrink-0">
            <ArrowLeft size={18}/>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-bold text-text-primary dark:text-stone-100">{budget.budget_number || 'Orçamento'}</h1>
              <span className={clsx('inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full', cfg.badge)}><StatusIcon size={11}/>{cfg.label}</span>
            </div>
            <p className="text-xs text-text-muted dark:text-stone-500">{customer?.name ?? 'Sem cliente'}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <button onClick={onEdit} title="Editar"
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs sm:text-sm font-medium text-white bg-primary hover:opacity-90 transition-all flex-shrink-0">
            <Edit2 size={14}/><span className="hidden xs:inline">Editar</span>
          </button>
          <button onClick={handleGeneratePDF} disabled={generating} title="Gerar PDF"
            className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-secondary dark:text-stone-300 border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all disabled:opacity-60 flex-shrink-0">
            {generating?<Loader2 size={14} className="animate-spin"/>:<Download size={14}/>}
          </button>
          <button onClick={openShare} title="Compartilhar"
            className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-secondary dark:text-stone-300 border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all flex-shrink-0">
            <Share2 size={14}/>
          </button>

          {!budget.converted_to_order_id && budget.status !== 'rejected' ? (
            <button onClick={handleConvertToOrder} disabled={converting} title="Aprovar e criar pedido"
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs sm:text-sm font-semibold text-success-dark dark:text-success bg-success-light dark:bg-success/10 hover:bg-success/20 transition-all disabled:opacity-60 flex-shrink-0">
              {converting?<Loader2 size={14} className="animate-spin"/>:<ShoppingBag size={14}/>}
              <span className="hidden xs:inline">{converting?'Criando...':'Virar pedido'}</span>
            </button>
          ) : budget.converted_to_order_id ? (
            <a href={`/pedidos?open=${budget.converted_to_order_id}`} title="Ver pedido"
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs sm:text-sm font-semibold text-success-dark dark:text-success bg-success-light dark:bg-success/10 hover:bg-success/20 transition-all flex-shrink-0">
              <ExternalLink size={14}/><span className="hidden xs:inline">Ver pedido</span>
            </a>
          ) : null}

          {/* Ações secundárias — menu, nunca ocupam espaço extra na linha */}
          <div className="relative flex-shrink-0">
            <button onClick={()=>setShowMoreMenu(v=>!v)} title="Mais ações"
              className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
              <MoreVertical size={16}/>
            </button>
            {showMoreMenu&&(
              <>
                <div className="fixed inset-0 z-10" onClick={()=>setShowMoreMenu(false)}/>
                <div className="absolute right-0 top-full mt-1 z-20 w-44 rounded-xl border border-border dark:border-border-dark bg-white dark:bg-surface-dark shadow-modal py-1 animate-scaleIn">
                  <button onClick={()=>{setShowMoreMenu(false);handleDuplicate()}} disabled={duplicating}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-text-secondary dark:text-stone-300 hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
                    {duplicating?<Loader2 size={13} className="animate-spin"/>:<Copy size={13}/>}Duplicar
                  </button>
                  <button onClick={()=>{setShowMoreMenu(false);setConfirmDelete(true)}}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-error hover:bg-error-light transition-colors">
                    <Trash2 size={13}/>Excluir
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {/* ── Documento comercial ── */}
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-amber-200/40 dark:border-amber-700/25 bg-amber-50/50 dark:bg-amber-900/10">
          <Info size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
            <span className="font-semibold">Documento comercial: </span>
            Este orçamento não possui validade fiscal como Nota Fiscal.
          </p>
        </div>

        {/* ── Cliente ── */}
        <section className="card p-4 sm:p-6 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"><User size={15} className="text-primary"/>Cliente</div>
          <p className="text-sm font-medium text-text-primary dark:text-stone-100">{customer?.name ?? '—'}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted dark:text-stone-400">
            {customer?.phone && <span>{customer.phone}</span>}
            {customer?.email && <span>{customer.email}</span>}
            {customer?.cpf_cnpj && <span>{customer.cpf_cnpj}</span>}
          </div>
        </section>

        {/* ── Itens ── */}
        <section className="card p-4 sm:p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"><Package size={15} className="text-primary"/>{(items??[]).length} ite{(items??[]).length===1?'m':'ns'}</div>
          <div className="space-y-2">
            {(items??[]).map((item:any)=>{
              const variations = Array.isArray(item.variations) ? item.variations : []
              const file = filesByItem[item.id]
              return(
                <div key={item.id} className="p-3.5 rounded-xl border border-border dark:border-stone-700">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-text-primary dark:text-stone-100 break-words">{item.name||'Item sem nome'}</p>
                      {item.variant_label && <p className="text-[11px] text-primary mt-0.5">Variação: {item.variant_label}</p>}
                      {item.description && <p className="text-xs text-text-muted mt-0.5 break-words">{item.description}</p>}
                      {variations.length>0?(
                        <p className="text-xs text-text-muted mt-0.5">{variations.length} variações: {variations.map((v:any)=>v.label||`${v.quantity}×`).join(', ')}</p>
                      ):(
                        <p className="text-xs text-text-muted mt-0.5">{item.quantity}× {fmt(Number(item.unit_price))}</p>
                      )}
                      {(item.finishings?.length??0)>0 && <p className="text-[11px] text-text-muted mt-1">Acabamentos: {item.finishings.join(', ')}</p>}
                      {item.finishing_type && <p className="text-[11px] text-text-muted">Finalização: {item.finishing_type}</p>}
                      {item.technical_notes && <p className="text-[11px] text-text-muted">Obs.: {item.technical_notes}</p>}
                      {file ? (
                        <p className="text-[11px] text-text-muted dark:text-stone-500 flex items-center gap-1 mt-1"><Paperclip size={10}/> {file.file_name}</p>
                      ) : (
                        <p className="text-[11px] text-warning-dark dark:text-warning mt-1">⚠ Sem arte anexada</p>
                      )}
                    </div>
                    <p className="text-sm font-bold text-primary flex-shrink-0">{fmt(Number(item.subtotal))}</p>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="rounded-xl p-4 border border-primary/20 bg-primary-50/30 dark:bg-primary/5">
            <div className="flex items-center justify-between text-sm"><span className="text-text-secondary dark:text-stone-400">Subtotal</span><span className="font-medium text-text-primary dark:text-stone-100">{fmt(Number(budget.subtotal))}</span></div>
            {Number(budget.discount)>0 && <div className="flex items-center justify-between text-sm mt-1"><span className="text-green-600 dark:text-green-400">Desconto</span><span className="text-green-600 dark:text-green-400">−{fmt(Number(budget.discount))}</span></div>}
            {Number(budget.delivery_fee)>0 && <div className="flex items-center justify-between text-sm mt-1"><span className="text-text-secondary dark:text-stone-400">Entrega</span><span className="text-text-primary dark:text-stone-100">{fmt(Number(budget.delivery_fee))}</span></div>}
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-border dark:border-stone-700"><span className="text-sm font-bold text-text-primary dark:text-stone-100">Total</span><span className="text-lg font-bold text-primary">{fmt(Number(budget.total))}</span></div>
          </div>
        </section>

        {/* ── Pagamento ── */}
        <section className="card p-4 sm:p-6 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"><CreditCard size={15} className="text-primary"/>Pagamento</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <p><span className="text-text-muted">Forma: </span><span className="text-text-primary dark:text-stone-100 font-medium">{budget.payment_method||'—'}</span></p>
            <p><span className="text-text-muted">Condição: </span><span className="text-text-primary dark:text-stone-100 font-medium">
              {budget.pay_condition==='avista'?'À vista':budget.pay_condition==='parcelado'?`Parcelado (${budget.installments}x)`:budget.pay_condition==='entrada'?`Entrada + Saldo (${fmt(Number(budget.signal_amount)||0)})`:budget.pay_condition==='prazo'?`Prazo (${budget.prazo_dias} dias)`:'—'}
            </span></p>
          </div>
          {(budget.payment_pix_enabled||budget.payment_card_enabled)&&budget.payment_terms&&(
            <div className="rounded-xl overflow-hidden border border-primary/15 divide-y divide-primary/10">
              <div className="flex items-center justify-between px-3 py-2 bg-primary-50/40 dark:bg-primary/5">
                <span className="text-xs text-text-muted dark:text-stone-400">Formas de pagamento oferecidas</span>
                <span className="text-xs font-medium text-text-primary dark:text-stone-100">Valor original: {fmt(Number(budget.payment_terms.original_value)||0)}</span>
              </div>
              {budget.payment_card_enabled&&(
                <div className="px-3 py-2 bg-white dark:bg-surface-dark space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Cartão de crédito</span>
                    <span className="text-sm font-bold text-primary">{fmt(Number(budget.payment_terms.card_total)||0)}</span>
                  </div>
                  <p className="text-[10px] text-text-muted dark:text-stone-500">Até {budget.payment_terms.max_installments}x</p>
                </div>
              )}
              {budget.payment_pix_enabled&&(
                <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-surface-dark">
                  <span className="text-xs font-semibold text-text-primary dark:text-stone-100">PIX à vista</span>
                  <span className="text-sm font-bold text-green-600 dark:text-green-400">{fmt(Number(budget.payment_terms.pix_total)||0)}</span>
                </div>
              )}
            </div>
          )}
          <div className="pt-2 border-t border-border dark:border-border-dark flex items-center justify-between">
            <span className="text-xs text-text-secondary dark:text-stone-400">
              Status do pagamento: <b className={budget.payment_status==='paid'?'text-success-dark dark:text-success':'text-text-primary dark:text-stone-100'}>
                {budget.payment_status==='paid'?'Pago':budget.payment_status==='partial'?'Parcial':'Pendente'}
              </b>
            </span>
            {budget.payment_status!=='paid' && (
              <button onClick={handleMarkPaid} disabled={markingPaid}
                className="text-xs font-medium px-3 py-1.5 rounded-lg bg-success-light dark:bg-success/10 text-success-dark dark:text-success hover:bg-success/20 transition-colors disabled:opacity-60">
                {markingPaid?'Salvando...':'Marcar como pago'}
              </button>
            )}
          </div>
        </section>

        {/* ── Entrega e prazos ── */}
        <section className="card p-4 sm:p-6 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"><Truck size={15} className="text-primary"/>Entrega e prazos</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <p><span className="text-text-muted">Tipo: </span><span className="text-text-primary dark:text-stone-100 font-medium">{budget.delivery_type||'—'}</span></p>
            {budget.delivery_addr && <p><span className="text-text-muted">Endereço: </span><span className="text-text-primary dark:text-stone-100">{budget.delivery_addr}</span></p>}
            <p><span className="text-text-muted">Validade: </span><span className="text-text-primary dark:text-stone-100">{budget.valid_until?format(new Date(budget.valid_until),'dd/MM/yyyy',{locale:ptBR}):'—'}</span></p>
            <p><span className="text-text-muted">Produção: </span><span className="text-text-primary dark:text-stone-100">{budget.production_days||'—'}</span></p>
            <p><span className="text-text-muted">Entrega: </span><span className="text-text-primary dark:text-stone-100">{budget.delivery_days||'—'}</span></p>
          </div>
        </section>

        {/* ── Observações e histórico ── */}
        <section className="card p-4 sm:p-6 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"><Eye size={15} className="text-primary"/>Observações e histórico</div>
          <p className="text-sm text-text-secondary dark:text-stone-300 whitespace-pre-wrap">{budget.notes||'Sem observações.'}</p>
          <div className="pt-2 border-t border-border dark:border-border-dark space-y-1 text-xs text-text-secondary dark:text-stone-400">
            {budget.sent_at && <p>Enviado em: {new Date(budget.sent_at).toLocaleString('pt-BR')}</p>}
            {budget.first_viewed_at && <p>Primeira visualização: {new Date(budget.first_viewed_at).toLocaleString('pt-BR')}</p>}
            {budget.last_viewed_at && <p>Última visualização: {new Date(budget.last_viewed_at).toLocaleString('pt-BR')} ({budget.view_count||0}x)</p>}
            {budget.approved_at && <p className="text-success-dark dark:text-success">Aprovado em: {new Date(budget.approved_at).toLocaleString('pt-BR')}</p>}
            {budget.rejected_at && <p className="text-error">Reprovado em: {new Date(budget.rejected_at).toLocaleString('pt-BR')}{budget.rejection_reason && <> — motivo: {budget.rejection_reason}</>}</p>}
          </div>
        </section>
      </div>

      {/* ── Modal compartilhar ── */}
      {showShare && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={()=>setShowShare(false)}/>
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-md animate-scaleIn p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-text-primary dark:text-stone-100">Compartilhar orçamento {budget.budget_number||''}</h3>
              <button onClick={()=>setShowShare(false)} className="p-1 text-text-muted hover:text-text-primary"><X size={18}/></button>
            </div>
            <div className="flex items-center gap-2 p-2.5 rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5">
              <p className="flex-1 text-xs text-text-secondary dark:text-stone-300 truncate">{publicBudgetUrl(budget)}</p>
              <button onClick={copyShareLink} className="flex-shrink-0 p-1.5 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 transition-colors" title="Copiar link">
                {linkCopied?<Check size={15} className="text-success"/>:<Copy size={15}/>}
              </button>
            </div>
            {isDesktop && (
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-text-secondary dark:text-stone-300 mb-1.5">
                  <Monitor size={12} /> No computador, abrir por:
                </div>
                <div className="flex items-center gap-1 bg-primary-50 dark:bg-white/5 rounded-xl p-1">
                  <button type="button" onClick={()=>changeDesktopWaMode('web')}
                    className={clsx('flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors', desktopWaMode==='web' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted')}>
                    WhatsApp Web
                  </button>
                  <button type="button" onClick={()=>changeDesktopWaMode('app')}
                    className={clsx('flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors', desktopWaMode==='app' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted')}>
                    App WhatsApp Business
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={shareOnWhatsApp} className="flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium rounded-xl bg-green-600 text-white hover:bg-green-700 transition-colors">
                <MessageCircle size={14}/>WhatsApp
              </button>
              <button onClick={()=>window.open(publicBudgetUrl(budget),'_blank')} className="flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium rounded-xl border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all">
                <ExternalLink size={14}/>Abrir prévia
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirmar exclusão ── */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={()=>setConfirmDelete(false)}/>
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-sm animate-scaleIn p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-error-light flex items-center justify-center mx-auto mb-4"><Trash2 size={20} className="text-error"/></div>
            <h3 className="text-base font-semibold text-text-primary dark:text-stone-100 mb-2">Excluir orçamento?</h3>
            <p className="text-sm text-text-secondary dark:text-stone-400 mb-6">Esta ação não pode ser desfeita.</p>
            <div className="flex gap-3">
              <button onClick={()=>setConfirmDelete(false)} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={()=>{setDeleting(true);deleteMutation.mutate()}} disabled={deleting}
                className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white bg-error hover:opacity-90 disabled:opacity-50">
                {deleting&&<Loader2 size={14} className="animate-spin"/>}Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
