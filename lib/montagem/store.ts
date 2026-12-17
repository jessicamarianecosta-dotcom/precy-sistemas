import { useMemo } from 'react'
import { create } from 'zustand'
import { SHEET_PRESETS, packBobina, packFolha, singleItemResult, computeReductionSuggestion, type ReductionSuggestion } from './packing'
import { rotateArt } from './fileImport'
import { trimBackground, upscaleImage, removeBackgroundColor } from './imageProcessing'
import { addBorderToArt } from './addBorder'
import { generateCutContourForArt } from './cutContour'
import type { AssemblyMode, BobinaConfig, CropMarksConfig, CutContour, FolhaConfig, ImportedArt, PackingComparison, Rotation } from './types'

const DEFAULT_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 }
const DEFAULT_SPACING = { x: 2, y: 2 }

function defaultBobina(): BobinaConfig {
  return {
    rollWidthMm: 1200,
    rollLengthMm: 300,
    desiredQty: null,
    margins: { ...DEFAULT_MARGINS },
    spacing: { ...DEFAULT_SPACING },
    manualCols: null,
    manualRows: null,
  }
}

function defaultFolha(): FolhaConfig {
  return {
    preset: 'A4',
    sheetWidthMm: SHEET_PRESETS.A4.widthMm,
    sheetHeightMm: SHEET_PRESETS.A4.heightMm,
    margins: { ...DEFAULT_MARGINS },
    spacing: { ...DEFAULT_SPACING },
    desiredQty: null,
    manualCols: null,
    manualRows: null,
  }
}

function defaultCropMarks(): CropMarksConfig {
  return { enabled: false, bleedMm: 0, markLengthMm: 4, markOffsetMm: 2 }
}

interface BackgroundRemovalConfig {
  enabled: boolean
  removeHoles: boolean
}

function defaultBackgroundRemoval(): BackgroundRemovalConfig {
  return { enabled: false, removeHoles: false }
}

interface BorderConfig {
  enabled: boolean
  widthMm: number
  color: string
}

function defaultBorder(): BorderConfig {
  return { enabled: false, widthMm: 2, color: '#ffffff' }
}

interface UpscaleConfig {
  enabled: boolean
  factor: 2 | 3 | 4
}

function defaultUpscale(): UpscaleConfig {
  return { enabled: false, factor: 2 }
}

interface Snapshot {
  mode: AssemblyMode
  bobina: BobinaConfig
  folha: FolhaConfig
  cropMarks: CropMarksConfig
  rotation: Rotation
  backgroundRemoval: BackgroundRemovalConfig
  border: BorderConfig
  upscale: UpscaleConfig
}

interface MontagemState {
  /** Arte como veio do arquivo (já com recorte/upscale aplicados — esses são permanentes). Nunca tem rotação nem remoção de fundo aplicadas. */
  originalArt: ImportedArt | null
  /** Arte final (derivada de originalArt + remoção de fundo opcional + rotação) — é o que de fato é ladrilhado, visualizado e exportado. */
  art: ImportedArt | null
  mode: AssemblyMode
  bobina: BobinaConfig
  folha: FolhaConfig
  cropMarks: CropMarksConfig
  rotation: Rotation
  backgroundRemoval: BackgroundRemovalConfig
  border: BorderConfig
  upscale: UpscaleConfig
  cutContour: CutContour | null
  cutContourOffsetMm: number
  zoom: number
  loading: boolean
  error: string | null
  /** Aviso de que a arte foi girada automaticamente porque não cabia (null = nenhum aviso pendente). */
  autoFitNotice: string | null
  /** Sugestão de redução proporcional quando a arte não cabe nem girada (null = não aplicável / já resolvido). */
  reductionSuggestion: ReductionSuggestion | null

  past: Snapshot[]
  future: Snapshot[]

