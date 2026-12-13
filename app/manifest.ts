import type { MetadataRoute } from "next";
import { isChristmasTheme } from "@/lib/seasonal-icon-theme";

export default function manifest(): MetadataRoute.Manifest {
  const suf = isChristmasTheme() ? "-christmas" : "";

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
    icons: [
      {
        src: `/icons/icon-72x72${suf}.png`,
        sizes: "72x72",
        type: "image/png",
        purpose: "maskable any",
      },
      {
        src: `/icons/icon-96x96${suf}.png`,
        sizes: "96x96",
        type: "image/png",
        purpose: "maskable any",
      },
      {
        src: `/icons/icon-128x128${suf}.png`,
        sizes: "128x128",
        type: "image/png",
        purpose: "maskable any",
      },
      {
        src: `/icons/icon-192x192${suf}.png`,
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable any",
      },
      {
        src: `/icons/icon-512x512${suf}.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable any",
      },
    ],
  };
}
