import { useMemo } from 'react'
import { create } from 'zustand'
import { SHEET_PRESETS, packBobina, packFolha, singleItemResult } from './packing'
import { rotateArt } from './fileImport'
import { trimBackground, upscaleImage, removeBackgroundColor } from './imageProcessing'
import { addBorderToArt } from './addBorder'
import { generateCutContourForArt } from './cutContour'
import { packMultiShelf, type MixItemInput, type MixItemTiles } from './layout'
import { upscaleArtWithAI, type AiUpscaleProgress } from './aiUpscale'
import { REGISTRATION_MARKS_FEATURE_ENABLED } from './featureFlags'
import type { AssemblyMode, BobinaConfig, CropMarksConfig, CutContour, ExtraArtEntry, FolhaConfig, ImportedArt, PackingComparison, RegistrationMarksConfig, Rotation } from './types'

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

/**
 * `enabled: false` por padrão aqui também — mesmo que `REGISTRATION_MARKS_FEATURE_ENABLED`
 * seja ligada no futuro, ninguém já começa com marcas de registro ativas.
 */
function defaultRegistrationMarks(): RegistrationMarksConfig {
  return { enabled: false, sizeMm: 5, insetMm: 5 }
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
  /**
   * Igual a `art`, mas SEM a borda aplicada (ainda com remoção de fundo e
   * rotação, se ligadas) — é sobre esta arte que a faca é gerada (ver
   * `generateCutContour`), nunca sobre `art`: assim o contorno de corte
   * sempre segue o alfa real da arte original, inclusive em vãos e
   * encaixes côncavos, em vez de herdar o contorno já suavizado/dilatado da
   * borda. Null quando não há arte ou quando a arte é uma 'shape'.
   */
  preBorderArt: ImportedArt | null
  mode: AssemblyMode
  bobina: BobinaConfig
  folha: FolhaConfig
  cropMarks: CropMarksConfig
  /** Marcas de registro para plotter — ver `REGISTRATION_MARKS_FEATURE_ENABLED` em `featureFlags.ts`. `enabled` fica travado em `false` enquanto a flag estiver desligada. */
  registrationMarks: RegistrationMarksConfig
  rotation: Rotation
  backgroundRemoval: BackgroundRemovalConfig
  border: BorderConfig
  upscale: UpscaleConfig
  cutContour: CutContour | null
  cutContourOffsetMm: number
  /** Nome base (sem prefixo/extensão) usado para os arquivos baixados — ver `sanitizeFileNamePart`. */
  fileName: string
  /** Progresso do upscale com IA (ver `aiUpscale.ts`) enquanto roda; null quando parado/concluído. */
  aiUpscaleProgress: AiUpscaleProgress | null
  /** Tamanho do pincel da borracha, em mm (na resolução nativa da arte original, antes de qualquer upscale/borda). */
  eraserBrushMm: number
  /** `originalArt.dataUrl` antes de cada traço de borracha já aplicado — "Desfazer" (da borracha) empilha/desempilha aqui. Limitado a um número pequeno de passos para não crescer sem limite. */
  eraserHistory: string[]
  /** Cópia da arte como estava antes de qualquer apagão — "Restaurar arte original" volta pra cá. Capturada no import do arquivo (`setArt`), não a cada traço. */
  eraserBaseline: ImportedArt | null
  zoom: number
  loading: boolean
  error: string | null

  /**
   * Artes adicionais "congeladas" na mistura (ver `ExtraArtEntry`) — cada
   * uma com sua própria quantidade e linha de corte, independentes da arte
   * principal (`art`) que continua sendo a única editada nos painéis
   * acima. Vazio por padrão: o fluxo de uma arte só continua exatamente
   * como era, sem nenhuma dessas artes extras.
   */
  extraArts: ExtraArtEntry[]

  past: Snapshot[]
  future: Snapshot[]

  setArt: (art: ImportedArt) => void
  setFileName: (fileName: string) => void
  clearArt: () => void
  setMode: (mode: AssemblyMode) => void
  updateBobina: (patch: Partial<BobinaConfig>) => void
  updateFolha: (patch: Partial<FolhaConfig>) => void
  applyPreset: (preset: FolhaConfig['preset']) => void
  updateCropMarks: (patch: Partial<CropMarksConfig>) => void
  /** Sem efeito enquanto `REGISTRATION_MARKS_FEATURE_ENABLED` for `false` (ver `featureFlags.ts`) — segundo bloqueio proposital. */
  updateRegistrationMarks: (patch: Partial<RegistrationMarksConfig>) => void
  setRotation: (rotation: Rotation) => Promise<void>
  trimArtBackground: () => Promise<void>
  /** Amplia a arte original 2× com IA (ESRGAN, client-side) — ver `aiUpscale.ts`. Devolve as dimensões (px) antes/depois, ou null se falhou/cancelou. */
  applyAiUpscale: () => Promise<{ beforeW: number; beforeH: number; afterW: number; afterH: number } | null>
  setBackgroundRemovalEnabled: (enabled: boolean) => Promise<void>
  setBackgroundRemovalRemoveHoles: (removeHoles: boolean) => Promise<void>
  setBorderEnabled: (enabled: boolean) => Promise<void>
  setBorderWidthMm: (widthMm: number) => Promise<void>
  setBorderColor: (color: string) => Promise<void>
  setUpscaleFactor: (factor: 2 | 3 | 4) => Promise<void>
  setEraserBrushMm: (mm: number) => void
  /** Aplica um traço já desenhado (dataUrl completo da arte original com o traço apagado) — chamado uma vez por traço (ao soltar o ponteiro), nunca a cada movimento, para não disparar o pipeline inteiro (borda/faca/export) a cada pixel arrastado. */
  commitEraseStroke: (dataUrl: string) => Promise<void>
  eraserUndo: () => Promise<void>
  eraserRestoreOriginal: () => Promise<void>
  generateCutContour: () => Promise<void>
  clearCutContour: () => void
  setCutContourOffsetMm: (offsetMm: number) => void
  /** Congela a arte principal atual (com a borda já aplicada, se houver) como uma arte extra da mistura, com sua própria quantidade e sua própria linha de corte. Não altera a arte principal. */
  addCurrentArtToMix: (qty: number) => Promise<void>
  removeFromMix: (id: string) => void
  updateMixQty: (id: string, qty: number) => void
  clearMix: () => void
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
    set({ art: null, preBorderArt: null, cutContour: null })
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
    // Snapshot ANTES da borda — a faca é gerada a partir desta versão (ver
    // `preBorderArt`), nunca da versão com borda já desenhada por cima.
    const preBorder = rotation === 0 ? base : await rotateArt(base, rotation)
    if (border.enabled) {
      base = await addBorderToArt(base, { widthMm: border.widthMm, color: border.color })
    }
    const final = rotation === 0 ? base : await rotateArt(base, rotation)
    set({ art: final, preBorderArt: preBorder, loading: false, cutContour: null })
  } catch (e) {
    set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao processar a arte.' })
  }
}

