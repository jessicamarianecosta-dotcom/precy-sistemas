import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'
import { hasDigitalArtApprovalBeta } from '@/lib/orders/digitalArtApproval'

async function owner() {
  const auth = createServerComponentClient({ cookies })
  const { data: { user } } = await auth.auth.getUser()
  if (!user || !hasDigitalArtApprovalBeta(user.email)) return { user: null, companyId: null }
  return { user, companyId: await resolveCompanyIdForUser(user.id) }
}

/**
 * Sino global de "aprovação digital de arte": diferente dos alertas
 * financeiros (calculados na hora, somem sozinhos), isto é uma
 * caixa de entrada de verdade — cada resposta do cliente (aprovou ou
 * pediu alteração) vira uma notificação persistente em
 * order_art_approval_notifications, com read_at para marcar "já vi".
 * Sem isto, a única forma de saber que o cliente respondeu era abrir
 * pedido por pedido — por isso o pedido virava "parece que não
 * aprovou ainda" mesmo depois de respondido.
 */
export async function GET() {
  try {
    const { user, companyId } = await owner()
    if (!user || !companyId) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
    const db = supabaseAdmin as any

    const { data: notifications, error } = await db
      .from('order_art_approval_notifications')
      .select('id,title,message,notification_type,read_at,created_at,link_id,artwork_id')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw error

    const linkIds = [...new Set((notifications ?? []).map((n: any) => n.link_id))]
    const { data: links } = linkIds.length
      ? await db.from('order_art_approval_links').select('id,order_id').in('id', linkIds)
      : { data: [] }
    const orderIdByLink = new Map<string, string>((links ?? []).map((l: any) => [l.id, l.order_id]))

    const orderIds = [...new Set([...orderIdByLink.values()])]
    const { data: orders } = orderIds.length
      ? await db.from('orders').select('id,order_number,customers(name)').in('id', orderIds)
      : { data: [] }
    const orderById = new Map<string, any>((orders ?? []).map((o: any) => [o.id, o]))

    const result = (notifications ?? []).map((n: any) => {
      const orderId = orderIdByLink.get(n.link_id) ?? null
      const order = orderId ? orderById.get(orderId) : null
      return {
        id: n.id,
        title: n.title,
        message: n.message,
        notificationType: n.notification_type,
        readAt: n.read_at,
        createdAt: n.created_at,
        orderId,
        orderNumber: order?.order_number ?? null,
        customerName: order?.customers?.name ?? null,
      }
    })

    return NextResponse.json({ notifications: result })
  } catch (e) { console.error('[art approval notifications:get]', e); return NextResponse.json({ error: 'Não foi possível carregar as notificações.' }, { status: 500 }) }
}

/** Marca uma ou mais notificações (ou todas as não lidas) como lidas. */
export async function PATCH(req: Request) {
  try {
    const { user, companyId } = await owner()
    if (!user || !companyId) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
    const db = supabaseAdmin as any
    const body = await req.json().catch(() => ({}))

    if (body.all === true) {
      const { error } = await db
        .from('order_art_approval_notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('company_id', companyId)
        .is('read_at', null)
      if (error) throw error
      return NextResponse.json({ ok: true })
    }

    const ids = Array.isArray(body.ids) ? body.ids.filter((id: unknown) => typeof id === 'string') : []
    if (!ids.length) return NextResponse.json({ error: 'Nenhuma notificação informada.' }, { status: 400 })
    const { error } = await db
      .from('order_art_approval_notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('company_id', companyId)
      .in('id', ids)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (e) { console.error('[art approval notifications:patch]', e); return NextResponse.json({ error: 'Não foi possível atualizar as notificações.' }, { status: 500 }) }
}
