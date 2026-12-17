'use client'

import { useEffect, useRef, useState } from 'react'
import { Eraser as EraserIcon, Loader2, Undo2, RotateCcw } from 'lucide-react'
import { useMontagemStore } from '@/lib/montagem/store'
import { Toggle } from '@/components/ui/Toggle'
import { SliderField } from '@/components/ui/SliderField'

/** Maior lado, em px CSS, do quadro de edição — grande o bastante para apagar com precisão, pequeno o bastante para caber no painel lateral. */
const DISPLAY_LONG_EDGE = 320

function drawCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const cell = Math.max(4, Math.round(Math.max(w, h) / 40))
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const light = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0
      ctx.fillStyle = light ? '#f2f2f2' : '#d4d4d4'
      ctx.fillRect(x, y, Math.min(cell, w - x), Math.min(cell, h - y))
    }
  }
}

/**
 * Borracha: apaga (torna transparente) partes da arte ORIGINAL — antes de
 * upscale/remoção de fundo/borda/rotação — direto num quadro de edição 1:1
 * com a resolução nativa do arquivo. Como borda e faca são sempre geradas a
 * partir da arte original (ver `recomputeArt`/`generateCutContour` em
 * store.ts), elas já saem recalculadas a partir da arte apagada sem
 * nenhuma lógica extra aqui.
 */
export function EraserPanel() {
  const [active, setActive] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const loadedSrcRef = useRef<string | null>(null)

  const originalArt = useMontagemStore((s) => s.originalArt)
  const eraserBrushMm = useMontagemStore((s) => s.eraserBrushMm)
  const setEraserBrushMm = useMontagemStore((s) => s.setEraserBrushMm)
  const eraserHistory = useMontagemStore((s) => s.eraserHistory)
  const commitEraseStroke = useMontagemStore((s) => s.commitEraseStroke)
  const eraserUndo = useMontagemStore((s) => s.eraserUndo)
  const eraserRestoreOriginal = useMontagemStore((s) => s.eraserRestoreOriginal)
  const loading = useMontagemStore((s) => s.loading)

  // Recarrega o quadro de edição sempre que a arte original mudar "por
  // fora" (undo/restaurar, ou a arte original mudou por outro motivo) —
  // nunca pula um reload comparando com o último traço local, porque o
  // próprio commit de um traço também muda `originalArt.dataUrl` para
  // exatamente o que já está desenhado (recarregar de novo é inofensivo,
  // só redecodifica o mesmo PNG).
  useEffect(() => {
    if (!active || !originalArt) return
    const canvas = canvasRef.current
    if (!canvas) return
    if (loadedSrcRef.current === originalArt.dataUrl) return
    const img = new Image()
    img.onload = () => {
      canvas.width = originalArt.widthPx
      canvas.height = originalArt.heightPx
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      drawCheckerboard(ctx, canvas.width, canvas.height)
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(img, 0, 0)
      loadedSrcRef.current = originalArt.dataUrl
    }
    img.src = originalArt.dataUrl
  }, [active, originalArt])

  if (!originalArt) return null

  const aspect = originalArt.widthPx / originalArt.heightPx
  const displayW = aspect >= 1 ? DISPLAY_LONG_EDGE : Math.round(DISPLAY_LONG_EDGE * aspect)
  const displayH = aspect >= 1 ? Math.round(DISPLAY_LONG_EDGE / aspect) : DISPLAY_LONG_EDGE
  const mmPerPx = originalArt.widthMm / originalArt.widthPx
  const brushRadiusPx = Math.max(0.5, eraserBrushMm / mmPerPx)

  function pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  function eraseDab(ctx: CanvasRenderingContext2D, x: number, y: number) {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.arc(x, y, brushRadiusPx, 0, Math.PI * 2)
    ctx.fill()
  }

  function eraseSegment(ctx: CanvasRenderingContext2D, from: { x: number; y: number }, to: { x: number; y: number }) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y)
    const step = Math.max(1, brushRadiusPx / 2)
    const steps = Math.max(1, Math.ceil(dist / step))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      eraseDab(ctx, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (loading) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const point = pointFromEvent(e)
    if (!canvas || !ctx || !point) return
    canvas.setPointerCapture(e.pointerId)
    drawingRef.current = true
    lastPointRef.current = point
    eraseDab(ctx, point.x, point.y)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const point = pointFromEvent(e)
    if (!canvas || !ctx || !point || !lastPointRef.current) return
    eraseSegment(ctx, lastPointRef.current, point)
    lastPointRef.current = point
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastPointRef.current = null
    const canvas = canvasRef.current
    if (canvas) {
      try { canvas.releasePointerCapture(e.pointerId) } catch { /* já liberado */ }
      const dataUrl = canvas.toDataURL('image/png')
      loadedSrcRef.current = dataUrl // evita recarregar o que acabamos de desenhar
      void commitEraseStroke(dataUrl)
    }
  }

  return (
    <div className="card rounded-2xl p-4 space-y-3">
      <label className="flex items-center justify-between gap-3 cursor-pointer">
        <span className="flex items-center gap-2 font-semibold text-sm text-text-primary dark:text-stone-100">
          {loading ? <Loader2 size={16} className="animate-spin text-primary" /> : <EraserIcon size={16} className={active ? 'text-primary' : 'text-text-muted'} />}
          Borracha
        </span>
        <Toggle checked={active} onChange={setActive} disabled={loading} label="Ferramenta de borracha" />
      </label>

      {active && (
        <>
          <p className="text-[11px] text-text-muted">
            Arraste sobre a arte para apagar (deixar transparente). Trabalha sempre na arte original — borda e faca são recalculadas automaticamente a partir dela.
          </p>

          <div
            className="rounded-xl overflow-hidden border border-border dark:border-border-dark mx-auto"
            style={{ width: displayW, height: displayH, touchAction: 'none' }}
          >
            <canvas
              ref={canvasRef}
              style={{ width: displayW, height: displayH, display: 'block', cursor: 'crosshair' }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </div>

          <SliderField
            label="Tamanho do pincel"
            value={eraserBrushMm}
            min={0.5}
            max={30}
            step={0.5}
            onChange={setEraserBrushMm}
            disabled={loading}
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => eraserUndo()}
              disabled={loading || eraserHistory.length === 0}
              className="btn-secondary flex items-center justify-center gap-2 text-sm disabled:opacity-50"
            >
              <Undo2 size={14} /> Desfazer
            </button>
            <button
              onClick={() => eraserRestoreOriginal()}
              disabled={loading || eraserHistory.length === 0}
              className="btn-secondary flex items-center justify-center gap-2 text-sm disabled:opacity-50"
            >
              <RotateCcw size={14} /> Restaurar arte original
            </button>
          </div>
        </>
      )}
    </div>
  )
}
