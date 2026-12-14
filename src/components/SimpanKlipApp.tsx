"use client";

import {
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Cpu,
  Download,
  Film,
  History,
  Image as ImageIcon,
  Loader2,
  Minimize2,
  Music,
  Scissors,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { detectPlatform } from "@/lib/platforms";
import type { InspectedMedia } from "@/lib/mediaExtractor";
import type { ThumbnailVariant } from "@/app/api/thumbnail/route";
import {
  captureVideoFrameAsPng,
  compressVideoWithFFmpeg,
  extractAudioWithFFmpeg,
  trimAndCropVideoWithFFmpeg,
  videoToGifWithFFmpeg,
} from "@/lib/ffmpegClient";
import {
  FileDropzone,
  formatFileSize,
  OutputDownloadCard,
  ProgressBar,
  triggerBlobDownload,
} from "./MediaPrimitives";

type TabId =
  | "download"
  | "thumbnail"
  | "audio"
  | "trim"
  | "compress"
  | "gif";

interface HistoryItem {
  id: string;
  tool: string;
  title: string;
  url: string;
  platform: string;
  timestamp: string;
}

interface ThumbnailApiResponse {
  url: string;
  platform: { id: string; name: string };
  title: string;
  description: string;
  author: string;
  hashtags: string[];
  thumbnails: ThumbnailVariant[];
  error?: string;
}

const HISTORY_STORAGE_KEY = "simpanklip_history_v1";

const TABS: Array<{
  id: TabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "download", label: "Unduh Video & Audio", icon: Download },
  { id: "thumbnail", label: "Ambil Thumbnail HD", icon: ImageIcon },
  { id: "audio", label: "Ekstrak & Konversi Audio", icon: Music },
  { id: "trim", label: "Potong & Rasio Klip", icon: Scissors },
  { id: "compress", label: "Kompres Video", icon: Minimize2 },
  { id: "gif", label: "Video ke GIF & Frame", icon: Film },
];

