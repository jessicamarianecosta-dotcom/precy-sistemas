import { ImageResponse } from 'next/og'
import { isChristmasTheme } from '@/lib/seasonal-icon-theme'

// Força reavaliação a cada request (ver app/manifest.ts).
export const dynamic = 'force-dynamic'
export const size = { width: 32, height: 32 }
export const contentType = 'image/png'

export default function Icon() {
  const xmas = isChristmasTheme()

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #8B6C4F 0%, #B8956A 50%, #C4A47B 100%)',
          borderRadius: 7,
          color: 'white',
          fontSize: 15,
          fontWeight: 700,
          fontFamily: 'sans-serif',
          position: 'relative',
        }}
      >
        P+
        {xmas && (
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            style={{ position: 'absolute', top: -3, left: -3, transform: 'rotate(-12deg)' }}
          >
            <path d="M2 14 Q1 6 9 2 Q17 -1 20 7 Q21 11 16 12 Q13 10 12 13 Q15 15 13 17 Q9 15 2 14 Z" fill="#D81B22" />
            <circle cx="13" cy="16.5" r="2.6" fill="#FFFFFF" />
          </svg>
        )}
      </div>
    ),
    { ...size }
  )
}
