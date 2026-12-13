'use client'

import { useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createClient } from '@/lib/supabase/client'
import { useCart } from '@/lib/catalog/useCart'
import { useProductFavorites } from '@/lib/catalog/useProductFavorites'
import { useToast } from '@/components/ui/Toaster'
import { formatCurrency } from '@/lib/utils/format'
import { StoreThemeRoot } from '@/components/catalog/storefront/StoreThemeRoot'
import { StoreHeader } from '@/components/catalog/storefront/StoreHeader'
import { resolvePalettes } from '@/lib/catalog/theme/palette'
import { Loader2, Package, User, CheckCircle2, Circle, XCircle, LogOut, ChevronDown } from 'lucide-react'
import Link from 'next/link'

interface OrderItem { name: string; variantLabel: string | null; quantity: number; unitPrice: number; subtotal: number }
interface TimelineStep { key: string; label: string; done: boolean; current: boolean }
interface Order {
  id: string; orderNumber: string; status: string; paymentStatus: string
  subtotal: number; deliveryFee: number; total: number; createdAt: string
  shippingService: string | null; shippingDays: number | null; trackingCode: string | null
  fulfillmentMethod: string | null; deliveryCity: string | null; deliveryState: string | null
  checkoutRef: string | null; items: OrderItem[]; timeline: TimelineStep[]
}
interface CustomerProfile { name: string; phone: string; email: string; cpfCnpj: string; address: string; city: string; state: string }
interface MeResponse { customer: CustomerProfile; orders: Order[] }

export default function MinhaContaPage() {
  const { slug } = useParams<{ slug: string }>()
  const { toast } = useToast()
  const qc = useQueryClient()
  const supabase = createClient()
  const { items } = useCart(slug)
  const { favoriteIds } = useProductFavorites(slug)
  const cartCount = items.reduce((s, i) => s + i.quantity, 0)

  const { data: storeSettings } = useQuery({
    queryKey: ['loja-conta-settings', slug],
    queryFn: async () => {
      const { data } = await (supabase.from('catalog_settings') as any)
        .select('logo_url, theme_color, theme_palette, companies(name)').eq('slug', slug).maybeSingle()
      return data ?? null
    },
  })
  const storeName = storeSettings?.companies?.name ?? slug
  const palettes = resolvePalettes(storeSettings ?? { theme_color: '#8B6C4F', theme_palette: null })

  const { data: me, isLoading, error } = useQuery<MeResponse>({
    queryKey: ['loja-conta-me', slug],
    queryFn: async () => {
      const res = await fetch(`/api/loja/conta/me?slug=${encodeURIComponent(slug)}`)
      if (res.status === 401) throw new Error('401')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Erro ao carregar')
      return data
    },
    retry: false,
  })

  const notAuthenticated = (error as Error)?.message === '401'

  async function handleLogout() {
    await fetch('/api/loja/conta/logout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug }),
    })
    qc.invalidateQueries({ queryKey: ['loja-conta-me', slug] })
  }

  return (
    <StoreThemeRoot palettes={palettes}>
      <div className="min-h-screen bg-[var(--store-bg)] text-[var(--store-text)]">
        <StoreHeader slug={slug} storeName={storeName} logoUrl={storeSettings?.logo_url} cartCount={cartCount} favoriteCount={favoriteIds.length} />
        <div className="max-w-2xl mx-auto px-4 py-6">
          <h1 className="text-lg font-bold mb-4 flex items-center gap-2" style={{ color: 'var(--store-text)' }}>
            <User size={18} /> Minha conta
          </h1>

          {isLoading ? (
            <div className="flex justify-center py-16"><Loader2 size={22} className="animate-spin text-text-muted" /></div>
          ) : notAuthenticated ? (
            <LoginForm slug={slug} onSuccess={() => qc.invalidateQueries({ queryKey: ['loja-conta-me', slug] })} />
          ) : me ? (
            <AccountPanel me={me} slug={slug} onLogout={handleLogout} onProfileSaved={() => { toast('success', 'Dados atualizados!'); qc.invalidateQueries({ queryKey: ['loja-conta-me', slug] }) }} />
          ) : null}
        </div>
      </div>
    </StoreThemeRoot>
  )
}

