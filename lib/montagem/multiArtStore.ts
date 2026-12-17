import { create } from 'zustand'
import { generateCutContourForArt } from './cutContour'
import type { ArtLayer } from './multiArt'
import type { ImportedArt } from './types'

let nextLayerId = 1

interface MultiArtState {
  enabled: boolean
  layers: ArtLayer[]
  cutContourOffsetMm: number
  loading: boolean
  error: string | null

  setEnabled: (enabled: boolean) => void
  addLayer: (art: ImportedArt) => void
  removeLayer: (id: string) => void
  setQty: (id: string, qty: number) => void
  setCutContourOffsetMm: (v: number) => void
  generateCutContours: () => Promise<void>
  clearCutContours: () => void
  reset: () => void
}

/**
 * Store independente de `useMontagemStore` — mantém o modo "misturar
 * artes" totalmente separado do fluxo de arte única (undo/redo, borda,
 * remoção de fundo etc. continuam só em `store.ts`, intocados).
 */
export const useMultiArtStore = create<MultiArtState>((set, get) => ({
  enabled: false,
  layers: [],
  cutContourOffsetMm: 2,
  loading: false,
  error: null,

  setEnabled: (enabled) => set({ enabled }),

  addLayer: (art) => set((s) => ({
    layers: [...s.layers, { id: `layer-${nextLayerId++}`, art, qty: 1, cutContour: null }],
  })),

  removeLayer: (id) => set((s) => ({ layers: s.layers.filter((l) => l.id !== id) })),

  setQty: (id, qty) => set((s) => ({
    layers: s.layers.map((l) => (l.id === id ? { ...l, qty: Math.max(0, Math.round(qty)) } : l)),
  })),

  setCutContourOffsetMm: (v) => set({ cutContourOffsetMm: v }),

  generateCutContours: async () => {
    const { layers, cutContourOffsetMm } = get()
    set({ loading: true, error: null })
    try {
      const updated = await Promise.all(layers.map(async (l) => {
        if (!l.art.hasAlpha) return l
        const contour = await generateCutContourForArt(l.art, cutContourOffsetMm)
        return { ...l, cutContour: contour }
      }))
      set({ layers: updated, loading: false })
    } catch (e) {
      set({ loading: false, error: e instanceof Error ? e.message : 'Falha ao gerar as facas das artes.' })
    }
  },

  clearCutContours: () => set((s) => ({ layers: s.layers.map((l) => ({ ...l, cutContour: null })) })),

  reset: () => set({ enabled: false, layers: [], loading: false, error: null }),
}))
