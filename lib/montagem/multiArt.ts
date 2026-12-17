/**
 * PRECY MONTAGEM — "misturar artes": várias artes diferentes na mesma folha
 * ou bobina, cada uma com sua própria quantidade.
 *
 * Empacotamento por prateleiras ("shelf packing"): anda da esquerda pra
 * direita colocando cada cópia (na ordem das artes/quantidades pedidas);
 * quando a próxima não cabe mais na linha atual, pula pra uma nova "linha"
 * (prateleira) abaixo, com a altura da linha anterior. É mais simples que um
 * bin-packing ótimo (não reordena nem gira peças pra aproveitar melhor), mas
 * cobre bem o caso de uso real — artes de alturas parecidas lado a lado — e,
 * ao contrário do motor de grade uniforme (`packing.ts`), aceita qualquer
 * mistura de tamanhos.
 */

import type { ImportedArt, MarginsMm, SpacingMm, CutContour } from './types'

export interface ArtLayer {
  id: string
  art: ImportedArt
  qty: number
  /** Linha de corte da própria arte da camada, se já gerada (ver store). */
  cutContour: CutContour | null
}

export interface MultiArtTile {
  layerId: string
  xMm: number
  yMm: number
  widthMm: number
  heightMm: number
}

export interface MultiArtPackResult {
  tiles: MultiArtTile[]
  containerWidthMm: number
  containerHeightMm: number
  usedAreaMm2: number
  totalAreaMm2: number
  utilizationPct: number
  fits: boolean
  reason?: string
}

export function packMultiArt(
  containerWidthMm: number,
  /** null = sem limite de altura/comprimento (cresce para acomodar tudo — bobina por quantidade). */
  maxHeightMm: number | null,
  margins: MarginsMm,
  spacing: SpacingMm,
  layers: ArtLayer[],
): MultiArtPackResult {
  const usableW = containerWidthMm - margins.left - margins.right
  if (usableW <= 0) {
    return { tiles: [], containerWidthMm, containerHeightMm: maxHeightMm ?? 0, usedAreaMm2: 0, totalAreaMm2: 0, utilizationPct: 0, fits: false, reason: 'As margens informadas não deixam área útil na folha/bobina.' }
  }

  const tiles: MultiArtTile[] = []
  let cursorX = 0
  let cursorY = 0
  let shelfH = 0
  let usedArea = 0

  for (const layer of layers) {
    const w = layer.art.widthMm
    const h = layer.art.heightMm
    if (w > usableW) {
      return { tiles, containerWidthMm, containerHeightMm: maxHeightMm ?? (margins.top + cursorY + shelfH + margins.bottom), usedAreaMm2: usedArea, totalAreaMm2: 0, utilizationPct: 0, fits: false, reason: `"${layer.art.name}" (${w.toFixed(1)}mm de largura) é mais larga que a área útil (${usableW.toFixed(1)}mm).` }
    }
    for (let i = 0; i < Math.max(0, layer.qty); i++) {
      if (cursorX > 0 && cursorX + w > usableW + 1e-6) {
        cursorY += shelfH + spacing.y
        cursorX = 0
        shelfH = 0
      }
      tiles.push({ layerId: layer.id, xMm: margins.left + cursorX, yMm: margins.top + cursorY, widthMm: w, heightMm: h })
      usedArea += w * h
      cursorX += w + spacing.x
      shelfH = Math.max(shelfH, h)
    }
  }

  const contentHeight = tiles.length > 0 ? cursorY + shelfH : 0
  const neededHeight = margins.top + contentHeight + margins.bottom

  if (maxHeightMm != null && neededHeight > maxHeightMm + 1e-6) {
    return { tiles, containerWidthMm, containerHeightMm: maxHeightMm, usedAreaMm2: usedArea, totalAreaMm2: 0, utilizationPct: 0, fits: false, reason: `A mistura de artes precisa de ${neededHeight.toFixed(1)}mm de altura/comprimento, mas só há ${maxHeightMm.toFixed(1)}mm disponíveis.` }
  }

  const containerHeightMm = maxHeightMm ?? neededHeight
  const totalArea = containerWidthMm * containerHeightMm

  return {
    tiles, containerWidthMm, containerHeightMm,
    usedAreaMm2: usedArea, totalAreaMm2: totalArea,
    utilizationPct: totalArea > 0 ? (usedArea / totalArea) * 100 : 0,
    fits: tiles.length > 0,
    reason: tiles.length === 0 ? 'Adicione ao menos uma arte com quantidade maior que zero.' : undefined,
  }
}
