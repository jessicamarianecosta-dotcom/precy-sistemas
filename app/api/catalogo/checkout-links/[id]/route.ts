import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireCatalogAccess } from '@/lib/catalog/server-auth'

/**
 * PATCH /api/catalogo/checkout-links/[id]  body: { is_active }
 * Ativa/desativa um link (não apaga — preserva histórico/estatística).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const { id } = await params
  const body = await request.json().catch(() => null)
  if (typeof body?.is_active !== 'boolean') {
    return NextResponse.json({ error: 'is_active é obrigatório' }, { status: 400 })
  }

  const { data, error } = await (supabaseAdmin.from('catalog_checkout_links') as any)
    .update({ is_active: body.is_active })
    .eq('id', id)
    .eq('company_id', auth.companyId)
    .select('id')
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Link não encontrado' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

/**
 * DELETE /api/catalogo/checkout-links/[id]
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCatalogAccess()
  if (!auth.ok) return auth.response

  const { id } = await params
  const { error } = await (supabaseAdmin.from('catalog_checkout_links') as any)
    .delete()
    .eq('id', id)
    .eq('company_id', auth.companyId)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
