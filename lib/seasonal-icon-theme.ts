/**
 * Tema sazonal dos ícones (favicon, PWA, apple-touch-icon).
 *
 * Por padrão, fica ativo automaticamente entre INÍCIO e TÉRMINO (datas
 * abaixo) e volta sozinho à identidade original depois — sem precisar de
 * novo deploy. As datas só existem aqui; não as duplique em outro lugar.
 *
 * Para forçar manualmente (ex.: testar antes do período, ou desativar antes
 * da hora), defina a env var ICON_THEME="christmas" ou ICON_THEME="default"
 * no projeto Vercel e faça um redeploy. Sem a env var, vale a data.
 */

export type IconTheme = "default" | "christmas";

// Tema sazonal desativado — sempre volta pro ícone padrão, sem depender
// de data nem de env var. Para reativar no futuro seria preciso mexer
// aqui de novo.
export function getIconTheme(): IconTheme {
  return "default";
}

export function isChristmasTheme(): boolean {
  return getIconTheme() === "christmas";
}
