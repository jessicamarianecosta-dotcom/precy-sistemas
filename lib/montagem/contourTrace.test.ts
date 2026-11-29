import { describe, expect, it } from 'vitest'
import { blurMaskAndRethreshold, closeMaskByRadius, dilateMask, dilateMaskByRadius, dilateMaskByRadiusAA, erodeMaskByRadius, findConnectedComponents, polygonArea, simplifyPolygon, smoothPolygon, traceBoundary, traceMaskContours } from './contourTrace'

function makeMask(width: number, height: number, fill: (x: number, y: number) => boolean): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (fill(x, y)) mask[y * width + x] = 1
    }
  }
  return mask
}

describe('dilateMask', () => {
  it('expande um único pixel para um bloco 3x3 após 1 iteração', () => {
    const mask = makeMask(10, 10, (x, y) => x === 5 && y === 5)
    const dilated = dilateMask(mask, 10, 10, 1)
    let count = 0
    for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) if (dilated[y * 10 + x]) count++
    expect(count).toBe(9)
  })
})

describe('dilateMaskByRadius', () => {
  it('raio 0 não altera a máscara', () => {
    const mask = makeMask(10, 10, (x, y) => x === 5 && y === 5)
    const dilated = dilateMaskByRadius(mask, 10, 10, 0)
    expect(Array.from(dilated)).toEqual(Array.from(mask))
  })

  it('cresce um pixel isolado num círculo aproximado, maior que o raio 1 em xadrez', () => {
    const mask = makeMask(21, 21, (x, y) => x === 10 && y === 10)
    const dilated = dilateMaskByRadius(mask, 21, 21, 3)
    // Ortogonal a 3px deve estar dentro do raio.
    expect(dilated[10 * 21 + 13]).toBe(1)
    expect(dilated[10 * 21 + 7]).toBe(1)
    // Diagonal bem mais longe que o raio (ex: 3,3 ~ 4.24) deve ficar de fora.
    expect(dilated[(10 + 3) * 21 + (10 + 3)]).toBe(0)
  })

  it('une dois quadrados próximos a partir de um certo raio', () => {
    const mask = makeMask(30, 30, (x, y) =>
      (x >= 5 && x <= 9 && y >= 5 && y <= 9) ||
      (x >= 13 && x <= 17 && y >= 5 && y <= 9),
    )
    const smallRadius = dilateMaskByRadius(mask, 30, 30, 1)
    expect(findConnectedComponents(smallRadius, 30, 30)).toHaveLength(2)

    const bigRadius = dilateMaskByRadius(mask, 30, 30, 3)
    expect(findConnectedComponents(bigRadius, 30, 30)).toHaveLength(1)
  })
})

describe('dilateMaskByRadiusAA', () => {
  it('cobertura 1 bem dentro do raio e 0 bem fora dele', () => {
    const mask = makeMask(41, 41, (x, y) => x === 20 && y === 20)
    const coverage = dilateMaskByRadiusAA(mask, 41, 41, 10, 1)
    expect(coverage[20 * 41 + 25]).toBe(1) // distância 5, bem dentro de raio 10
    expect(coverage[20 * 41 + 35]).toBe(0) // distância 15, bem fora
  })

  it('transiciona suavemente (não em degrau binário) na borda externa do anel', () => {
    const mask = makeMask(41, 41, (x, y) => x === 20 && y === 20)
    const coverage = dilateMaskByRadiusAA(mask, 41, 41, 10, 1)
    // Ao longo da borda externa (distância ~9 a ~11 do centro), a cobertura
    // deve variar estritamente entre 0 e 1 em vez de saltar direto 1→0 —
    // é essa faixa de transição que evita o serrilhado em escada na borda
    // desenhada (addBorder.ts).
    const values = [8, 9, 10, 11, 12].map((dx) => coverage[20 * 41 + (20 + dx)])
    expect(values.some((v) => v > 0 && v < 1)).toBe(true)
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeLessThanOrEqual(values[i - 1] + 1e-9)
  })

  it('raio 0 ainda produz uma cobertura válida (sem exceções, sem NaN)', () => {
    const mask = makeMask(10, 10, (x, y) => x === 5 && y === 5)
    const coverage = dilateMaskByRadiusAA(mask, 10, 10, 0, 1)
    expect(coverage.some((v) => Number.isNaN(v))).toBe(false)
  })
})

describe('erodeMaskByRadius', () => {
  it('raio 0 não altera a máscara', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const eroded = erodeMaskByRadius(mask, 20, 20, 0)
    expect(Array.from(eroded)).toEqual(Array.from(mask))
  })

  it('encolhe um retângulo, mantendo o centro e removendo a borda', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const eroded = erodeMaskByRadius(mask, 20, 20, 2)
    expect(eroded[9 * 20 + 9]).toBe(1) // centro continua de frente
    expect(eroded[5 * 20 + 5]).toBe(0) // canto da borda original é removido
  })
})

