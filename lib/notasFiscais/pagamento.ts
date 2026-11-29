import { criarContaReceberNoBling } from '@/lib/notasFiscais/blingClient'
import { resolveOrCreateBlingContactId } from '@/lib/notasFiscais/blingContato'
import type { CustomerFiscalData } from '@/lib/notasFiscais/fieldMapping'

/** Uma parcela tal como a usuária preencheu na seção "Pagamento" da nota avulsa. */
export interface ParcelaPagamentoInput {
  data: string
  valor: number
  observacoes?: string
  formaPagamentoId?: number
  categoriaId?: number
}

export interface ParcelaContaReceberResultado {
  vencimento: string
  valor: number
  formaPagamentoId: number | null
  categoriaId: number | null
  blingContaReceberId: number | null
  errorMessage: string | null
}

/**
 * Cria, na conta Bling, uma conta a receber por parcela informada na
 * seção de Pagamento — é essa chamada (POST /contas/receber), e não a
 * NF-e em si, que de fato gera o boleto/Pix e a categoria financeira (ver
 * comentário em blingClient.ts/criarContaReceberNoBling).
 *
 * Roda DEPOIS da nota já ter sido criada com sucesso no Bling — falhas
 * aqui NUNCA desfazem a nota nem bloqueiam a resposta da rota: cada
 * parcela que falhar fica registrada com seu `errorMessage`, e a usuária
 * vê isso na tela (mesmo espírito de "consulta de status falhou mas a
 * nota já existe" já usado no restante do módulo). Parcela sem
 * `formaPagamentoId` é pulada (não dá pra criar conta a receber sem forma
 * de pagamento, que é campo obrigatório na parcela da própria NF-e
 * também).
 */
export async function criarContasReceberDasParcelas(params: {
  accessToken: string
  companyId: string
  customer: CustomerFiscalData
  parcelas: ParcelaPagamentoInput[]
  historicoBase: string
}): Promise<ParcelaContaReceberResultado[]> {
  const { accessToken, companyId, customer, parcelas, historicoBase } = params
  const comFormaPagamento = parcelas.filter(p => p.formaPagamentoId)
  if (comFormaPagamento.length === 0) return []

  let contatoId: number
  try {
    contatoId = await resolveOrCreateBlingContactId(accessToken, companyId, customer)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha ao resolver o contato do destinatário no Bling'
    return comFormaPagamento.map(p => ({
      vencimento: p.data,
      valor: p.valor,
      formaPagamentoId: p.formaPagamentoId ?? null,
      categoriaId: p.categoriaId ?? null,
      blingContaReceberId: null,
      errorMessage: message,
    }))
  }

  const resultados: ParcelaContaReceberResultado[] = []
  for (const parcela of comFormaPagamento) {
    try {
      const body: Record<string, unknown> = {
        vencimento: parcela.data,
        valor: parcela.valor,
        contato: { id: contatoId },
        formaPagamento: { id: parcela.formaPagamentoId },
        historico: parcela.observacoes || historicoBase,
        ocorrencia: { tipo: 1 },
      }
      if (parcela.categoriaId) body.categoria = { id: parcela.categoriaId }

      const response: any = await criarContaReceberNoBling(accessToken, body)
      resultados.push({
        vencimento: parcela.data,
        valor: parcela.valor,
        formaPagamentoId: parcela.formaPagamentoId ?? null,
        categoriaId: parcela.categoriaId ?? null,
        blingContaReceberId: response?.data?.id ?? null,
        errorMessage: null,
      })
    } catch (err) {
      resultados.push({
        vencimento: parcela.data,
        valor: parcela.valor,
        formaPagamentoId: parcela.formaPagamentoId ?? null,
        categoriaId: parcela.categoriaId ?? null,
        blingContaReceberId: null,
        errorMessage: err instanceof Error ? err.message : 'Falha ao criar a conta a receber no Bling',
      })
    }
  }
  return resultados
}
