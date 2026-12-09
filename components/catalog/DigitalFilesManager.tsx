'use client'

import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Trash2, UploadCloud, FileText } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'

interface DigitalFile {
  id: string
  file_name: string
  mime_type: string | null
  file_size: number
  sort_order: number
  created_at: string
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 KB'
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

/**
 * Gerenciador de arquivos digitais de um produto (Loja Digital) — upload,
 * listagem e exclusão. Os arquivos ficam em bucket privado; esta tela nunca
 * lê nem exibe a URL do Storage, só metadados (nome/tamanho).
 */
export function DigitalFilesManager({ productId }: { productId: string }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  const { data: files, isLoading } = useQuery({
    queryKey: ['product-digital-files', productId],
    queryFn: async () => {
      const res = await fetch(`/api/produtos/arquivos-digitais?productId=${productId}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao carregar arquivos')
      return json.files as DigitalFile[]
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch('/api/produtos/arquivos-digitais', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao remover arquivo')
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['product-digital-files', productId] }); toast('success', 'Arquivo removido.') },
    onError: (err: Error) => toast('error', err.message),
  })

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('productId', productId)
      const res = await fetch('/api/produtos/arquivos-digitais', { method: 'POST', body: formData })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao enviar arquivo')
      qc.invalidateQueries({ queryKey: ['product-digital-files', productId] })
      toast('success', 'Arquivo enviado!')
    } catch (err: unknown) {
      toast('error', (err as Error).message)
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="space-y-2.5">
      <input ref={inputRef} type="file" className="hidden" onChange={handleFileChange}
        accept=".pdf,.png,.jpg,.jpeg,.svg,.zip,.psd,.ai,.eps,.indd,.doc,.docx,.ppt,.pptx,.xls,.xlsx" />
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="btn-secondary text-xs flex items-center gap-1.5 disabled:opacity-50"
      >
        {uploading ? <Loader2 size={14} className="animate-spin" /> : <UploadCloud size={14} />}
        {uploading ? 'Enviando…' : 'Enviar arquivo'}
      </button>
      <p className="text-[11px] text-text-muted dark:text-stone-500">
        PDF, PNG, JPG, SVG, ZIP ou arquivo editável (PSD, AI, INDD, DOC, PPT, XLS). Até 200MB.
      </p>

      {isLoading ? (
        <p className="text-xs text-text-muted">Carregando…</p>
      ) : !files || files.length === 0 ? (
        <p className="text-xs text-text-muted">Nenhum arquivo digital cadastrado ainda.</p>
      ) : (
        <ul className="space-y-1.5">
          {files.map(f => (
            <li key={f.id} className="flex items-center justify-between gap-2 rounded-lg bg-primary-50/50 dark:bg-primary/5 px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={14} className="text-primary flex-shrink-0" />
                <span className="text-xs font-medium text-text-primary dark:text-stone-200 truncate">{f.file_name}</span>
                <span className="text-[10px] text-text-muted flex-shrink-0">{formatBytes(f.file_size)}</span>
              </div>
              <button
                type="button"
                onClick={() => { if (confirm(`Remover "${f.file_name}"?`)) deleteMutation.mutate(f.id) }}
                className="p-1.5 rounded-lg hover:bg-error-light text-text-muted hover:text-error flex-shrink-0"
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