  setArt: (art: ImportedArt) => void
  clearArt: () => void
  setMode: (mode: AssemblyMode) => void
  updateBobina: (patch: Partial<BobinaConfig>) => void
  updateFolha: (patch: Partial<FolhaConfig>) => void
  applyPreset: (preset: FolhaConfig['preset']) => void
  updateCropMarks: (patch: Partial<CropMarksConfig>) => void
  setRotation: (rotation: Rotation) => Promise<void>
  trimArtBackground: () => Promise<void>
  eraseOriginalArt: (dataUrl: string) => Promise<void>
  applyReductionSuggestion: () => void
  dismissReductionSuggestion: () => void
  dismissAutoFitNotice: () => void
  setBackgroundRemovalEnabled: (enabled: boolean) => Promise<void>
  setBackgroundRemovalRemoveHoles: (removeHoles: boolean) => Promise<void>
  setBorderEnabled: (enabled: boolean) => Promise<void>
  setBorderWidthMm: (widthMm: number) => Promise<void>
  setBorderColor: (color: string) => Promise<void>
  setUpscaleFactor: (factor: 2 | 3 | 4) => Promise<void>
  generateCutContour: () => Promise<void>
  clearCutContour: () => void
  setCutContourOffsetMm: (offsetMm: number) => void
  setZoom: (zoom: number) => void
  undo: () => void
  redo: () => void
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void
  getComparison: () => PackingComparison | null
}

function snapshotOf(s: MontagemState): Snapshot {
  return {
    mode: s.mode,
    bobina: { ...s.bobina, margins: { ...s.bobina.margins }, spacing: { ...s.bobina.spacing } },
    folha: { ...s.folha, margins: { ...s.folha.margins }, spacing: { ...s.folha.spacing } },
    cropMarks: { ...s.cropMarks },
    rotation: s.rotation,
    backgroundRemoval: { ...s.backgroundRemoval },
    border: { ...s.border },
    upscale: { ...s.upscale },
  }
}

type Get = () => MontagemState
type Set = (partial: Partial<MontagemState> | ((s: MontagemState) => Partial<MontagemState>)) => void

/**
 * Recalcula `art` a partir de `originalArt` + melhoria de definição (se
 * ligada) + remoção de fundo (se ligada) + borda (se ligada) + rotação —
 * ponto único por onde toda mudança que afeta a imagem final passa.
 * Reversível: desligar qualquer um desses passos volta exatamente ao estado
 * anterior, sem precisar reimportar o arquivo. Qualquer recálculo invalida
 * a linha de corte gerada (ela precisa ser gerada de novo sobre a imagem
 * atualizada).
 */
async function recomputeArt(get: Get, set: Set) {
  const { originalArt, rotation, backgroundRemoval, border, upscale } = get()
  if (!originalArt) {
    set({ art: null, cutContour: null })
    return
  }
  set({ loading: true, error: null })
  try {
    let base = originalArt
    if (upscale.enabled) {
      base = await upscaleImage(base, upscale.factor)
    }
    if (backgroundRemoval.enabled) {
      base = await removeBackgroundColor(base, { removeHoles: backgroundRemoval.removeHoles })
    }
    if (border.enabled) {
      base = await addBorderToArt(base, { widthMm: border.widthMm, color: border.color })
    }
    const final = rotation === 0 ? base : await rotateArt(base, rotation)
    set({ art: final, loading: false, cutContour: null })
  } catch (e) {
    set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao processar a arte.' })
  }
}

/** Área útil (largura, altura) do container atual — altura null = sem limite (bobina no modo "informar quantidade", onde o comprimento cresce para acomodar). */
function usableAreaFor(mode: AssemblyMode, folha: FolhaConfig, bobina: BobinaConfig): { widthMm: number; heightMm: number | null } | null {
  if (mode === 'folha') {
    return {
      widthMm: folha.sheetWidthMm - folha.margins.left - folha.margins.right,
      heightMm: folha.sheetHeightMm - folha.margins.top - folha.margins.bottom,
    }
  }
  if (mode === 'bobina') {
    const widthMm = bobina.rollWidthMm - bobina.margins.left - bobina.margins.right
    const heightMm = bobina.desiredQty != null
      ? null
      : bobina.rollLengthMm != null ? bobina.rollLengthMm - bobina.margins.top - bobina.margins.bottom : null
    return { widthMm, heightMm }
  }
  return null
}

