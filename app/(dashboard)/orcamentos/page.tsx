'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useToast } from '@/components/ui/Toaster'
import { useCompanyId } from '@/hooks/useCompanyId'
import { Header } from '@/components/layout/Header'
import { SkeletonTable } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { clsx } from 'clsx'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { formatCurrency } from '@/lib/utils/format'
import { onlyDigits } from '@/lib/utils/mask'
import {
  FileText, Plus, Loader2, Trash2, Download,
  CheckCircle, XCircle, Clock, Send, Edit2, Search, ShoppingBag,
  ExternalLink, Copy, Share2, MoreVertical, Check, MessageCircle, Monitor, X, Info,
  LayoutGrid, List as ListIcon,
} from 'lucide-react'
import {
  isDesktopForWhatsapp, getDesktopWhatsappMode, setDesktopWhatsappMode,
  normalizePhoneToWhatsapp, openWhatsappConversation,
  type DesktopWhatsappMode,
} from '@/lib/orders/whatsapp'
import { extractPixSnapshot } from '@/lib/company/pix'
import {
  DEFAULT_PAYMENT_CONDITION_RATES, type PaymentConditionRates,
  buildPaymentConditionsSnapshot,
} from '@/lib/orders/paymentConditions'

const STATUS_CONFIG: Record<string,{label:string;badge:string;dot:string;icon:React.ElementType}> = {
  draft:     { label:'Rascunho',    badge:'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300',    dot:'bg-stone-400',   icon:Clock       },
  sent:      { label:'Enviado',     badge:'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',     dot:'bg-blue-500',    icon:Send        },
  viewed:    { label:'Visualizado', badge:'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300', dot:'bg-violet-500', icon:Clock   },
  approved:  { label:'Aprovado',    badge:'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', dot:'bg-green-500',   icon:CheckCircle },
  rejected:  { label:'Recusado',    badge:'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',         dot:'bg-red-500',     icon:XCircle     },
  converted: { label:'Convertido',  badge:'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300', dot:'bg-amber-500',   icon:CheckCircle },
}
function fmt(v:number){ return formatCurrency(v) }

