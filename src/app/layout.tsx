import type { Metadata, Viewport } from "next";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import "./globals.css";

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
  themeColor: "#0b0c10",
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
    <html lang="en">
      <head>
        <meta name="color-scheme" content="dark" />
      </head>
      <body className="antialiased selection:bg-amber-400/30 selection:text-amber-100">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