/**
 * Confere se a arte cabe no container atual (folha/bobina) e corrige
 * sozinha quando não cabe, nesta ordem: (1) se girar 90° resolve, gira de
 * verdade (a arte física, não só a conta) e avisa; (2) senão, calcula a
 * maior redução proporcional que faria caber e deixa como sugestão (nunca
 * aplica sozinha — precisa do botão "Aplicar redução"); (3) se nem isso for
 * possível (ex: margens maiores que a própria folha), não há o que sugerir,
 * e a tela mostra "Não encaixa" diretamente. Chamada após qualquer mudança
 * que possa afetar o encaixe: nova arte, modo, config de folha/bobina ou
 * rotação manual. Não entra em loop: só gira quando a orientação atual
 * ainda não cabia, e a orientação resultante sempre cabe por construção
 * (foi testada antes de girar) — uma nova checagem depois da rotação só
 * confirma o encaixe e não aciona outra rotação.
 */
async function checkFitAndAdjust(get: Get, set: Set) {
  const { art, mode, folha, bobina, rotation } = get()
  if (!art || mode === 'unidade') return

  const comparison = comparisonForMode(mode, folha, bobina, art.widthMm, art.heightMm)
  if (comparison.normal.fits) {
    set({ reductionSuggestion: null })
    return
  }

  if (comparison.rotated.fits) {
    const nextRotation = ((rotation + 90) % 360) as Rotation
    set({
      autoFitNotice: `A arte não coube no tamanho e na orientação originais — foi girada automaticamente para ${nextRotation}° para encaixar.`,
      reductionSuggestion: null,
    })
    await get().setRotation(nextRotation)
    return
  }

  const usable = usableAreaFor(mode, folha, bobina)
  const suggestion = usable ? computeReductionSuggestion(usable.widthMm, usable.heightMm, art.widthMm, art.heightMm) : null
  set({ reductionSuggestion: suggestion, autoFitNotice: null })
}