export default function OrcamentosPage() {
  const supabase=createClient(), qc=useQueryClient(), {toast}=useToast(), {companyId}=useCompanyId()
  const router=useRouter()
  const [search,setSearch]=useState('')
  const [deleteId,setDeleteId]=useState<string|null>(null)
  const [generatingId,setGeneratingId]=useState<string|null>(null)
  const [converting,setConverting]=useState<string|null>(null)
  const [shareBudget,setShareBudget]=useState<any|null>(null)
  const [linkCopied,setLinkCopied]=useState(false)
  const [isDesktop,setIsDesktop]=useState(false)
  const [desktopWaMode,setDesktopWaModeState]=useState<DesktopWhatsappMode>('web')
  const [markingPaid,setMarkingPaid]=useState(false)
  const [duplicatingBudget,setDuplicatingBudget]=useState<string|null>(null)
  const [openMenuId,setOpenMenuId]=useState<string|null>(null)
  const [companyData,setCompanyData]=useState<Record<string,unknown>|null>(null)
  const [viewMode,setViewMode]=useState<'grid'|'list'>('grid')
  const menuRef=useRef<HTMLDivElement|null>(null)

  useEffect(()=>{
    setIsDesktop(isDesktopForWhatsapp())
    setDesktopWaModeState(getDesktopWhatsappMode())
    const saved=localStorage.getItem('orcamentos-view-mode')
    if(saved==='grid'||saved==='list')setViewMode(saved)
  },[])
  function changeViewMode(mode:'grid'|'list'){
    setViewMode(mode)
    localStorage.setItem('orcamentos-view-mode',mode)
  }
  useEffect(()=>{
    async function load(){
      const {data:{user}}=await supabase.auth.getUser()
      if(!user)return
      const r:any=await supabase.from('companies').select('*').eq('user_id',user.id).single()
      if(r?.data?.id)setCompanyData(r.data)
    }
    load()
  },[])
  useEffect(()=>{
    function onClickOutside(e:MouseEvent){
      if(menuRef.current&&!menuRef.current.contains(e.target as Node))setOpenMenuId(null)
    }
    document.addEventListener('mousedown',onClickOutside)
    return ()=>document.removeEventListener('mousedown',onClickOutside)
  },[])
  function changeDesktopWaMode(mode: DesktopWhatsappMode) {
    setDesktopWhatsappMode(mode)
    setDesktopWaModeState(mode)
  }

  const {data:budgets,isLoading}=useQuery<any[]>({
    queryKey:['budgets',companyId],enabled:!!companyId,
    queryFn:async()=>{
      const r:any=await supabase.from('budgets').select('*,customers(name,email,phone,city,state,cpf_cnpj),budget_items(name,description)').eq('company_id',companyId!).order('created_at',{ascending:false})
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

  const filteredBudgets=(budgets??[]).filter((b:any)=>{
    if(!search.trim())return true
    const q=search.trim().toLowerCase()
    const qDigits=onlyDigits(search)
    const customer=b.customers as any
    const itemsText=((b.budget_items as any[])??[]).map(i=>`${i.name||''} ${i.description||''}`).join(' ')
    const haystack=[b.budget_number,customer?.name,itemsText,fmt(Number(b.total)),b.total]
      .filter(Boolean).join(' ').toLowerCase()
    if(haystack.includes(q))return true
    if(qDigits.length>=3&&(onlyDigits(customer?.cpf_cnpj).includes(qDigits)||onlyDigits(customer?.phone).includes(qDigits)))return true
    return false
  })

  const deleteMutation=useMutation({
    mutationFn:async(id:string)=>{await(supabase.from('budgets')as any).delete().eq('id',id)},
    onSuccess:()=>{qc.invalidateQueries({queryKey:['budgets',companyId]});toast('success','Removido.');setDeleteId(null)},
    onError:(err:Error)=>toast('error',`Erro: ${err.message}`),
  })

  async function handleGeneratePDF(b:any,e?:React.MouseEvent){
    e?.stopPropagation()
    setGeneratingId(b.id)
    try{
      const[{generateBudgetPDF},{getBudgetItems},{getOrderArtFiles}]=await Promise.all([
        import('@/lib/pdf/generateBudgetPDF'),
        import('@/lib/pdf/getBudgetItems'),
        import('@/lib/pdf/getOrderArtFiles'),
      ])
      const {data:fullBudget}=await(supabase.from('budgets')as any)
        .select('*,customers(id,name,email,phone,city,state,cpf_cnpj,address)')
        .eq('id',b.id).single()
      const { data: budgetFiles } = await (supabase.from('budget_item_files') as any)
        .select('id, file_name, file_url, file_path, file_size, mime_type')
        .eq('budget_id', b.id)
      const convertedOrderId = (fullBudget ?? b)?.converted_to_order_id as string | undefined
      const artFiles = (budgetFiles && budgetFiles.length > 0)
        ? budgetFiles
        : (convertedOrderId ? await getOrderArtFiles(convertedOrderId) : [])
      const {data:bi}=await(supabase.from('budget_items')as any)
        .select('*,products(name,description,category,width,height,area,measurement_unit,finishings,finishing_type,technical_notes)')
        .eq('budget_id',b.id)
      const effectiveItems = getBudgetItems(fullBudget??b, bi??[])
      await generateBudgetPDF({ budget: fullBudget??b, items: effectiveItems as any, company:companyData, artFiles })
    }catch(err){
      console.error('[pdf]',err)
      toast('error','Erro ao gerar PDF.')
    }
    finally{setGeneratingId(null)}
  }

  async function handleConvertToOrder(b: any, e?:React.MouseEvent) {
    e?.stopPropagation()
    if (!companyId) return
    if (converting) return
    if (b.converted_to_order_id) {
      toast('info', 'Este orçamento já foi convertido. Abrindo o pedido vinculado…')
      router.push('/pedidos')
      return
    }
    setConverting(b.id)
    try {
      const res = await fetch(`/api/orcamentos/${b.id}/converter`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Erro ao criar pedido')
      if (json.alreadyConverted) toast('info', 'Este orçamento já foi convertido. Abrindo o pedido vinculado…')
      else toast('success', `✔ Pedido ${json.orderNumber} criado com sucesso!`)
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      qc.invalidateQueries({ queryKey: ['orders', companyId] })
      qc.invalidateQueries({ queryKey: ['dashboard', companyId] })
      qc.invalidateQueries({ queryKey: ['transactions', companyId] })
    } catch (err: unknown) {
      toast('error', `Erro ao criar pedido: ${(err as Error).message}`)
    } finally {
      setConverting(null)
    }
  }

  function publicBudgetUrl(b: any): string {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    return `${origin}/loja/orcamento/${b.public_token}`
  }
  async function openShare(b: any, e?:React.MouseEvent) {
    e?.stopPropagation()
    setLinkCopied(false)
    setShareBudget(b)
    if (b.status === 'draft') {
      await (supabase.from('budgets') as any).update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', b.id)
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      setShareBudget({ ...b, status: 'sent', sent_at: new Date().toISOString() })
    }
  }
  async function copyShareLink(b: any) {
    try {
      await navigator.clipboard.writeText(publicBudgetUrl(b))
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2000)
    } catch { /* clipboard indisponível */ }
  }
  function shareOnWhatsApp(b: any) {
    const customerName = (b.customers as any)?.name ?? ''
    const text = `Olá${customerName ? ' ' + customerName : ''}! Segue o orçamento ${b.budget_number || ''} para sua análise: ${publicBudgetUrl(b)}`
    const phoneDigits = normalizePhoneToWhatsapp((b.customers as any)?.phone)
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
  async function handleMarkPaid(b: any) {
    setMarkingPaid(true)
    try {
      await (supabase.from('budgets') as any).update({ payment_status: 'paid' }).eq('id', b.id)
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      setShareBudget({ ...b, payment_status: 'paid' })
      toast('success', 'Pagamento marcado como recebido.')
    } catch (err: unknown) {
      toast('error', `Erro: ${(err as Error).message}`)
    } finally {
      setMarkingPaid(false)
    }
  }

  async function handleDuplicateBudget(b: any, e?:React.MouseEvent) {
    e?.stopPropagation()
    if (!companyId) return
    setDuplicatingBudget(b.id)
    let createdBudgetId: string | null = null
    try {
      const { data: bi, error: biErr } = await (supabase.from('budget_items') as any)
        .select('*').eq('budget_id', b.id)
      if (biErr) throw biErr
      const basePayload = {
        company_id:  companyId,
        customer_id: b.customer_id ?? null,
        budget_number: '',
        status:      'draft',
        subtotal:    b.subtotal ?? 0,
        discount:    b.discount ?? 0,
        total:       b.total ?? 0,
        notes:       b.notes ? `Cópia de ${b.budget_number || 'ORC'} — ${b.notes}` : null,
        valid_until: b.valid_until ?? null,
      }
      const extraPayload = {
        payment_method:  b.payment_method ?? null,
        pay_condition:   b.pay_condition ?? null,
        installments:    b.installments ?? null,
        signal_amount:   b.signal_amount ?? null,
        prazo_type:      b.prazo_type ?? null,
        prazo_dias:      b.prazo_dias ?? null,
        prazo_due_date:  b.prazo_due_date ?? null,
        delivery_type:   b.delivery_type ?? null,
        delivery_fee:    b.delivery_fee ?? 0,
        delivery_addr:   b.delivery_addr ?? null,
        delivery_days:   b.delivery_days ?? null,
        production_days: b.production_days ?? null,
        payment_pix_enabled:  !!b.payment_pix_enabled,
        payment_card_enabled: !!b.payment_card_enabled,
        payment_terms: (b.payment_pix_enabled||b.payment_card_enabled)
          ? buildPaymentConditionsSnapshot(liveRates, b.total ?? 0, !!b.payment_card_enabled, !!b.payment_pix_enabled)
          : null,
      }
      const pixSnapshot = extractPixSnapshot(companyData)
      let insRes: any = await (supabase.from('budgets') as any)
        .insert([{ ...basePayload, ...extraPayload, ...pixSnapshot }]).select('id').single()
      if (insRes?.error?.code === '42703' || insRes?.error?.code === 'PGRST204') {
        insRes = await (supabase.from('budgets') as any)
          .insert([basePayload]).select('id').single()
      }
      if (insRes?.error) throw insRes.error
      const newBudget = insRes.data
      createdBudgetId = newBudget?.id ?? null
      if ((bi ?? []).length > 0 && newBudget?.id) {
        const rows = (bi as any[]).map(
          ({ id: _iid, budget_id: _bid, created_at: _ic, updated_at: _iu, ...item }) => ({
            ...item,
            budget_id: newBudget.id,
          })
        )
        const { error: itemsErr } = await (supabase.from('budget_items') as any).insert(rows)
        if (itemsErr) throw itemsErr
      }
      qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      toast('success', 'Orçamento duplicado com sucesso!')
      router.push(`/orcamentos/${newBudget.id}`)
    } catch (err: unknown) {
      if (createdBudgetId) {
        await (supabase.from('budgets') as any).delete().eq('id', createdBudgetId)
        qc.invalidateQueries({ queryKey: ['budgets', companyId] })
      }
      console.error('[handleDuplicateBudget] falha ao duplicar orçamento', err)
      toast('error', 'Não foi possível duplicar o orçamento. Tente novamente.')
    } finally {
      setDuplicatingBudget(null)
    }
  }

  function openBudget(id:string){ router.push(`/orcamentos/${id}`) }

  function renderActions(b:any){
    const isMenuOpen=openMenuId===b.id
    return(
      <div className="flex items-center gap-1.5 flex-wrap" onClick={e=>e.stopPropagation()}>
        <button onClick={()=>openBudget(b.id)} title="Editar"
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium text-text-secondary dark:text-stone-300 border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all">
          <Edit2 size={13}/><span className="hidden sm:inline">Editar</span>
        </button>
        <button onClick={(e)=>handleGeneratePDF(b,e)} title="Gerar PDF" disabled={generatingId===b.id}
          className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-secondary dark:text-stone-300 border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all disabled:opacity-60">
          {generatingId===b.id?<Loader2 size={14} className="animate-spin"/>:<Download size={14}/>}
        </button>
        <button onClick={(e)=>openShare(b,e)} title="Compartilhar"
          className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-secondary dark:text-stone-300 border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all">
          <Share2 size={14}/>
        </button>

        {!b.converted_to_order_id && b.status !== 'rejected' ? (
          <button
            onClick={(e)=>handleConvertToOrder(b,e)}
            disabled={converting===b.id}
            title="Aprovar e criar pedido"
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs font-semibold text-success-dark dark:text-success bg-success-light dark:bg-success/10 hover:bg-success/20 transition-all disabled:opacity-60 ml-auto">
            {converting===b.id?<Loader2 size={13} className="animate-spin"/>:<ShoppingBag size={13}/>}
            <span>{converting===b.id?'Criando...':'Pedido'}</span>
          </button>
        ) : b.converted_to_order_id ? (
          <a href={`/pedidos?open=${b.converted_to_order_id}`} onClick={e=>e.stopPropagation()} title="Ver pedido"
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs font-semibold text-success-dark dark:text-success bg-success-light dark:bg-success/10 hover:bg-success/20 transition-all ml-auto">
            <ExternalLink size={13}/><span>Pedido</span>
          </a>
        ) : <div className="ml-auto"/>}

        {/* Menu de ações secundárias */}
        <div className="relative" ref={isMenuOpen?menuRef:undefined}>
          <button onClick={()=>setOpenMenuId(isMenuOpen?null:b.id)} title="Mais ações"
            className="inline-flex items-center justify-center h-9 w-9 rounded-xl text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
            <MoreVertical size={14}/>
          </button>
          {isMenuOpen&&(
            <div className="absolute right-0 bottom-full mb-1 z-10 w-40 rounded-xl border border-border dark:border-border-dark bg-white dark:bg-surface-dark shadow-modal py-1 animate-scaleIn">
              <button onClick={()=>{setOpenMenuId(null);handleDuplicateBudget(b)}} disabled={duplicatingBudget===b.id}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-text-secondary dark:text-stone-300 hover:bg-primary-50 dark:hover:bg-white/5 transition-colors">
                {duplicatingBudget===b.id?<Loader2 size={13} className="animate-spin"/>:<Copy size={13}/>}Duplicar
              </button>
              <button onClick={()=>{setOpenMenuId(null);setDeleteId(b.id)}}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-error hover:bg-error-light transition-colors">
                <Trash2 size={13}/>Excluir
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return(
    <div className="page-enter">
      <Header title="Orçamentos" subtitle="Crie e envie orçamentos profissionais"/>
      <div className="p-3 sm:p-5 lg:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center flex-1">
            <p className="text-sm text-text-secondary dark:text-stone-400 flex-shrink-0">
              {filteredBudgets.length} orçamento{filteredBudgets.length!==1?'s':''}
              {search.trim()&&(budgets?.length??0)!==filteredBudgets.length?` de ${budgets?.length??0}`:''}
            </p>
            {!!budgets?.length&&(
              <div className="relative sm:max-w-xs flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"/>
                <input
                  type="text"
                  placeholder="Buscar por número, cliente, CPF/CNPJ, telefone, item ou valor..."
                  className="input pl-9 w-full"
                  value={search}
                  onChange={e=>setSearch(e.target.value)}
                />
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="flex items-center gap-0.5 p-0.5 rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5">
              <button
                type="button"
                onClick={()=>changeViewMode('grid')}
                title="Ver em bloco"
                className={clsx('inline-flex items-center justify-center h-8 w-8 rounded-lg transition-colors',
                  viewMode==='grid' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted hover:text-text-primary')}
              >
                <LayoutGrid size={15}/>
              </button>
              <button
                type="button"
                onClick={()=>changeViewMode('list')}
                title="Ver em lista"
                className={clsx('inline-flex items-center justify-center h-8 w-8 rounded-lg transition-colors',
                  viewMode==='list' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted hover:text-text-primary')}
              >
                <ListIcon size={15}/>
              </button>
            </div>
            <button onClick={()=>router.push('/orcamentos/novo')} className="btn-primary flex items-center gap-2 justify-center"><Plus size={16}/>Novo Orçamento</button>
          </div>
        </div>

        {/* ── Card informativo fiscal ── */}
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-amber-200/40 dark:border-amber-700/25 bg-amber-50/50 dark:bg-amber-900/10">
          <Info size={15} className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
            <span className="font-semibold">Documento comercial: </span>
            Este orçamento não possui validade fiscal como Nota Fiscal.
            A emissão de NF deve ser realizada separadamente conforme a legislação vigente.
          </p>
        </div>

        {isLoading?(
          <div className="card p-6"><SkeletonTable rows={4}/></div>
        ):!budgets?.length?(
          <div className="card p-0 overflow-hidden">
            <EmptyState icon={FileText} title="Nenhum orçamento ainda" description="Crie orçamentos profissionais com PDF para enviar aos seus clientes." action={{label:'+ Novo Orçamento',onClick:()=>router.push('/orcamentos/novo')}}/>
          </div>
        ):!filteredBudgets.length?(
          <div className="card p-0 overflow-hidden">
            <EmptyState icon={Search} title="Nenhum orçamento encontrado" description="Tente buscar por outro número, cliente, CPF/CNPJ, telefone, item ou valor."/>
          </div>
        ):viewMode==='grid'?(
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredBudgets.map((b:any)=>{
              const cfg=STATUS_CONFIG[b.status]??STATUS_CONFIG.draft
              const Ic=cfg.icon
              return(
                <div key={b.id}
                  onClick={()=>openBudget(b.id)}
                  className="group relative flex flex-col rounded-2xl border border-border dark:border-border-dark bg-white dark:bg-white/[0.02] hover:border-primary/40 hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] dark:hover:shadow-[0_8px_24px_rgba(0,0,0,0.3)] transition-all cursor-pointer overflow-hidden">

                  {/* Topo: número + status */}
                  <div className="px-4 pt-4 flex items-start justify-between gap-2">
                    <p className="text-[11px] font-mono font-semibold text-primary tracking-wide">{b.budget_number||'—'}</p>
                    <span className={clsx('inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-full flex-shrink-0',cfg.badge)}>
                      <Ic size={10}/>{cfg.label}
                    </span>
                  </div>

                  {/* Cliente + valor — hierarquia clara */}
                  <div className="px-4 pt-2 pb-3">
                    <p className="text-[15px] font-semibold text-text-primary dark:text-stone-100 leading-snug break-words line-clamp-1">{(b.customers as any)?.name??'Sem cliente'}</p>
                    <div className="flex items-baseline justify-between mt-1.5">
                      <p className="text-xl font-bold text-primary">{fmt(Number(b.total))}</p>
                      <p className="text-[11px] text-text-muted dark:text-stone-500">{b.valid_until?`Válido até ${format(new Date(b.valid_until),'dd/MM',{locale:ptBR})}`:''}</p>
                    </div>
                    {b.converted_to_order_id && (
                      <a href={`/pedidos?open=${b.converted_to_order_id}`} onClick={e=>e.stopPropagation()} className="inline-flex items-center gap-1 mt-2 text-[10px] font-medium text-success-dark dark:text-success bg-success-light dark:bg-success/10 px-2 py-0.5 rounded-full hover:opacity-80 transition-opacity">
                        <CheckCircle size={9}/> Pedido criado
                      </a>
                    )}
                  </div>

                  {/* Ações — nunca ultrapassam o card, quebram em linhas quando preciso */}
                  <div className="mt-auto px-3 pb-3 pt-2 border-t border-border dark:border-border-dark">
                    {renderActions(b)}
                  </div>
                </div>
              )
            })}
          </div>
        ):(
          <div className="card p-0 overflow-hidden divide-y divide-border dark:divide-border-dark">
            {filteredBudgets.map((b:any)=>{
              const cfg=STATUS_CONFIG[b.status]??STATUS_CONFIG.draft
              const Ic=cfg.icon
              return(
                <div key={b.id}
                  onClick={()=>openBudget(b.id)}
                  className="group flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3 hover:bg-primary-50/50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer">

                  <div className="flex items-center gap-2 sm:w-28 flex-shrink-0">
                    <p className="text-[11px] font-mono font-semibold text-primary tracking-wide">{b.budget_number||'—'}</p>
                  </div>

                  <div className="flex-1 min-w-[160px]">
                    <p className="text-sm font-semibold text-text-primary dark:text-stone-100 leading-snug break-words line-clamp-1">{(b.customers as any)?.name??'Sem cliente'}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className={clsx('inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0',cfg.badge)}>
                        <Ic size={9}/>{cfg.label}
                      </span>
                      {b.converted_to_order_id && (
                        <a href={`/pedidos?open=${b.converted_to_order_id}`} onClick={e=>e.stopPropagation()} className="inline-flex items-center gap-1 text-[10px] font-medium text-success-dark dark:text-success bg-success-light dark:bg-success/10 px-2 py-0.5 rounded-full hover:opacity-80 transition-opacity">
                          <CheckCircle size={9}/> Pedido criado
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-start sm:w-32 flex-shrink-0 gap-2">
                    <p className="text-sm font-bold text-primary">{fmt(Number(b.total))}</p>
                    <p className="text-[11px] text-text-muted dark:text-stone-500 sm:hidden">{b.valid_until?`até ${format(new Date(b.valid_until),'dd/MM',{locale:ptBR})}`:''}</p>
                  </div>
                  <p className="hidden sm:block text-[11px] text-text-muted dark:text-stone-500 sm:w-20 flex-shrink-0">{b.valid_until?`até ${format(new Date(b.valid_until),'dd/MM',{locale:ptBR})}`:''}</p>

                  <div className="flex-shrink-0 sm:ml-auto">
                    {renderActions(b)}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {deleteId&&(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={()=>setDeleteId(null)}/>
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-sm animate-scaleIn p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-error-light flex items-center justify-center mx-auto mb-4"><Trash2 size={20} className="text-error"/></div>
            <h3 className="text-base font-semibold text-text-primary dark:text-stone-100 mb-2">Excluir orçamento?</h3>
            <p className="text-sm text-text-secondary dark:text-stone-400 mb-6">Esta ação não pode ser desfeita.</p>
            <div className="flex gap-3">
              <button onClick={()=>setDeleteId(null)} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={()=>deleteMutation.mutate(deleteId)} disabled={deleteMutation.isPending}
                className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white bg-error hover:opacity-90 disabled:opacity-50">
                {deleteMutation.isPending&&<Loader2 size={14} className="animate-spin"/>}Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {shareBudget&&(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={()=>setShareBudget(null)}/>
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-md animate-scaleIn p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-text-primary dark:text-stone-100">Compartilhar orçamento {shareBudget.budget_number||''}</h3>
              <button onClick={()=>setShareBudget(null)} className="p-1 text-text-muted hover:text-text-primary"><X size={18}/></button>
            </div>

            <div className="flex items-center gap-2 p-2.5 rounded-xl border border-border dark:border-border-dark bg-surface dark:bg-white/5">
              <p className="flex-1 text-xs text-text-secondary dark:text-stone-300 truncate">{publicBudgetUrl(shareBudget)}</p>
              <button onClick={()=>copyShareLink(shareBudget)} className="flex-shrink-0 p-1.5 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 transition-colors" title="Copiar link">
                {linkCopied?<Check size={15} className="text-success"/>:<Copy size={15}/>}
              </button>
            </div>

            {isDesktop && (
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-text-secondary dark:text-stone-300 mb-1.5">
                  <Monitor size={12} /> No computador, abrir por:
                </div>
                <div className="flex items-center gap-1 bg-primary-50 dark:bg-white/5 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={()=>changeDesktopWaMode('web')}
                    className={clsx(
                      'flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors',
                      desktopWaMode==='web' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted'
                    )}
                  >
                    WhatsApp Web
                  </button>
                  <button
                    type="button"
                    onClick={()=>changeDesktopWaMode('app')}
                    className={clsx(
                      'flex-1 py-1.5 rounded-lg text-[11px] font-semibold transition-colors',
                      desktopWaMode==='app' ? 'bg-white dark:bg-surface-dark text-primary shadow-sm' : 'text-text-muted'
                    )}
                  >
                    App WhatsApp Business
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button onClick={()=>shareOnWhatsApp(shareBudget)} className="flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium rounded-xl bg-green-600 text-white hover:bg-green-700 transition-colors">
                <MessageCircle size={14}/>WhatsApp
              </button>
              <button onClick={()=>window.open(publicBudgetUrl(shareBudget),'_blank')} className="flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium rounded-xl border border-border dark:border-border-dark hover:border-primary hover:text-primary transition-all">
                <ExternalLink size={14}/>Abrir prévia
              </button>
            </div>

            <div className="pt-3 border-t border-border dark:border-border-dark space-y-1.5 text-xs text-text-secondary dark:text-stone-400">
              {shareBudget.sent_at && <p>Enviado em: {new Date(shareBudget.sent_at).toLocaleString('pt-BR')}</p>}
              {shareBudget.first_viewed_at && <p>Primeira visualização: {new Date(shareBudget.first_viewed_at).toLocaleString('pt-BR')}</p>}
              {shareBudget.last_viewed_at && <p>Última visualização: {new Date(shareBudget.last_viewed_at).toLocaleString('pt-BR')} ({shareBudget.view_count||0}x)</p>}
              {shareBudget.approved_at && <p className="text-success-dark dark:text-success">Aprovado em: {new Date(shareBudget.approved_at).toLocaleString('pt-BR')}</p>}
              {shareBudget.rejected_at && (
                <p className="text-error">
                  Reprovado em: {new Date(shareBudget.rejected_at).toLocaleString('pt-BR')}
                  {shareBudget.rejection_reason && <> — motivo: {shareBudget.rejection_reason}</>}
                </p>
              )}
              {shareBudget.converted_to_order_id && <p className="text-success-dark dark:text-success">Convertido em pedido.</p>}
            </div>

            <div className="pt-3 border-t border-border dark:border-border-dark flex items-center justify-between">
              <span className="text-xs text-text-secondary dark:text-stone-400">
                Pagamento: <b className={shareBudget.payment_status==='paid'?'text-success-dark dark:text-success':'text-text-primary dark:text-stone-100'}>
                  {shareBudget.payment_status==='paid'?'Pago':shareBudget.payment_status==='partial'?'Parcial':'Pendente'}
                </b>
              </span>
              {shareBudget.payment_status!=='paid' && (
                <button onClick={()=>handleMarkPaid(shareBudget)} disabled={markingPaid}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg bg-success-light dark:bg-success/10 text-success-dark dark:text-success hover:bg-success/20 transition-colors disabled:opacity-60">
                  {markingPaid?'Salvando...':'Marcar como pago'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
