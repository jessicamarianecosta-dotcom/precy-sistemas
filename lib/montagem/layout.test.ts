import { describe, expect, it } from 'vitest'
import { packMultiShelf } from './layout'

describe('packMultiShelf', () => {
  it('reserves the exact quantity for finite items and fills the rest with the primary (qty null)', () => {
    const result = packMultiShelf(100, 100, 0, 0, 0, 0, [
      { id: 'extra', widthMm: 50, heightMm: 20, qty: 3 },
      { id: 'primary', widthMm: 20, heightMm: 20, qty: null },
    ])

    const extra = result.find((r) => r.id === 'extra')!
    const primary = result.find((r) => r.id === 'primary')!

    expect(extra.tiles).toHaveLength(3)
    // Duas cópias cabem lado a lado (50mm cada em 100mm de largura) — a
    // terceira cai pra prateleira seguinte.
    expect(extra.tiles[0].yMm).toBe(0)
    expect(extra.tiles[1].yMm).toBe(0)
    expect(extra.tiles[2].yMm).toBe(20)

    // Depois de 2 prateleiras de 20mm pra "extra" (0-20 e 20-40), sobra
    // 60mm de altura pra "primary" (20mm cada peça, 100mm de largura ->
    // 5 colunas), ou seja 3 prateleiras completas de 5 = 15 peças.
    expect(primary.tiles.length).toBe(15)
    expect(primary.tiles.every((t) => t.yMm >= 40)).toBe(true)
  })

  it('returns no tiles for an item that cannot fit at all', () => {
    const result = packMultiShelf(10, 10, 0, 0, 0, 0, [
      { id: 'big', widthMm: 50, heightMm: 50, qty: null },
    ])
    expect(result[0].tiles).toHaveLength(0)
  })

  it('keeps items within margins and spacing', () => {
    const result = packMultiShelf(40, 40, 5, 5, 2, 2, [
      { id: 'a', widthMm: 20, heightMm: 20, qty: null },
    ])
    const a = result[0]
    expect(a.tiles.length).toBeGreaterThan(0)
    for (const t of a.tiles) {
      expect(t.xMm).toBeGreaterThanOrEqual(5)
      expect(t.yMm).toBeGreaterThanOrEqual(5)
      expect(t.xMm + t.widthMm).toBeLessThanOrEqual(5 + 40 + 1e-6)
      expect(t.yMm + t.heightMm).toBeLessThanOrEqual(5 + 40 + 1e-6)
    }
  })
})
