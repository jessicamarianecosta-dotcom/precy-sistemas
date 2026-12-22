/**
 * Geração das parcelas de Contas a Receber (payment_schedule) de um
 * pedido a partir da seção "Financeiro" do formulário. Puramente
 * determinístico — sem chamadas de rede — para poder ser usado tanto na
 * prévia exibida no formulário quanto no momento de salvar o pedido.
 */

import { addMonths, format } from 'date-fns'

export type OrderPaymentMethod =
  | 'dinheiro' | 'pix' | 'cartao_credito' | 'cartao_debito'
  | 'boleto' | 'transferencia' | 'crediario' | 'outro'

export const ORDER_PAYMENT_METHODS: { value: OrderPaymentMethod; label: string }[] = [
  { value: 'dinheiro',       label: 'Dinheiro' },
  { value: 'pix',            label: 'Pix' },
  { value: 'cartao_credito', label: 'Cartão de Crédito' },
  { value: 'cartao_debito',  label: 'Cartão de Débito' },
  { value: 'boleto',         label: 'Boleto' },
  { value: 'transferencia',  label: 'Transferência' },
  { value: 'crediario',      label: 'Crediário' },
  { value: 'outro',          label: 'Outro' },
]

/** Métodos em que faz sentido perguntar "recebido agora?" (pagamento à vista). */
export const IMMEDIATE_CAPABLE_METHODS: OrderPaymentMethod[] = [
  'dinheiro', 'pix', 'cartao_debito', 'transferencia', 'outro',
]

export const CARD_BRANDS = ['Visa', 'Mastercard', 'Elo', 'American Express', 'Hipercard', 'Outra']

/** Como a taxa do cartão/maquininha/link de pagamento foi informada pelo usuário. */
export type CardFeeType = 'percentual' | 'fixo'

export interface ScheduleDraftRow {
  installment_number: number
  installment_count:  number
  due_date:            string
  amount:               number
  payment_method:       OrderPaymentMethod
  card_brand?:          string | null
  /** Sempre o % equivalente da taxa, calculado independente de como foi informada. */
  card_fee_percent?:    number | null
  /** Como a taxa foi informada nesse pedido ('percentual' ou 'fixo'); null quando não há taxa. */
  fee_type?:             CardFeeType | null
  /** Sempre o valor da taxa em R$, calculado independente de como foi informada. */
  fee_amount?:           number | null
  boleto_number?:       string | null
  notes?:               string | null
}

