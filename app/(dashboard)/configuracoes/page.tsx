'use client'

import { useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { Header } from '@/components/layout/Header'
import {
  Building2, DollarSign, CreditCard, Trash2, Plus,
  CheckCircle, Loader2, LogOut, Key, Upload,
  Phone, MapPin, Hash, Clock, TrendingUp, Zap, Star,
  AlertCircle, Scissors, Edit2, X, FileText, Download, ShieldAlert, Printer,
  Percent,
} from 'lucide-react'
import { clsx } from 'clsx'
import { formatCurrency } from '@/lib/utils/format'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useToast } from '@/components/ui/Toaster'
import { useRouter } from 'next/navigation'
import { useSubscription } from '@/hooks/useSubscription'
import { getProductDisplayName } from '@/lib/branding/productName'
import { AppearanceSettingsCard } from '@/components/settings/AppearanceSettingsCard'
import { formatCep, formatCpfCnpj, onlyDigits } from '@/lib/utils/mask'
import { useCepLookup } from '@/hooks/useCepLookup'
import { PIX_TYPE_OPTIONS, type PixType } from '@/lib/company/pix'
import {
  DEFAULT_PAYMENT_CONDITION_RATES, ABSOLUTE_MAX_INSTALLMENTS,
  type InstallmentTier, type PaymentConditionRates,
} from '@/lib/orders/paymentConditions'

/* ─────────────────────────── Types & Schemas ─── */
type Tab = 'empresa' | 'financeiro' | 'pagamentos' | 'acabamentos' | 'aparencia' | 'conta'
type FinishingCalcType = 'fixed' | 'percent' | 'per_m2' | 'per_unit' | 'per_meter'
const CALC_TYPES_CFG: { value: FinishingCalcType; label: string; hint: string }[] = [
  { value: 'fixed',     label: 'Valor fixo',      hint: 'R$ único' },
  { value: 'percent',   label: 'Percentual',       hint: '% do material' },
  { value: 'per_m2',    label: 'Por m²',           hint: 'R$/m²' },
  { value: 'per_meter', label: 'Por metro linear', hint: 'R$/m' },
  { value: 'per_unit',  label: 'Por unidade',      hint: 'R$/un' },
]
interface FinishingCatalogItem {
  id: string; name: string; category: string | null
  calc_type: FinishingCalcType; default_value: number
  notes: string | null; is_active: boolean
}

const companySchema = z.object({
  name:                 z.string().min(2, 'Nome obrigatório'),
  responsible_name:     z.string().optional(),
  phone:                z.string().optional(),
  cnpj:                 z.string().optional(),
  zip_code:             z.string().optional(),
  street:               z.string().optional(),
  number:               z.string().optional(),
  complement:           z.string().optional(),
  neighborhood:         z.string().optional(),
  city:                 z.string().optional(),
  state:                z.string().optional(),
  work_hours_per_month: z.coerce.number().min(1).max(744),
  email:                z.string().email('E-mail inválido').optional().or(z.literal('')),
})

const fixedCostSchema = z.object({
  name:     z.string().min(2, 'Nome obrigatório'),
  amount:   z.coerce.number().min(0.01, 'Valor obrigatório'),
  category: z.string().default('geral'),
})

type CompanyForm   = z.infer<typeof companySchema>
type FixedCostForm = z.infer<typeof fixedCostSchema>

/* ─────────────────────────── Helpers ─── */
function fmt(v: number) {
  return formatCurrency(v)
}

/* ─────────────────────────── Sub-components ─── */
function SavedToast({ visible }: { visible: boolean }) {
  return (
    <div className={clsx(
      'fixed bottom-6 right-6 z-50 flex items-center gap-3 px-5 py-3.5 rounded-2xl shadow-modal',
      'bg-white dark:bg-surface-dark border border-success/20',
      'transition-all duration-400',
      visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
    )}>
      <div className="w-8 h-8 rounded-xl bg-success-light flex items-center justify-center flex-shrink-0">
        <CheckCircle size={16} className="text-success" />
      </div>
      <div>
        <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Salvo com sucesso!</p>
        <p className="text-xs text-text-muted dark:text-stone-400">Suas alterações foram salvas.</p>
      </div>
    </div>
  )
}

function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
      {children}
      {required && <span className="text-error ml-1">*</span>}
    </label>
  )
}

