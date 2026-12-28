import type { Metadata, Viewport } from "next";

import icon from "@/assets/budgetkompis.svg";
import "@/app/globals.css";

export const metadata: Metadata = {
  title: { default: "Budgetkompis", template: "%s · Budgetkompis" },
  description: "En gemensam hushållsbudget för två. Planera utgifter, följ era sparmål och se vad ni har kvar till nästa lön.",
  robots: { index: false, follow: false },
  icons: {
    icon: { url: icon.src, type: "image/svg+xml" },
    apple: { url: "/apple-icon.png", sizes: "180x180", type: "image/png" },
  },
  referrer: "same-origin",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#111214",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="sv">
      <body>{children}</body>
    </html>
  );
}
