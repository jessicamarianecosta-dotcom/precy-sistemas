/**
 * Condições de pagamento (PIX à vista / Cartão de crédito parcelado) para
 * ORÇAMENTOS — totalmente independente do financeiro de PEDIDOS
 * (payment_schedule / lib/orders/paymentSchedule.ts), que lida com o
 * pagamento já registrado de um pedido confirmado.
 *
 * Aqui o fluxo é: a empresa define taxas/regras padrão em Configurações
 * (payment_condition_settings), cada orçamento decide quais modalidades
 * oferecer (budgets.payment_pix_enabled / payment_card_enabled) e, ao
 * salvar, grava um SNAPSHOT (budgets.payment_terms) das taxas e das
 * opções calculadas — para que uma mudança futura nas Configurações
 * nunca altere um orçamento (ou pedido) já existente. Puramente
 * determinístico — sem chamadas de rede — para poder ser usado tanto no
 * formulário quanto no link público e no PDF.
 */

export interface InstallmentTier {
  /** Valor mínimo da faixa (inclusive), sobre o valor final no cartão. */
  min: number
  /** Valor máximo da faixa (inclusive); null = sem teto (última faixa). */
  max: number | null
  max_installments: number
}

export interface PaymentConditionRates {
  card_surcharge_percent: number
  pix_discount_percent:   number
  min_installment_amount: number
  max_installments_cap:   number
  installment_tiers:      InstallmentTier[]
}

/** Teto absoluto de parcelas — nunca pode ser ultrapassado, mesmo se a
 *  configuração guardar um valor maior. */
export const ABSOLUTE_MAX_INSTALLMENTS = 6

export const DEFAULT_INSTALLMENT_TIERS: InstallmentTier[] = [
  { min: 0,   max: 199.99, max_installments: 1 },
  { min: 200, max: 299.99, max_installments: 2 },
  { min: 300, max: 399.99, max_installments: 3 },
  { min: 400, max: 499.99, max_installments: 4 },
  { min: 500, max: 599.99, max_installments: 5 },
  { min: 600, max: null,   max_installments: 6 },
]

export const DEFAULT_PAYMENT_CONDITION_RATES: PaymentConditionRates = {
  card_surcharge_percent: 5,
  pix_discount_percent:   5,
  min_installment_amount: 100,
  max_installments_cap:   6,
  installment_tiers:      DEFAULT_INSTALLMENT_TIERS,
}

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/** Cartão = valor original × (1 + acréscimo%). */
export function computeCardTotal(originalValue: number, cardSurchargePercent: number): number {
  return round2(Math.max(0, originalValue) * (1 + (Number(cardSurchargePercent) || 0) / 100))
}

/** PIX = valor do cartão × (1 − desconto%) — nunca sobre o valor original. */
export function computePixTotal(cardTotal: number, pixDiscountPercent: number): number {
  return round2(Math.max(0, cardTotal) * (1 - (Number(pixDiscountPercent) || 0) / 100))
}

function findTierMaxInstallments(cardTotal: number, tiers: InstallmentTier[]): number {
  for (const t of tiers) {
    const withinMin = cardTotal >= t.min
    const withinMax = t.max === null || cardTotal <= t.max
    if (withinMin && withinMax) return t.max_installments
  }
  // Fallback: valor acima de todas as faixas cadastradas → maior faixa conhecida
  const last = tiers[tiers.length - 1]
  return last ? last.max_installments : 1
}

/**
 * Máximo de parcelas permitido para `cardTotal`, respeitando simultaneamente:
 * 1) a faixa de valor (installment_tiers),
 * 2) o teto configurado (max_installments_cap),
 * 3) o teto ABSOLUTO de 6 (nunca ultrapassado, mesmo em valores altos),
 * 4) a parcela mínima (min_installment_amount) — nenhuma parcela pode ficar
 *    abaixo desse valor.
 */
