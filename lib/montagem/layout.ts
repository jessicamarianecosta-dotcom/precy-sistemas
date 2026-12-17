/**
 * PRECY MONTAGEM — gera as posições (x, y) de cada cópia na grade a partir
 * de um PackingResult, já centralizada dentro da área útil do container.
 */

import type { CutContour, PackingResult, Point } from './types'

export interface TilePosition {
  xMm: number
  yMm: number
  widthMm: number
  heightMm: number
}

export function computeTilePositions(
  result: PackingResult,
  marginLeftMm: number,
  marginTopMm: number,
  spacingXMm: number,
  spacingYMm: number,
): TilePosition[] {
  const tiles: TilePosition[] = []
  if (!result.fits) return tiles

  const gridWidth = result.cols * result.itemWidthMm + (result.cols - 1) * spacingXMm
  const gridHeight = result.rows * result.itemHeightMm + (result.rows - 1) * spacingYMm
  // Centraliza a grade dentro da área útil (sobra de folga distribuída
  // igualmente nas bordas), em vez de empurrar tudo para o canto superior
  // esquerdo — resultado mais limpo e profissional para impressão.
  const offsetX = marginLeftMm + Math.max(0, (result.usableWidthMm - gridWidth) / 2)
  const offsetY = marginTopMm + Math.max(0, (result.usableHeightMm - gridHeight) / 2)

  for (let r = 0; r < result.rows; r++) {
    for (let c = 0; c < result.cols; c++) {
      tiles.push({
        xMm: offsetX + c * (result.itemWidthMm + spacingXMm),
        yMm: offsetY + r * (result.itemHeightMm + spacingYMm),
        widthMm: result.itemWidthMm,
        heightMm: result.itemHeightMm,
      })
    }
  }
  return tiles
}

export interface CropMarkLine {
  x1Mm: number; y1Mm: number; x2Mm: number; y2Mm: number
}

/** Uma marca de corte em "L" nos 4 cantos de cada tile, sem invadir a área útil do produto. */
export function computeCropMarks(tiles: TilePosition[], markLengthMm: number, offsetMm: number): CropMarkLine[] {
  const lines: CropMarkLine[] = []
  for (const t of tiles) {
    const corners: Array<[number, number, number, number]> = [
      [t.xMm - offsetMm, t.yMm, t.xMm - offsetMm - markLengthMm, t.yMm], // topo-esquerda, horizontal
      [t.xMm, t.yMm - offsetMm, t.xMm, t.yMm - offsetMm - markLengthMm], // topo-esquerda, vertical
      [t.xMm + t.widthMm + offsetMm, t.yMm, t.xMm + t.widthMm + offsetMm + markLengthMm, t.yMm],
      [t.xMm + t.widthMm, t.yMm - offsetMm, t.xMm + t.widthMm, t.yMm - offsetMm - markLengthMm],
      [t.xMm - offsetMm, t.yMm + t.heightMm, t.xMm - offsetMm - markLengthMm, t.yMm + t.heightMm],
      [t.xMm, t.yMm + t.heightMm + offsetMm, t.xMm, t.yMm + t.heightMm + offsetMm + markLengthMm],
      [t.xMm + t.widthMm + offsetMm, t.yMm + t.heightMm, t.xMm + t.widthMm + offsetMm + markLengthMm, t.yMm + t.heightMm],
      [t.xMm + t.widthMm, t.yMm + t.heightMm + offsetMm, t.xMm + t.widthMm, t.yMm + t.heightMm + offsetMm + markLengthMm],
    ]
    for (const [x1, y1, x2, y2] of corners) lines.push({ x1Mm: x1, y1Mm: y1, x2Mm: x2, y2Mm: y2 })
  }
  return lines
}

const SHELF_EPS = 1e-6

export interface MixItemInput {
  id: string
  widthMm: number
  heightMm: number
  /** Quantidade fixa a reservar, ou `null` para preencher todo o espaço que sobrar depois dos itens com quantidade fixa. */
  qty: number | null
}

export interface MixItemTiles {
  id: string
  tiles: TilePosition[]
}

/**
 * Empacotamento simples em "prateleiras" para misturar mais de uma arte
 * diferente na mesma folha/bobina: cada arte ganha uma ou mais faixas
 * horizontais só suas (ladrilhada em colunas, como já é feito hoje para uma
 * arte única), empilhadas de cima para baixo até acabar a altura útil.
 *
 * Os itens com `qty` fixa (os "extras" da mistura) são posicionados
 * primeiro, cada um reservando exatamente a quantidade pedida; o item com
 * `qty: null` (a arte principal) é posicionado por último e preenche
 * sozinho todo o espaço vertical que sobrar — mesmo comportamento de
 * "produzir a mais para completar a medida" que a montagem de uma arte só
 * já tem hoje, só que agora dividindo a folha com as outras artes.
 *
 * Função aditiva e isolada: não é usada pelo fluxo de uma arte só
 * (`packFolha`/`packBobina`/`computeTilePositions`), que continua
 * exatamente como estava.
 */
