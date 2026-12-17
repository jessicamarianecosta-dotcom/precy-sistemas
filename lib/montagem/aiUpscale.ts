/**
 * PRECY MONTAGEM — ampliação de resolução via rede neural (super-resolução),
 * rodando inteiramente no navegador do usuário (TensorFlow.js + UpscalerJS,
 * modelo ESRGAN "slim" 2×). Sem API paga, sem custo de servidor: os pesos do
 * modelo (~900KB) são servidos como arquivo estático deste próprio site
 * (`/models/esrgan-slim/x2/`) e baixados uma única vez pelo navegador
 * (que depois os mantém em cache), nunca enviados a terceiros.
 *
 * O modelo em si só enxerga os 3 canais de cor (RGB) — por isso o canal
 * alfa é tratado à parte: extraído da arte original, reamostrado
 * separadamente (reamostragem de alta qualidade do próprio navegador, para
 * o mesmo tamanho final) e recombinado com o resultado colorido da IA no
 * final, preservando a transparência da arte.
 */

import { MontagemImportError } from './fileImport'
import type { ImportedArt } from './types'

/** Modelo auto-hospedado (ver public/models/esrgan-slim/x2/) — evita depender de uma CDN externa (jsdelivr/unpkg) em produção. */
const MODEL_JSON_PATH = '/models/esrgan-slim/x2/model.json'
const AI_UPSCALE_FACTOR = 2

export interface AiUpscaleProgress {
  /** 'loading-model': baixando/preparando os pesos da rede (só a primeira vez; depois fica em cache do navegador). 'processing': de fato ampliando a imagem, com percentual real por "pedaço" (patch) processado. */
  phase: 'loading-model' | 'processing'
  /** 0–100. */
  pct: number
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new MontagemImportError('Não foi possível carregar a imagem.'))
    img.src = src
  })
}

function get2dContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new MontagemImportError('Canvas não suportado neste navegador.')
  return ctx
}

type UpscalerInstance = { execute: (image: HTMLCanvasElement, opts: { patchSize: number; padding: number; progress: (amount: number) => void }) => Promise<string> }
type UpscalerConstructor = new (opts: { model: unknown }) => UpscalerInstance

/**
 * Carrega a biblioteca (UpscalerJS + TensorFlow.js) e o modelo só quando
 * necessário (dynamic import) — essas dependências são pesadas e giram em
 * torno de WebGL/DOM, então nunca devem entrar no bundle do servidor nem
 * ser carregadas antes do usuário realmente clicar em "Ampliar com IA".
 * O resultado fica em cache (módulo nunca recarrega o modelo 2x vezes na
 * mesma sessão da página).
 */
let upscalerPromise: Promise<UpscalerInstance> | null = null

async function getUpscalerInstance(): Promise<UpscalerInstance> {
  if (!upscalerPromise) {
    upscalerPromise = (async () => {
      const [upscalerModule, esrganModule] = await Promise.all([
        import('upscaler'),
        import('@upscalerjs/esrgan-slim/2x'),
      ])
      const Upscaler = upscalerModule.default as unknown as UpscalerConstructor
      const esrganSlim2x = esrganModule.default
      return new Upscaler({
        model: { ...esrganSlim2x, path: MODEL_JSON_PATH },
      })
    })().catch((e) => {
      upscalerPromise = null // permite tentar de novo numa próxima chamada em vez de ficar travado num erro permanente
      throw e
    })
  }
  return upscalerPromise
}

/**
 * Amplia `art` em 2× usando o modelo de IA (ESRGAN slim), preservando
 * proporção e transparência. Não muda o tamanho físico (mm) — só a
 * densidade de pixels, como o upscale clássico já existente.
 */
export async function upscaleArtWithAI(art: ImportedArt, onProgress?: (p: AiUpscaleProgress) => void): Promise<ImportedArt> {
  if (typeof window === 'undefined') {
    throw new MontagemImportError('O upscale com IA só funciona no navegador.')
  }

  onProgress?.({ phase: 'loading-model', pct: 0 })
  let upscaler: UpscalerInstance
  try {
    upscaler = await getUpscalerInstance()
  } catch {
    throw new MontagemImportError('Não foi possível carregar o modelo de IA. Verifique sua conexão e tente novamente.')
  }
  onProgress?.({ phase: 'loading-model', pct: 100 })

  const img = await loadImageElement(art.dataUrl)
  const srcW = img.naturalWidth
  const srcH = img.naturalHeight
  const targetW = srcW * AI_UPSCALE_FACTOR
  const targetH = srcH * AI_UPSCALE_FACTOR

  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = srcW
  srcCanvas.height = srcH
  get2dContext(srcCanvas).drawImage(img, 0, 0)

  let resultBase64: string
  try {
    resultBase64 = await upscaler.execute(srcCanvas, {
      patchSize: 64,
      padding: 4,
      progress: (amount) => {
        const pct = Math.round(Math.min(1, Math.max(0, amount)) * 100)
        onProgress?.({ phase: 'processing', pct })
      },
    })
  } catch (e) {
    throw new MontagemImportError(e instanceof Error ? `Falha ao ampliar com IA: ${e.message}` : 'Falha ao ampliar com IA.')
  }

  const upscaledImg = await loadImageElement(resultBase64)

  // Canal alfa ampliado À PARTE (reamostragem de alta qualidade do próprio
  // navegador para o tamanho final) — o modelo de IA só devolve RGB opaco.
  const alphaCanvas = document.createElement('canvas')
  alphaCanvas.width = targetW
  alphaCanvas.height = targetH
  const alphaCtx = get2dContext(alphaCanvas)
  alphaCtx.imageSmoothingEnabled = true
  alphaCtx.imageSmoothingQuality = 'high'
  alphaCtx.drawImage(img, 0, 0, targetW, targetH)
  const alphaData = alphaCtx.getImageData(0, 0, targetW, targetH).data

  const finalCanvas = document.createElement('canvas')
  finalCanvas.width = targetW
  finalCanvas.height = targetH
  const finalCtx = get2dContext(finalCanvas)
  finalCtx.imageSmoothingEnabled = true
  finalCtx.imageSmoothingQuality = 'high'
  // O resultado da IA já deveria sair com targetW×targetH; desenhar com
  // tamanho explícito protege contra qualquer diferença de 1-2px vinda do
  // ladrilhamento interno em "patches" do modelo.
  finalCtx.drawImage(upscaledImg, 0, 0, targetW, targetH)
  const finalImageData = finalCtx.getImageData(0, 0, targetW, targetH)
  const finalData = finalImageData.data

  if (art.hasAlpha) {
    const total = targetW * targetH
    for (let p = 0; p < total; p++) finalData[p * 4 + 3] = alphaData[p * 4 + 3]
  }
  finalCtx.putImageData(finalImageData, 0, 0)

  return {
    ...art,
    dataUrl: finalCanvas.toDataURL('image/png'),
    widthPx: targetW,
    heightPx: targetH,
  }
}

export function getAiUpscaleFactor(): number {
  return AI_UPSCALE_FACTOR
}