export const useMontagemStore = create<MontagemState>((set, get) => ({
  originalArt: null,
  art: null,
  mode: 'folha',
  bobina: defaultBobina(),
  folha: defaultFolha(),
  cropMarks: defaultCropMarks(),
  rotation: 0,
  backgroundRemoval: defaultBackgroundRemoval(),
  border: defaultBorder(),
  upscale: defaultUpscale(),
  cutContour: null,
  cutContourOffsetMm: 2,
  zoom: 1,
  loading: false,
  error: null,
  autoFitNotice: null,
  reductionSuggestion: null,
  past: [],
  future: [],

  setArt: (art) => {
    set({
      originalArt: art, art, rotation: 0,
      backgroundRemoval: defaultBackgroundRemoval(),
      border: defaultBorder(),
      upscale: defaultUpscale(),
      cutContour: null, error: null,
      autoFitNotice: null, reductionSuggestion: null,
    })
    void checkFitAndAdjust(get, set)
  },

  clearArt: () => set({
    originalArt: null, art: null, rotation: 0,
    backgroundRemoval: defaultBackgroundRemoval(),
    border: defaultBorder(),
    upscale: defaultUpscale(),
    cutContour: null,
    autoFitNotice: null, reductionSuggestion: null,
  }),

  setMode: (mode) => {
    const snap = snapshotOf(get())
    set((s) => ({ mode, past: [...s.past, snap], future: [] }))
    void checkFitAndAdjust(get, set)
  },

  updateBobina: (patch) => {
    const snap = snapshotOf(get())
    set((s) => ({ bobina: { ...s.bobina, ...patch }, past: [...s.past, snap], future: [] }))
    void checkFitAndAdjust(get, set)
  },

  updateFolha: (patch) => {
    const snap = snapshotOf(get())
    set((s) => ({ folha: { ...s.folha, ...patch }, past: [...s.past, snap], future: [] }))
    void checkFitAndAdjust(get, set)
  },

  applyPreset: (preset) => {
    const snap = snapshotOf(get())
    const dims = preset === 'custom' ? null : SHEET_PRESETS[preset]
    set((s) => ({
      folha: {
        ...s.folha,
        preset,
        sheetWidthMm: dims ? dims.widthMm : s.folha.sheetWidthMm,
        sheetHeightMm: dims ? dims.heightMm : s.folha.sheetHeightMm,
      },
      past: [...s.past, snap],
      future: [],
    }))
    void checkFitAndAdjust(get, set)
  },

  updateCropMarks: (patch) => set((s) => ({ cropMarks: { ...s.cropMarks, ...patch } })),

  setRotation: async (rotation) => {
    const snap = snapshotOf(get())
    set({ rotation, past: [...get().past, snap], future: [] })
    await recomputeArt(get, set)
    void checkFitAndAdjust(get, set)
  },

  trimArtBackground: async () => {
    const { originalArt } = get()
    if (!originalArt) return
    set({ loading: true, error: null })
    try {
      const trimmed = await trimBackground(originalArt)
      set({ originalArt: trimmed, loading: false })
      await recomputeArt(get, set)
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao recortar o fundo da arte.' })
    }
  },

  eraseOriginalArt: async (dataUrl) => {
    const { originalArt } = get()
    if (!originalArt) return
    set({ originalArt: { ...originalArt, dataUrl, hasAlpha: true }, error: null })
    await recomputeArt(get, set)
  },

  applyReductionSuggestion: () => {
    const { reductionSuggestion, art, originalArt } = get()
    if (!reductionSuggestion || !art || !originalArt) return
    const { suggestedWidthMm, suggestedHeightMm } = reductionSuggestion
    // `art` pode estar rotacionado (largura/altura trocadas) em relação a
    // `originalArt` — em vez de copiar a medida sugerida direto (o que
    // inverteria `originalArt` quando a rotação for 90°/270°), aplica a
    // MESMA escala proporcional (um só fator, igual nos dois eixos) a cada
    // um na sua própria orientação original.
    const scale = suggestedWidthMm / art.widthMm
    set({
      art: { ...art, widthMm: suggestedWidthMm, heightMm: suggestedHeightMm },
      originalArt: { ...originalArt, widthMm: originalArt.widthMm * scale, heightMm: originalArt.heightMm * scale },
      reductionSuggestion: null,
      cutContour: null,
    })
    void checkFitAndAdjust(get, set)
  },

  dismissReductionSuggestion: () => set({ reductionSuggestion: null }),
  dismissAutoFitNotice: () => set({ autoFitNotice: null }),

  setBackgroundRemovalEnabled: async (enabled) => {
    const snap = snapshotOf(get())
    set((s) => ({ backgroundRemoval: { ...s.backgroundRemoval, enabled }, past: [...s.past, snap], future: [] }))
    await recomputeArt(get, set)
  },

  setBackgroundRemovalRemoveHoles: async (removeHoles) => {
    const snap = snapshotOf(get())
    set((s) => ({ backgroundRemoval: { ...s.backgroundRemoval, removeHoles }, past: [...s.past, snap], future: [] }))
    if (get().backgroundRemoval.enabled) await recomputeArt(get, set)
  },

  setBorderEnabled: async (enabled) => {
    const snap = snapshotOf(get())
    set((s) => ({ border: { ...s.border, enabled }, past: [...s.past, snap], future: [] }))
    await recomputeArt(get, set)
  },

  setBorderWidthMm: async (widthMm) => {
    const snap = snapshotOf(get())
    set((s) => ({ border: { ...s.border, widthMm }, past: [...s.past, snap], future: [] }))
    if (get().border.enabled) await recomputeArt(get, set)
  },

  setBorderColor: async (color) => {
    const snap = snapshotOf(get())
    set((s) => ({ border: { ...s.border, color }, past: [...s.past, snap], future: [] }))
    if (get().border.enabled) await recomputeArt(get, set)
  },

  setUpscaleFactor: async (factor) => {
    const snap = snapshotOf(get())
    const current = get().upscale
    // Clicar no fator já ativo desmarca; clicar em outro fator ativa com esse fator.
    const enabled = !(current.enabled && current.factor === factor)
    set({ upscale: { enabled, factor }, past: [...get().past, snap], future: [] })
    await recomputeArt(get, set)
  },

  generateCutContour: async () => {
    const { art, cutContourOffsetMm, border } = get()
    if (!art) return
    set({ loading: true, error: null })
    try {
      // "Distância da arte" sempre conta a partir da arte ORIGINAL, não da
      // borda já adicionada. Se for menor que a borda, a faca fica DENTRO
      // dela de propósito — é o uso de borda como "sangria": a faca sempre
      // corta dentro da área branca, mesmo com uma pequena variação na
      // impressão (ex: borda 2mm + distância 1mm = faca 1mm da arte, 1mm
      // para dentro da borda). Se for maior, fica além da borda. Só quando
      // são iguais a faca cai exatamente na borda.
      const borderWidthMm = border.enabled ? border.widthMm : 0
      const netOffsetMm = cutContourOffsetMm - borderWidthMm
      const contour = await generateCutContourForArt(art, netOffsetMm)
      set({ cutContour: contour, loading: false })
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao gerar a linha de corte.' })
    }
  },

  clearCutContour: () => set({ cutContour: null }),
  setCutContourOffsetMm: (offsetMm) => set({ cutContourOffsetMm: offsetMm }),

  setZoom: (zoom) => set({ zoom: Math.min(4, Math.max(0.1, zoom)) }),

  undo: () => {
    const { past } = get()
    if (past.length === 0) return
    const previous = past[past.length - 1]
    const currentSnap = snapshotOf(get())
    set((s) => ({
      ...previous,
      past: s.past.slice(0, -1),
      future: [currentSnap, ...s.future],
    }))
    void recomputeArt(get, set)
  },

  redo: () => {
    const { future } = get()
    if (future.length === 0) return
    const next = future[0]
    const currentSnap = snapshotOf(get())
    set((s) => ({
      ...next,
      future: s.future.slice(1),
      past: [...s.past, currentSnap],
    }))
    void recomputeArt(get, set)
  },

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),

  getComparison: () => {
    const s = get()
    if (!s.art) return null
    return comparisonForMode(s.mode, s.folha, s.bobina, s.art.widthMm, s.art.heightMm)
  },
}))

