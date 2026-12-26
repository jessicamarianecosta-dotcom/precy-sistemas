import { describe, it, expect } from 'vitest'
import { buildPaymentScheduleDraft, computeCardFee } from './paymentSchedule'

describe('Taxa do cartão/maquininha/link de pagamento', () => {
  it('1. R$220,00 sem taxa — mantém o comportamento atual (total = valor original)', () => {
    const [row] = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'percentual',
      cardFeePercent: 0,
    })
    expect(row.amount).toBe(220)
    expect(row.fee_type).toBeNull()
    expect(row.fee_amount).toBeNull()
    expect(row.card_fee_percent).toBeNull()
  })

  it('2. R$220,00 com taxa de 3,18% — calcula R$7,00 e total R$227,00', () => {
    const [row] = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'percentual',
      cardFeePercent: 3.18,
    })
    expect(row.amount).toBe(227)
    expect(row.fee_type).toBe('percentual')
    expect(row.fee_amount).toBe(7)
    expect(row.card_fee_percent).toBe(3.18)
  })

  it('3. R$220,00 com taxa fixa de R$7,00 — calcula 3,18% equivalente e total R$227,00', () => {
    const [row] = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'fixo',
      cardFeeFixed: 7,
    })
    expect(row.amount).toBe(227)
    expect(row.fee_type).toBe('fixo')
    expect(row.fee_amount).toBe(7)
    expect(row.card_fee_percent).toBe(3.18)
  })

  it('4. Parcelado em 3x de R$227,00 — soma exata, centavos distribuídos nas primeiras parcelas', () => {
    const rows = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 3,
      cardFeeType: 'percentual',
      cardFeePercent: 3.18,
    })
    expect(rows).toHaveLength(3)
    expect(rows.map(r => r.amount)).toEqual([75.67, 75.67, 75.66])
    const sum = rows.reduce((s, r) => s + r.amount, 0)
    expect(Math.round(sum * 100) / 100).toBe(227)
  })

  it('5. Edição de pedido com taxa já salva — reaplicar os dados salvos não duplica nem altera a taxa', () => {
    const original = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'fixo',
      cardFeeFixed: 7,
    })[0]

    // Simula reabrir o pedido para edição: os valores salvos (fee_type/fee_amount)
    // viram o estado inicial do formulário outra vez.
    const reopened = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: original.fee_type ?? 'percentual',
      cardFeeFixed: original.fee_amount ?? 0,
      cardFeePercent: original.card_fee_percent ?? 0,
    })[0]

    expect(reopened.amount).toBe(original.amount)
    expect(reopened.fee_amount).toBe(original.fee_amount)
    expect(reopened.card_fee_percent).toBe(original.card_fee_percent)
  })

  it('6. Troca de porcentagem para valor fixo mantém o mesmo total (sem deriva de arredondamento)', () => {
    const viaPercent = computeCardFee(220, 'percentual', 3.18, 0)
    expect(viaPercent.feeAmount).toBe(7)

    const viaFixedAfterSwitch = computeCardFee(220, 'fixo', 0, viaPercent.feeAmount)
    expect(viaFixedAfterSwitch.feeAmount).toBe(7)
    expect(viaFixedAfterSwitch.feePercent).toBe(3.18)
  })

  it('7. Troca de valor fixo para porcentagem mantém o mesmo total (sem deriva de arredondamento)', () => {
    const viaFixed = computeCardFee(220, 'fixo', 0, 7)
    expect(viaFixed.feePercent).toBe(3.18)

    const viaPercentAfterSwitch = computeCardFee(220, 'percentual', viaFixed.feePercent, 0)
    expect(viaPercentAfterSwitch.feeAmount).toBe(7)
  })

  it('permite taxa zero sem travar o preenchimento', () => {
    const { feeAmount, feePercent } = computeCardFee(220, 'percentual', 0, 0)
    expect(feeAmount).toBe(0)
    expect(feePercent).toBe(0)
  })

  it('não aplica a taxa mais de uma vez ao reconstruir o draft repetidamente', () => {
    const input = {
      payment_method: 'cartao_credito' as const,
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'percentual' as const,
      cardFeePercent: 3.18,
    }
    const first = buildPaymentScheduleDraft(input)[0]
    const second = buildPaymentScheduleDraft(input)[0]
    expect(second.amount).toBe(first.amount)
    expect(second.amount).toBe(227)
  })

  it('não altera o valor original do pedido — a taxa fica fora de `total`', () => {
    const [row] = buildPaymentScheduleDraft({
      payment_method: 'cartao_credito',
      total: 220,
      cardInstallments: 1,
      cardFeeType: 'fixo',
      cardFeeFixed: 7,
    })
    // O total do pedido (220) é passado como entrada e nunca é mutado —
    // só o valor a receber (`amount`, nas parcelas) cresce com a taxa.
    expect(row.amount).toBe(227)
    expect(row.amount).not.toBe(220)
  })
})
