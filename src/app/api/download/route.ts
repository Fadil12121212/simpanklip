import { spawn } from "node:child_process";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { validateSafePublicUrl } from "@/lib/platforms";
import {
  resolveFfmpegBinary,
  resolveYtDlpBinary,
  sanitizeFilename,
} from "@/lib/mediaExtractor";

const ALLOWED_EXTS = new Set(["mp4", "mp3", "jpg", "png"]);

const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  jpg: "image/jpeg",
  png: "image/png",
};

function getCdnReferer(targetUrl: URL): string {
  const host = targetUrl.hostname.toLowerCase();
  if (host.includes("tikwm.com")) return "https://www.tikwm.com/";
  if (host.includes("tiktok")) return "https://www.tiktok.com/";
  if (host.includes("instagram") || host.includes("fbcdn")) {
    return "https://www.instagram.com/";
  }
  if (host.includes("twimg.com") || host.includes("twitter") || host.includes("x.com")) {
    return "https://x.com/";
  }
  return `${targetUrl.origin}/`;
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const mediaUrl = searchParams.get("mediaUrl") ?? "";
  const rawFilename = searchParams.get("filename") ?? "simpanklip-media";
  const rawExt = (searchParams.get("ext") ?? "mp4").toLowerCase();
  const source = searchParams.get("source") ?? "direct";
  const quality = searchParams.get("quality") ?? "720p";

  const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : "mp4";
  const safeName = sanitizeFilename(rawFilename);

  const validation = validateSafePublicUrl(mediaUrl);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const targetUrl = validation.url.toString();

  // Streaming langsung via yt-dlp lokal jika source=ytdlp
  if (source === "ytdlp") {
    const [ytdlpBin, ffmpegBin] = await Promise.all([
      resolveYtDlpBinary(),
      resolveFfmpegBinary(),
    ]);
    if (!ytdlpBin) {
      return NextResponse.json(
        { error: "Mesin lokal tidak tersedia di sistem." },
        { status: 400 }
      );
    }

    const args = ["--no-warnings", "--no-playlist", "-o", "-"];
    if (ffmpegBin && path.isAbsolute(ffmpegBin)) {
      args.push("--ffmpeg-location", path.dirname(ffmpegBin));
    }

    if (ext === "mp3") {
      args.push("-f", "bestaudio[ext=m4a]/bestaudio/best");
    } else {
      const heightNum = Number.parseInt(quality.replace(/\D/g, ""), 10) || 720;
      args.push(
        "-f",
        `best[height<=${heightNum}][ext=mp4]/best[height<=${heightNum}]/best`
      );
    }
    args.push(targetUrl);

    const child = spawn(ytdlpBin, args, {
      shell: false,
      windowsHide: true,
    });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        child.stdout.on("data", (chunk: Buffer) => {
          controller.enqueue(new Uint8Array(chunk));
        });
        child.stdout.on("end", () => {
          controller.close();
        });
        child.on("error", (err) => {
          controller.error(err);
        });
      },
      cancel() {
        child.kill();
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}.${ext}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Pengaliran dari URL media publik / CDN sosial (tikwm, tiktokcdn, cdninstagram, twimg, dll)
  try {
    const upstream = await fetch(targetUrl, {
      signal: AbortSignal.timeout(30000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Referer: getCdnReferer(validation.url),
        Accept: "*/*",
      },
    });

    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        {
          error: `Gagal mengunduh berkas dari sumber (HTTP ${upstream.status}).`,
        },
        { status: 502 }
      );
    }

    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}.${ext}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Koneksi ke URL media gagal atau melebihi batas waktu." },
      { status: 504 }
    );
  }
}
