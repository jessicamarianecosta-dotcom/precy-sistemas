'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { X, Upload, FileText, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { parseProductsCsv, type ParsedCsvRow } from '@/lib/catalog/csvProductImport'

interface Props {
  companyId: string
  onClose: () => void
}

type Step = 'upload' | 'review' | 'importing' | 'done'

interface Falha {
  linha: number
  nome: string
  motivo: string
}

function fmtBRL(v: number | null) {
  if (v == null) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function ImportProductsCsvModal({ onClose }: Props) {
  const { toast } = useToast()
  const qc = useQueryClient()

  const [step, setStep] = useState<Step>('upload')
  const [filename, setFilename] = useState('')
  const [rows, setRows] = useState<ParsedCsvRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<{ criados: number; falhas: Falha[] } | null>(null)
  const [publicarCatalogo, setPublicarCatalogo] = useState(false)

  async function handleFile(file: File) {
    setError(null)
    setFilename(file.name)
    try {
      const text = await file.text()
      const result = parseProductsCsv(text)
      if (result.erroGeral) {
        setError(result.erroGeral)
        return
      }
      if (result.rows.length === 0) {
        setError('Nenhuma linha de produto encontrada no arquivo (além do cabeçalho).')
        return
      }
      setRows(result.rows)
      setStep('review')
    } catch (err) {
      setError((err as Error).message || 'Não foi possível ler o arquivo.')
    }
  }

  const validRows = rows.filter(r => r.valido)
  const invalidRows = rows.filter(r => !r.valido)

  async function handleConfirm() {
    setStep('importing')
    try {
      const payload = validRows.map(r => ({ linha: r.linha, nome: r.nome, preco: r.preco, descricao: r.descricao }))
      const res = await fetch('/api/produtos/importar-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: payload, publicarCatalogo }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error || 'Falha ao importar')

      setSummary({ criados: body.criados ?? 0, falhas: body.falhas ?? [] })
      qc.invalidateQueries({ queryKey: ['products'] })
      setStep('done')
    } catch (err) {
      toast('error', `Erro ao importar: ${(err as Error).message}`)
      setStep('review')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-background dark:bg-background-dark w-full max-w-2xl max-h-[95dvh] sm:max-h-[92vh] flex flex-col rounded-2xl shadow-modal animate-scaleIn overflow-hidden">

        {/* Header */}
        <div className="flex items-start justify-between p-4 sm:p-5 border-b border-border dark:border-border-dark flex-shrink-0"
          style={{ background: 'linear-gradient(135deg, rgba(139,108,79,0.07), rgba(184,149,106,0.04))' }}>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-text-primary dark:text-stone-100">Importar produtos</h2>
            <p className="text-xs text-text-muted mt-0.5">Envie um CSV com várias linhas e cria um produto novo pra cada uma.</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-primary-50 dark:hover:bg-white/5 text-text-muted flex-shrink-0 ml-2">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">

          {step === 'upload' && (
            <div className="space-y-3">
              <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border dark:border-border-dark rounded-2xl p-8 cursor-pointer hover:border-primary transition-colors">
                <Upload size={24} className="text-text-muted" />
                <span className="text-sm font-medium text-text-primary dark:text-stone-100">Clique para selecionar um CSV</span>
                <span className="text-xs text-text-muted text-center max-w-xs">
                  Colunas: <b>nome</b>, <b>preco</b>, <b>descricao</b> (a descrição pode ter texto longo e quebras de linha, inclusive uma tabela de preços — só colocar o texto entre aspas no CSV)
                </span>
                <input type="file" accept=".csv,text/csv" className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f) }} />
              </label>
              {error && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-error-light dark:bg-error/10 text-error-dark dark:text-error text-xs">
                  <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {step === 'review' && (
            <div className="space-y-3">
              <div className="rounded-xl bg-primary-50/50 dark:bg-primary/5 p-3 space-y-1">
                <div className="flex items-center gap-2 text-sm">
                  <FileText size={14} className="text-primary flex-shrink-0" />
                  <span className="font-medium text-text-primary dark:text-stone-100 truncate">{filename}</span>
                </div>
                <p className="text-xs text-text-secondary dark:text-stone-400">
                  {validRows.length} produto{validRows.length === 1 ? '' : 's'} pronto{validRows.length === 1 ? '' : 's'} pra criar
                  {invalidRows.length > 0 && <> · {invalidRows.length} linha{invalidRows.length === 1 ? '' : 's'} com problema (não {invalidRows.length === 1 ? 'será criada' : 'serão criadas'})</>}
                </p>
              </div>

              {invalidRows.length > 0 && (
                <div className="rounded-xl border border-error/30 p-3 space-y-1">
                  {invalidRows.map(r => (
                    <p key={r.linha} className="text-xs text-error-dark dark:text-error">
                      Linha {r.linha}: {r.motivoInvalido}
                    </p>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                {validRows.map(r => (
                  <div key={r.linha} className="rounded-xl border border-border dark:border-border-dark p-3 flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-text-primary dark:text-stone-100 truncate">{r.nome}</span>
                    <span className="text-sm text-text-secondary dark:text-stone-400 flex-shrink-0">{fmtBRL(r.preco)}</span>
                  </div>
                ))}
              </div>

              <label className="flex items-start gap-2 rounded-xl border border-border dark:border-border-dark p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={publicarCatalogo}
                  onChange={e => setPublicarCatalogo(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-sm text-text-primary dark:text-stone-100">
                  Publicar no catálogo
                  <span className="block text-xs text-text-muted font-normal mt-0.5">
                    Se marcado, os produtos criados já aparecem na loja/catálogo público. Se desmarcado, ficam ocultos até você publicar manualmente.
                  </span>
                </span>
              </label>
            </div>
          )}

          {step === 'importing' && (
            <div className="flex flex-col items-center justify-center gap-3 py-12">
              <Loader2 size={28} className="animate-spin text-primary" />
              <p className="text-sm text-text-secondary dark:text-stone-400">Criando produtos...</p>
            </div>
          )}

          {step === 'done' && summary && (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <CheckCircle2 size={32} className="text-success" />
              <p className="text-sm font-semibold text-text-primary dark:text-stone-100">Importação concluída</p>
              <div className="flex flex-wrap justify-center gap-2 text-xs">
                <span className="badge badge-primary">{summary.criados} criado{summary.criados === 1 ? '' : 's'}</span>
                {summary.falhas.length > 0 && (
                  <span className="badge badge-error">{summary.falhas.length} falhou{summary.falhas.length === 1 ? '' : 'ram'}</span>
                )}
              </div>
              {summary.falhas.length > 0 && (
                <div className="text-left w-full mt-2 space-y-1">
                  {summary.falhas.map((f, i) => (
                    <p key={i} className="text-xs text-error-dark dark:text-error">
                      Linha {f.linha} (&quot;{f.nome}&quot;): {f.motivo}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {step === 'review' && (
          <div className="flex-shrink-0 border-t border-border dark:border-border-dark p-3 sm:p-4 flex items-center justify-between gap-2">
            <button onClick={onClose} className="text-sm text-text-muted hover:text-text-primary">Cancelar</button>
            <button onClick={handleConfirm} disabled={validRows.length === 0} className="btn-primary text-sm py-2 px-4 disabled:opacity-40 disabled:cursor-not-allowed">
              Criar {validRows.length} produto{validRows.length === 1 ? '' : 's'}
            </button>
          </div>
        )}
        {step === 'done' && (
          <div className="flex-shrink-0 border-t border-border dark:border-border-dark p-3 sm:p-4 flex justify-end">
            <button onClick={onClose} className="btn-primary text-sm py-2 px-4">Concluir</button>
          </div>
        )}
      </div>
    </div>
  )
}
