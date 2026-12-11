'use client'

import React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  LayoutDashboard, Package, Boxes, ShoppingCart,
  Users, FileText, DollarSign, Settings, Calculator,
  ChevronLeft, ChevronRight, Lock, LogOut, Moon, Sun, CalendarDays, BarChart2, Crown, TrendingUp, Truck, Store,
  MessageSquare, FileStack, Layers, ListChecks, Ruler, Receipt, UserCog,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { clsx } from 'clsx'
import { useSidebar } from '@/providers/SidebarProvider'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSubscription } from '@/hooks/useSubscription'
import { useTeamPermissions } from '@/hooks/useTeamPermissions'
import { canAccessCatalog } from '@/lib/catalog/betaAccess'
import { canAccessNotasFiscais } from '@/lib/notasFiscais/betaAccess'
import { getProductDisplayName } from '@/lib/branding/productName'

/* ─── Menu ─── */
const menuItems = [
  {
    title: 'Principal',
    items: [
      { href: '/dashboard',   icon: LayoutDashboard, label: 'Dashboard'     },
      { href: '/precificacao',icon: Calculator,       label: 'Precificação'  },
    ],
  },
  {
    title: 'Negócio',
    items: [
      { href: '/produtos',    icon: Package,     label: 'Produtos'  },
      { href: '/materiais',   icon: Layers,      label: 'Materiais' },
      { href: '/estoque',     icon: Boxes,       label: 'Estoque'   },
      { href: '/pedidos',     icon: ShoppingCart,label: 'Pedidos'   },
      { href: '/tarefas',     icon: ListChecks,  label: 'Tarefas'   },
      { href: '/declaracao-conteudo', icon: FileStack, label: 'Declaração de Conteúdo', hideForEssencial: true },
      { href: '/agenda',      icon: CalendarDays,label: 'Agenda',   essencial: true },
      { href: '/clientes',    icon: Users,       label: 'Clientes'  },
      { href: '/fornecedores',icon: Truck,       label: 'Fornecedores' },
    ],
  },
  {
    title: 'Financeiro',
    items: [
      { href: '/orcamentos',  icon: FileText,   label: 'Orçamentos' },
      { href: '/financeiro',  icon: DollarSign, label: 'Financeiro', essencial: true },
      { href: '/financeiro-avancado', icon: TrendingUp, label: 'Financeiro Avançado', pro: true, hideForEssencial: true },
      { href: '/relatorios',  icon: BarChart2,  label: 'Relatórios', essencial: true },
    ],
  },
  {
    title: 'Sistema',
    items: [
      { href: '/configuracoes', icon: Settings,       label: 'Configurações' },
      { href: '/equipe',        icon: UserCog,        label: 'Equipe',        pro: true },
      { href: '/feedback',      icon: MessageSquare,  label: 'Feedback',      hideOnTrial: true },
    ],
  },
]

/* Mapeia item do menu -> módulo de permissão do Equipe (lib/team/constants).
   Item sem entrada aqui nunca é escondido de colaborador (fora do escopo de
   permissões por módulo definido no projeto Equipe). */
const MENU_MODULE: Record<string, string> = {
  '/dashboard':  'dashboard',
  '/produtos':   'produtos',
  '/estoque':    'estoque',
  '/materiais':  'estoque',
  '/clientes':   'clientes',
  '/orcamentos': 'orcamentos',
  '/pedidos':    'pedidos',
  '/financeiro': 'financeiro',
  '/financeiro-avancado': 'financeiro',
  '/configuracoes': 'configuracoes',
  '/equipe':     'equipe',
}

const BASE_COMING_SOON = ['Conteúdo', 'IA de Precificação', 'WhatsApp']

/* Painel admin: item da sidebar restrito literalmente a este e-mail,
   mesmo padrão de comparação direta usado em middleware.ts (sem role no banco). */
const ADMIN_EMAIL = 'jessicamarianecosta@gmail.com'

