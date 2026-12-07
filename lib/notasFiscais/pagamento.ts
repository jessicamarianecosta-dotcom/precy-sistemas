import {
  criarContaReceberNoBling, consultarContaReceberNoBling,
  buscarFormasPagamento, buscarCategoriasFinanceiras,
} from '@/lib/notasFiscais/blingClient'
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
  formaPagamentoNome: string | null
  categoriaId: number | null
  categoriaNome: string | null
  blingContaReceberId: number | null
  /** Link do boleto, quando a forma de pagamento escolhida gera boleto (ver criarContaReceberNoBling). */
  linkBoleto: string | null
  /** Link/QR Code do Pix, quando a forma de pagamento escolhida gera Pix. */
  linkQRCodePix: string | null
  /** Situação crua da cobrança devolvida pelo Bling (nunca presumimos tradução de enum não confirmado). */
  situacao: string | null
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
 *
 * Depois de cada conta a receber criada, faz uma consulta de
 * acompanhamento (GET /contas/receber/{id}) pra já trazer o link do
 * boleto/Pix — a criação costuma devolver só o `id` (confirmado em
 * criarContaReceberNoBling), então o link pode ainda não estar pronto
 * nesse primeiro instante; se a consulta não trouxer nada, os campos
 * ficam `null` e a tela da nota oferece "Atualizar cobrança" pra tentar
 * de novo depois (ver /api/notas-fiscais/[id]/parcelas).
 */
export async function criarContasReceberDasParcelas(params: {
  accessToken: string
  companyId: string
  customer: CustomerFiscalData
  parcelas: ParcelaPagamentoInput[]
  historicoBase: string
  /** % de multa/juros de mora informados na tela — ver formatarClausulaJurosMulta logo abaixo. */
  multaPercentual?: number
  jurosPercentual?: number
}): Promise<ParcelaContaReceberResultado[]> {
  const { accessToken, companyId, customer, parcelas, historicoBase, multaPercentual, jurosPercentual } = params
  const comFormaPagamento = parcelas.filter(p => p.formaPagamentoId)
  if (comFormaPagamento.length === 0) return []

  const clausulaJurosMulta = formatarClausulaJurosMulta(multaPercentual, jurosPercentual)
  const { formasPorId, categoriasPorId } = await buscarNomesFormaPagamentoECategoria(accessToken)

  let contatoId: number
  try {
    contatoId = await resolveOrCreateBlingContactId(accessToken, companyId, customer)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Falha ao resolver o contato do destinatário no Bling'
    return comFormaPagamento.map(p => ({
      vencimento: p.data,
      valor: p.valor,
      formaPagamentoId: p.formaPagamentoId ?? null,
      formaPagamentoNome: p.formaPagamentoId ? formasPorId.get(p.formaPagamentoId) ?? null : null,
      categoriaId: p.categoriaId ?? null,
      categoriaNome: p.categoriaId ? categoriasPorId.get(p.categoriaId) ?? null : null,
      blingContaReceberId: null,
      linkBoleto: null,
      linkQRCodePix: null,
      situacao: null,
      errorMessage: message,
    }))
  }

  const resultados: ParcelaContaReceberResultado[] = []
  for (const parcela of comFormaPagamento) {
    const formaPagamentoNome = parcela.formaPagamentoId ? formasPorId.get(parcela.formaPagamentoId) ?? null : null
    const categoriaNome = parcela.categoriaId ? categoriasPorId.get(parcela.categoriaId) ?? null : null
    try {
      const body: Record<string, unknown> = {
        vencimento: parcela.data,
        valor: parcela.valor,
        contato: { id: contatoId },
        formaPagamento: { id: parcela.formaPagamentoId },
        historico: (parcela.observacoes || historicoBase) + clausulaJurosMulta,
        ocorrencia: { tipo: 1 },
      }
      if (parcela.categoriaId) body.categoria = { id: parcela.categoriaId }

      const response: any = await criarContaReceberNoBling(accessToken, body)
      const blingContaReceberId: number | null = response?.data?.id ?? null

      let linkBoleto: string | null = null
      let linkQRCodePix: string | null = null
      let situacao: string | null = null
      if (blingContaReceberId) {
        try {
          const consulta: any = await consultarContaReceberNoBling(accessToken, String(blingContaReceberId))
          linkBoleto = consulta?.data?.linkBoleto ?? null
          linkQRCodePix = consulta?.data?.linkQRCodePix ?? null
          situacao = consulta?.data?.situacao != null ? String(consulta.data.situacao) : null
        } catch {
          // Conta a receber já existe de verdade no Bling mesmo se essa
          // consulta de acompanhamento falhar — só fica sem o link agora.
        }
      }

      resultados.push({
        vencimento: parcela.data,
        valor: parcela.valor,
        formaPagamentoId: parcela.formaPagamentoId ?? null,
        formaPagamentoNome,
        categoriaId: parcela.categoriaId ?? null,
        categoriaNome,
        blingContaReceberId,
        linkBoleto,
        linkQRCodePix,
        situacao,
        errorMessage: null,
      })
    } catch (err) {
      resultados.push({
        vencimento: parcela.data,
        valor: parcela.valor,
        formaPagamentoId: parcela.formaPagamentoId ?? null,
        formaPagamentoNome,
        categoriaId: parcela.categoriaId ?? null,
        categoriaNome,
        blingContaReceberId: null,
        linkBoleto: null,
        linkQRCodePix: null,
        situacao: null,
        errorMessage: err instanceof Error ? err.message : 'Falha ao criar a conta a receber no Bling',
      })
    }
  }
  return resultados
}