export function packMultiShelf(
  usableWidthMm: number,
  usableHeightMm: number,
  marginLeftMm: number,
  marginTopMm: number,
  spacingXMm: number,
  spacingYMm: number,
  items: MixItemInput[],
): MixItemTiles[] {
  const out: MixItemTiles[] = items.map((it) => ({ id: it.id, tiles: [] }))
  const tilesById = new Map(out.map((r) => [r.id, r.tiles]))

  const finite = items.filter((it) => it.qty != null && it.qty > 0)
  const fillRemaining = items.filter((it) => it.qty == null)

  const bottomLimit = marginTopMm + usableHeightMm
  let cursorY = marginTopMm

  function placeShelf(item: MixItemInput, maxCount: number) {
    const tiles = tilesById.get(item.id)
    if (!tiles || maxCount <= 0) return
    const cols = item.widthMm > 0
      ? Math.max(0, Math.floor((usableWidthMm + spacingXMm + SHELF_EPS) / (item.widthMm + spacingXMm)))
      : 0
    if (cols === 0) return
    let remaining = maxCount
    while (remaining > 0 && cursorY + item.heightMm <= bottomLimit + SHELF_EPS) {
      const countThisRow = Math.min(cols, remaining)
      for (let c = 0; c < countThisRow; c++) {
        tiles.push({
          xMm: marginLeftMm + c * (item.widthMm + spacingXMm),
          yMm: cursorY,
          widthMm: item.widthMm,
          heightMm: item.heightMm,
        })
      }
      remaining -= countThisRow
      cursorY += item.heightMm + spacingYMm
    }
  }

  for (const item of finite) placeShelf(item, item.qty as number)
  // Quantas "prateleiras" cabem no espaço restante, para cada item sem
  // quantidade fixa — preenche por completo, uma arte de cada vez, na
  // ordem em que aparecem na lista.
  for (const item of fillRemaining) {
    const rowsLeft = item.heightMm > 0
      ? Math.max(0, Math.floor((bottomLimit - cursorY + spacingYMm + SHELF_EPS) / (item.heightMm + spacingYMm)))
      : 0
    const cols = item.widthMm > 0
      ? Math.max(0, Math.floor((usableWidthMm + spacingXMm + SHELF_EPS) / (item.widthMm + spacingXMm)))
      : 0
    placeShelf(item, rowsLeft * cols)
  }

  return out
}

/**
 * Marcas de registro (cruz) nos 4 cantos da área útil da folha/bobina, para
 * leitura óptica de plotter de corte. `insetMm` afasta a cruz da borda da
 * área útil; `sizeMm` é o comprimento total de cada traço da cruz.
 */
export function computeRegistrationMarks(
  usableWidthMm: number,
  usableHeightMm: number,
  marginLeftMm: number,
  marginTopMm: number,
  sizeMm: number,
  insetMm: number,
): CropMarkLine[] {
  const half = sizeMm / 2
  const centers: Point[] = [
    { x: marginLeftMm + insetMm, y: marginTopMm + insetMm },
    { x: marginLeftMm + usableWidthMm - insetMm, y: marginTopMm + insetMm },
    { x: marginLeftMm + insetMm, y: marginTopMm + usableHeightMm - insetMm },
    { x: marginLeftMm + usableWidthMm - insetMm, y: marginTopMm + usableHeightMm - insetMm },
  ]
  const lines: CropMarkLine[] = []
  for (const c of centers) {
    lines.push({ x1Mm: c.x - half, y1Mm: c.y, x2Mm: c.x + half, y2Mm: c.y })
    lines.push({ x1Mm: c.x, y1Mm: c.y - half, x2Mm: c.x, y2Mm: c.y + half })
  }
  return lines
}

/** Translada o(s) polígono(s) de corte (locais à arte) para a posição absoluta de cada cópia da grade. */
export function computeContourTilePaths(tiles: TilePosition[], contour: CutContour): Point[][] {
  const out: Point[][] = []
  for (const t of tiles) {
    for (const poly of contour) {
      out.push(poly.map((p) => ({ x: t.xMm + p.x, y: t.yMm + p.y })))
    }
  }
  return out
}
