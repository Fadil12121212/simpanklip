import { spawn } from "node:child_process";
import { NextResponse } from "next/server";
import { resolveFfmpegBinary, resolveYtDlpBinary } from "@/lib/mediaExtractor";

function getYtDlpVersion(ytdlpBin: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const child = spawn(ytdlpBin, ["--version"], {
        shell: false,
        windowsHide: true,
      });

      let stdout = "";
      const timer = setTimeout(() => {
        child.kill();
        resolve(null);
      }, 3000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });

      child.on("error", () => {
        clearTimeout(timer);
        resolve(null);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code === 0 ? stdout.trim() || null : null);
      });
    } catch {
      resolve(null);
    }
  });
}

export async function GET() {
  const [ytdlpBin, ffmpegBin] = await Promise.all([
    resolveYtDlpBinary(),
    resolveFfmpegBinary(),
  ]);

  const ytdlpVersion = ytdlpBin ? await getYtDlpVersion(ytdlpBin) : null;

  return NextResponse.json({
    ytdlpAvailable: Boolean(ytdlpBin),
    ffmpegAvailable: Boolean(ffmpegBin),
    isVercel: process.env.VERCEL === "1",
    mode: ytdlpBin ? "local" : "web",
    ytdlpVersion,
  });
}
