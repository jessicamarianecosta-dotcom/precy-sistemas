'use client'

import { useEffect, useRef } from 'react'
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react'
import { useMontagemStore, useMontagemComparison, useMontagemMixLayout, MIX_PRIMARY_ID } from '@/lib/montagem/store'
import { computeContourTilePaths, computeCropMarks, computeRegistrationMarks, computeTilePositions } from '@/lib/montagem/layout'
import { REGISTRATION_MARKS_FEATURE_ENABLED } from '@/lib/montagem/featureFlags'

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar imagem.'))
    img.src = src
  })
}

const RULER_SIZE = 20

/** Padrão quadriculado (convenção universal de "fundo transparente") desenhado atrás de cada peça, pra deixar visível onde a arte é transparente de verdade (ex: pra conferir o tamanho de uma borda branca) — a folha/bobina física continua branca, isso é só um guia visual. */
function drawCheckerboard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const cell = 6
  for (let yy = 0; yy < h; yy += cell) {
    for (let xx = 0; xx < w; xx += cell) {
      const light = (Math.floor(xx / cell) + Math.floor(yy / cell)) % 2 === 0
      ctx.fillStyle = light ? '#f2f2f2' : '#d4d4d4'
      ctx.fillRect(x + xx, y + yy, Math.min(cell, w - xx), Math.min(cell, h - yy))
    }
  }
}

