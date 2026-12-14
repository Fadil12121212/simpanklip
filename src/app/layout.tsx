import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SimpanKlip — Unduh, Potong, Kompres & Konversi Video",
  description:
    "Toolkit media dan video serba ada oleh mrfdl: unduh video & audio, ambil thumbnail HD, ekstrak transkrip, potong rasio klip, kompres video, dan olah studio langsung di browser.",
  authors: [{ name: "mrfdl", url: "https://github.com/Fadil12121212" }],
  creator: "mrfdl",
  publisher: "mrfdl",
  applicationName: "SimpanKlip",
  verification: {
    google: "V72WEBvgsE72vxEI-qSNPVPgTMXHbUHPkOqnq03aTCY",
  },
  openGraph: {
    title: "SimpanKlip — Media & Video Studio",
    description:
      "Unduh media, ambil thumbnail HD, ekstrak subtitle, dan olah video lokal langsung di browser oleh mrfdl (https://github.com/Fadil12121212).",
    type: "website",
    locale: "id_ID",
    siteName: "SimpanKlip",
  },
  twitter: {
    card: "summary_large_image",
    title: "SimpanKlip — Media & Video Studio",
    description:
      "Unduh media, ambil thumbnail HD, ekstrak subtitle, dan olah video lokal langsung di browser oleh mrfdl.",
    creator: "mrfdl",
  },
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("simpanklip-theme");var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-rose-600/25">
        {children}
      </body>
    </html>
  );
}
