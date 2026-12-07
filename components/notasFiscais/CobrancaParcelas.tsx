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
 * Parcela sem forma de pagamento nunca teve conta a receber criada (ver
 * criarContasReceberDasParcelas) e não aparece aqui.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RefreshCw, FileText, QrCode, AlertCircle, CheckCircle2 } from 'lucide-react'
import { formatCurrency } from '@/lib/utils/format'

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

export function CobrancaParcelas({ invoiceId }: { invoiceId: string }) {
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

  // Nota sem nenhuma parcela com forma de pagamento (seção "Pagamento"
  // deixada em branco na criação) — não faz sentido mostrar um card vazio.
  if (!isLoading && !isError && parcelas.length === 0) return null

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