/* ─── SidebarInner (shared between drawer and fixed) ─── */
function SidebarInner({ collapsed, onClose }: { collapsed: boolean; onClose?: () => void }) {
  const pathname    = usePathname()
  const { theme, setTheme } = useTheme()
  const router      = useRouter()
  const queryClient = useQueryClient()
  const supabase  = createClient()
  const sub = useSubscription()
  const isPro = sub?.data?.isPro ?? false
  const isEssencial = sub?.data?.isEssencial ?? false
  const isTrial = sub?.data?.isTrial ?? false
  // Colaborador de equipe (ver módulo Equipe): esconde do menu os módulos
  // sem permissão de "visualizar". Nunca afeta o proprietário — isOwner
  // default true cobre inclusive o instante antes da query carregar.
  const { isOwner: isTeamOwner, can: teamCan } = useTeamPermissions()

  const { data: userEmail } = useQuery({
    queryKey: ['auth-user-email'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser()
      return user?.email ?? null
    },
  })
  const { data: userId } = useQuery({
    queryKey: ['auth-user-id'],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser()
      return user?.id ?? null
    },
  })
  // Vitrine Virtual (Catálogo Online): Basic e Essencial, não Pro — trial
  // ativo libera em qualquer plano, mesmo critério usado em middleware.ts.
  const hasCatalogAccess = isTrial || canAccessCatalog(userEmail, sub?.data?.plan)
  const comingSoon = hasCatalogAccess ? BASE_COMING_SOON : [...BASE_COMING_SOON, 'Catálogo Online']
  const isAdmin = userEmail === ADMIN_EMAIL
  // Notas Fiscais: beta de uma única conta, pelo ID estável (ver
  // lib/notasFiscais/betaAccess.ts) — independe de plano/e-mail.
  const hasNotasFiscaisAccess = canAccessNotasFiscais(userId)
  const productName = getProductDisplayName(sub?.data?.plan)

  async function handleLogout() {
    // Best-effort, antes de limpar a sessão — "eventos de autenticação" do
    // histórico de atividades (módulo Equipe).
    await (supabase.rpc as any)('log_activity', { p_module: 'equipe', p_action: 'logout' }).catch(() => {})
    queryClient.clear()   // Limpar dados sensíveis do cache antes do logout
    await supabase.auth.signOut()
    onClose?.()
    router.push('/login')
  }

  function NavLink({ href, icon: Icon, label, pro, essencial }: { href: string; icon: React.ElementType; label: string; pro?: boolean; essencial?: boolean }) {
    const active = pathname === href || pathname.startsWith(href + '/')
    // Badge "PRO": item exclusivo do PRO, mesmo para quem já é Essencial.
    // Badge "ESSENCIAL": item liberado a partir do Essencial — some assim
    // que a empresa é Essencial ou PRO (Essencial e PRO sempre satisfazem
    // isEssencial/isPro via effectivePlan em middleware.ts e useSubscription).
    const lockedPro       = pro && !isPro
    const lockedEssencial = essencial && !isEssencial && !isPro
    const locked = lockedPro || lockedEssencial
    return (
      <Link
        href={href}
        onClick={onClose}
        className={clsx(
          'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200',
          active
            ? 'bg-primary text-white shadow-sm'
            : 'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5 hover:text-primary dark:hover:text-stone-200',
          collapsed && 'justify-center px-2'
        )}
        title={collapsed ? label : undefined}
      >
        <Icon size={18} className="flex-shrink-0" />
        {!collapsed && <span className="truncate flex-1">{label}</span>}
        {!collapsed && locked && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-primary/10 dark:bg-primary/20 text-primary flex-shrink-0">
            <Crown size={8} />{lockedPro ? 'PRO' : 'ESSENCIAL'}
          </span>
        )}
      </Link>
    )
  }

  return (
    <div className="h-full flex flex-col bg-white dark:bg-surface-dark border-r border-border dark:border-border-dark">
      {/* Logo */}
      <div className="p-4 flex items-center justify-between border-b border-border dark:border-border-dark flex-shrink-0">
        {!collapsed ? (
          <Link href="/dashboard" onClick={onClose} className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-primary flex items-center justify-center shadow-sm flex-shrink-0">
              <span className="text-white font-bold text-sm">P+</span>
            </div>
            <span className="font-bold text-text-primary dark:text-stone-100">
              {productName === 'Precy+'
                ? <>Precy<span className="text-primary">+</span></>
                : productName}
            </span>
          </Link>
        ) : (
          <Link href="/dashboard" onClick={onClose} className="mx-auto">
            <div className="w-8 h-8 rounded-lg bg-gradient-primary flex items-center justify-center shadow-sm">
              <span className="text-white font-bold text-sm">P+</span>
            </div>
          </Link>
        )}
        {!collapsed && (
          <button
            onClick={() => {}}
            className="text-text-muted hover:text-text-primary transition-colors p-1 rounded-lg hover:bg-primary-50 dark:hover:bg-white/5 lg:flex hidden"
          >
            <ChevronLeft size={16} />
          </button>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4 px-2 space-y-5 no-scrollbar">
        {menuItems.map(group => (
          <div key={group.title}>
            {!collapsed && (
              <p className="text-[10px] font-semibold uppercase tracking-widest text-text-muted dark:text-stone-500 px-3 mb-1.5">
                {group.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items
                .filter(item => !((item as any).hideOnTrial && isTrial))
                .filter(item => !((item as any).hideForEssencial && isEssencial && !isPro))
                .filter(item => {
                  const mod = MENU_MODULE[item.href]
                  if (!mod) return true
                  return isTeamOwner || teamCan(mod as any, 'view')
                })
                .map(item => (
                  <li key={item.href}>
                    <NavLink
                      href={item.href}
                      icon={item.icon}
                      label={item.href === '/produtos' && hasCatalogAccess ? 'Produtos / Loja Online' : item.label}
                      pro={(item as any).pro}
                      essencial={(item as any).essencial}
                    />
                  </li>
                ))}
              {/* Catálogo Online: unificado ao módulo Produtos (projeto "Reestruturação
                  do Precy Essencial", seção 3) — não é mais item próprio do menu.
                  Nunca aparecia pro Pro (hasCatalogAccess sempre exclui o Pro), então
                  remover este item daqui não muda nada pra ele. */}
              {group.title === 'Financeiro' && hasNotasFiscaisAccess && (
                <li>
                  <NavLink href="/notas-fiscais" icon={Receipt} label="Notas Fiscais" />
                </li>
              )}
              {group.title === 'Negócio' && isAdmin && (
                <li>
                  <NavLink href="/montagem-studio" icon={Ruler} label="Montagem" />
                </li>
              )}
              {group.title === 'Sistema' && isAdmin && (
                <li>
                  <NavLink href="/admin/assinantes" icon={Users} label="Assinantes" />
                </li>
              )}
            </ul>
          </div>
        ))}

        {/* Em breve */}
        {!collapsed && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-text-muted dark:text-stone-500 px-3 mb-1.5">
              Em breve
            </p>
            <div className="space-y-0.5 opacity-60">
              {comingSoon.map(item => (
                <div key={item} className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-text-muted dark:text-stone-500 cursor-not-allowed">
                  <Lock size={15} />
                  <span className="truncate">{item}</span>
                  <span className="ml-auto badge badge-primary text-[10px] py-0 px-1.5">Soon</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className="p-3 border-t border-border dark:border-border-dark space-y-1 flex-shrink-0">
        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          className={clsx(
            'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all',
            'text-text-secondary dark:text-stone-400 hover:bg-primary-50 dark:hover:bg-white/5 hover:text-primary',
            collapsed && 'justify-center'
          )}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          {!collapsed && <span>{theme === 'dark' ? 'Modo claro' : 'Modo escuro'}</span>}
        </button>
        <button
          onClick={handleLogout}
          className={clsx(
            'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all',
            'text-error hover:bg-error-light',
            collapsed && 'justify-center'
          )}
        >
          <LogOut size={16} />
          {!collapsed && <span>Sair</span>}
        </button>
      </div>
    </div>
  )
}

/* ─── Main Sidebar export ─── */
export function Sidebar() {
  const { open, collapsed, closeDrawer, toggleCollapsed } = useSidebar()

  return (
    <>
      {/* ── MOBILE: overlay drawer ── */}
      <div className="lg:hidden">
        {/* Backdrop */}
        {open && (
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
            onClick={closeDrawer}
          />
        )}

        {/* Drawer */}
        <aside
          className={clsx(
            'fixed left-0 top-0 h-full z-50 w-[280px] transition-transform duration-300 ease-in-out',
            open ? 'translate-x-0' : '-translate-x-full'
          )}
        >
          <SidebarInner collapsed={false} onClose={closeDrawer} />
        </aside>
      </div>

      {/* ── DESKTOP: fixed sidebar ── */}
      <aside
        className={clsx(
          'hidden lg:flex flex-col fixed left-0 top-0 h-full z-40 transition-all duration-300',
          collapsed ? 'w-16' : 'w-60'
        )}
      >
        <div className="h-full flex flex-col relative">
          <SidebarInner collapsed={collapsed} />
          {/* Desktop collapse toggle */}
          <button
            onClick={toggleCollapsed}
            className={clsx(
              'absolute -right-3 top-20 w-6 h-6 rounded-full bg-white dark:bg-surface-dark border border-border dark:border-border-dark',
              'flex items-center justify-center shadow-sm text-text-muted hover:text-primary transition-colors z-50'
            )}
          >
            {collapsed ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
          </button>
        </div>
      </aside>
    </>
  )
}
