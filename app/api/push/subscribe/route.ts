import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'

async function requireUser() {
  const auth = createServerComponentClient({ cookies })
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return null
  return user
}

/** Salva a inscrição de Web Push deste dispositivo (celular, desktop, etc). */
export async function POST(req: Request) {
  try {
    const user = await requireUser()
    if (!user) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
    const companyId = await resolveCompanyIdForUser(user.id)
    if (!companyId) return NextResponse.json({ error: 'Empresa não encontrada.' }, { status: 400 })

    const body = await req.json().catch(() => null)
    const endpoint = body?.endpoint
    const p256dh   = body?.keys?.p256dh
    const authKey  = body?.keys?.auth
    if (!endpoint || !p256dh || !authKey) return NextResponse.json({ error: 'Inscrição inválida.' }, { status: 400 })

    const db = supabaseAdmin as any
    const { error } = await db.from('push_subscriptions').upsert({
      company_id: companyId,
      user_id: user.id,
      endpoint,
      p256dh,
      auth: authKey,
      user_agent: req.headers.get('user-agent') ?? null,
    }, { onConflict: 'endpoint' })
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (e) { console.error('[push subscribe]', e); return NextResponse.json({ error: 'Não foi possível salvar a inscrição.' }, { status: 500 }) }
}

/** Remove a inscrição deste dispositivo (ex.: ela desativou o aviso). */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser()
    if (!user) return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 })
    const body = await req.json().catch(() => null)
    const endpoint = body?.endpoint
    if (!endpoint) return NextResponse.json({ error: 'Endpoint ausente.' }, { status: 400 })
    const db = supabaseAdmin as any
    const { error } = await db.from('push_subscriptions').delete().eq('endpoint', endpoint)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (e) { console.error('[push unsubscribe]', e); return NextResponse.json({ error: 'Não foi possível remover a inscrição.' }, { status: 500 }) }
}
