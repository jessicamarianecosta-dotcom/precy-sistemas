/**
 * PRECY MONTAGEM — adiciona uma borda sólida ao redor da arte (depois da
 * remoção de fundo), crescendo a silhueta por uma distância em mm e
 * preenchendo o anel novo com uma cor (branca, preta ou qualquer outra,
 * inclusive pipetada da própria arte via o seletor de cor nativo do
 * navegador). A arte física (mm) cresce de verdade — a faca gerada depois
 * acompanha essa nova silhueta maior, cortando ao redor da borda.
 */

import { MontagemImportError } from './fileImport'
import { blurMaskAndRethreshold, closeMaskByRadius, dilateMaskByRadiusAA } from './contourTrace'
import type { ImportedArt } from './types'

/**
 * Maior lado de trabalho final (px) — a borda é devolvida nesta resolução
 * (alta o bastante para boa densidade de impressão). Ao contrário de antes,
 * a arte é escalada para esta resolução tanto para CIMA quanto para baixo
 * (nunca fica "presa" na resolução nativa do arquivo original): sem isso,
 * uma arte pequena (poucos pixels nativos) processava a borda na própria
 * resolução baixa do arquivo, e cada pixel de trabalho cobria uma fração
 * grande de mm — é isso que fazia o anel sair visivelmente serrilhado
 * mesmo com a suavização abaixo, que só tem o que suavizar dentro da
 * resolução disponível.
 */
const BASE_BORDER_WORKING_LONG_EDGE = 2400
/**
 * Fator de supersampling: a máscara e o anel da borda são de fato
 * calculados numa tela interna `SUPERSAMPLE`× maior que a resolução final
 * acima, e só depois reduzidos (downsample, com reamostragem de alta
 * qualidade do navegador) de volta para ela. Isso dá um anti-aliasing
 * muito mais eficaz que suavizar diretamente na resolução final: cada
 * pixel final passa a ser a média de várias amostras internas, em vez de
 * só 1, eliminando o degrau em escada tanto da curva do anel quanto da
 * borda externa suave (`dilateMaskByRadiusAA`) — que na resolução final
 * sozinha não tem amostras suficientes para ficar realmente lisa.
 */
