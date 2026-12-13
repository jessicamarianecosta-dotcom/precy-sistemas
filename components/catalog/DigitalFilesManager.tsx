'use client'

import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Trash2, UploadCloud, FileText } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { supabase } from '@/lib/supabase/client'
import { DIGITAL_FILES_BUCKET, DIGITAL_FILES_MAX_SIZE } from '@/lib/catalog/digitalFiles'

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
 *
 * O binário vai direto do navegador pro Storage via signed upload URL — não
 * passa pela rota serverless da Vercel, que tem limite rígido de corpo de
 * requisição bem menor que um arquivo digital real (ver
 * app/api/produtos/arquivos-digitais/upload-url/route.ts).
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

    if (file.size > DIGITAL_FILES_MAX_SIZE) {
      toast('error', `Arquivo muito grande. Máximo ${Math.round(DIGITAL_FILES_MAX_SIZE / (1024 * 1024))}MB.`)
      if (inputRef.current) inputRef.current.value = ''
      return
    }

    setUploading(true)
    try {
      // 1) Reserva um path e pega uma signed upload URL (resposta leve, JSON).
      const startRes = await fetch('/api/produtos/arquivos-digitais/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, fileName: file.name, fileSize: file.size }),
      })
      const startJson = await startRes.json()
      if (!startRes.ok) throw new Error(startJson.error ?? 'Erro ao preparar envio')

      // 2) Envia o binário direto pro Storage (não passa pela Vercel).
      const { error: uploadError } = await supabase.storage
        .from(DIGITAL_FILES_BUCKET)
        .uploadToSignedUrl(startJson.storagePath, startJson.token, file, { contentType: startJson.mimeType })
      if (uploadError) throw new Error(uploadError.message)

      // 3) Confirma o registro (metadados) depois que o upload terminou.
      const confirmRes = await fetch('/api/produtos/arquivos-digitais', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, storagePath: startJson.storagePath, fileName: file.name, mimeType: startJson.mimeType }),
      })
      const confirmJson = await confirmRes.json()
      if (!confirmRes.ok) throw new Error(confirmJson.error ?? 'Erro ao registrar arquivo')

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
        PDF, PNG, JPG, SVG, ZIP ou arquivo editável (PSD, AI, INDD, DOC, PPT, XLS). Até {Math.round(DIGITAL_FILES_MAX_SIZE / (1024 * 1024))}MB.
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
