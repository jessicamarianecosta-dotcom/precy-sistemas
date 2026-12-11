import { NextResponse, NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireOwnerPro, errorStatus, errorMessages } from '@/lib/team/server'

/**
 * PATCH /api/equipe/membros/[id] — ativa/desativa ou troca o perfil de um
 * colaborador. Sempre dono apenas: "Nenhum colaborador poderá alterar
 * suas próprias permissões ou conceder privilégios superiores" — a forma
 * mais simples e segura de garantir isso é nunca deixar um colaborador
 * chamar esta rota, nem para si mesmo.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const body = await request.json().catch(() => ({}))
  const update: Record<string, any> = { updated_at: new Date().toISOString() }

  if (body.status) {
    if (!['active', 'disabled'].includes(body.status)) {
      return NextResponse.json({ error: 'Status inválido' }, { status: 400 })
    }
    update.status = body.status
    update.disabled_at = body.status === 'disabled' ? new Date().toISOString() : null
  }

  if (body.role_id) {
    const { data: role } = await (supabaseAdmin as any).from('company_roles')
      .select('id, is_owner').eq('id', body.role_id).eq('company_id', ctx.companyId).maybeSingle()
    if (!role) return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 })
    if (role.is_owner) return NextResponse.json({ error: 'Não é possível atribuir o perfil de Proprietário' }, { status: 400 })
    update.role_id = body.role_id
  }

  const { data: member } = await (supabaseAdmin as any).from('company_members')
    .select('id').eq('id', id).eq('company_id', ctx.companyId).maybeSingle()
  if (!member) return NextResponse.json({ error: 'Colaborador não encontrado' }, { status: 404 })

  const { error } = await (supabaseAdmin as any).from('company_members').update(update).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}

/** DELETE /api/equipe/membros/[id] — remove definitivamente o colaborador. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const { data: member } = await (supabaseAdmin as any).from('company_members')
    .select('id').eq('id', id).eq('company_id', ctx.companyId).maybeSingle()
  if (!member) return NextResponse.json({ error: 'Colaborador não encontrado' }, { status: 404 })

  const { error } = await (supabaseAdmin as any).from('company_members').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
