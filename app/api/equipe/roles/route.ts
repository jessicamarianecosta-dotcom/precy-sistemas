import { NextResponse, NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireTeamContext, requireOwnerPro, errorStatus, errorMessages } from '@/lib/team/server'
import { TEAM_MODULES } from '@/lib/team/constants'

/** GET /api/equipe/roles — perfis + permissões da empresa (dono e membros com acesso ao módulo Equipe). */
export async function GET() {
  const ctx = await requireTeamContext()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  if (!ctx.isOwner) {
    const { data: canView } = await (supabaseAdmin as any)
      .rpc('member_can_for_user', { p_user_id: ctx.userId, p_company_id: ctx.companyId, p_module: 'equipe', p_action: 'view' })
    if (!canView) return NextResponse.json({ error: 'Sem permissão para ver perfis' }, { status: 403 })
  }

  const { data: roles, error } = await (supabaseAdmin as any).from('company_roles')
    .select('id, name, is_owner, is_system, role_permissions(module, can_view, can_create, can_edit, can_delete, scope)')
    .eq('company_id', ctx.companyId)
    .order('is_owner', { ascending: false })
    .order('created_at', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const result = (roles ?? []).map((r: any) => ({
    id: r.id, name: r.name, is_owner: r.is_owner, is_system: r.is_system,
    permissions: r.role_permissions ?? [],
  }))

  return NextResponse.json({ roles: result })
}

/** POST /api/equipe/roles — cria um perfil customizado (dono apenas, Precy Pro). */
export async function POST(request: NextRequest) {
  const ctx = await requireOwnerPro()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  const body = await request.json().catch(() => ({}))
  const name = String(body?.name ?? '').trim()
  if (!name || name.length < 2) return NextResponse.json({ error: 'Nome do perfil inválido' }, { status: 400 })

  const { data: role, error } = await (supabaseAdmin as any).from('company_roles')
    .insert([{ company_id: ctx.companyId, name, is_owner: false, is_system: false }])
    .select('id').single()

  if (error) {
    const msg = error.code === '23505' ? 'Já existe um perfil com esse nome' : error.message
    return NextResponse.json({ error: msg }, { status: error.code === '23505' ? 409 : 500 })
  }

  const rows = TEAM_MODULES.map(module => ({
    role_id: role.id, module, can_view: false, can_create: false, can_edit: false, can_delete: false, scope: 'all',
  }))
  const { error: permErr } = await (supabaseAdmin as any).from('role_permissions').insert(rows)
  if (permErr) return NextResponse.json({ error: permErr.message }, { status: 500 })

  return NextResponse.json({ ok: true, roleId: role.id })
}
