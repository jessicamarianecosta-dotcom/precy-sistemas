'use client'

/**
 * Seção "Pagamento" da nota avulsa — PRIORIDADE MÁXIMA no pedido de
 * correção (ver documento de especificação). Reproduz o que o Bling
 * realmente oferece, nunca um enum fixo nosso:
 *
 * - "Condição de pagamento" / forma de pagamento por parcela: select
 *   alimentado por `GET /formas-pagamentos` da conta Bling CONECTADA
 *   (/api/notas-fiscais/cadastros-bling) — é esse cadastro, não um texto
 *   nosso, que diz se uma forma é Boleto, Pix, Dinheiro etc. Confirmado
 *   em `parcelas[].formaPagamento.{id}` no payload de criação da NF-e
 *   (ver lib/notasFiscais/fieldMapping.ts).
 * - "Categoria financeira": select alimentado por
 *   `GET /categorias/receitas-despesas`. NÃO existe na parcela da própria
 *   NF-e — é usada quando a conta a receber correspondente é criada
 *   depois (ver lib/notasFiscais/pagamento.ts), por isso só afeta a
 *   criação da conta a receber, não o payload da nota em si.
 * - "Gerar parcelas": cálculo local (sem chamada ao Bling) que distribui
 *   o total da nota em N parcelas com vencimentos espaçados — mesma
 *   função que o botão homônimo do Bling, puramente de conveniência de
 *   preenchimento.
 * - Boleto/Pix "Bling Conta" e "Conta a receber/pagar": não são 4 opções
 *   fixas — são, todas, a mesma chamada (`POST /contas/receber`),
 *   diferenciada só pela forma de pagamento escolhida (ver
 *   lib/notasFiscais/blingClient.ts). O link do boleto/QR Code Pix e o
 *   status de cobrança aparecem na tela da nota depois de criada (campo
 *   `linkBoleto`/`linkQRCodePix`/`situacao`, gravados em
 *   fiscal_invoice_installments).
 *
 * Fora do escopo desta seção, de propósito, por NÃO existirem em nenhum
 * schema oficial da API de NF-e/conta a receber do Bling (confirmado
 * contra a referência oficial e, nesta revisão, cruzado com o
 * código-fonte da SDK TypeScript de referência da API v3): "pessoas
 * autorizadas a acessar o XML" e "retenções" — ver
 * NotaFiscalLogisticaForm.tsx para onde isso é explicado na tela.
 *
 * "Juros e multa por atraso" (campos abaixo) são a MESMA situação:
 * confirmado em 2026-12-07, lendo o schema completo e oficial de
 * `POST /contas/receber` (ContasDadosBaseDTO + ContasReceberDadosBaseDTO +
 * ContasReceberDadosDTO, direto do openapi.json da referência interativa)
 * — não existe nenhum campo de juros/multa em nenhum endpoint de conta a
 * receber/boleto da API v3. Isso não é uma configuração POR NOTA do lado
 * do Bling nem algo específico do Paraná (juros de mora e multa por
 * atraso são regidos por lei federal — Código Civil/CDC — não por estado):
 * o Bling só deixaria configurar isso de forma automática na conta
 * (cadastro de boleto/convênio bancário), fora do alcance desta API.
 * Por isso os dois campos abaixo nunca viram um campo estruturado da
 * cobrança — eles só compõem um texto de aviso, anexado ao `historico` de
 * cada parcela (ver `formatarClausulaJurosMulta` em
 * lib/notasFiscais/pagamento.ts), que o Bling grava como "observações da
 * conta a receber". Não há cálculo automático nem cobrança de fato desse
 * valor pelo Bling — é só um aviso visível pra quem for pagar.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash2, Loader2, AlertCircle, Wand2 } from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'

export interface ParcelaPagamentoState {
  tempId: string
  data: string
  valor: string
  observacoes: string
  formaPagamentoId: string
  categoriaId: string
}

export interface NfePagamentoState {
  formaPagamentoPadraoId: string
  parcelas: ParcelaPagamentoState[]
  geradorQuantidade: string
  geradorPrimeiroVencimento: string
  geradorIntervaloDias: string
  /** % de multa por atraso — só um aviso no texto da cobrança, ver comentário no topo do arquivo. */
  multaPercentual: string
  /** % de juros de mora ao mês — mesma ressalva. */
  jurosPercentual: string
}

