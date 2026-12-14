import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SimpanKlip — Unduh, Potong, Kompres & Konversi Video",
  description:
    "Toolkit media dan video serba ada oleh mrfdl: unduh video & audio, ambil thumbnail HD, ekstrak audio, potong rasio klip, kompres video, dan buat GIF langsung di browser.",
  authors: [{ name: "mrfdl" }],
  creator: "mrfdl",
  publisher: "mrfdl",
  applicationName: "SimpanKlip",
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
