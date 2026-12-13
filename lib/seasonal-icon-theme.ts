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

const DEFAULT_START = "2026-12-01T00:00:00-03:00";
const DEFAULT_END = "2027-01-06T23:59:59-03:00";

export function getIconTheme(): IconTheme {
  const override = process.env.ICON_THEME;
  if (override === "christmas" || override === "default") return override;

  const start = new Date(process.env.ICON_THEME_START || DEFAULT_START);
  const end = new Date(process.env.ICON_THEME_END || DEFAULT_END);
  const now = new Date();

  return now >= start && now <= end ? "christmas" : "default";
}

export function isChristmasTheme(): boolean {
  return getIconTheme() === "christmas";
}