function uid() {
  return Math.random().toString(36).slice(2)
}

export function criarPagamentoPadrao(): NfePagamentoState {
  const hoje = new Date().toISOString().slice(0, 10)
  return {
    formaPagamentoPadraoId: '',
    parcelas: [],
    geradorQuantidade: '1',
    geradorPrimeiroVencimento: hoje,
    geradorIntervaloDias: '30',
    // Valores mais usados no mercado brasileiro em cobranças comerciais —
    // multa de 2% é também o teto do CDC pra relações de consumo (art. 52
    // §1º), e juros de mora de 1% ao mês é o convencional histórico em
    // boletos quando nada diferente é combinado (Código Civil, art. 406).
    // Nacional, não específico do Paraná — não existe regra estadual pra
    // isso. Editável: a usuária pode trocar livremente.
    multaPercentual: '2',
    jurosPercentual: '1',
  }
}

/** Formato aceito por `NfeExtraFields.parcelas` (ver fieldMapping.ts) — o que de fato vai no payload da NF-e. */
export function pagamentoParaPayloadNfe(state: NfePagamentoState) {
  const validas = state.parcelas.filter(p => p.data && Number(p.valor) > 0)
  if (validas.length === 0) return undefined
  return validas.map(p => ({
    data: p.data,
    valor: Number(p.valor),
    observacoes: p.observacoes.trim() || undefined,
    formaPagamentoId: p.formaPagamentoId ? Number(p.formaPagamentoId) : undefined,
  }))
}

/**
 * % de multa/juros de mora informados — vão soltos no corpo da requisição
 * de criação (não fazem parte de `pagamentoDetalhe` nem da NF-e em si),
 * pra lib/notasFiscais/pagamento.ts compor o aviso de atraso no
 * `historico` de cada parcela (ver comentário no topo deste arquivo).
 */
export function jurosMultaParaPayload(state: NfePagamentoState) {
  return {
    multaPercentual: state.multaPercentual !== '' ? Number(state.multaPercentual) : undefined,
    jurosPercentual: state.jurosPercentual !== '' ? Number(state.jurosPercentual) : undefined,
  }
}

/** Detalhe completo (inclui categoria) enviado à rota de criação só para gerar as contas a receber depois da nota. */
export function pagamentoParaDetalheServidor(state: NfePagamentoState) {
  const validas = state.parcelas.filter(p => p.data && Number(p.valor) > 0 && p.formaPagamentoId)
  return validas.map(p => ({
    data: p.data,
    valor: Number(p.valor),
    observacoes: p.observacoes.trim() || undefined,
    formaPagamentoId: Number(p.formaPagamentoId),
    categoriaId: p.categoriaId ? Number(p.categoriaId) : undefined,
  }))
}

interface FormaPagamento { id: number; descricao: string; tipoPagamento: number; condicao?: string }
interface Categoria { id: number; descricao: string; tipo: number }

