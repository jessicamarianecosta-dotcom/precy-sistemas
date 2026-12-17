import { computeCropMarks, computeRegistrationMarks, computeTilePositions, type TilePosition } from './layout'
import { REGISTRATION_MARKS_FEATURE_ENABLED } from './featureFlags'
import type { CropMarksConfig, PackingResult, RegistrationMarksConfig } from './types'

const MM_TO_IN = 1 / 25.4

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao carregar a arte para exportação.'))
    img.src = src
  })
}

export interface ExportOptions {
  dpi: number
  transparentBg: boolean
  cropMarks: CropMarksConfig
  /** Opcional — ver `REGISTRATION_MARKS_FEATURE_ENABLED` em `featureFlags.ts`. Ignorado enquanto a flag estiver desligada. */
  registrationMarks?: RegistrationMarksConfig
}

export async function renderMontagemToCanvas(
  result: PackingResult,
  marginLeftMm: number,
  marginTopMm: number,
  spacingXMm: number,
  spacingYMm: number,
  imageDataUrl: string,
  opts: ExportOptions,
): Promise<HTMLCanvasElement> {
  const pxPerMm = opts.dpi * MM_TO_IN
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(result.containerWidthMm * pxPerMm))
  canvas.height = Math.max(1, Math.round(result.containerHeightMm * pxPerMm))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas não suportado neste navegador.')

  if (!opts.transparentBg) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  const img = await loadImage(imageDataUrl)
  const tiles: TilePosition[] = computeTilePositions(result, marginLeftMm, marginTopMm, spacingXMm, spacingYMm)

  ctx.imageSmoothingEnabled = true
  ;(ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high'
  for (const t of tiles) {
    ctx.drawImage(img, t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
  }

  if (opts.cropMarks.enabled) {
    const marks = computeCropMarks(tiles, opts.cropMarks.markLengthMm, opts.cropMarks.markOffsetMm)
    ctx.strokeStyle = '#000000'
    ctx.lineWidth = Math.max(1, 0.15 * pxPerMm)
    for (const m of marks) {
      ctx.beginPath()
      ctx.moveTo(m.x1Mm * pxPerMm, m.y1Mm * pxPerMm)
      ctx.lineTo(m.x2Mm * pxPerMm, m.y2Mm * pxPerMm)
      ctx.stroke()
    }
  }

  if (REGISTRATION_MARKS_FEATURE_ENABLED && opts.registrationMarks?.enabled) {
    const marks = computeRegistrationMarks(
      result.usableWidthMm, result.usableHeightMm, marginLeftMm, marginTopMm,
      opts.registrationMarks.sizeMm, opts.registrationMarks.insetMm,
    )
    ctx.strokeStyle = '#0066FF'
    ctx.lineWidth = Math.max(1, 0.12 * pxPerMm)
    for (const m of marks) {
      ctx.beginPath()
      ctx.moveTo(m.x1Mm * pxPerMm, m.y1Mm * pxPerMm)
      ctx.lineTo(m.x2Mm * pxPerMm, m.y2Mm * pxPerMm)
      ctx.stroke()
    }
  }

  return canvas
}

/**
 * Igual a `renderMontagemToCanvas`, mas recebe os tiles já prontos em vez de
 * um `PackingResult` — usado para exportar o arquivo de impressão de UMA
 * arte da mistura (ver `extraArts`), posicionada no tamanho inteiro da
 * folha/bobina combinada, para que os arquivos de cada arte se alinhem
 * quando sobrepostos fisicamente. Não usado pelo caminho de arte única.
 */
export async function renderTilesToCanvas(
  containerWidthMm: number,
  containerHeightMm: number,
  tiles: TilePosition[],
  imageDataUrl: string,
  opts: { dpi: number; transparentBg: boolean },
): Promise<HTMLCanvasElement> {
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

  const img = await loadImage(imageDataUrl)
  ctx.imageSmoothingEnabled = true
  ;(ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high'
  for (const t of tiles) {
    ctx.drawImage(img, t.xMm * pxPerMm, t.yMm * pxPerMm, t.widthMm * pxPerMm, t.heightMm * pxPerMm)
  }

  return canvas
}

export async function exportTilesPng(
  containerWidthMm: number,
  containerHeightMm: number,
  tiles: TilePosition[],
  imageDataUrl: string,
  opts: { dpi: number; transparentBg: boolean },
): Promise<Blob> {
  const canvas = await renderTilesToCanvas(containerWidthMm, containerHeightMm, tiles, imageDataUrl, opts)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Falha ao gerar PNG.'))), 'image/png')
  })
}

export async function exportPng(
  result: PackingResult,
  marginLeftMm: number,
  marginTopMm: number,
  spacingXMm: number,
  spacingYMm: number,
  imageDataUrl: string,
  opts: ExportOptions,
): Promise<Blob> {
  const canvas = await renderMontagemToCanvas(result, marginLeftMm, marginTopMm, spacingXMm, spacingYMm, imageDataUrl, opts)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Falha ao gerar PNG.'))), 'image/png')
  })
}

/**
 * Normaliza um nome digitado pelo usuário para uso seguro em nome de
 * arquivo: remove acentos, troca espaços por hífen e descarta qualquer
 * caractere que não seja letra/número/hífen/underscore. Nunca devolve vazio
 * (cai para `fallback`), para o nome do arquivo nunca ficar só com o
 * prefixo (`precy-faca-.pdf`).
 */
export function sanitizeFileNamePart(raw: string, fallback = 'arte'): string {
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '')
  return normalized || fallback
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