describe('closeMaskByRadius', () => {
  it('raio 0 não altera a máscara', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const closed = closeMaskByRadius(mask, 20, 20, 0)
    expect(Array.from(closed)).toEqual(Array.from(mask))
  })

  it('fecha uma ponte de 1px entre dois blocos, unindo-os num único componente', () => {
    // Dois blocos 5x5 ligados só por uma "cintura" de 1px de largura — o
    // tipo de forma que faz o Moore-Neighbor tracing se tocar a si mesmo.
    const mask = makeMask(30, 15, (x, y) => {
      const left = x >= 2 && x <= 6 && y >= 2 && y <= 6
      const right = x >= 8 && x <= 12 && y >= 2 && y <= 6
      const waist = x === 7 && y === 4
      return left || right || waist
    })
    // A "cintura" de 1px já une os dois blocos num só componente (4-conexo),
    // mas o traçado de contorno ao redor dela tende a se auto-tocar; depois
    // do fechamento a área ao redor da cintura fica sólida, sem esse istmo.
    const closed = closeMaskByRadius(mask, 30, 15, 2)
    expect(closed[4 * 30 + 7]).toBe(1)
    // A região logo acima/abaixo da cintura, antes vazia, fecha também.
    expect(closed[3 * 30 + 7]).toBe(1)
  })

  it('não altera visivelmente o tamanho de uma forma já sólida (sem pontes a fechar)', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const closed = closeMaskByRadius(mask, 20, 20, 2)
    const components = findConnectedComponents(closed, 20, 20)
    expect(components).toHaveLength(1)
    // A distância usada é uma aproximação (chamfer), não Euclidiana exata,
    // então o fechamento não é perfeitamente idempotente — mas não deve
    // "inflar" a forma como uma dilatação pura faria (que cresceria bem mais).
    expect(components[0].area).toBeLessThan(170)
  })
})

describe('blurMaskAndRethreshold', () => {
  it('raio 0 ou passes 0 não altera a máscara', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    expect(Array.from(blurMaskAndRethreshold(mask, 20, 20, 0, 2))).toEqual(Array.from(mask))
    expect(Array.from(blurMaskAndRethreshold(mask, 20, 20, 2, 0))).toEqual(Array.from(mask))
  })

  it('o resultado continua sendo uma máscara binária válida (só 0 ou 1)', () => {
    const mask = makeMask(30, 30, (x, y) => (x + y) % 3 === 0 && x > 5 && y > 5 && x < 25 && y < 25)
    const blurred = blurMaskAndRethreshold(mask, 30, 30, 2, 2)
    for (const v of blurred) expect([0, 1]).toContain(v)
  })

  it('preserva um quadrado sólido sem distorcer a área de forma relevante', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const blurred = blurMaskAndRethreshold(mask, 20, 20, 1, 2)
    const components = findConnectedComponents(blurred, 20, 20)
    expect(components).toHaveLength(1)
    expect(components[0].area).toBeGreaterThan(60)
    expect(components[0].area).toBeLessThan(140)
  })

  it('NÃO fecha uma reentrância larga o bastante — ao contrário da suavização por pontos, não força os dois lados a se tocarem', () => {
    // Formato em "U": dois braços verticais de 3px de largura, separados por
    // uma folga de 5px — como a folga entre duas pontas de fita num laço.
    // Um raio de desfoque pequeno (1px) não deve fechar uma folga tão larga.
    const mask = makeMask(20, 20, (x, y) => {
      const leftArm = x >= 2 && x <= 4 && y >= 2 && y <= 16
      const rightArm = x >= 10 && x <= 12 && y >= 2 && y <= 16
      const base = x >= 2 && x <= 12 && y >= 14 && y <= 16
      return leftArm || rightArm || base
    })
    const blurred = blurMaskAndRethreshold(mask, 20, 20, 1, 2)
    // O meio da folga (entre os dois braços, longe da base) continua vazio.
    expect(blurred[8 * 20 + 7]).toBe(0)
  })
})

