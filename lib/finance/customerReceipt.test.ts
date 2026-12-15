import { describe, it, expect } from 'vitest'
import { previewDistribution } from './customerReceipt'
import type { OrderReceivable } from '@/lib/orders/receivables'

function receivable(partial: Partial<OrderReceivable> & { orderId: string; total: number; received: number; dueDate: string }): OrderReceivable {
  const balance = Math.round((partial.total - partial.received) * 100) / 100
  return {
    orderNumber: null, customerId: null, customerName: null, customerPhone: null, serviceName: null,
    paymentMethod: null, status: balance <= 0 ? 'recebido' : 'a_receber', orderStatus: 'pending',
    paidAt: null, nextScheduleId: null, installments: [], installmentsPaid: 0,
    balance, ...partial,
  }
}

describe('previewDistribution', () => {
  it('distribui FIFO pelos pedidos mais antigos primeiro (por vencimento)', () => {
    const receivables = [
      receivable({ orderId: '2', orderNumber: '002', total: 200, received: 0, dueDate: '2026-02-01' }),
      receivable({ orderId: '1', orderNumber: '001', total: 100, received: 0, dueDate: '2026-01-01' }),
    ]
    const r = previewDistribution(receivables, 150)
    expect(r.allocations).toEqual([
      { orderId: '1', orderNumber: '001', amount: 100 },
      { orderId: '2', orderNumber: '002', amount: 50 },
    ])
    expect(r.applied).toBe(150)
    expect(r.leftover).toBe(0)
  })

  it('quita pedidos integralmente quando o valor permite', () => {
    const receivables = [
      receivable({ orderId: '1', orderNumber: '001', total: 100, received: 0, dueDate: '2026-01-01' }),
      receivable({ orderId: '2', orderNumber: '002', total: 200, received: 0, dueDate: '2026-02-01' }),
    ]
    const r = previewDistribution(receivables, 300)
    expect(r.allocations.map(a => a.amount)).toEqual([100, 200])
    expect(r.applied).toBe(300)
    expect(r.leftover).toBe(0)
  })

  it('valor excedente além da dívida total vira sobra (crédito)', () => {
    const receivables = [
      receivable({ orderId: '1', orderNumber: '001', total: 100, received: 0, dueDate: '2026-01-01' }),
    ]
    const r = previewDistribution(receivables, 150)
    expect(r.allocations).toEqual([{ orderId: '1', orderNumber: '001', amount: 100 }])
    expect(r.applied).toBe(100)
    expect(r.leftover).toBe(50)
  })

  it('nunca aplica mais que o saldo de um pedido parcialmente pago', () => {
    const receivables = [
      receivable({ orderId: '1', orderNumber: '001', total: 100, received: 40, dueDate: '2026-01-01' }),
    ]
    const r = previewDistribution(receivables, 1000)
    expect(r.allocations).toEqual([{ orderId: '1', orderNumber: '001', amount: 60 }])
    expect(r.leftover).toBe(940)
  })

  it('ignora pedidos cancelados ou já quitados', () => {
    const receivables = [
      receivable({ orderId: '1', orderNumber: '001', total: 100, received: 0, dueDate: '2026-01-01', orderStatus: 'cancelled', status: 'cancelado' }),
      receivable({ orderId: '2', orderNumber: '002', total: 50, received: 50, dueDate: '2026-01-02', status: 'recebido' }),
      receivable({ orderId: '3', orderNumber: '003', total: 80, received: 0, dueDate: '2026-01-03' }),
    ]
    const r = previewDistribution(receivables, 1000)
    expect(r.allocations).toEqual([{ orderId: '3', orderNumber: '003', amount: 80 }])
    expect(r.leftover).toBe(920)
  })

  it('sem nenhum pedido em aberto, tudo vira sobra', () => {
    const r = previewDistribution([], 100)
    expect(r.allocations).toEqual([])
    expect(r.applied).toBe(0)
    expect(r.leftover).toBe(100)
  })
})
