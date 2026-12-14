import { spawn } from "node:child_process";
import { NextResponse } from "next/server";
import { resolveYtDlpBinary } from "@/lib/mediaExtractor";

function runYtDlpUpdate(
  ytdlpBin: string
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    try {
      const child = spawn(ytdlpBin, ["-U"], {
        shell: false,
        windowsHide: true,
      });

      let output = "";
      const timer = setTimeout(() => {
        child.kill();
        resolve({ code: -1, output: "Pembaruan yt-dlp melebihi batas waktu." });
      }, 45000);

      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });

      child.on("error", () => {
        clearTimeout(timer);
        resolve({ code: -1, output: "Gagal menjalankan proses pembaruan yt-dlp." });
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, output: output.trim() });
      });
    } catch {
      resolve({ code: -1, output: "Gagal menjalankan yt-dlp -U." });
    }
  });
}

function getYtDlpVersion(ytdlpBin: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const child = spawn(ytdlpBin, ["--version"], {
        shell: false,
        windowsHide: true,
      });
      let stdout = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.on("close", (code) => {
        resolve(code === 0 ? stdout.trim() || null : null);
      });
      child.on("error", () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

export async function POST() {
  const ytdlpBin = await resolveYtDlpBinary();
  if (!ytdlpBin) {
    return NextResponse.json(
      {
        error: "Biner yt-dlp lokal tidak ditemukan di sistem.",
      },
      { status: 400 }
    );
  }

  const result = await runYtDlpUpdate(ytdlpBin);
  const version = await getYtDlpVersion(ytdlpBin);

  if (result.code !== 0) {
    return NextResponse.json(
      {
        error: result.output || "Gagal memperbarui yt-dlp.",
        version,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    version,
    message: result.output || "Mesin yt-dlp berhasil diperbarui.",
  });
}
