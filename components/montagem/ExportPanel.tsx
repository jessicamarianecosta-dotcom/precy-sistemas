'use client'

import { useState } from 'react'
import { Download, FileDown, Image as ImageIcon, Loader2, Scissors } from 'lucide-react'
import { clsx } from 'clsx'
import { useMontagemStore, useMontagemComparison, useMontagemMixLayout, MIX_PRIMARY_ID } from '@/lib/montagem/store'
import { exportPng, exportTilesPng, downloadBlob, sanitizeFileNamePart } from '@/lib/montagem/exportPng'
import { exportPdf } from '@/lib/montagem/exportPdf'
import { exportCutContourPdf, exportCutContourSvg, exportTilesCutContourPdf } from '@/lib/montagem/exportCutContour'
import { tightenRollLength, tightenRollWidth } from '@/lib/montagem/packing'
import type { ImportedArt } from '@/lib/montagem/types'

type Background = 'white' | 'transparent'

export function ExportPanel() {
  const art = useMontagemStore((s) => s.art)
  const mode = useMontagemStore((s) => s.mode)
  const bobina = useMontagemStore((s) => s.bobina)
  const folha = useMontagemStore((s) => s.folha)
  const cropMarks = useMontagemStore((s) => s.cropMarks)
  const registrationMarks = useMontagemStore((s) => s.registrationMarks)
  const cutContour = useMontagemStore((s) => s.cutContour)
  const extraArts = useMontagemStore((s) => s.extraArts)
  const fileName = useMontagemStore((s) => s.fileName)
  const setFileName = useMontagemStore((s) => s.setFileName)
  const comparison = useMontagemComparison()
  const mixLayout = useMontagemMixLayout()

  const safeFileName = sanitizeFileNamePart(fileName)
  const [dpi, setDpi] = useState(300)
  const [background, setBackground] = useState<Background>('white')
  const [includeCutContour, setIncludeCutContour] = useState(true)
  const [busy, setBusy] = useState<'pdf' | 'png' | 'faca-pdf' | 'faca-svg' | 'mix' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isUnidade = mode === 'unidade'
  const margins = mode === 'folha' ? folha.margins : mode === 'bobina' ? bobina.margins : { top: 0, right: 0, bottom: 0, left: 0 }
  const spacing = mode === 'folha' ? folha.spacing : mode === 'bobina' ? bobina.spacing : { x: 0, y: 0 }
  const result = comparison?.best
  const canUseTransparent = !!art?.hasAlpha
  const effectiveBackground: Background = canUseTransparent ? background : 'white'

  // A largura/comprimento de bobina informados servem só pra calcular quantos
  // adesivos cabem — a impressão real roda noutro programa, então o arquivo
  // exportado deve ter só o tamanho de fato usado pelas colunas/linhas, não o
  // valor digitado (que é só um limite físico de referência). No modo "peça
  // única" o resultado já vem pronto (1×1, sem margem) direto da store.
  const isBobinaLengthMode = mode === 'bobina' && bobina.desiredQty == null
  const exportResult = result && mode === 'bobina'
    ? tightenRollWidth(
        isBobinaLengthMode ? tightenRollLength(result, margins.top, margins.bottom, spacing.y) : result,
        margins.left, margins.right, spacing.x,
      )
    : result
  const exportMarginLeft = margins.left
  const exportMarginTop = margins.top
  const exportSpacingX = spacing.x
  const exportSpacingY = spacing.y
  const canExport = isUnidade ? !!art : !!art && !!result?.fits

  async function handleExportPng() {
    if (!art || !exportResult) return
    setBusy('png'); setError(null)
    try {
      const blob = await exportPng(exportResult, exportMarginLeft, exportMarginTop, exportSpacingX, exportSpacingY, art.dataUrl, {
        dpi, transparentBg: effectiveBackground === 'transparent', cropMarks, registrationMarks,
      })
      downloadBlob(blob, `precy-impressao-${safeFileName}.png`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar PNG.')
    } finally {
      setBusy(null)
    }
  }

  function handleExportPdf() {
    if (!art || !exportResult) return
    setBusy('pdf'); setError(null)
    try {
      exportPdf(exportResult, exportMarginLeft, exportMarginTop, exportSpacingX, exportSpacingY, art.dataUrl, {
        cropMarks, registrationMarks, background: effectiveBackground,
        cutContour: includeCutContour ? cutContour : null,
      }, `precy-impressao-${safeFileName}.pdf`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar PDF.')
    } finally {
      setBusy(null)
    }
  }

  function handleExportFacaPdf() {
    if (!exportResult || !cutContour) return
    setBusy('faca-pdf'); setError(null)
    try {
      exportCutContourPdf(exportResult, exportMarginLeft, exportMarginTop, exportSpacingX, exportSpacingY, cutContour, `precy-faca-${safeFileName}.pdf`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar a faca.')
    } finally {
      setBusy(null)
    }
  }

  function handleExportFacaSvg() {
    if (!exportResult || !cutContour) return
    setBusy('faca-svg'); setError(null)
    try {
      exportCutContourSvg(exportResult, exportMarginLeft, exportMarginTop, exportSpacingX, exportSpacingY, cutContour, `precy-faca-${safeFileName}.svg`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar a faca.')
    } finally {
      setBusy(null)
    }
  }

  async function handleExportMix() {
    if (!art || !mixLayout) return
    setBusy('mix'); setError(null)
    try {
      const artsById = new Map<string, { art: ImportedArt; cutContour: typeof cutContour; label: string }>()
      artsById.set(MIX_PRIMARY_ID, { art, cutContour, label: safeFileName })
      for (const e of extraArts) {
        artsById.set(e.id, { art: e.art, cutContour: e.cutContour, label: sanitizeFileNamePart(e.art.name, `extra-${e.id.slice(0, 4)}`) })
      }
      for (const item of mixLayout.items) {
        if (item.tiles.length === 0) continue
        const entry = artsById.get(item.id)
        if (!entry) continue
        const blob = await exportTilesPng(
          mixLayout.containerWidthMm, mixLayout.containerHeightMm, item.tiles, entry.art.dataUrl,
          { dpi, transparentBg: entry.art.hasAlpha && effectiveBackground === 'transparent' },
        )
        downloadBlob(blob, `precy-impressao-${safeFileName}-${entry.label}.png`)
        if (entry.cutContour) {
          exportTilesCutContourPdf(
            mixLayout.containerWidthMm, mixLayout.containerHeightMm, item.tiles, entry.cutContour,
            `precy-faca-${safeFileName}-${entry.label}.pdf`,
          )
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar a mistura.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="card rounded-2xl p-4 space-y-4">
      <h3 className="font-semibold text-text-primary dark:text-stone-100 flex items-center gap-2">
        <Download size={16} className="text-primary" /> Exportar
      </h3>

      {isUnidade && (
        <p className="text-[11px] text-primary bg-primary-50 dark:bg-primary/10 rounded-lg px-2.5 py-1.5">
          Modo &ldquo;Peça única&rdquo;: baixa só esta arte (com borda/faca, se ativas), no tamanho dela mesma — sem montar em folha ou bobina.
        </p>
      )}

      <div>
        <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Nome do arquivo</label>
        <input
          type="text"
          className="input mt-1.5 w-full"
          value={fileName}
          onChange={(e) => setFileName(e.target.value)}
          placeholder="arte"
        />
        <p className="text-[11px] text-text-muted mt-1.5">
          Usado nos arquivos baixados: impressão vira <span className="font-mono">precy-impressao-{safeFileName}</span>, faca vira <span className="font-mono">precy-faca-{safeFileName}</span>.
        </p>
      </div>

      <div>
        <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Resolução PNG (DPI)</label>
        <div className="flex gap-1.5 mt-1.5">
          {[150, 300, 600].map((d) => (
            <button
              key={d}
              onClick={() => setDpi(d)}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${dpi === d ? 'bg-primary text-white border-primary' : 'border-border dark:border-border-dark text-text-secondary'}`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-text-secondary dark:text-stone-400">Fundo (PDF e PNG)</label>
        <div className="flex gap-1.5 mt-1.5">
          <button
            onClick={() => setBackground('white')}
            className={clsx(
              'flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-colors',
              effectiveBackground === 'white' ? 'bg-primary text-white border-primary' : 'border-border dark:border-border-dark text-text-secondary',
            )}
          >
            Branco
          </button>
          <button
            onClick={() => canUseTransparent && setBackground('transparent')}
            disabled={!canUseTransparent}
            className={clsx(
              'flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
              effectiveBackground === 'transparent' ? 'bg-primary text-white border-primary' : 'border-border dark:border-border-dark text-text-secondary',
            )}
          >
            Transparente
          </button>
        </div>
        {!canUseTransparent && (
          <p className="text-[11px] text-text-muted mt-1.5">
            Esta arte não tem fundo transparente. Use &ldquo;Remover fundo&rdquo; nos ajustes da arte para habilitar.
          </p>
        )}
      </div>

      {cutContour && (
        <label className="flex items-center gap-2 text-sm text-text-secondary dark:text-stone-400 cursor-pointer">
          <input type="checkbox" checked={includeCutContour} onChange={(e) => setIncludeCutContour(e.target.checked)} />
          Incluir linha de corte no PDF (junto com a arte)
        </label>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={handleExportPdf}
          disabled={!canExport || busy !== null}
          className="btn-primary flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {busy === 'pdf' ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
          PDF
        </button>
        <button
          onClick={handleExportPng}
          disabled={!canExport || busy !== null}
          className="btn-secondary flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {busy === 'png' ? <Loader2 size={16} className="animate-spin" /> : <ImageIcon size={16} />}
          PNG
        </button>
      </div>

      {cutContour && (
        <div className="border-t border-border dark:border-border-dark pt-3 space-y-2">
          <p className="text-xs font-medium text-text-secondary dark:text-stone-400 flex items-center gap-1.5">
            <Scissors size={12} className="text-primary" /> Faca separada (mesmas coordenadas da arte)
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleExportFacaPdf}
              disabled={!canExport || busy !== null}
              className="btn-secondary flex items-center justify-center gap-2 disabled:opacity-50 text-sm"
            >
              {busy === 'faca-pdf' ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
              PDF
            </button>
            <button
              onClick={handleExportFacaSvg}
              disabled={!canExport || busy !== null}
              className="btn-secondary flex items-center justify-center gap-2 disabled:opacity-50 text-sm"
            >
              {busy === 'faca-svg' ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
              SVG
            </button>
          </div>
        </div>
      )}

      {extraArts.length > 0 && mixLayout && (
        <div className="border-t border-border dark:border-border-dark pt-3 space-y-2">
          <p className="text-xs font-medium text-text-secondary dark:text-stone-400">
            Mistura de artes ({extraArts.length + 1} arte{extraArts.length + 1 > 1 ? 's' : ''} na mesma {mode === 'bobina' ? 'bobina' : 'folha'})
          </p>
          <p className="text-[11px] text-text-muted">
            Baixa um arquivo de impressão e, quando houver linha de corte, um de faca separado para cada arte da mistura — todos no mesmo tamanho de folha/bobina combinada, para ficarem alinhados ao sobrepor.
          </p>
          <button
            onClick={handleExportMix}
            disabled={busy !== null}
            className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {busy === 'mix' ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            Exportar mistura (todas as artes)
          </button>
        </div>
      )}

      {!canExport && art && <p className="text-xs text-error">Corrija a montagem para exportar.</p>}
      {error && <p className="text-xs text-error">{error}</p>}
    </div>
  )
}