const SUPERSAMPLE = 2
/** Teto do lado maior da tela interna supersampleada, para não travar o navegador com imagens já grandes — reduz o fator de supersampling (nunca abaixo de 1×) em vez de simplesmente não supersamplear. */
const MAX_SUPERSAMPLED_LONG_EDGE = 3600
const ALPHA_THRESHOLD = 32

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new MontagemImportError('Não foi possível carregar a imagem.'))
    img.src = src
  })
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim()
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  const n = parseInt(full, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

export interface AddBorderOptions {
  widthMm: number
  /** Cor em hex, ex: "#ffffff". */
  color: string
}

/**
 * `baseArt` deve ser a arte já com fundo removido (hasAlpha true) e ANTES de
 * qualquer borda já adicionada — como a remoção de fundo, isso roda sobre o
 * `originalArt` (ou o resultado dela) dentro do pipeline da store, nunca
 * incrementalmente sobre uma arte já bordeada.
 */
export async function addBorderToArt(baseArt: ImportedArt, opts: AddBorderOptions): Promise<ImportedArt> {
  if (!baseArt.hasAlpha) {
    throw new MontagemImportError('Esta arte não tem fundo transparente. Use "Remover fundo" antes de adicionar uma borda.')
  }
  if (opts.widthMm <= 0) return baseArt

  const img = await loadImageElement(baseArt.dataUrl)
  // Escala SEMPRE para a resolução de trabalho final (para cima ou para
  // baixo) — ver comentário de `BASE_BORDER_WORKING_LONG_EDGE` acima.
  const scale = BASE_BORDER_WORKING_LONG_EDGE / Math.max(img.naturalWidth, img.naturalHeight)
  const baseW = Math.max(1, Math.round(img.naturalWidth * scale))
  const baseH = Math.max(1, Math.round(img.naturalHeight * scale))

  const mmPerPx = baseArt.widthMm / baseW
  const borderPx = Math.max(1, opts.widthMm / mmPerPx)
  // Proporcional ao raio da própria borda (não ao tamanho da imagem): numa
  // borda fina isso suaviza só o serrilhado de pixel, mas numa borda grossa
  // (a distância normal de uma borda-sangria) também arredonda as pontas e
  // reentrâncias mais estreitas da silhueta (pontas de fita, vinco de um
  // laço) em vez de copiá-las 1:1 — sem isso a borda sai visivelmente mais
  // "espinhenta"/áspera que a arte original, mesmo já sem o degrau em
  // escada (ver `dilateMaskByRadiusAA` abaixo).
  const smoothRadiusPx = Math.max(1, borderPx * 0.35)
  const paddingPx = Math.ceil(borderPx + smoothRadiusPx) + 4

  // Dimensões finais (o que este arquivo devolve) — sem supersampling.
  const paddedW = baseW + paddingPx * 2
  const paddedH = baseH + paddingPx * 2

  // Fator de supersampling efetivo para esta imagem: reduz (nunca abaixo de
  // 1×) se o produto ultrapassar o teto de memória/tempo, em vez de
  // desligar o antialiasing inteiro para imagens grandes.
  const uncappedSsLongEdge = Math.max(paddedW, paddedH) * SUPERSAMPLE
  const ss = uncappedSsLongEdge > MAX_SUPERSAMPLED_LONG_EDGE
    ? Math.max(1, MAX_SUPERSAMPLED_LONG_EDGE / Math.max(paddedW, paddedH))
    : SUPERSAMPLE

  const ssW = Math.max(1, Math.round(paddedW * ss))
  const ssH = Math.max(1, Math.round(paddedH * ss))
  const ssPaddingPx = paddingPx * ss
  const ssBaseW = baseW * ss
  const ssBaseH = baseH * ss

  // Tela interna, maior que o resultado final — a arte original é
  // reamostrada diretamente para esta resolução mais alta (o navegador já
  // interpola o alfa, o que por si só já dá uma borda de silhueta mais
  // fiel/sub-pixel que a grade nativa, pequena ou não, da arte original).
  const ssCanvas = document.createElement('canvas')
  ssCanvas.width = ssW
  ssCanvas.height = ssH
  const ssCtx = ssCanvas.getContext('2d')
  if (!ssCtx) throw new MontagemImportError('Canvas não suportado neste navegador.')
  ssCtx.imageSmoothingEnabled = true
  ssCtx.imageSmoothingQuality = 'high'
  ssCtx.drawImage(img, ssPaddingPx, ssPaddingPx, ssBaseW, ssBaseH)

  const ssImageData = ssCtx.getImageData(0, 0, ssW, ssH)
  const ssData = ssImageData.data

  const ssMask = new Uint8Array(ssW * ssH)
  for (let p = 0; p < ssMask.length; p++) ssMask[p] = ssData[p * 4 + 3] >= ALPHA_THRESHOLD ? 1 : 0

  // Todos os raios abaixo precisam crescer pelo mesmo fator `ss`, já que
  // estão sendo calculados na tela supersampleada, não na final.
  const ssBorderPx = borderPx * ss
  const ssSmoothRadiusPx = smoothRadiusPx * ss

  // Suaviza a silhueta (mesma técnica usada na linha de corte, em
  // contourTrace.ts) antes de dilatar — sem isso, o anel da borda copia
  // cada serrilhado de pixel da arte original (pontas de fita, serrilhado
  // de antialiasing) e sai visivelmente mais "áspero" que a própria arte.
  const smoothedMask = blurMaskAndRethreshold(
    closeMaskByRadius(ssMask, ssW, ssH, ssSmoothRadiusPx),
    ssW, ssH, ssSmoothRadiusPx, 2,
  )
  // Cobertura contínua (0..1) em vez de um corte binário — a ponta externa
  // do anel ganha uma transição suave em vez do degrau em escada que uma
  // máscara 0/255 sempre produz, mesmo sobre uma silhueta já lisa. O
  // feather também cresce com `ss` para continuar cobrindo ~1px na
  // resolução FINAL depois do downsample abaixo.
  const coverage = dilateMaskByRadiusAA(smoothedMask, ssW, ssH, ssBorderPx, Math.max(1, ss))
  const { r, g, b } = hexToRgb(opts.color)

  for (let p = 0; p < ssMask.length; p++) {
    // Nunca sobrescreve um pixel real da arte (máscara ORIGINAL, não a
    // suavizada) — a suavização só decide até onde o anel novo se estende.
    if (ssMask[p] === 1) continue
    const cov = coverage[p]
    if (cov <= 0) continue
    const i = p * 4
    ssData[i] = r; ssData[i + 1] = g; ssData[i + 2] = b; ssData[i + 3] = Math.round(cov * 255)
  }
  ssCtx.putImageData(ssImageData, 0, 0)

  // Reduz (downsample) da tela supersampleada para a resolução final — cada
  // pixel final passa a ser uma média de várias amostras internas, o que
  // elimina o degrau em escada tanto da curva do anel quanto da transição
  // suave da borda externa, de forma consistente na prévia e no arquivo
  // exportado (ambos partem deste mesmo `dataUrl`).
  const canvas = document.createElement('canvas')
  canvas.width = paddedW
  canvas.height = paddedH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new MontagemImportError('Canvas não suportado neste navegador.')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(ssCanvas, 0, 0, ssW, ssH, 0, 0, paddedW, paddedH)

  return {
    ...baseArt,
    dataUrl: canvas.toDataURL('image/png'),
    widthPx: paddedW,
    heightPx: paddedH,
    widthMm: baseArt.widthMm + opts.widthMm * 2,
    heightMm: baseArt.heightMm + opts.widthMm * 2,
  }
}
