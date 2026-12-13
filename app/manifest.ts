import type { MetadataRoute } from "next";
import { isChristmasTheme } from "@/lib/seasonal-icon-theme";

// Força reavaliação a cada request: o tema depende da data atual, e o
// Next cacheia rotas de metadata no build por padrão se não detectar
// uma "Dynamic API" — Date() sozinho não conta como uma.
export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  const suf = isChristmasTheme() ? "-christmas" : "";
  const sizes = [72, 96, 128, 192, 512];

  const icons: MetadataRoute.Manifest["icons"] = sizes.flatMap((n) => {
    const src = `/icons/icon-${n}x${n}${suf}.png`;
    const sizeStr = `${n}x${n}`;
    return [
      { src, sizes: sizeStr, type: "image/png", purpose: "any" as const },
      { src, sizes: sizeStr, type: "image/png", purpose: "maskable" as const },
    ];
  });

  return {
    name: "Precy+",
    short_name: "Precy+",
    description: "Sistema de Gestão e Precificação.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#FAF7F4",
    theme_color: "#8B6C4F",
    orientation: "portrait-primary",
    lang: "pt-BR",
    categories: ["business", "finance", "productivity"],
    icons,
  };
}
