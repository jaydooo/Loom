import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Libre_Baskerville, Oswald } from "next/font/google";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import "./globals.css";

const oswald = Oswald({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-oswald",
});

const libreBaskerville = Libre_Baskerville({
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  variable: "--font-baskerville",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "Loom — Self-Generating CYOA",
  description:
    "Cloud-synced, model-swappable interactive CYOA and semi-visual novel with Depth-1 speculative pre-generation.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Loom",
  },
};

export const viewport: Viewport = {
  themeColor: "#0d0c0b",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${oswald.variable} ${libreBaskerville.variable} ${ibmPlexMono.variable}`}
    >
      <head>
        <meta name="color-scheme" content="dark" />
      </head>
      <body className="antialiased selection:bg-[#d9a952]/30 selection:text-[#f5f0e5]">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