/**
 * Monta o aviso de juros/multa por atraso anexado ao `historico` de cada
 * parcela — ver comentário no topo de NotaFiscalPagamentoForm.tsx:
 * confirmado contra o schema oficial de `POST /contas/receber` que NÃO
 * existe campo estruturado de juros/multa em nenhum recurso de cobrança
 * da API do Bling, então isso nunca vira um campo de verdade da cobrança,
 * só um texto informativo nas observações. Sem multa nem juros
 * informados: string vazia (não altera o `historico` em nada).
 */
function formatarClausulaJurosMulta(multaPercentual?: number, jurosPercentual?: number): string {
  const partes: string[] = []
  if (multaPercentual && multaPercentual > 0) {
    partes.push(`multa de ${multaPercentual}%`)
  }
  if (jurosPercentual && jurosPercentual > 0) {
    partes.push(`juros de ${jurosPercentual}% ao mês`)
  }
  if (partes.length === 0) return ''
  return ` Em caso de atraso: ${partes.join(' + ')}.`
}

/** Mapas id → descrição das formas de pagamento/categorias da conta Bling — só pra gravar o nome junto com o id, sem precisar de outra chamada na hora de exibir a parcela na tela. */
async function buscarNomesFormaPagamentoECategoria(accessToken: string) {
  const formasPorId = new Map<number, string>()
  const categoriasPorId = new Map<number, string>()
  try {
    const [formasRes, categoriasRes]: [any, any] = await Promise.all([
      buscarFormasPagamento(accessToken),
      buscarCategoriasFinanceiras(accessToken),
    ])
    for (const f of formasRes?.data ?? []) {
      if (f?.id != null) formasPorId.set(Number(f.id), String(f.descricao ?? ''))
    }
    for (const c of categoriasRes?.data ?? []) {
      if (c?.id != null) categoriasPorId.set(Number(c.id), String(c.descricao ?? ''))
    }
  } catch {
    // Falha aqui não impede a criação das contas a receber — só fica sem
    // o nome amigável, exibindo o id cru na tela como alternativa.
  }
  return { formasPorId, categoriasPorId }
}

/**
 * Re-consulta no Bling cada parcela já criada (tem `bling_conta_receber_id`)
 * que ainda não tem link de boleto/Pix — usada pelo botão "Atualizar
 * cobrança" da tela da nota (ver /api/notas-fiscais/[id]/parcelas), já que
 * o link pode não estar pronto no instante da criação (ver comentário em
 * criarContasReceberDasParcelas).
 */
export async function atualizarLinksDasParcelas(params: {
  accessToken: string
  parcelas: { id: string; blingContaReceberId: string }[]
}): Promise<Map<string, { linkBoleto: string | null; linkQRCodePix: string | null; situacao: string | null; errorMessage: string | null }>> {
  const resultado = new Map<string, { linkBoleto: string | null; linkQRCodePix: string | null; situacao: string | null; errorMessage: string | null }>()
  for (const parcela of params.parcelas) {
    try {
      const consulta: any = await consultarContaReceberNoBling(params.accessToken, parcela.blingContaReceberId)
      resultado.set(parcela.id, {
        linkBoleto: consulta?.data?.linkBoleto ?? null,
        linkQRCodePix: consulta?.data?.linkQRCodePix ?? null,
        situacao: consulta?.data?.situacao != null ? String(consulta.data.situacao) : null,
        errorMessage: null,
      })
    } catch (err) {
      resultado.set(parcela.id, {
        linkBoleto: null,
        linkQRCodePix: null,
        situacao: null,
        errorMessage: err instanceof Error ? err.message : 'Falha ao consultar a cobrança no Bling',
      })
    }
  }
  return resultado
}