export function NotaFiscalPagamentoForm({
  value,
  onChange,
  total,
}: {
  value: NfePagamentoState
  onChange: (next: NfePagamentoState) => void
  /** Total atual da nota — usado só para sugerir o valor de cada parcela ao "Gerar parcelas". */
  total: number
}) {
  const [showGerador, setShowGerador] = useState(false)
  // Atalho de UI, por parcela: "em quantos dias vence" — só pra calcular e
  // preencher o campo de data real (`parcela.data`), que é o que de fato
  // vai pro Bling. Puramente local/transiente, não faz parte do estado
  // salvo — ver addParcela()/updateParcela() abaixo.
  const [diasVencimento, setDiasVencimento] = useState<Record<string, string>>({})

  function setDiasParaParcela(tempId: string, dias: string) {
    setDiasVencimento(prev => ({ ...prev, [tempId]: dias }))
    const n = Number(dias)
    if (dias !== '' && Number.isFinite(n) && n >= 0) {
      const data = new Date()
      data.setDate(data.getDate() + Math.round(n))
      updateParcela(tempId, { data: data.toISOString().slice(0, 10) })
    }
  }

  function limparDiasDaParcela(tempId: string) {
    setDiasVencimento(prev => {
      if (!(tempId in prev)) return prev
      const next = { ...prev }
      delete next[tempId]
      return next
    })
  }

  const { data: cadastros, isLoading, isError, error } = useQuery<{ formasPagamento: FormaPagamento[]; categorias: Categoria[] }>({
    queryKey: ['notas_fiscais_cadastros_bling'],
    queryFn: async () => {
      const res = await fetch('/api/notas-fiscais/cadastros-bling')
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error || 'Falha ao buscar formas de pagamento/categorias no Bling')
      return body
    },
    retry: false,
  })

  function patch(p: Partial<NfePagamentoState>) {
    onChange({ ...value, ...p })
  }

  function addParcela(preset?: Partial<ParcelaPagamentoState>) {
    // Pré-preenche o valor com o que ainda falta alocar do total da nota
    // (na prática, o total inteiro na primeira parcela) — só uma
    // conveniência de preenchimento, totalmente editável depois.
    const alocado = value.parcelas.reduce((sum, p) => sum + (Number(p.valor) || 0), 0)
    const restante = Math.round((total - alocado) * 100) / 100
    patch({
      parcelas: [
        ...value.parcelas,
        {
          tempId: uid(),
          data: '',
          valor: restante > 0 ? String(restante) : '',
          observacoes: '',
          formaPagamentoId: value.formaPagamentoPadraoId,
          categoriaId: '',
          ...preset,
        },
      ],
    })
  }

  function updateParcela(tempId: string, p: Partial<ParcelaPagamentoState>) {
    patch({ parcelas: value.parcelas.map(pa => (pa.tempId === tempId ? { ...pa, ...p } : pa)) })
  }

  function removeParcela(tempId: string) {
    patch({ parcelas: value.parcelas.filter(pa => pa.tempId !== tempId) })
  }

  function gerarParcelas() {
    const quantidade = Math.max(1, Math.round(Number(value.geradorQuantidade) || 1))
    const intervalo = Math.max(0, Math.round(Number(value.geradorIntervaloDias) || 0))
    const primeiraData = value.geradorPrimeiroVencimento || new Date().toISOString().slice(0, 10)

    const valorBase = total > 0 ? Math.floor((total / quantidade) * 100) / 100 : 0
    const geradas: ParcelaPagamentoState[] = []
    let somaParcial = 0
    for (let i = 0; i < quantidade; i++) {
      const data = new Date(primeiraData + 'T00:00:00')
      data.setDate(data.getDate() + intervalo * i)
      const ultima = i === quantidade - 1
      const valor = ultima && total > 0 ? Math.round((total - somaParcial) * 100) / 100 : valorBase
      somaParcial += valor
      geradas.push({
        tempId: uid(),
        data: data.toISOString().slice(0, 10),
        valor: total > 0 ? String(valor) : '',
        observacoes: quantidade > 1 ? `${i + 1}/${quantidade}` : '',
        formaPagamentoId: value.formaPagamentoPadraoId,
        categoriaId: '',
      })
    }
    patch({ parcelas: geradas })
    setShowGerador(false)
  }

  const formasPagamento = cadastros?.formasPagamento ?? []
  const categorias = cadastros?.categorias ?? []
  const totalParcelas = value.parcelas.reduce((sum, p) => sum + (Number(p.valor) || 0), 0)
  const diferenca = total - totalParcelas

  return (
    <div className="card p-5 space-y-4 border-l-4 border-l-primary">
      <div>
        <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Pagamento</h3>
        <p className="text-[11px] text-text-muted mt-0.5">
          Condição de pagamento, parcelas e categoria financeira — igual ao Bling. As formas de pagamento e categorias
          abaixo vêm direto da sua conta Bling conectada.
        </p>
      </div>

      <div className="rounded-xl border border-border dark:border-border-dark p-3 grid grid-cols-2 gap-3 max-w-xs">
        <div>
          <label className="text-xs text-text-muted mb-1 block">Multa por atraso (%)</label>
          <input
            type="number" min={0} step="0.01" className="input w-full"
            value={value.multaPercentual}
            onChange={e => patch({ multaPercentual: e.target.value })}
          />
        </div>
        <div>
          <label className="text-xs text-text-muted mb-1 block">Juros de mora (% a.m.)</label>
          <input
            type="number" min={0} step="0.01" className="input w-full"
            value={value.jurosPercentual}
            onChange={e => patch({ jurosPercentual: e.target.value })}
          />
        </div>
        <p className="col-span-2 text-[10px] text-text-muted">
          Padrão de mercado (editável) — multa de até 2% e juros de 1% ao mês são os valores mais comuns em cobranças
          comerciais no Brasil; isso é regra federal (Código Civil/CDC), não varia por estado. O Bling não tem um campo
          próprio pra isso na cobrança — os valores aqui só entram como aviso no texto da parcela (observações da conta
          a receber), sem cálculo ou cobrança automática. Deixe os dois em branco pra não incluir esse aviso.
        </p>
      </div>

      {isLoading && (
        <p className="text-xs text-text-muted flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Carregando formas de pagamento e categorias do Bling…</p>
      )}
      {isError && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-900/10 p-3 flex items-start gap-2">
          <AlertCircle size={14} className="text-amber-600 mt-0.5 flex-shrink-0" />
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {(error as Error)?.message ?? 'Não foi possível carregar as formas de pagamento do Bling.'} Você ainda pode criar
            a nota sem pagamento preenchido, ou tentar de novo depois de conectar/revisar sua conta Bling.
          </p>
        </div>
      )}

      {!isLoading && !isError && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl">
            <div>
              <label className="text-xs text-text-muted mb-1 block">Condição de pagamento</label>
              <select
                className="input w-full"
                value={value.formaPagamentoPadraoId}
                onChange={e => patch({ formaPagamentoPadraoId: e.target.value })}
              >
                <option value="">Selecione uma forma de pagamento…</option>
                {formasPagamento.map(f => (
                  <option key={f.id} value={f.id}>{f.descricao}{f.condicao ? ` — ${f.condicao}` : ''}</option>
                ))}
              </select>
              <p className="text-[10px] text-text-muted mt-1">Aplicada por padrão a cada parcela nova (cada uma pode ser trocada individualmente).</p>
            </div>
            <div className="flex items-end">
              <button type="button" onClick={() => setShowGerador(v => !v)} className="btn-secondary text-xs flex items-center gap-1.5">
                <Wand2 size={13} /> Gerar parcelas
              </button>
            </div>
          </div>

          {showGerador && (
            <div className="rounded-xl border border-border dark:border-border-dark p-3 grid grid-cols-1 sm:grid-cols-[auto_auto_auto_auto] gap-2 items-end max-w-2xl">
              <div className="w-24">
                <label className="text-[11px] text-text-muted block mb-1">Parcelas</label>
                <input type="number" min={1} step="1" className="input w-full" value={value.geradorQuantidade} onChange={e => patch({ geradorQuantidade: e.target.value })} />
              </div>
              <div className="w-36">
                <label className="text-[11px] text-text-muted block mb-1">1º vencimento</label>
                <input type="date" className="input w-full" value={value.geradorPrimeiroVencimento} onChange={e => patch({ geradorPrimeiroVencimento: e.target.value })} />
              </div>
              <div className="w-28">
                <label className="text-[11px] text-text-muted block mb-1">Intervalo (dias)</label>
                <input type="number" min={0} step="1" className="input w-full" value={value.geradorIntervaloDias} onChange={e => patch({ geradorIntervaloDias: e.target.value })} />
              </div>
              <button type="button" onClick={gerarParcelas} className="btn-primary text-xs">Gerar {value.geradorQuantidade || 1}x de {formatCurrency(total / Math.max(1, Number(value.geradorQuantidade) || 1))}</button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs text-text-muted block">Parcelas</label>
              <button type="button" onClick={() => addParcela()} className="btn-secondary text-xs flex items-center gap-1.5">
                <Plus size={12} /> Adicionar parcela
              </button>
            </div>

            {value.parcelas.length === 0 ? (
              <p className="text-[11px] text-text-muted">Nenhuma parcela informada ainda — opcional, mas é o que gera a cobrança (boleto/Pix/conta a receber) no Bling.</p>
            ) : (
              <div className="space-y-2">
                {value.parcelas.map((p, idx) => {
                  const hoje = new Date().toISOString().slice(0, 10)
                  const vencida = !!p.data && p.data < hoje
                  const semFormaPagamento = !p.formaPagamentoId
                  return (
                  <div key={p.tempId}>
                  <div className="rounded-xl border border-border dark:border-border-dark p-3 grid grid-cols-1 sm:grid-cols-[auto_auto_1fr_1fr_auto_auto] gap-2 items-end">
                    <div className="w-36">
                      <label className="text-[11px] text-text-muted block mb-1">Vencimento</label>
                      <input
                        type="date"
                        className="input w-full"
                        value={p.data}
                        onChange={e => {
                          updateParcela(p.tempId, { data: e.target.value })
                          limparDiasDaParcela(p.tempId)
                        }}
                      />
                      <div className="flex items-center gap-1 mt-1">
                        <span className="text-[10px] text-text-muted whitespace-nowrap">ou em</span>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          placeholder="dias"
                          className="input w-14 !py-1 text-xs"
                          value={diasVencimento[p.tempId] ?? ''}
                          onChange={e => setDiasParaParcela(p.tempId, e.target.value)}
                        />
                        <span className="text-[10px] text-text-muted whitespace-nowrap">dias</span>
                      </div>
                    </div>
                    <div className="w-24">
                      <label className="text-[11px] text-text-muted block mb-1">Valor</label>
                      <input type="number" min={0} step="0.01" className="input w-full" value={p.valor} onChange={e => updateParcela(p.tempId, { valor: e.target.value })} />
                    </div>
                    <div>
                      <label className="text-[11px] text-text-muted block mb-1">Forma de pagamento</label>
                      <select className="input w-full" value={p.formaPagamentoId} onChange={e => updateParcela(p.tempId, { formaPagamentoId: e.target.value })}>
                        <option value="">Selecione…</option>
                        {formasPagamento.map(f => (
                          <option key={f.id} value={f.id}>{f.descricao}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] text-text-muted block mb-1">Categoria financeira</label>
                      <select className="input w-full" value={p.categoriaId} onChange={e => updateParcela(p.tempId, { categoriaId: e.target.value })}>
                        <option value="">Sem categoria</option>
                        {categorias.map(c => (
                          <option key={c.id} value={c.id}>{c.descricao}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] text-text-muted block mb-1">Observação ({idx + 1}ª)</label>
                      <input type="text" className="input w-full" value={p.observacoes} onChange={e => updateParcela(p.tempId, { observacoes: e.target.value })} />
                    </div>
                    <button type="button" onClick={() => removeParcela(p.tempId)} className="p-2 rounded-lg text-text-muted hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-error">
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {semFormaPagamento && (
                    <p className="text-[11px] text-amber-600 mt-1 pl-1">
                      Sem forma de pagamento essa parcela não vira cobrança no Bling — não vai ter boleto/Pix nem
                      aparecer na seção Cobrança da nota.
                    </p>
                  )}
                  {vencida && (
                    <p className="text-[11px] text-amber-600 mt-1 pl-1">
                      Vencimento já passou ({new Date(p.data + 'T00:00:00').toLocaleDateString('pt-BR')}) — o Bling vai
                      criar a cobrança já como vencida.
                    </p>
                  )}
                  </div>
                  )
                })}
              </div>
            )}

            {value.parcelas.length > 0 && Math.abs(diferenca) > 0.01 && (
              <p className="text-[11px] text-amber-600 mt-2">
                Soma das parcelas ({formatCurrency(totalParcelas)}) {diferenca > 0 ? 'ainda falta' : 'passa'} {formatCurrency(Math.abs(diferenca))} em relação ao total da nota ({formatCurrency(total)}).
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
