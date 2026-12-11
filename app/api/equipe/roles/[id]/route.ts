import { NextResponse, NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireOwnerPro, errorStatus, errorMessages } from '@/lib/team/server'
import { TEAM_MODULES, TEAM_SCOPES, type TeamModule } from '@/lib/team/constants'

/**
 * PATCH /api/equipe/roles/[id] — renomeia o perfil e/ou atualiza a matriz
 * de permissões por módulo. Sempre dono apenas. O perfil de Proprietário
 * nunca é editável por aqui — permanece sempre com acesso total, para que
 * nenhum erro de configuração consiga tirar o próprio dono do controle da
 * empresa.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const { data: role } = await (supabaseAdmin as any).from('company_roles')
    .select('id, is_owner').eq('id', id).eq('company_id', ctx.companyId).maybeSingle()
  if (!role) return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 })
  if (role.is_owner) return NextResponse.json({ error: 'O perfil de Proprietário não pode ser editado' }, { status: 400 })

  const body = await request.json().catch(() => ({}))

  if (typeof body.name === 'string' && body.name.trim().length >= 2) {
    const { error } = await (supabaseAdmin as any).from('company_roles')
      .update({ name: body.name.trim(), updated_at: new Date().toISOString() }).eq('id', id)
    if (error) {
      const msg = error.code === '23505' ? 'Já existe um perfil com esse nome' : error.message
      return NextResponse.json({ error: msg }, { status: error.code === '23505' ? 409 : 500 })
    }
  }

  if (Array.isArray(body.permissions)) {
    for (const p of body.permissions) {
      if (!TEAM_MODULES.includes(p.module as TeamModule)) continue
      const scope = TEAM_SCOPES.includes(p.scope) ? p.scope : 'all'
      const { error } = await (supabaseAdmin as any).from('role_permissions')
        .update({
          can_view:   !!p.can_view,
          can_create: !!p.can_create,
          can_edit:   !!p.can_edit,
          can_delete: !!p.can_delete,
          scope,
          updated_at: new Date().toISOString(),
        })
        .eq('role_id', id).eq('module', p.module)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    }
  }

  return NextResponse.json({ ok: true })
}

/** DELETE /api/equipe/roles/[id] — remove um perfil customizado (sem colaboradores vinculados, nunca o de sistema). */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const { data: role } = await (supabaseAdmin as any).from('company_roles')
    .select('id, is_owner, is_system').eq('id', id).eq('company_id', ctx.companyId).maybeSingle()
  if (!role) return NextResponse.json({ error: 'Perfil não encontrado' }, { status: 404 })
  if (role.is_owner) return NextResponse.json({ error: 'O perfil de Proprietário não pode ser removido' }, { status: 400 })

  const { count } = await (supabaseAdmin as any).from('company_members')
    .select('id', { count: 'exact', head: true }).eq('role_id', id).neq('status', 'revoked')
  if ((count ?? 0) > 0) {
    return NextResponse.json({ error: 'Existem colaboradores com este perfil — mude o perfil deles antes de remover' }, { status: 409 })
  }

  const { error } = await (supabaseAdmin as any).from('company_roles').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
