'use client'

import { useState } from 'react'
import { useParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { Download, AlertTriangle, FileText, Loader2 } from 'lucide-react'

interface FileRow {
  deliveryId: string
  fileName: string
  fileSize: number
  productName: string
  variantLabel: string | null
  downloadCount: number
}

interface ApiResponse {
  order: { order_number: string; payment_status: string }
  company: { name: string; logo_url: string | null; primary_color: string; secondary_color: string }
  files: FileRow[]
}

function formatBytes(bytes: number) {
  if (!bytes) return ''
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

export default function MeusArquivosPage() {
  const params = useParams()
  const token = String(params.token ?? '')
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const { data, isLoading, error } = useQuery<ApiResponse>({
    queryKey: ['loja-meus-arquivos', token],
    enabled: !!token,
    queryFn: async () => {
      const res = await fetch(`/api/loja/meus-arquivos/${token}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Não encontrado')
      return json
    },
    retry: false,
  })

  async function handleDownload(deliveryId: string) {
    setDownloadingId(deliveryId)
    try {
      const res = await fetch(`/api/loja/meus-arquivos/${token}/baixar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliveryId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Erro ao baixar arquivo')
      window.location.href = json.url
    } catch (err) {
      alert((err as Error).message)
    } finally {
      setDownloadingId(null)
    }
  }

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">Carregando…</div>
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-2 p-6 text-center">
        <AlertTriangle size={32} className="text-red-500" />
        <p className="text-sm text-stone-600 dark:text-stone-300">{(error as Error)?.message || 'Não encontrado'}</p>
      </div>
    )
  }

  const { order, company, files } = data

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 py-6 px-4">
      <div className="max-w-md mx-auto space-y-3">
        <div className="bg-white dark:bg-stone-900 rounded-2xl p-5 shadow-sm text-center space-y-2">
          {company.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logo_url} alt={company.name} className="h-12 mx-auto object-contain" />
          ) : (
            <div className="w-12 h-12 rounded-xl mx-auto flex items-center justify-center text-white font-bold text-lg" style={{ background: company.primary_color }}>
              {company.name.charAt(0).toUpperCase()}
            </div>
          )}
          <p className="text-sm font-semibold text-stone-800 dark:text-stone-100">{company.name}</p>
          <p className="text-xs text-stone-400">Pedido {order.order_number}</p>
        </div>

        <div className="bg-white dark:bg-stone-900 rounded-2xl p-5 shadow-sm space-y-3">
          <p className="text-xs uppercase tracking-widest text-stone-400 font-semibold text-center">Seus arquivos</p>
          {files.length === 0 ? (
            <p className="text-sm text-stone-500 text-center py-4">Nenhum arquivo disponível para este pedido ainda.</p>
          ) : (
            <ul className="space-y-2">
              {files.map(f => (
                <li key={f.deliveryId} className="flex items-center justify-between gap-2 rounded-xl border border-stone-100 dark:border-stone-800 p-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText size={18} className="flex-shrink-0" style={{ color: company.primary_color }} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-800 dark:text-stone-100 truncate">{f.fileName}</p>
                      <p className="text-[11px] text-stone-400">
                        {f.productName}{f.variantLabel ? ` · ${f.variantLabel}` : ''}{f.fileSize ? ` · ${formatBytes(f.fileSize)}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDownload(f.deliveryId)}
                    disabled={downloadingId === f.deliveryId}
                    className="flex-shrink-0 p-2.5 rounded-xl text-white disabled:opacity-60"
                    style={{ background: company.primary_color }}
                  >
                    {downloadingId === f.deliveryId ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="text-[11px] text-stone-400 text-center px-4">
          Guarde este link — você pode voltar aqui para baixar seus arquivos novamente quando quiser.
        </p>
      </div>
    </div>
  )
}
