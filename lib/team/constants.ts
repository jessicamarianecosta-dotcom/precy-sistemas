/**
 * Módulo Equipe — constantes compartilhadas entre API routes e UI.
 * Espelham exatamente os CHECKs de public.role_permissions.module/scope
 * na migration 122_team_module.sql — qualquer módulo novo precisa entrar
 * nos dois lugares.
 */

export const TEAM_MODULES = [
  'dashboard', 'produtos', 'catalogo', 'estoque', 'clientes',
  'orcamentos', 'pedidos', 'financeiro', 'configuracoes', 'equipe',
] as const
export type TeamModule = typeof TEAM_MODULES[number]

export const TEAM_MODULE_LABELS: Record<TeamModule, string> = {
  dashboard:      'Dashboard',
  produtos:       'Produtos',
  catalogo:       'Catálogo',
  estoque:        'Estoque',
  clientes:       'Clientes',
  orcamentos:     'Orçamentos',
  pedidos:        'Pedidos',
  financeiro:     'Financeiro',
  configuracoes:  'Configurações',
  equipe:         'Equipe',
}

export const TEAM_ACTIONS = ['view', 'create', 'edit', 'delete'] as const
export type TeamAction = typeof TEAM_ACTIONS[number]

export const TEAM_SCOPES = ['own', 'assigned', 'all'] as const
export type TeamScope = typeof TEAM_SCOPES[number]

export const TEAM_SCOPE_LABELS: Record<TeamScope, string> = {
  own:      'Próprios',
  assigned: 'Atribuídos',
  all:      'Todos',
}

export const MEMBER_STATUS_LABELS: Record<string, string> = {
  pending:  'Convite pendente',
  active:   'Ativo',
  disabled: 'Desativado',
  revoked:  'Convite revogado',
}

export interface RolePermission {
  module:     TeamModule
  can_view:   boolean
  can_create: boolean
  can_edit:   boolean
  can_delete: boolean
  scope:      TeamScope
}

export interface TeamRole {
  id:        string
  name:      string
  is_owner:  boolean
  is_system: boolean
  permissions: RolePermission[]
}
