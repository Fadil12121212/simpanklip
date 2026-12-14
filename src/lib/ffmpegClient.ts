"use client";

import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

declare global {
  interface Window {
    FFmpegWASM?: {
      FFmpeg: new () => FFmpeg;
    };
  }
}

export type ClipSpeed = 0.5 | 1 | 1.25 | 1.5 | 2;

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let activeProgressCallback: ((percent: number) => void) | null = null;

const CORE_BASE_URL = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd";

function loadFFmpegScript(): Promise<void> {
  if (typeof window !== "undefined" && window.FFmpegWASM?.FFmpeg) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-simpanklip-ffmpeg="1"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Gagal memuat skrip FFmpeg.")),
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = "/vendor/ffmpeg/ffmpeg.js";
    script.async = true;
    script.dataset.simpanklipFfmpeg = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Gagal memuat skrip FFmpeg."));
    document.head.appendChild(script);
  });
}

/**
 * Lazy-loads a single-threaded @ffmpeg/ffmpeg singleton using toBlobURL
 * so COEP headers are not required and external thumbnails remain unblocked.
 */
export async function getFFmpeg(
  onProgress?: (percent: number) => void
): Promise<FFmpeg> {
  if (onProgress) {
    activeProgressCallback = onProgress;
  }

  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }

  if (!loadPromise) {
    loadPromise = (async () => {
      await loadFFmpegScript();
      const FFmpegCtor = window.FFmpegWASM?.FFmpeg;
      if (!FFmpegCtor) {
        throw new Error("Inisialisasi FFmpegWASM gagal di browser.");
      }

      const ffmpeg = new FFmpegCtor();
      ffmpeg.on("progress", ({ progress }) => {
        if (activeProgressCallback) {
          const pct = Math.min(100, Math.max(0, Math.round(progress * 100)));
          activeProgressCallback(pct);
        }
      });

      const [coreURL, wasmURL] = await Promise.all([
        toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.js`, "text/javascript"),
        toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.wasm`, "application/wasm"),
      ]);

      await ffmpeg.load({ coreURL, wasmURL });
      ffmpegInstance = ffmpeg;
      return ffmpeg;
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }

  return loadPromise;
}

async function safeDeleteFile(ffmpeg: FFmpeg, name: string) {
  try {
    await ffmpeg.deleteFile(name);
  } catch {
    // Ignore if file does not exist in virtual FS
  }
}

function getFileExtension(filename: string, fallback = "mp4"): string {
  const match = /\.([a-zA-Z0-9]+)$/.exec(filename);
  return match?.[1]?.toLowerCase() ?? fallback;
}

