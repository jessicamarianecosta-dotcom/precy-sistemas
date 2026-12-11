'use client'

import { Suspense, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/client'
import { Eye, EyeOff, Loader2, UserPlus, CheckCircle, Check } from 'lucide-react'

type TrialPlan = 'essencial' | 'pro'

const TRIAL_PLAN_OPTIONS: { id: TrialPlan; label: string; price: string; desc: string }[] = [
  { id: 'essencial', label: 'Essencial', price: 'R$ 97/ano',  desc: 'Catálogo Online, Agenda e Financeiro' },
  { id: 'pro',       label: 'Pro',       price: 'R$ 47/mês',  desc: 'Financeiro avançado e Biblioteca Precy+' },
]

// Quem chega aqui a partir de um convite de equipe (/convite/[token] ->
// "Criar conta") está só criando um login pessoal para entrar na empresa
// do convite — não uma empresa própria. Nesse caso "Nome do negócio" e
// "Qual plano testar" não fazem sentido e o campo vira opcional/ignorado.
function buildCadastroSchema(isInvite: boolean) {
  return z.object({
    name:            z.string().min(2, 'Nome deve ter ao menos 2 caracteres'),
    company_name:    isInvite
      ? z.string().optional()
      : z.string().min(2, 'Nome do negócio deve ter ao menos 2 caracteres'),
    email:           z.string().email('E-mail inválido'),
    password:        z.string().min(6, 'Senha deve ter ao menos 6 caracteres'),
    confirmPassword: z.string(),
    termsAccepted:   z.boolean(),
  }).refine(data => data.password === data.confirmPassword, {
    message: 'As senhas não coincidem',
    path: ['confirmPassword'],
  }).refine(data => data.termsAccepted === true, {
    message: 'Você precisa aceitar os Termos de Uso e a Política de Privacidade para criar sua conta.',
    path: ['termsAccepted'],
  })
}

type CadastroForm = z.infer<ReturnType<typeof buildCadastroSchema>>

// Só aceita caminho relativo interno (evita open redirect via ?redirect=//evil.com
// ou ?redirect=https://evil.com) — mesma regra de app/(auth)/login/page.tsx.
// Usado só pelo fluxo de convite de equipe (/convite/[token]): sem redirect
// válido, cai no comportamento de sempre (/dashboard).
function getSafeRedirect(raw: string | null): string {
  if (!raw) return '/dashboard'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/dashboard'
  return raw
}

export default function CadastroPage() {
  return (
    <Suspense fallback={null}>
      <CadastroForm />
    </Suspense>
  )
}

function CadastroForm() {
  const router    = useRouter()
  const searchParams = useSearchParams()
  const supabase  = createClient()
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading,    setIsLoading]    = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  const [success,      setSuccess]      = useState(false)
  const [step,         setStep]         = useState<string>('Criando conta...')
  const [trialPlan,    setTrialPlan]    = useState<TrialPlan>('essencial')

  const redirectParam = searchParams.get('redirect')
  const isInviteFlow = !!redirectParam && redirectParam.startsWith('/convite/')

  const cadastroSchema = useMemo(() => buildCadastroSchema(isInviteFlow), [isInviteFlow])
  const { register, handleSubmit, formState: { errors } } = useForm<CadastroForm>({
    resolver: zodResolver(cadastroSchema),
  })

  async function onSubmit(data: CadastroForm) {
    setIsLoading(true)
    setError(null)

    try {
      /* ── 1. Criar usuário (já com e-mail confirmado, via Admin API
         server-side — ver app/api/auth/signup) ── */
      setStep('Criando conta...')
      const signupRes = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email:        data.email,
          password:     data.password,
          name:         data.name,
          company_name: data.company_name,
        }),
      })

      if (!signupRes.ok) {
        const body = await signupRes.json().catch(() => ({}))
        setError(body.error || 'Não foi possível criar a conta. Tente novamente.')
        return
      }

      /* ── 2. Fazer login para ter sessão ativa — como o usuário já
         nasce confirmado, isso nunca cai no caso "Email not
         confirmed" que mandava a pessoa de volta pro /login. ── */
      setStep('Configurando acesso...')
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email:    data.email,
        password: data.password,
      })

      if (signInError) {
        setError(signInError.message)
        return
      }

      /* ── 3. Criar empresa via API route (usa supabaseAdmin = sem RLS) ── */
      setStep('Configurando seu negócio...')
      const res = await fetch('/api/setup-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: trialPlan }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        console.error('[cadastro] setup-company error:', body)
        // Não é fatal — useCompanyId vai retentar depois
      }

      /* ── 3b. Registrar aceite jurídico dos Termos/Privacidade ── */
      setStep('Registrando aceite dos termos...')
      const acceptRes = await fetch('/api/legal/accept', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepted: true }),
      })
      if (!acceptRes.ok) {
        console.error('[cadastro] legal/accept error:', await acceptRes.json().catch(() => ({})))
        // Não bloqueia o fluxo — o middleware vai barrar no próximo acesso
        // e pedir para aceitar de novo em /termos/reaceite se isso falhar.
      }

      /* ── 4. Redirecionar ──
         Normalmente /dashboard. Se veio de um convite de equipe
         (/convite/[token] → "Criar conta"), volta pra lá pra completar o
         vínculo com accept_team_invite — sem isso a pessoa cairia direto
         no dashboard sem nunca aceitar o convite. */
      setSuccess(true)
      router.refresh()
      router.push(getSafeRedirect(searchParams.get('redirect')))
    } catch {
      setError('Erro inesperado. Tente novamente.')
    } finally {
      setIsLoading(false)
    }
  }

  if (success) {
    return (
      <div className="card animate-scaleIn text-center">
        <CheckCircle className="w-16 h-16 text-success mx-auto mb-4" />
        <h2 className="text-xl font-bold text-text-primary dark:text-stone-100 mb-2">
          Conta criada! 🎉
        </h2>
        <p className="text-text-secondary dark:text-stone-400">
          {isInviteFlow ? 'Entrando na equipe...' : 'Redirecionando para o dashboard...'}
        </p>
      </div>
    )
  }

  return (
    <div className="card animate-fadeIn">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-text-primary dark:text-stone-100 mb-1">
          {isInviteFlow ? 'Criar seu acesso' : 'Criar conta grátis ✨'}
        </h1>
        <p className="text-sm text-text-secondary dark:text-stone-400">
          {isInviteFlow
            ? 'Crie seu e-mail e senha para entrar na equipe que te convidou.'
            : '7 dias grátis, sem cartão de crédito'}
        </p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {/* Nome */}
        <div>
          <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
            Seu nome
          </label>
          <input type="text" autoComplete="name" placeholder="Seu nome completo"
            className="input" {...register('name')} />
          {errors.name && <p className="mt-1 text-xs text-error">{errors.name.message}</p>}
        </div>

        {/* Nome do negócio — não se aplica a quem está aceitando um convite
            de equipe: essa pessoa entra na empresa que já existe. */}
        {!isInviteFlow && (
          <div>
            <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
              Nome do seu negócio
            </label>
            <input type="text" placeholder="Ex: Ateliê da Maria"
              className="input" {...register('company_name')} />
            {errors.company_name && <p className="mt-1 text-xs text-error">{errors.company_name.message}</p>}
          </div>
        )}

        {/* E-mail */}
        <div>
          <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
            E-mail
          </label>
          <input type="email" autoComplete="email" placeholder="sua@empresa.com"
            className="input" {...register('email')} />
          {errors.email && <p className="mt-1 text-xs text-error">{errors.email.message}</p>}
        </div>

        {/* Senha */}
        <div>
          <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
            Senha
          </label>
          <div className="relative">
            <input type={showPassword ? 'text' : 'password'} autoComplete="new-password"
              placeholder="Mínimo 6 caracteres" className="input pr-10" {...register('password')} />
            <button type="button" onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-secondary transition-colors">
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {errors.password && <p className="mt-1 text-xs text-error">{errors.password.message}</p>}
        </div>

        {/* Confirmar Senha */}
        <div>
          <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
            Confirmar senha
          </label>
          <input type="password" autoComplete="new-password" placeholder="Repita a senha"
            className="input" {...register('confirmPassword')} />
          {errors.confirmPassword && <p className="mt-1 text-xs text-error">{errors.confirmPassword.message}</p>}
        </div>

        {/* Qual plano testar durante os 7 dias grátis — também não se aplica
            a quem entra via convite: ela usa o plano da empresa que já existe. */}
        {!isInviteFlow && (
          <div>
            <label className="block text-sm font-medium text-text-primary dark:text-stone-200 mb-1.5">
              Qual plano você quer testar?
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {TRIAL_PLAN_OPTIONS.map(opt => {
                const selected = trialPlan === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTrialPlan(opt.id)}
                    className={`relative text-left rounded-xl border-2 p-3 transition-all ${
                      selected
                        ? 'border-primary bg-primary/5'
                        : 'border-border dark:border-[#3A3028] hover:border-primary/40'
                    }`}
                  >
                    {selected && (
                      <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-primary flex items-center justify-center">
                        <Check size={10} className="text-white" strokeWidth={3} />
                      </span>
                    )}
                    <p className="text-sm font-bold text-text-primary dark:text-stone-100">{opt.label}</p>
                    <p className="text-xs text-text-muted dark:text-stone-500">{opt.price}</p>
                    <p className="text-xs text-text-secondary dark:text-stone-400 mt-1">{opt.desc}</p>
                  </button>
                )
              })}
            </div>
            <p className="mt-1.5 text-xs text-text-muted dark:text-stone-500">
              Durante os 7 dias grátis você vê exatamente o que o plano escolhido libera. Pode trocar depois, sem perder nada.
            </p>
          </div>
        )}

        {/* Aceite de Termos/Privacidade */}
        <div>
          <label className="flex items-start gap-2.5 text-sm text-text-secondary dark:text-stone-400 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 w-4 h-4 rounded accent-primary flex-shrink-0"
              {...register('termsAccepted')}
            />
            <span>
              Li e concordo com os{' '}
              <Link href="/termos" target="_blank" rel="noopener noreferrer" className="text-primary font-medium hover:underline">
                Termos de Uso
              </Link>
              {' '}e a{' '}
              <Link href="/privacidade" target="_blank" rel="noopener noreferrer" className="text-primary font-medium hover:underline">
                Política de Privacidade
              </Link>
              .
            </span>
          </label>
          {errors.termsAccepted && (
            <p className="mt-1.5 text-xs text-error">{errors.termsAccepted.message}</p>
          )}
        </div>

        {error && (
          <div className="bg-error-light text-error-dark text-sm px-4 py-3 rounded-xl border border-error/20">
            {error}
          </div>
        )}

        <button type="submit" disabled={isLoading}
          className="btn-primary w-full flex items-center justify-center gap-2 py-3 mt-2 min-h-[44px]">
          {isLoading ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
          {isLoading ? step : (isInviteFlow ? 'Criar acesso e entrar na equipe' : 'Criar conta grátis')}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-text-secondary dark:text-stone-400">
        Já tem conta?{' '}
        <Link href="/login" className="text-primary font-medium hover:underline">Entrar</Link>
      </p>

      {!isInviteFlow && (
        <>
          <div className="mt-4 text-center">
            <span className="badge badge-success text-xs">✨ 7 dias grátis • Sem cartão de crédito</span>
          </div>

          <p className="mt-3 text-center text-xs text-text-muted dark:text-stone-500">
            <Link href="/reembolso" className="text-primary hover:underline">Política de Reembolso</Link>
          </p>
        </>
      )}
    </div>
  )
}
