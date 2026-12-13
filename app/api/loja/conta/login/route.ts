import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveStoreCompanyId } from '@/lib/catalog/server-auth'
import { signCustomerAccount, customerAccountCookieName } from '@/lib/catalog/customerAccountCookie'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'

/**
 * POST /api/loja/conta/login
 * body: { slug, phone }
 *
 * Entrada na área "Minha conta" — mesma identificação por telefone já usada
 * em /api/loja/cliente-por-telefone para pré-preencher o checkout (nunca
 * cria conta nova, nunca duplica cliente: só reconhece quem já comprou
 * nessa loja). Devolve um cookie assinado (ver customerAccountCookie.ts)
 * em vez de expor o id do cliente pro client.
 */
export async function POST(request: Request) {
  if (!checkRateLimit(`loja-conta-login:${getClientIp(request)}`, 20, 10 * 60 * 1000)) {
    return NextResponse.json({ error: 'Muitas tentativas. Tente novamente em alguns minutos.' }, { status: 429 })
  }

  const body = await request.json().catch(() => null)
  const slug = String(body?.slug ?? '')
  const phone = String(body?.phone ?? '').replace(/\D/g, '')

  if (!slug || phone.length < 10) {
    return NextResponse.json({ error: 'Informe um telefone válido' }, { status: 400 })
  }

  const companyId = await resolveStoreCompanyId(slug)
  if (!companyId) return NextResponse.json({ error: 'Loja não encontrada' }, { status: 404 })

  const { data: customer } = await (supabaseAdmin.from('customers') as any)
    .select('id')
    .eq('company_id', companyId)
    .eq('phone', phone)
    .maybeSingle()

  if (!customer) {
    return NextResponse.json({ error: 'Não encontramos nenhum pedido com esse telefone nesta loja.' }, { status: 404 })
  }

  const token = signCustomerAccount({ customerId: customer.id, companyId, slug })
  const cookieStore = await cookies()
  cookieStore.set(customerAccountCookieName(slug), token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60,
  })

  return NextResponse.json({ ok: true })
}
