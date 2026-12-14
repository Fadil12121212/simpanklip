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

export async function muxVideoAudio(
  videoFile: File,
  audioFile: File,
  options: { videoVolume: number; audioVolume: number; shortest: boolean },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const videoIn = `v-${uid}.${getFileExtension(videoFile.name)}`;
  const audioIn = `a-${uid}.${getFileExtension(audioFile.name, "mp3")}`;
  const outputName = `mux-${uid}.mp4`;

  const vVol = Math.max(0, options.videoVolume / 100).toFixed(2);
  const aVol = Math.max(0, options.audioVolume / 100).toFixed(2);

  try {
    onProgress?.(5);
    await Promise.all([
      ffmpeg.writeFile(videoIn, await fetchFile(videoFile)),
      ffmpeg.writeFile(audioIn, await fetchFile(audioFile)),
    ]);

    let exitCode = 1;

    if (options.videoVolume > 0) {
      const amixArgs = [
        "-i",
        videoIn,
        "-i",
        audioIn,
        "-filter_complex",
        `[0:a]volume=${vVol}[a0];[1:a]volume=${aVol}[a1];[a0][a1]amix=inputs=2:duration=${
          options.shortest ? "first" : "longest"
        }:dropout_transition=2[aout]`,
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        ...(options.shortest ? ["-shortest"] : []),
        "-movflags",
        "+faststart",
        outputName,
      ];
      exitCode = await ffmpeg.exec(amixArgs);
    }

    // Fallback if video has no original audio track or videoVolume === 0
    if (exitCode !== 0) {
      const replaceArgs = [
        "-i",
        videoIn,
        "-i",
        audioIn,
        "-filter_complex",
        `[1:a]volume=${aVol}[aout]`,
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        ...(options.shortest ? ["-shortest"] : []),
        "-movflags",
        "+faststart",
        outputName,
      ];
      exitCode = await ffmpeg.exec(replaceArgs);
    }

    if (exitCode !== 0) {
      throw new Error("Gagal menggabungkan video dan audio.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, videoIn);
    await safeDeleteFile(ffmpeg, audioIn);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export type WatermarkPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export async function applyWatermarkOrCleanMetadata(
  videoFile: File,
  options: {
    watermarkFile?: File | null;
    position: WatermarkPosition;
    scalePercent: number;
    opacityPercent: number;
    stripMetadata: boolean;
  },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const videoIn = `wm-v-${uid}.${getFileExtension(videoFile.name)}`;
  const wmIn = options.watermarkFile
    ? `wm-img-${uid}.${getFileExtension(options.watermarkFile.name, "png")}`
    : null;
  const outputName = `wm-out-${uid}.mp4`;

  const posMap: Record<WatermarkPosition, string> = {
    "top-left": "16:16",
    "top-right": "W-w-16:16",
    "bottom-left": "16:H-h-16",
    "bottom-right": "W-w-16:H-h-16",
  };

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(videoIn, await fetchFile(videoFile));

    const args: string[] = ["-i", videoIn];

    if (options.watermarkFile && wmIn) {
      await ffmpeg.writeFile(wmIn, await fetchFile(options.watermarkFile));
      const scaleRatio = Math.min(0.4, Math.max(0.05, options.scalePercent / 100)).toFixed(2);
      const alpha = Math.min(1, Math.max(0.1, options.opacityPercent / 100)).toFixed(2);
      const overlayPos = posMap[options.position];

      args.push(
        "-i",
        wmIn,
        "-filter_complex",
        `[1:v][0:v]scale2ref=w=iw*${scaleRatio}:h=-1[wm][base];[wm]format=rgba,colorchannelmixer=aa=${alpha}[wm_a];[base][wm_a]overlay=${overlayPos},scale=trunc(iw/2)*2:trunc(ih/2)*2[vout]`,
        "-map",
        "[vout]",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-c:a",
        "copy"
      );
    } else {
      args.push("-c", "copy");
    }

    if (options.stripMetadata) {
      args.push("-map_metadata", "-1");
    }

    args.push("-movflags", "+faststart", outputName);

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error("Gagal memproses watermark atau metadata.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, videoIn);
    if (wmIn) await safeDeleteFile(ffmpeg, wmIn);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function createSplitScreenVideo(
  videoA: File,
  videoB: File,
  options: { layout: "hstack" | "vstack"; audioSource: "a" | "b" | "both" },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inA = `split-a-${uid}.${getFileExtension(videoA.name)}`;
  const inB = `split-b-${uid}.${getFileExtension(videoB.name)}`;
  const outputName = `split-out-${uid}.mp4`;

  const w = options.layout === "hstack" ? 640 : 720;
  const h = options.layout === "hstack" ? 720 : 640;
  const stackFilter = options.layout === "hstack" ? "hstack=inputs=2" : "vstack=inputs=2";
  const normFilter = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p`;
  const videoGraph = `[0:v]${normFilter}[v0];[1:v]${normFilter}[v1];[v0][v1]${stackFilter}[vout]`;

  try {
    onProgress?.(5);
    await Promise.all([
      ffmpeg.writeFile(inA, await fetchFile(videoA)),
      ffmpeg.writeFile(inB, await fetchFile(videoB)),
    ]);

    let exitCode = 1;
    if (options.audioSource === "both") {
      exitCode = await ffmpeg.exec([
        "-i",
        inA,
        "-i",
        inB,
        "-filter_complex",
        `${videoGraph};[0:a][1:a]amix=inputs=2:duration=shortest[aout]`,
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "24",
        "-c:a",
        "aac",
        "-shortest",
        "-movflags",
        "+faststart",
        outputName,
      ]);
    }

    if (exitCode !== 0) {
      const audioMap = options.audioSource === "b" ? "1:a?" : "0:a?";
      exitCode = await ffmpeg.exec([
        "-i",
        inA,
        "-i",
        inB,
        "-filter_complex",
        videoGraph,
        "-map",
        "[vout]",
        "-map",
        audioMap,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "24",
        "-c:a",
        "aac",
        "-shortest",
        "-movflags",
        "+faststart",
        outputName,
      ]);
    }

    if (exitCode !== 0) {
      throw new Error("Gagal membuat kolase split-screen.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, inA);
    await safeDeleteFile(ffmpeg, inB);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function burnSubtitlesToVideo(
  videoFile: File,
  srtContent: string,
  options: { alignment: 2 | 5; fontSize: "small" | "medium" | "large" },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const videoIn = `sub-v-${uid}.${getFileExtension(videoFile.name)}`;
  const srtIn = `sub-${uid}.srt`;
  const outputName = `sub-out-${uid}.mp4`;

  const sizeMap: Record<"small" | "medium" | "large", number> = {
    small: 18,
    medium: 24,
    large: 32,
  };
  const fontSizePx = sizeMap[options.fontSize];

  try {
    onProgress?.(5);
    try {
      await ffmpeg.createDir("/fonts");
    } catch {
      // Directory already exists
    }

    await Promise.all([
      ffmpeg.writeFile("/fonts/default.ttf", await fetchFile("/fonts/NotoSans-Regular.ttf")),
      ffmpeg.writeFile(videoIn, await fetchFile(videoFile)),
      ffmpeg.writeFile(srtIn, new TextEncoder().encode(srtContent)),
    ]);

    const subFilter = `subtitles=${srtIn}:fontsdir=/fonts:force_style='FontName=Noto Sans,FontSize=${fontSizePx},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Alignment=${options.alignment}'`;

    const exitCode = await ffmpeg.exec([
      "-i",
      videoIn,
      "-vf",
      `${subFilter},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "copy",
      "-movflags",
      "+faststart",
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error("Gagal menempelkan subtitle (hardsub) ke video.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, videoIn);
    await safeDeleteFile(ffmpeg, srtIn);
    await safeDeleteFile(ffmpeg, outputName);
    await safeDeleteFile(ffmpeg, "/fonts/default.ttf");
  }
}

export async function audioToWaveformVideo(
  audioFile: File,
  options: {
    aspect: "16:9" | "9:16";
    mode: "line" | "point" | "cline";
    color: "#E11D48" | "#FFFFFF" | "#38BDF8";
  },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const audioIn = `wave-a-${uid}.${getFileExtension(audioFile.name, "mp3")}`;
  const outputName = `wave-out-${uid}.mp4`;

  const w = options.aspect === "16:9" ? 1280 : 720;
  const h = options.aspect === "16:9" ? 720 : 1280;
  const waveH = options.aspect === "16:9" ? 320 : 360;
  const hexColor = options.color.replace("#", "0x");

  try {
    onProgress?.(5);
    await ffmpeg.writeFile(audioIn, await fetchFile(audioFile));

    const filterComplex = `color=c=0x09090B:s=${w}x${h}:r=30[bg];[0:a]showwaves=s=${w}x${waveH}:mode=${options.mode}:colors=${hexColor}:rate=30[sw];[bg][sw]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p[vout]`;

    const exitCode = await ffmpeg.exec([
      "-i",
      audioIn,
      "-filter_complex",
      filterComplex,
      "-map",
      "[vout]",
      "-map",
      "0:a",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      outputName,
    ]);

    if (exitCode !== 0) {
      throw new Error("Gagal membuat video waveform dari audio.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await safeDeleteFile(ffmpeg, audioIn);
    await safeDeleteFile(ffmpeg, outputName);
  }
}

export async function mergeVideoClips(
  files: File[],
  options: { aspect: "16:9" | "9:16" },
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (files.length < 2 || files.length > 5) {
    throw new Error("Pilih 2 hingga 5 berkas video untuk digabungkan.");
  }

  const ffmpeg = await getFFmpeg(onProgress);
  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const inputNames = files.map(
    (f, idx) => `merge-${idx}-${uid}.${getFileExtension(f.name)}`
  );
  const outputName = `merge-out-${uid}.mp4`;

  const w = options.aspect === "16:9" ? 1280 : 720;
  const h = options.aspect === "16:9" ? 720 : 1280;

  try {
    onProgress?.(5);
    await Promise.all(
      files.map(async (f, idx) => {
        await ffmpeg.writeFile(inputNames[idx], await fetchFile(f));
      })
    );

    const inputArgs = inputNames.flatMap((name) => ["-i", name]);

    // Try normalizing video + audio streams
    const vNorms = files.map(
      (_, i) =>
        `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x09090B,setsar=1,fps=30,format=yuv420p[v${i}]`
    );
    const aNorms = files.map(
      (_, i) =>
        `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
    );
    const avPairs = files.map((_, i) => `[v${i}][a${i}]`).join("");
    const avGraph = `${vNorms.join(";")};${aNorms.join(";")};${avPairs}concat=n=${files.length}:v=1:a=1[vout][aout]`;

    let exitCode = await ffmpeg.exec([
      ...inputArgs,
      "-filter_complex",
      avGraph,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outputName,
    ]);

    // Fallback to video-only concat if any clip has no audio stream
    if (exitCode !== 0) {
      const vPairs = files.map((_, i) => `[v${i}]`).join("");
      const vGraph = `${vNorms.join(";")};${vPairs}concat=n=${files.length}:v=1:a=0[vout]`;
      exitCode = await ffmpeg.exec([
        ...inputArgs,
        "-filter_complex",
        vGraph,
        "-map",
        "[vout]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-movflags",
        "+faststart",
        outputName,
      ]);
    }

    if (exitCode !== 0) {
      throw new Error("Gagal menggabungkan klip video.");
    }

    onProgress?.(100);
    return await readOutputBlob(ffmpeg, outputName, "video/mp4");
  } finally {
    await Promise.all(inputNames.map((name) => safeDeleteFile(ffmpeg, name)));
    await safeDeleteFile(ffmpeg, outputName);
  }
}
