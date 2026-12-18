import { recalcOrderPaymentStatus, recalcCustomerTotalPurchases } from '@/lib/orders/recalc'

/**
 * Motor de baixa automática de Pix via Open Finance — Parte 3, item 3.
 * CONSTRUÍDO e DESLIGADO por padrão: só roda quando a empresa tiver
 * `openfinance_enabled = true` em company_billing_integrations.
 *
 * É REGRA, não IA: nunca usa LLM para decidir uma baixa. A única decisão
 * automática permitida é "casou com segurança" — mesmo valor + pagador
 * compatível com o nome da cliente + cobrança gerada antes do pagamento.
 * Qualquer outro caso (sem candidato, ou mais de um) vai pra fila
 * "pagamentos não identificados" pra dona resolver com 1 toque — nunca
 * baixa por chute.
 *
 * Reaproveita o MESMO caminho do "Registrar Recebimento" manual:
 * register_order_payment (RPC) + recalcOrderPaymentStatus +
 * recalcCustomerTotalPurchases (lib/orders/recalc.ts) — nenhuma lógica de
 * negócio nova, só a decisão de QUAL pedido/cobrança bater.
 */

type AnySupabaseClient = any

function normalizeName(s: string | null | undefined): string {
  return (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Compatibilidade de nome do pagador com o nome da cliente — regra, sem IA. */
export function payerMatchesCustomer(payerNameRaw: string | null | undefined, customerName: string | null | undefined): boolean {
  const payer = normalizeName(payerNameRaw)
  const customer = normalizeName(customerName)
  if (!payer || !customer) return false

  const payerTokens = new Set(payer.split(' ').filter(t => t.length >= 3))
  const customerTokens = customer.split(' ').filter(t => t.length >= 3)
  if (customerTokens.length === 0) return false

  const overlap = customerTokens.filter(t => payerTokens.has(t)).length

  if (customerTokens.length === 1) return overlap === 1
  // Exige pelo menos 2 tokens batendo (ex.: primeiro + último nome), nunca
  // só o primeiro nome isolado (comum demais pra ser seguro sozinho).
  return overlap >= 2
}

export interface PixTransaction {
  companyId: string
  providerTransactionId: string
  amount: number
  paidAt: string // ISO
  payerName: string | null
  description: string | null
}

export type ReconcileResult =
  | { outcome: 'already_processed' }
  | { outcome: 'auto_matched'; orderId: string; chargeId: string }
  | { outcome: 'queued_unmatched'; unmatchedId: string; candidateCount: number }

export async function reconcilePixPayment(
  supabase: AnySupabaseClient,
  tx: PixTransaction
): Promise<ReconcileResult> {
  // Idempotência: mesmo evento reenviado pelo provedor nunca processa duas vezes.
  const checkoutRef = `openfinance:${tx.providerTransactionId}`
  const { data: already } = await supabase
    .from('payment_history')
    .select('id')
    .eq('catalog_checkout_ref', checkoutRef)
    .maybeSingle()
  if (already) return { outcome: 'already_processed' }

  const { data: existingQueue } = await supabase
    .from('unmatched_payments')
    .select('id')
    .eq('company_id', tx.companyId)
    .eq('provider', 'open_finance')
    .eq('provider_transaction_id', tx.providerTransactionId)
    .maybeSingle()
  if (existingQueue) return { outcome: 'already_processed' }

  // Cobranças ativas da empresa, geradas antes do pagamento, com o mesmo valor.
  const { data: charges } = await supabase
    .from('order_charges')
    .select('id, order_id, amount, created_at, customer_id, customers(name)')
    .eq('company_id', tx.companyId)
    .eq('status', 'ativa')
    .lte('created_at', tx.paidAt)
    .gte('amount', tx.amount - 0.01)
    .lte('amount', tx.amount + 0.01)

  const candidates = (charges ?? []).filter((c: any) => payerMatchesCustomer(tx.payerName, c.customers?.name))

  // Confere se o pedido de cada candidata ainda está em aberto (saldo real).
  const openCandidates: any[] = []
  for (const c of candidates) {
    const { data: order } = await supabase.from('orders').select('id, company_id, customer_id, total, order_number, service_name, paid_at').eq('id', c.order_id).maybeSingle()
    if (!order) continue
    const { data: paymentsRaw } = await supabase.from('payment_history').select('amount').eq('order_id', order.id).eq('company_id', tx.companyId)
    const received = (paymentsRaw ?? []).reduce((s: number, p: any) => s + Number(p.amount), 0)
    const balance = Math.round((Number(order.total) - received) * 100) / 100
    if (balance > 0.009) openCandidates.push({ charge: c, order })
  }

  if (openCandidates.length !== 1) {
    const { data: queued, error } = await supabase
      .from('unmatched_payments')
      .insert({
        company_id: tx.companyId,
        provider: 'open_finance',
        provider_transaction_id: tx.providerTransactionId,
        amount: tx.amount,
        paid_at: tx.paidAt,
        payer_name_raw: tx.payerName,
        description_raw: tx.description,
        candidate_order_ids: openCandidates.map(c => c.order.id),
        status: 'pendente',
      })
      .select('id')
      .single()
    if (error) throw error
    return { outcome: 'queued_unmatched', unmatchedId: queued.id, candidateCount: openCandidates.length }
  }

  const { charge, order } = openCandidates[0]

  const { error: rpcError } = await supabase.rpc('register_order_payment', {
    p_order_id: order.id,
    p_company_id: tx.companyId,
    p_customer_id: order.customer_id,
    p_amount: tx.amount,
    p_payment_date: tx.paidAt.slice(0, 10),
    p_payment_method: 'pix',
    p_observation: 'Baixa automática via Open Finance (Pix identificado no extrato).',
    p_percentage: null,
    p_order_number: order.order_number ?? '',
    p_service_name: order.service_name ?? null,
    p_client_name: charge.customers?.name ?? null,
    p_created_by: null,
    p_catalog_checkout_ref: checkoutRef,
  })
  if (rpcError) {
    if (rpcError.code === '23505') return { outcome: 'already_processed' }
    throw rpcError
  }

  await recalcOrderPaymentStatus(supabase, order.id, tx.companyId, Number(order.total), order.paid_at)
  if (order.customer_id) {
    await recalcCustomerTotalPurchases(supabase, order.customer_id, tx.companyId)
  }

  return { outcome: 'auto_matched', orderId: order.id, chargeId: charge.id }
}
