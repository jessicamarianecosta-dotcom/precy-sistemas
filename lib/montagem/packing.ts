/**
 * PRECY MONTAGEM — motor de cálculo geométrico de aproveitamento.
 *
 * Toda a matemática é exata (mm, divisão inteira via Math.floor) — nunca
 * "aproximada": uma quantidade informada aqui é sempre fisicamente possível
 * com as margens e espaçamentos dados. Tolerância de ponto flutuante de
 * 1e-6 mm evita que um valor como 29.7 - 2 - 2 "quase 25.7" vire 25.699999
 * e derrube uma coluna que deveria caber.
 */

import type { BobinaConfig, FolhaConfig, MarginsMm, PackingComparison, PackingResult, SheetPreset, SpacingMm } from './types'

const EPS = 1e-6

export const SHEET_PRESETS: Record<Exclude<SheetPreset, 'custom'>, { widthMm: number; heightMm: number; label: string }> = {
  A4: { widthMm: 210, heightMm: 297, label: 'A4 (21 × 29,7 cm)' },
  A3: { widthMm: 297, heightMm: 420, label: 'A3 (29,7 × 42 cm)' },
  A5: { widthMm: 148, heightMm: 210, label: 'A5 (14,8 × 21 cm)' },
}

/** Quantas unidades de `item` (+ espaçamento `gap` entre elas) cabem em `usable`. */
export function fitCount(usableMm: number, itemMm: number, gapMm: number): number {
  if (itemMm <= 0) return 0
  if (usableMm < itemMm - EPS) return 0
  return Math.floor((usableMm + gapMm + EPS) / (itemMm + gapMm))
}

/** Espaço fisicamente ocupado por `n` itens de tamanho `itemMm` com espaçamento `gapMm` entre eles. */
export function spaceForCount(n: number, itemMm: number, gapMm: number): number {
  if (n <= 0) return 0
  return n * itemMm + (n - 1) * gapMm
}

function emptyResult(containerW: number, containerH: number, reason: string): PackingResult {
  return {
    cols: 0, rows: 0, total: 0, rotated: false,
    itemWidthMm: 0, itemHeightMm: 0,
    usableWidthMm: 0, usableHeightMm: 0,
    containerWidthMm: containerW, containerHeightMm: containerH,
    usedAreaMm2: 0, totalAreaMm2: containerW * containerH,
    wasteAreaMm2: containerW * containerH,
    utilizationPct: 0, fits: false, reason, manual: false,
  }
}

interface SheetPackingInput {
  sheetWidthMm: number
  sheetHeightMm: number
  itemWidthMm: number
  itemHeightMm: number
  margins: MarginsMm
  spacing: SpacingMm
  rotate: boolean
}

export function computeSheetPacking(input: SheetPackingInput): PackingResult {
  const { sheetWidthMm, sheetHeightMm, margins, spacing, rotate } = input
  const iw = rotate ? input.itemHeightMm : input.itemWidthMm
  const ih = rotate ? input.itemWidthMm : input.itemHeightMm

  const usableW = sheetWidthMm - margins.left - margins.right
  const usableH = sheetHeightMm - margins.top - margins.bottom

  if (usableW <= 0 || usableH <= 0) {
    return { ...emptyResult(sheetWidthMm, sheetHeightMm, 'As margens informadas não deixam área útil na folha.'), rotated: rotate }
  }

  const cols = fitCount(usableW, iw, spacing.x)
  const rows = fitCount(usableH, ih, spacing.y)
  const total = cols * rows

  if (total === 0) {
    return {
      ...emptyResult(sheetWidthMm, sheetHeightMm, 'O produto não cabe na folha com essas margens e espaçamentos.'),
      rotated: rotate, itemWidthMm: iw, itemHeightMm: ih, usableWidthMm: usableW, usableHeightMm: usableH,
    }
  }

  const usedArea = total * iw * ih
  const totalArea = sheetWidthMm * sheetHeightMm

  return {
    cols, rows, total, rotated: rotate,
    itemWidthMm: iw, itemHeightMm: ih,
    usableWidthMm: usableW, usableHeightMm: usableH,
    containerWidthMm: sheetWidthMm, containerHeightMm: sheetHeightMm,
    usedAreaMm2: usedArea, totalAreaMm2: totalArea,
    wasteAreaMm2: totalArea - usedArea,
    utilizationPct: (usedArea / totalArea) * 100,
    fits: true, manual: false,
  }
}