describe('smoothPolygon', () => {
  it('sem passes, devolve os pontos inalterados', () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 0 }, { x: 3, y: 2 }, { x: 4, y: 0 }]
    expect(smoothPolygon(points, 1, 0)).toEqual(points)
  })

  it('reduz o zigue-zague (serrilhado) de um contorno em escada', () => {
    // Zigue-zague de amplitude 1 em torno de y=0 — simula o serrilhado de
    // traçar pixels numa borda diagonal.
    const points = Array.from({ length: 20 }, (_, i) => ({ x: i, y: i % 2 === 0 ? 0 : 1 }))
    const smoothed = smoothPolygon(points, 2, 2)
    const originalSpread = Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y))
    const smoothedSpread = Math.max(...smoothed.map((p) => p.y)) - Math.min(...smoothed.map((p) => p.y))
    expect(smoothedSpread).toBeLessThan(originalSpread)
  })

  it('preserva o formato geral de um retângulo (não desloca o centro nem a escala)', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const raw = traceBoundary(mask, 20, 20, 5, 5)
    const smoothed = smoothPolygon(raw, 2, 2)
    const avg = (pts: typeof raw, key: 'x' | 'y') => pts.reduce((s, p) => s + p[key], 0) / pts.length
    expect(avg(smoothed, 'x')).toBeCloseTo(avg(raw, 'x'), 0)
    expect(avg(smoothed, 'y')).toBeCloseTo(avg(raw, 'y'), 0)
  })
})

describe('findConnectedComponents', () => {
  it('encontra um retângulo cheio como um único componente, com a área correta', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const components = findConnectedComponents(mask, 20, 20)
    expect(components).toHaveLength(1)
    expect(components[0].area).toBe(100)
    expect(components[0].startX).toBe(5)
    expect(components[0].startY).toBe(5)
  })

  it('encontra dois quadrados distantes como dois componentes separados', () => {
    const mask = makeMask(30, 30, (x, y) =>
      (x >= 2 && x <= 6 && y >= 2 && y <= 6) ||
      (x >= 20 && x <= 24 && y >= 20 && y <= 24),
    )
    const components = findConnectedComponents(mask, 30, 30)
    expect(components).toHaveLength(2)
  })
})

describe('traceBoundary + simplifyPolygon', () => {
  it('traça um retângulo cheio e simplifica para os 4 cantos', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const raw = traceBoundary(mask, 20, 20, 5, 5)
    expect(raw.length).toBeGreaterThan(4) // o contorno bruto segue pixel a pixel

    const simplified = simplifyPolygon(raw, 0.5)
    // Um retângulo perfeito simplifica para ~4-5 pontos (o ponto inicial pode repetir no fim)
    expect(simplified.length).toBeLessThanOrEqual(6)

    const xs = simplified.map((p) => p.x)
    const ys = simplified.map((p) => p.y)
    expect(Math.min(...xs)).toBe(5)
    expect(Math.max(...xs)).toBe(14)
    expect(Math.min(...ys)).toBe(5)
    expect(Math.max(...ys)).toBe(14)
  })

  it('a área do contorno traçado é próxima da área do retângulo original', () => {
    const mask = makeMask(20, 20, (x, y) => x >= 5 && x <= 14 && y >= 5 && y <= 14)
    const raw = traceBoundary(mask, 20, 20, 5, 5)
    const area = polygonArea(raw)
    // 10x10 pixels de frente ~ área de contorno entre 81 (9x9, bordas internas) e 100 (10x10)
    expect(area).toBeGreaterThan(70)
    expect(area).toBeLessThanOrEqual(100)
  })
})

describe('traceMaskContours', () => {
  it('sem dilatação, dois quadrados distantes geram dois contornos', () => {
    const mask = makeMask(40, 40, (x, y) =>
      (x >= 2 && x <= 8 && y >= 2 && y <= 8) ||
      (x >= 30 && x <= 36 && y >= 30 && y <= 36),
    )
    const contours = traceMaskContours(mask, 40, 40, { dilateIterations: 0, simplifyEpsilon: 0.5 })
    expect(contours).toHaveLength(2)
  })

  it('com dilatação suficiente, dois quadrados próximos se fundem em um único contorno', () => {
    // dois quadrados de 5x5 separados por um vão de 3px (ex: letras próximas de um logotipo)
    const mask = makeMask(30, 30, (x, y) =>
      (x >= 5 && x <= 9 && y >= 5 && y <= 9) ||
      (x >= 13 && x <= 17 && y >= 5 && y <= 9),
    )
    const noDilation = traceMaskContours(mask, 30, 30, { dilateIterations: 0 })
    expect(noDilation).toHaveLength(2)

    const withDilation = traceMaskContours(mask, 30, 30, { dilateIterations: 3 })
    expect(withDilation).toHaveLength(1)
  })

  it('descarta componentes menores que o limiar de área (ruído)', () => {
    const mask = makeMask(20, 20, (x, y) => (x === 1 && y === 1) || (x >= 5 && x <= 14 && y >= 5 && y <= 14))
    const contours = traceMaskContours(mask, 20, 20, { minAreaPx: 4 })
    expect(contours).toHaveLength(1)
  })
})
