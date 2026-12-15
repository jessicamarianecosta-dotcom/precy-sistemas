/**
 * Recebimento com Distribuição Automática por Cliente — camada TS sobre
 * as RPCs register_customer_receipt / reverse_customer_receipt
 * (supabase/migrations/124_customer_receipts.sql).
 *
 * Mesma filosofia de lib/orders/receivables.ts: nada aqui congela um
 * total — saldo de pedido e crédito disponível são sempre recalculados
 * ao vivo a partir de payment_history / customer_credit_movements.
 */

import { fetchOrderReceivables, type OrderReceivable } from '@/lib/orders/receivables'
import { recalcOrderPaymentStatus, recalcCustomerTotalPurchases } from '@/lib/orders/recalc'

type SupabaseClient = any

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export interface CustomerReceipt {
  id: string
  customerId: string
  amount: number
  paymentDate: string
  paymentMethod: string
  observation: string | null
  source: 'recebimento' | 'credito'
  creditGenerated: number
  creditUsed: number
  status: 'ativo' | 'estornado'
  reversedAt: string | null
  createdAt: string
}

export interface CustomerReceiptAllocation {
  orderId: string
  orderNumber: string | null
  amount: number
}

/** Prévia da distribuição FIFO — mesma ordem (parcelas em aberto por vencimento, depois pedidos legados) que a RPC aplica de verdade. Nunca escreve no banco. */
export function previewDistribution(
  receivables: OrderReceivable[],
  amount: number,
): { allocations: CustomerReceiptAllocation[]; applied: number; leftover: number } {
  const open = receivables
    .filter(r => r.status !== 'recebido' && r.status !== 'cancelado' && r.balance > 0)
    .slice()
    .sort((a, b) => (a.dueDate ?? '9999-99-99').localeCompare(b.dueDate ?? '9999-99-99'))

  let remaining = round2(amount)
  const allocations: CustomerReceiptAllocation[] = []
  for (const r of open) {
    if (remaining <= 0) break
    const part = Math.min(r.balance, remaining)
    allocations.push({ orderId: r.orderId, orderNumber: r.orderNumber, amount: round2(part) })
    remaining = round2(remaining - part)
  }
  return { allocations, applied: round2(amount - remaining), leftover: Math.max(0, remaining) }
}

/** Soma do ledger de crédito do cliente (customer_credit_movements) — sempre ao vivo, nunca um campo congelado. */
export async function fetchCustomerCredit(
  supabase: SupabaseClient, companyId: string, customerId: string,
): Promise<number> {
  const { data } = await supabase.from('customer_credit_movements')
    .select('amount')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
  return round2((data ?? []).reduce((s: number, m: any) => s + Number(m.amount), 0))
}

export async function fetchCustomerReceipts(
  supabase: SupabaseClient, companyId: string, customerId: string,
): Promise<CustomerReceipt[]> {
  const { data } = await supabase.from('customer_receipts')
    .select('id, customer_id, amount, payment_date, payment_method, observation, source, credit_generated, credit_used, status, reversed_at, created_at')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
  return (data ?? []).map((r: any) => ({
    id: r.id, customerId: r.customer_id, amount: Number(r.amount), paymentDate: r.payment_date,
    paymentMethod: r.payment_method, observation: r.observation, source: r.source,
    creditGenerated: Number(r.credit_generated), creditUsed: Number(r.credit_used),
    status: r.status, reversedAt: r.reversed_at, createdAt: r.created_at,
  }))
}

export async function fetchReceiptAllocations(
  supabase: SupabaseClient, receiptId: string,
): Promise<CustomerReceiptAllocation[]> {
  const { data } = await supabase.from('customer_receipt_allocations')
    .select('order_id, amount, orders(order_number)')
    .eq('receipt_id', receiptId)
  return (data ?? []).map((a: any) => ({
    orderId: a.order_id, orderNumber: a.orders?.order_number ?? null, amount: Number(a.amount),
  }))
}

/** Registra o recebimento (ou aplicação de crédito) e recalcula payment_status/total_purchases dos pedidos/cliente afetados. */
export async function registerCustomerReceipt(
  supabase: SupabaseClient,
  params: {
    companyId: string
    customerId: string
    amount: number
    paymentDate: string
    paymentMethod: string
    observation?: string | null
    createdBy?: string | null
    source?: 'recebimento' | 'credito'
  },
): Promise<{ receiptId: string; orders: string[]; applied: number; creditGenerated: number; creditUsed: number }> {
  const { data, error } = await supabase.rpc('register_customer_receipt', {
    p_company_id: params.companyId,
    p_customer_id: params.customerId,
    p_amount: round2(params.amount),
    p_payment_date: params.paymentDate,
    p_payment_method: params.paymentMethod,
    p_observation: params.observation ?? null,
    p_created_by: params.createdBy ?? null,
    p_source: params.source ?? 'recebimento',
  })
  if (error) throw new Error(error.message)

  const orders: string[] = data?.orders ?? []
  for (const orderId of orders) {
    const { data: order } = await supabase.from('orders')
      .select('total, paid_at').eq('id', orderId).single()
    if (order) {
      await recalcOrderPaymentStatus(supabase, orderId, params.companyId, Number(order.total), order.paid_at)
    }
  }
  await recalcCustomerTotalPurchases(supabase, params.customerId, params.companyId)

  return {
    receiptId: data.receipt_id, orders,
    applied: Number(data.applied ?? 0),
    creditGenerated: Number(data.credit_generated ?? 0),
    creditUsed: Number(data.credit_used ?? 0),
  }
}

/** Estorna um recebimento por cliente: reverte distribuições/crédito e recalcula os pedidos afetados. */
export async function reverseCustomerReceipt(
  supabase: SupabaseClient,
  params: { receiptId: string; companyId: string; customerId: string; reversedBy?: string | null },
): Promise<{ orders: string[] }> {
  const { data, error } = await supabase.rpc('reverse_customer_receipt', {
    p_receipt_id: params.receiptId,
    p_company_id: params.companyId,
    p_reversed_by: params.reversedBy ?? null,
  })
  if (error) throw new Error(error.message)

  const orders: string[] = data?.orders ?? []
  for (const orderId of orders) {
    const { data: order } = await supabase.from('orders')
      .select('total, paid_at').eq('id', orderId).single()
    if (order) {
      await recalcOrderPaymentStatus(supabase, orderId, params.companyId, Number(order.total), order.paid_at)
    }
  }
  await recalcCustomerTotalPurchases(supabase, params.customerId, params.companyId)

  return { orders }
}

export { fetchOrderReceivables }
