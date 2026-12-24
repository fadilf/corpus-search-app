import type { Metadata } from "next";
import "./globals.css";
import { getConfig } from "@/lib/config";
import { SIDE_WIDTH_SCRIPT } from "@/lib/sideWidth";
import { THEME_SCRIPT } from "@/lib/theme";

// corpus.yaml is read when the server runs, not when it is built, so one build serves any corpus.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const { name, description } = getConfig();
  return { title: name, description };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Saved theme and sidebar width, applied before first paint */}
        <script dangerouslySetInnerHTML={{ __html: `${THEME_SCRIPT};${SIDE_WIDTH_SCRIPT}` }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;0,8..60,700;1,8..60,400&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