export function bestSheetPacking(input: Omit<SheetPackingInput, 'rotate'>): PackingComparison {
  const normal = computeSheetPacking({ ...input, rotate: false })
  const rotated = computeSheetPacking({ ...input, rotate: true })
  const best = rotated.total > normal.total ? rotated : normal
  return { best, normal, rotated }
}

/**
 * Resultado de uma montagem em folha a partir de um FolhaConfig completo
 * (com override manual).
 *
 * `comparison.normal` — calculado com as dimensões ATUAIS da arte — é
 * sempre o layout realmente usado (o que de fato é ladrilhado e exportado).
 * `comparison.rotated` é só informativo: "se você girar a arte 90°, caberia
 * mais". A UI oferece girar a arte de verdade (ação que gira o bitmap,
 * ver `rotateArt`/`setRotation`) em vez de só trocar a conta sem girar a
 * imagem — do contrário a arte sairia esticada/distorcida ao ladrilhar.
 */
export function packFolha(config: FolhaConfig, itemWidthMm: number, itemHeightMm: number): PackingComparison {
  const base = { sheetWidthMm: config.sheetWidthMm, sheetHeightMm: config.sheetHeightMm, itemWidthMm, itemHeightMm, margins: config.margins, spacing: config.spacing }
  const comparison = bestSheetPacking(base)

  if (config.manualCols == null && config.manualRows == null) return { ...comparison, best: comparison.normal }

  const manual = applyManualOverride(comparison.normal, config.manualCols, config.manualRows, config.spacing, comparison.normal.usableWidthMm, comparison.normal.usableHeightMm)
  return { ...comparison, best: manual }
}

interface RollPackingInput {
  rollWidthMm: number
  itemWidthMm: number
  itemHeightMm: number
  margins: MarginsMm
  spacing: SpacingMm
  rotate: boolean
  rollLengthMm: number | null
  desiredQty: number | null
}