export interface FinanceFormInput {
  payment_method:          OrderPaymentMethod
  total:                    number
  /** dinheiro / pix / cartao_debito / transferencia / outro */
  receivedNow?:             boolean
  receivedDate?:            string
  dueDate?:                 string
  /** cartao_credito */
  cardBrand?:               string
  cardInstallments?:        number
  /** Qual campo de taxa está em uso — padrão 'percentual' (compatível com pedidos antigos). */
  cardFeeType?:             CardFeeType
  cardFeePercent?:          number
  /** Taxa informada diretamente em R$, usada quando cardFeeType === 'fixo'. */
  cardFeeFixed?:            number
  cardFirstReceiptDate?:    string
  /** boleto */
  boletoNumber?:            string
  notes?:                   string
  /** crediário */
  crediarioInstallments?:   number
  crediarioFirstDueDate?:   string
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Taxa do cartão/maquininha/link de pagamento — aceita % ou R$ fixo e
 * sempre devolve as duas formas (equivalentes entre si), para persistir e
 * exibir ambas independente de qual campo o usuário preencheu.
 */
export function computeCardFee(
  total: number,
  feeType: CardFeeType,
  feePercentInput: number,
  feeFixedInput: number,
): { feeAmount: number; feePercent: number } {
  if (feeType === 'fixo') {
    const feeAmount = round2(Math.max(0, feeFixedInput || 0))
    const feePercent = total > 0 ? round2((feeAmount / total) * 100) : 0
    return { feeAmount, feePercent }
  }
  const feePercent = round2(Math.max(0, feePercentInput || 0))
  const feeAmount = round2(total * (feePercent / 100))
  return { feeAmount, feePercent }
}

/**
 * Divide `total` em `count` parcelas iguais, com precisão de centavo e
 * soma exatamente igual ao total — o resto (em centavos) é distribuído
 * 1 centavo a mais nas primeiras parcelas, em vez de jogado inteiro na
 * última (227,00 em 3x ⇒ 75,67 + 75,67 + 75,66, não 75,66 + 75,66 + 75,68).
 */
function buildEqualInstallments(
  total: number,
  count: number,
  firstDueISO: string,
  method: OrderPaymentMethod,
  extra: Partial<Pick<ScheduleDraftRow, 'card_brand' | 'card_fee_percent' | 'fee_type' | 'fee_amount'>> = {},
): ScheduleDraftRow[] {
  const n = Math.max(1, Math.floor(count) || 1)
  const totalCents = Math.round(total * 100)
  const baseCents = Math.floor(totalCents / n)
  const remainderCents = totalCents - baseCents * n
  const firstDue = new Date(firstDueISO + 'T00:00:00')
  const rows: ScheduleDraftRow[] = []
  for (let i = 0; i < n; i++) {
    const cents = baseCents + (i < remainderCents ? 1 : 0)
    rows.push({
      installment_number: i + 1,
      installment_count:  n,
      due_date:            format(addMonths(firstDue, i), 'yyyy-MM-dd'),
      amount:               cents / 100,
      payment_method:      method,
      ...extra,
    })
  }
  return rows
}

/**
 * Constrói as parcelas de recebimento a partir da seção Financeiro do
 * pedido. Não decide se o pagamento já foi recebido — isso é resolvido
 * depois, no caller, chamando registerSchedulePayment para a parcela
 * gerada quando `receivedNow` for true.
 */
export function buildPaymentScheduleDraft(input: FinanceFormInput): ScheduleDraftRow[] {
  const { payment_method, total } = input
  if (!(total > 0)) return []

  const today = format(new Date(), 'yyyy-MM-dd')

  if (payment_method === 'cartao_credito') {
    const n = Math.max(1, Math.floor(input.cardInstallments || 1))
    const firstDate = input.cardFirstReceiptDate || today
    const feeType = input.cardFeeType === 'fixo' ? 'fixo' : 'percentual'
    const { feeAmount, feePercent } = computeCardFee(total, feeType, input.cardFeePercent || 0, input.cardFeeFixed || 0)
    const grossTotal = round2(total + feeAmount)
    return buildEqualInstallments(grossTotal, n, firstDate, payment_method, {
      card_brand:       input.cardBrand || null,
      card_fee_percent: feeAmount > 0 ? feePercent : null,
      fee_type:         feeAmount > 0 ? feeType : null,
      fee_amount:       feeAmount > 0 ? feeAmount : null,
    })
  }

  if (payment_method === 'crediario') {
    const n = Math.max(1, Math.floor(input.crediarioInstallments || 1))
    const firstDate = input.crediarioFirstDueDate || today
    return buildEqualInstallments(total, n, firstDate, payment_method)
  }

  if (payment_method === 'boleto') {
    const dueDate = input.dueDate || today
    return [{
      installment_number: 1,
      installment_count:  1,
      due_date:            dueDate,
      amount:               round2(total),
      payment_method,
      boleto_number:        input.boletoNumber || null,
      notes:                input.notes || null,
    }]
  }

  // dinheiro / pix / cartao_debito / transferencia / outro
  const dueDate = input.receivedNow ? (input.receivedDate || today) : (input.dueDate || today)
  return [{
    installment_number: 1,
    installment_count:  1,
    due_date:            dueDate,
    amount:               round2(total),
    payment_method,
    notes:                input.notes || null,
  }]
}

/** "Dias restantes" / "dias para vencer" — negativo quando já venceu. */
export function daysUntil(dateISO: string): number {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = new Date(dateISO + 'T00:00:00')
  return Math.round((due.getTime() - today.getTime()) / 86400000)
}

export type ScheduleDisplayStatus = 'a_receber' | 'parcial' | 'recebido' | 'vencido' | 'cancelado'

/**
 * "Vencido" nunca é gravado no banco — é sempre derivado (status ainda
 * em aberto + due_date no passado), igual ao alerta de estoque crítico.
 * Evita precisar de cron para "atualizar status vencidos" toda noite.
 */
export function effectiveScheduleStatus(row: { status: string; due_date: string }): ScheduleDisplayStatus {
  if (row.status === 'recebido' || row.status === 'cancelado') return row.status
  if (daysUntil(row.due_date) < 0) return 'vencido'
  return row.status as 'a_receber' | 'parcial'
}

export const SCHEDULE_STATUS_LABELS: Record<ScheduleDisplayStatus, string> = {
  a_receber: 'A Receber',
  parcial:   'Parcial',
  recebido:  'Recebido',
  vencido:   'Vencido',
  cancelado: 'Cancelado',
}
