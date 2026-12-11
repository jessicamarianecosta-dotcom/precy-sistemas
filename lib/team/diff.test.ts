import { describe, it, expect } from 'vitest'
import { diffFields } from './diff'

describe('diffFields', () => {
  it('detecta mudança de preço (caso do exemplo do briefing: Caderno A5 R$25 -> R$30)', () => {
    const diffs = diffFields(
      { id: '1', name: 'Caderno A5', final_price: 25, updated_at: '2026-01-01' },
      { id: '1', name: 'Caderno A5', final_price: 30, updated_at: '2026-01-02' }
    )
    expect(diffs).toEqual([{ field: 'final_price', before: 25, after: 30 }])
  })

  it('ignora updated_at/updated_by/created_at/id/company_id mesmo quando mudam', () => {
    const diffs = diffFields(
      { id: '1', company_id: 'c1', created_at: 't0', updated_at: 't1', updated_by: 'u1', name: 'X' },
      { id: '1', company_id: 'c1', created_at: 't0', updated_at: 't2', updated_by: 'u2', name: 'X' }
    )
    expect(diffs).toEqual([])
  })

  it('retorna vazio quando não há old ou new (insert/delete puro)', () => {
    expect(diffFields(null, { name: 'X' })).toEqual([])
    expect(diffFields({ name: 'X' }, null)).toEqual([])
  })

  it('detecta múltiplos campos alterados', () => {
    const diffs = diffFields(
      { status: 'pending', total: 100 },
      { status: 'paid', total: 120 }
    )
    expect(diffs).toHaveLength(2)
    expect(diffs).toContainEqual({ field: 'status', before: 'pending', after: 'paid' })
    expect(diffs).toContainEqual({ field: 'total', before: 100, after: 120 })
  })
})
