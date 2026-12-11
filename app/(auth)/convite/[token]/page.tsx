'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Loader2, CheckCircle, XCircle, LogOut } from 'lucide-react'

export default function ConviteAceitarPage() {
  const params = useParams<{ token: string }>()
  const token = params.token
  const router = useRouter()
  const supabase = createClient()
  const [status, setStatus] = useState<'checking' | 'need_auth' | 'accepting' | 'done' | 'error'>('checking')
  const [error, setError] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function run() {
      const { data: { user } } = await supabase.auth.getUser()
      if (cancelled) return

      if (!user) {
        setStatus('need_auth')
        return
      }
      setUserEmail(user.email ?? null)
      setStatus('accepting')

      const res = await fetch('/api/equipe/convites/aceitar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const body = await res.json().catch(() => ({}))
      if (cancelled) return

      if (!res.ok) {
        setError(body.error ?? 'Não foi possível aceitar o convite.')
        setStatus('error')
        return
      }

      setStatus('done')
      setTimeout(() => { if (!cancelled) router.push('/dashboard') }, 1500)
    }
    run()
    return () => { cancelled = true }
  }, [token])

  async function handleLogout() {
    await supabase.auth.signOut()
    router.push(`/login?redirect=/convite/${token}`)
  }

  const redirectTarget = `/convite/${token}`

  if (status === 'checking' || status === 'accepting') {
    return (
      <div className="card text-center py-10">
        <Loader2 className="w-10 h-10 text-primary mx-auto mb-4 animate-spin" />
        <p className="text-sm text-text-secondary dark:text-stone-400">Validando convite...</p>
      </div>
    )
  }

  if (status === 'need_auth') {
    return (
      <div className="card text-center py-8 space-y-4">
        <h2 className="text-lg font-bold text-text-primary dark:text-stone-100">Convite para a equipe</h2>
        <p className="text-sm text-text-secondary dark:text-stone-400">
          Entre ou crie sua conta Precy+ para aceitar o convite.
        </p>
        <div className="flex flex-col gap-2">
          <Link href={`/login?redirect=${encodeURIComponent(redirectTarget)}`} className="btn-primary">Já tenho conta</Link>
          <Link href={`/cadastro?redirect=${encodeURIComponent(redirectTarget)}`} className="btn-secondary">Criar conta</Link>
        </div>
      </div>
    )
  }

  if (status === 'done') {
    return (
      <div className="card text-center py-10">
        <CheckCircle className="w-12 h-12 text-success mx-auto mb-4" />
        <h2 className="text-lg font-bold text-text-primary dark:text-stone-100 mb-1">Convite aceito!</h2>
        <p className="text-sm text-text-secondary dark:text-stone-400">Redirecionando para o seu painel...</p>
      </div>
    )
  }

  return (
    <div className="card text-center py-10 space-y-4">
      <XCircle className="w-12 h-12 text-error mx-auto" />
      <h2 className="text-lg font-bold text-text-primary dark:text-stone-100">Não foi possível aceitar</h2>
      <p className="text-sm text-text-secondary dark:text-stone-400">{error}</p>
      {userEmail && (
        <button onClick={handleLogout} className="btn-secondary text-sm flex items-center gap-2 mx-auto">
          <LogOut size={14} /> Sair de {userEmail} e tentar com outra conta
        </button>
      )}
      <Link href="/dashboard" className="block text-xs text-text-muted hover:underline">Voltar ao painel</Link>
    </div>
  )
}
