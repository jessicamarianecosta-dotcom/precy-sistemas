import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireTeamContext, errorStatus, errorMessages } from '@/lib/team/server'
import { TEAM_MODULES } from '@/lib/team/constants'

/**
 * GET /api/equipe/me — minhas permissões efetivas nesta empresa. Base de
 * tudo que a UI usa para mostrar/esconder botões (o backend, via RLS,
 * nunca depende disto — é só conveniência visual).
 */
export async function GET() {
  const ctx = await requireTeamContext()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  if (ctx.isOwner) {
    return NextResponse.json({
      isOwner: true, isPro: ctx.isPro, companyId: ctx.companyId, roleName: 'Proprietário',
      permissions: TEAM_MODULES.map(module => ({ module, can_view: true, can_create: true, can_edit: true, can_delete: true, scope: 'all' })),
    })
  }

  const { data: member } = await (supabaseAdmin as any).from('company_members')
    .select('id, role_id, company_roles(name)')
    .eq('company_id', ctx.companyId).eq('user_id', ctx.userId).eq('status', 'active').maybeSingle()

  if (!member) return NextResponse.json({ error: errorMessages.not_member }, { status: 403 })

  const { data: perms } = await (supabaseAdmin as any).from('role_permissions')
    .select('module, can_view, can_create, can_edit, can_delete, scope')
    .eq('role_id', member.role_id)

  return NextResponse.json({
    isOwner: false, isPro: ctx.isPro, companyId: ctx.companyId,
    roleName: member.company_roles?.name ?? 'Colaborador',
    permissions: perms ?? [],
  })
}