/**
 * "Peça única": sem folha nem bobina, só a arte sozinha — reaproveita o
 * mesmo `PackingComparison` genérico com um resultado 1×1 do tamanho exato
 * da arte, pra toda a UI (resumo, prévia, exportação) tratar os três modos
 * de forma uniforme.
 */
function comparisonForMode(mode: AssemblyMode, folha: FolhaConfig, bobina: BobinaConfig, widthMm: number, heightMm: number): PackingComparison {
  if (mode === 'folha') return packFolha(folha, widthMm, heightMm)
  if (mode === 'bobina') return packBobina(bobina, widthMm, heightMm)
  const single = singleItemResult(widthMm, heightMm)
  return { best: single, normal: single, rotated: single }
}

/**
 * Hook reativo para o resultado do cálculo — recalcula sempre que arte, modo
 * ou configuração mudam. `getComparison()` na store não é reativo por si só
 * (lê via `get()`), por isso os componentes devem usar este hook.
 */
export function useMontagemComparison(): PackingComparison | null {
  const art = useMontagemStore((s) => s.art)
  const mode = useMontagemStore((s) => s.mode)
  const bobina = useMontagemStore((s) => s.bobina)
  const folha = useMontagemStore((s) => s.folha)

  return useMemo(() => {
    if (!art) return null
    return comparisonForMode(mode, folha, bobina, art.widthMm, art.heightMm)
  }, [art, mode, bobina, folha])
}
