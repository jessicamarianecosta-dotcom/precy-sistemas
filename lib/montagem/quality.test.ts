import { describe, expect, it } from 'vitest'
import { classifyDpi, computeEffectiveDpi, getQualityInfo } from './quality'

describe('computeEffectiveDpi', () => {
  it('computes DPI from px/mm on both axes and takes the worst one', () => {
    // 1000px numa arte de 84.67mm de largura (1000/300*25.4) dá ~300 DPI exato.
    const dpi = computeEffectiveDpi(1000, 1000, 84.666, 84.666)
    expect(dpi).toBeCloseTo(300, 0)
  })

  it('uses the weaker axis when width/height density differ', () => {
    // Largura generosa (600 DPI), altura fraca (100 DPI) — deve reportar a pior.
    const widthMm = 1000 / (600 / 25.4)
    const heightMm = 1000 / (100 / 25.4)
    const dpi = computeEffectiveDpi(1000, 1000, widthMm, heightMm)
    expect(dpi).toBeCloseTo(100, 0)
  })

  it('returns 0 for a non-positive physical size', () => {
    expect(computeEffectiveDpi(1000, 1000, 0, 50)).toBe(0)
  })
})

describe('classifyDpi', () => {
  it('classifies >=300 as good', () => {
    expect(classifyDpi(300)).toBe('good')
    expect(classifyDpi(450)).toBe('good')
  })

  it('classifies 150-299 as ok', () => {
    expect(classifyDpi(150)).toBe('ok')
    expect(classifyDpi(299)).toBe('ok')
  })

  it('classifies below 150 as bad', () => {
    expect(classifyDpi(149.9)).toBe('bad')
    expect(classifyDpi(0)).toBe('bad')
  })
})

describe('getQualityInfo', () => {
  it('rounds the DPI and labels it in Portuguese', () => {
    const info = getQualityInfo(1200, 1200, 101.6, 101.6) // 1200/4in = 300 DPI
    expect(info.level).toBe('good')
    expect(info.label).toBe('Ótima')
    expect(info.dpi).toBe(300)
  })
})
