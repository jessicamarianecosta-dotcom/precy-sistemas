/*
 * Parser do CSV usado pela tela Produtos → Importar produtos (criação em
 * massa a partir de um arquivo, com colunas nome, preco, descricao).
 * Roda no client (prévia antes de confirmar) e não depende de nada
 * server-only, então pode ser importado também pela rota de confirmação se
 * algum dia for preciso reaproveitar aqui.
 *
 * Só CRIA produtos novos — este módulo nunca cruza com produtos existentes
 * nem decide update/skip (diferente do fluxo de Importar Catálogo em PDF).
 */

export interface ParsedCsvRow {
  linha: number // número da linha no arquivo (cabeçalho = linha 1), pra aparecer no resumo de erros
  nome: string
  precoTexto: string
  preco: number | null // null = não deu pra interpretar o preço
  descricao: string | null
  valido: boolean
  motivoInvalido: string | null
}

export interface ParsedCsvResult {
  rows: ParsedCsvRow[]
  erroGeral: string | null // problema no arquivo inteiro (sem cabeçalho esperado, vazio, etc.) — nenhuma linha é processada
}

const REQUIRED_COLUMNS = ['nome', 'preco', 'descricao'] as const

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

function detectDelimiter(headerLine: string): ',' | ';' {
  const commas = (headerLine.match(/,/g) ?? []).length
  const semicolons = (headerLine.match(/;/g) ?? []).length
  return semicolons > commas ? ';' : ','
}

/** Parser RFC4180 simplificado: aspas duplas escapam "" e permitem vírgula/quebra de linha dentro do campo. */
function parseCsvGrid(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += c
      }
      continue
    }
    if (c === '"') {
      inQuotes = true
    } else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += c
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  // remove linhas totalmente em branco (ex.: linha final vazia do arquivo)
  return rows.filter(r => r.some(cell => cell.trim() !== ''))
}

/**
 * Interpreta um preço em formato brasileiro: "R$ 12,50", "1.234,56", "12,5",
 * "12.50" ou "12". Retorna null se não for um número válido ou negativo.
 */
export function parsePrecoBR(raw: string): number | null {
  let s = raw.trim()
  if (!s) return null
  s = s.replace(/r\$\s*/i, '').trim().replace(/\s+/g, '')
  if (!/^-?[0-9.,]+$/.test(s)) return null

  const hasComma = s.includes(',')
  const hasDot = s.includes('.')
  if (hasComma && hasDot) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (hasComma && !hasDot) {
    s = s.replace(',', '.')
  }

  const n = Number(s)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100) / 100
}

export function parseProductsCsv(text: string): ParsedCsvResult {
  const trimmed = text.replace(/^﻿/, '') // remove BOM do Excel, se houver
  if (!trimmed.trim()) {
    return { rows: [], erroGeral: 'O arquivo está vazio.' }
  }

  const firstLine = trimmed.split(/\r\n|\r|\n/, 1)[0] ?? ''
  const delimiter = detectDelimiter(firstLine)
  const grid = parseCsvGrid(trimmed, delimiter)

  if (grid.length === 0) {
    return { rows: [], erroGeral: 'O arquivo está vazio.' }
  }

  const header = grid[0].map(normalizeHeader)
  const colIndex: Record<string, number> = {}
  for (const col of REQUIRED_COLUMNS) {
    const idx = header.findIndex(h => h === col || h === col.replace('preco', 'preço').replace('descricao', 'descrição'))
    colIndex[col] = idx
  }

  const missing = REQUIRED_COLUMNS.filter(col => colIndex[col] === -1)
  if (missing.length > 0) {
    return {
      rows: [],
      erroGeral: `O arquivo precisa ter as colunas "nome", "preco" e "descricao" no cabeçalho. Faltando: ${missing.join(', ')}.`,
    }
  }

  const rows: ParsedCsvRow[] = []
  for (let i = 1; i < grid.length; i++) {
    const cols = grid[i]
    const nome = (cols[colIndex.nome] ?? '').trim()
    const precoTexto = (cols[colIndex.preco] ?? '').trim()
    const descricaoRaw = (cols[colIndex.descricao] ?? '').trim()
    const preco = precoTexto ? parsePrecoBR(precoTexto) : null

    let valido = true
    let motivoInvalido: string | null = null
    if (!nome) {
      valido = false
      motivoInvalido = 'nome em branco'
    } else if (!precoTexto) {
      valido = false
      motivoInvalido = 'preço em branco'
    } else if (preco === null) {
      valido = false
      motivoInvalido = `preço "${precoTexto}" não foi reconhecido`
    }

    rows.push({
      linha: i + 1,
      nome,
      precoTexto,
      preco,
      descricao: descricaoRaw || null,
      valido,
      motivoInvalido,
    })
  }

  return { rows, erroGeral: null }
}
