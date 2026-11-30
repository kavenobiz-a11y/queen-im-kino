import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Queen im Kino · Bohemian Rhapsody",
  description: "Bohemian Rhapsody zusammen im Kino. Automatische Kinosuche mit echtem Fortschritt in Weinheim, Viernheim, Mannheim, Heidelberg und Berlin sowie 30 km Umgebung.",
  metadataBase: new URL("https://ein-abend-mit-queen-kai.kaveno1.chatgpt.site"),
  robots: { index: false, follow: false },
  openGraph: { title: "Queen im Kino · Bohemian Rhapsody", description: "Mama & Kai · Zusammen im Kino. Hier finden wir unseren Termin.", locale:"de_DE",type:"website",images:[{url:"/images/bohemian-hero.jpg",width:1800,height:776,alt:"Bohemian Rhapsody"}] },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
