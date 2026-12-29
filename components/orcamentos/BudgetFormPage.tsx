'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useToast } from '@/components/ui/Toaster'
import { useCompanyId } from '@/hooks/useCompanyId'
import { clsx } from 'clsx'
import { format, addDays, differenceInCalendarDays, startOfDay } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { formatCurrency } from '@/lib/utils/format'
import {
  FileText, Plus, X, Loader2, Trash2,
  CheckCircle, Clock, Send, Eye,
  User, Package, CreditCard, Truck,
  Search, Edit3, Minus, Info, Copy, Paperclip, ArrowLeft, Save, Percent,
} from 'lucide-react'
import { calculateAreaM2, getDimBlock } from '@/lib/utils/dimensions'
import { companyPickupAddressLines, companyPickupAddressText } from '@/lib/company/pickupAddress'
import { BudgetItemArtwork } from '@/components/orcamentos/BudgetItemArtwork'
import { extractPixSnapshot } from '@/lib/company/pix'
import { VariantPickerModal, type VariantSelection } from '@/components/produtos/VariantPickerModal'
import { useProductsWithVariants } from '@/hooks/useProductsWithVariants'
import {
  DEFAULT_PAYMENT_CONDITION_RATES, type PaymentConditionRates,
  buildPaymentConditionsSnapshot,
} from '@/lib/orders/paymentConditions'

interface BudgetItemVariation { id: string; label: string; quantity: number; total_price: number }
interface BudgetItem {
  id: string; type: 'product'|'service'|'manual'; name: string
  description: string; quantity: number; unit_price: number
  discount: number; subtotal: number; product_id?: string
  width?: number; height?: number; area?: number; measurement_unit?: string
  finishings?: string[]; finishing_type?: string; technical_notes?: string
  pricing_mode?: 'fixed'|'square_meter'
  price_per_m2?: number
  variant_id?: string; variant_label?: string; unit_cost?: number
  variations?: BudgetItemVariation[]
}
interface NewClientData { name: string; phone: string; email: string }

const STATUS_CONFIG: Record<string,{label:string;badge:string;icon:React.ElementType}> = {
  draft:     { label:'Rascunho',     badge:'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300',    icon:Clock       },
  sent:      { label:'Enviado',      badge:'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',     icon:Send        },
  viewed:    { label:'Visualizado',  badge:'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300', icon:Eye     },
  approved:  { label:'Aprovado',   badge:'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300', icon:CheckCircle },
  rejected:  { label:'Recusado',  badge:'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',          icon:CheckCircle },
  converted: { label:'Convertido', badge:'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300', icon:CheckCircle },
}
function fmt(v:number){ return formatCurrency(v) }
function uid(){
  return typeof crypto!=='undefined'&&crypto.randomUUID
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{
        const r=Math.random()*16|0, v=c==='x'?r:(r&0x3|0x8)
        return v.toString(16)
      })
}
function prazoVencimento(issueDate:Date, days:number){ return addDays(startOfDay(issueDate), Math.max(1,days)) }
function prazoEquivDays(issueDate:Date, dateStr:string){
  if(!dateStr) return 0
  return Math.max(0, differenceInCalendarDays(startOfDay(new Date(dateStr+'T00:00:00')), startOfDay(issueDate)))
}

const PAYMENT_OPTIONS=['PIX','Dinheiro','Cartão crédito','Cartão débito','Boleto','Transferência','Parcelado']
const FINISHING_TYPE_OPTIONS=[
  'Em cartela','Em folhas','Em bobina','Dobrado','Enrolado','Recortado',
  'Separado por kits','Embalado individualmente','Embalado em pacote',
  'Instalado','Aplicado','Com ilhós','Com bastão','Com bainha',
  'Sem finalização','Outros',
]
const DELIVERY_OPTIONS=[
  {value:'pickup',   label:'Retirada',      emoji:'🏪'},
  {value:'delivery', label:'Entrega',        emoji:'🚗'},
  {value:'motoboy',  label:'Motoboy',        emoji:'🏍️'},
  {value:'correios', label:'Correios',       emoji:'📦'},
  {value:'carrier',  label:'Transportadora', emoji:'🚚'},
]
const DEFAULT_PRODUCTION_DAYS='2 a 3 dias úteis'

interface Props {
  /** Quando ausente, cria um orçamento novo. */
  budgetId?: string
  /** Chamado após salvar com sucesso, com o id do orçamento salvo. */
  onSaved: (id: string) => void
  /** Chamado ao cancelar/sair sem salvar. */
  onCancel: () => void
}

/**
 * Formulário completo de orçamento em página única e contínua — substitui o
 * antigo wizard por etapas. Reaproveitado tanto na criação (/orcamentos/novo)
 * quanto na edição (/orcamentos/[id], modo editar).
 */
