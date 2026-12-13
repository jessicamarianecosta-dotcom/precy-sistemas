import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { customerAccountCookieName } from '@/lib/catalog/customerAccountCookie'

/** POST /api/loja/conta/logout — body: { slug } */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  const slug = String(body?.slug ?? '')
  if (!slug) return NextResponse.json({ error: 'slug é obrigatório' }, { status: 400 })

  const cookieStore = await cookies()
  cookieStore.delete(customerAccountCookieName(slug))
  return NextResponse.json({ ok: true })
}
