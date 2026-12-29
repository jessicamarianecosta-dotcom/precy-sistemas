import { describe, it, expect } from 'vitest'
import {
  DEFAULT_PAYMENT_CONDITION_RATES,
  computeCardTotal,
  computePixTotal,
  resolveMaxInstallments,
  buildInstallmentOptions,
  buildPaymentConditionsSnapshot,
  validateInstallmentChoice,
} from './paymentConditions'

const RATES = DEFAULT_PAYMENT_CONDITION_RATES

describe('computeCardTotal / computePixTotal', () => {
  it('exemplo obrigatório: 220,00 -> cartão 231,00 -> pix 219,45', () => {
    const card = computeCardTotal(220, RATES.card_surcharge_percent)
    expect(card).toBe(231)
    const pix = computePixTotal(card, RATES.pix_discount_percent)
    expect(pix).toBe(219.45)
  })
})

describe('resolveMaxInstallments — faixas de valor', () => {
  const cases: [number, number][] = [
    [199.99, 1],
    [200.00, 2],
    [299.99, 2],
    [300.00, 3],
    [399.99, 3],
    [400.00, 4],
    [499.99, 4],
    [500.00, 5],
    [599.99, 5],
    [600.00, 6],
    [700.00, 6],
    [800.00, 6],
    [900.00, 6],
  ]
  for (const [cardTotal, expected] of cases) {
    it(`cartão R$${cardTotal} -> máx ${expected}x`, () => {
      expect(resolveMaxInstallments(cardTotal, RATES)).toBe(expected)
    })
  }

  it('nunca ultrapassa 6x mesmo com teto configurado maior', () => {
    const rates = { ...RATES, max_installments_cap: 12 }
    expect(resolveMaxInstallments(900, rates)).toBe(6)
  })

  it('respeita a parcela mínima mesmo dentro da faixa', () => {
    // 250 em 2x = 125 (ok, >= 100). Com mínimo de 150, 2x daria 125 < 150 -> cai pra 1x
    const rates = { ...RATES, min_installment_amount: 150 }
    expect(resolveMaxInstallments(250, rates)).toBe(1)
  })
})

describe('buildInstallmentOptions', () => {
  it('parcelas sempre iguais em centavos e soma ajustada quando não exato', () => {
    const options = buildInstallmentOptions(100, 3) // 100/3 não é exato
    expect(options).toHaveLength(3)
    for (const o of options) {
      expect(Math.round(o.installment_amount * 100)).toBe(Math.round((o.adjusted_total / o.count) * 100))
    }
    expect(options[2].installment_amount).toBe(33.33)
    expect(options[2].adjusted_total).toBe(99.99)
  })

  it('nenhuma parcela fica abaixo do mínimo quando max_installments é respeitado', () => {
    const cardTotal = computeCardTotal(220, RATES.card_surcharge_percent) // 231
    const max = resolveMaxInstallments(cardTotal, RATES) // faixa 200-299.99 -> 2x
    const options = buildInstallmentOptions(cardTotal, max)
    for (const o of options) expect(o.installment_amount).toBeGreaterThanOrEqual(RATES.min_installment_amount)
  })
})

describe('buildPaymentConditionsSnapshot + validateInstallmentChoice', () => {
  it('somente PIX habilitado', () => {
    const snap = buildPaymentConditionsSnapshot(RATES, 220, false, true)
    expect(snap.pix_total).toBe(219.45)
    expect(validateInstallmentChoice(snap, 'pix').ok).toBe(true)
    expect(validateInstallmentChoice(snap, 'cartao').ok).toBe(false)
  })

  it('somente cartão habilitado', () => {
    const snap = buildPaymentConditionsSnapshot(RATES, 220, true, false)
    expect(validateInstallmentChoice(snap, 'cartao', 2).ok).toBe(true)
    expect(validateInstallmentChoice(snap, 'pix').ok).toBe(false)
  })

  it('nenhuma modalidade habilitada', () => {
    const snap = buildPaymentConditionsSnapshot(RATES, 220, false, false)
    expect(validateInstallmentChoice(snap, 'pix').ok).toBe(false)
    expect(validateInstallmentChoice(snap, 'cartao', 1).ok).toBe(false)
  })

  it('rejeita quantidade de parcelas fora das opções disponíveis', () => {
    const snap = buildPaymentConditionsSnapshot(RATES, 220, true, true) // máx 2x
    expect(validateInstallmentChoice(snap, 'cartao', 5).ok).toBe(false)
    expect(validateInstallmentChoice(snap, 'cartao', 1).ok).toBe(true)
    expect(validateInstallmentChoice(snap, 'cartao', 2).ok).toBe(true)
  })

  it('cliente pode escolher menos parcelas que o máximo', () => {
    const snap = buildPaymentConditionsSnapshot(RATES, 900, true, false) // máx 6x
    const choice = validateInstallmentChoice(snap, 'cartao', 3)
    expect(choice.ok).toBe(true)
    if (choice.ok) expect(choice.installments).toBe(3)
  })
})