export function BudgetFormPage({ budgetId: initialBudgetId, onSaved, onCancel }: Props) {
  const supabase=createClient(), qc=useQueryClient(), {toast}=useToast(), {companyId}=useCompanyId()
  const [editingBudgetId,setEditingBudgetId]=useState<string|null>(initialBudgetId??null)
  const openedAsEdit = !!initialBudgetId
  const [loadingBudget,setLoadingBudget]=useState(!!initialBudgetId)
  const [autoCreatedDraftId,setAutoCreatedDraftId]=useState<string|null>(null)
  const ensureBudgetIdRef=useRef<Promise<string>|null>(null)
  const [saving,setSaving]=useState(false)
  const [clientMode,setClientMode]=useState<'existing'|'new'|'balcao'>('existing')
  const [clientId,setClientId]=useState('')
  const [clientSearch,setClientSearch]=useState('')
  const [newClient,setNewClient]=useState<NewClientData>({name:'',phone:'',email:''})
  const [balcaoClient,setBalcaoClient]=useState({name:'Cliente Balcão',phone:''})
  const [items,setItems]=useState<BudgetItem[]>([])
  const [persistedItemIds,setPersistedItemIds]=useState<Set<string>>(new Set())
  const [globalDisc,setGlobalDisc]=useState(0)
  const [editItem,setEditItem]=useState<BudgetItem|null>(null)
  const [addMode,setAddMode]=useState<'product'|null>(null)
  const [prodSearch,setProdSearch]=useState('')
  const {data:productsWithVariants,isLoading:productsWithVariantsLoading}=useProductsWithVariants(companyId)
  const [variantProduct,setVariantProduct]=useState<any|null>(null)
  const [changeVariantItem,setChangeVariantItem]=useState<BudgetItem|null>(null)
  const [payMethod,setPayMethod]=useState('')
  const [payCondition,setPayCond]=useState<'avista'|'parcelado'|'entrada'|'prazo'>('avista')
  // Formas de pagamento do orçamento (PIX à vista / Cartão parcelado) — cada
  // orçamento liga/desliga independentemente, sem obrigar nenhuma das duas.
  const [pixPayEnabled,setPixPayEnabled]=useState(false)
  const [cardPayEnabled,setCardPayEnabled]=useState(false)
  // Taxas/regras congeladas no próprio orçamento (gravadas na criação, nunca
  // reescritas por uma mudança futura nas Configurações). null = orçamento
  // ainda não tem snapshot (novo, ou antigo antes deste recurso) — usa as
  // Configurações atuais da empresa até salvar pela 1ª vez.
  const [payCondRatesSnapshot,setPayCondRatesSnapshot]=useState<PaymentConditionRates|null>(null)
  const [installments,setInstall]=useState(2)
  const [signalAmt,setSignalAmt]=useState(0)
  const [signalMode,setSignalMode]=useState<'value'|'percent'>('value')
  const [signalPct,setSignalPct]=useState(50)
  const [prazoType,setPrazoType]=useState<'dias'|'data'>('dias')
  const [prazoDays,setPrazoDays]=useState(30)
  const [prazoDate,setPrazoDate]=useState('')
  const [issueDate,setIssueDate]=useState<Date>(new Date())
  const [deliveryType,setDelivType]=useState('pickup')
  const [deliveryFee,setDelivFee]=useState(0)
  const [deliveryAddr,setDelivAddr]=useState('')
  const [validUntil,setValidUntil]=useState(format(addDays(new Date(),20),'yyyy-MM-dd'))
  const [prodDays,setProdDays]=useState(DEFAULT_PRODUCTION_DAYS)
  const [delivDays,setDelivDays]=useState('')
  const [notes,setNotes]=useState('')
  const [status,setStatus]=useState('draft')
  const [companyData,setCompanyData]=useState<Record<string,unknown>|null>(null)

  useEffect(()=>{
    async function load(){
      const {data:{user}}=await supabase.auth.getUser()
      if(!user)return
      const r:any=await supabase.from('companies').select('*').eq('user_id',user.id).single()
      if(r?.data?.id)setCompanyData(r.data)
    }
    load()
  },[])

  const {data:customers}=useQuery<any[]>({
    queryKey:['customers-select',companyId],enabled:!!companyId,
    queryFn:async()=>{
      const r:any=await supabase.from('customers').select('id,name,phone,email').eq('company_id',companyId!).eq('is_balcao',false).order('name')
      return r?.data??[]
    },
  })
  const {data:products}=useQuery<any[]>({
    queryKey:['products-select',companyId],enabled:!!companyId,
    queryFn:async()=>{
      const r:any=await supabase.from('products').select('id,name,final_price,total_cost,material_cost,category,width,height,area,measurement_unit,finishings,finishing_type,technical_notes').eq('company_id',companyId!).eq('is_active',true).order('name')
      return r?.data??[]
    },
  })
  // Taxas/regras atuais da empresa (Configurações → Pagamentos) — usadas como
  // fallback para orçamentos sem snapshot próprio ainda (novos, ou antigos).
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
  const {data:itemFiles,refetch:refetchItemFiles}=useQuery<import('@/components/orcamentos/types').BudgetItemFile[]>({
    queryKey:['budget-item-files',editingBudgetId],
    enabled:!!editingBudgetId,
    queryFn:async()=>{
      const r:any=await supabase.from('budget_item_files').select('*').eq('budget_id',editingBudgetId!).order('created_at',{ascending:false})
      if(r.error)throw r.error
      return r.data??[]
    },
  })
  const filesByItem=(itemFiles??[]).reduce((acc:Record<string,import('@/components/orcamentos/types').BudgetItemFile>,f)=>{
    if(!acc[f.budget_item_id])acc[f.budget_item_id]=f
    return acc
  },{})

  // Carregar orçamento existente (modo edição)
  useEffect(()=>{
    if(!initialBudgetId)return
    let cancelled=false
    async function load(){
      const {data:b}=await(supabase.from('budgets')as any)
        .select('*,customers(name,email,phone,city,state,cpf_cnpj)')
        .eq('id',initialBudgetId).single()
      if(!b||cancelled)return
      const {data:bi}=await(supabase.from('budget_items')as any).select('*').eq('budget_id',b.id)
      if(cancelled)return
      const loadedItems=(bi??[]).map((i:any)=>({
        id:              i.id||uid(),
        type:            (i.product_id ? 'product' : 'manual') as 'product'|'manual',
        name:            i.name||'Item',
        description:     i.description||'',
        quantity:        Number(i.quantity)||1,
        unit_price:      Number(i.unit_price)||0,
        discount:        0,
        subtotal:        Number(i.subtotal)||0,
        product_id:      i.product_id||undefined,
        width:           i.width           ?? undefined,
        height:          i.height          ?? undefined,
        area:            i.area            ?? undefined,
        measurement_unit:i.measurement_unit?? 'm',
        finishings:      Array.isArray(i.finishings) ? i.finishings : [],
        finishing_type:  i.finishing_type  ?? undefined,
        technical_notes: i.technical_notes ?? undefined,
        pricing_mode:    (i.pricing_mode as 'fixed'|'square_meter') ?? 'fixed',
        price_per_m2:    i.price_per_m2    ?? undefined,
        variant_id:      i.variant_id      ?? undefined,
        variant_label:   i.variant_label   ?? undefined,
        unit_cost:       i.unit_cost!=null ? Number(i.unit_cost) : undefined,
        variations:      Array.isArray(i.variations) ? i.variations : undefined,
      }))
      setItems(loadedItems)
      setPersistedItemIds(new Set((bi??[]).map((i:any)=>i.id)))
      if(b.customer_id){setClientId(b.customer_id);setClientMode('existing')}
      else{setClientMode('existing');setClientId('')}
      setGlobalDisc(Number(b.discount)||0)
      setPayMethod((b as any).payment_method||'')
      setPayCond(((b as any).pay_condition as typeof payCondition)||'avista')
      setInstall(Number((b as any).installments)||2)
      setSignalAmt(Number((b as any).signal_amount)||0)
      setPrazoType(((b as any).prazo_type as 'dias'|'data')||'dias')
      setPrazoDays(Number((b as any).prazo_dias)||30)
      setPrazoDate((b as any).prazo_due_date?String((b as any).prazo_due_date).split('T')[0]:'')
      setIssueDate(b.created_at?new Date(b.created_at):new Date())
      // Formas de pagamento (PIX/Cartão) — restaura toggles e o snapshot de
      // taxas congelado neste orçamento (se já existir)
      setPixPayEnabled(!!(b as any).payment_pix_enabled)
      setCardPayEnabled(!!(b as any).payment_card_enabled)
      setPayCondRatesSnapshot((b as any).payment_terms?.rates ?? null)
      setDelivType((b as any).delivery_type||'pickup')
      setDelivFee(Number((b as any).delivery_fee)||0)
      setDelivAddr((b as any).delivery_addr||'')
      setValidUntil(b.valid_until?b.valid_until.split('T')[0]:'')
      setProdDays((b as any).production_days||DEFAULT_PRODUCTION_DAYS)
      setDelivDays((b as any).delivery_days||'')
      setNotes(b.notes||'');setStatus(b.status||'draft')
      setLoadingBudget(false)
    }
    load()
    return ()=>{cancelled=true}
  },[initialBudgetId])

  const subtotal=items.reduce((s,i)=>s+i.subtotal,0)
  const totalDisc=items.reduce((s,i)=>s+(i.unit_price*i.quantity*(i.discount/100)),0)+Number(globalDisc)
  const total=Math.max(0,subtotal+Number(deliveryFee)-totalDisc)
  // Taxas efetivas deste orçamento: o snapshot congelado tem prioridade; só
  // usa as Configurações atuais quando o orçamento ainda não tem nenhum.
  const effectivePayCondRates:PaymentConditionRates = payCondRatesSnapshot ?? liveRates
  const payCondPreview = buildPaymentConditionsSnapshot(effectivePayCondRates, total, cardPayEnabled, pixPayEnabled)
  const filteredCustomers=(customers??[]).filter(c=>clientSearch===''||c.name.toLowerCase().includes(clientSearch.toLowerCase()))
  const filteredProducts=(products??[]).filter(p=>prodSearch===''||p.name.toLowerCase().includes(prodSearch.toLowerCase()))

  async function resolveCustomerId():Promise<string|null>{
    if(clientMode==='new'&&newClient.name.trim()){
      const {data:nc,error}=await(supabase.from('customers')as any)
        .insert([{company_id:companyId!,name:newClient.name.trim(),phone:newClient.phone||null,email:newClient.email||null}])
        .select('id').single()
      if(error)throw error
      setClientId(nc.id);setClientMode('existing')
      qc.invalidateQueries({queryKey:['customers-select',companyId]})
      return nc.id
    }
    if(clientMode==='balcao'){
      const {data:nc,error}=await(supabase.from('customers')as any)
        .insert([{company_id:companyId!,name:balcaoClient.name.trim()||'Cliente Balcão',phone:balcaoClient.phone||null,is_balcao:true}])
        .select('id').single()
      if(error)throw error
      setClientId(nc.id);setClientMode('existing')
      qc.invalidateQueries({queryKey:['customers-select',companyId]})
      return nc.id
    }
    return clientId||null
  }
  function itemToRow(i:BudgetItem,budgetId:string){
    return {
      id:              i.id,
      budget_id:       budgetId,
      product_id:      i.product_id     || null,
      name:            i.name           || null,
      description:     i.description    || null,
      quantity:        i.quantity,
      unit_price:      i.unit_price,
      subtotal:        i.subtotal,
      width:           i.width          ?? null,
      height:          i.height         ?? null,
      area:            i.area           ?? null,
      measurement_unit:i.measurement_unit?? null,
      finishings:      i.finishings?.length ? i.finishings : null,
      finishing_type:  i.finishing_type ?? null,
      technical_notes: i.technical_notes?? null,
      pricing_mode:    i.pricing_mode   ?? 'fixed',
      price_per_m2:    i.price_per_m2   ?? null,
      ...(i.variant_id?{variant_id:i.variant_id,variant_label:i.variant_label??null,unit_cost:i.unit_cost??null}:{}),
      variations:      i.variations?.length ? i.variations : null,
    }
  }
  async function ensureBudgetId():Promise<string>{
    if(editingBudgetId)return editingBudgetId
    if(!ensureBudgetIdRef.current){
      ensureBudgetIdRef.current=(async()=>{
        try{
          const finalCustomerId=await resolveCustomerId()
          const pixSnapshot=extractPixSnapshot(companyData)
          let budgetRes:any=await(supabase.from('budgets')as any)
            .insert([{company_id:companyId!,customer_id:finalCustomerId,status:'draft',budget_number:'',subtotal:0,discount:0,total:0,...pixSnapshot}])
            .select('id').single()
          if(budgetRes?.error?.code==='42703'||budgetRes?.error?.code==='PGRST204'){
            budgetRes=await(supabase.from('budgets')as any)
              .insert([{company_id:companyId!,customer_id:finalCustomerId,status:'draft',budget_number:'',subtotal:0,discount:0,total:0}])
              .select('id').single()
          }
          const {data:budget,error}=budgetRes
          if(error)throw error
          setEditingBudgetId(budget.id);setAutoCreatedDraftId(budget.id)
          return budget.id as string
        }catch(err){
          ensureBudgetIdRef.current=null
          throw err
        }
      })()
    }
    return ensureBudgetIdRef.current
  }
  async function upsertItemRow(item:BudgetItem,budgetId:string){
    const {error}=await(supabase.from('budget_items')as any).upsert([itemToRow(item,budgetId)])
    if(error)throw error
  }
  async function persistItemForArtwork(item:BudgetItem){
    try{
      const budgetId=await ensureBudgetId()
      await upsertItemRow(item,budgetId)
      setPersistedItemIds(prev=>{const n=new Set(prev);n.add(item.id);return n})
    }catch(err){
      console.error('[orcamentos] falha ao preparar item para receber arte:',err)
      toast('error','Não foi possível preparar o item para receber arte agora. Você ainda pode salvar o orçamento normalmente e anexar a arte depois.')
    }
  }
  function addItemFromProduct(p:any,variant?:VariantSelection){
    const unitPrice=variant?variant.pricing.price:Number(p.final_price)
    const newItem:BudgetItem={
      id:uid(),type:'product',name:p.name,description:variant?`Variação: ${variant.label}`:'',
      quantity:1,unit_price:unitPrice,discount:0,subtotal:unitPrice,
      product_id:p.id,
      ...(variant?{variant_id:variant.variantId,variant_label:variant.label,unit_cost:variant.pricing.cost}:{}),
      width:           p.width          ?? undefined,
      height:          p.height         ?? undefined,
      area:            p.area           ?? undefined,
      measurement_unit:p.measurement_unit?? undefined,
      finishings:      Array.isArray(p.finishings) ? p.finishings : [],
      finishing_type:  p.finishing_type ?? undefined,
      technical_notes: p.technical_notes?? undefined,
    }
    setItems(prev=>[...prev,newItem])
    setAddMode(null);setProdSearch('')
    persistItemForArtwork(newItem)
  }
  function openNewItem(type:'service'|'manual'){
    setEditItem({id:uid(),type,name:'',description:'',quantity:1,unit_price:0,discount:0,subtotal:0,finishings:[],pricing_mode:'fixed',measurement_unit:'m'})
    setAddMode(null)
  }
  function addVariationRow(){
    setEditItem(p=>p?{...p,variations:[...(p.variations??[]),{id:uid(),label:'',quantity:1,total_price:0}]}:null)
  }
  function updateVariationRow(id:string,patch:Partial<BudgetItemVariation>){
    setEditItem(p=>p?{...p,variations:(p.variations??[]).map(v=>v.id===id?{...v,...patch}:v)}:null)
  }
  function removeVariationRow(id:string){
    setEditItem(p=>p?{...p,variations:(p.variations??[]).filter(v=>v.id!==id)}:null)
  }
  function applySquareMeterCalc(base: BudgetItem, overrides: Partial<BudgetItem>): BudgetItem {
    const merged = {...base, ...overrides}
    const w = merged.width, h = merged.height
    const u = merged.measurement_unit ?? 'm'
    const ppm2 = merged.price_per_m2 ?? 0
    const area = w && h && w > 0 && h > 0 ? calculateAreaM2(w, h, u) : 0
    const unit_price = area * ppm2
    return {...merged, area: area || undefined, unit_price}
  }
  function withVariationsEffective(item:BudgetItem):BudgetItem{
    const vs=item.variations
    if(!vs||vs.length===0)return item
    const first=vs[0]
    const quantity=Number(first.quantity)||1
    const total=Number(first.total_price)||0
    return {...item,quantity,unit_price:quantity>0?total/quantity:0}
  }
  function saveEditItem(rawItem:BudgetItem){
    const item=withVariationsEffective(rawItem)
    const sub=item.unit_price*item.quantity*(1-item.discount/100)
    const updated={...item,subtotal:sub}
    setItems(prev=>{
      const idx=prev.findIndex(i=>i.id===item.id)
      if(idx>=0){const n=[...prev];n[idx]=updated;return n}
      return [...prev,updated]
    })
    setEditItem(null)
    persistItemForArtwork(updated)
  }
  function applyVariantToItem(item:BudgetItem,sel:VariantSelection){
    const rest=(item.description||'').split('\n').filter(l=>!l.startsWith('Variação:')).join('\n')
    saveEditItem({...item,unit_price:sel.pricing.price,unit_cost:sel.pricing.cost,variant_id:sel.variantId,variant_label:sel.label,
      description:[`Variação: ${sel.label}`,rest].filter(Boolean).join('\n')})
  }
  function duplicateItem(item:BudgetItem){
    const copy:BudgetItem={...item,id:uid()}
    setItems(prev=>{
      const idx=prev.findIndex(i=>i.id===item.id)
      const n=[...prev]
      n.splice(idx+1,0,copy)
      return n
    })
    persistItemForArtwork(copy)
  }
  async function removeItem(id:string){
    const wasPersisted=persistedItemIds.has(id)
    setItems(prev=>prev.filter(i=>i.id!==id))
    if(!wasPersisted)return
    setPersistedItemIds(prev=>{if(!prev.has(id))return prev;const n=new Set(prev);n.delete(id);return n})
    try{
      const f=filesByItem[id]
      if(f)await supabase.storage.from('order-files').remove([f.file_path])
      await(supabase.from('budget_items')as any).delete().eq('id',id)
      refetchItemFiles()
    }catch(err){
      console.error('[orcamentos] falha ao remover item já persistido:',err)
    }
  }

  const saveMutation=useMutation({
    mutationFn:async()=>{
      setSaving(true)
      const finalCustomerId=await resolveCustomerId()
      const basePayload={
        customer_id: finalCustomerId||null,
        notes:       notes||null,
        valid_until: validUntil?new Date(validUntil).toISOString():null,
        subtotal, discount:totalDisc, total, status,
      }
      // Formas de pagamento: congela as taxas na 1ª vez (criação) e, a cada
      // save seguinte, recalcula só os VALORES (cartão/PIX/parcelas) com o
      // total atual — sem nunca reescrever as taxas já congeladas, mesmo que
      // as Configurações tenham mudado nesse meio-tempo.
      const payCondRatesToFreeze = payCondRatesSnapshot ?? liveRates
      const payCondSnapshot = buildPaymentConditionsSnapshot(payCondRatesToFreeze, total, cardPayEnabled, pixPayEnabled)
      const extraPayload={
        updated_at:      new Date().toISOString(),
        payment_pix_enabled:  pixPayEnabled,
        payment_card_enabled: cardPayEnabled,
        payment_terms:        (pixPayEnabled||cardPayEnabled) ? payCondSnapshot : null,
        payment_method:  payMethod||null,
        pay_condition:   payCondition||null,
        installments:    installments>1?installments:null,
        signal_amount:   (()=>{
          if(payCondition!=='entrada') return null
          const v = signalMode==='percent'
            ? Math.round(total*(signalPct/100)*100)/100
            : signalAmt
          return v>0 ? v : null
        })(),
        prazo_type:      payCondition==='prazo' ? prazoType : null,
        prazo_dias:      payCondition!=='prazo' ? null : (
          prazoType==='dias' ? Math.max(1,prazoDays) : prazoEquivDays(issueDate,prazoDate)
        ),
        prazo_due_date:  payCondition!=='prazo' ? null : (
          prazoType==='data' ? (prazoDate||null) : format(prazoVencimento(issueDate,prazoDays),'yyyy-MM-dd')
        ),
        delivery_type:   deliveryType||null,
        delivery_fee:    deliveryType==='pickup' ? 0 : (deliveryFee||0),
        delivery_addr:   deliveryType==='pickup'
          ? (companyPickupAddressText(companyData as any) || null)
          : (deliveryAddr||null),
        delivery_days:   delivDays||null,
        production_days: prodDays||null,
      }
      const budgetPayload = { ...basePayload, ...extraPayload }
      let budgetId:string

      if(editingBudgetId){
        let updateRes:any=await(supabase.from('budgets')as any).update(budgetPayload).eq('id',editingBudgetId)
        if(updateRes?.error?.code==='42703'||updateRes?.error?.code==='PGRST204'){
          updateRes=await(supabase.from('budgets')as any).update(basePayload).eq('id',editingBudgetId)
        }
        if(updateRes?.error)throw updateRes.error
        budgetId=editingBudgetId
        const {data:existingItems}=await(supabase.from('budget_items')as any).select('id').eq('budget_id',budgetId)
        const currentIds=new Set(items.map(i=>i.id))
        const idsToDelete=(existingItems??[]).map((r:any)=>r.id).filter((id:string)=>!currentIds.has(id))
        if(idsToDelete.length>0){
          await(supabase.from('budget_items')as any).delete().in('id',idsToDelete)
        }
      }else{
        const pixSnapshot = extractPixSnapshot(companyData)
        let budgetRes:any = await(supabase.from('budgets')as any)
          .insert([{company_id:companyId!,...budgetPayload,...pixSnapshot,budget_number:''}]).select('id').single()
        if(budgetRes?.error?.code==='42703'||budgetRes?.error?.code==='PGRST204'){
          budgetRes=await(supabase.from('budgets')as any)
            .insert([{company_id:companyId!,...basePayload,budget_number:''}]).select('id').single()
        }
        const {data:budget,error:bErr}=budgetRes
        if(bErr)throw bErr
        budgetId=budget.id
      }

      if(budgetId&&items.length>0){
        await(supabase.from('budget_items')as any).upsert(items.map(i=>itemToRow(i,budgetId)))
      }
      return budgetId
    },
    onSuccess:(budgetId)=>{
      qc.invalidateQueries({queryKey:['budgets',companyId]})
      toast('success',openedAsEdit?'Orçamento atualizado!':'Orçamento salvo!')
      setSaving(false);setAutoCreatedDraftId(null)
      onSaved(budgetId)
    },
    onError:(err:Error)=>{console.error('[orcamentos]',err);toast('error',`Erro: ${err.message}`);setSaving(false)},
  })

  function handleCancel(){
    if(autoCreatedDraftId){
      const draftId=autoCreatedDraftId
      setAutoCreatedDraftId(null)
      ;(async()=>{
        try{
          await(supabase.from('budgets')as any).delete().eq('id',draftId)
          qc.invalidateQueries({queryKey:['budgets',companyId]})
        }catch(err){
          console.error('[orcamentos] falha ao descartar rascunho abandonado:',err)
        }
      })()
    }
    onCancel()
  }

  function canSave(){
    const hasClient = clientMode==='existing'?!!clientId:clientMode==='balcao'?true:newClient.name.trim().length>0
    if(!hasClient)return false
    if(items.length===0)return false
    if(payCondition==='prazo'){
      if(prazoType==='dias')return prazoDays>=1
      return !!prazoDate&&prazoDate>=format(new Date(),'yyyy-MM-dd')
    }
    return true
  }

  if(loadingBudget){
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={24} className="animate-spin text-primary"/>
      </div>
    )
  }

  const sectionClass="card p-4 sm:p-6 space-y-4"
  const sectionTitleClass="flex items-center gap-2 text-sm font-bold text-text-primary dark:text-stone-100"

  return(
    <div className="pb-28">
      {/* Header */}
      <div className="sticky top-0 z-20 -mx-3 sm:-mx-5 lg:-mx-6 px-3 sm:px-5 lg:px-6 py-3 mb-4 bg-surface/95 dark:bg-[#15110E]/95 backdrop-blur-sm border-b border-border dark:border-stone-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={handleCancel} className="p-2 rounded-xl text-text-muted hover:text-primary hover:bg-primary-50 dark:hover:bg-white/5 transition-colors flex-shrink-0">
            <ArrowLeft size={18}/>
          </button>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-text-primary dark:text-stone-100 truncate">{openedAsEdit?'Editar Orçamento':'Novo Orçamento'}</h1>
            <p className="text-xs text-text-muted dark:text-stone-500">Preencha tudo em uma única página</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="hidden sm:block text-lg font-bold text-primary">{fmt(total)}</span>
          <button onClick={()=>saveMutation.mutate()} disabled={saving||!canSave()}
            className="btn-primary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
            {saving?<Loader2 size={15} className="animate-spin"/>:<Save size={15}/>}
            {saving?'Salvando...':'Salvar orçamento'}
          </button>
        </div>
      </div>

      <div className="space-y-5">
        {/* ── Cliente ── */}
        <section className={sectionClass}>
          <div className={sectionTitleClass}><User size={15} className="text-primary"/>Cliente</div>
          <p className="text-xs text-text-muted dark:text-stone-500 -mt-2">Selecione, cadastre ou use cliente balcão</p>
          <div className="grid grid-cols-3 gap-2">
            {(['existing','new','balcao']as const).map(mode=>(
              <button key={mode} onClick={()=>setClientMode(mode)}
                className={clsx('flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-medium transition-all',
                  clientMode===mode?'border-primary bg-primary-50 dark:bg-primary/10 text-primary':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                <User size={15}/>{mode==='existing'?'Já cadastrado':mode==='new'?'Novo cliente':'Cliente balcão'}
              </button>
            ))}
          </div>
          {clientMode==='existing'?(
            <div className="space-y-2">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"/>
                <input type="text" className="input pl-9" placeholder="Buscar cliente..." value={clientSearch} onChange={e=>setClientSearch(e.target.value)}/>
              </div>
              <div className="max-h-52 overflow-y-auto rounded-xl border border-border dark:border-stone-700 divide-y divide-border dark:divide-stone-800">
                {filteredCustomers.length===0?(<p className="text-xs text-text-muted text-center py-6">Nenhum cliente encontrado</p>
                ):filteredCustomers.map((c:any)=>(
                  <button key={c.id} type="button" onClick={()=>setClientId(c.id)}
                    className={clsx('w-full text-left px-4 py-3 flex items-center gap-3 transition-all hover:bg-primary-50/50 dark:hover:bg-primary/5',clientId===c.id?'bg-primary-50 dark:bg-primary/10':'')}>
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary flex-shrink-0">{c.name.charAt(0).toUpperCase()}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-text-primary dark:text-stone-100 leading-snug break-words">{c.name}</p>
                      {c.phone&&<p className="text-[10px] text-text-muted">{c.phone}</p>}
                    </div>
                    {clientId===c.id&&<CheckCircle size={15} className="text-primary flex-shrink-0"/>}
                  </button>
                ))}
              </div>
            </div>
          ):clientMode==='new'?(
            <div className="space-y-3 p-4 rounded-xl border border-border dark:border-stone-700 bg-primary-50/30 dark:bg-primary/5">
              <p className="text-xs font-semibold text-text-muted uppercase tracking-wider">Dados do novo cliente</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Nome *</label>
                  <input className="input" placeholder="Nome completo" value={newClient.name} onChange={e=>setNewClient(p=>({...p,name:e.target.value}))}/>
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">WhatsApp</label>
                  <input className="input" placeholder="(11) 99999-9999" value={newClient.phone} onChange={e=>setNewClient(p=>({...p,phone:e.target.value}))}/>
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">E-mail</label>
                  <input className="input" type="email" placeholder="email@exemplo.com" value={newClient.email} onChange={e=>setNewClient(p=>({...p,email:e.target.value}))}/>
                </div>
              </div>
            </div>
          ):(
            <div className="space-y-3 p-4 rounded-xl border border-border dark:border-stone-700 bg-primary-50/30 dark:bg-primary/5">
              <p className="text-xs font-semibold text-text-muted uppercase tracking-wider">Dados do cliente balcão</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Nome</label>
                  <input className="input" placeholder="Nome completo" value={balcaoClient.name} onChange={e=>setBalcaoClient(p=>({...p,name:e.target.value}))}/>
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Telefone</label>
                  <input className="input" placeholder="(11) 99999-9999" value={balcaoClient.phone} onChange={e=>setBalcaoClient(p=>({...p,phone:e.target.value}))}/>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* ── Itens ── */}
        <section className={sectionClass}>
          <div className={sectionTitleClass}><Package size={15} className="text-primary"/>Itens do orçamento</div>
          <p className="text-xs text-text-muted dark:text-stone-500 -mt-2">Adicione produtos, serviços ou itens personalizados</p>
          <div className="grid grid-cols-3 gap-2">
            {([
              {key:'product',label:'Produto',icon:Package,sub:'do catálogo'},
              {key:'service',label:'Serviço',icon:FileText,sub:'personalizado'},
              {key:'manual', label:'Manual', icon:Edit3,  sub:'item livre'},
            ]).map(({key,label,icon:Ic,sub})=>(
              <button key={key} type="button"
                onClick={()=>{if(key==='product')setAddMode('product');else openNewItem(key as 'service'|'manual')}}
                className={clsx('flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border text-center transition-all',
                  addMode===key?'border-primary bg-primary-50 dark:bg-primary/10':'border-border dark:border-stone-700 hover:border-primary/50 hover:bg-primary-50/30 dark:hover:bg-primary/5')}>
                <Ic size={16} className="text-primary"/>
                <span className="text-xs font-semibold text-text-primary dark:text-stone-100">{label}</span>
                <span className="text-[10px] text-text-muted">{sub}</span>
              </button>
            ))}
          </div>
          {addMode==='product'&&(
            <div className="rounded-xl border border-primary/30 bg-primary-50/30 dark:bg-primary/5 overflow-hidden">
              <div className="p-3 border-b border-border dark:border-stone-800">
                <div className="relative">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"/>
                  <input autoFocus className="input pl-9 py-2 text-sm" placeholder="Buscar produto..." value={prodSearch} onChange={e=>setProdSearch(e.target.value)}/>
                </div>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-border dark:divide-stone-800">
                {filteredProducts.length===0?(<p className="text-xs text-text-muted text-center py-4">Nenhum produto encontrado</p>
                ):filteredProducts.map((p:any)=>(
                  <button key={p.id} type="button" onClick={()=>(productsWithVariantsLoading||productsWithVariants.has(p.id))?setVariantProduct(p):addItemFromProduct(p)}
                    className="w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-primary-50/50 dark:hover:bg-primary/10 transition-colors">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text-primary dark:text-stone-100 leading-snug break-words">{p.name}</p>
                      <p className="text-[10px] text-text-muted">{p.category}</p>
                    </div>
                    <span className="text-sm font-bold text-primary flex-shrink-0">{fmt(Number(p.final_price))}</span>
                  </button>
                ))}
              </div>
              <div className="p-2 flex justify-end border-t border-border dark:border-stone-800">
                <button type="button" onClick={()=>setAddMode(null)} className="text-xs text-text-muted hover:text-primary transition-colors">Fechar</button>
              </div>
            </div>
          )}
          {changeVariantItem&&(()=>{
            const prod=(products??[]).find((x:any)=>x.id===changeVariantItem.product_id)
            return prod?(
              <VariantPickerModal product={prod}
                onClose={()=>setChangeVariantItem(null)}
                onConfirm={sel=>{applyVariantToItem(changeVariantItem,sel);setChangeVariantItem(null)}}/>
            ):null
          })()}
          {variantProduct&&(
            <VariantPickerModal product={variantProduct}
              onClose={()=>setVariantProduct(null)}
              onConfirm={sel=>{addItemFromProduct(variantProduct,sel);setVariantProduct(null)}}/>
          )}
          {items.length>0?(
            <div className="space-y-2">
              {items.map(item=>(
                <div key={item.id} className="p-3.5 rounded-xl border border-border dark:border-stone-700 bg-white dark:bg-white/[0.02] hover:border-primary/40 transition-all group space-y-0">
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-text-primary dark:text-stone-100 leading-snug break-words">{item.name||'Item sem nome'}</p>
                          {item.variant_label&&<p className="text-[11px] text-primary mt-0.5">Variação: {item.variant_label}</p>}
                          {(item.variations?.length??0)>0?(
                            <p className="text-xs text-text-muted mt-0.5">{item.variations!.length} variações: {item.variations!.map(v=>v.label||`${v.quantity}×`).join(', ')}</p>
                          ):(
                            <p className="text-xs text-text-muted mt-0.5">{item.quantity}× {fmt(item.unit_price)}{item.discount>0&&<span className="ml-1 text-green-600 dark:text-green-400">−{item.discount}%</span>}</p>
                          )}
                        </div>
                        <p className="text-sm font-bold text-primary flex-shrink-0">{fmt(item.subtotal)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 sm:opacity-100 transition-opacity flex-shrink-0">
                      {(()=>{
                        const linked=item.product_id&&productsWithVariants.has(item.product_id)
                          ?(products??[]).find((x:any)=>x.id===item.product_id):null
                        const candidate=linked??(!item.product_id?(products??[]).find((x:any)=>
                          productsWithVariants.has(x.id)&&x.name.trim().toLowerCase()===item.name.trim().toLowerCase()):null)
                        if(!candidate)return null
                        return (
                          <button type="button" onClick={()=>setChangeVariantItem({...item,product_id:candidate.id})}
                            className="px-2 py-1.5 rounded-lg text-[11px] font-medium text-primary hover:bg-primary-50 transition-colors">
                            {item.variant_label?'Trocar variação':'Escolher variação'}
                          </button>
                        )
                      })()}
                      <button type="button" onClick={()=>setEditItem(item)} className="p-1.5 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 transition-colors" title="Editar"><Edit3 size={13}/></button>
                      <button type="button" onClick={()=>duplicateItem(item)} className="p-1.5 rounded-lg text-text-muted hover:text-primary hover:bg-primary-50 transition-colors" title="Duplicar item"><Copy size={13}/></button>
                      <button type="button" onClick={()=>removeItem(item.id)} className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-colors" title="Excluir"><Trash2 size={13}/></button>
                    </div>
                  </div>
                  {editingBudgetId&&persistedItemIds.has(item.id)?(
                    <BudgetItemArtwork
                      budgetId={editingBudgetId}
                      budgetItemId={item.id}
                      file={filesByItem[item.id]??null}
                      onChanged={()=>refetchItemFiles()}
                    />
                  ):(
                    <p className="pt-2.5 mt-2.5 border-t border-border dark:border-stone-800 text-[11px] text-text-muted dark:text-stone-500 flex items-center gap-1.5">
                      <Paperclip size={11}/> Salve o orçamento para anexar arte a este item.
                    </p>
                  )}
                </div>
              ))}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-primary-50/50 dark:bg-primary/5 border border-border dark:border-stone-700">
                <span className="text-xs text-text-muted flex-1">Desconto global (R$)</span>
                <input type="number" step="0.01" min="0" className="input w-28 text-sm text-right py-1.5" value={globalDisc} onChange={e=>setGlobalDisc(Number(e.target.value))}/>
              </div>
            </div>
          ):(
            <div className="text-center py-8 text-text-muted dark:text-stone-500">
              <Package size={28} className="mx-auto mb-2 opacity-30"/>
              <p className="text-sm">Nenhum item adicionado</p>
              <p className="text-xs mt-0.5">Use os botões acima para adicionar</p>
            </div>
          )}
          {items.length>0&&(
            <div className="rounded-xl p-4 border border-primary/20 bg-primary-50/30 dark:bg-primary/5">
              <div className="flex items-center justify-between text-sm"><span className="text-text-secondary dark:text-stone-400">Subtotal</span><span className="font-medium text-text-primary dark:text-stone-100">{fmt(subtotal)}</span></div>
              {totalDisc>0&&<div className="flex items-center justify-between text-sm mt-1"><span className="text-green-600 dark:text-green-400">Desconto</span><span className="text-green-600 dark:text-green-400">−{fmt(totalDisc)}</span></div>}
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-border dark:border-stone-700"><span className="text-sm font-bold text-text-primary dark:text-stone-100">Total</span><span className="text-lg font-bold text-primary">{fmt(total)}</span></div>
            </div>
          )}
        </section>

        {/* ── Pagamento ── */}
        <section className={sectionClass}>
          <div className={sectionTitleClass}><CreditCard size={15} className="text-primary"/>Pagamento</div>
          <p className="text-xs text-text-muted dark:text-stone-500 -mt-2">Defina a forma e condição</p>
          <div>
            <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Forma de pagamento</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PAYMENT_OPTIONS.map(opt=>(
                <button key={opt} type="button" onClick={()=>setPayMethod(opt)}
                  className={clsx('py-2.5 px-3 rounded-xl text-sm font-medium border transition-all',payMethod===opt?'border-primary bg-primary text-white':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                  {opt}
                </button>
              ))}
            </div>
            {payMethod==='PIX'&&!(companyData as any)?.pix_key&&(
              <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                <Info size={12} className="flex-shrink-0"/>
                PIX não configurado. Cadastre sua chave em Configurações → Empresa para que ela apareça automaticamente no orçamento.
              </p>
            )}
          </div>
          <div>
            <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Condição</p>
            <div className="grid grid-cols-2 gap-2">
              {[{val:'avista',label:'À vista'},{val:'parcelado',label:'Parcelado'},{val:'entrada',label:'Entrada + Saldo'},{val:'prazo',label:'Prazo'}].map(({val,label})=>(
                <button key={val} type="button" onClick={()=>setPayCond(val as typeof payCondition)}
                  className={clsx('py-2.5 px-3 rounded-xl text-sm font-medium border transition-all',payCondition===val?'border-primary bg-primary-50 dark:bg-primary/15 text-primary':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {payCondition==='parcelado'&&(
            <div className="flex items-center gap-4 p-3 rounded-xl bg-primary-50/50 dark:bg-primary/5 border border-border dark:border-stone-700">
              <span className="text-sm text-text-secondary dark:text-stone-400">Parcelas</span>
              <div className="flex items-center gap-2 ml-auto">
                <button type="button" onClick={()=>setInstall(Math.max(2,installments-1))} className="w-7 h-7 rounded-lg border border-border dark:border-stone-600 flex items-center justify-center hover:border-primary transition-colors"><Minus size={12}/></button>
                <span className="text-sm font-bold text-primary w-6 text-center">{installments}x</span>
                <button type="button" onClick={()=>setInstall(Math.min(24,installments+1))} className="w-7 h-7 rounded-lg border border-border dark:border-stone-600 flex items-center justify-center hover:border-primary transition-colors"><Plus size={12}/></button>
              </div>
              <span className="text-sm font-bold text-primary">{fmt(total/installments)}/mês</span>
            </div>
          )}
          {payCondition==='entrada'&&(()=>{
            const entradaVal = signalMode==='percent'
              ? Math.round(total * (signalPct/100) * 100) / 100
              : signalAmt
            const entradaPct = total > 0
              ? Math.round((entradaVal/total)*100*10)/10
              : 0
            const restante = Math.max(0, total - entradaVal)
            return (
              <div className="p-4 rounded-xl bg-primary-50/50 dark:bg-primary/5 border border-primary/20 space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-text-muted uppercase tracking-wider flex-1">Tipo de entrada</span>
                  <div className="flex rounded-xl border border-border dark:border-stone-600 overflow-hidden">
                    <button type="button"
                      onClick={()=>{ setSignalMode('value'); setSignalAmt(Math.round(total*(signalPct/100)*100)/100) }}
                      className={clsx('px-3 py-1.5 text-xs font-semibold transition-all', signalMode==='value'?'bg-primary text-white':'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5')}>
                      R$
                    </button>
                    <button type="button"
                      onClick={()=>{ setSignalMode('percent'); setSignalPct(total>0?Math.round((signalAmt/total)*100):50) }}
                      className={clsx('px-3 py-1.5 text-xs font-semibold transition-all', signalMode==='percent'?'bg-primary text-white':'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5')}>
                      %
                    </button>
                  </div>
                </div>
                {signalMode==='value' ? (
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-text-secondary dark:text-stone-400 flex-1">Valor da entrada</span>
                    <div className="relative w-36">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-muted font-medium">R$</span>
                      <input type="number" step="0.01" min="0" max={total}
                        className="input pl-8 text-sm text-right py-1.5"
                        value={signalAmt||''}
                        onChange={e=>{
                          const v=Math.max(0,Math.min(total,Number(e.target.value)||0))
                          setSignalAmt(v)
                          if(total>0) setSignalPct(Math.round((v/total)*100*10)/10)
                        }}/>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-text-secondary dark:text-stone-400 flex-1">Percentual da entrada</span>
                    <div className="flex items-center gap-2">
                      {[25,30,50,70].map(p=>(
                        <button key={p} type="button"
                          onClick={()=>{ setSignalPct(p); setSignalAmt(Math.round(total*(p/100)*100)/100) }}
                          className={clsx('text-[10px] font-bold px-2 py-1 rounded-lg border transition-all',
                            signalPct===p?'border-primary bg-primary text-white':'border-border dark:border-stone-600 text-text-muted hover:border-primary hover:text-primary')}>
                          {p}%
                        </button>
                      ))}
                      <div className="relative w-24">
                        <input type="number" step="1" min="1" max="99"
                          className="input text-sm text-right py-1.5 pr-6"
                          value={signalPct||''}
                          onChange={e=>{
                            const v=Math.max(1,Math.min(99,Number(e.target.value)||0))
                            setSignalPct(v)
                            setSignalAmt(Math.round(total*(v/100)*100)/100)
                          }}/>
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">%</span>
                      </div>
                    </div>
                  </div>
                )}
                <div className="rounded-xl overflow-hidden border border-primary/15">
                  <div className="flex items-center justify-between px-3 py-2 bg-primary-50/60 dark:bg-primary/5">
                    <span className="flex flex-col">
                      <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Entrada ({entradaPct}%)</span>
                      <span className="text-[10px] text-text-muted dark:text-stone-400">A pagar antecipadamente</span>
                    </span>
                    <span className="text-sm font-bold text-text-primary dark:text-stone-100">{fmt(entradaVal)}</span>
                  </div>
                  <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-surface-dark border-t border-primary/10">
                    <span className="flex flex-col">
                      <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Saldo restante ({Math.round((100-entradaPct)*10)/10}%)</span>
                      <span className="text-[10px] text-text-muted dark:text-stone-400">A pagar posteriormente</span>
                    </span>
                    <span className="text-sm font-bold text-primary">{fmt(restante)}</span>
                  </div>
                </div>
                <p className="text-[10px] text-text-muted dark:text-stone-400 leading-snug">
                  Isto define <span className="font-semibold">como</span> o cliente vai pagar. O recebimento só é
                  registrado no financeiro quando você lançar o pagamento no pedido.
                </p>
              </div>
            )
          })()}
          {payCondition==='prazo'&&(()=>{
            const vencDate=prazoVencimento(issueDate,prazoDays)
            const equivDays=prazoEquivDays(issueDate,prazoDate)
            const todayStr=format(new Date(),'yyyy-MM-dd')
            return (
              <div className="p-4 rounded-xl bg-primary-50/50 dark:bg-primary/5 border border-primary/20 space-y-3">
                <div className="flex rounded-xl border border-border dark:border-stone-600 overflow-hidden w-fit">
                  <button type="button" onClick={()=>setPrazoType('dias')}
                    className={clsx('px-3 py-1.5 text-xs font-semibold transition-all',prazoType==='dias'?'bg-primary text-white':'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5')}>
                    Informar em dias
                  </button>
                  <button type="button" onClick={()=>setPrazoType('data')}
                    className={clsx('px-3 py-1.5 text-xs font-semibold transition-all',prazoType==='data'?'bg-primary text-white':'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5')}>
                    Escolher data
                  </button>
                </div>
                {prazoType==='dias' ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      {[7,15,30,45,60,90].map(d=>(
                        <button key={d} type="button" onClick={()=>setPrazoDays(d)}
                          className={clsx('text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-all',
                            prazoDays===d?'border-primary bg-primary text-white':'border-border dark:border-stone-600 text-text-muted hover:border-primary hover:text-primary')}>
                          {d} dias
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm text-text-secondary dark:text-stone-400 flex-1">Prazo (dias)</span>
                      <input type="number" min="1" step="1" className="input w-24 text-sm text-right py-1.5"
                        value={prazoDays||''}
                        onChange={e=>setPrazoDays(Math.max(1,Number(e.target.value)||1))}/>
                    </div>
                    <div className="rounded-xl overflow-hidden border border-primary/15">
                      <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-surface-dark">
                        <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">Vencimento</span>
                        <span className="text-sm font-bold text-primary">{format(vencDate,"dd/MM/yyyy (EEEE)",{locale:ptBR})}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div>
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Data de vencimento</label>
                      <input type="date" min={todayStr} className="input text-sm"
                        value={prazoDate}
                        onChange={e=>setPrazoDate(e.target.value)}/>
                    </div>
                    {prazoDate&&(
                      <div className="rounded-xl overflow-hidden border border-primary/15">
                        <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-surface-dark">
                          <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">Prazo equivalente</span>
                          <span className="text-sm font-bold text-primary">{equivDays} {equivDays===1?'dia':'dias'}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          <div className="pt-2 border-t border-border dark:border-stone-800">
            <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <Percent size={12}/> Formas de pagamento
            </p>
            <p className="text-[11px] text-text-muted dark:text-stone-500 mb-2.5">
              Opcional — ofereça PIX à vista com desconto e/ou cartão de crédito parcelado ao cliente no link público. Não afeta a condição acima.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2.5">
              <button type="button" onClick={()=>setPixPayEnabled(v=>!v)}
                className={clsx('flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl border text-sm font-medium transition-all',pixPayEnabled?'border-primary bg-primary-50 dark:bg-primary/15 text-primary':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                <span>PIX à vista {effectivePayCondRates.pix_discount_percent>0&&`(−${effectivePayCondRates.pix_discount_percent}%)`}</span>
                {pixPayEnabled?<CheckCircle size={15}/>:<span className="w-3.5 h-3.5 rounded-full border border-current opacity-40"/>}
              </button>
              <button type="button" onClick={()=>setCardPayEnabled(v=>!v)}
                className={clsx('flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl border text-sm font-medium transition-all',cardPayEnabled?'border-primary bg-primary-50 dark:bg-primary/15 text-primary':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                <span>Cartão de crédito {effectivePayCondRates.card_surcharge_percent>0&&`(+${effectivePayCondRates.card_surcharge_percent}%)`}</span>
                {cardPayEnabled?<CheckCircle size={15}/>:<span className="w-3.5 h-3.5 rounded-full border border-current opacity-40"/>}
              </button>
            </div>
            {(pixPayEnabled||cardPayEnabled)&&total>0&&(
              <div className="rounded-xl overflow-hidden border border-primary/15 divide-y divide-primary/10">
                <div className="flex items-center justify-between px-3 py-2 bg-primary-50/40 dark:bg-primary/5">
                  <span className="text-xs text-text-muted dark:text-stone-400">Valor original</span>
                  <span className="text-sm font-medium text-text-primary dark:text-stone-100">{fmt(total)}</span>
                </div>
                {cardPayEnabled&&(
                  <div className="px-3 py-2 bg-white dark:bg-surface-dark space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-text-primary dark:text-stone-100">Cartão de crédito</span>
                      <span className="text-sm font-bold text-primary">{fmt(payCondPreview.card_total)}</span>
                    </div>
                    <p className="text-[10px] text-text-muted dark:text-stone-500">
                      Até {payCondPreview.max_installments}x de {fmt(payCondPreview.installment_options[payCondPreview.installment_options.length-1]?.installment_amount??payCondPreview.card_total)}
                    </p>
                  </div>
                )}
                {pixPayEnabled&&(
                  <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-surface-dark">
                    <span className="text-xs font-semibold text-text-primary dark:text-stone-100">PIX à vista</span>
                    <span className="text-sm font-bold text-green-600 dark:text-green-400">{fmt(payCondPreview.pix_total)}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* ── Entrega e prazos ── */}
        <section className={sectionClass}>
          <div className={sectionTitleClass}><Truck size={15} className="text-primary"/>Entrega e prazos</div>
          <p className="text-xs text-text-muted dark:text-stone-500 -mt-2">Como o pedido será entregue?</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {DELIVERY_OPTIONS.map(opt=>(
              <button key={opt.value} type="button" onClick={()=>setDelivType(opt.value)}
                className={clsx('flex items-center gap-2 py-2.5 px-3 rounded-xl border text-sm font-medium transition-all',deliveryType===opt.value?'border-primary bg-primary-50 dark:bg-primary/15 text-primary':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                <span>{opt.emoji}</span>{opt.label}
              </button>
            ))}
          </div>
          {deliveryType==='pickup'&&(()=>{
            const pickupLines=companyPickupAddressLines(companyData as any)
            return (
            <div className="p-4 rounded-xl bg-primary-50/40 dark:bg-primary/5 border border-primary/20">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-1.5">📍 Local de retirada</p>
              {pickupLines.length>0?(
                <>
                  <div className="text-sm text-text-primary dark:text-stone-100 leading-relaxed">
                    {pickupLines.map(l=><p key={l}>{l}</p>)}
                  </div>
                  <p className="text-[11px] text-text-muted dark:text-stone-500 mt-2">Endereço da sua empresa (Configurações) — o cliente retira o pedido aqui.</p>
                </>
              ):(
                <>
                  <p className="text-xs text-text-secondary dark:text-stone-400">Cadastre o endereço da empresa em Configurações para utilizá-lo como local de retirada.</p>
                  <a href="/configuracoes" className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-primary hover:opacity-80">Configurar endereço →</a>
                </>
              )}
            </div>
            )
          })()}
          {deliveryType!=='pickup'&&(
            <div className="space-y-3 p-4 rounded-xl bg-primary-50/30 dark:bg-primary/5 border border-border dark:border-stone-700">
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Endereço de entrega</label><input className="input text-sm" placeholder="Rua, número, bairro..." value={deliveryAddr} onChange={e=>setDelivAddr(e.target.value)}/></div>
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Taxa de entrega (R$)</label><input type="number" step="0.01" min="0" className="input text-sm" value={deliveryFee} onChange={e=>setDelivFee(Number(e.target.value))}/></div>
            </div>
          )}
          <div>
            <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-3">Prazos</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">📅 Validade</label><input type="date" className="input text-sm" value={validUntil} onChange={e=>setValidUntil(e.target.value)}/></div>
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">🏭 Produção</label><input className="input text-sm" placeholder="Ex: 3 dias úteis" value={prodDays} onChange={e=>setProdDays(e.target.value)}/></div>
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">🚚 Entrega</label><input className="input text-sm" placeholder="Ex: até 5 dias" value={delivDays} onChange={e=>setDelivDays(e.target.value)}/></div>
            </div>
          </div>
        </section>

        {/* ── Observações e status ── */}
        <section className={sectionClass}>
          <div className={sectionTitleClass}><Eye size={15} className="text-primary"/>Observações e status</div>
          <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1.5">Observações</label><textarea rows={3} className="input resize-none text-sm" placeholder="Condições, detalhes especiais..." value={notes} onChange={e=>setNotes(e.target.value)}/></div>
          <div>
            <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-2">Status</label>
            <div className="flex flex-wrap gap-2">
              {Object.entries(STATUS_CONFIG).map(([key,cfg])=>(
                <button key={key} type="button" onClick={()=>setStatus(key)}
                  className={clsx('flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all',status===key?cfg.badge+' border-transparent':'border-border dark:border-stone-700 text-text-muted')}>
                  {key===status&&<CheckCircle size={10}/>}{cfg.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Footer fixo com salvar — garante acesso fácil mesmo após rolar */}
      <div className="fixed bottom-0 left-0 right-0 lg:left-64 z-20 px-3 sm:px-5 lg:px-6 py-3 bg-surface/95 dark:bg-[#15110E]/95 backdrop-blur-sm border-t border-border dark:border-stone-800 flex items-center gap-3">
        <button type="button" onClick={handleCancel} className="btn-secondary px-4 flex-shrink-0">Cancelar</button>
        <div className="flex-1 flex items-center justify-end gap-3">
          <span className="text-sm text-text-muted dark:text-stone-400">Total: <span className="text-base font-bold text-primary">{fmt(total)}</span></span>
          <button type="button" onClick={()=>saveMutation.mutate()} disabled={saving||!canSave()} className="btn-primary flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
            {saving&&<Loader2 size={15} className="animate-spin"/>}{saving?'Salvando...':'Salvar orçamento'}
          </button>
        </div>
      </div>

      {editItem&&(
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-3 sm:p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={()=>setEditItem(null)}/>
          <div className="relative bg-white dark:bg-surface-dark w-full sm:max-w-md rounded-2xl shadow-modal animate-scaleIn overflow-hidden">
            <div className="p-4 border-b border-border dark:border-border-dark flex items-center justify-between">
              <h3 className="text-sm font-bold text-text-primary dark:text-stone-100">{editItem.type==='product'?'Editar produto':editItem.type==='service'?'Novo serviço':'Novo item'}</h3>
              <button onClick={()=>setEditItem(null)} className="p-1.5 rounded-xl hover:bg-primary-50 text-text-muted"><X size={15}/></button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto max-h-[70vh]">
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Nome *</label><input className="input" value={editItem.name} onChange={e=>setEditItem(p=>p?{...p,name:e.target.value}:null)}/></div>
              <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Descrição</label><input className="input text-sm" value={editItem.description} onChange={e=>setEditItem(p=>p?{...p,description:e.target.value}:null)}/></div>

              {(editItem.variations?.length??0)===0?(
                <button type="button" onClick={addVariationRow}
                  className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-primary/40 text-primary text-sm font-semibold hover:bg-primary-50 dark:hover:bg-primary/10 transition-colors">
                  <Plus size={15}/>Adicionar variações
                </button>
              ):(
                <div className="p-3 rounded-xl border border-primary/30 bg-primary-50/20 dark:bg-primary/5 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-text-muted uppercase tracking-wider">Variações deste item</label>
                    <button type="button" onClick={()=>setEditItem(p=>p?{...p,variations:undefined}:null)}
                      className="text-[11px] font-medium text-text-muted hover:text-error transition-colors">
                      Remover variações
                    </button>
                  </div>
                  <p className="text-[11px] text-text-muted dark:text-stone-500">O mesmo item, com várias opções de quantidade e valor — a cliente escolhe uma no link do orçamento.</p>
                  <div className="space-y-2">
                    {editItem.variations!.map((v,idx)=>{
                      const perUnit = v.quantity>0 ? v.total_price/v.quantity : 0
                      return(
                      <div key={v.id} className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <input className="input text-xs flex-[2]" placeholder={`Nome (ex.: ${(idx+1)*10} kits)`} value={v.label}
                            onChange={e=>updateVariationRow(v.id,{label:e.target.value})}/>
                          <input type="number" min="1" step="1" className="input text-xs w-16 text-center" placeholder="Qtd" value={v.quantity}
                            onChange={e=>updateVariationRow(v.id,{quantity:Number(e.target.value)||1})}/>
                          <input type="number" min="0" step="0.01" className="input text-xs w-24 text-right" placeholder="Preço total" value={v.total_price}
                            onChange={e=>updateVariationRow(v.id,{total_price:Number(e.target.value)||0})}/>
                          <button type="button" onClick={()=>removeVariationRow(v.id)} className="p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-colors flex-shrink-0"><X size={13}/></button>
                        </div>
                        {v.quantity>0&&v.total_price>0&&<p className="text-[10px] text-text-muted pl-1">{fmt(perUnit)} cada</p>}
                      </div>
                    )})}
                    <button type="button" onClick={addVariationRow} className="text-[11px] font-medium text-primary hover:opacity-80 flex items-center gap-1">
                      <Plus size={11}/>Adicionar outra variação
                    </button>
                    <p className="text-[10px] text-text-muted dark:text-stone-500 pt-1 border-t border-primary/10">A 1ª variação define o valor padrão do item até a cliente escolher outra no link público.</p>
                  </div>
                </div>
              )}

              {editItem.type==='manual'&&(editItem.variations?.length??0)===0&&(
                <div>
                  <label className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Modo de precificação</label>
                  <div className="flex gap-2">
                    {(['fixed','square_meter'] as const).map(mode=>(
                      <button key={mode} type="button"
                        onClick={()=>setEditItem(p=>p?{...p,pricing_mode:mode}:null)}
                        className={clsx('flex-1 py-2 rounded-xl text-xs font-semibold border transition-all',
                          (editItem.pricing_mode??'fixed')===mode
                            ?'border-primary bg-primary text-white'
                            :'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                        {mode==='fixed'?'💰 Valor fixo':'📐 Calcular por m²'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(editItem.variations?.length??0)===0&&(editItem.pricing_mode??'fixed')!=='square_meter'&&(
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Qtd</label><input type="number" min="1" step="1" className="input text-sm" value={editItem.quantity} onChange={e=>setEditItem(p=>p?{...p,quantity:Number(e.target.value)}:null)}/></div>
                    <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Valor unit.</label><input type="number" step="0.01" className="input text-sm" value={editItem.unit_price} onChange={e=>setEditItem(p=>p?{...p,unit_price:Number(e.target.value)}:null)}/></div>
                    <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Desc. %</label><input type="number" min="0" max="100" className="input text-sm" value={editItem.discount} onChange={e=>setEditItem(p=>p?{...p,discount:Number(e.target.value)}:null)}/></div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Dimensões (opcional)</label>
                    <div className="mb-2">
                      <div className="flex gap-2">
                        {['mm','cm','m'].map(u=>(
                          <button key={u} type="button"
                            onClick={()=>setEditItem(p=>p?{...p,measurement_unit:u,area:p.width&&p.height?calculateAreaM2(p.width,p.height,u):undefined}:null)}
                            className={clsx('flex-1 py-1.5 rounded-xl text-xs font-semibold border transition-all',
                              (editItem.measurement_unit??'m')===u
                                ?'border-primary bg-primary text-white'
                                :'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                            {u}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Largura ({editItem.measurement_unit??'m'})</label>
                        <input type="number" min="0" step="0.01" className="input text-sm" placeholder="Ex: 100"
                          value={editItem.width??''}
                          onChange={e=>{
                            const w=parseFloat(e.target.value)||undefined
                            const u=editItem.measurement_unit??'m'
                            setEditItem(p=>p?{...p,width:w,area:w&&p.height?calculateAreaM2(w,p.height,u):undefined}:null)
                          }}/>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Altura ({editItem.measurement_unit??'m'})</label>
                        <input type="number" min="0" step="0.01" className="input text-sm" placeholder="Ex: 30"
                          value={editItem.height??''}
                          onChange={e=>{
                            const h=parseFloat(e.target.value)||undefined
                            const u=editItem.measurement_unit??'m'
                            setEditItem(p=>p?{...p,height:h,area:p.width&&h?calculateAreaM2(p.width,h,u):undefined}:null)
                          }}/>
                      </div>
                    </div>
                    {editItem.width&&editItem.height&&editItem.width>0&&editItem.height>0&&(()=>{
                      const u=editItem.measurement_unit??'m'
                      const block=getDimBlock(editItem.width,editItem.height,u,editItem.area)
                      const wFmt=block.wM.toFixed(4).replace('.',',')
                      const hFmt=block.hM.toFixed(4).replace('.',',')
                      return(
                        <div className="mt-2 rounded-xl bg-primary-50/60 dark:bg-primary/10 border border-primary/20 overflow-hidden">
                          <div className="px-3 py-2.5 flex items-center justify-between">
                            <div>
                              <p className="text-[10px] font-semibold text-primary/50 uppercase tracking-wider mb-0.5">Dimensões</p>
                              <p className="text-sm font-bold text-primary">{block.original}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-[10px] font-semibold text-primary/50 uppercase tracking-wider mb-0.5">Área</p>
                              <p className="text-base font-bold text-primary">{block.area} m²</p>
                            </div>
                          </div>
                          {block.meters&&(
                            <details className="border-t border-primary/10">
                              <summary className="px-3 py-1.5 text-[11px] text-primary/60 cursor-pointer select-none list-none flex items-center gap-1">
                                <span className="text-[9px]">▶</span> Ver detalhes do cálculo
                              </summary>
                              <div className="px-3 pb-2.5 space-y-1.5 bg-primary/5">
                                <div><p className="text-[10px] font-semibold text-primary/50 uppercase tracking-wider">Conversão</p><p className="text-xs text-primary/80">{block.meters}</p></div>
                                <div><p className="text-[10px] font-semibold text-primary/50 uppercase tracking-wider">Fórmula</p><p className="text-xs text-primary/70">{wFmt} × {hFmt} = <span className="font-semibold text-primary">{block.area} m²</span></p></div>
                              </div>
                            </details>
                          )}
                        </div>
                      )
                    })()}
                  </div>
                </>
              )}

              {(editItem.variations?.length??0)===0&&(editItem.pricing_mode??'fixed')==='square_meter'&&(()=>{
                const u=editItem.measurement_unit??'m'
                const w=editItem.width, h=editItem.height
                const ppm2=editItem.price_per_m2??0
                const area=w&&h&&w>0&&h>0?calculateAreaM2(w,h,u):0
                const unitPrice=area*ppm2
                const subtotalPreview=unitPrice*editItem.quantity*(1-editItem.discount/100)
                const block=w&&h&&w>0&&h>0?getDimBlock(w,h,u,area):null
                return(
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Unidade</label>
                      <div className="flex gap-2">
                        {(['mm','cm','m'] as const).map(un=>(
                          <button key={un} type="button"
                            onClick={()=>setEditItem(p=>p?applySquareMeterCalc(p,{measurement_unit:un}):null)}
                            className={clsx('flex-1 py-1.5 rounded-xl text-xs font-semibold border transition-all',
                              u===un
                                ?'border-primary bg-primary text-white'
                                :'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                            {un}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Largura ({u})</label>
                        <input type="number" min="0" step="0.01" className="input text-sm" placeholder="Ex: 100"
                          value={editItem.width??''}
                          onChange={e=>setEditItem(p=>p?applySquareMeterCalc(p,{width:parseFloat(e.target.value)||undefined}):null)}/>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Altura ({u})</label>
                        <input type="number" min="0" step="0.01" className="input text-sm" placeholder="Ex: 30"
                          value={editItem.height??''}
                          onChange={e=>setEditItem(p=>p?applySquareMeterCalc(p,{height:parseFloat(e.target.value)||undefined}):null)}/>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Valor por m² (R$)</label>
                      <input type="number" min="0" step="0.01" className="input text-sm" placeholder="Ex: 80,00"
                        value={editItem.price_per_m2??''}
                        onChange={e=>setEditItem(p=>p?applySquareMeterCalc(p,{price_per_m2:parseFloat(e.target.value)||undefined}):null)}/>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Quantidade</label><input type="number" min="1" step="1" className="input text-sm" value={editItem.quantity} onChange={e=>setEditItem(p=>p?{...p,quantity:Number(e.target.value)}:null)}/></div>
                      <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Desconto %</label><input type="number" min="0" max="100" className="input text-sm" value={editItem.discount} onChange={e=>setEditItem(p=>p?{...p,discount:Number(e.target.value)}:null)}/></div>
                    </div>
                    {block&&ppm2>0&&(
                      <div className="rounded-xl border border-primary/20 bg-primary-50/60 dark:bg-primary/10 overflow-hidden">
                        <div className="px-3 py-2 border-b border-primary/10">
                          <p className="text-[10px] font-bold text-primary/60 uppercase tracking-widest">Resumo do cálculo</p>
                        </div>
                        <div className="px-3 py-2.5 space-y-1.5">
                          <div className="flex justify-between items-baseline">
                            <span className="text-[11px] text-text-muted">Medidas</span>
                            <span className="text-xs font-medium text-text-primary dark:text-stone-200">{block.original}</span>
                          </div>
                          {block.meters&&(
                            <div className="flex justify-between items-baseline">
                              <span className="text-[11px] text-text-muted">Em metros</span>
                              <span className="text-xs text-text-secondary">{block.meters}</span>
                            </div>
                          )}
                          <div className="flex justify-between items-baseline">
                            <span className="text-[11px] text-text-muted">Área</span>
                            <span className="text-xs font-semibold text-text-primary dark:text-stone-200">{block.wM.toFixed(4).replace('.',',')} × {block.hM.toFixed(4).replace('.',',')} = <span className="text-primary font-bold">{block.area} m²</span></span>
                          </div>
                          <div className="flex justify-between items-baseline">
                            <span className="text-[11px] text-text-muted">Valor do m²</span>
                            <span className="text-xs text-text-secondary">{fmt(ppm2)}</span>
                          </div>
                          <div className="flex justify-between items-center border-t border-primary/10 pt-1.5">
                            <span className="text-[11px] font-semibold text-text-primary dark:text-stone-200">Preço/peça</span>
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-text-muted">R$</span>
                              <input
                                type="number" min="0" step="0.01"
                                className="w-24 text-right text-sm font-bold text-primary bg-transparent border-b border-dashed border-primary/40 focus:border-primary focus:outline-none"
                                title="Edite o preço final da peça — o valor do m² é recalculado automaticamente"
                                value={unitPrice ? Math.round(unitPrice * 100) / 100 : ''}
                                onChange={e => {
                                  const newUnitPrice = parseFloat(e.target.value)
                                  setEditItem(p => {
                                    if (!p) return null
                                    if (isNaN(newUnitPrice)) return { ...p, unit_price: 0 }
                                    if (!area || area <= 0) return { ...p, unit_price: newUnitPrice }
                                    return { ...p, price_per_m2: newUnitPrice / area, unit_price: newUnitPrice, area }
                                  })
                                }}
                              />
                            </div>
                          </div>
                          <p className="text-[10px] text-text-muted -mt-1">Pode editar o preço da peça — o valor do m² se ajusta sozinho.</p>
                          {editItem.quantity>1&&(
                            <>
                              <div className="flex justify-between items-baseline">
                                <span className="text-[11px] text-text-muted">Quantidade</span>
                                <span className="text-xs text-text-secondary">× {editItem.quantity}</span>
                              </div>
                              {editItem.discount>0&&(
                                <div className="flex justify-between items-baseline">
                                  <span className="text-[11px] text-text-muted">Desconto</span>
                                  <span className="text-xs text-text-secondary">− {editItem.discount}%</span>
                                </div>
                              )}
                              <div className="flex justify-between items-baseline border-t border-primary/10 pt-1.5">
                                <span className="text-[11px] font-bold text-text-primary dark:text-stone-200">Subtotal</span>
                                <span className="text-base font-bold text-primary">{fmt(subtotalPreview)}</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )
              })()}

              {(editItem.variations?.length??0)>0&&(()=>{
                const vs=editItem.variations!
                const first=vs[0]
                const previewSub=(Number(first.total_price)||0)*(1-editItem.discount/100)
                return(
                  <>
                    <div><label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Desc. % (aplicado em todas as variações)</label>
                      <input type="number" min="0" max="100" className="input text-sm" value={editItem.discount} onChange={e=>setEditItem(p=>p?{...p,discount:Number(e.target.value)}:null)}/>
                    </div>
                    <div className="rounded-xl border border-primary/20 bg-primary-50/60 dark:bg-primary/10 px-3 py-2.5">
                      <p className="text-[10px] font-bold text-primary/60 uppercase tracking-widest mb-1.5">Valor padrão (1ª variação)</p>
                      {vs.map(v=>(
                        <div key={v.id} className="flex justify-between items-baseline text-xs py-0.5">
                          <span className="text-text-secondary dark:text-stone-400">{v.label||'Variação sem rótulo'} — {v.quantity} un.</span>
                          <span className="font-semibold text-text-primary dark:text-stone-200">{fmt(v.total_price*(1-editItem.discount/100))}</span>
                        </div>
                      ))}
                      <div className="flex justify-between items-baseline border-t border-primary/10 mt-1.5 pt-1.5">
                        <span className="text-[11px] font-bold text-text-primary dark:text-stone-200">Subtotal do orçamento (até o cliente escolher)</span>
                        <span className="text-sm font-bold text-primary">{fmt(previewSub)}</span>
                      </div>
                    </div>
                  </>
                )
              })()}
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Acabamentos</label>
                <div className="flex flex-wrap gap-1.5">
                  {['Laminação Fosca','Laminação Brilho','Recorte eletrônico','Corte reto','Ilhós','Bastão','Bainha','Cantos arredondados','Vinco','Dobra','Furação','Refile'].map(opt=>{
                    const active=(editItem.finishings??[]).includes(opt)
                    return(
                      <button key={opt} type="button"
                        onClick={()=>setEditItem(p=>p?{...p,finishings:active?(p.finishings??[]).filter(f=>f!==opt):[...(p.finishings??[]),opt]}:null)}
                        className={clsx('px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all',
                          active?'border-primary bg-primary text-white':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                        {opt}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Finalização</label>
                <div className="flex flex-wrap gap-1.5">
                  {FINISHING_TYPE_OPTIONS.map(opt=>{
                    const ftVal=editItem.finishing_type??''
                    const isOthersSelected=ftVal.startsWith('Outros')
                    const active=opt==='Outros'?isOthersSelected:ftVal===opt
                    return(
                      <button key={opt} type="button"
                        onClick={()=>{
                          if(opt==='Outros'){
                            setEditItem(p=>p?{...p,finishing_type:isOthersSelected?'':'Outros: '}:null)
                          }else{
                            setEditItem(p=>p?{...p,finishing_type:active?'':opt}:null)
                          }
                        }}
                        className={clsx('px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all',
                          active?'border-primary bg-primary text-white':'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                        {opt}
                      </button>
                    )
                  })}
                </div>
                {(editItem.finishing_type??'').startsWith('Outros')&&(
                  <input
                    className="input text-sm mt-2"
                    placeholder="Descreva a finalização... ex: Separado em kits de 10 unidades"
                    value={(editItem.finishing_type??'').replace(/^Outros:\s*/,'')}
                    onChange={e=>setEditItem(p=>p?{...p,finishing_type:'Outros: '+e.target.value}:null)}
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Obs. Técnicas</label>
                <textarea className="input text-sm resize-none" rows={2}
                  placeholder="Ex: Impressão CMYK, sangria 3mm..."
                  value={editItem.technical_notes??''}
                  onChange={e=>setEditItem(p=>p?{...p,technical_notes:e.target.value}:null)}/>
              </div>
              {(editItem.variations?.length??0)===0&&(
                <div className="flex items-center justify-between py-2 px-3 rounded-xl bg-primary-50/50 dark:bg-primary/5">
                  <span className="text-xs text-text-muted">Subtotal</span>
                  <span className="text-sm font-bold text-primary">{fmt(editItem.unit_price*editItem.quantity*(1-editItem.discount/100))}</span>
                </div>
              )}
            </div>
            <div className="p-4 flex gap-3 border-t border-border dark:border-border-dark">
              <button onClick={()=>setEditItem(null)} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={()=>saveEditItem(editItem)} disabled={!editItem.name.trim()} className="btn-primary flex-1 disabled:opacity-50">Salvar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