export function computeRollPacking(input: RollPackingInput): PackingResult {
  const { rollWidthMm, margins, spacing, rotate, rollLengthMm, desiredQty } = input
  const iw = rotate ? input.itemHeightMm : input.itemWidthMm
  const ih = rotate ? input.itemWidthMm : input.itemHeightMm

  const usableW = rollWidthMm - margins.left - margins.right
  if (usableW <= 0) {
    return { ...emptyResult(rollWidthMm, rollLengthMm ?? 0, 'As margens laterais não deixam área útil na bobina.'), rotated: rotate }
  }

  const cols = fitCount(usableW, iw, spacing.x)
  if (cols === 0) {
    return {
      ...emptyResult(rollWidthMm, rollLengthMm ?? 0, 'O produto é mais largo que a área útil da bobina.'),
      rotated: rotate, itemWidthMm: iw, itemHeightMm: ih, usableWidthMm: usableW,
    }
  }

  if (desiredQty && desiredQty > 0) {
    const rows = Math.ceil(desiredQty / cols)
    const usableLenNeeded = spaceForCount(rows, ih, spacing.y)
    const lengthNeeded = usableLenNeeded + margins.top + margins.bottom
    const total = cols * rows
    const usedArea = total * iw * ih
    const totalArea = rollWidthMm * lengthNeeded

    return {
      cols, rows, total, rotated: rotate,
      itemWidthMm: iw, itemHeightMm: ih,
      usableWidthMm: usableW, usableHeightMm: usableLenNeeded,
      containerWidthMm: rollWidthMm, containerHeightMm: lengthNeeded,
      usedAreaMm2: usedArea, totalAreaMm2: totalArea,
      wasteAreaMm2: totalArea - usedArea,
      utilizationPct: (usedArea / totalArea) * 100,
      lengthNeededMm: lengthNeeded, fits: true, manual: false,
    }
  }

  const length = rollLengthMm ?? 0
  const usableH = length - margins.top - margins.bottom
  if (usableH <= 0) {
    return { ...emptyResult(rollWidthMm, length, 'Informe o comprimento da bobina ou a quantidade desejada.'), rotated: rotate, itemWidthMm: iw, itemHeightMm: ih, usableWidthMm: usableW }
  }

  const rows = fitCount(usableH, ih, spacing.y)
  const total = cols * rows
  if (total === 0) {
    return {
      ...emptyResult(rollWidthMm, length, 'O produto não cabe no comprimento informado com essas margens e espaçamentos.'),
      rotated: rotate, itemWidthMm: iw, itemHeightMm: ih, usableWidthMm: usableW, usableHeightMm: usableH,
    }
  }

  const usedArea = total * iw * ih
  const totalArea = rollWidthMm * length

  return {
    cols, rows, total, rotated: rotate,
    itemWidthMm: iw, itemHeightMm: ih,
    usableWidthMm: usableW, usableHeightMm: usableH,
    containerWidthMm: rollWidthMm, containerHeightMm: length,
    usedAreaMm2: usedArea, totalAreaMm2: totalArea,
    wasteAreaMm2: totalArea - usedArea,
    utilizationPct: (usedArea / totalArea) * 100,
    fits: true, manual: false,
  }
}

/**
 * "Montagem" de uma única peça (sem grade, sem folha/bobina) — pra quem quer
 * baixar só a arte final (com borda/faca, se ativas) no tamanho dela mesma,
 * sem multiplicar em folha ou bobina. Reaproveita as mesmas funções de
 * exportação (que recebem um `PackingResult` genérico) com um resultado
 * sintético de 1 coluna × 1 linha, do tamanho exato da arte, sem margem.
 */
export function singleItemResult(widthMm: number, heightMm: number): PackingResult {
  const area = widthMm * heightMm
  return {
    cols: 1, rows: 1, total: 1, rotated: false,
    itemWidthMm: widthMm, itemHeightMm: heightMm,
    usableWidthMm: widthMm, usableHeightMm: heightMm,
    containerWidthMm: widthMm, containerHeightMm: heightMm,
    usedAreaMm2: area, totalAreaMm2: area,
    wasteAreaMm2: 0, utilizationPct: area > 0 ? 100 : 0,
    fits: true, manual: false,
  }
}

export function bestRollPacking(input: Omit<RollPackingInput, 'rotate'>): PackingComparison {
  const normal = computeRollPacking({ ...input, rotate: false })
  const rotated = computeRollPacking({ ...input, rotate: true })
  const best = rotated.total > normal.total ? rotated : normal
  return { best, normal, rotated }
}

export function packBobina(config: BobinaConfig, itemWidthMm: number, itemHeightMm: number): PackingComparison {
  const base = {
    rollWidthMm: config.rollWidthMm, itemWidthMm, itemHeightMm,
    margins: config.margins, spacing: config.spacing,
    rollLengthMm: config.rollLengthMm, desiredQty: config.desiredQty,
  }
  const comparison = bestRollPacking(base)

  if (config.manualCols == null && config.manualRows == null) return { ...comparison, best: comparison.normal }

  const manual = applyManualOverride(comparison.normal, config.manualCols, config.manualRows, config.spacing, comparison.normal.usableWidthMm, comparison.normal.usableHeightMm, config.rollWidthMm)
  return { ...comparison, best: manual }
}

/**
 * Sobrescreve cols/rows manualmente. Nunca aceita silenciosamente um valor
 * que não caiba fisicamente — marca `fits: false` com o motivo exato, para a
 * UI bloquear a exportação em vez de gerar uma montagem inválida.
 */
