/**
 * PRECY MONTAGEM — geração da linha de corte (faca) a partir da arte final.
 *
 * Rasteriza a arte (já com fundo removido, se for o caso) numa resolução de
 * trabalho reduzida, extrai a máscara de opacidade e usa o motor de contorno
 * (contourTrace.ts) para traçar o(s) polígono(s) de corte, convertendo o
 * resultado para milímetros no espaço local da própria arte (0,0 no canto
 * superior-esquerdo) — pronto pra ser posicionado em cada cópia da grade.
 */

import { MontagemImportError } from './fileImport'
import { traceMaskContours, erodeMaskByRadius } from './contourTrace'
import type { CutContour, ImportedArt } from './types'

/** Maior lado (em px) da imagem de trabalho usada para traçar o contorno — alto o bastante para preservar pontas finas (letras, raios), com custo controlado pela transformada de distância (não cresce com o deslocamento pedido). */
const WORKING_LONG_EDGE = 1400
const ALPHA_THRESHOLD = 32

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new MontagemImportError('Não foi possível carregar a imagem.'))
    img.src = src
  })
}

/**
 * `offsetMm` é a distância final pretendida a partir da arte ORIGINAL (sem
 * borda) — pode ser negativa em relação à borda já aplicada na arte (ex:
 * borda de 2mm usada como sangria, com a faca a só 1mm da arte): nesse caso
 * a imagem já vem com a borda desenhada, então em vez de dilatar, precisamos
 * encolher (erodir) a máscara de volta pra que a faca fique a `offsetMm` da
 * arte original, mesmo que isso a deixe dentro da área da borda.
 */
export async function generateCutContourForArt(art: ImportedArt, offsetMm: number): Promise<CutContour> {
  if (!art.hasAlpha) {
    throw new MontagemImportError('Esta arte não tem fundo transparente. Use "Remover fundo" antes de gerar a linha de corte.')
  }

  const img = await loadImageElement(art.dataUrl)
  const scale = Math.min(1, WORKING_LONG_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
  const width = Math.max(1, Math.round(img.naturalWidth * scale))
  const height = Math.max(1, Math.round(img.naturalHeight * scale))

  // mmPerPx depende só da escala da imagem original (não do padding abaixo),
  // então pode ser calculado antes de montar o canvas de trabalho.
  const mmPerPx = art.widthMm / width
  const offsetPx = offsetMm / mmPerPx

  // A arte quase sempre já vem "colada" nas próprias bordas do canvas (ex:
  // depois de "Recortar fundo"). Sem espaço extra ao redor, uma dilatação
  // (offset positivo) não tem pra onde crescer nas bordas do canvas — o
  // array não se estende além de width×height — e a faca sai cortada
  // exatamente no limite da imagem em vez de ficar `offsetMm` além dela
  // (corte indevido / distância não-uniforme). O fechamento morfológico
  // (abaixo) também precisa de uma margem própria pra não "vazar" pra fora.
  // Por isso o canvas de trabalho é maior que a imagem (`paddingPx` de
  // moldura transparente em volta) sempre que há dilatação ou fechamento a
  // aplicar, e o resultado final é recolocado na origem da arte subtraindo
  // esse padding.
  const closingRadiusPx = Math.max(1, width / 700)
  const blurRadiusPx = closingRadiusPx
  const paddingPx = Math.ceil(Math.max(0, offsetPx) + closingRadiusPx + blurRadiusPx) + 2

  const canvas = document.createElement('canvas')
  canvas.width = width + paddingPx * 2
  canvas.height = height + paddingPx * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new MontagemImportError('Canvas não suportado neste navegador.')
  ctx.drawImage(img, paddingPx, paddingPx, width, height)

  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const mask = new Uint8Array(canvas.width * canvas.height)
  for (let p = 0; p < mask.length; p++) {
    mask[p] = data[p * 4 + 3] >= ALPHA_THRESHOLD ? 1 : 0
  }

  // offsetMm negativo (faca mais perto da arte do que a borda já aplicada,
  // ex: borda-sangria) — encolhe a máscara de volta em vez de crescer.
  const workingMask = offsetPx < 0
    ? erodeMaskByRadius(mask, canvas.width, canvas.height, -offsetPx)
    : mask

  const contoursPx = traceMaskContours(workingMask, canvas.width, canvas.height, {
    // Raio euclidiano exato (não arredonda pra inteiro) — a transformada de
    // distância aceita qualquer valor sem custo extra.
    dilateIterations: Math.max(0, offsetPx),
    // Fecha pontes/reentrâncias finas (ex: pernas de uma letra bem próximas)
    // antes de traçar, evitando que o contorno se auto-intersecte.
    closingRadiusPx,
    // Desfoca a máscara (e rebinariza) ANTES de traçar, pra eliminar o
    // serrilhado em escada de traçar pixels em bordas diagonais/curvas.
    // Importante: isto suaviza a MÁSCARA, não as coordenadas do polígono —
    // por isso não corre o risco de "fechar" uma reentrância estreita (o nó
    // de um laço, a folga entre duas pontas de fita) fazendo os dois lados
    // se cruzarem, como aconteceria suavizando o contorno já traçado.
    blurRadiusPx,
    blurPasses: 2,
    // Epsilon pequeno o bastante pra manter pontas finas (ex: raios, pontas
    // de letras) em vez de arredondá-las na simplificação.
    simplifyEpsilon: Math.max(0.35, width / 1000),
    minAreaPx: 6,
  })

  if (contoursPx.length === 0) {
    throw new MontagemImportError('Não foi possível detectar o contorno da arte — verifique se a remoção de fundo ficou correta.')
  }

  // Remove o padding de volta — (0,0) continua sendo o canto superior-
  // esquerdo da arte original, como o restante do sistema espera.
  return contoursPx.map((poly) => poly.map((p) => ({
    x: (p.x - paddingPx) * mmPerPx,
    y: (p.y - paddingPx) * mmPerPx,
  })))
}
