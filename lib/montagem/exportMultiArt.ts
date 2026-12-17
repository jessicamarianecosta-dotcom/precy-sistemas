/**
 * PRECY MONTAGEM — exportação do modo "misturar artes": a folha/bobina é
 * montada com várias artes diferentes juntas (ver `multiArt.ts`), mas cada
 * download de impressão e de faca sai SEPARADO por arte (mesmo tamanho de
 * página que a folha/bobina inteira, com as outras artes em branco/
 * transparente nessa posição) — pra poder imprimir/cortar cada arte na sua
 * própria cor ou material sem precisar separar nada manualmente depois.
 */

import jsPDF from 'jspdf'
import type { ArtLayer, MultiArtTile } from './multiArt'
import type { CutContour, Point } from './types'
import { downloadBlob } from './exportPng'

const MM_TO_IN = 1 / 25.4

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar a arte para exportação.'))
    img.src = src
  })
}

function contourPathsForLayerTiles(tiles: MultiArtTile[], contour: CutContour): Point[][] {
  const out: Point[][] = []
  for (const t of tiles) {
    for (const poly of contour) {
      out.push(poly.map((p) => ({ x: t.xMm + p.x, y: t.yMm + p.y })))
    }
  }
  return out
}

export interface MultiArtExportOptions {
  dpi: number
  transparentBg: boolean
}

/** Exporta a impressão de UMA arte (filtra os tiles dela), no tamanho completo da folha/bobina, como PNG. */
export async function exportLayerPng(
  containerWidthMm: number,
  containerHeightMm: number,
  layer: ArtLayer,
  tiles: MultiArtTile[],
  opts: MultiArtExportOptions,
  fileName: string,
) {
  const pxPerMm = opts.dpi * MM_TO_IN
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(containerWidthMm * pxPerMm))
  canvas.height = Math.max(1, Math.round(containerHeightMm * pxPerMm))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas não suportado neste navegador.')
  if (!opts.transparentBg) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  const img = await loadImage(layer.art.dataUrl)
  ctx.imageSmoothingEnabled = true
  ;(ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high'
  for (const t of tiles.filter((t) => t.layerId === layer.id)) {
    ctx.drawImage(img, t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
  }
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao gerar PNG.'))), 'image/png')
  })
  downloadBlob(blob, fileName)
}

/** Exporta a impressão de UMA arte como PDF (mesma lógica, formato vetorial com imagem embutida). */
export function exportLayerPdf(
  containerWidthMm: number,
  containerHeightMm: number,
  layer: ArtLayer,
  tiles: MultiArtTile[],
  background: 'white' | 'transparent',
  fileName: string,
) {
  const orientation = containerWidthMm >= containerHeightMm ? 'landscape' : 'portrait'
  const doc = new jsPDF({ unit: 'mm', orientation, format: [containerWidthMm, containerHeightMm], compress: true })
  for (const t of tiles.filter((t) => t.layerId === layer.id)) {
    if (background === 'white') {
      doc.setFillColor(255, 255, 255)
      doc.rect(t.xMm, t.yMm, t.widthMm, t.heightMm, 'F')
    }
    doc.addImage(layer.art.dataUrl, 'PNG', t.xMm, t.yMm, t.widthMm, t.heightMm, undefined, 'MEDIUM')
  }
  downloadBlob(doc.output('blob'), fileName)
}

/** Exporta a faca de UMA arte (SVG), nas mesmas coordenadas/tamanho de página da impressão dessa arte. */
export function exportLayerFacaSvg(
  containerWidthMm: number,
  containerHeightMm: number,
  layer: ArtLayer,
  tiles: MultiArtTile[],
  fileName: string,
) {
  if (!layer.cutContour) return
  const paths = contourPathsForLayerTiles(tiles.filter((t) => t.layerId === layer.id), layer.cutContour)
  const pathsMarkup = paths
    .map((path) => {
      const d = `${path.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ')} Z`
      return `<path d="${d}" fill="none" stroke="#FF00FF" stroke-width="0.1"/>`
    })
    .join('\n')
  const svg = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${containerWidthMm}mm" height="${containerHeightMm}mm" viewBox="0 0 ${containerWidthMm} ${containerHeightMm}">`,
    pathsMarkup,
    '</svg>',
  ].join('\n')
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), fileName)
}

/** Exporta a faca de UMA arte em PDF. */
export function exportLayerFacaPdf(
  containerWidthMm: number,
  containerHeightMm: number,
  layer: ArtLayer,
  tiles: MultiArtTile[],
  fileName: string,
) {
  if (!layer.cutContour) return
  const orientation = containerWidthMm >= containerHeightMm ? 'landscape' : 'portrait'
  const doc = new jsPDF({ unit: 'mm', orientation, format: [containerWidthMm, containerHeightMm], compress: true })
  const paths = contourPathsForLayerTiles(tiles.filter((t) => t.layerId === layer.id), layer.cutContour)
  doc.setDrawColor(255, 0, 255)
  doc.setLineWidth(0.1)
  for (const path of paths) {
    for (let i = 0; i < path.length; i++) {
      const a = path[i]
      const b = path[(i + 1) % path.length]
      doc.line(a.x, a.y, b.x, b.y)
    }
  }
  downloadBlob(doc.output('blob'), fileName)
}

/** Visão combinada (todas as artes juntas) — só para conferência visual rápida, não é um dos downloads "por arte". */
export async function exportCombinedPng(
  containerWidthMm: number,
  containerHeightMm: number,
  layers: ArtLayer[],
  tiles: MultiArtTile[],
  opts: MultiArtExportOptions,
  fileName: string,
) {
  const pxPerMm = opts.dpi * MM_TO_IN
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(containerWidthMm * pxPerMm))
  canvas.height = Math.max(1, Math.round(containerHeightMm * pxPerMm))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas não suportado neste navegador.')
  if (!opts.transparentBg) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.imageSmoothingEnabled = true
  ;(ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high'
  const images = new Map(await Promise.all(layers.map(async (l) => [l.id, await loadImage(l.art.dataUrl)] as const)))
  for (const t of tiles) {
    const img = images.get(t.layerId)
    if (!img) continue
    ctx.drawImage(img, t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
  }
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao gerar PNG.'))), 'image/png')
  })
  downloadBlob(blob, fileName)
}
