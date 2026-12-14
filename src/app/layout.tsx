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
  openGraph: {
    title: "SimpanKlip — Media & Video Studio",
    description:
      "Unduh media, ambil thumbnail HD, ekstrak subtitle, dan olah video lokal langsung di browser oleh mrfdl.",
    type: "website",
    locale: "id_ID",
    siteName: "SimpanKlip",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="dark h-full antialiased">
      <body className="min-h-full flex flex-col bg-zinc-950 text-zinc-100 selection:bg-rose-600/30 selection:text-rose-100">
        {children}
      </body>
    </html>
  );
}