export default function SimpanKlipApp() {
  const [activeTab, setActiveTab] = useState<TabId>("download");
  const [engineMode, setEngineMode] = useState<"local" | "web">("web");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Tab 1: Unduh Video & Audio
  const [dlUrl, setDlUrl] = useState("");
  const [dlLoading, setDlLoading] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlResult, setDlResult] = useState<InspectedMedia | null>(null);

  // Tab 2: Ambil Thumbnail HD
  const [thumbUrl, setThumbUrl] = useState("");
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);
  const [thumbResult, setThumbResult] = useState<ThumbnailApiResponse | null>(null);

  // Tab 3: Ekstrak & Konversi Audio
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioFormat, setAudioFormat] = useState<"mp3" | "wav">("mp3");
  const [audioBitrate, setAudioBitrate] = useState<"128k" | "192k" | "320k">("192k");
  const [audioProcessing, setAudioProcessing] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioOutput, setAudioOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 4: Potong & Rasio Klip
  const [trimFile, setTrimFile] = useState<File | null>(null);
  const [trimPreviewUrl, setTrimPreviewUrl] = useState<string | null>(null);
  const [trimDuration, setTrimDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(10);
  const [trimAspect, setTrimAspect] = useState<"original" | "9:16" | "1:1">("original");
  const [trimProcessing, setTrimProcessing] = useState(false);
  const [trimProgress, setTrimProgress] = useState(0);
  const [trimError, setTrimError] = useState<string | null>(null);
  const [trimOutput, setTrimOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );
  const trimVideoRef = useRef<HTMLVideoElement>(null);

  // Tab 5: Kompres Video
  const [compFile, setCompFile] = useState<File | null>(null);
  const [compPreset, setCompPreset] = useState<"light" | "balanced" | "high">("balanced");
  const [compProcessing, setCompProcessing] = useState(false);
  const [compProgress, setCompProgress] = useState(0);
  const [compError, setCompError] = useState<string | null>(null);
  const [compOutput, setCompOutput] = useState<{ blob: Blob; name: string } | null>(null);

  // Tab 6: Video ke GIF & Frame
  const [gifFile, setGifFile] = useState<File | null>(null);
  const [gifPreviewUrl, setGifPreviewUrl] = useState<string | null>(null);
  const [gifDuration, setGifDuration] = useState(0);
  const [gifStart, setGifStart] = useState(0);
  const [gifEnd, setGifEnd] = useState(4);
  const [gifFps, setGifFps] = useState<10 | 15>(10);
  const [gifProcessing, setGifProcessing] = useState(false);
  const [gifProgress, setGifProgress] = useState(0);
  const [gifError, setGifError] = useState<string | null>(null);
  const [gifOutput, setGifOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );
  const [frameOutput, setFrameOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );
  const gifVideoRef = useRef<HTMLVideoElement>(null);

  // Check backend engine mode & load history
  useEffect(() => {
    fetch("/api/inspect")
      .then((res) => res.json())
      .then((data: { mode?: "local" | "web" }) => {
        if (data.mode === "local" || data.mode === "web") {
          setEngineMode(data.mode);
        }
      })
      .catch(() => {
        setEngineMode("web");
      });

    try {
      const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as HistoryItem[];
        if (Array.isArray(parsed)) setHistory(parsed.slice(0, 15));
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const dlPlatform = useMemo(() => detectPlatform(dlUrl), [dlUrl]);
  const thumbPlatform = useMemo(() => detectPlatform(thumbUrl), [thumbUrl]);

  function pushHistory(item: Omit<HistoryItem, "id" | "timestamp">) {
    const entry: HistoryItem = {
      ...item,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    };
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 15);
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  function clearHistory() {
    setHistory([]);
    try {
      localStorage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  async function copyText(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  async function pasteFromClipboard(setter: (val: string) => void) {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setter(text.trim());
    } catch {
      // Ignore clipboard permission denial
    }
  }

  // Handler Tab 1
  async function handleInspectUrl(e: React.FormEvent) {
    e.preventDefault();
    setDlError(null);
    setDlResult(null);
    setDlLoading(true);
    try {
      const res = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: dlUrl }),
      });
      const data = (await res.json()) as InspectedMedia & { error?: string };
      if (!res.ok) {
        setDlError(data.error || "Gagal memeriksa tautan.");
        return;
      }
      setDlResult(data);
      pushHistory({
        tool: "Unduh Media",
        title: data.title,
        url: data.url,
        platform: data.platform.name,
      });
    } catch {
      setDlError("Terjadi kesalahan jaringan saat memeriksa tautan.");
    } finally {
      setDlLoading(false);
    }
  }

  function buildDownloadHref(
    mediaUrl: string,
    filename: string,
    ext: string,
    source: string,
    quality: string
  ) {
    const params = new URLSearchParams({
      mediaUrl,
      filename,
      ext,
      source,
      quality,
    });
    return `/api/download?${params.toString()}`;
  }

  // Handler Tab 2
  async function handleFetchThumbnails(e: React.FormEvent) {
    e.preventDefault();
    setThumbError(null);
    setThumbResult(null);
    setThumbLoading(true);
    try {
      const res = await fetch("/api/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: thumbUrl }),
      });
      const data = (await res.json()) as ThumbnailApiResponse;
      if (!res.ok) {
        setThumbError(data.error || "Gagal mengambil thumbnail.");
        return;
      }
      setThumbResult(data);
      pushHistory({
        tool: "Thumbnail HD",
        title: data.title,
        url: data.url,
        platform: data.platform.name,
      });
    } catch {
      setThumbError("Terjadi kesalahan jaringan saat mengambil thumbnail.");
    } finally {
      setThumbLoading(false);
    }
  }

  // Handler Tab 3
  async function handleConvertAudio() {
    if (!audioFile) return;
    setAudioError(null);
    setAudioProcessing(true);
    setAudioProgress(0);
    if (audioOutput?.url) URL.revokeObjectURL(audioOutput.url);
    setAudioOutput(null);

    try {
      const blob = await extractAudioWithFFmpeg(
        audioFile,
        audioFormat,
        audioBitrate,
        setAudioProgress
      );
      const baseName = audioFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}.${audioFormat}`;
      const url = URL.createObjectURL(blob);
      setAudioOutput({ blob, url, name: outName });
      pushHistory({
        tool: "Ekstrak Audio",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
    } catch (err) {
      setAudioError(
        err instanceof Error ? err.message : "Gagal mengekstrak audio dari video."
      );
    } finally {
      setAudioProcessing(false);
    }
  }

  // Handler Tab 4
  function handleTrimFileSelect(file: File) {
    if (trimPreviewUrl) URL.revokeObjectURL(trimPreviewUrl);
    if (trimOutput?.url) URL.revokeObjectURL(trimOutput.url);
    setTrimFile(file);
    setTrimPreviewUrl(URL.createObjectURL(file));
    setTrimOutput(null);
    setTrimError(null);
    setTrimStart(0);
    setTrimEnd(10);
  }

  async function handleTrimAndCrop() {
    if (!trimFile) return;
    if (trimEnd <= trimStart) {
      setTrimError("Waktu selesai harus lebih besar dari waktu mulai.");
      return;
    }
    setTrimError(null);
    setTrimProcessing(true);
    setTrimProgress(0);
    if (trimOutput?.url) URL.revokeObjectURL(trimOutput.url);
    setTrimOutput(null);

    try {
      const blob = await trimAndCropVideoWithFFmpeg(
        trimFile,
        trimStart,
        trimEnd,
        trimAspect,
        setTrimProgress
      );
      const baseName = trimFile.name.replace(/\.[^.]+$/, "");
      const ratioTag = trimAspect === "original" ? "potong" : trimAspect.replace(":", "x");
      const outName = `${baseName}-${ratioTag}.mp4`;
      const url = URL.createObjectURL(blob);
      setTrimOutput({ blob, url, name: outName });
      pushHistory({
        tool: "Potong Klip",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
    } catch (err) {
      setTrimError(
        err instanceof Error ? err.message : "Gagal memotong dan mengubah rasio video."
      );
    } finally {
      setTrimProcessing(false);
    }
  }

  // Handler Tab 5
  async function handleCompressVideo() {
    if (!compFile) return;
    setCompError(null);
    setCompProcessing(true);
    setCompProgress(0);
    setCompOutput(null);

    try {
      const blob = await compressVideoWithFFmpeg(compFile, compPreset, setCompProgress);
      const baseName = compFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}-kompres-${compPreset}.mp4`;
      setCompOutput({ blob, name: outName });
      pushHistory({
        tool: "Kompres Video",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
    } catch (err) {
      setCompError(
        err instanceof Error ? err.message : "Gagal mengompres video."
      );
    } finally {
      setCompProcessing(false);
    }
  }

  // Handler Tab 6
  function handleGifFileSelect(file: File) {
    if (gifPreviewUrl) URL.revokeObjectURL(gifPreviewUrl);
    if (gifOutput?.url) URL.revokeObjectURL(gifOutput.url);
    if (frameOutput?.url) URL.revokeObjectURL(frameOutput.url);
    setGifFile(file);
    setGifPreviewUrl(URL.createObjectURL(file));
    setGifOutput(null);
    setFrameOutput(null);
    setGifError(null);
    setGifStart(0);
    setGifEnd(4);
  }

  async function handleExportGif() {
    if (!gifFile) return;
    if (gifEnd <= gifStart) {
      setGifError("Waktu selesai harus lebih besar dari waktu mulai.");
      return;
    }
    setGifError(null);
    setGifProcessing(true);
    setGifProgress(0);
    if (gifOutput?.url) URL.revokeObjectURL(gifOutput.url);
    setGifOutput(null);

    try {
      const blob = await videoToGifWithFFmpeg(
        gifFile,
        gifStart,
        gifEnd,
        gifFps,
        setGifProgress
      );
      const baseName = gifFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}.gif`;
      setGifOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Video ke GIF",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
    } catch (err) {
      setGifError(err instanceof Error ? err.message : "Gagal membuat animasi GIF.");
    } finally {
      setGifProcessing(false);
    }
  }

  async function handleCaptureFrame() {
    if (!gifVideoRef.current || !gifFile) return;
    setGifError(null);
    if (frameOutput?.url) URL.revokeObjectURL(frameOutput.url);

    try {
      const blob = await captureVideoFrameAsPng(gifVideoRef.current);
      const baseName = gifFile.name.replace(/\.[^.]+$/, "");
      const sec = Math.round(gifVideoRef.current.currentTime);
      const outName = `${baseName}-frame-${sec}s.png`;
      setFrameOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Frame HD",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
    } catch (err) {
      setGifError(err instanceof Error ? err.message : "Gagal menangkap frame video.");
    }
  }

  const savedBytes =
    compFile && compOutput ? Math.max(0, compFile.size - compOutput.blob.size) : 0;
  const savedPercent =
    compFile && compOutput && compFile.size > 0
      ? Math.round((savedBytes / compFile.size) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E11D48] text-white shadow-sm">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <span className="text-base font-semibold tracking-tight text-zinc-50">
                SimpanKlip
              </span>
              <span className="ml-2 hidden text-xs text-zinc-500 sm:inline">
                Toolkit Media & Video
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300"
              title={
                engineMode === "local"
                  ? "Ekstraksi lokal menggunakan biner yt-dlp"
                  : "Ekstraksi menggunakan fallback web API & OpenGraph"
              }
            >
              <Cpu className="h-3.5 w-3.5 text-[#E11D48]" />
              {engineMode === "local" ? "Mode Lokal" : "Mode Web"}
            </span>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
            >
              <History className="h-3.5 w-3.5" />
              <span>Riwayat</span>
              {history.length > 0 && (
                <span className="rounded-full bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                  {history.length}
                </span>
              )}
            </button>

            <a
              href="https://github.com/mrfdl"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white"
            >
              <User className="h-3.5 w-3.5 text-zinc-400" />
              <span>mrfdl</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {/* 6 Tool Tabs */}
        <nav
          aria-label="Alat SimpanKlip"
          className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition ${
                  active
                    ? "border-[#E11D48] bg-zinc-900 text-white shadow-sm"
                    : "border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#E11D48]" : "text-zinc-500"
                  }`}
                />
                <span className="line-clamp-2 leading-tight">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Panel */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 sm:p-6">
          {/* TAB 1: Unduh Video & Audio */}
          {activeTab === "download" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-base font-semibold text-zinc-100">
                    Unduh Video & Audio
                  </h1>
                  <p className="text-xs text-zinc-400">
                    YouTube, TikTok, Instagram, Facebook, X/Twitter, Pinterest, Reddit, CapCut, & Web Umum.
                  </p>
                </div>
                {dlUrl.trim() && (
                  <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-200">
                    Platform: {dlPlatform.name}
                  </span>
                )}
              </div>

              <form onSubmit={handleInspectUrl} className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <input
                    type="url"
                    value={dlUrl}
                    onChange={(e) => setDlUrl(e.target.value)}
                    placeholder="Tempel tautan video atau audio di sini (https://...)"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-3.5 pr-24 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => pasteFromClipboard(setDlUrl)}
                    className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Tempel
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={dlLoading || !dlUrl.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {dlLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Memeriksa...
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      Periksa Tautan
                    </>
                  )}
                </button>
              </form>

              {dlError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {dlError}
                </div>
              )}

              {dlResult && (
                <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                  <div className="flex flex-col gap-4 sm:flex-row">
                    {dlResult.thumbnail && (
                      <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 sm:w-52">
                        <img
                          src={dlResult.thumbnail}
                          alt={dlResult.title}
                          className="h-full w-full object-cover"
                        />
                        {dlResult.duration && (
                          <span className="absolute bottom-1.5 right-1.5 rounded bg-zinc-950/85 px-1.5 py-0.5 font-mono text-[11px] text-zinc-100">
                            {dlResult.duration}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-zinc-900 px-2 py-0.5 text-[11px] font-medium text-zinc-300 ring-1 ring-zinc-800">
                          {dlResult.platform.name}
                        </span>
                        <span className="rounded-md bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-400 ring-1 ring-zinc-800">
                          {dlResult.engineMode === "local-ytdlp"
                            ? "yt-dlp Lokal"
                            : "Resolver Web"}
                        </span>
                      </div>
                      <h2 className="line-clamp-2 text-sm font-semibold text-zinc-100">
                        {dlResult.title}
                      </h2>
                      <p className="text-xs text-zinc-400">Kreator: {dlResult.author}</p>
                    </div>
                  </div>

                  {dlResult.options.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {dlResult.options.map((opt) => (
                        <a
                          key={opt.id}
                          href={buildDownloadHref(
                            opt.mediaUrl,
                            dlResult.title,
                            opt.ext,
                            opt.source,
                            opt.quality
                          )}
                          className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs font-medium text-zinc-100 transition hover:border-[#E11D48] hover:bg-zinc-800/80"
                        >
                          <span className="flex items-center gap-2">
                            {opt.type === "audio" ? (
                              <Music className="h-3.5 w-3.5 text-[#E11D48]" />
                            ) : (
                              <Download className="h-3.5 w-3.5 text-[#E11D48]" />
                            )}
                            {opt.label}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            {opt.sizeText ?? opt.ext.toUpperCase()}
                          </span>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-xs text-zinc-400">
                      Metadata ditemukan, namun tautan unduhan langsung belum tersedia dari resolver web. Jalankan dengan <code className="text-zinc-200">yt-dlp</code> terpasang di sistem untuk mengunduh video/audio multi-resolusi.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Ambil Thumbnail HD */}
          {activeTab === "thumbnail" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-base font-semibold text-zinc-100">
                    Ambil Thumbnail HD
                  </h1>
                  <p className="text-xs text-zinc-400">
                    Ekstrak sampul video YouTube (Max HD, SD, HQ) atau gambar OpenGraph platform lain.
                  </p>
                </div>
                {thumbUrl.trim() && (
                  <span className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-zinc-200">
                    Platform: {thumbPlatform.name}
                  </span>
                )}
              </div>

              <form onSubmit={handleFetchThumbnails} className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <input
                    type="url"
                    value={thumbUrl}
                    onChange={(e) => setThumbUrl(e.target.value)}
                    placeholder="Tempel tautan video atau postingan..."
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-3.5 pr-24 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#E11D48] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => pasteFromClipboard(setThumbUrl)}
                    className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Tempel
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={thumbLoading || !thumbUrl.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {thumbLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Mengambil...
                    </>
                  ) : (
                    <>
                      <ImageIcon className="h-4 w-4" />
                      Ambil Sampul
                    </>
                  )}
                </button>
              </form>

              {thumbError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {thumbError}
                </div>
              )}

              {thumbResult && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <h2 className="text-sm font-semibold text-zinc-100">
                        {thumbResult.title}
                      </h2>
                      {thumbResult.description && (
                        <p className="line-clamp-2 text-xs text-zinc-400">
                          {thumbResult.description}
                        </p>
                      )}
                      {thumbResult.hashtags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {thumbResult.hashtags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px] text-zinc-300"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const text = [
                          thumbResult.title,
                          thumbResult.description,
                          thumbResult.hashtags.join(" "),
                        ]
                          .filter(Boolean)
                          .join("\n\n");
                        copyText(text, "thumb-meta");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
                    >
                      {copiedId === "thumb-meta" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Salin Judul & Deskripsi
                        </>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {thumbResult.thumbnails.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950"
                      >
                        <div className="relative aspect-video bg-zinc-900">
                          {item.available ? (
                            <img
                              src={item.url}
                              alt={`${thumbResult.title} - ${item.label}`}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                              Resolusi ini tidak tersedia (HTTP {item.status || "Err"})
                            </div>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 p-3">
                          <div>
                            <p className="text-xs font-semibold text-zinc-100">
                              {item.label}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {item.resolution} · {item.ext.toUpperCase()}
                            </p>
                          </div>
                          {item.available && (
                            <a
                              href={buildDownloadHref(
                                item.url,
                                `${thumbResult.title}-${item.label}`,
                                item.ext,
                                "direct",
                                item.resolution
                              )}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Unduh {item.ext.toUpperCase()}
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Ekstrak & Konversi Audio */}
          {activeTab === "audio" && (
            <div className="space-y-5">
              <div>
                <h1 className="text-base font-semibold text-zinc-100">
                  Ekstrak & Konversi Audio
                </h1>
                <p className="text-xs text-zinc-400">
                  Ubah berkas video lokal menjadi audio MP3 atau WAV langsung di browser.
                </p>
              </div>

              <FileDropzone
                file={audioFile}
                onFileSelect={(f) => {
                  setAudioFile(f);
                  setAudioOutput(null);
                  setAudioError(null);
                }}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Format Audio</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(["mp3", "wav"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setAudioFormat(fmt)}
                        className={`rounded-lg border py-2 text-xs font-semibold uppercase transition ${
                          audioFormat === fmt
                            ? "border-[#E11D48] bg-zinc-950 text-white"
                            : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        .{fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">
                    Bitrate {audioFormat === "wav" ? "(PCM Lossless)" : "MP3"}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(["128k", "192k", "320k"] as const).map((br) => (
                      <button
                        key={br}
                        type="button"
                        disabled={audioFormat === "wav"}
                        onClick={() => setAudioBitrate(br)}
                        className={`rounded-lg border py-2 text-xs font-semibold transition disabled:opacity-40 ${
                          audioBitrate === br
                            ? "border-[#E11D48] bg-zinc-950 text-white"
                            : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {br}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={!audioFile || audioProcessing}
                onClick={handleConvertAudio}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {audioProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Memproses Audio...
                  </>
                ) : (
                  <>
                    <Music className="h-4 w-4" />
                    Ekstrak Audio
                  </>
                )}
              </button>

              {audioProcessing && (
                <ProgressBar progress={audioProgress} label="Mengonversi audio di browser..." />
              )}

              {audioError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {audioError}
                </div>
              )}

              {audioOutput && (
                <div className="space-y-3">
                  <audio controls src={audioOutput.url} className="w-full" />
                  <OutputDownloadCard
                    title={audioOutput.name}
                    subtitle={`Ukuran hasil: ${formatFileSize(audioOutput.blob.size)}`}
                    onDownload={() => triggerBlobDownload(audioOutput.blob, audioOutput.name)}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Potong & Rasio Klip */}
          {activeTab === "trim" && (
            <div className="space-y-5">
              <div>
                <h1 className="text-base font-semibold text-zinc-100">
                  Potong & Rasio Klip
                </h1>
                <p className="text-xs text-zinc-400">
                  Atur waktu mulai/selesai dan ubah rasio aspek (Asli, 9:16 Vertikal, atau 1:1 Persegi).
                </p>
              </div>

              <FileDropzone file={trimFile} onFileSelect={handleTrimFileSelect} />

              {trimPreviewUrl && (
                <div className="space-y-4">
                  <video
                    ref={trimVideoRef}
                    src={trimPreviewUrl}
                    controls
                    onLoadedMetadata={(e) => {
                      const dur = Math.floor(e.currentTarget.duration || 0);
                      setTrimDuration(dur);
                      if (dur > 0) setTrimEnd(Math.min(dur, 15));
                    }}
                    className="max-h-80 w-full rounded-xl border border-zinc-800 bg-black"
                  />

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <label className="font-medium text-zinc-300">Mulai (detik)</label>
                        <button
                          type="button"
                          onClick={() => {
                            if (trimVideoRef.current) {
                              setTrimStart(Math.floor(trimVideoRef.current.currentTime));
                            }
                          }}
                          className="text-[11px] text-rose-400 hover:underline"
                        >
                          Pakai detik saat ini
                        </button>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, trimDuration)}
                        step={0.5}
                        value={trimStart}
                        onChange={(e) => setTrimStart(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-[#E11D48] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <label className="font-medium text-zinc-300">Selesai (detik)</label>
                        <button
                          type="button"
                          onClick={() => {
                            if (trimVideoRef.current) {
                              setTrimEnd(Math.ceil(trimVideoRef.current.currentTime));
                            }
                          }}
                          className="text-[11px] text-rose-400 hover:underline"
                        >
                          Pakai detik saat ini
                        </button>
                      </div>
                      <input
                        type="number"
                        min={0.5}
                        max={Math.max(1, trimDuration || 3600)}
                        step={0.5}
                        value={trimEnd}
                        onChange={(e) => setTrimEnd(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-[#E11D48] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Rasio Aspek</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: "original", label: "Asli" },
                            { id: "9:16", label: "9:16" },
                            { id: "1:1", label: "1:1" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setTrimAspect(opt.id)}
                            className={`rounded-lg border py-2 text-xs font-semibold transition ${
                              trimAspect === opt.id
                                ? "border-[#E11D48] bg-zinc-950 text-white"
                                : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={trimProcessing}
                    onClick={handleTrimAndCrop}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50 sm:w-auto"
                  >
                    {trimProcessing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Memproses Klip...
                      </>
                    ) : (
                      <>
                        <Scissors className="h-4 w-4" />
                        Ekspor Klip MP4
                      </>
                    )}
                  </button>
                </div>
              )}

              {trimProcessing && (
                <ProgressBar progress={trimProgress} label="Memotong & menyesuaikan rasio klip..." />
              )}

              {trimError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {trimError}
                </div>
              )}

              {trimOutput && (
                <div className="space-y-3">
                  <video
                    controls
                    src={trimOutput.url}
                    className="max-h-72 w-full rounded-xl border border-zinc-800 bg-black"
                  />
                  <OutputDownloadCard
                    title={trimOutput.name}
                    subtitle={`Ukuran hasil: ${formatFileSize(trimOutput.blob.size)}`}
                    onDownload={() => triggerBlobDownload(trimOutput.blob, trimOutput.name)}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 5: Kompres Video */}
          {activeTab === "compress" && (
            <div className="space-y-5">
              <div>
                <h1 className="text-base font-semibold text-zinc-100">
                  Kompres Video
                </h1>
                <p className="text-xs text-zinc-400">
                  Perkecil ukuran berkas video untuk WhatsApp atau unggahan cepat langsung di browser.
                </p>
              </div>

              <FileDropzone
                file={compFile}
                onFileSelect={(f) => {
                  setCompFile(f);
                  setCompOutput(null);
                  setCompError(null);
                }}
              />

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    {
                      id: "light",
                      title: "Ringan WhatsApp",
                      desc: "~480p · Ukuran paling kecil",
                    },
                    {
                      id: "balanced",
                      title: "Seimbang",
                      desc: "~720p · Tajam & hemat kuota",
                    },
                    {
                      id: "high",
                      title: "Tinggi",
                      desc: "Resolusi asli · Kompresi halus",
                    },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setCompPreset(preset.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      compPreset === preset.id
                        ? "border-[#E11D48] bg-zinc-950 text-white"
                        : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    }`}
                  >
                    <p className="text-xs font-semibold">{preset.title}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">{preset.desc}</p>
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={!compFile || compProcessing}
                onClick={handleCompressVideo}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {compProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Mengompres...
                  </>
                ) : (
                  <>
                    <Minimize2 className="h-4 w-4" />
                    Kompres Sekarang
                  </>
                )}
              </button>

              {compProcessing && (
                <ProgressBar progress={compProgress} label="Mengompres video di browser..." />
              )}

              {compError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {compError}
                </div>
              )}

              {compFile && compOutput && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 text-center">
                    <div>
                      <p className="text-[11px] text-zinc-500">Sebelum</p>
                      <p className="text-sm font-semibold text-zinc-200">
                        {formatFileSize(compFile.size)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-zinc-500">Sesudah</p>
                      <p className="text-sm font-semibold text-zinc-100">
                        {formatFileSize(compOutput.blob.size)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-zinc-500">Penghematan</p>
                      <p className="text-sm font-semibold text-emerald-400">
                        {savedPercent}%
                      </p>
                    </div>
                  </div>
                  <OutputDownloadCard
                    title={compOutput.name}
                    subtitle={`Hemat ${formatFileSize(savedBytes)} (${savedPercent}%)`}
                    onDownload={() => triggerBlobDownload(compOutput.blob, compOutput.name)}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 6: Video ke GIF & Frame */}
          {activeTab === "gif" && (
            <div className="space-y-5">
              <div>
                <h1 className="text-base font-semibold text-zinc-100">
                  Video ke GIF & Frame
                </h1>
                <p className="text-xs text-zinc-400">
                  Ekspor potongan detik menjadi animasi GIF atau tangkap Frame HD (PNG) dari pemutar video.
                </p>
              </div>

              <FileDropzone file={gifFile} onFileSelect={handleGifFileSelect} />

              {gifPreviewUrl && (
                <div className="space-y-4">
                  <video
                    ref={gifVideoRef}
                    src={gifPreviewUrl}
                    controls
                    onLoadedMetadata={(e) => {
                      const dur = Math.floor(e.currentTarget.duration || 0);
                      setGifDuration(dur);
                      if (dur > 0) setGifEnd(Math.min(dur, 4));
                    }}
                    className="max-h-80 w-full rounded-xl border border-zinc-800 bg-black"
                  />

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Mulai (detik)</label>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, gifDuration)}
                        step={0.5}
                        value={gifStart}
                        onChange={(e) => setGifStart(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-[#E11D48] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Selesai (detik)</label>
                      <input
                        type="number"
                        min={0.5}
                        max={Math.max(1, gifDuration || 60)}
                        step={0.5}
                        value={gifEnd}
                        onChange={(e) => setGifEnd(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-[#E11D48] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-300">Frame Rate GIF</label>
                      <div className="grid grid-cols-2 gap-2">
                        {([10, 15] as const).map((fps) => (
                          <button
                            key={fps}
                            type="button"
                            onClick={() => setGifFps(fps)}
                            className={`rounded-lg border py-2 text-xs font-semibold transition ${
                              gifFps === fps
                                ? "border-[#E11D48] bg-zinc-950 text-white"
                                : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {fps} FPS
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={gifProcessing}
                      onClick={handleExportGif}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#E11D48] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                    >
                      {gifProcessing ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Membuat GIF...
                        </>
                      ) : (
                        <>
                          <Film className="h-4 w-4" />
                          Ekspor ke .GIF
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleCaptureFrame}
                      className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-sm font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800"
                    >
                      <Camera className="h-4 w-4 text-[#E11D48]" />
                      Tangkap Frame HD (.PNG)
                    </button>
                  </div>
                </div>
              )}

              {gifProcessing && (
                <ProgressBar progress={gifProgress} label="Mengonversi potongan video ke GIF..." />
              )}

              {gifError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                  {gifError}
                </div>
              )}

              {gifOutput && (
                <div className="space-y-3">
                  <img
                    src={gifOutput.url}
                    alt={gifOutput.name}
                    className="max-h-72 rounded-xl border border-zinc-800 bg-black"
                  />
                  <OutputDownloadCard
                    title={gifOutput.name}
                    subtitle={`Ukuran GIF: ${formatFileSize(gifOutput.blob.size)}`}
                    onDownload={() => triggerBlobDownload(gifOutput.blob, gifOutput.name)}
                  />
                </div>
              )}

              {frameOutput && (
                <div className="space-y-3">
                  <img
                    src={frameOutput.url}
                    alt={frameOutput.name}
                    className="max-h-72 rounded-xl border border-zinc-800 bg-black"
                  />
                  <OutputDownloadCard
                    title={frameOutput.name}
                    subtitle={`Frame HD PNG · ${formatFileSize(frameOutput.blob.size)}`}
                    onDownload={() => triggerBlobDownload(frameOutput.blob, frameOutput.name)}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Drawer Riwayat */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#E11D48]" />
                <h2 className="text-sm font-semibold text-zinc-100">
                  Riwayat Aktivitas ({history.length}/15)
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:border-rose-500/50 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus Riwayat
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                  aria-label="Tutup riwayat"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {history.length === 0 ? (
                <p className="py-12 text-center text-xs text-zinc-500">
                  Belum ada riwayat aktivitas tersimpan.
                </p>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3"
                  >
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>
                        {item.tool} · {item.platform}
                      </span>
                      <span>{item.timestamp}</span>
                    </div>
                    <p className="line-clamp-1 text-xs font-medium text-zinc-100">
                      {item.title}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-zinc-500">{item.url}</span>
                      <button
                        type="button"
                        onClick={() => copyText(item.url, item.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            Disalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Salin Tautan
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