async function readOutputBlob(
  ffmpeg: FFmpeg,
  outputName: string,
  mimeType: string
): Promise<Blob> {
  const data = await ffmpeg.readFile(outputName);
  if (typeof data === "string") {
    return new Blob([data], { type: mimeType });
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new Blob([copy.buffer], { type: mimeType });
}

export async function extractAudioWithFFmpeg(
  file: File,
  format: "mp3" | "wav",
  bitrate: "128k" | "192k" | "320k",
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inputName = `in-${uid}.${getFileExtension(file.name)}`;
  const outputName = `out-${uid}.${format}`;

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const args =
      format === "mp3"
        ? ["-i", inputName, "-vn", "-acodec", "libmp3lame", "-b:a", bitrate, outputName]
        : ["-i", inputName, "-vn", "-acodec", "pcm_s16le", "-ar", "44100", outputName];

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error("Proses ekstraksi audio gagal.");
    }

    onProgress?.(100);
    return await readOutputBlob(
      ffmpeg,
      outputName,
      format === "mp3" ? "audio/mpeg" : "audio/wav"
    );
  } finally {
    await safeDeleteFile(ffmpeg, inputName);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function trimAndCropVideoWithFFmpeg(
  file: File,
  startSec: number,
  endSec: number,
  aspect: "original" | "9:16" | "1:1",
  onProgress?: (percent: number) => void,
  options?: { speed?: ClipSpeed; mute?: boolean }
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inputName = `in-${uid}.${getFileExtension(file.name)}`;
  const outputName = `out-${uid}.mp4`;
  const speed = options?.speed ?? 1;
  const mute = options?.mute ?? false;

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const duration = Math.max(0.5, endSec - startSec);
    const args: string[] = [
      "-ss",
      startSec.toFixed(2),
      "-i",
      inputName,
      "-t",
      duration.toFixed(2),
    ];

    const vfParts: string[] = [];
    if (aspect === "9:16") {
      vfParts.push(
        "crop='min(iw,ih*9/16)':'min(ih,iw*16/9)':(iw-ow)/2:(ih-oh)/2,scale=trunc(iw/2)*2:trunc(ih/2)*2"
      );
    } else if (aspect === "1:1") {
      vfParts.push(
        "crop='min(iw,ih)':'min(iw,ih)':(iw-ow)/2:(ih-oh)/2,scale=trunc(iw/2)*2:trunc(ih/2)*2"
      );
    } else {
      vfParts.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
    }

    if (speed !== 1) {
      vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
    }

    args.push("-vf", vfParts.join(","));
    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23");

    if (mute) {
      args.push("-an");
    } else {
      if (speed !== 1) {
        args.push("-af", `atempo=${speed}`);
      }
      args.push("-c:a", "aac");
    }

    args.push("-movflags", "+faststart", outputName);

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error("Proses pemotongan video gagal.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, inputName);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function compressVideoWithFFmpeg(
  file: File,
  preset: "light" | "balanced" | "high",
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inputName = `in-${uid}.${getFileExtension(file.name)}`;
  const outputName = `out-${uid}.mp4`;

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const args: string[] = ["-i", inputName];

    if (preset === "light") {
      args.push(
        "-vf",
        "scale='if(gt(ih,480),-2,trunc(iw/2)*2)':'if(gt(ih,480),480,trunc(ih/2)*2)'",
        "-c:v",
        "libx264",
        "-crf",
        "30",
        "-preset",
        "veryfast",
        "-c:a",
        "aac",
        "-b:a",
        "96k"
      );
    } else if (preset === "balanced") {
      args.push(
        "-vf",
        "scale='if(gt(ih,720),-2,trunc(iw/2)*2)':'if(gt(ih,720),720,trunc(ih/2)*2)'",
        "-c:v",
        "libx264",
        "-crf",
        "26",
        "-preset",
        "veryfast",
        "-c:a",
        "aac",
        "-b:a",
        "128k"
      );
    } else {
      args.push(
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v",
        "libx264",
        "-crf",
        "22",
        "-preset",
        "veryfast",
        "-c:a",
        "aac",
        "-b:a",
        "192k"
      );
    }

    args.push("-movflags", "+faststart", outputName);

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error("Proses kompresi video gagal.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, inputName);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function videoToGifWithFFmpeg(
  file: File,
  startSec: number,
  endSec: number,
  fps: 10 | 15,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inputName = `in-${uid}.${getFileExtension(file.name)}`;
  const outputName = `out-${uid}.gif`;

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const duration = Math.max(0.5, Math.min(15, endSec - startSec));
    const exitCode = await ffmpeg.exec([
      "-ss",
      startSec.toFixed(2),
      "-t",
      duration.toFixed(2),
      "-i",
      inputName,
      "-vf",
      `fps=${fps},scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
      "-loop",
      "0",
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error("Konversi video ke GIF gagal.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "image/gif");
  } finally {
    await safeDeleteFile(ffmpeg, inputName);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

/**
 * Captures the current frame of an HTMLVideoElement as a crisp PNG Blob.
 */
export function captureVideoFrameAsPng(
  video: HTMLVideoElement
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      reject(new Error("Video belum siap untuk tangkapan layar."));
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Konteks kanvas tidak tersedia."));
      return;
    }

    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Gagal membuat gambar PNG."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}