export function CanvasPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  // Cache do bitmap já decodificado da arte, pra não decodificar de novo a
  // cada re-render (zoom, margens, espaçamento, marcas de corte etc. mudam
  // bem mais vezes do que a arte em si — decodificar um PNG grande, já
  // melhorado/upscalado, a cada tecla digitada é o que trava a interface).
  // `loadId` descarta um onload que chegue atrasado depois que a arte já
  // mudou de novo nesse meio tempo (evita desenhar uma imagem antiga).
  const imageCacheRef = useRef<{ src: string; img: HTMLImageElement } | null>(null)
  const mixImageCacheRef = useRef<Map<string, { src: string; img: HTMLImageElement }>>(new Map())
  const loadIdRef = useRef(0)
  const art = useMontagemStore((s) => s.art)
  const mode = useMontagemStore((s) => s.mode)
  const bobina = useMontagemStore((s) => s.bobina)
  const folha = useMontagemStore((s) => s.folha)
  const cropMarks = useMontagemStore((s) => s.cropMarks)
  const registrationMarks = useMontagemStore((s) => s.registrationMarks)
  const cutContour = useMontagemStore((s) => s.cutContour)
  const extraArts = useMontagemStore((s) => s.extraArts)
  const zoom = useMontagemStore((s) => s.zoom)
  const setZoom = useMontagemStore((s) => s.setZoom)
  const comparison = useMontagemComparison()
  const mixLayout = useMontagemMixLayout()

  const ZERO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 }
  const ZERO_SPACING = { x: 0, y: 0 }
  const margins = mode === 'folha' ? folha.margins : mode === 'bobina' ? bobina.margins : ZERO_MARGINS
  const spacing = mode === 'folha' ? folha.spacing : mode === 'bobina' ? bobina.spacing : ZERO_SPACING

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const result = comparison?.best
    const fallbackW = mode === 'folha' ? folha.sheetWidthMm : mode === 'bobina' ? bobina.rollWidthMm : (art?.widthMm ?? 100)
    const fallbackH = mode === 'folha' ? folha.sheetHeightMm : mode === 'bobina' ? (bobina.rollLengthMm ?? 300) : (art?.heightMm ?? 100)
    const containerW = mixLayout?.containerWidthMm ?? result?.containerWidthMm ?? fallbackW
    const containerH = mixLayout?.containerHeightMm ?? result?.containerHeightMm ?? fallbackH

    // px por mm na tela: zoom é um fator relativo a "1mm = 2px" (base legível).
    const basePxPerMm = 2
    const pxPerMm = basePxPerMm * zoom

    const width = Math.max(1, Math.round(containerW * pxPerMm)) + RULER_SIZE
    const height = Math.max(1, Math.round(containerH * pxPerMm)) + RULER_SIZE
    const dpr = window.devicePixelRatio || 1
    canvas.width = width * dpr
    canvas.height = height * dpr
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    // Réguas
    ctx.fillStyle = '#F5F0EB'
    ctx.fillRect(0, 0, width, RULER_SIZE)
    ctx.fillRect(0, 0, RULER_SIZE, height)
    ctx.fillStyle = '#8B6C4F'
    ctx.font = '9px sans-serif'
    ctx.textBaseline = 'middle'
    const stepMm = pxPerMm > 4 ? 10 : pxPerMm > 1.5 ? 50 : 100
    for (let m = 0; m <= containerW; m += stepMm) {
      const x = RULER_SIZE + m * pxPerMm
      ctx.beginPath(); ctx.moveTo(x, RULER_SIZE - 5); ctx.lineTo(x, RULER_SIZE); ctx.strokeStyle = '#8B6C4F'; ctx.stroke()
      ctx.fillText(String(m), x + 2, RULER_SIZE / 2)
    }
    for (let m = 0; m <= containerH; m += stepMm) {
      const y = RULER_SIZE + m * pxPerMm
      ctx.beginPath(); ctx.moveTo(RULER_SIZE - 5, y); ctx.lineTo(RULER_SIZE, y); ctx.stroke()
      ctx.save(); ctx.translate(2, y + 2); ctx.fillText(String(m), 0, 0); ctx.restore()
    }

    ctx.translate(RULER_SIZE, RULER_SIZE)

    // Fundo do container (folha/bobina)
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#D9C4A9'
    ctx.lineWidth = 1
    ctx.fillRect(0, 0, containerW * pxPerMm, containerH * pxPerMm)
    ctx.strokeRect(0, 0, containerW * pxPerMm, containerH * pxPerMm)

    // Margens (linha tracejada)
    ctx.save()
    ctx.setLineDash([4, 3])
    ctx.strokeStyle = '#C4893A'
    ctx.strokeRect(
      margins.left * pxPerMm,
      margins.top * pxPerMm,
      (containerW - margins.left - margins.right) * pxPerMm,
      (containerH - margins.top - margins.bottom) * pxPerMm,
    )
    ctx.restore()

    if (mixLayout && art) {
      // Mistura de artes diferentes na mesma folha/bobina: cada arte usa seu
      // próprio bitmap e sua própria linha de corte, posicionadas pelas
      // "prateleiras" de `packMultiShelf` — totalmente à parte do caminho de
      // arte única logo abaixo, que continua intacto quando não há mistura.
      const artsById = new Map(extraArts.map((e) => [e.id, e.art]))
      artsById.set(MIX_PRIMARY_ID, art)
      const contoursById = new Map(extraArts.map((e) => [e.id, e.cutContour]))
      contoursById.set(MIX_PRIMARY_ID, cutContour)

      const drawMixed = () => {
        for (const itemResult of mixLayout.items) {
          const itemArt = artsById.get(itemResult.id)
          const cachedEntry = mixImageCacheRef.current.get(itemResult.id)
          const img = cachedEntry?.img
          if (!itemArt || !img || itemResult.tiles.length === 0) continue
          for (const t of itemResult.tiles) {
            const tx = t.xMm * pxPerMm, ty = t.yMm * pxPerMm, tw = t.widthMm * pxPerMm, th = t.heightMm * pxPerMm
            if (itemArt.hasAlpha) drawCheckerboard(ctx, tx, ty, tw, th)
            ctx.drawImage(img, tx, ty, tw, th)
            ctx.strokeStyle = 'rgba(139,108,79,0.25)'
            ctx.lineWidth = 0.5
            ctx.strokeRect(tx, ty, tw, th)
          }
          const contour = contoursById.get(itemResult.id)
          if (contour) {
            const paths = computeContourTilePaths(itemResult.tiles, contour)
            ctx.strokeStyle = '#FF00FF'
            ctx.lineWidth = 1
            for (const path of paths) {
              if (path.length < 2) continue
              ctx.beginPath()
              ctx.moveTo(path[0].x * pxPerMm, path[0].y * pxPerMm)
              for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x * pxPerMm, path[i].y * pxPerMm)
              ctx.closePath()
              ctx.stroke()
            }
          }
        }
      }

      const needed = mixLayout.items.filter((r) => r.tiles.length > 0)
      const missing = needed.filter((r) => {
        const a = artsById.get(r.id)
        const cached = a ? mixImageCacheRef.current.get(r.id) : undefined
        return !a || !cached || cached.src !== a.dataUrl
      })
      if (missing.length === 0) {
        drawMixed()
      } else {
        const myLoadId = ++loadIdRef.current
        Promise.all(missing.map(async (r) => {
          const a = artsById.get(r.id)!
          const img = await loadImageEl(a.dataUrl)
          return { id: r.id, src: a.dataUrl, img }
        })).then((loaded) => {
          if (loadIdRef.current !== myLoadId) return
          for (const { id, src, img } of loaded) mixImageCacheRef.current.set(id, { src, img })
          drawMixed()
        }).catch(() => { /* falha ao carregar alguma arte da mistura — ignora, prévia fica incompleta até recarregar */ })
      }
    } else if (result?.fits && art) {
      const tiles = computeTilePositions(result, margins.left, margins.top, spacing.x, spacing.y)

      const drawTiles = (img: HTMLImageElement) => {
        for (const t of tiles) {
          const tx = t.xMm * pxPerMm, ty = t.yMm * pxPerMm, tw = t.widthMm * pxPerMm, th = t.heightMm * pxPerMm
          if (art.hasAlpha) drawCheckerboard(ctx, tx, ty, tw, th)
          ctx.drawImage(img, tx, ty, tw, th)
          ctx.strokeStyle = 'rgba(139,108,79,0.25)'
          ctx.lineWidth = 0.5
          ctx.strokeRect(tx, ty, tw, th)
        }
        if (cropMarks.enabled) {
          const marks = computeCropMarks(tiles, cropMarks.markLengthMm, cropMarks.markOffsetMm)
          ctx.strokeStyle = '#2C2018'
          ctx.lineWidth = 0.75
          for (const m of marks) {
            ctx.beginPath()
            ctx.moveTo(m.x1Mm * pxPerMm, m.y1Mm * pxPerMm)
            ctx.lineTo(m.x2Mm * pxPerMm, m.y2Mm * pxPerMm)
            ctx.stroke()
          }
        }

        if (cutContour) {
          const paths = computeContourTilePaths(tiles, cutContour)
          ctx.strokeStyle = '#FF00FF'
          ctx.lineWidth = 1
          for (const path of paths) {
            if (path.length < 2) continue
            ctx.beginPath()
            ctx.moveTo(path[0].x * pxPerMm, path[0].y * pxPerMm)
            for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x * pxPerMm, path[i].y * pxPerMm)
            ctx.closePath()
            ctx.stroke()
          }
        }

        // Dupla trava: só desenha com a flag ligada E a config ligada (ver `featureFlags.ts`).
        if (REGISTRATION_MARKS_FEATURE_ENABLED && registrationMarks.enabled && result) {
          const marks = computeRegistrationMarks(
            result.usableWidthMm, result.usableHeightMm, margins.left, margins.top,
            registrationMarks.sizeMm, registrationMarks.insetMm,
          )
          ctx.strokeStyle = '#0066FF'
          ctx.lineWidth = 0.75
          for (const m of marks) {
            ctx.beginPath()
            ctx.moveTo(m.x1Mm * pxPerMm, m.y1Mm * pxPerMm)
            ctx.lineTo(m.x2Mm * pxPerMm, m.y2Mm * pxPerMm)
            ctx.stroke()
          }
        }
      }

      const cached = imageCacheRef.current
      if (cached && cached.src === art.dataUrl) {
        // Mesma arte de antes (só zoom/margens/espaçamento/marcas mudaram)
        // — reusa o bitmap já decodificado, desenha de novo na hora.
        drawTiles(cached.img)
      } else {
        const myLoadId = ++loadIdRef.current
        const img = new Image()
        img.onload = () => {
          // Descarta se, enquanto este PNG carregava, a arte já mudou de
          // novo (ex: trocou rapidamente de arquivo, ou ligou/desligou a
          // remoção de fundo) — evita desenhar um bitmap desatualizado.
          if (loadIdRef.current !== myLoadId) return
          imageCacheRef.current = { src: art.dataUrl, img }
          drawTiles(img)
        }
        img.src = art.dataUrl
      }
    }
  }, [art, mode, bobina, folha, cropMarks, registrationMarks, cutContour, zoom, comparison, mixLayout, extraArts, margins, spacing])

  function fitToScreen() {
    const wrapper = wrapperRef.current
    const result = comparison?.best
    if (!wrapper || !result) return
    const availW = wrapper.clientWidth - RULER_SIZE - 32
    const availH = wrapper.clientHeight - RULER_SIZE - 32
    const scale = Math.min(availW / result.containerWidthMm, availH / result.containerHeightMm) / 2
    setZoom(Math.max(0.1, Math.min(4, scale)))
  }

  return (
    <div className="card rounded-2xl p-4 flex flex-col min-h-[420px] h-[70vh] max-h-[80vh] min-w-0">
      <div className="flex items-center justify-between mb-3 flex-shrink-0">
        <h3 className="font-semibold text-text-primary dark:text-stone-100">Visualização</h3>
        <div className="flex items-center gap-1">
          <button onClick={() => setZoom(zoom / 1.25)} className="p-1.5 rounded-lg hover:bg-primary-50 text-text-secondary" title="Diminuir zoom"><ZoomOut size={16} /></button>
          <span className="text-xs w-12 text-center text-text-secondary">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom(zoom * 1.25)} className="p-1.5 rounded-lg hover:bg-primary-50 text-text-secondary" title="Aumentar zoom"><ZoomIn size={16} /></button>
          <button onClick={fitToScreen} className="p-1.5 rounded-lg hover:bg-primary-50 text-text-secondary" title="Ajustar à tela"><Maximize2 size={16} /></button>
        </div>
      </div>
      <div ref={wrapperRef} className="flex-1 overflow-auto rounded-xl bg-stone-100 dark:bg-stone-900 p-4" style={{ touchAction: 'pan-x pan-y' }}>
        <div className="flex items-center justify-center min-h-full">
          <canvas ref={canvasRef} className="shadow-sm" />
        </div>
      </div>
    </div>
  )
}