function LoginForm({ slug, onSuccess }: { slug: string; onSuccess: () => void }) {
  const { toast } = useToast()
  const [phone, setPhone] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await fetch('/api/loja/conta/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, phone }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Erro ao entrar')
      onSuccess()
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit} className="card p-5 space-y-3">
      <p className="text-sm" style={{ color: 'var(--store-text-secondary)' }}>
        Informe o telefone usado nas suas compras para ver seus pedidos e acompanhar a entrega.
      </p>
      <input
        required
        className="input"
        placeholder="Telefone / WhatsApp"
        value={phone}
        onChange={e => setPhone(e.target.value)}
      />
      <button
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold disabled:opacity-50 transition-opacity hover:opacity-90"
        style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}
      >
        {loading && <Loader2 size={15} className="animate-spin" />}
        Entrar
      </button>
    </form>
  )
}

function AccountPanel({ me, slug, onLogout, onProfileSaved }: { me: MeResponse; slug: string; onLogout: () => void; onProfileSaved: () => void }) {
  const [tab, setTab] = useState<'pedidos' | 'dados'>('pedidos')

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-1.5">
          <button
            onClick={() => setTab('pedidos')}
            className="px-3.5 py-1.5 rounded-full text-xs font-semibold"
            style={{ backgroundColor: tab === 'pedidos' ? 'var(--store-primary)' : 'transparent', color: tab === 'pedidos' ? 'var(--store-button-text)' : 'var(--store-text-secondary)', border: '1px solid var(--store-border)' }}
          >
            Meus pedidos
          </button>
          <button
            onClick={() => setTab('dados')}
            className="px-3.5 py-1.5 rounded-full text-xs font-semibold"
            style={{ backgroundColor: tab === 'dados' ? 'var(--store-primary)' : 'transparent', color: tab === 'dados' ? 'var(--store-button-text)' : 'var(--store-text-secondary)', border: '1px solid var(--store-border)' }}
          >
            Dados cadastrais
          </button>
        </div>
        <button onClick={onLogout} className="flex items-center gap-1 text-xs font-medium text-text-muted hover:opacity-70">
          <LogOut size={13} /> Sair
        </button>
      </div>

      {tab === 'pedidos' ? <OrdersList orders={me.orders} slug={slug} /> : <ProfileForm customer={me.customer} slug={slug} onSaved={onProfileSaved} />}
    </div>
  )
}