function applyManualOverride(
  auto: PackingResult,
  manualCols: number | null,
  manualRows: number | null,
  spacing: SpacingMm,
  usableWidthMm: number,
  usableHeightMm: number,
  containerWidthOverride?: number,
): PackingResult {
  const cols = manualCols ?? auto.cols
  const rows = manualRows ?? auto.rows
  const total = cols * rows

  const neededW = spaceForCount(cols, auto.itemWidthMm, spacing.x)
  const neededH = spaceForCount(rows, auto.itemHeightMm, spacing.y)

  const fitsW = neededW <= usableWidthMm + EPS
  const fitsH = auto.lengthNeededMm != null ? true : neededH <= usableHeightMm + EPS

  if (cols <= 0 || rows <= 0 || !fitsW || !fitsH) {
    return {
      ...auto,
      cols, rows, total,
      fits: false, manual: true,
      reason: !fitsW
        ? `${cols} colunas não cabem na largura útil (${usableWidthMm.toFixed(1)} mm).`
        : `${rows} linhas não cabem na altura/comprimento útil (${usableHeightMm.toFixed(1)} mm).`,
    }
  }

  const usedArea = total * auto.itemWidthMm * auto.itemHeightMm
  let totalArea = auto.totalAreaMm2
  let lengthNeededMm = auto.lengthNeededMm
  let containerHeightMm = auto.containerHeightMm

  // Bobina com quantidade manual: o comprimento necessário muda com as linhas escolhidas.
  if (auto.lengthNeededMm != null && containerWidthOverride != null) {
    const usableLen = spaceForCount(rows, auto.itemHeightMm, spacing.y)
    lengthNeededMm = usableLen + (auto.containerHeightMm - auto.usableHeightMm)
    containerHeightMm = lengthNeededMm
    totalArea = containerWidthOverride * lengthNeededMm
  }

  return {
    ...auto,
    cols, rows, total,
    containerHeightMm,
    usedAreaMm2: usedArea,
    totalAreaMm2: totalArea,
    wasteAreaMm2: totalArea - usedArea,
    utilizationPct: totalArea > 0 ? (usedArea / totalArea) * 100 : 0,
    lengthNeededMm,
    fits: true, manual: true, reason: undefined,
  }
}

/**
 * No modo "informar comprimento" da bobina, `containerHeightMm` é o valor
 * que a pessoa digitou (quanto de bobina ela tem disponível) — mas as
 * linhas calculadas quase nunca preenchem esse comprimento exatamente,
 * sobrando um resto sem uso no fim. Isso é correto para o cálculo de
 * aproveitamento (mostra o desperdício real do comprimento informado), mas
 * ao EXPORTAR o arquivo não faz sentido incluir esse resto em branco —
 * corta para o comprimento mínimo que de fato contém as linhas impressas.
 * Não mexe na largura (é a largura física da bobina, não "elástica") nem é
 * chamada para folha (tamanho de papel fixo) ou bobina por quantidade
 * (que já calcula o comprimento exato, sem sobra).
 */
export function tightenRollLength(result: PackingResult, marginTopMm: number, marginBottomMm: number, spacingYMm: number): PackingResult {
  if (!result.fits) return result
  const gridHeight = spaceForCount(result.rows, result.itemHeightMm, spacingYMm)
  const tightHeight = marginTopMm + marginBottomMm + gridHeight
  if (tightHeight >= result.containerHeightMm - EPS) return result

  const totalArea = result.containerWidthMm * tightHeight
  return {
    ...result,
    containerHeightMm: tightHeight,
    // Crítico: `usableHeightMm` também precisa encolher para bater com
    // `gridHeight` — senão `computeTilePositions` centraliza a grade usando
    // a folga do comprimento ANTIGO (maior, informado), empurrando as
    // linhas para fora do novo container (já cortado/menor) e a exportação
    // (PDF/PNG e a faca) sai com as últimas linhas cortadas na borda da
    // página, mesmo a prévia em tela (que usa o resultado não cortado)
    // mostrando tudo certo.
    usableHeightMm: gridHeight,
    totalAreaMm2: totalArea,
    wasteAreaMm2: totalArea - result.usedAreaMm2,
    utilizationPct: totalArea > 0 ? (result.usedAreaMm2 / totalArea) * 100 : 0,
  }
}

