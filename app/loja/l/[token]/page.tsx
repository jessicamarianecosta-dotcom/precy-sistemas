'use client'

import { useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, AlertTriangle, Loader2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { formatCurrency } from '@/lib/utils/format'
import { StoreThemeRoot } from '@/components/catalog/storefront/StoreThemeRoot'
import { resolvePalettes } from '@/lib/catalog/theme/palette'
import { StepCadastro } from '@/components/catalog/checkout/steps/StepCadastro'
import { StepEntrega } from '@/components/catalog/checkout/steps/StepEntrega'
import { StepPagamento, type PendingOrder, type OnlinePaymentInfo } from '@/components/catalog/checkout/steps/StepPagamento'
import type { CheckoutCustomer, CheckoutShippingSelection, FulfillmentMethod, PickupChoice } from '@/lib/catalog/checkout/useCheckoutState'

interface LinkItem {
  productId: string; variantId: string | null; name: string; variantLabel: string | null
  quantity: number; unitPrice: number; subtotal: number; deliveryType: string; requiresShipping: boolean
}
interface LinkData {
  slug: string; storeName: string | null; whatsapp: string | null
  items: LinkItem[]; total: number; requiresShipping: boolean
}

const EMPTY_CUSTOMER: CheckoutCustomer = {
  name: '', phone: '', email: '', cpfCnpj: '', cep: '', street: '', number: '',
  complement: '', neighborhood: '', city: '', state: '', notes: '',
}

type Step = 'cadastro' | 'entrega' | 'pagamento'

/**
 * Checkout por link direto — página pública enxuta: os itens vêm travados
 * do link (catalog_checkout_links), sem navegação pela loja nem etapa de
 * arte/personalização (venda rápida). Reaproveita os mesmos componentes e
 * rotas do checkout normal da loja (StepCadastro/StepEntrega/StepPagamento,
 * /api/loja/frete, /api/loja/pagamento) — só a criação do pedido usa uma
 * rota própria (/api/loja/checkout-link/[token]) que ignora qualquer item
 * vindo do client.
 */
export default function CheckoutLinkPage() {
  const params = useParams<{ token: string }>()
  const token = String(params.token ?? '')
  const router = useRouter()
  const { toast } = useToast()

  const { data, isLoading, error } = useQuery<LinkData>({
    queryKey: ['checkout-link', token],
    enabled: !!token,
    queryFn: async () => {
      const res = await fetch(`/api/loja/checkout-link/${token}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Link não encontrado')
      return json
    },
    retry: false,
  })

  const { data: storeSettings } = useQuery({
    queryKey: ['checkout-link-settings', data?.slug],
    enabled: !!data?.slug,
    queryFn: async () => {
      const res = await fetch(`/api/loja/pagamento-online?slug=${encodeURIComponent(data!.slug)}`)
      return res.ok ? res.json() : { available: false }
    },
  })

  const [step, setStep] = useState<Step>('cadastro')
  const [customer, setCustomer] = useState<CheckoutCustomer>(EMPTY_CUSTOMER)
  const [fulfillmentMethod, setFulfillmentMethodState] = useState<FulfillmentMethod | null>(null)
  const [pickupChoice, setPickupChoice] = useState<PickupChoice | null>(null)
  const [shipping, setShipping] = useState<CheckoutShippingSelection | null>(null)
  const [shippingOptions, setShippingOptions] = useState<CheckoutShippingSelection[]>([])
  const [calculatingShipping, setCalculatingShipping] = useState(false)

  const palettes = resolvePalettes({ theme_color: '#8B6C4F', theme_palette: null })
  const shippingPrice = fulfillmentMethod === 'pickup' ? 0 : (shipping?.price ?? 0)

  function patchCustomer(patch: Partial<CheckoutCustomer>) {
    setCustomer(c => ({ ...c, ...patch }))
  }
  function onSetFulfillment(method: FulfillmentMethod | null, pickup?: PickupChoice | null) {
    setFulfillmentMethodState(method)
    setPickupChoice(pickup ?? null)
  }

  async function calcShipping() {
    if (!data) return
    const cep = customer.cep.replace(/\D/g, '')
    if (cep.length !== 8) { toast('error', 'Informe um CEP válido'); return }
    setCalculatingShipping(true)
    try {
      const physicalItems = data.items.filter(i => i.requiresShipping).map(i => ({ productId: i.productId, quantity: i.quantity }))
      const res = await fetch('/api/loja/frete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: data.slug, cep, items: physicalItems }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao calcular frete')
      setShippingOptions(json.quotes ?? [])
      setShipping(json.quotes?.[0] ?? null)
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setCalculatingShipping(false)
    }
  }

  function goToPagamento() {
    if (!customer.name || !customer.phone) { toast('error', 'Nome e telefone são obrigatórios'); return }
    if (data?.requiresShipping) setStep('entrega')
    else setStep('pagamento')
  }

  async function handleCreateOnlineOrder(): Promise<PendingOrder | null> {
    if (!customer.email) { toast('error', 'Informe seu e-mail para receber a confirmação do pagamento'); return null }
    if (data?.requiresShipping && fulfillmentMethod === 'shipping' && !shipping) {
      toast('error', 'Volte e calcule o frete'); return null
    }
    if (data?.requiresShipping && fulfillmentMethod === 'pickup' && !pickupChoice) {
      toast('error', 'Escolha como retirar o pedido'); return null
    }
    try {
      const res = await fetch(`/api/loja/checkout-link/${token}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer,
          fulfillmentMethod: data?.requiresShipping ? (fulfillmentMethod ?? 'shipping') : 'shipping',
          pickupChoice,
          shippingService: fulfillmentMethod === 'shipping' ? (shipping?.service ?? null) : null,
          shippingCep: customer.cep ? customer.cep.replace(/\D/g, '') : null,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? 'Erro ao criar o pedido. Tente novamente.')
      return { orderId: json.orderId, orderNumber: json.orderNumber, checkoutRef: json.checkoutRef, total: json.total }
    } catch (err: any) {
      toast('error', err.message)
      return null
    }
  }

  async function handleFinalizeWhatsapp() {
    // Checkout por link é pensado para pagamento online direto — sem
    // opção de "Finalizar pelo WhatsApp" aqui (ela já existe na loja normal).
  }

  function handlePaid(checkoutRef: string) {
    toast('success', 'Pagamento confirmado!')
    if (data?.slug) router.push(`/loja/${data.slug}/pedido/${checkoutRef}`)
  }

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">Carregando…</div>
  }
  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-2 p-6 text-center">
        <AlertTriangle size={32} className="text-red-500" />
        <p className="text-sm text-stone-600 dark:text-stone-300">{(error as Error)?.message || 'Link não encontrado'}</p>
      </div>
    )
  }

  return (
    <StoreThemeRoot palettes={palettes}>
      <div className="min-h-screen bg-[var(--store-bg)] text-[var(--store-text)]">
        <div className="max-w-2xl mx-auto px-4 py-6">
          {step !== 'cadastro' && (
            <button
              type="button"
              onClick={() => setStep(s => (s === 'pagamento' ? (data.requiresShipping ? 'entrega' : 'cadastro') : 'cadastro'))}
              className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-[var(--store-primary)] mb-4"
            >
              <ArrowLeft size={15} /> Voltar
            </button>
          )}

          <h1 className="text-lg font-bold mb-1" style={{ color: 'var(--store-text)' }}>Finalizar compra</h1>
          {data.storeName && <p className="text-sm text-text-muted mb-4">{data.storeName}</p>}

          <div className="card p-4 mb-4 space-y-1.5">
            {data.items.map(i => (
              <div key={`${i.productId}:${i.variantId ?? ''}`} className="flex justify-between text-sm">
                <span style={{ color: 'var(--store-text-secondary)' }}>
                  {i.quantity}x {i.name}{i.variantLabel ? ` (${i.variantLabel})` : ''}
                </span>
                <span style={{ color: 'var(--store-text)' }}>{formatCurrency(i.subtotal)}</span>
              </div>
            ))}
            <div className="flex justify-between text-sm font-bold pt-1.5 border-t" style={{ borderColor: 'var(--store-border)' }}>
              <span>Subtotal</span><span>{formatCurrency(data.total)}</span>
            </div>
          </div>

          {step === 'cadastro' && (
            <StepCadastro slug={data.slug} customer={customer} onChange={patchCustomer} onNext={goToPagamento} requiresAddress={data.requiresShipping} />
          )}

          {step === 'entrega' && (
            <StepEntrega
              customer={customer}
              onChangeCustomer={patchCustomer}
              fulfillmentMethod={fulfillmentMethod}
              pickupChoice={pickupChoice}
              onSetFulfillment={onSetFulfillment}
              shipping={shipping}
              shippingOptions={shippingOptions}
              calculating={calculatingShipping}
              onCalcShipping={calcShipping}
              onSelectShipping={setShipping}
              storeAddress={{ address: null, city: null, state: null }}
              onNext={() => setStep('pagamento')}
            />
          )}

          {step === 'pagamento' && (
            <StepPagamento
              slug={data.slug}
              customerEmail={customer.email}
              subtotal={data.total}
              shippingPrice={shippingPrice}
              deliverySummary={
                !data.requiresShipping
                  ? 'Entrega digital — arquivos liberados automaticamente após o pagamento'
                  : fulfillmentMethod === 'pickup'
                    ? `Retirada no local — Grátis`
                    : shipping
                      ? `${shipping.carrier ? `${shipping.carrier} · ` : ''}${shipping.service} · ${shipping.days} dia(s)`
                      : ''
              }
              onlinePayment={storeSettings as OnlinePaymentInfo | undefined}
              loadingOnlinePayment={false}
              storeWhatsapp={null}
              onCreateOnlineOrder={handleCreateOnlineOrder}
              onFinalizeWhatsapp={handleFinalizeWhatsapp}
              onPaid={handlePaid}
            />
          )}
        </div>
      </div>
    </StoreThemeRoot>
  )
}
