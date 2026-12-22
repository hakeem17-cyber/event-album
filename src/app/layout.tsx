import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Event album",
  description: "Share your photos, videos and wishes at the event.",
  manifest: "/manifest.webmanifest",
  // The name suggested under the icon when added to an iPhone home screen.
  other: { "apple-mobile-web-app-title": "Event album" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- root layout: fonts load for every page */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600&family=Pinyon+Script&family=Jost:wght@400;500&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
