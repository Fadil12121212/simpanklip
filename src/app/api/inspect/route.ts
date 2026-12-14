import { NextRequest, NextResponse } from "next/server";
import { validateSafePublicUrl } from "@/lib/platforms";
import {
  extractWithWebFallback,
  extractWithYtDlp,
  isYtDlpAvailable,
  resolveCanonicalUrl,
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

  // 1. Prioritas 1: Mode Lokal yt-dlp
  const ytdlpReady = await isYtDlpAvailable();
  if (ytdlpReady) {
    const canonical = (await resolveCanonicalUrl(targetUrl)) ?? targetUrl;
    const ytdlpResult = await extractWithYtDlp(canonical);
    if (ytdlpResult) {
      return NextResponse.json(ytdlpResult);
    }
  }

  // 2. Prioritas 2: Jalur Cloud/Web (TikWM, Multi-Resolver, oEmbed, OpenGraph)
  const webResult = await extractWithWebFallback(targetUrl);
  if (!webResult.ok) {
    return NextResponse.json(
      { error: webResult.error },
      { status: webResult.status }
    );
  }

  return NextResponse.json(webResult.data);
}
