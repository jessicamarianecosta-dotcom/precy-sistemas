'use client'

/**
 * Seção "Cobrança" das telas de nota fiscal (avulsa e por pedido) —
 * mostra o boleto/Pix de cada parcela, gerado pela conta a receber criada
 * no Bling junto com a nota (ver lib/notasFiscais/pagamento.ts).
 *
 * O link pode não estar pronto no instante em que a nota é criada
 * (confirmado no comentário de criarContasReceberDasParcelas), então essa
 * tela re-consulta sozinha ao carregar — e de novo a cada "Atualizar
 * cobrança" — qualquer parcela que já tenha conta a receber no Bling mas
 * ainda não tenha link nenhum (ver GET /api/notas-fiscais/[id]/parcelas).
 *
 * Nota sem NENHUMA parcela acontece sempre que a seção "Pagamento" foi
 * deixada sem forma de pagamento escolhida — a parcela é descartada em
 * silêncio nessa hora (ver pagamentoParaDetalheServidor), sem nenhum aviso
 * na tela de criação. Pra não deixar a nota sem jeito de gerar boleto/Pix
 * depois (já que ela pode já estar autorizada na SEFAZ, sem como refazer),
 * esse card mostra, nesse caso, um formulário mínimo que cria a cobrança
 * agora via POST /api/notas-fiscais/[id]/parcelas.
 */

import { useState } from 'react'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { Loader2, RefreshCw, FileText, QrCode, AlertCircle, CheckCircle2, Plus } from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'
import { useToast } from '@/components/ui/Toaster'

/** Código de situação "recebido" da conta a receber — ver SITUACAO_CONTA_RECEBER_PAGA em lib/notasFiscais/blingClient.ts. */
const SITUACAO_PAGA = '2'

interface Parcela {
  id: string
  vencimento: string
  valor: number
  forma_pagamento_nome: string | null
  categoria_nome: string | null
  bling_conta_receber_id: string | null
  link_boleto: string | null
  link_qrcode_pix: string | null
  situacao: string | null
  error_message: string | null
  paid_at: string | null
}

interface FormaPagamento { id: number; descricao: string }

