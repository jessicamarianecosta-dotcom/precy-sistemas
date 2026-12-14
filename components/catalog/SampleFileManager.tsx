'use client'

import { useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Trash2, UploadCloud, FileText, Copy } from 'lucide-react'
import { useToast } from '@/components/ui/Toaster'
import { SAMPLE_FILE_MAX_SIZE } from '@/lib/catalog/sampleFiles'

/**
 * Folha/página de teste pública de um produto — um único PDF/imagem que
 * qualquer pessoa pode baixar pelo link, sem precisar comprar. Diferente dos
 * arquivos digitais (DigitalFilesManager): bucket público, upload direto
 * (sem signed URL) já que o arquivo é sempre pequeno (uma página).
 */
export function SampleFileManager({ productId, storeSlug }: { productId: string; storeSlug?: string | null }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  // Link compartilhado é a página do produto na loja (não o arquivo cru):
  // lá já tem o botão "Baixar página de teste", além de descrição, preço e
  // o botão de comprar — mais útil pra mandar pro cliente do que um link
  // direto pro PDF/imagem.
  const productPageUrl = storeSlug && typeof window !== 'undefined'
    ? `${window.location.origin}/loja/${storeSlug}/produto/${productId}`
    : null

  const { data, isLoading } = useQuery({
    queryKey: ['product-sample-file', productId],
    queryFn: async () => {
      const res = await fetch(`/api/produtos/arquivo-teste?productId=${productId}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao carregar folha de teste')
      return json as { sampleFileUrl: string | null; sampleFileName: string | null }
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/produtos/arquivo-teste', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao remover folha de teste')
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['product-sample-file', productId] }); toast('success', 'Folha de teste removida.') },
    onError: (err: Error) => toast('error', err.message),
  })

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > SAMPLE_FILE_MAX_SIZE) {
      toast('error', `Arquivo muito grande. Máximo ${Math.round(SAMPLE_FILE_MAX_SIZE / (1024 * 1024))}MB.`)
      if (inputRef.current) inputRef.current.value = ''
      return
    }

    setUploading(true)
    try {
      const form = new FormData()
      form.append('productId', productId)
      form.append('file', file)
      const res = await fetch('/api/produtos/arquivo-teste', { method: 'POST', body: form })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Erro ao enviar folha de teste')

      qc.invalidateQueries({ queryKey: ['product-sample-file', productId] })
      toast('success', 'Folha de teste enviada!')
    } catch (err: unknown) {
      toast('error', (err as Error).message)
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const linkInputRef = useRef<HTMLInputElement>(null)

  async function copyLink() {
    if (!productPageUrl) return
    try {
      await navigator.clipboard.writeText(productPageUrl)
      toast('success', 'Link copiado!')
    } catch {
      // Clipboard API pode falhar em alguns navegadores/webviews — seleciona
      // o texto do campo visível pra pessoa copiar manualmente (Ctrl+C / segurar e copiar).
      linkInputRef.current?.select()
      toast('error', 'Não deu pra copiar automático. O link já está selecionado, copie manualmente.')
    }
  }

  return (
    <div className="space-y-2.5">
      <input ref={inputRef} type="file" className="hidden" onChange={handleFileChange} accept=".pdf,.png,.jpg,.jpeg,.webp" />
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="btn-secondary text-xs flex items-center gap-1.5 disabled:opacity-50"
      >
        {uploading ? <Loader2 size={14} className="animate-spin" /> : <UploadCloud size={14} />}
        {uploading ? 'Enviando…' : data?.sampleFileUrl ? 'Substituir folha de teste' : 'Enviar folha de teste'}
      </button>
      <p className="text-[11px] text-text-muted dark:text-stone-500">
        PDF, PNG, JPG ou WEBP. Até {Math.round(SAMPLE_FILE_MAX_SIZE / (1024 * 1024))}MB. É pública — qualquer pessoa com o link consegue baixar, mesmo sem comprar.
      </p>

      {isLoading ? (
        <p className="text-xs text-text-muted">Carregando…</p>
      ) : !data?.sampleFileUrl ? (
        <p className="text-xs text-text-muted">Nenhuma folha de teste cadastrada ainda.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-primary-50/50 dark:bg-primary/5 px-2.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText size={14} className="text-primary flex-shrink-0" />
              <span className="text-xs font-medium text-text-primary dark:text-stone-200 truncate">{data.sampleFileName}</span>
            </div>
            <button
              type="button"
              onClick={() => { if (confirm('Remover a folha de teste?')) deleteMutation.mutate() }}
              title="Remover"
              className="p-1.5 rounded-lg hover:bg-error-light text-text-muted hover:text-error flex-shrink-0"
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-text-secondary dark:text-stone-400 mb-1">
              Link para compartilhar (página do produto na loja)
            </label>
            {productPageUrl ? (
              <div className="flex items-center gap-1.5">
                <input
                  ref={linkInputRef}
                  type="text"
                  readOnly
                  value={productPageUrl}
                  onFocus={e => e.target.select()}
                  className="input text-xs flex-1 min-w-0"
                />
                <button type="button" onClick={copyLink} title="Copiar link" className="btn-secondary px-2.5 py-2 flex-shrink-0">
                  <Copy size={14} />
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-text-muted dark:text-stone-500">
                Publique o produto no Catálogo Online pra gerar o link da página na loja.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
