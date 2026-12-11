import { NextResponse, NextRequest } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { requireTeamContext, errorStatus, errorMessages } from '@/lib/team/server'

const PAGE_SIZE = 50

/**
 * GET /api/equipe/atividades — histórico de auditoria com filtros, só
 * para quem tem permissão de visualizar o módulo 'equipe' (dono sempre).
 * Os dados em si vêm só de public.activity_log, alimentada por triggers
 * de banco — nunca escrita pelo frontend (ver migration 122).
 */
export async function GET(request: NextRequest) {
  const ctx = await requireTeamContext()
  if ('error' in ctx) return NextResponse.json({ error: errorMessages[ctx.error] }, { status: errorStatus(ctx.error) })

  if (!ctx.isOwner) {
    const { data: canView } = await (supabaseAdmin as any)
      .rpc('member_can_for_user', { p_user_id: ctx.userId, p_company_id: ctx.companyId, p_module: 'equipe', p_action: 'view' })
    if (!canView) return NextResponse.json({ error: 'Sem permissão para ver o histórico' }, { status: 403 })
  }

  const url      = new URL(request.url)
  const userId   = url.searchParams.get('userId')
  const module_  = url.searchParams.get('module')
  const action   = url.searchParams.get('action')
  const from     = url.searchParams.get('from')
  const to       = url.searchParams.get('to')
  const q        = url.searchParams.get('q')
  const page     = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1)

  let query = (supabaseAdmin as any).from('activity_log')
    .select('id, user_id, user_name, module, action, record_id, record_label, old_value, new_value, created_at', { count: 'exact' })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false })

  if (userId)  query = query.eq('user_id', userId)
  if (module_) query = query.eq('module', module_)
  if (action)  query = query.eq('action', action)
  if (from)    query = query.gte('created_at', from)
  if (to)      query = query.lte('created_at', to)
  if (q) {
    // Sanitiza antes de interpolar no filtro .or() do PostgREST: vírgula e
    // parênteses têm significado especial na sintaxe do filtro e um `q`
    // malicioso poderia injetar condições extras.
    const safeQ = q.replace(/[,()%]/g, '').trim().slice(0, 80)
    if (safeQ) query = query.or(`record_label.ilike.%${safeQ}%,user_name.ilike.%${safeQ}%`)
  }

  const start = (page - 1) * PAGE_SIZE
  const { data, error, count } = await query.range(start, start + PAGE_SIZE - 1)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ events: data ?? [], total: count ?? 0, page, pageSize: PAGE_SIZE })
}
