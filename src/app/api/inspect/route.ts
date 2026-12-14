import { NextRequest, NextResponse } from "next/server";
import { detectPlatform, validateSafePublicUrl } from "@/lib/platforms";
import {
  DownloadOption,
  extractWithYtDlp,
  fetchPageMetadata,
  isYtDlpAvailable,
  resolveWithOpenSourceApi,
} from "@/lib/mediaExtractor";

export async function GET() {
  const ytdlpAvailable = await isYtDlpAvailable();
  return NextResponse.json({
    ytdlpAvailable,
    mode: ytdlpAvailable ? "local" : "web",
  });
}

export async function POST(req: NextRequest) {
  let rawUrl = "";
  try {
    const body = (await req.json()) as { url?: unknown };
    rawUrl = typeof body.url === "string" ? body.url : "";
  } catch {
    return NextResponse.json(
      { error: "Permintaan JSON tidak valid." },
      { status: 400 }
    );
  }

  const validation = validateSafePublicUrl(rawUrl);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const targetUrl = validation.url.toString();
  const platform = detectPlatform(validation.url);

  // 1. Prioritas 1: Mode Lokal yt-dlp
  const ytdlpReady = await isYtDlpAvailable();
  if (ytdlpReady) {
    const ytdlpResult = await extractWithYtDlp(targetUrl);
    if (ytdlpResult) {
      return NextResponse.json(ytdlpResult);
    }
  }

  // 2. Prioritas 2: Fallback Resolver API & OpenGraph / oEmbed
  const [resolverOptions, meta] = await Promise.all([
    resolveWithOpenSourceApi(targetUrl),
    fetchPageMetadata(targetUrl),
  ]);

  const options: DownloadOption[] = [...resolverOptions];

  if (options.length === 0 && meta.videoUrl) {
    options.push({
      id: "og-video",
      label: "MP4 (Sumber Halaman)",
      quality: "720p",
      ext: "mp4",
      type: "video",
      mediaUrl: meta.videoUrl,
      source: "direct",
    });
  }

  if (options.length === 0 && meta.images.length === 0 && meta.title === "Media Tanpa Judul") {
    return NextResponse.json(
      {
        error:
          "Tautan tidak dapat diakses, bersifat privat, atau dibatasi oleh platform. Jika Anda menjalankan secara lokal, pasang yt-dlp agar ekstraksi multi-platform berjalan penuh.",
      },
      { status: 422 }
    );
  }

  return NextResponse.json({
    url: targetUrl,
    platform,
    engineMode: ytdlpReady ? "local-ytdlp" : "web-fallback",
    title: meta.title,
    author: meta.author,
    thumbnail: meta.images[0] ?? null,
    duration: null,
    description: meta.description,
    hashtags: meta.hashtags,
    options,
  });
}