function SectionTitle({ icon: Icon, title, subtitle }: { icon: React.ElementType; title: string; subtitle?: string }) {
  return (
    <div className="flex items-center gap-3 mb-5 pb-4 border-b border-border dark:border-border-dark">
      <div className="p-2 rounded-xl bg-primary-50 dark:bg-primary/10 flex-shrink-0">
        <Icon size={18} className="text-primary" />
      </div>
      <div>
        <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">{title}</h3>
        {subtitle && <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">{subtitle}</p>}
      </div>
    </div>
  )
}

/* ─────────────────────────── Main Page ─── */
export default function ConfiguracoesPage() {
  const supabase      = createClient()
  const queryClient   = useQueryClient()
  const router        = useRouter()
  const { toast }     = useToast()
  const logoInputRef  = useRef<HTMLInputElement>(null)

  const [tab,            setTab]           = useState<Tab>('empresa')
  const [userId,         setUserId]        = useState<string | null>(null)
  const [companyId,      setCompanyId]     = useState<string | null>(null)
  const [saved,          setSaved]         = useState(false)
  const [logoPreview,    setLogoPreview]   = useState<string | null>(null)
  const [uploadingLogo,  setUploadingLogo] = useState(false)
  const [primaryColor,   setPrimaryColor]  = useState('#8B6C4F')
  const [secondaryColor, setSecondaryColor]= useState('#2C2018')
  const [savingColors,   setSavingColors]  = useState(false)
  const [defaultPdfTemplate,    setDefaultPdfTemplate]    = useState<'cliente' | 'producao'>('cliente')
  const [savingPdfTemplate,     setSavingPdfTemplate]     = useState(false)
  const [pixType,   setPixType]   = useState<PixType>('cnpj')
  const [pixKey,    setPixKey]    = useState('')
  const [pixLabel,  setPixLabel]  = useState('')
  const [savingPix, setSavingPix] = useState(false)
  const [savingRoutine,  setSavingRoutine] = useState(false)

  /* ── Taxas e condições de pagamento (orçamentos) ── */
  const [cardSurcharge,     setCardSurcharge]     = useState(DEFAULT_PAYMENT_CONDITION_RATES.card_surcharge_percent)
  const [pixDiscount,       setPixDiscount]       = useState(DEFAULT_PAYMENT_CONDITION_RATES.pix_discount_percent)
  const [minInstallmentAmt, setMinInstallmentAmt] = useState(DEFAULT_PAYMENT_CONDITION_RATES.min_installment_amount)
  const [maxInstallCap,     setMaxInstallCap]     = useState(DEFAULT_PAYMENT_CONDITION_RATES.max_installments_cap)
  const [installTiers,      setInstallTiers]      = useState<InstallmentTier[]>(DEFAULT_PAYMENT_CONDITION_RATES.installment_tiers)
  const [savingPayCond,     setSavingPayCond]      = useState(false)
  const payCondSettingsLoadedRef = useRef(false)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [upgradeAgreed,  setUpgradeAgreed]  = useState(false)

  /* ── Acabamentos ── */
  const [editingFinishing, setEditingFinishing] = useState<Partial<FinishingCatalogItem> | null>(null)
  const [showFinishingForm, setShowFinishingForm] = useState(false)

  /* Rotina — estado local, populado do Supabase no carregamento */
  const [daysPerWeek,   setDaysPerWeek]   = useState(5)
  const [hoursPerDay,   setHoursPerDay]   = useState(8)
  const [weeksPerMonth, setWeeksPerMonth] = useState(4.3)
  const [prolabore,     setProlabore]     = useState(0)
  /* flag para saber se já populamos do Supabase (evita reset por re-render) */
  const routineLoadedRef = useRef(false)

  /* ── load userId + companyId ── */
  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      setUserId(user.id)
      const { data: co } = await (supabase.from('companies') as any)
        .select('id').eq('user_id', user.id).maybeSingle()
      if (co?.id) setCompanyId(co.id)
    }
    load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── Queries ─── */
  const { data: profile } = useQuery({
    queryKey: ['profile', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await (supabase.from('profiles') as any)
        .select('*').eq('id', userId!).maybeSingle()
      return data
    },
  })

  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await (supabase.from('companies') as any)
        .select('*').eq('id', companyId!).maybeSingle()
      return data
    },
  })

  const { data: latestConsent } = useQuery({
    queryKey: ['latest-consent', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await (supabase.from('user_consents') as any)
        .select('terms_version, privacy_version, accepted_at, accepted_ip')
        .eq('user_id', userId!)
        .order('accepted_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      return data
    },
  })

  const { data: lgpdRequests } = useQuery({
    queryKey: ['lgpd-requests', userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await (supabase.from('lgpd_requests') as any)
        .select('id, request_type, status, requested_at')
        .eq('user_id', userId!)
        .order('requested_at', { ascending: false })
      return data ?? []
    },
  })

  const [confirmLgpd, setConfirmLgpd] = useState<'deletion' | 'anonymization' | null>(null)

  const lgpdRequestMutation = useMutation({
    mutationFn: async (requestType: 'deletion' | 'anonymization') => {
      const res = await fetch('/api/lgpd/request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestType }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Erro ao registrar solicitação.')
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lgpd-requests', userId] })
      toast('success', 'Solicitação registrada. Será processada conforme nossa Política de Privacidade.')
      setConfirmLgpd(null)
    },
    onError: (err: Error) => { showError(err.message); setConfirmLgpd(null) },
  })

  const { data: fixedCosts } = useQuery({
    queryKey: ['fixed-costs', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await (supabase.from('fixed_costs') as any)
        .select('*').eq('company_id', companyId!).order('created_at')
      return data ?? []
    },
  })

  const { data: paymentCondSettings } = useQuery({
    queryKey: ['payment-condition-settings', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await (supabase.from('payment_condition_settings') as any)
        .select('*').eq('company_id', companyId!).maybeSingle()
      return data
    },
  })

  // Popula os campos locais a partir do banco (ou dos padrões, se a empresa
  // ainda não tem registro) — só na 1ª carga, pra não sobrescrever o que o
  // usuário está digitando a cada refetch.
  useEffect(() => {
    if (payCondSettingsLoadedRef.current) return
    if (companyId == null) return
    payCondSettingsLoadedRef.current = true
    if (paymentCondSettings) {
      setCardSurcharge(Number(paymentCondSettings.card_surcharge_percent) || 0)
      setPixDiscount(Number(paymentCondSettings.pix_discount_percent) || 0)
      setMinInstallmentAmt(Number(paymentCondSettings.min_installment_amount) || 0)
      setMaxInstallCap(Number(paymentCondSettings.max_installments_cap) || ABSOLUTE_MAX_INSTALLMENTS)
      if (Array.isArray(paymentCondSettings.installment_tiers) && paymentCondSettings.installment_tiers.length > 0) {
        setInstallTiers(paymentCondSettings.installment_tiers)
      }
    }
  }, [paymentCondSettings, companyId])

  const savePaymentConditions = useMutation({
    mutationFn: async () => {
      if (!companyId) return
      setSavingPayCond(true)
      const payload: Omit<PaymentConditionRates, never> & { company_id: string; updated_at: string } = {
        company_id: companyId,
        card_surcharge_percent: Math.max(0, cardSurcharge),
        pix_discount_percent:   Math.max(0, pixDiscount),
        min_installment_amount: Math.max(0.01, minInstallmentAmt),
        max_installments_cap:   Math.min(ABSOLUTE_MAX_INSTALLMENTS, Math.max(1, Math.round(maxInstallCap))),
        installment_tiers:      installTiers,
        updated_at: new Date().toISOString(),
      } as any
      const { error } = await (supabase.from('payment_condition_settings') as any)
        .upsert([payload], { onConflict: 'company_id' })
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payment-condition-settings', companyId] })
      showSaved()
    },
    onError: (err: Error) => showError(`Erro ao salvar taxas e condições de pagamento: ${err.message}`),
    onSettled: () => setSavingPayCond(false),
  })

  function updateTier(index: number, patch: Partial<InstallmentTier>) {
    setInstallTiers(prev => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)))
  }

  const { data: finishingCatalog, refetch: refetchCatalog } = useQuery<FinishingCatalogItem[]>({
    queryKey: ['finishing-catalog-cfg', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await (supabase.from('finishing_catalog') as any)
        .select('*').eq('company_id', companyId!).order('name')
      return data ?? []
    },
  })

  const saveFinishing = useMutation({
    mutationFn: async (item: Partial<FinishingCatalogItem>) => {
      if (item.id) {
        await (supabase.from('finishing_catalog') as any)
          .update({ name: item.name, category: item.category, calc_type: item.calc_type, default_value: item.default_value, notes: item.notes, is_active: item.is_active })
          .eq('id', item.id)
      } else {
        await (supabase.from('finishing_catalog') as any)
          .insert([{ company_id: companyId, name: item.name, category: item.category, calc_type: item.calc_type, default_value: item.default_value, notes: item.notes }])
      }
    },
    onSuccess: () => { refetchCatalog(); setShowFinishingForm(false); setEditingFinishing(null) },
  })

  const deleteFinishing = useMutation({
    mutationFn: async (id: string) => {
      await (supabase.from('finishing_catalog') as any).delete().eq('id', id)
    },
    onSuccess: () => refetchCatalog(),
  })

  const toggleFinishingActive = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      await (supabase.from('finishing_catalog') as any).update({ is_active }).eq('id', id)
    },
    onSuccess: () => refetchCatalog(),
  })

  /* ─── Forms ─── */
  const coForm = useForm<CompanyForm>({
    resolver: zodResolver(companySchema),
    defaultValues: { work_hours_per_month: 160 },
  })
  const fcForm = useForm<FixedCostForm>({
    resolver: zodResolver(fixedCostSchema),
    defaultValues: { category: 'geral' },
  })
  const cepLookup = useCepLookup({
    onFound: data => {
      if (data.logradouro) coForm.setValue('street', data.logradouro)
      if (data.bairro) coForm.setValue('neighborhood', data.bairro)
      if (data.cidade) coForm.setValue('city', data.cidade)
      if (data.uf) coForm.setValue('state', data.uf)
      toast('success', 'Endereço encontrado.')
    },
  })

  /* ─── Popular form empresa quando company carregar ─── */
  useEffect(() => {
    if (!company) return
    const co = company as any
    // Fallback para empresas antigas, cadastradas antes dos campos estruturados
    // de endereço existirem: "address" guardava só "Cidade, UF" em texto livre.
    const addr: string = co?.address ?? ''
    const parts = addr.includes(',') ? addr.split(',') : [addr, '']
    coForm.reset({
      name:                 co?.name ?? '',
      responsible_name:     (profile as any)?.name ?? '',
      phone:                co?.phone ?? '',
      cnpj:                 co?.cnpj ?? '',
      zip_code:             co?.zip_code ?? '',
      street:               co?.street ?? '',
      number:               co?.number ?? '',
      complement:           co?.complement ?? '',
      neighborhood:         co?.neighborhood ?? '',
      city:                 co?.city  ?? parts[0]?.trim() ?? '',
      state:                co?.state ?? parts[1]?.trim() ?? '',
      work_hours_per_month: co?.work_hours_per_month ?? 160,
      email:                co?.email ?? '',
    })
    if ((company as any)?.logo_url)       setLogoPreview((company as any).logo_url)
    if ((company as any)?.primary_color)  setPrimaryColor((company as any).primary_color)
    if ((company as any)?.secondary_color) setSecondaryColor((company as any).secondary_color)
    if ((company as any)?.default_pdf_template) setDefaultPdfTemplate((company as any).default_pdf_template)
    if ((company as any)?.pix_type)  setPixType((company as any).pix_type)
    setPixKey((company as any)?.pix_key ?? '')
    setPixLabel((company as any)?.pix_label ?? '')
  }, [company, profile]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── Popular rotina do Supabase — UMA VEZ, com fallback localStorage ─── */
  useEffect(() => {
    if (!company || !companyId || routineLoadedRef.current) return
    routineLoadedRef.current = true

    const co = company as any

    // Preferência 1: colunas do Supabase (persistência real)
    const dbDays    = Number(co?.days_per_week)
    const dbHours   = Number(co?.hours_per_day)
    const dbWeeks   = Number(co?.weeks_per_month)
    const dbPro     = Number(co?.prolabore)

    if (dbDays   > 0) setDaysPerWeek(dbDays)
    if (dbHours  > 0) setHoursPerDay(dbHours)
    if (dbWeeks  > 0) setWeeksPerMonth(dbWeeks)
    if (dbPro    >= 0 && co?.prolabore !== null && co?.prolabore !== undefined) setProlabore(dbPro)

    // Fallback: localStorage (valores antigos antes da migração)
    // Só aplica se o Supabase retornou defaults (0 ou 5/8/4.3)
    const hasRealDbValues = dbDays > 0 && co?.days_per_week !== null
    if (!hasRealDbValues) {
      try {
        const raw = localStorage.getItem(`precy_routine_${companyId}`)
        if (raw) {
          const v = JSON.parse(raw)
          if (v.days)    setDaysPerWeek(Number(v.days))
          if (v.hours)   setHoursPerDay(Number(v.hours))
          if (v.weeks)   setWeeksPerMonth(Number(v.weeks))
          if (v.prolabore !== undefined) setProlabore(Number(v.prolabore))
        }
      } catch { /* ignore */ }
    }
  }, [company, companyId])

  /* ─── Toast ─── */
  function showSaved() {
    setSaved(true)
    setTimeout(() => setSaved(false), 3000)
  }
  function showError(msg: string) {
    console.error('[config]', msg)
    toast('error', msg)
  }

  /* ─── Computed ─── */
  const totalFixedCosts = (fixedCosts as any[])?.reduce((s: number, c: any) => s + Number(c.amount), 0) ?? 0
  const hoursPerMonth   = Math.max(1, Math.round(daysPerWeek * hoursPerDay * weeksPerMonth))
  const costPerHour     = hoursPerMonth > 0 ? (totalFixedCosts + prolabore) / hoursPerMonth : 0

  /* Fonte única da verdade sobre o plano — mesma usada pela Sidebar e pelo middleware.
     Lê de companies.current_plan/subscription_status (atualizado pelo webhook Stripe),
     nunca da tabela 'subscriptions' legada (que nunca é escrita em produção). */
  const { data: sub } = useSubscription()
  const productName = getProductDisplayName(sub?.plan)
  // Antes só distinguia pro/basic — com o Essencial, um assinante desse
  // plano caía incorretamente no badge "Plano Basic". Reflete o plano real.
  const planName        = sub?.plan ?? 'basic'
  const planStatus       = sub?.isExpired ? 'expired' : sub?.isTrial ? 'trial' : sub?.isActive ? 'active' : 'trial'
  const trialEndsAt      = sub?.isTrial ? sub?.trialEnd : null
  const trialDaysLeft    = trialEndsAt
    ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86400000))
    : 0

  /* ─── Mutations ─── */
  const saveCompany = useMutation({
    mutationFn: async (d: CompanyForm) => {
      // "address" (texto livre) é mantido por compatibilidade — outras telas
      // (ex: PDF de pedido) ainda leem esse campo diretamente.
      const streetLine = [d.street, d.number].filter(Boolean).join(', ')
      const address = [streetLine, d.neighborhood, d.city && d.state ? `${d.city} - ${d.state}` : (d.city || d.state || '')]
        .filter(Boolean).join(' - ')
      const { error } = await (supabase.from('companies') as any).update({
        name:                 d.name,
        phone:                d.phone,
        email:                d.email,
        cnpj:                 d.cnpj || null,
        zip_code:             onlyDigits(d.zip_code) || null,
        street:               d.street || null,
        number:               d.number || null,
        complement:           d.complement || null,
        neighborhood:         d.neighborhood || null,
        city:                 d.city || null,
        state:                d.state || null,
        address,
        work_hours_per_month: d.work_hours_per_month,
        updated_at:           new Date().toISOString(),
      }).eq('id', companyId!)
      if (error) throw error
      if (d.responsible_name) {
        await (supabase.from('profiles') as any).update({
          name: d.responsible_name,
          updated_at: new Date().toISOString(),
        }).eq('id', userId!)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      queryClient.invalidateQueries({ queryKey: ['profile', userId] })
      showSaved()
    },
    onError: (err: Error) => showError(`Erro ao salvar: ${err.message}`),
  })

  /* ─── Salvar rotina: persiste NO SUPABASE + localStorage ─── */
  async function handleSaveRoutine() {
    if (!companyId) return
    setSavingRoutine(true)
    try {
      const computed = Math.max(1, Math.round(daysPerWeek * hoursPerDay * weeksPerMonth))

      const payload: Record<string, unknown> = {
        work_hours_per_month: computed,
        prolabore,
        updated_at: new Date().toISOString(),
      }

      // Salvar dias/horas/semanas se as colunas existirem (migration 021)
      // Se não existirem ainda, o update ignora silenciosamente via try/catch
      try {
        const { error } = await (supabase.from('companies') as any).update({
          ...payload,
          days_per_week:    daysPerWeek,
          hours_per_day:    hoursPerDay,
          weeks_per_month:  weeksPerMonth,
        }).eq('id', companyId)
        if (error) throw error
      } catch {
        // Colunas novas podem não existir ainda — salva sem elas
        const { error } = await (supabase.from('companies') as any)
          .update(payload).eq('id', companyId)
        if (error) throw error
      }

      // localStorage como cache local imediato (não como fonte de verdade)
      try {
        localStorage.setItem(`precy_routine_${companyId}`, JSON.stringify({
          days: daysPerWeek, hours: hoursPerDay,
          weeks: weeksPerMonth, prolabore,
        }))
      } catch { /* ignore */ }

      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      queryClient.invalidateQueries({ queryKey: ['company-pricing', companyId] })
      showSaved()
    } catch (err: unknown) {
      showError(`Erro ao salvar rotina: ${(err as Error).message}`)
    } finally {
      setSavingRoutine(false)
    }
  }

  const addCost = useMutation({
    mutationFn: async (d: FixedCostForm) => {
      const { error } = await (supabase.from('fixed_costs') as any)
        .insert([{ ...d, company_id: companyId! }]).select()
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fixed-costs', companyId] })
      queryClient.invalidateQueries({ queryKey: ['company-pricing', companyId] })
      fcForm.reset({ name: '', amount: 0, category: 'geral' })
      showSaved()
    },
    onError: (err: Error) => showError(`Erro ao adicionar custo: ${err.message}`),
  })

  const deleteCost = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase.from('fixed_costs') as any).delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fixed-costs', companyId] })
      queryClient.invalidateQueries({ queryKey: ['company-pricing', companyId] })
    },
    onError: (err: Error) => showError(`Erro ao remover custo: ${err.message}`),
  })

  /* ─── Logo upload ─── */
  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !companyId) return
    if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) {
      showError('Use uma imagem JPG, PNG ou WebP.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      showError('Imagem muito grande. Máximo 2MB.')
      return
    }
    setUploadingLogo(true)
    try {
      const reader = new FileReader()
      reader.onload = (ev) => { if (ev.target?.result) setLogoPreview(ev.target.result as string) }
      reader.readAsDataURL(file)
      const fd = new FormData()
      fd.append('file', file)
      const res  = await fetch('/api/ensure-bucket', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok || !json.url) { showError(json.error ?? 'Erro ao salvar logo.'); return }
      setLogoPreview(json.url)
      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      showSaved()
    } catch (err: unknown) {
      showError('Erro ao salvar logo.')
    } finally {
      setUploadingLogo(false)
    }
  }

  /* ─── Salvar cores ─── */
  async function handleSaveColors() {
    if (!companyId) return
    setSavingColors(true)
    try {
      const { error } = await (supabase.from('companies') as any).update({
        primary_color:   primaryColor,
        secondary_color: secondaryColor,
        updated_at:      new Date().toISOString(),
      }).eq('id', companyId)
      if (error) throw error
      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      showSaved()
    } catch (err: unknown) {
      showError(`Erro ao salvar cores: ${(err as Error).message}`)
    } finally {
      setSavingColors(false)
    }
  }

  /* ─── Salvar modelo padrão de impressão ─── */
  async function handleSaveDefaultTemplate(value: 'cliente' | 'producao') {
    setDefaultPdfTemplate(value)
    if (!companyId) return
    setSavingPdfTemplate(true)
    try {
      const { error } = await (supabase.from('companies') as any).update({
        default_pdf_template: value,
        updated_at: new Date().toISOString(),
      }).eq('id', companyId)
      if (error) throw error
      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      showSaved()
    } catch (err: unknown) {
      showError(`Erro ao salvar modelo padrão: ${(err as Error).message}`)
    } finally {
      setSavingPdfTemplate(false)
    }
  }

  /* ─── Salvar dados de pagamento (PIX) ─── */
  async function handleSavePix() {
    if (!companyId) return
    setSavingPix(true)
    try {
      const key = pixKey.trim()
      const { error } = await (supabase.from('companies') as any).update({
        pix_type:   key ? pixType : null,
        pix_key:    key || null,
        pix_label:  pixLabel.trim() || null,
        updated_at: new Date().toISOString(),
      }).eq('id', companyId)
      if (error) throw error
      queryClient.invalidateQueries({ queryKey: ['company', companyId] })
      showSaved()
    } catch (err: unknown) {
      showError(`Erro ao salvar dados de pagamento: ${(err as Error).message}`)
    } finally {
      setSavingPix(false)
    }
  }

  /* ─── Upgrade para PRO — mesmo fluxo de /assinatura/upgrade ─── */
  async function handleUpgradeClick() {
    setCheckoutLoading(true)
    try {
      // Aceitar no checkout também conta como aceite válido da versão atual.
      await fetch('/api/legal/accept', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepted: true }),
      })
      const res  = await fetch('/api/stripe/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'pro' }),
      })
      const data = await res.json()
      if (data.url) {
        window.location.href = data.url
      } else {
        showError(data.error ?? 'Erro ao iniciar upgrade.')
        setCheckoutLoading(false)
      }
    } catch {
      showError('Erro ao iniciar upgrade. Tente novamente.')
      setCheckoutLoading(false)
    }
  }

  /* ─── Auth ─── */
  async function handleLogout() {
    queryClient.clear()
    await supabase.auth.signOut()
    router.push('/login')
  }
  async function handleResetPassword() {
    const email = (profile as any)?.email ?? ''
    if (!email) return
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/nova-senha`,
    })
    showSaved()
  }

  /* ─── Tab config ─── */
  const tabs = [
    { id: 'empresa'     as Tab, label: 'Empresa',      icon: Building2  },
    { id: 'financeiro'  as Tab, label: 'Custos Fixos', icon: DollarSign },
    { id: 'pagamentos'  as Tab, label: 'Pagamentos',   icon: Percent    },
    { id: 'acabamentos' as Tab, label: 'Acabamentos',  icon: Scissors   },
    { id: 'aparencia'   as Tab, label: 'Aparência',    icon: Star       },
    { id: 'conta'       as Tab, label: 'Conta & Plano',icon: CreditCard },
  ]

  /* ══════════════════════════════════════════════ */
  return (
    <div className="page-enter min-h-screen bg-background dark:bg-background-dark">
      <Header title="Configurações" subtitle="Personalize o sistema de acordo com o seu negócio." />

      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-5">

        {/* ── Tabs ── */}
        <div className="flex gap-1 bg-white dark:bg-surface-dark border border-border dark:border-border-dark rounded-2xl p-1.5 shadow-card overflow-x-auto no-scrollbar">
          {tabs.map(t => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={clsx(
                  'flex-shrink-0 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 whitespace-nowrap',
                  active
                    ? 'bg-primary text-white shadow-btn'
                    : 'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5 hover:text-primary'
                )}
              >
                <Icon size={15} className="flex-shrink-0" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>

        {/* ══ TAB: EMPRESA ══════════════════════════════════════ */}
        {tab === 'empresa' && (
          <form onSubmit={coForm.handleSubmit(d => saveCompany.mutate(d))} className="space-y-4">
            <div className="card">
              <SectionTitle icon={Building2} title="Dados da empresa" subtitle="Informações públicas do seu negócio" />
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <FieldLabel required>Nome da empresa</FieldLabel>
                    <input type="text" placeholder="Ex: Ateliê da Ana" className="input" {...coForm.register('name')} />
                    {coForm.formState.errors.name && (
                      <p className="mt-1 text-xs text-error">{coForm.formState.errors.name.message}</p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>Nome do responsável</FieldLabel>
                    <input type="text" placeholder="Seu nome completo" className="input" {...coForm.register('responsible_name')} />
                  </div>
                  <div>
                    <FieldLabel>WhatsApp</FieldLabel>
                    <div className="relative">
                      <Phone size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                      <input type="tel" placeholder="41 99999-0000" className="input pl-9" {...coForm.register('phone')} />
                    </div>
                  </div>
                  <div>
                    <FieldLabel>CNPJ/CPF</FieldLabel>
                    <div className="relative">
                      <CreditCard size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                      <input
                        type="text"
                        placeholder="00.000.000/0000-00"
                        className="input pl-9"
                        value={coForm.watch('cnpj') ?? ''}
                        onChange={e => coForm.setValue('cnpj', formatCpfCnpj(e.target.value))}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Endereço — usado como remetente automático na Declaração de Conteúdo e em outros documentos */}
            <div className="card">
              <SectionTitle icon={MapPin} title="Endereço" subtitle="Usado como remetente em documentos, como a Declaração de Conteúdo" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel>CEP</FieldLabel>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="00000-000"
                      className="input pr-8"
                      value={coForm.watch('zip_code') ?? ''}
                      onChange={e => {
                        const formatted = formatCep(e.target.value)
                        coForm.setValue('zip_code', formatted)
                        cepLookup.searchOnComplete(formatted)
                      }}
                    />
                    {cepLookup.loading && (
                      <Loader2 size={14} className="animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-text-muted" />
                    )}
                  </div>
                </div>
                <div>
                  <FieldLabel>Logradouro</FieldLabel>
                  <input type="text" placeholder="Rua, Av..." className="input" {...coForm.register('street')} />
                </div>
                <div>
                  <FieldLabel>Número</FieldLabel>
                  <input type="text" placeholder="123" className="input" {...coForm.register('number')} />
                </div>
                <div>
                  <FieldLabel>Complemento</FieldLabel>
                  <input type="text" placeholder="Sala, bloco..." className="input" {...coForm.register('complement')} />
                </div>
                <div>
                  <FieldLabel>Bairro</FieldLabel>
                  <input type="text" placeholder="Bairro" className="input" {...coForm.register('neighborhood')} />
                </div>
                <div>
                  <FieldLabel>Cidade</FieldLabel>
                  <div className="relative">
                    <MapPin size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                    <input type="text" placeholder="Ex: Curitiba" className="input pl-9" {...coForm.register('city')} />
                  </div>
                </div>
                <div>
                  <FieldLabel>Estado</FieldLabel>
                  <input type="text" placeholder="PR" maxLength={2} className="input uppercase" {...coForm.register('state')} />
                </div>
              </div>
            </div>

            {/* Personalização */}
            <div className="card">
              <SectionTitle icon={Star} title="Personalização PRO" subtitle="Logo e identidade visual do seu negócio" />
              <div className="space-y-4">
                <div>
                  <FieldLabel>Logo da empresa</FieldLabel>
                  <div
                    onClick={() => logoInputRef.current?.click()}
                    className={clsx(
                      'relative flex items-center gap-4 p-4 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-200',
                      'border-border dark:border-border-dark hover:border-primary hover:bg-primary-50/30 dark:hover:bg-primary/5'
                    )}
                  >
                    {logoPreview ? (
                      <img src={logoPreview} alt="Logo" className="w-14 h-14 rounded-xl object-cover border border-border dark:border-border-dark" />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-primary-50 dark:bg-primary/10 flex items-center justify-center flex-shrink-0">
                        {uploadingLogo ? <Loader2 size={20} className="text-primary animate-spin" /> : <Upload size={20} className="text-primary" />}
                      </div>
                    )}
                    <div>
                      <p className="text-sm font-medium text-text-primary dark:text-stone-100">
                        {uploadingLogo ? 'Enviando...' : logoPreview ? 'Clique para trocar' : 'Clique para enviar'}
                      </p>
                      <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">PNG, JPG até 2MB</p>
                    </div>
                    <input ref={logoInputRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel>Cor principal</FieldLabel>
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded-xl border border-border dark:border-border-dark overflow-hidden flex-shrink-0 cursor-pointer">
                        <input type="color" value={primaryColor} onChange={e => setPrimaryColor(e.target.value)} className="w-full h-full cursor-pointer border-0 p-0" />
                      </div>
                      <input type="text" value={primaryColor} onChange={e => setPrimaryColor(e.target.value)} className="input font-mono text-sm uppercase" maxLength={7} />
                    </div>
                  </div>
                  <div>
                    <FieldLabel>Cor secundária</FieldLabel>
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded-xl border border-border dark:border-border-dark overflow-hidden flex-shrink-0 cursor-pointer">
                        <input type="color" value={secondaryColor} onChange={e => setSecondaryColor(e.target.value)} className="w-full h-full cursor-pointer border-0 p-0" />
                      </div>
                      <input type="text" value={secondaryColor} onChange={e => setSecondaryColor(e.target.value)} className="input font-mono text-sm uppercase" maxLength={7} />
                    </div>
                  </div>
                </div>
                <div className="rounded-xl overflow-hidden border border-border dark:border-border-dark">
                  <div className="h-10 flex items-center px-4 gap-3" style={{ background: primaryColor }}>
                    <span className="text-xs font-bold text-white">{productName}</span>
                    <span className="text-[10px] text-white/70 ml-auto">Preview do cabeçalho do PDF</span>
                  </div>
                  <div className="p-3 flex items-center gap-3 bg-white dark:bg-surface-dark">
                    {logoPreview && <img src={logoPreview} alt="Logo preview" className="w-10 h-10 rounded-lg object-cover border border-border" />}
                    <div>
                      <p className="text-xs font-semibold" style={{ color: primaryColor }}>Orçamento #ORC-0001</p>
                      <p className="text-[10px] text-text-muted">Como seu PDF vai aparecer</p>
                    </div>
                    <div className="ml-auto">
                      <div className="h-2 w-16 rounded-full mb-1.5" style={{ background: primaryColor }} />
                      <div className="h-1.5 w-10 rounded-full opacity-50" style={{ background: secondaryColor }} />
                    </div>
                  </div>
                </div>
                <button type="button" onClick={handleSaveColors} disabled={savingColors} className="btn-primary flex items-center gap-2 w-full sm:w-auto">
                  {savingColors ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {savingColors ? 'Salvando cores...' : 'Salvar cores e logo'}
                </button>
                <div className="flex items-center gap-2 p-3 rounded-xl bg-info-light dark:bg-info/10 border border-info/20">
                  <AlertCircle size={14} className="text-info flex-shrink-0" />
                  <p className="text-xs text-info-dark dark:text-info">
                    Cores e logo são aplicados automaticamente nos PDFs de orçamento gerados pelo sistema.
                  </p>
                </div>
              </div>
            </div>

            {/* Modelo padrão de impressão */}
            <div className="card">
              <SectionTitle icon={Printer} title="Modelo padrão de impressão" subtitle="Qual PDF abre primeiro ao exportar um pedido" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={savingPdfTemplate}
                  onClick={() => handleSaveDefaultTemplate('cliente')}
                  className={clsx(
                    'flex items-center gap-3 p-4 rounded-xl border-2 text-left transition-all duration-200',
                    defaultPdfTemplate === 'cliente'
                      ? 'border-primary bg-primary-50 dark:bg-primary/10'
                      : 'border-border dark:border-border-dark hover:border-primary/40'
                  )}
                >
                  <FileText size={20} className={defaultPdfTemplate === 'cliente' ? 'text-primary' : 'text-text-muted'} />
                  <div>
                    <p className="text-sm font-medium text-text-primary dark:text-stone-100">PDF Cliente</p>
                    <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">Com valores e forma de pagamento</p>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={savingPdfTemplate}
                  onClick={() => handleSaveDefaultTemplate('producao')}
                  className={clsx(
                    'flex items-center gap-3 p-4 rounded-xl border-2 text-left transition-all duration-200',
                    defaultPdfTemplate === 'producao'
                      ? 'border-primary bg-primary-50 dark:bg-primary/10'
                      : 'border-border dark:border-border-dark hover:border-primary/40'
                  )}
                >
                  <Printer size={20} className={defaultPdfTemplate === 'producao' ? 'text-primary' : 'text-text-muted'} />
                  <div>
                    <p className="text-sm font-medium text-text-primary dark:text-stone-100">Ficha Produção</p>
                    <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">Sem valores, para o chão de fábrica</p>
                  </div>
                </button>
              </div>
            </div>

            <button type="submit" disabled={saveCompany.isPending} className="btn-primary w-full flex items-center justify-center gap-2 py-3">
              {saveCompany.isPending ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle size={15} />}
              {saveCompany.isPending ? 'Salvando...' : 'Salvar dados da empresa'}
            </button>

            {/* Dados de pagamento — PIX */}
            <div className="card">
              <SectionTitle icon={CreditCard} title="Dados de pagamento" subtitle="PIX — exibido automaticamente em orçamentos e pedidos" />
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel>Tipo de chave</FieldLabel>
                    <select
                      className="input"
                      value={pixType}
                      onChange={e => setPixType(e.target.value as PixType)}
                    >
                      {PIX_TYPE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Chave PIX</FieldLabel>
                    <input
                      type="text"
                      placeholder="Ex: 12.345.678/0001-00"
                      className="input"
                      value={pixKey}
                      onChange={e => setPixKey(e.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>Nome/descrição (opcional)</FieldLabel>
                    <input
                      type="text"
                      placeholder="Ex: Nome do titular da conta"
                      className="input"
                      value={pixLabel}
                      onChange={e => setPixLabel(e.target.value)}
                    />
                  </div>
                </div>
                <button type="button" onClick={handleSavePix} disabled={savingPix} className="btn-primary flex items-center gap-2 w-full sm:w-auto">
                  {savingPix ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {savingPix ? 'Salvando...' : 'Salvar alterações'}
                </button>
                <div className="flex items-center gap-2 p-3 rounded-xl bg-info-light dark:bg-info/10 border border-info/20">
                  <AlertCircle size={14} className="text-info flex-shrink-0" />
                  <p className="text-xs text-info-dark dark:text-info">
                    Cada empresa tem sua própria chave. Orçamentos e pedidos já criados mantêm a chave que estava configurada no momento da emissão — alterar aqui não muda documentos antigos.
                  </p>
                </div>
              </div>
            </div>
          </form>
        )}

        {/* ══ TAB: CUSTOS FIXOS ═══════════════════════════════════ */}
        {tab === 'financeiro' && (
          <div className="space-y-5">

            {/* Hero */}
            <div className="rounded-2xl p-5 border border-primary/20 relative overflow-hidden"
              style={{ background: 'linear-gradient(135deg, rgba(var(--color-primary) / 0.07), rgba(var(--color-secondary) / 0.05))' }}>
              <div className="absolute -right-8 -top-8 w-32 h-32 rounded-full opacity-[0.06] pointer-events-none" style={{ background: 'rgb(var(--color-primary))' }} />
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0 text-xl">💡</div>
                <div>
                  <p className="text-sm font-bold text-text-primary dark:text-stone-100">Vamos calcular automaticamente o custo da sua hora</p>
                  <p className="text-xs text-text-secondary dark:text-stone-400 mt-1 leading-relaxed">
                    Preencha sua rotina de trabalho e adicione seus custos fixos.
                    O sistema calcula sozinho quanto custa cada hora do seu trabalho.
                  </p>
                </div>
              </div>
            </div>

            {/* Cards resumo */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  icon: DollarSign, label: 'Custos Fixos/mês', value: fmt(totalFixedCosts),
                  sub: `${(fixedCosts as any[])?.length ?? 0} item(ns) cadastrado(s)`,
                  color: 'text-error', bg: 'bg-error-light dark:bg-error/10',
                },
                {
                  icon: Clock, label: 'Horas/mês', value: `${hoursPerMonth}h`,
                  sub: `${daysPerWeek}d × ${hoursPerDay}h × ${weeksPerMonth}sem`,
                  color: 'text-info', bg: 'bg-info-light dark:bg-info/10',
                },
                {
                  icon: TrendingUp, label: 'Custo/hora', value: fmt(costPerHour),
                  sub: 'Calculado automaticamente',
                  color: 'text-primary', bg: 'bg-primary-50 dark:bg-primary/10',
                },
              ].map(card => {
                const Icon = card.icon
                return (
                  <div key={card.label} className="card flex items-center gap-3.5 p-4">
                    <div className={clsx('p-2.5 rounded-xl flex-shrink-0', card.bg)}>
                      <Icon size={18} className={card.color} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold text-text-muted dark:text-stone-400 uppercase tracking-wider">{card.label}</p>
                      <p className={clsx('text-lg font-bold truncate', card.color)}>{card.value}</p>
                      <p className="text-[10px] text-text-muted dark:text-stone-500 mt-0.5 truncate">{card.sub}</p>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Rotina de trabalho */}
            <div className="card">
              <SectionTitle icon={Clock} title="Sua rotina de trabalho" subtitle="Passo 1 — Diga como é o seu dia a dia de trabalho" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel>Quantos dias por semana você trabalha?</FieldLabel>
                  <input type="number" min={1} max={7} step={1} className="input" placeholder="Ex: 5"
                    value={daysPerWeek}
                    onChange={e => setDaysPerWeek(Math.max(1, Math.min(7, Number(e.target.value))))} />
                  <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">De 1 a 7 dias</p>
                </div>
                <div>
                  <FieldLabel>Quantas horas por dia você trabalha?</FieldLabel>
                  <input type="number" min={1} max={24} step={0.5} className="input" placeholder="Ex: 8"
                    value={hoursPerDay}
                    onChange={e => setHoursPerDay(Math.max(1, Math.min(24, Number(e.target.value))))} />
                  <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Média diária de horas produtivas</p>
                </div>
                <div>
                  <FieldLabel>Quantas semanas por mês?</FieldLabel>
                  <input type="number" min={1} max={5} step={0.1} className="input"
                    value={weeksPerMonth}
                    onChange={e => setWeeksPerMonth(Math.max(1, Math.min(5, Number(e.target.value))))} />
                  <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Média usada para cálculo mensal</p>
                </div>
                <div>
                  <FieldLabel>Qual o valor do seu pró-labore?</FieldLabel>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted text-sm font-medium">R$</span>
                    <input type="number" min={0} step={50} className="input pl-9" placeholder="0,00"
                      value={prolabore || ''}
                      onChange={e => setProlabore(Math.max(0, Number(e.target.value)))} />
                  </div>
                  <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">O quanto você quer receber por mês</p>
                </div>
              </div>

              {/* Resultado automático */}
              <div className="mt-4 p-4 rounded-xl border border-primary/20"
                style={{ background: 'linear-gradient(135deg, rgba(var(--color-primary) / 0.06), rgba(var(--color-secondary) / 0.04))' }}>
                <p className="text-xs font-semibold text-primary mb-3 flex items-center gap-1.5">
                  <TrendingUp size={13} /> Resultado automático
                </p>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-[10px] text-text-muted dark:text-stone-400 mb-1">Horas/mês</p>
                    <p className="text-sm font-bold text-info">{hoursPerMonth}h</p>
                    <p className="text-[9px] text-text-muted mt-0.5">{daysPerWeek}×{hoursPerDay}×{weeksPerMonth}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-text-muted dark:text-stone-400 mb-1">Custos + pró-labore</p>
                    <p className="text-sm font-bold text-error">{fmt(totalFixedCosts + prolabore)}</p>
                    <p className="text-[9px] text-text-muted mt-0.5">{fmt(totalFixedCosts)} + {fmt(prolabore)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-text-muted dark:text-stone-400 mb-1">Custo/hora</p>
                    <p className="text-sm font-bold text-primary">{fmt(costPerHour)}</p>
                    <p className="text-[9px] text-text-muted mt-0.5">por hora</p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={savingRoutine}
                onClick={handleSaveRoutine}
                className="btn-primary flex items-center gap-2 mt-4"
              >
                {savingRoutine ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                {savingRoutine ? 'Salvando...' : 'Salvar rotina de trabalho'}
              </button>
            </div>

            {/* Explicação */}
            <div className="card border-primary/20 relative overflow-hidden">
              <div className="absolute top-0 left-0 right-0 h-0.5"
                style={{ background: 'linear-gradient(90deg, rgb(var(--color-primary)), rgb(var(--color-secondary)), rgb(var(--color-primary-300)))' }} />
              <div className="flex items-start gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0 text-xl">🧮</div>
                <div>
                  <p className="text-sm font-bold text-text-primary dark:text-stone-100">Como funciona o cálculo do custo/hora?</p>
                  <p className="text-xs text-text-secondary dark:text-stone-400 mt-0.5">Entenda por que isso é essencial</p>
                </div>
              </div>
              <p className="text-sm text-text-secondary dark:text-stone-400 leading-relaxed mb-4">
                O sistema soma <strong className="text-text-primary dark:text-stone-200">seus custos fixos</strong>,
                seu <strong className="text-text-primary dark:text-stone-200">pró-labore</strong> e divide
                pelo total de <strong className="text-text-primary dark:text-stone-200">horas trabalhadas no mês</strong>.
              </p>
              <div className="flex items-start gap-2 p-3 rounded-xl bg-primary-50 dark:bg-primary/10 border border-primary/20">
                <AlertCircle size={13} className="text-primary flex-shrink-0 mt-0.5" />
                <p className="text-xs text-primary leading-relaxed">
                  Esse valor é essencial para calcular corretamente o preço dos seus produtos e garantir lucro em cada venda.
                </p>
              </div>
            </div>

            {/* Custos Fixos */}
            <div className="card">
              <SectionTitle icon={DollarSign} title="Custos Fixos Mensais" subtitle="Passo 2 — Adicione tudo que você paga todo mês" />

              {/* Chips sugestão */}
              <div className="mb-5">
                <p className="text-xs font-medium text-text-secondary dark:text-stone-400 mb-3 flex items-center gap-1.5">
                  <Zap size={12} className="text-primary" /> Clique para adicionar rapidamente:
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { name: 'Aluguel',      cat: 'aluguel',   emoji: '🏠' },
                    { name: 'Energia',      cat: 'energia',   emoji: '⚡' },
                    { name: 'Água',         cat: 'geral',     emoji: '💧' },
                    { name: 'Internet',     cat: 'internet',  emoji: '🌐' },
                    { name: 'Celular',      cat: 'geral',     emoji: '📱' },
                    { name: 'Funcionários', cat: 'pessoal',   emoji: '👥' },
                    { name: 'Canva',        cat: 'software',  emoji: '🎨' },
                    { name: 'Adobe',        cat: 'software',  emoji: '🖌️' },
                    { name: 'Domínio',      cat: 'software',  emoji: '🔗' },
                    { name: 'Embalagens',   cat: 'geral',     emoji: '📦' },
                    { name: 'Transporte',   cat: 'geral',     emoji: '🚗' },
                    { name: 'Marketing',    cat: 'marketing', emoji: '📣' },
                    { name: 'Impostos',     cat: 'geral',     emoji: '📋' },
                  ].map(s => {
                    const exists = (fixedCosts as any[] ?? []).some((c: any) => c.name === s.name)
                    return (
                      <button
                        key={s.name}
                        type="button"
                        disabled={exists}
                        onClick={() => {
                          fcForm.setValue('name', s.name)
                          fcForm.setValue('category', s.cat as any)
                          setTimeout(() => document.getElementById('quick-amount-input')?.focus(), 50)
                        }}
                        className={clsx(
                          'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-200',
                          exists
                            ? 'bg-success-light dark:bg-success/10 text-success-dark dark:text-success cursor-default'
                            : 'bg-white dark:bg-surface-dark border border-border dark:border-border-dark text-text-secondary dark:text-stone-400 hover:border-primary hover:text-primary hover:bg-primary-50 dark:hover:bg-primary/10'
                        )}
                      >
                        <span>{s.emoji}</span>
                        {s.name}
                        {exists && <span className="text-[10px] font-bold">✓</span>}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Form adicionar custo */}
              <form
                onSubmit={fcForm.handleSubmit(d => addCost.mutate(d))}
                className="flex gap-2 flex-wrap mb-5 p-4 rounded-xl bg-primary-50/40 dark:bg-primary/5 border border-primary/10"
              >
                <input className="input flex-1 min-w-36" placeholder="Nome do custo (ex: Aluguel)" {...fcForm.register('name')} />
                <input id="quick-amount-input" type="number" step="0.01" className="input w-36" placeholder="R$ 0,00" {...fcForm.register('amount')} />
                <select className="input w-36" {...fcForm.register('category')}>
                  <option value="geral">Geral</option>
                  <option value="aluguel">Aluguel</option>
                  <option value="energia">Energia</option>
                  <option value="internet">Internet</option>
                  <option value="software">Software</option>
                  <option value="marketing">Marketing</option>
                  <option value="pessoal">Pessoal</option>
                  <option value="equipamento">Equipamento</option>
                </select>
                <button type="submit" disabled={addCost.isPending} className="btn-primary flex items-center gap-2 flex-shrink-0">
                  {addCost.isPending ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  Adicionar
                </button>
              </form>

              {/* Lista de custos */}
              {!(fixedCosts as any[])?.length ? (
                <div className="flex flex-col items-center py-10 text-center border-2 border-dashed border-border dark:border-border-dark rounded-xl">
                  <div className="w-14 h-14 rounded-2xl bg-primary-50 dark:bg-primary/10 flex items-center justify-center mb-3 text-2xl">📋</div>
                  <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Nenhum custo adicionado ainda</p>
                  <p className="text-xs text-text-secondary dark:text-stone-400 mt-2 max-w-xs leading-relaxed">
                    Adicione seus custos para descobrir o preço ideal dos seus produtos.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {(fixedCosts as any[]).map((cost: any) => (
                    <div key={cost.id}
                      className="flex items-center justify-between p-3.5 rounded-xl border border-border dark:border-border-dark hover:border-primary/30 transition-colors group bg-white dark:bg-surface-dark">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary-50 dark:bg-primary/10 flex items-center justify-center flex-shrink-0">
                          <Zap size={14} className="text-primary" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-text-primary dark:text-stone-100 leading-snug break-words">{cost.name}</p>
                          <span className="badge badge-primary text-[10px]">{cost.category}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0 ml-3">
                        <span className="text-sm font-bold text-primary">{fmt(Number(cost.amount))}</span>
                        <button
                          type="button"
                          onClick={() => deleteCost.mutate(cost.id)}
                          disabled={deleteCost.isPending}
                          className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-text-muted hover:text-error hover:bg-error-light transition-all"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="mt-3 rounded-xl overflow-hidden">
                    <div className="flex items-center justify-between p-4"
                      style={{ background: 'linear-gradient(135deg, rgba(var(--color-primary) / 0.08), rgba(var(--color-secondary) / 0.08))' }}>
                      <div className="flex items-center gap-2">
                        <Hash size={14} className="text-primary" />
                        <div>
                          <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Total mensal</p>
                          <p className="text-[10px] text-text-muted dark:text-stone-400">{(fixedCosts as any[]).length} item(ns)</p>
                        </div>
                      </div>
                      <span className="text-xl font-bold text-primary">{fmt(totalFixedCosts)}</span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-2.5 bg-primary-50/50 dark:bg-primary/5 border-t border-primary/10">
                      <p className="text-xs text-text-secondary dark:text-stone-400 flex items-center gap-1.5">
                        <TrendingUp size={11} className="text-primary" />
                        Custo/hora com pró-labore de {fmt(prolabore)}
                      </p>
                      <span className="text-sm font-bold text-primary">{fmt(costPerHour)}/h</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══ TAB: TAXAS E CONDIÇÕES DE PAGAMENTO ═══════════════ */}
        {tab === 'pagamentos' && (
          <div className="space-y-5">
            <div className="card">
              <SectionTitle icon={Percent} title="Taxas e condições de pagamento"
                subtitle="Aplicadas automaticamente aos novos orçamentos — nunca alteram orçamentos ou pedidos já criados" />
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel>Acréscimo do cartão de crédito (%)</FieldLabel>
                    <input type="number" min={0} step="0.1" className="input"
                      value={cardSurcharge}
                      onChange={e => setCardSurcharge(Math.max(0, Number(e.target.value) || 0))} />
                    <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Padrão: 5% sobre o valor original do orçamento</p>
                  </div>
                  <div>
                    <FieldLabel>Desconto do PIX à vista (%)</FieldLabel>
                    <input type="number" min={0} step="0.1" className="input"
                      value={pixDiscount}
                      onChange={e => setPixDiscount(Math.max(0, Number(e.target.value) || 0))} />
                    <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Padrão: 5% sobre o valor final do cartão</p>
                  </div>
                  <div>
                    <FieldLabel>Valor mínimo por parcela (R$)</FieldLabel>
                    <input type="number" min={0.01} step="0.01" className="input"
                      value={minInstallmentAmt}
                      onChange={e => setMinInstallmentAmt(Math.max(0.01, Number(e.target.value) || 0))} />
                    <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Nenhuma parcela pode ficar abaixo deste valor</p>
                  </div>
                  <div>
                    <FieldLabel>Número máximo de parcelas</FieldLabel>
                    <input type="number" min={1} max={ABSOLUTE_MAX_INSTALLMENTS} step={1} className="input"
                      value={maxInstallCap}
                      onChange={e => setMaxInstallCap(Math.min(ABSOLUTE_MAX_INSTALLMENTS, Math.max(1, Number(e.target.value) || 1)))} />
                    <p className="mt-1 text-[10px] text-text-muted dark:text-stone-500">Limite absoluto do sistema: {ABSOLUTE_MAX_INSTALLMENTS}x</p>
                  </div>
                </div>

                <div className="pt-2">
                  <p className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2">Faixas de parcelamento</p>
                  <p className="text-[11px] text-text-secondary dark:text-stone-400 mb-3">
                    Parcelamento máximo permitido de acordo com o valor final no cartão (já com o acréscimo).
                  </p>
                  <div className="rounded-xl border border-border dark:border-stone-700 overflow-hidden">
                    <div className="grid grid-cols-3 gap-2 px-3 py-2 bg-primary-50/50 dark:bg-primary/5 text-[10px] font-semibold text-text-muted uppercase tracking-wider">
                      <span>De (R$)</span><span>Até (R$)</span><span>Parcelas máx.</span>
                    </div>
                    {installTiers.map((t, i) => (
                      <div key={i} className="grid grid-cols-3 gap-2 px-3 py-2 border-t border-border dark:border-stone-800 items-center">
                        <span className="text-sm text-text-secondary dark:text-stone-400">{fmt(t.min)}</span>
                        <input type="number" min={t.min} step="0.01" className="input text-sm py-1.5"
                          placeholder="sem teto"
                          value={t.max ?? ''}
                          onChange={e => updateTier(i, { max: e.target.value === '' ? null : Number(e.target.value) })} />
                        <input type="number" min={1} max={ABSOLUTE_MAX_INSTALLMENTS} step={1} className="input text-sm py-1.5"
                          value={t.max_installments}
                          onChange={e => updateTier(i, { max_installments: Math.min(ABSOLUTE_MAX_INSTALLMENTS, Math.max(1, Number(e.target.value) || 1)) })} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-primary-50/40 dark:bg-primary/5 border border-primary/15 text-[11px] text-text-secondary dark:text-stone-400 leading-relaxed">
                  Exemplo: orçamento de {fmt(220)} → cartão {fmt(220 * (1 + cardSurcharge / 100))} → PIX {fmt(220 * (1 + cardSurcharge / 100) * (1 - pixDiscount / 100))}.
                  Em cada orçamento você decide se oferece PIX, cartão, os dois ou nenhum — essa escolha é feita na seção
                  &ldquo;Formas de pagamento&rdquo; do próprio orçamento.
                </div>

                <button type="button" onClick={() => savePaymentConditions.mutate()} disabled={savingPayCond}
                  className="btn-primary flex items-center gap-2 w-full sm:w-auto">
                  {savingPayCond ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                  {savingPayCond ? 'Salvando...' : 'Salvar alterações'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ══ TAB: ACABAMENTOS ══════════════════════════════════ */}
        {tab === 'acabamentos' && (
          <div className="space-y-4">
            <div className="card">
              <div className="flex items-center justify-between mb-4 pb-4 border-b border-border dark:border-border-dark">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-warning-light"><Scissors size={18} className="text-warning-dark"/></div>
                  <div>
                    <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Catálogo de Acabamentos</h3>
                    <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">Acabamentos disponíveis em todas as precificações</p>
                  </div>
                </div>
                <button type="button"
                  onClick={() => { setEditingFinishing({ calc_type: 'fixed', default_value: 0, is_active: true }); setShowFinishingForm(true) }}
                  className="btn-primary flex items-center gap-1.5 text-sm">
                  <Plus size={14}/> Novo
                </button>
              </div>

              {/* Form inline */}
              {showFinishingForm && editingFinishing && (
                <div className="mb-4 p-4 rounded-xl bg-primary-50/50 dark:bg-primary/5 border border-primary/20 space-y-3">
                  <h4 className="text-xs font-bold text-primary uppercase tracking-wider">{editingFinishing.id ? 'Editar acabamento' : 'Novo acabamento'}</h4>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Nome *</label>
                      <input className="input text-sm" placeholder="Ex: Laminação Soft Touch"
                        value={editingFinishing.name ?? ''}
                        onChange={e => setEditingFinishing(p => ({ ...p!, name: e.target.value }))}/>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Categoria</label>
                      <input className="input text-sm" placeholder="Ex: Laminação, Corte…"
                        value={editingFinishing.category ?? ''}
                        onChange={e => setEditingFinishing(p => ({ ...p!, category: e.target.value }))}/>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Valor padrão (R$)</label>
                      <input type="number" min={0} step={0.01} className="input text-sm" placeholder="0,00"
                        value={editingFinishing.default_value ?? ''}
                        onChange={e => setEditingFinishing(p => ({ ...p!, default_value: parseFloat(e.target.value) || 0 }))}/>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Tipo de cálculo</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {CALC_TYPES_CFG.map(t => (
                          <button key={t.value} type="button"
                            onClick={() => setEditingFinishing(p => ({ ...p!, calc_type: t.value }))}
                            className={clsx('py-1.5 px-2 rounded-xl text-[11px] font-medium border transition-all text-left',
                              editingFinishing.calc_type === t.value
                                ? 'border-primary bg-primary text-white'
                                : 'border-border dark:border-stone-700 text-text-secondary dark:text-stone-400 hover:border-primary/50')}>
                            <span className="block">{t.label}</span>
                            <span className="block opacity-60 text-[9px]">{t.hint}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-text-primary dark:text-stone-200 mb-1">Observações</label>
                      <input className="input text-sm" placeholder="Opcional"
                        value={editingFinishing.notes ?? ''}
                        onChange={e => setEditingFinishing(p => ({ ...p!, notes: e.target.value }))}/>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button type="button" onClick={() => { setShowFinishingForm(false); setEditingFinishing(null) }} className="btn-secondary flex-1 text-sm">Cancelar</button>
                    <button type="button"
                      disabled={!editingFinishing.name?.trim() || saveFinishing.isPending}
                      onClick={() => saveFinishing.mutate(editingFinishing)}
                      className="btn-primary flex-1 text-sm disabled:opacity-50 flex items-center justify-center gap-1.5">
                      {saveFinishing.isPending && <Loader2 size={13} className="animate-spin"/>}
                      {editingFinishing.id ? 'Atualizar' : 'Criar'}
                    </button>
                  </div>
                </div>
              )}

              {/* Lista */}
              {(finishingCatalog ?? []).length === 0 && !showFinishingForm ? (
                <div className="text-center py-8">
                  <Scissors size={32} className="text-border mx-auto mb-2"/>
                  <p className="text-sm text-text-muted">Nenhum acabamento cadastrado</p>
                  <p className="text-xs text-text-muted mt-1">Clique em &quot;Novo&quot; para começar</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {(finishingCatalog ?? []).map(item => (
                    <div key={item.id} className={clsx('flex items-center gap-3 p-3 rounded-xl border transition-all',
                      item.is_active ? 'border-border dark:border-stone-700 bg-white dark:bg-surface-dark' : 'border-dashed border-border dark:border-stone-800 opacity-50')}>
                      <div className="p-1.5 rounded-lg bg-warning/10 flex-shrink-0">
                        <Scissors size={12} className="text-warning"/>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-text-primary dark:text-stone-100 truncate">{item.name}</p>
                        <p className="text-[10px] text-text-muted">
                          {item.category && <span className="mr-2">{item.category}</span>}
                          {CALC_TYPES_CFG.find(t => t.value === item.calc_type)?.label}
                          {item.default_value > 0 && ` · R$ ${item.default_value.toFixed(2).replace('.', ',')}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button type="button"
                          onClick={() => toggleFinishingActive.mutate({ id: item.id, is_active: !item.is_active })}
                          className={clsx('text-[10px] font-medium px-2 py-0.5 rounded-full border transition-all',
                            item.is_active ? 'border-success/40 text-success bg-success/10' : 'border-border text-text-muted')}>
                          {item.is_active ? 'Ativo' : 'Inativo'}
                        </button>
                        <button type="button"
                          onClick={() => { setEditingFinishing(item); setShowFinishingForm(true) }}
                          className="p-1.5 rounded-lg hover:bg-primary-50 text-text-muted hover:text-primary transition-colors">
                          <Edit2 size={12}/>
                        </button>
                        <button type="button"
                          onClick={() => deleteFinishing.mutate(item.id)}
                          className="p-1.5 rounded-lg hover:bg-error-light text-text-muted hover:text-error transition-colors">
                          <Trash2 size={12}/>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══ TAB: APARÊNCIA ═════════════════════════════════════ */}
        {tab === 'aparencia' && (
          <AppearanceSettingsCard />
        )}

        {/* ══ TAB: CONTA & PLANO ════════════════════════════════ */}
        {tab === 'conta' && (
          <div className="space-y-4">
            <div className={clsx('card relative overflow-hidden', planName === 'pro' ? 'border-2 border-primary' : '')}>
              {planName === 'pro' && (
                <div className="absolute top-0 left-0 right-0 h-1"
                  style={{ background: 'linear-gradient(90deg, rgb(var(--color-primary)), rgb(var(--color-secondary)), rgb(var(--color-primary-300)))' }} />
              )}
              <SectionTitle icon={CreditCard} title="Meu Plano" subtitle="Status da sua assinatura" />
              <div className="flex items-start justify-between mb-5">
                <div>
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className={clsx(
                      'inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full',
                      planName === 'pro' ? 'bg-primary text-white' : 'bg-primary-50 dark:bg-primary/10 text-primary'
                    )}>
                      {planName === 'pro' ? '⭐ Plano Pro' : planName === 'essencial' ? '💎 Plano Essencial' : '🌱 Plano Basic'}
                    </span>
                    <span className={clsx(
                      'text-xs font-semibold px-2.5 py-1 rounded-full',
                      planStatus === 'active' ? 'bg-success-light text-success-dark' :
                      planStatus === 'trial'  ? 'bg-warning-light text-warning-dark' :
                      'bg-error-light text-error-dark'
                    )}>
                      {planStatus === 'active' ? '✅ Ativo' : planStatus === 'trial' ? `🎁 Trial — ${trialDaysLeft} dias` : '❌ Expirado'}
                    </span>
                    {sub?.isDeveloper && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-600">
                        🛠 Modo Desenvolvedor
                      </span>
                    )}
                  </div>
                  {planStatus === 'trial' && trialEndsAt && (
                    <p className="text-xs text-text-muted dark:text-stone-400">
                      Trial expira em: <span className="font-medium text-text-secondary dark:text-stone-300">{new Date(trialEndsAt).toLocaleDateString('pt-BR')}</span>
                    </p>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-primary-50 dark:bg-primary/10">
                  <CreditCard size={20} className="text-primary" />
                </div>
              </div>
              {planName !== 'pro' && (
                <div className="rounded-xl p-4 border border-primary/20"
                  style={{ background: 'linear-gradient(135deg, rgba(var(--color-primary) / 0.05), rgba(var(--color-secondary) / 0.05))' }}>
                  <p className="text-sm font-semibold text-text-primary dark:text-stone-100 mb-3">🚀 Desbloqueie o Plano Pro</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                    {['Pedidos ilimitados','Relatórios avançados','Sem marca d\'água no PDF','Suporte prioritário','IA de precificação','WhatsApp integrado'].map(f => (
                      <div key={f} className="flex items-center gap-2 text-xs text-text-secondary dark:text-stone-400">
                        <span className="text-success">✓</span>{f}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-end gap-1 mb-3">
                    <span className="text-2xl font-bold text-primary">R$ 47</span>
                    <span className="text-text-muted mb-1">/mês</span>
                  </div>
                  <label className="flex items-start gap-2 mb-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={upgradeAgreed}
                      onChange={e => setUpgradeAgreed(e.target.checked)}
                      className="mt-0.5 w-3.5 h-3.5 rounded accent-primary flex-shrink-0"
                    />
                    <span className="text-[11px] text-text-muted dark:text-stone-500 leading-relaxed">
                      Ao concluir sua assinatura você confirma que leu e concorda com os{' '}
                      <Link href="/termos" target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">Termos de Uso</Link>
                      {' '}e a{' '}
                      <Link href="/privacidade" target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">Política de Privacidade</Link>.
                    </span>
                  </label>
                  <button
                    onClick={handleUpgradeClick}
                    disabled={checkoutLoading || !upgradeAgreed}
                    className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {checkoutLoading ? <Loader2 size={15} className="animate-spin" /> : <Star size={15} />}
                    {checkoutLoading ? 'Redirecionando...' : 'Assinar Pro agora'}
                  </button>
                </div>
              )}
            </div>

            <div className="card">
              <SectionTitle icon={Building2} title="Dados da conta" subtitle="Suas informações de acesso" />
              <div>
                <FieldLabel>E-mail de acesso</FieldLabel>
                <input type="email" className="input opacity-60 cursor-not-allowed" value={(profile as any)?.email ?? ''} readOnly />
                <p className="mt-1.5 text-xs text-text-muted dark:text-stone-400">O e-mail não pode ser alterado por aqui.</p>
              </div>
            </div>

            <div className="card">
              <SectionTitle icon={Key} title="Segurança" subtitle="Gerencie sua senha de acesso" />
              <p className="text-sm text-text-secondary dark:text-stone-400 mb-3">
                Para trocar sua senha, enviaremos um link para o seu e-mail cadastrado.
              </p>
              <button type="button" onClick={handleResetPassword} className="btn-secondary flex items-center gap-2">
                <Key size={15} /> Enviar link para trocar senha
              </button>
            </div>

            <div className="card">
              <SectionTitle icon={FileText} title="Documentos legais" subtitle="Seu aceite dos Termos de Uso e Política de Privacidade" />
              {latestConsent ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4 text-sm">
                  <div>
                    <p className="text-xs text-text-muted dark:text-stone-400">Versão aceita</p>
                    <p className="font-medium text-text-primary dark:text-stone-100">
                      Termos v{latestConsent.terms_version} · Privacidade v{latestConsent.privacy_version}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-text-muted dark:text-stone-400">Data de aceite</p>
                    <p className="font-medium text-text-primary dark:text-stone-100">
                      {new Date(latestConsent.accepted_at).toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-text-muted dark:text-stone-400">IP do aceite</p>
                    <p className="font-medium text-text-primary dark:text-stone-100">{latestConsent.accepted_ip ?? '—'}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-text-secondary dark:text-stone-400 mb-4">Nenhum aceite registrado ainda.</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Link href="/termos" target="_blank" rel="noopener noreferrer" className="btn-secondary flex items-center gap-2 text-sm">
                  <FileText size={14} /> Visualizar Termos
                </Link>
                <Link href="/privacidade" target="_blank" rel="noopener noreferrer" className="btn-secondary flex items-center gap-2 text-sm">
                  <FileText size={14} /> Visualizar Política
                </Link>
              </div>
            </div>

            <div className="card">
              <SectionTitle icon={ShieldAlert} title="Privacidade e seus dados" subtitle="Autoatendimento LGPD (Art. 18)" />
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-sm font-medium text-text-primary dark:text-stone-100">Baixar meus dados</p>
                    <p className="text-xs text-text-muted dark:text-stone-400">Exporta um arquivo JSON com todos os seus dados no {productName}.</p>
                  </div>
                  <a href="/api/lgpd/export" className="btn-secondary flex items-center gap-2 text-sm flex-shrink-0">
                    <Download size={14} /> Baixar meus dados
                  </a>
                </div>

                <div className="h-px bg-border dark:bg-border-dark" />

                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-sm font-medium text-text-primary dark:text-stone-100">Solicitar exclusão da conta</p>
                    <p className="text-xs text-text-muted dark:text-stone-400">Registra um pedido de exclusão definitiva dos seus dados.</p>
                  </div>
                  <button type="button" onClick={() => setConfirmLgpd('deletion')}
                    className="flex-shrink-0 px-4 py-2 rounded-xl text-sm font-medium text-error border border-error/30 hover:bg-error-light transition-colors">
                    Solicitar exclusão
                  </button>
                </div>

                <div className="h-px bg-border dark:bg-border-dark" />

                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-sm font-medium text-text-primary dark:text-stone-100">Solicitar anonimização</p>
                    <p className="text-xs text-text-muted dark:text-stone-400">Registra um pedido para anonimizar seus dados pessoais.</p>
                  </div>
                  <button type="button" onClick={() => setConfirmLgpd('anonymization')} className="btn-secondary flex-shrink-0 text-sm">
                    Solicitar anonimização
                  </button>
                </div>

                {(lgpdRequests ?? []).length > 0 && (
                  <div className="pt-2 border-t border-border dark:border-border-dark space-y-1.5">
                    <p className="text-xs font-semibold text-text-muted dark:text-stone-400 uppercase tracking-wide">Solicitações registradas</p>
                    {(lgpdRequests ?? []).map((r: any) => (
                      <div key={r.id} className="flex items-center justify-between text-xs">
                        <span className="text-text-secondary dark:text-stone-400">
                          {r.request_type === 'deletion' ? 'Exclusão de conta' : 'Anonimização'} — {new Date(r.requested_at).toLocaleDateString('pt-BR')}
                        </span>
                        <span className={clsx('font-medium', r.status === 'pending' ? 'text-warning-dark' : r.status === 'completed' ? 'text-success-dark' : 'text-error-dark')}>
                          {r.status === 'pending' ? 'Pendente' : r.status === 'completed' ? 'Concluída' : 'Rejeitada'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="card border-error/20">
              <div className="flex items-center gap-3 mb-4 pb-4 border-b border-border dark:border-border-dark">
                <div className="p-2 rounded-xl bg-error-light flex-shrink-0">
                  <LogOut size={18} className="text-error" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Sair da conta</h3>
                  <p className="text-xs text-text-muted dark:text-stone-400 mt-0.5">Encerrar sessão no sistema</p>
                </div>
              </div>
              <button type="button" onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-error border border-error/30 hover:bg-error-light transition-all duration-200">
                <LogOut size={15} /> Sair do {productName}
              </button>
            </div>
          </div>
        )}
      </div>

      <SavedToast visible={saved} />

      {confirmLgpd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !lgpdRequestMutation.isPending && setConfirmLgpd(null)} />
          <div className="relative bg-white dark:bg-surface-dark rounded-2xl shadow-modal w-full max-w-sm animate-scaleIn p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-error-light flex items-center justify-center mx-auto mb-4">
              <ShieldAlert size={20} className="text-error" />
            </div>
            <h3 className="text-base font-semibold text-text-primary dark:text-stone-100 mb-2">
              {confirmLgpd === 'deletion' ? 'Solicitar exclusão da conta?' : 'Solicitar anonimização dos dados?'}
            </h3>
            <p className="text-sm text-text-secondary dark:text-stone-400 mb-1">Esta ação é irreversível assim que processada.</p>
            <p className="text-xs text-text-muted dark:text-stone-500 mb-6">
              Sua solicitação será registrada e processada por nossa equipe, conforme nossa{' '}
              <Link href="/privacidade" target="_blank" rel="noopener noreferrer" className="text-primary underline">Política de Privacidade</Link>.
              Nada é apagado ou alterado imediatamente.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setConfirmLgpd(null)} disabled={lgpdRequestMutation.isPending} className="btn-secondary flex-1">
                Cancelar
              </button>
              <button
                onClick={() => lgpdRequestMutation.mutate(confirmLgpd)}
                disabled={lgpdRequestMutation.isPending}
                className="flex-1 flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white bg-error hover:opacity-90 disabled:opacity-50"
              >
                {lgpdRequestMutation.isPending && <Loader2 size={14} className="animate-spin" />}
                Confirmar solicitação
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