export const useMontagemStore = create<MontagemState>((set, get) => ({
  originalArt: null,
  art: null,
  preBorderArt: null,
  mode: 'folha',
  bobina: defaultBobina(),
  folha: defaultFolha(),
  cropMarks: defaultCropMarks(),
  registrationMarks: defaultRegistrationMarks(),
  rotation: 0,
  backgroundRemoval: defaultBackgroundRemoval(),
  border: defaultBorder(),
  upscale: defaultUpscale(),
  cutContour: null,
  cutContourOffsetMm: 2,
  fileName: '',
  aiUpscaleProgress: null,
  eraserBrushMm: 3,
  eraserHistory: [],
  eraserBaseline: null,
  zoom: 1,
  loading: false,
  error: null,
  extraArts: [],
  past: [],
  future: [],

  setArt: (art) => set({
    originalArt: art, art, preBorderArt: art, rotation: 0,
    backgroundRemoval: defaultBackgroundRemoval(),
    border: defaultBorder(),
    upscale: defaultUpscale(),
    cutContour: null, error: null,
    eraserBaseline: art, eraserHistory: [],
  }),

  setFileName: (fileName) => set({ fileName }),

  clearArt: () => set({
    originalArt: null, art: null, preBorderArt: null, rotation: 0,
    backgroundRemoval: defaultBackgroundRemoval(),
    border: defaultBorder(),
    upscale: defaultUpscale(),
    cutContour: null,
    eraserBaseline: null, eraserHistory: [],
  }),

  setMode: (mode) => {
    const snap = snapshotOf(get())
    set((s) => ({ mode, past: [...s.past, snap], future: [] }))
  },

  updateBobina: (patch) => {
    const snap = snapshotOf(get())
    set((s) => ({ bobina: { ...s.bobina, ...patch }, past: [...s.past, snap], future: [] }))
  },

  updateFolha: (patch) => {
    const snap = snapshotOf(get())
    set((s) => ({ folha: { ...s.folha, ...patch }, past: [...s.past, snap], future: [] }))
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
  },

  updateCropMarks: (patch) => set((s) => ({ cropMarks: { ...s.cropMarks, ...patch } })),

  updateRegistrationMarks: (patch) => {
    // Recurso ainda desativado por padrão (ver `featureFlags.ts`): ignora
    // qualquer tentativa de alterar a config enquanto a flag estiver
    // desligada, para que não haja nenhum caminho de código que ligue as
    // marcas de registro sem querer.
    if (!REGISTRATION_MARKS_FEATURE_ENABLED) return
    set((s) => ({ registrationMarks: { ...s.registrationMarks, ...patch } }))
  },

  setRotation: async (rotation) => {
    const snap = snapshotOf(get())
    set({ rotation, past: [...get().past, snap], future: [] })
    await recomputeArt(get, set)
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

  applyAiUpscale: async () => {
    const { originalArt } = get()
    if (!originalArt) return null
    const beforeW = originalArt.widthPx
    const beforeH = originalArt.heightPx
    set({ loading: true, error: null, aiUpscaleProgress: { phase: 'loading-model', pct: 0 } })
    try {
      const upscaled = await upscaleArtWithAI(originalArt, (p) => set({ aiUpscaleProgress: p }))
      set({ originalArt: upscaled, loading: false, aiUpscaleProgress: null })
      await recomputeArt(get, set)
      return { beforeW, beforeH, afterW: upscaled.widthPx, afterH: upscaled.heightPx }
    } catch (e) {
      set({ loading: false, aiUpscaleProgress: null, error: e instanceof Error ? e.message : 'Falha ao ampliar com IA.' })
      return null
    }
  },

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

  setEraserBrushMm: (mm) => set({ eraserBrushMm: Math.max(0.1, mm) }),

  commitEraseStroke: async (dataUrl) => {
    const { originalArt, eraserHistory } = get()
    if (!originalArt) return
    const MAX_ERASER_HISTORY = 20
    set({
      originalArt: { ...originalArt, dataUrl, hasAlpha: true },
      eraserHistory: [...eraserHistory, originalArt.dataUrl].slice(-MAX_ERASER_HISTORY),
    })
    await recomputeArt(get, set)
  },

  eraserUndo: async () => {
    const { originalArt, eraserHistory } = get()
    if (!originalArt || eraserHistory.length === 0) return
    const previousDataUrl = eraserHistory[eraserHistory.length - 1]
    set({
      originalArt: { ...originalArt, dataUrl: previousDataUrl },
      eraserHistory: eraserHistory.slice(0, -1),
    })
    await recomputeArt(get, set)
  },

  eraserRestoreOriginal: async () => {
    const { eraserBaseline } = get()
    if (!eraserBaseline) return
    set({ originalArt: { ...eraserBaseline }, eraserHistory: [] })
    await recomputeArt(get, set)
  },

  generateCutContour: async () => {
    const { art, preBorderArt, cutContourOffsetMm } = get()
    // A faca é sempre traçada a partir do alfa da arte ORIGINAL (antes da
    // borda) — nunca de `art` (que já pode ter a borda desenhada por cima).
    // Isso garante que vãos/encaixes côncavos da arte sejam seguidos
    // fielmente, e que a ordem em que borda e faca são geradas não mude o
    // resultado da faca: ela nunca enxerga a borda, só a arte original.
    // "Distância da arte" conta sempre a partir desse mesmo contorno
    // original, com a borda (se houver) desenhada por fora dela,
    // independente da faca.
    const sourceArt = preBorderArt ?? art
    if (!sourceArt) return
    set({ loading: true, error: null })
    try {
      const contour = await generateCutContourForArt(sourceArt, cutContourOffsetMm)
      set({ cutContour: contour, loading: false })
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao gerar a linha de corte.' })
    }
  },

  clearCutContour: () => set({ cutContour: null }),
  setCutContourOffsetMm: (offsetMm) => set({ cutContourOffsetMm: offsetMm }),

  addCurrentArtToMix: async (qty) => {
    const { art, preBorderArt, cutContourOffsetMm } = get()
    if (!art || qty <= 0) return
    const source = preBorderArt ?? art
    set({ loading: true, error: null })
    try {
      const contour = await generateCutContourForArt(source, cutContourOffsetMm)
      const entry: ExtraArtEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        art: { ...art },
        preBorderArt: { ...source },
        qty,
        cutContour: contour,
      }
      set((s) => ({ extraArts: [...s.extraArts, entry], loading: false }))
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao adicionar a arte à mistura.' })
    }
  },

  removeFromMix: (id) => set((s) => ({ extraArts: s.extraArts.filter((e) => e.id !== id) })),

  updateMixQty: (id, qty) => set((s) => ({
    extraArts: s.extraArts.map((e) => (e.id === id ? { ...e, qty: Math.max(1, Math.round(qty)) } : e)),
  })),

  clearMix: () => set({ extraArts: [] }),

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

export interface MixLayout {
  containerWidthMm: number
  containerHeightMm: number
  marginLeftMm: number
  marginTopMm: number
  /** 'primary' é a arte principal (`art`), sempre com quantidade ilimitada (preenche o que sobrar); os demais ids são os de `extraArts`. */
  items: MixItemTiles[]
}

export const MIX_PRIMARY_ID = 'primary'

/**
 * Layout de múltiplas artes na mesma folha/bobina (ver `extraArts`) — só
 * calcula algo quando há pelo menos uma arte extra na mistura; o fluxo de
 * uma arte só (`useMontagemComparison`) continua inalterado e é o único
 * usado quando `extraArts` está vazio. Não disponível no modo "peça única"
 * (não faz sentido misturar quantidades ali).
 */
export function useMontagemMixLayout(): MixLayout | null {
  const art = useMontagemStore((s) => s.art)
  const extraArts = useMontagemStore((s) => s.extraArts)
  const mode = useMontagemStore((s) => s.mode)
  const bobina = useMontagemStore((s) => s.bobina)
  const folha = useMontagemStore((s) => s.folha)

  return useMemo(() => {
    if (!art || extraArts.length === 0 || mode === 'unidade') return null

    const margins = mode === 'folha' ? folha.margins : bobina.margins
    const spacing = mode === 'folha' ? folha.spacing : bobina.spacing
    const containerWidthMm = mode === 'folha' ? folha.sheetWidthMm : bobina.rollWidthMm
    const usableWidthMm = containerWidthMm - margins.left - margins.right

    const items: MixItemInput[] = [
      ...extraArts.map((e) => ({ id: e.id, widthMm: e.art.widthMm, heightMm: e.art.heightMm, qty: e.qty })),
      { id: MIX_PRIMARY_ID, widthMm: art.widthMm, heightMm: art.heightMm, qty: null },
    ]

    let containerHeightMm: number
    if (mode === 'folha') {
      containerHeightMm = folha.sheetHeightMm
    } else if (bobina.rollLengthMm != null) {
      containerHeightMm = bobina.rollLengthMm
    } else {
      // Comprimento automático de bobina com mistura: mede até onde a
      // última peça (qualquer arte) chega numa folga bem grande, e usa
      // isso como comprimento real — mesmo princípio do cálculo automático
      // de uma arte só, só que considerando todas as artes da mistura.
      const DRY_RUN_HEIGHT_MM = 1_000_000
      const dryRun = packMultiShelf(usableWidthMm, DRY_RUN_HEIGHT_MM, margins.left, margins.top, spacing.x, spacing.y, items)
      let maxBottomMm = margins.top
      for (const r of dryRun) for (const t of r.tiles) maxBottomMm = Math.max(maxBottomMm, t.yMm + t.heightMm)
      containerHeightMm = maxBottomMm + margins.bottom
    }

    const usableHeightMm = containerHeightMm - margins.top - margins.bottom
    const resultItems = packMultiShelf(usableWidthMm, usableHeightMm, margins.left, margins.top, spacing.x, spacing.y, items)

    return { containerWidthMm, containerHeightMm, marginLeftMm: margins.left, marginTopMm: margins.top, items: resultItems }
  }, [art, extraArts, mode, bobina, folha])
}
