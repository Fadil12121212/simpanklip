import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { detectPlatform, validateSafePublicUrl } from "@/lib/platforms";
import { fetchPageMetadata, resolveYtDlpBinary } from "@/lib/mediaExtractor";

function runYtDlpSubtitles(
  ytdlpBin: string,
  targetUrl: string,
  outTemplate: string
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      ytdlpBin,
      [
        "--write-auto-sub",
        "--write-sub",
        "--sub-lang",
        "id,en",
        "--sub-format",
        "srt",
        "--skip-download",
        "--no-warnings",
        "--no-playlist",
        "-o",
        outTemplate,
        targetUrl,
      ],
      {
        shell: false,
        windowsHide: true,
      }
    );

    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve({ code: -1, stderr: "Waktu ekstraksi subtitle habis." });
    }, 25000);

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: -1, stderr: "Gagal menjalankan yt-dlp." });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stderr });
    });
  });
}

function srtToCleanParagraphs(srt: string): string {
  const blocks = srt.replace(/\r\n/g, "\n").split(/\n{2,}/);
  const lines: string[] = [];

  for (const block of blocks) {
    const rawLines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of rawLines) {
      if (/^\d+$/.test(line)) continue;
      if (/^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(line)) {
        continue;
      }
      const stripped = line.replace(/<[^>]+>/g, "").trim();
      if (!stripped) continue;
      if (lines[lines.length - 1] !== stripped) {
        lines.push(stripped);
      }
    }
  }

  // Group into readable paragraphs every ~6 lines
  const paragraphs: string[] = [];
  for (let i = 0; i < lines.length; i += 6) {
    paragraphs.push(lines.slice(i, i + 6).join(" "));
  }
  return paragraphs.join("\n\n");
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
  const ytdlpBin = await resolveYtDlpBinary();
  if (!ytdlpBin) {
    return NextResponse.json(
      {
        error:
          "yt-dlp lokal tidak ditemukan. Pastikan Mode Lokal aktif untuk mengekstrak transkrip.",
      },
      { status: 400 }
    );
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "simpanklip-sub-"));
  try {
    const outTemplate = path.join(tempDir, "sub-%(id)s");
    const [{ code }, meta] = await Promise.all([
      runYtDlpSubtitles(ytdlpBin, targetUrl, outTemplate),
      fetchPageMetadata(targetUrl),
    ]);

    const files = await readdir(tempDir);
    const srtFiles = files.filter((f) => f.toLowerCase().endsWith(".srt"));

    if (srtFiles.length === 0) {
      return NextResponse.json(
        {
          error:
            code === 0
              ? "Video ini tidak memiliki subtitle/takarir (id/en)."
              : "Gagal mengekstrak subtitle dari tautan ini.",
        },
        { status: 404 }
      );
    }

    // Prioritize Indonesian (.id.srt), then English (.en.srt), then any .srt
    const chosenFile =
      srtFiles.find((f) => /\.id\.srt$/i.test(f)) ??
      srtFiles.find((f) => /\.en\.srt$/i.test(f)) ??
      srtFiles[0];

    const srtText = await readFile(path.join(tempDir, chosenFile), "utf8");
    const cleanText = srtToCleanParagraphs(srtText);
    const langMatch = /\.([a-z]{2}(?:-[a-zA-Z]+)?)\.srt$/i.exec(chosenFile);

    return NextResponse.json({
      url: targetUrl,
      platform: detectPlatform(validation.url),
      title: meta.title,
      language: langMatch?.[1]?.toLowerCase() ?? "auto",
      cleanText,
      srtText,
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
