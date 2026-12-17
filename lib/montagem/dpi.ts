/**
 * PRECY MONTAGEM — DPI efetivo de uma arte no tamanho físico em que está
 * sendo usada (não o DPI "nativo" do arquivo, que não significa nada sem
 * saber em que tamanho vai ser impresso).
 */

import type { ImportedArt } from './types'

export type DpiLevel = 'good' | 'warning' | 'bad'

/**
 * DPI = pixels por polegada no tamanho de impressão atual. Usa o menor dos
 * dois eixos (largura/altura) — se a arte foi esticada de forma não
 * proporcional, o eixo mais "esticado" é o que de fato limita a nitidez.
 */
export function effectiveDpi(art: Pick<ImportedArt, 'widthPx' | 'heightPx' | 'widthMm' | 'heightMm'>): number {
  if (art.widthMm <= 0 || art.heightMm <= 0) return 0
  const dpiX = art.widthPx / (art.widthMm / 25.4)
  const dpiY = art.heightPx / (art.heightMm / 25.4)
  return Math.min(dpiX, dpiY)
}

/** Verde: 300+ (ótimo para impressão). Amarelo: 150-299 (aceitável, pode perder nitidez em detalhes finos). Vermelho: abaixo de 150 (baixa qualidade, visivelmente pixelado). */
export function dpiLevel(dpi: number): DpiLevel {
  if (dpi >= 300) return 'good'
  if (dpi >= 150) return 'warning'
  return 'bad'
}

export const DPI_LEVEL_LABEL: Record<DpiLevel, string> = {
  good: 'Ótima qualidade',
  warning: 'Qualidade razoável',
  bad: 'Baixa qualidade',
}

export const DPI_LEVEL_CLASSES: Record<DpiLevel, string> = {
  good: 'bg-success-light text-success',
  warning: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  bad: 'bg-error-light text-error',
}