function OrdersList({ orders, slug }: { orders: Order[]; slug: string }) {
  if (orders.length === 0) {
    return (
      <div className="py-16 text-center text-sm text-text-muted">
        Você ainda não tem pedidos nesta loja.
        <div className="mt-3">
          <Link href={`/loja/${slug}`} className="text-sm font-semibold" style={{ color: 'var(--store-primary)' }}>Ver produtos</Link>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      {orders.map(o => <OrderCard key={o.id} order={o} slug={slug} />)}
    </div>
  )
}

function OrderCard({ order, slug }: { order: Order; slug: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card overflow-hidden">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full p-4 flex items-center justify-between text-left">
        <div>
          <p className="text-sm font-semibold" style={{ color: 'var(--store-text)' }}>Pedido {order.orderNumber}</p>
          <p className="text-xs text-text-muted">{new Date(order.createdAt).toLocaleDateString('pt-BR')} · {formatCurrency(order.total)}</p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={order.status} />
          <ChevronDown size={16} className={`text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
          <div className="space-y-2">
            {order.timeline.map(step => (
              <div key={step.key} className="flex items-center gap-2 text-xs">
                {step.key === 'cancelado' ? (
                  <XCircle size={14} className="text-error shrink-0" />
                ) : step.done ? (
                  <CheckCircle2 size={14} className="shrink-0" style={{ color: 'var(--store-primary)' }} />
                ) : (
                  <Circle size={14} className="text-text-muted shrink-0" />
                )}
                <span className={step.done || step.key === 'cancelado' ? 'font-medium' : 'text-text-muted'} style={step.done ? { color: 'var(--store-text)' } : undefined}>
                  {step.label}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-1">
            {order.items.map((it, i) => (
              <div key={i} className="flex justify-between text-xs" style={{ color: 'var(--store-text-secondary)' }}>
                <span>{it.quantity}x {it.name}{it.variantLabel ? ` (${it.variantLabel})` : ''}</span>
                <span>{formatCurrency(it.subtotal)}</span>
              </div>
            ))}
          </div>

          <div className="text-xs space-y-0.5 pt-2 border-t" style={{ borderColor: 'var(--store-border)', color: 'var(--store-text-secondary)' }}>
            <div className="flex justify-between"><span>Subtotal</span><span>{formatCurrency(order.subtotal)}</span></div>
            <div className="flex justify-between"><span>Frete</span><span>{formatCurrency(order.deliveryFee)}</span></div>
            <div className="flex justify-between font-bold" style={{ color: 'var(--store-text)' }}><span>Total</span><span>{formatCurrency(order.total)}</span></div>
            <p className="pt-1">
              Entrega: {order.fulfillmentMethod === 'pickup' ? 'Retirada no local' : (order.shippingService ?? 'A combinar')}
              {order.trackingCode ? ` · Rastreio: ${order.trackingCode}` : ''}
            </p>
            <p>Pagamento: {order.paymentStatus === 'paid' ? 'Pago' : order.paymentStatus === 'partial' ? 'Parcial' : order.paymentStatus === 'overdue' ? 'Em atraso' : 'Pendente'}</p>
          </div>

          {order.checkoutRef && (
            <Link href={`/loja/${slug}/pedido/${order.checkoutRef}`} className="text-xs font-semibold" style={{ color: 'var(--store-primary)' }}>
              Ver detalhes completos →
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; color: string }> = {
    pending: { label: 'Pendente', color: '#B45309' },
    production: { label: 'Em produção', color: '#1D4ED8' },
    ready: { label: 'Pronto', color: '#047857' },
    delivered: { label: 'Concluído', color: '#15803D' },
    cancelled: { label: 'Cancelado', color: '#B91C1C' },
  }
  const info = map[status] ?? { label: status, color: '#6B7280' }
  return (
    <span className="px-2 py-1 rounded-full text-[10px] font-bold text-white whitespace-nowrap" style={{ backgroundColor: info.color }}>
      {info.label}
    </span>
  )
}

function ProfileForm({ customer, slug, onSaved }: { customer: CustomerProfile; slug: string; onSaved: () => void }) {
  const { toast } = useToast()
  const [form, setForm] = useState(customer)
  const [saving, setSaving] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch('/api/loja/conta/perfil', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, ...form }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Erro ao salvar')
      onSaved()
    } catch (err: any) {
      toast('error', err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="card p-5 space-y-3">
      <div>
        <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>Nome</label>
        <input required className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
      </div>
      <div>
        <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>Telefone</label>
        <input disabled className="input opacity-60" value={form.phone} />
      </div>
      <div>
        <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>E-mail</label>
        <input type="email" className="input" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
      </div>
      <div>
        <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>Endereço</label>
        <input className="input" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>Cidade</label>
          <input className="input" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--store-text)' }}>Estado</label>
          <input className="input" maxLength={2} value={form.state} onChange={e => setForm({ ...form, state: e.target.value.toUpperCase() })} />
        </div>
      </div>
      <button
        type="submit"
        disabled={saving}
        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold disabled:opacity-50 transition-opacity hover:opacity-90"
        style={{ backgroundColor: 'var(--store-primary)', color: 'var(--store-button-text)' }}
      >
        {saving && <Loader2 size={15} className="animate-spin" />}
        Salvar
      </button>
    </form>
  )
}
