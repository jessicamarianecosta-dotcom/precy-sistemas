import { NextResponse } from 'next/server'
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { resolveCompanyIdForUser } from '@/lib/supabase/pgHelpers'
import { computeChargeDisplay } from '@/lib/orders/charges'
import { triggerChargeWhatsappAutoSend } from '@/lib/billing/whatsappAutoSend'

/**
 * GET  /api/pedidos/[id]/cobrancas  — lista cobranças do pedido (mais recente primeiro).
 * POST /api/pedidos/[id]/cobrancas  — cria uma cobrança para o saldo em aberto do pedido.
 *
 * Reaproveita (nunca duplica): quem cria/atualiza a cobrança de fato é a
 * função SQL generate_order_charge (migration 125) — mesmo gerador usado
 * pela bolha da Lumi ao gerar cobrança por comando de voz/texto, pra não
 * ter duas implementações da mesma regra. Se já existir uma cobrança
 * "ativa" para este pedido, ela é atualizada (valor/vencimento/observações)
 * e reaproveitada — mesmo link e mesmo PDF público de antes — em vez de
 * criar uma nova linha.
 */

async function requireCompany() {
  const serverClient = createServerComponentClient({ cookies })
  const { data: { user } } = await serverClient.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Não autenticado' }, { status: 401 }) }

  const companyId = await resolveCompanyIdForUser(user.id)
  if (!companyId) return { error: NextResponse.json({ error: 'Empresa não encontrada para este usuário' }, { status: 404 }) }

  return { userId: user.id, companyId }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const orderId = (await params).id
  const auth = await requireCompany()
  if ('error' in auth) return auth.error

  const db = supabaseAdmin as any
  const { data: charges, error } = await db
    .from('order_charges')
    .select('*')
    .eq('order_id', orderId)
    .eq('company_id', auth.companyId)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ charges: charges ?? [] })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const orderId = (await params).id
  const auth = await requireCompany()
  if ('error' in auth) return auth.error
  const { companyId, userId } = auth

  let body: { amount?: number; due_date?: string; notes?: string | null }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição inválido' }, { status: 400 })
  }

  const amount = Number(body.amount)
  const dueDate = String(body.due_date ?? '').trim()
  const notes = body.notes ? String(body.notes).trim().slice(0, 1000) : null

  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'Informe um valor válido para a cobrança.' }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return NextResponse.json({ error: 'Informe uma data de vencimento válida.' }, { status: 400 })
  }

  const db = supabaseAdmin as any

  const { data: order, error: orderError } = await db
    .from('orders')
    .select('id, company_id, customer_id, order_number, service_name, total, status, paid_at, customers(name, phone)')
    .eq('id', orderId)
    .eq('company_id', companyId)
    .maybeSingle()

  if (orderError || !order) {
    return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404 })
  }

  const { data: paymentsRaw } = await db
    .from('payment_history')
    .select('amount')
    .eq('order_id', orderId)
    .eq('company_id', companyId)
  const received = (paymentsRaw ?? []).reduce((s: number, p: any) => s + Number(p.amount), 0)

  const { data: charge, error: rpcError } = await db.rpc('generate_order_charge', {
    p_order_id: orderId,
    p_company_id: companyId,
    p_amount: amount,
    p_due_date: dueDate,
    p_notes: notes,
    p_created_by: userId,
  })
  if (rpcError) return NextResponse.json({ error: rpcError.message }, { status: 400 })

  const display = computeChargeDisplay({
    chargeAmount: Number(charge.amount),
    chargeStatus: charge.status,
    dueDate: charge.due_date,
    orderTotal: Number(order.total),
    orderReceived: received,
    orderStatus: order.status,
  })

  // Melhor esforço, nunca derruba a resposta: envio automático pela API
  // oficial do WhatsApp só dispara se a empresa tiver ligado essa
  // integração em Configurações (desligada por padrão — ver migration 125).
  triggerChargeWhatsappAutoSend({
    companyId,
    chargeId: charge.id,
    customerName: order.customers?.name ?? null,
    customerPhone: order.customers?.phone ?? null,
    orderNumber: order.order_number ?? null,
    amountDue: Number(charge.amount),
    dueDate: charge.due_date,
    publicUrl: `/loja/cobranca/${charge.public_token}`,
  }).catch(() => {})

  return NextResponse.json({
    charge,
    display,
    public_url: `/loja/cobranca/${charge.public_token}`,
    customer: { name: order.customers?.name ?? null, phone: order.customers?.phone ?? null },
  })
}