export function resolveMaxInstallments(cardTotal: number, rates: PaymentConditionRates): number {
  if (!(cardTotal > 0)) return 1
  const tierMax = findTierMaxInstallments(cardTotal, rates.installment_tiers)
  const configCap = Math.min(Number(rates.max_installments_cap) || ABSOLUTE_MAX_INSTALLMENTS, ABSOLUTE_MAX_INSTALLMENTS)
  const minAmount = Math.max(0.01, Number(rates.min_installment_amount) || 100)
  const totalCents = Math.round(cardTotal * 100)
  const minCents = Math.round(minAmount * 100)
  const byMinAmount = Math.max(1, Math.floor(totalCents / minCents))
  return Math.max(1, Math.min(tierMax, configCap, byMinAmount))
}

export interface InstallmentOption {
  count: number
  /** Valor de cada parcela, em centavos exatos — todas iguais. */
  installment_amount: number
  /**
   * Total efetivamente cobrado nesse parcelamento (installment_amount × count).
   * Pode diferir em poucos centavos do valor "nominal" no cartão quando a
   * divisão não é exata — por isso é sempre mostrado antes da aprovação.
   */
  adjusted_total: number
}

/** Gera as opções de 1x até o máximo permitido, todas com parcelas
 *  idênticas em centavos (sem distribuir resto nas primeiras parcelas). */
export function buildInstallmentOptions(cardTotal: number, maxInstallments: number): InstallmentOption[] {
  const totalCents = Math.round(Math.max(0, cardTotal) * 100)
  const options: InstallmentOption[] = []
  for (let count = 1; count <= Math.max(1, maxInstallments); count++) {
    const perCents = Math.round(totalCents / count)
    options.push({
      count,
      installment_amount: perCents / 100,
      adjusted_total: (perCents * count) / 100,
    })
  }
  return options
}

export interface PaymentConditionsSnapshot {
  rates: PaymentConditionRates
  original_value: number
  card_enabled: boolean
  pix_enabled: boolean
  card_total: number
  pix_total: number
  pix_savings: number
  max_installments: number
  installment_options: InstallmentOption[]
}

/**
 * Monta o snapshot completo de condições de pagamento para um orçamento.
 * `rates` deve ser o já congelado no próprio orçamento (se existir) — só cai
 * para as Configurações atuais quando o orçamento ainda não tem nenhum
 * (criação, ou orçamento antigo sem o recurso).
 */
export function buildPaymentConditionsSnapshot(
  rates: PaymentConditionRates,
  originalValue: number,
  cardEnabled: boolean,
  pixEnabled: boolean,
): PaymentConditionsSnapshot {
  const original = Math.max(0, Number(originalValue) || 0)
  const cardTotal = computeCardTotal(original, rates.card_surcharge_percent)
  const pixTotal = computePixTotal(cardTotal, rates.pix_discount_percent)
  const maxInstallments = resolveMaxInstallments(cardTotal, rates)
  return {
    rates,
    original_value: original,
    card_enabled: !!cardEnabled,
    pix_enabled: !!pixEnabled,
    card_total: cardTotal,
    pix_total: pixTotal,
    pix_savings: round2(cardTotal - pixTotal),
    max_installments: maxInstallments,
    installment_options: buildInstallmentOptions(cardTotal, maxInstallments),
  }
}

/** Valida a escolha do cliente (link público) contra o snapshot do próprio
 *  orçamento — nunca confia em count/method vindos do corpo da requisição
 *  sem checar contra as opções realmente disponíveis. */
export function validateInstallmentChoice(
  snapshot: PaymentConditionsSnapshot,
  method: 'pix' | 'cartao',
  installments?: number,
): { ok: true; installments: number; installment_amount: number; total: number } | { ok: false; error: string } {
  if (method === 'pix') {
    if (!snapshot.pix_enabled) return { ok: false, error: 'PIX não está disponível para este orçamento.' }
    return { ok: true, installments: 1, installment_amount: snapshot.pix_total, total: snapshot.pix_total }
  }
  if (method === 'cartao') {
    if (!snapshot.card_enabled) return { ok: false, error: 'Cartão de crédito não está disponível para este orçamento.' }
    const count = Math.max(1, Math.floor(Number(installments) || 1))
    const option = snapshot.installment_options.find(o => o.count === count)
    if (!option) return { ok: false, error: 'Quantidade de parcelas inválida para este orçamento.' }
    return { ok: true, installments: option.count, installment_amount: option.installment_amount, total: option.adjusted_total }
  }
  return { ok: false, error: 'Forma de pagamento inválida.' }
}
