'use client'

import { useEffect, useRef, useState } from 'react'
import { Layers, Plus, Trash2, Scissors, Loader2, Download, FileDown, Image as ImageIcon } from 'lucide-react'
import { Toggle } from '@/components/ui/Toggle'
import { useMontagemStore } from '@/lib/montagem/store'
import { useMultiArtStore } from '@/lib/montagem/multiArtStore'
import { packMultiArt } from '@/lib/montagem/multiArt'
import { importImageFile, MontagemImportError } from '@/lib/montagem/fileImport'
import { formatMm, formatPercent } from '@/lib/montagem/units'
import { exportLayerPng, exportLayerPdf, exportLayerFacaPdf, exportLayerFacaSvg, exportCombinedPng } from '@/lib/montagem/exportMultiArt'

/**
 * "Misturar artes": várias artes diferentes montadas juntas na mesma folha
 * ou bobina (reaproveitando largura/margens/espaçamento do modo atual), cada
 * uma com sua própria quantidade. Deliberadamente um painel à parte do fluxo
 * de arte única (import/borda/remoção de fundo/faca acima) — ligar isto não
 * mexe em nada do que já funciona para quem monta só uma arte por vez.
 */
export function MultiArtPanel() {
  const mode = useMontagemStore((s) => s.mode)
  const folha = useMontagemStore((s) => s.folha)
  const bobina = useMontagemStore((s) => s.bobina)

  const enabled = useMultiArtStore((s) => s.enabled)
  const setEnabled = useMultiArtStore((s) => s.setEnabled)
  const layers = useMultiArtStore((s) => s.layers)
  const addLayer = useMultiArtStore((s) => s.addLayer)
  const removeLayer = useMultiArtStore((s) => s.removeLayer)
  const setQty = useMultiArtStore((s) => s.setQty)
  const cutContourOffsetMm = useMultiArtStore((s) => s.cutContourOffsetMm)
  const setCutContourOffsetMm = useMultiArtStore((s) => s.setCutContourOffsetMm)
  const generateCutContours = useMultiArtStore((s) => s.generateCutContours)
  const loading = useMultiArtStore((s) => s.loading)
  const error = useMultiArtStore((s) => s.error)

  const inputRef = useRef<HTMLInputElement>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // `MontagemStudio` já só renderiza este painel fora do modo "Peça única"
  // (`mode !== 'unidade'`) — não repete a checagem aqui como early return
  // pra não quebrar a ordem dos hooks abaixo (regra dos hooks do React).
  const margins = mode === 'folha' ? folha.margins : bobina.margins
  const spacing = mode === 'folha' ? folha.spacing : bobina.spacing
  const containerWidthMm = mode === 'folha' ? folha.sheetWidthMm : bobina.rollWidthMm
  const maxHeightMm = mode === 'folha'
    ? folha.sheetHeightMm
    : (bobina.desiredQty != null ? null : bobina.rollLengthMm)

  const result = packMultiArt(containerWidthMm, maxHeightMm, margins, spacing, layers)

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pxPerMm = Math.max(0.3, Math.min(2, 420 / Math.max(1, result.containerWidthMm)))
    canvas.width = Math.max(1, result.containerWidthMm * pxPerMm)
    canvas.height = Math.max(1, result.containerHeightMm * pxPerMm)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = '#D9C4A9'
    ctx.strokeRect(0, 0, canvas.width, canvas.height)
    const colors = ['#C4893A', '#4C7A6B', '#8B5CF6', '#D1495B', '#2563EB', '#B45309']
    const colorFor = (id: string) => colors[layers.findIndex((l) => l.id === id) % colors.length]
    for (const t of result.tiles) {
      ctx.fillStyle = colorFor(t.layerId) + '33'
      ctx.strokeStyle = colorFor(t.layerId)
      ctx.lineWidth = 1
      ctx.fillRect(t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
      ctx.strokeRect(t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
    }
  }, [enabled, result, layers])

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    setLocalError(null)
    for (const file of Array.from(files)) {
      try {
        const art = await importImageFile(file)
        addLayer(art)
      } catch (e) {
        setLocalError(e instanceof MontagemImportError ? e.message : `Não foi possível importar "${file.name}".`)
      }
    }
  }

  async function handleExportAll(format: 'png' | 'pdf') {
    if (!result.fits) return
    setBusy(format)
    try {
      for (const layer of layers) {
        if (layer.qty <= 0) continue
        const safeName = layer.art.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || layer.id
        if (format === 'png') {
          await exportLayerPng(result.containerWidthMm, result.containerHeightMm, layer, result.tiles, { dpi: 300, transparentBg: false }, `precy-impressao-${safeName}.png`)
        } else {
          exportLayerPdf(result.containerWidthMm, result.containerHeightMm, layer, result.tiles, 'white', `precy-impressao-${safeName}.pdf`)
        }
        if (layer.cutContour) {
          if (format === 'png') {
            exportLayerFacaSvg(result.containerWidthMm, result.containerHeightMm, layer, result.tiles, `precy-faca-${safeName}.svg`)
          } else {
            exportLayerFacaPdf(result.containerWidthMm, result.containerHeightMm, layer, result.tiles, `precy-faca-${safeName}.pdf`)
          }
        }
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Falha ao exportar.')
    } finally {
      setBusy(null)
    }
  }

  async function handleExportCombined() {
    if (!result.fits) return
    setBusy('combined')
    try {
      await exportCombinedPng(result.containerWidthMm, result.containerHeightMm, layers, result.tiles, { dpi: 150, transparentBg: false }, `precy-folha-completa-${Date.now()}.png`)
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Falha ao exportar.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="card rounded-2xl p-4 space-y-3">
      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <span className="flex items-center gap-2 font-semibold text-sm text-text-primary dark:text-stone-100">
          <Layers size={16} className={enabled ? 'text-primary' : 'text-text-muted'} />
          Misturar artes na mesma folha/bobina
        </span>
        <Toggle checked={enabled} onChange={setEnabled} label="Misturar artes" />
      </label>

      {!enabled && (
        <p className="text-[11px] text-text-muted">
          Ligue para montar várias artes diferentes (cada uma com sua própria quantidade) juntas na mesma folha ou bobina — a impressão e a faca saem separadas por arte, prontas pra imprimir/cortar cada uma na sua vez.
        </p>
      )}

      {enabled && (
        <>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} />
          <button
            onClick={() => inputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold border border-dashed border-primary/50 text-primary hover:bg-primary-50"
          >
            <Plus size={14} /> Adicionar arte
          </button>

          {layers.length === 0 && (
            <p className="text-xs text-text-muted text-center py-2">Nenhuma arte adicionada ainda.</p>
          )}

          <div className="space-y-2 max-h-72 overflow-auto">
            {layers.map((l) => (
              <div key={l.id} className="flex items-center gap-2 rounded-lg border border-border dark:border-border-dark p-2">
                <img src={l.art.dataUrl} alt={l.art.name} className="w-10 h-10 object-contain rounded bg-stone-100 dark:bg-stone-900 flex-shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium truncate text-text-primary dark:text-stone-100">{l.art.name}</p>
                  <p className="text-[11px] text-text-muted">{formatMm(l.art.widthMm, 'mm')} × {formatMm(l.art.heightMm, 'mm')}{l.cutContour && ' · faca gerada'}</p>
                </div>
                <input
                  type="number" min={0} value={l.qty}
                  onChange={(e) => setQty(l.id, parseInt(e.target.value, 10) || 0)}
                  className="input w-16 text-center py-1 text-xs flex-shrink-0"
                  title="Quantidade"
                />
                <button onClick={() => removeLayer(l.id)} className="text-error flex-shrink-0 p-1" title="Remover">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          {layers.length > 0 && (
            <>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Distância da faca (todas as artes)</label>
                  <input
                    type="range" min={0} max={15} step={0.5} value={cutContourOffsetMm}
                    onChange={(e) => setCutContourOffsetMm(parseFloat(e.target.value))}
                    className="w-full accent-primary"
                  />
                </div>
                <span className="text-xs text-text-muted w-12 text-right">{cutContourOffsetMm.toFixed(1)}mm</span>
              </div>
              <button
                onClick={() => generateCutContours()}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-semibold border border-border dark:border-border-dark text-text-primary dark:text-stone-100 hover:border-primary disabled:opacity-50"
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : <Scissors size={14} className="text-primary" />}
                Gerar linha de corte de todas
              </button>

              <canvas ref={canvasRef} className="w-full rounded-lg border border-border dark:border-border-dark" />

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div><div className="text-text-secondary dark:text-stone-400">Total de peças</div><div className="text-base font-bold text-primary">{result.tiles.length}</div></div>
                <div><div className="text-text-secondary dark:text-stone-400">Aproveitamento</div><div className="text-base font-bold text-primary">{formatPercent(result.utilizationPct)}</div></div>
              </div>

              {!result.fits && result.reason && (
                <p className="text-xs text-error bg-error-light rounded-lg px-3 py-2">{result.reason}</p>
              )}

              {result.fits && (
                <div className="border-t border-border dark:border-border-dark pt-3 space-y-2">
                  <p className="text-xs font-medium text-text-secondary dark:text-stone-400">Exportar — um arquivo de impressão e um de faca por arte</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => handleExportAll('pdf')} disabled={busy !== null} className="btn-primary flex items-center justify-center gap-2 text-sm disabled:opacity-50">
                      {busy === 'pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} PDF
                    </button>
                    <button onClick={() => handleExportAll('png')} disabled={busy !== null} className="btn-secondary flex items-center justify-center gap-2 text-sm disabled:opacity-50">
                      {busy === 'png' ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />} PNG
                    </button>
                  </div>
                  <button onClick={handleExportCombined} disabled={busy !== null} className="w-full flex items-center justify-center gap-2 py-1.5 rounded-lg text-xs font-medium text-text-secondary dark:text-stone-400 border border-border dark:border-border-dark disabled:opacity-50">
                    {busy === 'combined' ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Baixar prévia da folha completa (conferência)
                  </button>
                </div>
              )}
            </>
          )}

          {(localError || error) && <p className="text-xs text-error">{localError || error}</p>}
        </>
      )}
    </div>
  )
}
