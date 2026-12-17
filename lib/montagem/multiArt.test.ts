import { describe, expect, it } from 'vitest'
import { packMultiArt } from './multiArt'
import type { ArtLayer } from './multiArt'
import type { ImportedArt } from './types'

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 }
const NO_SPACING = { x: 0, y: 0 }

function fakeArt(name: string, widthMm: number, heightMm: number): ImportedArt {
  return {
    name, kind: 'image', dataUrl: 'data:image/png;base64,', widthPx: 100, heightPx: 100,
    widthMm, heightMm, unit: 'mm', rotation: 0, aspectLocked: false, hasAlpha: true,
  }
}

function layer(id: string, widthMm: number, heightMm: number, qty: number): ArtLayer {
  return { id, art: fakeArt(id, widthMm, heightMm), qty, cutContour: null }
}

describe('packMultiArt — misturar artes diferentes na mesma folha/bobina (Precy Montagem, prompt 2, item 10)', () => {
  it('distribui duas artes diferentes lado a lado, sem sobrepor', () => {
    const layers = [layer('a', 40, 30, 2), layer('b', 20, 30, 3)]
    const result = packMultiArt(100, 200, NO_MARGIN, NO_SPACING, layers)
    expect(result.fits).toBe(true)
    expect(result.tiles.length).toBe(5)

    // Nenhum tile se sobrepõe a outro (checagem de retângulos).
    for (let i = 0; i < result.tiles.length; i++) {
      for (let j = i + 1; j < result.tiles.length; j++) {
        const a = result.tiles[i], b = result.tiles[j]
        const overlapX = a.xMm < b.xMm + b.widthMm && b.xMm < a.xMm + a.widthMm
        const overlapY = a.yMm < b.yMm + b.heightMm && b.yMm < a.yMm + a.heightMm
        expect(overlapX && overlapY).toBe(false)
      }
    }
  })

  it('cada arte mantém sua própria identidade (layerId) nos tiles gerados', () => {
    const layers = [layer('a', 10, 10, 1), layer('b', 10, 10, 1)]
    const result = packMultiArt(50, 50, NO_MARGIN, NO_SPACING, layers)
    const ids = result.tiles.map((t) => t.layerId).sort()
    expect(ids).toEqual(['a', 'b'])
  })

  it('pula para uma nova prateleira quando a linha atual não cabe mais', () => {
    const layers = [layer('a', 30, 10, 4)] // 4×30mm = 120mm, só cabem 3 por linha em 100mm
    const result = packMultiArt(100, 200, NO_MARGIN, NO_SPACING, layers)
    expect(result.fits).toBe(true)
    const rowsY = Array.from(new Set(result.tiles.map((t) => t.yMm)))
    expect(rowsY.length).toBe(2) // 3 numa linha + 1 na linha de baixo
  })

  it('não cabe quando uma arte é mais larga que a área útil', () => {
    const layers = [layer('a', 150, 10, 1)]
    const result = packMultiArt(100, 200, NO_MARGIN, NO_SPACING, layers)
    expect(result.fits).toBe(false)
    expect(result.reason).toMatch(/mais larga/)
  })

  it('não cabe quando a altura/comprimento necessário excede o limite', () => {
    const layers = [layer('a', 100, 100, 3)] // precisa de 300mm de altura
    const result = packMultiArt(100, 200, NO_MARGIN, NO_SPACING, layers)
    expect(result.fits).toBe(false)
  })

  it('sem limite de altura (bobina por quantidade), cresce para acomodar tudo', () => {
    const layers = [layer('a', 100, 100, 5)]
    const result = packMultiArt(100, null, NO_MARGIN, NO_SPACING, layers)
    expect(result.fits).toBe(true)
    expect(result.containerHeightMm).toBeCloseTo(500, 5)
  })
})
