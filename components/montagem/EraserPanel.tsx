'use client'

import { useEffect, useRef, useState } from 'react'
import { Eraser, Undo2, RotateCcw, Check, X, Loader2 } from 'lucide-react'
import { useMontagemStore } from '@/lib/montagem/store'

const MAX_DISPLAY_WIDTH = 460

/**
 * Editor de borracha: apaga manualmente (torna transparente) pedaços da arte
 * ANTES de montar — útil pra limpar sujeira, marca d'água ou sobras de fundo
 * que a remoção automática não pegou. Edita sempre `originalArt` (a arte
 * como importada, antes de rotação/borda/upscale/remoção de fundo), no
 * mesmo ponto do pipeline que "Recortar fundo automaticamente" — assim o
 * resultado continua passando pelos mesmos passos depois, sem duplicar
 * efeitos (ex: uma borda já desenhada não seria apagada e reaplicada por
 * cima, o que deixaria a imagem errada).
 */
export function EraserPanel({ onClose }: { onClose: () => void }) {
  const originalArt = useMontagemStore((s) => s.originalArt)
  const eraseOriginalArt = useMontagemStore((s) => s.eraseOriginalArt)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const historyRef = useRef<string[]>([])
  const drawingRef = useRef(false)
  const [brushSize, setBrushSize] = useState(24)
  const [canUndo, setCanUndo] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!originalArt) return
    const canvas = canvasRef.current
    if (!canvas) return
    const img = new Image()
    img.onload = () => {
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0)
      historyRef.current = [canvas.toDataURL('image/png')]
      setCanUndo(false)
      setLoaded(true)
    }
    img.src = originalArt.dataUrl
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function canvasPoint(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  function eraseAt(x: number, y: number) {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const canvasToDisplayRatio = canvas.width / canvas.getBoundingClientRect().width
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.arc(x, y, (brushSize / 2) * canvasToDisplayRatio, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return
    historyRef.current.push(canvas.toDataURL('image/png'))
    setCanUndo(true)
    drawingRef.current = true
    const { x, y } = canvasPoint(e)
    eraseAt(x, y)
    canvas.setPointerCapture(e.pointerId)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const { x, y } = canvasPoint(e)
    eraseAt(x, y)
  }

  function handlePointerUp() {
    drawingRef.current = false
  }

  function handleUndo() {
    if (historyRef.current.length <= 1) return
    historyRef.current.pop()
    const prev = historyRef.current[historyRef.current.length - 1]
    restoreFrom(prev)
    setCanUndo(historyRef.current.length > 1)
  }

  function handleReset() {
    const first = historyRef.current[0]
    historyRef.current = [first]
    restoreFrom(first)
    setCanUndo(false)
  }

  function restoreFrom(dataUrl: string) {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const img = new Image()
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0)
    }
    img.src = dataUrl
  }

  async function handleApply() {
    const canvas = canvasRef.current
    if (!canvas) return
    setBusy(true)
    try {
      await eraseOriginalArt(canvas.toDataURL('image/png'))
      onClose()
    } finally {
      setBusy(false)
    }
  }

  if (!originalArt) return null

  const displayScale = Math.min(1, MAX_DISPLAY_WIDTH / originalArt.widthPx)

  return (
    <div className="rounded-lg border border-primary/40 bg-primary-50 dark:bg-primary/10 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-semibold text-text-primary dark:text-stone-100">
          <Eraser size={14} className="text-primary" /> Borracha
        </span>
        <button onClick={onClose} className="text-text-muted hover:text-text-primary" title="Fechar">
          <X size={16} />
        </button>
      </div>

      <p className="text-[11px] text-text-muted">
        Clique e arraste sobre a arte para apagar (deixar transparente) o que está embaixo do pincel.
      </p>

      <div className="flex items-center gap-2">
        <label className="text-xs text-text-secondary dark:text-stone-400 flex-shrink-0">Tamanho do pincel</label>
        <input
          type="range" min={6} max={80} step={1} value={brushSize}
          onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
          className="flex-1 accent-primary"
        />
        <span className="text-xs text-text-muted w-8 text-right">{brushSize}px</span>
      </div>

      <div
        className="rounded-lg overflow-hidden border border-border dark:border-border-dark flex items-center justify-center"
        style={{
          backgroundImage: 'linear-gradient(45deg, #d4d4d4 25%, transparent 25%), linear-gradient(-45deg, #d4d4d4 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d4d4d4 75%), linear-gradient(-45deg, transparent 75%, #d4d4d4 75%)',
          backgroundSize: '12px 12px',
          backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
        }}
      >
        {!loaded && <div className="p-8"><Loader2 className="animate-spin text-primary" size={24} /></div>}
        <canvas
          ref={canvasRef}
          style={{ width: originalArt.widthPx * displayScale, height: originalArt.heightPx * displayScale, touchAction: 'none', cursor: 'crosshair', display: loaded ? 'block' : 'none' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button onClick={handleUndo} disabled={!canUndo || busy} className="btn-secondary flex items-center justify-center gap-1.5 text-xs disabled:opacity-40">
          <Undo2 size={14} /> Desfazer
        </button>
        <button onClick={handleReset} disabled={!canUndo || busy} className="btn-secondary flex items-center justify-center gap-1.5 text-xs disabled:opacity-40">
          <RotateCcw size={14} /> Resetar tudo
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onClose} disabled={busy} className="btn-secondary flex items-center justify-center gap-1.5 text-xs">
          Cancelar
        </button>
        <button onClick={handleApply} disabled={busy} className="btn-primary flex items-center justify-center gap-1.5 text-xs">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Aplicar
        </button>
      </div>
    </div>
  )
}