/**
 * A largura da bobina informada serve só pra calcular quantos adesivos
 * cabem lado a lado (ex: "minha bobina é de 120cm, quantos cabem?") — a
 * impressão de fato roda noutro programa, então se a largura física é
 * 120cm mas as colunas só usam 108cm, o arquivo exportado deve ter 108cm de
 * largura, não 120cm. Mesma lógica de `tightenRollLength`, no eixo da
 * largura.
 */
export interface ReductionSuggestion {
  originalWidthMm: number
  originalHeightMm: number
  suggestedWidthMm: number
  suggestedHeightMm: number
  /** Percentual do tamanho original mantido (ex: 82 = reduzida para 82% do tamanho). */
  scalePct: number
}

/**
 * Quando a arte não cabe nem na orientação atual nem girada, calcula a maior
 * redução proporcional (a que preserva o máximo possível do tamanho
 * original) que faz a peça caber sozinha na área útil — usada como última
 * sugestão antes de admitir "não encaixa" (ver `checkFitAndAdjust` na
 * store). `usableHeightMm` null significa "sem limite de altura/comprimento"
 * (bobina no modo "informar quantidade", onde o comprimento cresce para
 * acomodar — só a largura da bobina é uma restrição física real).
 */
export function computeReductionSuggestion(
  usableWidthMm: number,
  usableHeightMm: number | null,
  itemWidthMm: number,
  itemHeightMm: number,
): ReductionSuggestion | null {
  if (usableWidthMm <= 0 || itemWidthMm <= 0 || itemHeightMm <= 0) return null
  const scaleW = usableWidthMm / itemWidthMm
  const scaleH = usableHeightMm != null ? usableHeightMm / itemHeightMm : Infinity
  const rawScale = Math.min(scaleW, scaleH)
  if (!Number.isFinite(rawScale) || rawScale <= 0 || rawScale >= 1) return null

  // Pequena folga de segurança (0,5%) para o resultado reduzido não ficar
  // "encostado" no limite exato, onde um arredondamento de ponto flutuante
  // na conta de encaixe (fitCount) poderia reprovar por uma fração de mm.
  const scale = rawScale * 0.995

  return {
    originalWidthMm: itemWidthMm,
    originalHeightMm: itemHeightMm,
    suggestedWidthMm: itemWidthMm * scale,
    suggestedHeightMm: itemHeightMm * scale,
    scalePct: scale * 100,
  }
}

export function tightenRollWidth(result: PackingResult, marginLeftMm: number, marginRightMm: number, spacingXMm: number): PackingResult {
  if (!result.fits) return result
  const gridWidth = spaceForCount(result.cols, result.itemWidthMm, spacingXMm)
  const tightWidth = marginLeftMm + marginRightMm + gridWidth
  if (tightWidth >= result.containerWidthMm - EPS) return result

  const totalArea = tightWidth * result.containerHeightMm
  return {
    ...result,
    containerWidthMm: tightWidth,
    // Mesmo motivo de `usableHeightMm` em `tightenRollLength`: sem encolher
    // `usableWidthMm` junto, `computeTilePositions` centraliza com a folga
    // da largura ANTIGA (a bobina informada, ex: 120cm) e empurra a última
    // coluna para fora do container já cortado — a arte, a faca e as marcas
    // de corte saem cortadas na borda direita da página exportada.
    usableWidthMm: gridWidth,
    totalAreaMm2: totalArea,
    wasteAreaMm2: totalArea - result.usedAreaMm2,
    utilizationPct: totalArea > 0 ? (result.usedAreaMm2 / totalArea) * 100 : 0,
  }
}
