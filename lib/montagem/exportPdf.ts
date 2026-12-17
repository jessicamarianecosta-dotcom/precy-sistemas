import jsPDF from 'jspdf'
import { computeContourTilePaths, computeCropMarks, computeRegistrationMarks, computeTilePositions } from './layout'
import { REGISTRATION_MARKS_FEATURE_ENABLED } from './featureFlags'
import type { CropMarksConfig, CutContour, PackingResult, RegistrationMarksConfig } from './types'
import { downloadBlob } from './exportPng'

export interface PdfExportOptions {
  cropMarks: CropMarksConfig
  /** Opcional — ver `REGISTRATION_MARKS_FEATURE_ENABLED` em `featureFlags.ts`. Ignorado enquanto a flag estiver desligada. */
  registrationMarks?: RegistrationMarksConfig
  /**
   * 'white' desenha um retângulo branco atrás de cada peça antes da imagem
   * (garante fundo sólido mesmo se a arte tiver pixels transparentes).
   * 'transparent' não desenha nada atrás — onde a arte for transparente,
   * aparece o papel (a página do PDF já é branca por padrão).
   */
  background: 'white' | 'transparent'
  /** Linha de corte a desenhar junto (em magenta), ou omitido/null para não incluir. */
  cutContour?: CutContour | null
}

export function exportPdf(
  result: PackingResult,
  marginLeftMm: number,
  marginTopMm: number,
  spacingXMm: number,
  spacingYMm: number,
  imageDataUrl: string,
  opts: PdfExportOptions,
  fileName: string,
) {
  const orientation = result.containerWidthMm >= result.containerHeightMm ? 'landscape' : 'portrait'
  const doc = new jsPDF({
    unit: 'mm',
    orientation,
    format: [result.containerWidthMm, result.containerHeightMm],
    compress: true,
  })

  const tiles = computeTilePositions(result, marginLeftMm, marginTopMm, spacingXMm, spacingYMm)
  for (const t of tiles) {
    if (opts.background === 'white') {
      doc.setFillColor(255, 255, 255)
      doc.rect(t.xMm, t.yMm, t.widthMm, t.heightMm, 'F')
    }
    doc.addImage(imageDataUrl, 'PNG', t.xMm, t.yMm, t.widthMm, t.heightMm, undefined, 'MEDIUM')
  }

  if (opts.cropMarks.enabled) {
    const marks = computeCropMarks(tiles, opts.cropMarks.markLengthMm, opts.cropMarks.markOffsetMm)
    doc.setDrawColor(0, 0, 0)
    doc.setLineWidth(0.15)
    for (const m of marks) {
      doc.line(m.x1Mm, m.y1Mm, m.x2Mm, m.y2Mm)
    }
  }

  if (REGISTRATION_MARKS_FEATURE_ENABLED && opts.registrationMarks?.enabled) {
    const marks = computeRegistrationMarks(
      result.usableWidthMm, result.usableHeightMm, marginLeftMm, marginTopMm,
      opts.registrationMarks.sizeMm, opts.registrationMarks.insetMm,
    )
    doc.setDrawColor(0, 102, 255)
    doc.setLineWidth(0.12)
    for (const m of marks) {
      doc.line(m.x1Mm, m.y1Mm, m.x2Mm, m.y2Mm)
    }
  }

  if (opts.cutContour) {
    const paths = computeContourTilePaths(tiles, opts.cutContour)
    doc.setDrawColor(255, 0, 255)
    doc.setLineWidth(0.1)
    for (const path of paths) {
      for (let i = 0; i < path.length; i++) {
        const a = path[i]
        const b = path[(i + 1) % path.length]
        doc.line(a.x, a.y, b.x, b.y)
      }
    }
  }

  const blob = doc.output('blob')
  downloadBlob(blob, fileName)
}
