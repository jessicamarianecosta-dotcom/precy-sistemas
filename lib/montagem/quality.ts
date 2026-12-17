/**
 * PRECY MONTAGEM — qualidade de impressão (DPI efetivo) de uma arte.
 *
 * DPI efetivo = densidade de pixels real da arte no TAMANHO FÍSICO em que
 * ela de fato vai imprimir (a arte sempre imprime em `widthMm × heightMm`
 * — este sistema nunca estica/encolhe a imagem para caber na folha, só
 * ladrilha cópias do tamanho dela mesma). Por isso basta olhar para a
 * própria arte (px ÷ polegadas do seu próprio tamanho em mm), sem precisar
 * saber nada sobre a folha/bobina onde ela será ladrilhada.
 *
 * Usa o pior dos dois eixos (largura/altura) — uma arte não-proporcional
 * entre px e mm (ex: redimensionada só num eixo) imprime tão ruim quanto o
 * eixo mais fraco, então o selo deve refletir o pior caso, não a média.
 */

const MM_PER_INCH = 25.4

export type QualityLevel = 'good' | 'ok' | 'bad'

export interface QualityInfo {
  level: QualityLevel
  /** DPI efetivo (arredondado), já considerando o pior dos dois eixos. */
  dpi: number
  label: string
}

const GOOD_THRESHOLD = 300
const OK_THRESHOLD = 150

/** DPI efetivo no tamanho físico atual de impressão (mm) desta arte. */
export function computeEffectiveDpi(widthPx: number, heightPx: number, widthMm: number, heightMm: number): number {
  if (widthMm <= 0 || heightMm <= 0) return 0
  const dpiX = widthPx / (widthMm / MM_PER_INCH)
  const dpiY = heightPx / (heightMm / MM_PER_INCH)
  return Math.min(dpiX, dpiY)
}

export function classifyDpi(dpi: number): QualityLevel {
  if (dpi >= GOOD_THRESHOLD) return 'good'
  if (dpi >= OK_THRESHOLD) return 'ok'
  return 'bad'
}

export function getQualityInfo(widthPx: number, heightPx: number, widthMm: number, heightMm: number): QualityInfo {
  const dpi = computeEffectiveDpi(widthPx, heightPx, widthMm, heightMm)
  const level = classifyDpi(dpi)
  const label = level === 'good' ? 'Ótima' : level === 'ok' ? 'Aceitável' : 'Ruim'
  return { level, dpi: Math.round(dpi), label }
}
