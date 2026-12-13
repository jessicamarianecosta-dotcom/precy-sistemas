import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { verifyCustomerAccount, customerAccountCookieName } from '@/lib/catalog/customerAccountCookie'

/**
 * PATCH /api/loja/conta/perfil
 * body: { slug, name, email, address, city, state }
 *
 * Atualiza os dados cadastrais do próprio cliente autenticado (nunca o
 * telefone — é a chave de login) — mesmo registro usado pelo painel
 * administrativo (tabela `customers`), então a alteração aparece lá também.
 */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null)
  const slug = String(body?.slug ?? '')
  if (!slug) return NextResponse.json({ error: 'slug é obrigatório' }, { status: 400 })

  const cookieStore = await cookies()
  const token = cookieStore.get(customerAccountCookieName(slug))?.value
  const session = token ? verifyCustomerAccount(token, slug) : null
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const name = String(body?.name ?? '').trim()
  if (!name) return NextResponse.json({ error: 'Nome é obrigatório' }, { status: 400 })

  const { error } = await (supabaseAdmin.from('customers') as any)
    .update({
      name,
      email: String(body?.email ?? '').trim() || null,
      address: String(body?.address ?? '').trim() || null,
      city: String(body?.city ?? '').trim() || null,
      state: String(body?.state ?? '').trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', session.customerId)
    .eq('company_id', session.companyId)

  if (error) return NextResponse.json({ error: 'Erro ao salvar seus dados' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