function NovaCobrancaForm({ invoiceId, totalPadrao, onCriada }: { invoiceId: string; totalPadrao?: number; onCriada: () => void }) {
  const { toast } = useToast()
  const hoje = new Date().toISOString().slice(0, 10)
  const [vencimento, setVencimento] = useState(hoje)
  const [valor, setValor] = useState(totalPadrao ? String(totalPadrao) : '')
  const [formaPagamentoId, setFormaPagamentoId] = useState('')

  const { data: cadastros, isLoading: carregandoFormas } = useQuery<{ formasPagamento: FormaPagamento[] }>({
    queryKey: ['notas_fiscais_cadastros_bling'],
    queryFn: async () => {
      const res = await fetch('/api/notas-fiscais/cadastros-bling')
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error || 'Falha ao buscar formas de pagamento no Bling')
      return body
    },
    retry: false,
  })

  const criarMutation = useMutation({
    mutationFn: async () => {
      if (!formaPagamentoId) throw new Error('Selecione a forma de pagamento')
      if (!(Number(valor) > 0)) throw new Error('Informe um valor válido')
      const res = await fetch(`/api/notas-fiscais/${invoiceId}/parcelas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parcelas: [{ data: vencimento, valor: Number(valor), formaPagamentoId: Number(formaPagamentoId) }] }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error || 'Falha ao gerar a cobrança')
      return body
    },
    onSuccess: () => {
      toast('success', 'Cobrança gerada no Bling.')
      onCriada()
    },
    onError: (err: Error) => toast('error', err.message),
  })

  const vencida = vencimento < hoje

  return (
    <div className="rounded-xl border border-dashed border-border dark:border-border-dark p-3 space-y-2">
      <p className="text-[11px] text-text-muted">
        Essa nota ainda não tem cobrança no Bling — preencha abaixo pra gerar o boleto/Pix dessa parcela agora.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-[auto_auto_1fr_auto] gap-2 items-end">
        <div className="w-36">
          <label className="text-[11px] text-text-muted block mb-1">Vencimento</label>
          <input type="date" className="input w-full" value={vencimento} onChange={e => setVencimento(e.target.value)} />
        </div>
        <div className="w-24">
          <label className="text-[11px] text-text-muted block mb-1">Valor</label>
          <input type="number" min={0} step="0.01" className="input w-full" value={valor} onChange={e => setValor(e.target.value)} />
        </div>
        <div>
          <label className="text-[11px] text-text-muted block mb-1">Forma de pagamento</label>
          <select className="input w-full" value={formaPagamentoId} onChange={e => setFormaPagamentoId(e.target.value)} disabled={carregandoFormas}>
            <option value="">{carregandoFormas ? 'Carregando…' : 'Selecione…'}</option>
            {(cadastros?.formasPagamento ?? []).map(f => (
              <option key={f.id} value={f.id}>{f.descricao}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => criarMutation.mutate()}
          disabled={criarMutation.isPending}
          className="btn-primary text-xs flex items-center gap-1.5"
        >
          {criarMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
          Gerar cobrança
        </button>
      </div>
      {vencida && (
        <p className="text-[11px] text-amber-600">Esse vencimento já passou — o Bling vai criar a cobrança já como vencida.</p>
      )}
    </div>
  )
}

export function CobrancaParcelas({ invoiceId, totalPadrao }: { invoiceId: string; totalPadrao?: number }) {
  const queryClient = useQueryClient()
  const queryKey = ['notas_fiscais_parcelas', invoiceId]

  const { data, isLoading, isFetching, isError, error } = useQuery<{ parcelas: Parcela[] }>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/notas-fiscais/${invoiceId}/parcelas`)
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error || 'Falha ao carregar as parcelas')
      return body
    },
  })

  const parcelas = data?.parcelas ?? []

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-semibold text-text-primary dark:text-stone-100">Cobrança</h3>
          <p className="text-[11px] text-text-muted mt-0.5">
            Boleto/Pix de cada parcela, gerados na conta Bling conectada — o link pode levar um instante a mais pra
            ficar pronto depois de criar a nota.
          </p>
        </div>
        <button
          type="button"
          onClick={() => queryClient.invalidateQueries({ queryKey })}
          disabled={isFetching}
          className="btn-secondary text-xs flex items-center gap-1.5"
        >
          {isFetching ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Atualizar cobrança
        </button>
      </div>

      {isLoading && (
        <p className="text-xs text-text-muted flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Carregando parcelas…</p>
      )}

      {isError && (
        <p className="text-xs text-error">{(error as Error)?.message ?? 'Falha ao carregar as parcelas.'}</p>
      )}

      {!isLoading && !isError && parcelas.length === 0 && (
        <NovaCobrancaForm
          invoiceId={invoiceId}
          totalPadrao={totalPadrao}
          onCriada={() => {
            queryClient.invalidateQueries({ queryKey })
            queryClient.invalidateQueries({ queryKey: ['fiscal_invoices'] })
          }}
        />
      )}

      {!isLoading && parcelas.length > 0 && (
        <div className="space-y-2">
          {parcelas.map(p => (
            <div key={p.id} className="rounded-xl border border-border dark:border-border-dark p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0 text-xs">
                <p className="text-text-primary dark:text-stone-100 font-medium">
                  {formatCurrency(p.valor)} — vence {new Date(`${p.vencimento}T00:00:00`).toLocaleDateString('pt-BR')}
                </p>
                <p className="text-text-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span>
                    {p.forma_pagamento_nome ?? 'Forma de pagamento não identificada'}
                    {p.categoria_nome ? ` · ${p.categoria_nome}` : ''}
                    {p.situacao && p.situacao !== SITUACAO_PAGA ? ` · situação Bling: ${p.situacao}` : ''}
                  </span>
                  {p.situacao === SITUACAO_PAGA && (
                    <span className="inline-flex items-center gap-1 text-success font-medium">
                      <CheckCircle2 size={11} /> Pago
                    </span>
                  )}
                </p>
                {p.error_message && <p className="text-error mt-0.5">{p.error_message}</p>}
                {!p.bling_conta_receber_id && !p.error_message && (
                  <p className="text-amber-600 mt-0.5 flex items-center gap-1"><AlertCircle size={11} /> Conta a receber não criada no Bling para esta parcela</p>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {p.link_boleto && (
                  <a href={p.link_boleto} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs flex items-center gap-1.5">
                    <FileText size={12} /> Boleto
                  </a>
                )}
                {p.link_qrcode_pix && (
                  <a href={p.link_qrcode_pix} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs flex items-center gap-1.5">
                    <QrCode size={12} /> Pix
                  </a>
                )}
                {p.bling_conta_receber_id && !p.link_boleto && !p.link_qrcode_pix && !p.error_message && (
                  <span className="text-[11px] text-text-muted">Gerando cobrança no Bling…</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
