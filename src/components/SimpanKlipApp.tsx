"use client";

import JSZip from "jszip";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  AudioWaveform,
  Camera,
  Captions,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Columns2,
  Combine,
  Copy,
  Cpu,
  Download,
  FileArchive,
  FileText,
  Film,
  History,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Menu,
  Minimize2,
  Moon,
  Music,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sliders,
  Sun,
  Trash2,
  Upload,
  User,
  Video,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { detectPlatform, sanitizeFilename } from "@/lib/platforms";
import type { InspectedMedia } from "@/lib/mediaExtractor";
import type { ThumbnailVariant } from "@/app/api/thumbnail/route";
import {
  applyWatermarkOrCleanMetadata,
  audioToWaveformVideo,
  burnSubtitlesToVideo,
  captureVideoFrameAsPng,
  ClipSpeed,
  compressVideoWithFFmpeg,
  createSplitScreenVideo,
  extractAudioWithFFmpeg,
  mergeVideoClips,
  muxVideoAudio,
  trimAndCropVideoWithFFmpeg,
  videoToGifWithFFmpeg,
  WatermarkPosition,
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
  | "transcript"
  | "audio"
  | "trim"
  | "compress"
  | "gif"
  | "mux"
  | "watermark"
  | "split"
  | "burn"
  | "waveform"
  | "merge";

type BatchFormat = "1080p" | "720p" | "mp3";
type BatchStatus = "waiting" | "inspecting" | "ready" | "error";

interface BatchItem {
  id: string;
  url: string;
  status: BatchStatus;
  title?: string;
  thumbnail?: string | null;
  platformName?: string;
  duration?: string | null;
  ext?: string;
  downloadHref?: string;
  error?: string;
}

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

interface TranscriptApiResponse {
  url: string;
  platform: { id: string; name: string };
  title: string;
  language: string;
  cleanText: string;
  srtText: string;
  error?: string;
}

interface ToastMessage {
  id: string;
  type: "success" | "error";
  text: string;
}

interface ToolNavItem {
  id: TabId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}

const HISTORY_STORAGE_KEY = "simpanklip_history_v1";

const ACQUISITION_TOOLS: ToolNavItem[] = [
  {
    id: "download",
    label: "Unduh Media",
    desc: "Ekstrak video MP4 dan audio MP3 dari satu tautan atau antrean batch hingga 10 URL.",
    icon: Download,
  },
  {
    id: "thumbnail",
    label: "Thumbnail HD",
    desc: "Ambil resolusi sampul maksimal beserta judul, deskripsi, dan tagar halaman.",
    icon: ImageIcon,
  },
  {
    id: "transcript",
    label: "Transkrip & Subtitle",
    desc: "Ekstrak takarir otomatis maupun manual menjadi paragraf bersih atau berkas SRT.",
    icon: FileText,
  },
];

const STUDIO_TOOLS: ToolNavItem[] = [
  {
    id: "audio",
    label: "Ekstrak Audio",
    desc: "Konversi berkas video lokal menjadi audio MP3 atau WAV tanpa unggah ke server.",
    icon: Music,
  },
  {
    id: "trim",
    label: "Potong & Rasio 9:16",
    desc: "Pangkas durasi, atur rasio 9:16 dengan Safe Zone, kecepatan, dan bisukan audio.",
    icon: Scissors,
  },
  {
    id: "compress",
    label: "Kompres Video",
    desc: "Perkecil ukuran video lokal dengan preset WhatsApp, seimbang, atau kualitas tinggi.",
    icon: Minimize2,
  },
  {
    id: "gif",
    label: "GIF & Tangkap Frame",
    desc: "Ekspor rentang detik video menjadi animasi GIF atau tangkapan layar PNG HD.",
    icon: Film,
  },
  {
    id: "mux",
    label: "Ganti & Gabung Audio",
    desc: "Campur atau ganti trek audio video lokal dengan pengaturan volume terpisah.",
    icon: Sliders,
  },
  {
    id: "watermark",
    label: "Watermark & Bersih Metadata",
    desc: "Tempel logo PNG/WebP transparan dan hapus jejak metadata EXIF perangkat.",
    icon: ShieldCheck,
  },
  {
    id: "split",
    label: "Kolase Split-Screen",
    desc: "Gabungkan dua video berdampingan (hstack) atau atas-bawah 9:16 (vstack).",
    icon: Columns2,
  },
  {
    id: "burn",
    label: "Burn-in Subtitle",
    desc: "Tempelkan takarir .srt secara permanen (hardsub) ke dalam berkas video .mp4.",
    icon: Captions,
  },
  {
    id: "waveform",
    label: "Audio ke Waveform",
    desc: "Ubah berkas audio menjadi video .mp4 beranimasi gelombang suara (showwaves).",
    icon: AudioWaveform,
  },
  {
    id: "merge",
    label: "Gabung Beberapa Klip",
    desc: "Satukan 2 hingga 5 klip video dengan normalisasi resolusi dan audio otomatis.",
    icon: Combine,
  },
];

const ALL_TOOLS = [...ACQUISITION_TOOLS, ...STUDIO_TOOLS];

export default function SimpanKlipApp() {
  const [activeTab, setActiveTab] = useState<TabId>("download");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [engineMode, setEngineMode] = useState<"local" | "web">("web");
  const [isVercelEnv, setIsVercelEnv] = useState(false);
  const [ytdlpVersion, setYtdlpVersion] = useState<string | null>(null);
  const [updatingEngine, setUpdatingEngine] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Tab 1: Unduh Media
  const [dlMode, setDlMode] = useState<"single" | "batch">("single");
  const [dlUrl, setDlUrl] = useState("");
  const [dlLoading, setDlLoading] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlResult, setDlResult] = useState<InspectedMedia | null>(null);

  const [batchInput, setBatchInput] = useState("");
  const [batchFormat, setBatchFormat] = useState<BatchFormat>("720p");
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchZipping, setBatchZipping] = useState(false);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  // Tab 2: Thumbnail HD
  const [thumbUrl, setThumbUrl] = useState("");
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);
  const [thumbResult, setThumbResult] = useState<ThumbnailApiResponse | null>(null);

  // Tab 3: Transkrip & Subtitle
  const [subUrl, setSubUrl] = useState("");
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [subView, setSubView] = useState<"clean" | "srt">("clean");
  const [subResult, setSubResult] = useState<TranscriptApiResponse | null>(null);

  // Tab 4: Ekstrak Audio
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioFormat, setAudioFormat] = useState<"mp3" | "wav">("mp3");
  const [audioBitrate, setAudioBitrate] = useState<"128k" | "192k" | "320k">("192k");
  const [audioProcessing, setAudioProcessing] = useState(false);
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioOutput, setAudioOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 5: Potong & Rasio 9:16
  const [trimFile, setTrimFile] = useState<File | null>(null);
  const [trimPreviewUrl, setTrimPreviewUrl] = useState<string | null>(null);
  const [trimDuration, setTrimDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(10);
  const [trimAspect, setTrimAspect] = useState<"original" | "9:16" | "1:1">("original");
  const [showSafeZone, setShowSafeZone] = useState(true);
  const [trimSpeed, setTrimSpeed] = useState<ClipSpeed>(1);
  const [trimMute, setTrimMute] = useState(false);
  const [trimProcessing, setTrimProcessing] = useState(false);
  const [trimProgress, setTrimProgress] = useState(0);
  const [trimError, setTrimError] = useState<string | null>(null);
  const [trimOutput, setTrimOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );
  const trimVideoRef = useRef<HTMLVideoElement>(null);

  // Tab 6: Kompres Video
  const [compFile, setCompFile] = useState<File | null>(null);
  const [compPreset, setCompPreset] = useState<"light" | "balanced" | "high">("balanced");
  const [compProcessing, setCompProcessing] = useState(false);
  const [compProgress, setCompProgress] = useState(0);
  const [compError, setCompError] = useState<string | null>(null);
  const [compOutput, setCompOutput] = useState<{ blob: Blob; name: string } | null>(null);

  // Tab 7: GIF & Frame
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

  // Tab 8: Ganti & Gabung Audio (mux)
  const [muxVideoFile, setMuxVideoFile] = useState<File | null>(null);
  const [muxAudioFile, setMuxAudioFile] = useState<File | null>(null);
  const [muxVideoVol, setMuxVideoVol] = useState(100);
  const [muxAudioVol, setMuxAudioVol] = useState(100);
  const [muxShortest, setMuxShortest] = useState(true);
  const [muxProcessing, setMuxProcessing] = useState(false);
  const [muxProgress, setMuxProgress] = useState(0);
  const [muxError, setMuxError] = useState<string | null>(null);
  const [muxOutput, setMuxOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 9: Watermark & Bersih Metadata
  const [wmVideoFile, setWmVideoFile] = useState<File | null>(null);
  const [wmImageFile, setWmImageFile] = useState<File | null>(null);
  const [wmPosition, setWmPosition] = useState<WatermarkPosition>("bottom-right");
  const [wmScale, setWmScale] = useState(18);
  const [wmOpacity, setWmOpacity] = useState(80);
  const [wmStripMeta, setWmStripMeta] = useState(true);
  const [wmProcessing, setWmProcessing] = useState(false);
  const [wmProgress, setWmProgress] = useState(0);
  const [wmError, setWmError] = useState<string | null>(null);
  const [wmOutput, setWmOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 10: Kolase Split-Screen
  const [splitVideoA, setSplitVideoA] = useState<File | null>(null);
  const [splitVideoB, setSplitVideoB] = useState<File | null>(null);
  const [splitLayout, setSplitLayout] = useState<"hstack" | "vstack">("vstack");
  const [splitAudioSource, setSplitAudioSource] = useState<"a" | "b" | "both">("a");
  const [splitProcessing, setSplitProcessing] = useState(false);
  const [splitProgress, setSplitProgress] = useState(0);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [splitOutput, setSplitOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 11: Burn-in Subtitle (Hardsub)
  const [burnVideoFile, setBurnVideoFile] = useState<File | null>(null);
  const [burnSrtText, setBurnSrtText] = useState("");
  const [burnAlignment, setBurnAlignment] = useState<2 | 5>(2);
  const [burnFontSize, setBurnFontSize] = useState<"small" | "medium" | "large">("medium");
  const [burnProcessing, setBurnProcessing] = useState(false);
  const [burnProgress, setBurnProgress] = useState(0);
  const [burnError, setBurnError] = useState<string | null>(null);
  const [burnOutput, setBurnOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 12: Audio ke Waveform
  const [waveAudioFile, setWaveAudioFile] = useState<File | null>(null);
  const [waveAspect, setWaveAspect] = useState<"16:9" | "9:16">("16:9");
  const [waveMode, setWaveMode] = useState<"line" | "point" | "cline">("cline");
  const [waveColor, setWaveColor] = useState<"#E11D48" | "#FFFFFF" | "#38BDF8">("#E11D48");
  const [waveProcessing, setWaveProcessing] = useState(false);
  const [waveProgress, setWaveProgress] = useState(0);
  const [waveError, setWaveError] = useState<string | null>(null);
  const [waveOutput, setWaveOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );

  // Tab 13: Gabung Beberapa Klip
  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
  const [mergeAspect, setMergeAspect] = useState<"16:9" | "9:16">("16:9");
  const [mergeProcessing, setMergeProcessing] = useState(false);
  const [mergeProgress, setMergeProgress] = useState(0);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeOutput, setMergeOutput] = useState<{ blob: Blob; url: string; name: string } | null>(
    null
  );
  const mergeInputRef = useRef<HTMLInputElement>(null);

  const activeTool = useMemo(
    () => ALL_TOOLS.find((t) => t.id === activeTab) ?? ALL_TOOLS[0],
    [activeTab]
  );

  const notify = useCallback((type: "success" | "error", text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToast({ id, type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (historyOpen) setHistoryOpen(false);
        if (mobileNavOpen) setMobileNavOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyOpen, mobileNavOpen]);

  useEffect(() => {
    let active = true;
    fetch("/api/system/status")
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            mode?: "local" | "web";
            isVercel?: boolean;
            ytdlpVersion?: string | null;
          } | null
        ) => {
          if (!active || !data) return;
          if (data.mode === "local" || data.mode === "web") {
            setEngineMode(data.mode);
          }
          setIsVercelEnv(Boolean(data.isVercel));
          setYtdlpVersion(data.ytdlpVersion ?? null);
        }
      )
      .catch(() => {
        if (active) setEngineMode("web");
      });

    Promise.resolve().then(() => {
      if (!active) return;
      setIsDark(document.documentElement.classList.contains("dark"));
      try {
        const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as HistoryItem[];
          if (Array.isArray(parsed)) setHistory(parsed.slice(0, 15));
        }
      } catch {
        // Ignore storage errors
      }
    });

    return () => {
      active = false;
    };
  }, []);

  function toggleTheme() {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    try {
      localStorage.setItem("simpanklip-theme", nextDark ? "dark" : "light");
    } catch {
      // Ignore storage errors
    }
  }

  async function handleUpdateEngine() {
    setUpdatingEngine(true);
    try {
      const res = await fetch("/api/system/update-engine", { method: "POST" });
      const data = (await res.json()) as {
        ok?: boolean;
        version?: string | null;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        notify("error", data.error || "Gagal memperbarui mesin yt-dlp.");
        return;
      }
      if (data.version) setYtdlpVersion(data.version);
      notify("success", `Mesin diperbarui (${data.version ?? "terbaru"}).`);
    } catch {
      notify("error", "Gagal menghubungi endpoint pembaruan.");
    } finally {
      setUpdatingEngine(false);
    }
  }

  const dlPlatform = useMemo(() => detectPlatform(dlUrl), [dlUrl]);
  const thumbPlatform = useMemo(() => detectPlatform(thumbUrl), [thumbUrl]);
  const subPlatform = useMemo(() => detectPlatform(subUrl), [subUrl]);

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
        // Ignore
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
    notify("success", "Riwayat aktivitas dihapus.");
  }

  async function copyText(text: string, id: string, label = "Teks disalin.") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      notify("success", label);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      notify("error", "Gagal mengakses papan klip.");
    }
  }

  async function pasteFromClipboard(setter: (val: string) => void) {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setter(text.trim());
    } catch {
      notify("error", "Izin papan klip ditolak browser.");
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

  // Tab 1: Single Inspect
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
        const msg = data.error || "Gagal memeriksa tautan.";
        setDlError(msg);
        notify("error", msg);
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
      notify("error", "Koneksi gagal saat memeriksa tautan.");
    } finally {
      setDlLoading(false);
    }
  }

  // Tab 1: Batch Queue
  async function handleStartBatch() {
    const rawLines = batchInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 10);

    if (rawLines.length === 0) {
      notify("error", "Masukkan minimal satu tautan URL.");
      return;
    }

    const initial: BatchItem[] = rawLines.map((url, idx) => ({
      id: `batch-${idx}-${Date.now()}`,
      url,
      status: "waiting",
      platformName: detectPlatform(url).name,
    }));
    setBatchItems(initial);
    setBrokenThumbs({});
    setBatchRunning(true);

    for (let i = 0; i < initial.length; i += 1) {
      const current = initial[i];
      setBatchItems((prev) =>
        prev.map((item) =>
          item.id === current.id ? { ...item, status: "inspecting" } : item
        )
      );

      try {
        const res = await fetch("/api/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: current.url }),
        });
        const data = (await res.json()) as InspectedMedia & { error?: string };

        if (!res.ok) {
          setBatchItems((prev) =>
            prev.map((item) =>
              item.id === current.id
                ? { ...item, status: "error", error: data.error || "Tautan gagal." }
                : item
            )
          );
          continue;
        }

        const preferredOpt =
          batchFormat === "mp3"
            ? data.options.find((o) => o.ext === "mp3") ?? data.options[0]
            : data.options.find((o) => o.quality === batchFormat) ??
              data.options.find((o) => o.ext === "mp4") ??
              data.options[0];

        if (!preferredOpt) {
          setBatchItems((prev) =>
            prev.map((item) =>
              item.id === current.id
                ? {
                    ...item,
                    status: "error",
                    title: data.title,
                    thumbnail: data.thumbnail,
                    platformName: data.platform.name,
                    duration: data.duration,
                    error: "Format unduhan tidak tersedia.",
                  }
                : item
            )
          );
          continue;
        }

        const href = buildDownloadHref(
          preferredOpt.mediaUrl,
          data.title,
          preferredOpt.ext,
          preferredOpt.source,
          preferredOpt.quality
        );

        setBatchItems((prev) =>
          prev.map((item) =>
            item.id === current.id
              ? {
                  ...item,
                  status: "ready",
                  title: data.title,
                  thumbnail: data.thumbnail,
                  platformName: data.platform.name,
                  duration: data.duration,
                  ext: preferredOpt.ext,
                  downloadHref: href,
                }
              : item
          )
        );
        pushHistory({
          tool: "Batch Unduh",
          title: data.title,
          url: data.url,
          platform: data.platform.name,
        });
      } catch {
        setBatchItems((prev) =>
          prev.map((item) =>
            item.id === current.id
              ? { ...item, status: "error", error: "Koneksi gagal." }
              : item
          )
        );
      }
    }

    setBatchRunning(false);
    notify("success", "Pemeriksaan antrean batch selesai.");
  }

  async function handleDownloadBatchZip() {
    const readyItems = batchItems.filter((i) => i.status === "ready" && i.downloadHref);
    if (readyItems.length === 0) return;

    setBatchZipping(true);
    try {
      const zip = new JSZip();
      let successCount = 0;

      for (let i = 0; i < readyItems.length; i += 1) {
        const item = readyItems[i];
        if (!item.downloadHref) continue;
        try {
          const res = await fetch(item.downloadHref);
          if (!res.ok) continue;
          const blob = await res.blob();
          const baseName = sanitizeFilename(item.title || `media-${i + 1}`);
          const ext = item.ext || "mp4";
          zip.file(`${String(i + 1).padStart(2, "0")}-${baseName}.${ext}`, blob);
          successCount += 1;
        } catch {
          // Skip failed item in archive
        }
      }

      if (successCount === 0) {
        notify("error", "Tidak ada berkas yang berhasil dikemas ke ZIP.");
        return;
      }

      const zipBlob = await zip.generateAsync({ type: "blob" });
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerBlobDownload(zipBlob, `SimpanKlip-Batch-${dateStr}.zip`);
      notify("success", `${successCount} berkas dikemas ke ZIP.`);
    } catch {
      notify("error", "Gagal membuat arsip ZIP batch.");
    } finally {
      setBatchZipping(false);
    }
  }

  // Tab 2: Thumbnails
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
        const msg = data.error || "Gagal mengambil thumbnail.";
        setThumbError(msg);
        notify("error", msg);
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
      setThumbError("Terjadi kesalahan jaringan.");
      notify("error", "Gagal mengambil thumbnail.");
    } finally {
      setThumbLoading(false);
    }
  }

  // Tab 3: Transcript
  async function handleFetchTranscript(e: React.FormEvent) {
    e.preventDefault();
    setSubError(null);
    setSubResult(null);
    setSubLoading(true);
    try {
      const res = await fetch("/api/transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: subUrl }),
      });
      const data = (await res.json()) as TranscriptApiResponse;
      if (!res.ok) {
        const msg = data.error || "Gagal mengekstrak transkrip.";
        setSubError(msg);
        notify("error", msg);
        return;
      }
      setSubResult(data);
      pushHistory({
        tool: "Transkrip",
        title: data.title,
        url: data.url,
        platform: data.platform.name,
      });
      notify("success", "Transkrip berhasil diekstrak.");
    } catch {
      setSubError("Terjadi kesalahan jaringan saat mengekstrak transkrip.");
      notify("error", "Koneksi gagal saat mengekstrak transkrip.");
    } finally {
      setSubLoading(false);
    }
  }

  // Tab 4: Audio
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
      notify("success", `Audio ${outName} selesai.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengekstrak audio.";
      setAudioError(msg);
      notify("error", msg);
    } finally {
      setAudioProcessing(false);
    }
  }

  // Tab 5: Trim & Studio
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
        setTrimProgress,
        { speed: trimSpeed, mute: trimMute }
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
      notify("success", `Klip ${outName} selesai diekspor.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memotong video.";
      setTrimError(msg);
      notify("error", msg);
    } finally {
      setTrimProcessing(false);
    }
  }

  // Tab 6: Compress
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
      notify("success", `Kompresi ${outName} selesai.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengompres video.";
      setCompError(msg);
      notify("error", msg);
    } finally {
      setCompProcessing(false);
    }
  }

  // Tab 7: GIF & Frame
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
      notify("success", `GIF ${outName} selesai.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal membuat GIF.";
      setGifError(msg);
      notify("error", msg);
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
      notify("success", `Frame ${outName} ditangkap.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menangkap frame.";
      setGifError(msg);
      notify("error", msg);
    }
  }

  // Tab 8: Mux Video + Audio
  async function handleMuxVideoAudio() {
    if (!muxVideoFile || !muxAudioFile) return;
    setMuxError(null);
    setMuxProcessing(true);
    setMuxProgress(0);
    if (muxOutput?.url) URL.revokeObjectURL(muxOutput.url);
    setMuxOutput(null);

    try {
      const blob = await muxVideoAudio(
        muxVideoFile,
        muxAudioFile,
        {
          videoVolume: muxVideoVol,
          audioVolume: muxAudioVol,
          shortest: muxShortest,
        },
        setMuxProgress
      );
      const baseName = muxVideoFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}-audio-mix.mp4`;
      setMuxOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Gabung Audio",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `Video ${outName} selesai digabung.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menggabungkan audio.";
      setMuxError(msg);
      notify("error", msg);
    } finally {
      setMuxProcessing(false);
    }
  }

  // Tab 9: Watermark & Clean Metadata
  async function handleWatermarkProcess() {
    if (!wmVideoFile) return;
    if (!wmImageFile && !wmStripMeta) {
      setWmError("Pilih gambar watermark atau aktifkan opsi hapus metadata.");
      return;
    }
    setWmError(null);
    setWmProcessing(true);
    setWmProgress(0);
    if (wmOutput?.url) URL.revokeObjectURL(wmOutput.url);
    setWmOutput(null);

    try {
      const blob = await applyWatermarkOrCleanMetadata(
        wmVideoFile,
        {
          watermarkFile: wmImageFile,
          position: wmPosition,
          scalePercent: wmScale,
          opacityPercent: wmOpacity,
          stripMetadata: wmStripMeta,
        },
        setWmProgress
      );
      const baseName = wmVideoFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}-bersih.mp4`;
      setWmOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Watermark & EXIF",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `Berkas ${outName} selesai diproses.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memproses video.";
      setWmError(msg);
      notify("error", msg);
    } finally {
      setWmProcessing(false);
    }
  }

  // Tab 10: Split Screen
  async function handleSplitScreen() {
    if (!splitVideoA || !splitVideoB) return;
    setSplitError(null);
    setSplitProcessing(true);
    setSplitProgress(0);
    if (splitOutput?.url) URL.revokeObjectURL(splitOutput.url);
    setSplitOutput(null);

    try {
      const blob = await createSplitScreenVideo(
        splitVideoA,
        splitVideoB,
        { layout: splitLayout, audioSource: splitAudioSource },
        setSplitProgress
      );
      const outName = `kolase-${splitLayout === "vstack" ? "9x16" : "hstack"}-${Date.now()
        .toString()
        .slice(-4)}.mp4`;
      setSplitOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Split-Screen",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `Kolase ${outName} selesai dirender.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal membuat split-screen.";
      setSplitError(msg);
      notify("error", msg);
    } finally {
      setSplitProcessing(false);
    }
  }

  // Tab 11: Burn-in Subtitle
  async function handleBurnSubtitles() {
    if (!burnVideoFile || !burnSrtText.trim()) return;
    setBurnError(null);
    setBurnProcessing(true);
    setBurnProgress(0);
    if (burnOutput?.url) URL.revokeObjectURL(burnOutput.url);
    setBurnOutput(null);

    try {
      const blob = await burnSubtitlesToVideo(
        burnVideoFile,
        burnSrtText,
        { alignment: burnAlignment, fontSize: burnFontSize },
        setBurnProgress
      );
      const baseName = burnVideoFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}-hardsub.mp4`;
      setBurnOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Burn-in Subtitle",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `Video ${outName} selesai dirender.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menempelkan subtitle.";
      setBurnError(msg);
      notify("error", msg);
    } finally {
      setBurnProcessing(false);
    }
  }

  // Tab 12: Audio ke Waveform
  async function handleAudioWaveform() {
    if (!waveAudioFile) return;
    setWaveError(null);
    setWaveProcessing(true);
    setWaveProgress(0);
    if (waveOutput?.url) URL.revokeObjectURL(waveOutput.url);
    setWaveOutput(null);

    try {
      const blob = await audioToWaveformVideo(
        waveAudioFile,
        { aspect: waveAspect, mode: waveMode, color: waveColor },
        setWaveProgress
      );
      const baseName = waveAudioFile.name.replace(/\.[^.]+$/, "");
      const outName = `${baseName}-waveform.mp4`;
      setWaveOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Audio Waveform",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `Video ${outName} selesai dibuat.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal membuat waveform.";
      setWaveError(msg);
      notify("error", msg);
    } finally {
      setWaveProcessing(false);
    }
  }

  // Tab 13: Gabung Beberapa Klip
  function handleAddMergeFiles(fileList: FileList | null) {
    if (!fileList) return;
    const incoming = Array.from(fileList);
    setMergeFiles((prev) => [...prev, ...incoming].slice(0, 5));
    setMergeError(null);
  }

  function moveMergeClip(index: number, direction: -1 | 1) {
    setMergeFiles((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }

  async function handleMergeClips() {
    if (mergeFiles.length < 2) return;
    setMergeError(null);
    setMergeProcessing(true);
    setMergeProgress(0);
    if (mergeOutput?.url) URL.revokeObjectURL(mergeOutput.url);
    setMergeOutput(null);

    try {
      const blob = await mergeVideoClips(
        mergeFiles,
        { aspect: mergeAspect },
        setMergeProgress
      );
      const outName = `gabungan-${mergeFiles.length}klip-${Date.now()
        .toString()
        .slice(-4)}.mp4`;
      setMergeOutput({ blob, url: URL.createObjectURL(blob), name: outName });
      pushHistory({
        tool: "Gabung Klip",
        title: outName,
        url: outName,
        platform: "Lokal",
      });
      notify("success", `${mergeFiles.length} klip berhasil digabung.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menggabungkan klip.";
      setMergeError(msg);
      notify("error", msg);
    } finally {
      setMergeProcessing(false);
    }
  }

  const savedBytes =
    compFile && compOutput ? Math.max(0, compFile.size - compOutput.blob.size) : 0;
  const savedPercent =
    compFile && compOutput && compFile.size > 0
      ? Math.round((savedBytes / compFile.size) * 100)
      : 0;

  const readyBatchCount = batchItems.filter((i) => i.status === "ready").length;

  function renderNavGroup(title: string, items: ToolNavItem[]) {
    return (
      <div className="space-y-1">
        <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          {title}
        </p>
        <div className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
                }}
                className={`relative flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/60 hover:text-[var(--text-primary)]"
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-[#E11D48]" />
                )}
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? "text-[#E11D48]" : "text-[var(--text-secondary)]"
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-5 p-3.5">
        {/* Sidebar Brand */}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#E11D48] text-white">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                  SimpanKlip
                </span>
                <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[9px] tabular-nums text-[var(--text-secondary)]">
                  v2.5
                </span>
              </div>
              <p className="text-[10px] text-[var(--text-secondary)]">Media & Video Studio</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] lg:hidden"
            aria-label="Tutup menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tool Categories */}
        <div className="space-y-5">
          {renderNavGroup("Akuisisi & Ekstraksi", ACQUISITION_TOOLS)}
          {renderNavGroup("Studio Olah Lokal (FFmpeg)", STUDIO_TOOLS)}
        </div>
      </div>

      {/* Bottom Engine Status Card */}
      <div className="border-t border-[var(--border-subtle)] p-3.5">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-[#E11D48]" />
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {engineMode === "local"
                  ? "Mode Lokal"
                  : isVercelEnv
                  ? "Mode Vercel"
                  : "Mode Web"}
              </span>
            </div>
            {engineMode === "local" && !isVercelEnv && (
              <button
                type="button"
                disabled={updatingEngine}
                onClick={handleUpdateEngine}
                title="Perbarui Mesin (yt-dlp -U)"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--text-primary)] transition hover:border-zinc-600 disabled:opacity-40"
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${updatingEngine ? "animate-spin text-[#E11D48]" : ""}`}
                />
                Perbarui
              </button>
            )}
          </div>
          <p className="mt-1 truncate font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
            {ytdlpVersion ? `yt-dlp ${ytdlpVersion}` : "Fallback OpenGraph/Web"}
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-y-auto">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Workspace Header */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] lg:hidden"
                aria-label="Buka menu alat"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {activeTool.label}
                </h1>
                <p className="hidden truncate text-[11px] text-[var(--text-secondary)] sm:block">
                  {activeTool.desc}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDark ? "Aktifkan Mode Terang" : "Aktifkan Mode Gelap"}
                title={isDark ? "Mode Terang" : "Mode Gelap"}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <History className="h-3.5 w-3.5" />
                <span>Riwayat</span>
                {history.length > 0 && (
                  <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                    {history.length}
                  </span>
                )}
              </button>

              <a
                href="https://github.com/Fadil12121212"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                <User className="h-3.5 w-3.5" />
                <span>mrfdl</span>
              </a>
            </div>
          </div>

          {/* Mobile Quick Scrollable Bar */}
          <div className="flex gap-1.5 overflow-x-auto border-t border-[var(--border-subtle)] px-4 py-2 lg:hidden">
            {ALL_TOOLS.map((tool) => {
              const Icon = tool.icon;
              const active = activeTab === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveTab(tool.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                    active
                      ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <Icon
                    className={`h-3 w-3 ${active ? "text-[#E11D48]" : "text-[var(--text-secondary)]"}`}
                  />
                  {tool.label}
                </button>
              );
            })}
          </div>
        </header>

        {/* Active Panel Body */}
        <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-6">
            {/* TAB 1: Unduh Media */}
            {activeTab === "download" && (
              <div className="space-y-4">
                {engineMode !== "local" && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-primary)]">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#E11D48]" />
                    <p>
                      Berjalan di <strong>Mode Web</strong>. Ekstraksi resolusi tinggi (1080p) berjalan optimal di <strong>Mode Lokal</strong> (dengan <code className="text-[var(--text-primary)]">yt-dlp</code>), sedangkan seluruh 10 alat <strong>Studio Olah Lokal (FFmpeg)</strong> tetap berjalan penuh di browser.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[var(--text-primary)]">Mode Ekstraksi</span>
                    {dlMode === "single" && dlUrl.trim() && (
                      <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]">
                        {dlPlatform.name}
                      </span>
                    )}
                  </div>

                  <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setDlMode("single")}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                        dlMode === "single"
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[#27272A]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      Satu Tautan
                    </button>
                    <button
                      type="button"
                      onClick={() => setDlMode("batch")}
                      className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition ${
                        dlMode === "batch"
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[#27272A]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Layers className="h-3 w-3 text-[#E11D48]" />
                      Banyak Tautan (Batch)
                    </button>
                  </div>
                </div>

                {dlMode === "single" ? (
                  <>
                    <form onSubmit={handleInspectUrl} className="flex flex-col gap-2 sm:flex-row">
                      <div className="relative flex-1">
                        <input
                          type="url"
                          value={dlUrl}
                          onChange={(e) => setDlUrl(e.target.value)}
                          placeholder="https://... (tekan Enter untuk periksa)"
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-3 pr-20 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[#E11D48] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => pasteFromClipboard(setDlUrl)}
                          className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-zinc-800"
                        >
                          <ClipboardPaste className="h-3 w-3" />
                          Tempel
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={dlLoading || !dlUrl.trim()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                      >
                        {dlLoading ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Memeriksa...
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" />
                            Periksa Tautan
                          </>
                        )}
                      </button>
                    </form>

                    {dlError && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                        {dlError}
                      </div>
                    )}

                    {dlResult && (
                      <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                        <div className="flex flex-col gap-3.5 sm:flex-row">
                          {dlResult.thumbnail && (
                            <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] sm:w-48">
                              <img
                                src={dlResult.thumbnail}
                                alt={dlResult.title}
                                className="h-full w-full object-cover"
                              />
                              {dlResult.duration && (
                                <span className="absolute bottom-1 right-1 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-primary)]">
                                  {dlResult.duration}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                                {dlResult.platform.name}
                              </span>
                              <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                                {dlResult.engineMode === "local-ytdlp"
                                  ? "yt-dlp Lokal"
                                  : "Resolver Web"}
                              </span>
                            </div>
                            <h2 className="line-clamp-2 text-xs font-semibold text-[var(--text-primary)]">
                              {dlResult.title}
                            </h2>
                            <p className="text-[11px] text-[var(--text-secondary)]">{dlResult.author}</p>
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
                                className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:border-[#E11D48]"
                              >
                                <span className="flex items-center gap-1.5">
                                  {opt.type === "audio" ? (
                                    <Music className="h-3.5 w-3.5 text-[#E11D48]" />
                                  ) : (
                                    <Download className="h-3.5 w-3.5 text-[#E11D48]" />
                                  )}
                                  {opt.label}
                                </span>
                                <span className="font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                                  {opt.sizeText ?? opt.ext.toUpperCase()}
                                </span>
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs text-[var(--text-secondary)]">
                            Tautan unduhan langsung tidak tersedia dari resolver web.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  /* BATCH MODE WITH STRUCTURED MEDIA CARDS & ZIP EXPORT */
                  <div className="space-y-3.5">
                    <textarea
                      rows={4}
                      value={batchInput}
                      onChange={(e) => setBatchInput(e.target.value)}
                      placeholder="Tempel hingga 10 tautan URL (satu tautan per baris)..."
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[#E11D48] focus:outline-none"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-[var(--text-secondary)]">Format:</span>
                        {(
                          [
                            { id: "1080p", label: "MP4 1080p" },
                            { id: "720p", label: "MP4 720p" },
                            { id: "mp3", label: "MP3 Audio" },
                          ] as const
                        ).map((fmt) => (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => setBatchFormat(fmt.id)}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                              batchFormat === fmt.id
                                ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {fmt.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {readyBatchCount > 0 && (
                          <button
                            type="button"
                            disabled={batchZipping || batchRunning}
                            onClick={handleDownloadBatchZip}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-zinc-600 disabled:opacity-50"
                          >
                            {batchZipping ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E11D48]" />
                                Mengemas ZIP...
                              </>
                            ) : (
                              <>
                                <FileArchive className="h-3.5 w-3.5 text-[#E11D48]" />
                                Unduh Semua (.ZIP) ({readyBatchCount})
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={batchRunning || !batchInput.trim()}
                          onClick={handleStartBatch}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#E11D48] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                        >
                          {batchRunning ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Memproses...
                            </>
                          ) : (
                            <>
                              <Layers className="h-3.5 w-3.5" />
                              Proses Antrean
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {batchItems.length > 0 && (
                      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                        {batchItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-start gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                          >
                            {/* Mini Thumbnail 64x40 */}
                            <div className="flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                              {item.thumbnail && !brokenThumbs[item.id] ? (
                                <img
                                  src={item.thumbnail}
                                  alt={item.title || "Thumbnail"}
                                  onError={() =>
                                    setBrokenThumbs((prev) => ({
                                      ...prev,
                                      [item.id]: true,
                                    }))
                                  }
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <Video className="h-4 w-4 text-zinc-600" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                                  {item.platformName || "Web"}
                                </span>
                                {item.duration && (
                                  <span className="font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                                    {item.duration}
                                  </span>
                                )}
                                {item.status === "waiting" && (
                                  <span className="text-[10px] text-[var(--text-secondary)]">Menunggu</span>
                                )}
                                {item.status === "inspecting" && (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-primary)]">
                                    <Loader2 className="h-2.5 w-2.5 animate-spin text-[#E11D48]" />
                                    Memeriksa...
                                  </span>
                                )}
                                {item.status === "error" && (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-rose-400">
                                    <AlertCircle className="h-2.5 w-2.5" />
                                    Gagal
                                  </span>
                                )}
                              </div>

                              <p className="line-clamp-2 text-xs font-medium text-[var(--text-primary)]">
                                {item.title ?? item.url}
                              </p>

                              {item.error && (
                                <p className="text-[11px] text-rose-400">{item.error}</p>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {item.status === "ready" && item.downloadHref && (
                                  <a
                                    href={item.downloadHref}
                                    className="inline-flex items-center gap-1 rounded bg-[#E11D48] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                                  >
                                    <Download className="h-3 w-3" />
                                    Unduh
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(item.url, item.id, "Tautan disalin.")
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:border-zinc-600"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="h-3 w-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  Salin Tautan
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Thumbnail HD */}
            {activeTab === "thumbnail" && (
              <div className="space-y-4">
                <form onSubmit={handleFetchThumbnails} className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type="url"
                      value={thumbUrl}
                      onChange={(e) => setThumbUrl(e.target.value)}
                      placeholder="https://... (YouTube, TikTok, Instagram, dll)"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-3 pr-20 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[#E11D48] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => pasteFromClipboard(setThumbUrl)}
                      className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-zinc-800"
                    >
                      <ClipboardPaste className="h-3 w-3" />
                      Tempel
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={thumbLoading || !thumbUrl.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    {thumbLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Mengambil...
                      </>
                    ) : (
                      <>
                        <ImageIcon className="h-3.5 w-3.5" />
                        Ambil Sampul ({thumbPlatform.name})
                      </>
                    )}
                  </button>
                </form>

                {thumbError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {thumbError}
                  </div>
                )}

                {thumbResult && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                          {thumbResult.title}
                        </h2>
                        {thumbResult.description && (
                          <p className="line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                            {thumbResult.description}
                          </p>
                        )}
                        {thumbResult.hashtags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {thumbResult.hashtags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-primary)]"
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
                          copyText(text, "thumb-meta", "Judul & deskripsi disalin.");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-zinc-700"
                      >
                        {copiedId === "thumb-meta" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        Salin Judul & Deskripsi
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {thumbResult.thumbnails.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                        >
                          <div className="relative aspect-video bg-[var(--bg-subtle)]">
                            {item.available ? (
                              <img
                                src={item.url}
                                alt={`${thumbResult.title} - ${item.label}`}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                                Tidak tersedia (HTTP {item.status || "Err"})
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 p-2.5">
                            <div>
                              <p className="text-xs font-medium text-[var(--text-primary)]">{item.label}</p>
                              <p className="font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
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
                                className="inline-flex items-center gap-1 rounded bg-[#E11D48] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                              >
                                <Download className="h-3 w-3" />
                                {item.ext.toUpperCase()}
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

            {/* TAB 3: Transkrip & Subtitle */}
            {activeTab === "transcript" && (
              <div className="space-y-4">
                {engineMode !== "local" && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-primary)]">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#E11D48]" />
                    <p>
                      Ekstraksi transkrip penuh memerlukan <strong>Mode Lokal</strong> (<code className="text-[var(--text-primary)]">yt-dlp</code>). Seluruh 10 alat <strong>Studio Olah Lokal (FFmpeg)</strong> tetap berjalan penuh di browser.
                    </p>
                  </div>
                )}
                <form onSubmit={handleFetchTranscript} className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type="url"
                      value={subUrl}
                      onChange={(e) => setSubUrl(e.target.value)}
                      placeholder="https://... (prioritas subtitle id, lalu en)"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-2 pl-3 pr-20 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[#E11D48] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => pasteFromClipboard(setSubUrl)}
                      className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-zinc-800"
                    >
                      <ClipboardPaste className="h-3 w-3" />
                      Tempel
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={subLoading || !subUrl.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                  >
                    {subLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Mengekstrak...
                      </>
                    ) : (
                      <>
                        <FileText className="h-3.5 w-3.5" />
                        Ambil Transkrip ({subPlatform.name})
                      </>
                    )}
                  </button>
                </form>

                {subError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {subError}
                  </div>
                )}

                {subResult && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                        <button
                          type="button"
                          onClick={() => setSubView("clean")}
                          className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                            subView === "clean"
                              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[#27272A]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          Teks Bersih (Paragraf)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSubView("srt")}
                          className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                            subView === "srt"
                              ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[#27272A]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          Dengan Timestamp (SRT)
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[11px] uppercase text-[var(--text-secondary)]">
                          Lang: {subResult.language}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              subView === "clean" ? subResult.cleanText : subResult.srtText,
                              "sub-copy",
                              "Teks transkrip disalin."
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-zinc-700"
                        >
                          {copiedId === "sub-copy" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          Salin Teks
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerBlobDownload(
                              new Blob([subResult.cleanText], {
                                type: "text/plain;charset=utf-8",
                              }),
                              `${sanitizeFilename(subResult.title, "transkrip")}.txt`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-zinc-700"
                        >
                          <Download className="h-3.5 w-3.5 text-[#E11D48]" />
                          .TXT
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerBlobDownload(
                              new Blob([subResult.srtText], {
                                type: "application/x-subrip;charset=utf-8",
                              }),
                              `${sanitizeFilename(subResult.title, "subtitle")}.srt`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-[#E11D48] px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                        >
                          <Download className="h-3.5 w-3.5" />
                          .SRT
                        </button>
                      </div>
                    </div>

                    <textarea
                      readOnly
                      rows={12}
                      value={subView === "clean" ? subResult.cleanText : subResult.srtText}
                      className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs leading-relaxed text-[var(--text-primary)] focus:outline-none ${
                        subView === "srt" ? "font-mono tabular-nums" : ""
                      }`}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: Ekstrak Audio */}
            {activeTab === "audio" && (
              <div className="space-y-4">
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
                    <label className="text-xs font-medium text-[var(--text-primary)]">Format</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(["mp3", "wav"] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setAudioFormat(fmt)}
                          className={`rounded-md border py-1.5 text-xs font-semibold uppercase transition ${
                            audioFormat === fmt
                              ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          .{fmt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">
                      Bitrate {audioFormat === "wav" ? "(PCM)" : "MP3"}
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(["128k", "192k", "320k"] as const).map((br) => (
                        <button
                          key={br}
                          type="button"
                          disabled={audioFormat === "wav"}
                          onClick={() => setAudioBitrate(br)}
                          className={`rounded-md border py-1.5 font-mono text-xs font-semibold tabular-nums transition disabled:opacity-40 ${
                            audioBitrate === br
                              ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {audioProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Memproses...
                    </>
                  ) : (
                    <>
                      <Music className="h-3.5 w-3.5" />
                      Ekstrak Audio
                    </>
                  )}
                </button>

                {audioProcessing && (
                  <ProgressBar progress={audioProgress} label="Mengekstrak audio..." />
                )}

                {audioError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {audioError}
                  </div>
                )}

                {audioOutput && (
                  <div className="space-y-2.5">
                    <audio controls src={audioOutput.url} className="w-full" />
                    <OutputDownloadCard
                      title={audioOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(audioOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(audioOutput.blob, audioOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: Potong & Rasio 9:16 */}
            {activeTab === "trim" && (
              <div className="space-y-4">
                <FileDropzone file={trimFile} onFileSelect={handleTrimFileSelect} />

                {trimPreviewUrl && (
                  <div className="space-y-4">
                    <div className="relative flex justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-black">
                      <div className="relative inline-flex max-h-80 justify-center">
                        <video
                          ref={trimVideoRef}
                          src={trimPreviewUrl}
                          controls
                          onLoadedMetadata={(e) => {
                            const dur = Math.floor(e.currentTarget.duration || 0);
                            setTrimDuration(dur);
                            if (dur > 0) setTrimEnd(Math.min(dur, 15));
                          }}
                          className="max-h-80 w-auto"
                        />

                        {trimAspect === "9:16" && showSafeZone && (
                          <div className="pointer-events-none absolute inset-0 flex justify-center">
                            <div className="relative aspect-[9/16] h-full border-x border-dashed border-rose-500/70">
                              <div className="absolute inset-x-0 top-0 h-[12%] border-b border-rose-400/50 bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-medium text-rose-200">
                                Bilah Atas
                              </div>
                              <div className="absolute bottom-[22%] right-0 top-[38%] flex w-[18%] items-center justify-center border-l border-rose-400/50 bg-rose-500/15 text-[9px] font-medium text-rose-200">
                                Ikon
                              </div>
                              <div className="absolute inset-x-0 bottom-0 h-[22%] border-t border-rose-400/50 bg-rose-500/15 px-1.5 py-1 text-[9px] font-medium text-rose-200">
                                Area Deskripsi
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label className="font-medium text-[var(--text-primary)]">Mulai (dtk)</label>
                          <button
                            type="button"
                            onClick={() => {
                              if (trimVideoRef.current) {
                                setTrimStart(Math.floor(trimVideoRef.current.currentTime));
                              }
                            }}
                            className="text-[11px] text-rose-400 hover:underline"
                          >
                            Pakai waktu kini
                          </button>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(0, trimDuration)}
                          step={0.5}
                          value={trimStart}
                          onChange={(e) => setTrimStart(Number(e.target.value))}
                          className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[#E11D48] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label className="font-medium text-[var(--text-primary)]">Selesai (dtk)</label>
                          <button
                            type="button"
                            onClick={() => {
                              if (trimVideoRef.current) {
                                setTrimEnd(Math.ceil(trimVideoRef.current.currentTime));
                              }
                            }}
                            className="text-[11px] text-rose-400 hover:underline"
                          >
                            Pakai waktu kini
                          </button>
                        </div>
                        <input
                          type="number"
                          min={0.5}
                          max={Math.max(1, trimDuration || 3600)}
                          step={0.5}
                          value={trimEnd}
                          onChange={(e) => setTrimEnd(Number(e.target.value))}
                          className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[#E11D48] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-medium text-[var(--text-primary)]">Rasio Aspek</label>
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
                              className={`rounded-md border py-1.5 font-mono text-xs font-semibold tabular-nums transition ${
                                trimAspect === opt.id
                                  ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-xs font-medium text-[var(--text-secondary)]">
                          Kecepatan:
                        </span>
                        {([0.5, 1, 1.25, 1.5, 2] as const).map((spd) => (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => setTrimSpeed(spd)}
                            className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums transition ${
                              trimSpeed === spd
                                ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {spd === 1 ? "1x Normal" : `${spd}x`}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        {trimAspect === "9:16" && (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)]">
                            <input
                              type="checkbox"
                              checked={showSafeZone}
                              onChange={(e) => setShowSafeZone(e.target.checked)}
                              className="accent-[#E11D48]"
                            />
                            Tampilkan Safe Zone 9:16
                          </label>
                        )}

                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)]">
                          <input
                            type="checkbox"
                            checked={trimMute}
                            onChange={(e) => setTrimMute(e.target.checked)}
                            className="accent-[#E11D48]"
                          />
                          <VolumeX className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          Bisukan Audio (Mute)
                        </label>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={trimProcessing}
                      onClick={handleTrimAndCrop}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                    >
                      {trimProcessing ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Memproses Klip...
                        </>
                      ) : (
                        <>
                          <Scissors className="h-3.5 w-3.5" />
                          Ekspor Klip MP4
                        </>
                      )}
                    </button>
                  </div>
                )}

                {trimProcessing && (
                  <ProgressBar progress={trimProgress} label="Merender klip..." />
                )}

                {trimError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {trimError}
                  </div>
                )}

                {trimOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={trimOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={trimOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(trimOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(trimOutput.blob, trimOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: Kompres Video */}
            {activeTab === "compress" && (
              <div className="space-y-4">
                <FileDropzone
                  file={compFile}
                  onFileSelect={(f) => {
                    setCompFile(f);
                    setCompOutput(null);
                    setCompError(null);
                  }}
                />

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { id: "light", title: "Ringan WhatsApp", desc: "~480p · CRF 30" },
                      { id: "balanced", title: "Seimbang", desc: "~720p · CRF 26" },
                      { id: "high", title: "Tinggi", desc: "Asli · CRF 22" },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setCompPreset(preset.id)}
                      className={`rounded-lg border p-3 text-left transition ${
                        compPreset === preset.id
                          ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-zinc-700"
                      }`}
                    >
                      <p className="text-xs font-semibold">{preset.title}</p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                        {preset.desc}
                      </p>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={!compFile || compProcessing}
                  onClick={handleCompressVideo}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {compProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Mengompres...
                    </>
                  ) : (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Kompres Video
                    </>
                  )}
                </button>

                {compProcessing && (
                  <ProgressBar progress={compProgress} label="Mengompres video..." />
                )}

                {compError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {compError}
                  </div>
                )}

                {compFile && compOutput && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-center">
                      <div>
                        <p className="text-[11px] text-[var(--text-secondary)]">Sebelum</p>
                        <p className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                          {formatFileSize(compFile.size)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[var(--text-secondary)]">Sesudah</p>
                        <p className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                          {formatFileSize(compOutput.blob.size)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[var(--text-secondary)]">Hemat</p>
                        <p className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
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

            {/* TAB 7: GIF & Tangkap Frame */}
            {activeTab === "gif" && (
              <div className="space-y-4">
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
                      className="max-h-80 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-[var(--text-primary)]">Mulai (dtk)</label>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(0, gifDuration)}
                          step={0.5}
                          value={gifStart}
                          onChange={(e) => setGifStart(Number(e.target.value))}
                          className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[#E11D48] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-[var(--text-primary)]">Selesai (dtk)</label>
                        <input
                          type="number"
                          min={0.5}
                          max={Math.max(1, gifDuration || 60)}
                          step={0.5}
                          value={gifEnd}
                          onChange={(e) => setGifEnd(Number(e.target.value))}
                          className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[#E11D48] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-[var(--text-primary)]">FPS</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {([10, 15] as const).map((fps) => (
                            <button
                              key={fps}
                              type="button"
                              onClick={() => setGifFps(fps)}
                              className={`rounded-md border py-1.5 font-mono text-xs font-semibold tabular-nums transition ${
                                gifFps === fps
                                  ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {fps} FPS
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={gifProcessing}
                        onClick={handleExportGif}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                      >
                        {gifProcessing ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Membuat GIF...
                          </>
                        ) : (
                          <>
                            <Film className="h-3.5 w-3.5" />
                            Ekspor .GIF
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleCaptureFrame}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-zinc-600"
                      >
                        <Camera className="h-3.5 w-3.5 text-[#E11D48]" />
                        Tangkap Frame HD (.PNG)
                      </button>
                    </div>
                  </div>
                )}

                {gifProcessing && (
                  <ProgressBar progress={gifProgress} label="Mengonversi ke GIF..." />
                )}

                {gifError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {gifError}
                  </div>
                )}

                {gifOutput && (
                  <div className="space-y-2.5">
                    <img
                      src={gifOutput.url}
                      alt={gifOutput.name}
                      className="max-h-72 rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={gifOutput.name}
                      subtitle={`GIF · ${formatFileSize(gifOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(gifOutput.blob, gifOutput.name)}
                    />
                  </div>
                )}

                {frameOutput && (
                  <div className="space-y-2.5">
                    <img
                      src={frameOutput.url}
                      alt={frameOutput.name}
                      className="max-h-72 rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={frameOutput.name}
                      subtitle={`PNG · ${formatFileSize(frameOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(frameOutput.blob, frameOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 8: Ganti & Gabung Audio */}
            {activeTab === "mux" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FileDropzone
                    file={muxVideoFile}
                    onFileSelect={(f) => {
                      setMuxVideoFile(f);
                      setMuxOutput(null);
                      setMuxError(null);
                    }}
                    accept="video/*,.mp4,.mov,.webm"
                    label="Pilih berkas Video (.mp4, .mov, .webm)"
                  />
                  <FileDropzone
                    file={muxAudioFile}
                    onFileSelect={(f) => {
                      setMuxAudioFile(f);
                      setMuxOutput(null);
                      setMuxError(null);
                    }}
                    accept="audio/*,.mp3,.wav,.m4a"
                    label="Pilih berkas Audio (.mp3, .wav, .m4a)"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--text-primary)]">Suara Video Asli</span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">{muxVideoVol}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={muxVideoVol}
                      onChange={(e) => setMuxVideoVol(Number(e.target.value))}
                      className="w-full accent-[#E11D48]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--text-primary)]">Suara Audio Baru</span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">{muxAudioVol}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={150}
                      value={muxAudioVol}
                      onChange={(e) => setMuxAudioVol(Number(e.target.value))}
                      className="w-full accent-[#E11D48]"
                    />
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={muxShortest}
                      onChange={(e) => setMuxShortest(e.target.checked)}
                      className="accent-[#E11D48]"
                    />
                    Potong sesuai durasi video (-shortest)
                  </label>
                </div>

                <button
                  type="button"
                  disabled={!muxVideoFile || !muxAudioFile || muxProcessing}
                  onClick={handleMuxVideoAudio}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {muxProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Menggabungkan...
                    </>
                  ) : (
                    <>
                      <Sliders className="h-3.5 w-3.5" />
                      Gabung ke .MP4
                    </>
                  )}
                </button>

                {muxProcessing && (
                  <ProgressBar progress={muxProgress} label="Mencampur trek audio..." />
                )}

                {muxError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {muxError}
                  </div>
                )}

                {muxOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={muxOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={muxOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(muxOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(muxOutput.blob, muxOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 9: Watermark & Bersih Metadata */}
            {activeTab === "watermark" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FileDropzone
                    file={wmVideoFile}
                    onFileSelect={(f) => {
                      setWmVideoFile(f);
                      setWmOutput(null);
                      setWmError(null);
                    }}
                    label="Pilih berkas Video (.mp4, .mov, .webm)"
                  />
                  <FileDropzone
                    file={wmImageFile}
                    onFileSelect={(f) => {
                      setWmImageFile(f);
                      setWmOutput(null);
                      setWmError(null);
                    }}
                    accept="image/png,image/webp,.png,.webp"
                    label="Opsional: Logo Watermark (.png / .webp)"
                  />
                </div>

                <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[var(--text-primary)]">Posisi Logo</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: "top-left", label: "Kiri Atas" },
                            { id: "top-right", label: "Kanan Atas" },
                            { id: "bottom-left", label: "Kiri Bawah" },
                            { id: "bottom-right", label: "Kanan Bawah" },
                          ] as const
                        ).map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            disabled={!wmImageFile}
                            onClick={() => setWmPosition(pos.id)}
                            className={`rounded border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                              wmPosition === pos.id
                                ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--text-primary)]">Skala Lebar</span>
                        <span className="font-mono tabular-nums text-[var(--text-primary)]">{wmScale}%</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={30}
                        disabled={!wmImageFile}
                        value={wmScale}
                        onChange={(e) => setWmScale(Number(e.target.value))}
                        className="w-full accent-[#E11D48] disabled:opacity-40"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--text-primary)]">Opasitas</span>
                        <span className="font-mono tabular-nums text-[var(--text-primary)]">{wmOpacity}%</span>
                      </div>
                      <input
                        type="range"
                        min={30}
                        max={100}
                        disabled={!wmImageFile}
                        value={wmOpacity}
                        onChange={(e) => setWmOpacity(Number(e.target.value))}
                        className="w-full accent-[#E11D48] disabled:opacity-40"
                      />
                    </div>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={wmStripMeta}
                      onChange={(e) => setWmStripMeta(e.target.checked)}
                      className="accent-[#E11D48]"
                    />
                    Hapus Metadata EXIF, Lokasi & Jejak Perangkat (-map_metadata -1)
                  </label>
                </div>

                <button
                  type="button"
                  disabled={!wmVideoFile || wmProcessing}
                  onClick={handleWatermarkProcess}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {wmProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Memproses...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Proses & Ekspor .MP4
                    </>
                  )}
                </button>

                {wmProcessing && (
                  <ProgressBar progress={wmProgress} label="Menerapkan watermark & membersihkan metadata..." />
                )}

                {wmError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {wmError}
                  </div>
                )}

                {wmOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={wmOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={wmOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(wmOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(wmOutput.blob, wmOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 10: Kolase Split-Screen */}
            {activeTab === "split" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FileDropzone
                    file={splitVideoA}
                    onFileSelect={(f) => {
                      setSplitVideoA(f);
                      setSplitOutput(null);
                      setSplitError(null);
                    }}
                    label="Video A (Kiri / Atas)"
                  />
                  <FileDropzone
                    file={splitVideoB}
                    onFileSelect={(f) => {
                      setSplitVideoB(f);
                      setSplitOutput(null);
                      setSplitError(null);
                    }}
                    label="Video B (Kanan / Bawah)"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Tata Letak</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setSplitLayout("hstack")}
                        className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
                          splitLayout === "hstack"
                            ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Kiri–Kanan (hstack)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitLayout("vstack")}
                        className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
                          splitLayout === "vstack"
                            ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Atas–Bawah 9:16 (vstack)
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Sumber Audio</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "a", label: "Video A" },
                          { id: "b", label: "Video B" },
                          { id: "both", label: "Gabung" },
                        ] as const
                      ).map((src) => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => setSplitAudioSource(src.id)}
                          className={`rounded-md border px-2.5 py-2 text-xs font-medium transition ${
                            splitAudioSource === src.id
                              ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {src.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!splitVideoA || !splitVideoB || splitProcessing}
                  onClick={handleSplitScreen}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {splitProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Merender Kolase...
                    </>
                  ) : (
                    <>
                      <Columns2 className="h-3.5 w-3.5" />
                      Buat Split-Screen .MP4
                    </>
                  )}
                </button>

                {splitProcessing && (
                  <ProgressBar progress={splitProgress} label="Menggabungkan dua video..." />
                )}

                {splitError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {splitError}
                  </div>
                )}

                {splitOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={splitOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={splitOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(splitOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(splitOutput.blob, splitOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 11: Burn-in Subtitle (Hardsub) */}
            {activeTab === "burn" && (
              <div className="space-y-4">
                <FileDropzone
                  file={burnVideoFile}
                  onFileSelect={(f) => {
                    setBurnVideoFile(f);
                    setBurnOutput(null);
                    setBurnError(null);
                  }}
                  label="Pilih berkas Video (.mp4, .mov, .webm)"
                />

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[var(--text-primary)]">
                      Isi Subtitle (.SRT)
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-zinc-600">
                      <Upload className="h-3 w-3 text-[#E11D48]" />
                      Muat File .SRT
                      <input
                        type="file"
                        accept=".srt,text/plain"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setBurnSrtText(await file.text());
                        }}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={6}
                    value={burnSrtText}
                    onChange={(e) => setBurnSrtText(e.target.value)}
                    placeholder={"1\n00:00:00,500 --> 00:00:03,000\nContoh teks subtitle di sini"}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-xs tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[#E11D48] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Posisi Subtitle</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setBurnAlignment(2)}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                          burnAlignment === 2
                            ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Bawah Standar
                      </button>
                      <button
                        type="button"
                        onClick={() => setBurnAlignment(5)}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                          burnAlignment === 5
                            ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Tengah Aman (Shorts)
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Ukuran Teks</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "small", label: "Kecil" },
                          { id: "medium", label: "Sedang" },
                          { id: "large", label: "Besar" },
                        ] as const
                      ).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => setBurnFontSize(sz.id)}
                          className={`rounded-md border py-1.5 text-xs font-medium transition ${
                            burnFontSize === sz.id
                              ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!burnVideoFile || !burnSrtText.trim() || burnProcessing}
                  onClick={handleBurnSubtitles}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {burnProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Merender Hardsub...
                    </>
                  ) : (
                    <>
                      <Captions className="h-3.5 w-3.5" />
                      Tempel Subtitle (.MP4)
                    </>
                  )}
                </button>

                {burnProcessing && (
                  <ProgressBar progress={burnProgress} label="Merender burn-in subtitle..." />
                )}

                {burnError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {burnError}
                  </div>
                )}

                {burnOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={burnOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={burnOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(burnOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(burnOutput.blob, burnOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 12: Audio ke Video Waveform */}
            {activeTab === "waveform" && (
              <div className="space-y-4">
                <FileDropzone
                  file={waveAudioFile}
                  onFileSelect={(f) => {
                    setWaveAudioFile(f);
                    setWaveOutput(null);
                    setWaveError(null);
                  }}
                  accept="audio/*,.mp3,.wav,.m4a"
                  label="Pilih berkas Audio (.mp3, .wav, .m4a)"
                />

                <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Rasio Aspek</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: "16:9", label: "16:9 HD" },
                          { id: "9:16", label: "9:16" },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setWaveAspect(r.id)}
                          className={`rounded border py-1.5 font-mono text-xs font-medium tabular-nums transition ${
                            waveAspect === r.id
                              ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Gaya Gelombang</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: "line", label: "Garis" },
                          { id: "point", label: "Titik" },
                          { id: "cline", label: "Penuh" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setWaveMode(m.id)}
                          className={`rounded border py-1.5 text-xs font-medium transition ${
                            waveMode === m.id
                              ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-primary)]">Warna</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: "#E11D48", label: "Merah" },
                          { id: "#FFFFFF", label: "Putih" },
                          { id: "#38BDF8", label: "Cyan" },
                        ] as const
                      ).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setWaveColor(c.id)}
                          className={`inline-flex items-center justify-center gap-1.5 rounded border py-1.5 text-xs font-medium transition ${
                            waveColor === c.id
                              ? "border-[#E11D48] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: c.id }}
                          />
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!waveAudioFile || waveProcessing}
                  onClick={handleAudioWaveform}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {waveProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Merender Waveform...
                    </>
                  ) : (
                    <>
                      <AudioWaveform className="h-3.5 w-3.5" />
                      Buat Video Waveform (.MP4)
                    </>
                  )}
                </button>

                {waveProcessing && (
                  <ProgressBar progress={waveProgress} label="Merender visualisasi audio..." />
                )}

                {waveError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {waveError}
                  </div>
                )}

                {waveOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={waveOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={waveOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(waveOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(waveOutput.blob, waveOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 13: Gabung Beberapa Klip */}
            {activeTab === "merge" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      ref={mergeInputRef}
                      type="file"
                      multiple
                      accept="video/*,.mp4,.mov,.webm"
                      className="hidden"
                      onChange={(e) => {
                        handleAddMergeFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={mergeFiles.length >= 5}
                      onClick={() => mergeInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:border-zinc-600 disabled:opacity-40"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#E11D48]" />
                      Tambah Klip ({mergeFiles.length}/5)
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-[var(--text-secondary)]">Resolusi:</span>
                    {(
                      [
                        { id: "16:9", label: "16:9 (1280×720)" },
                        { id: "9:16", label: "9:16 (720×1280)" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMergeAspect(opt.id)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-[11px] tabular-nums transition ${
                          mergeAspect === opt.id
                            ? "border-[#E11D48] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {mergeFiles.length > 0 ? (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    {mergeFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {idx + 1}.
                          </span>
                          <span className="truncate font-medium text-[var(--text-primary)]">
                            {file.name}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {formatFileSize(file.size)}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveMergeClip(idx, -1)}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-primary)] hover:border-zinc-600 disabled:opacity-30"
                            aria-label="Naikkan urutan"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeFiles.length - 1}
                            onClick={() => moveMergeClip(idx, 1)}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-primary)] hover:border-zinc-600 disabled:opacity-30"
                            aria-label="Turunkan urutan"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setMergeFiles((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:border-rose-500/50 hover:text-rose-300"
                            aria-label="Hapus klip"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-6 text-center text-xs text-[var(--text-secondary)]">
                    Unggah 2 hingga 5 berkas video (.mp4, .mov, .webm) untuk digabungkan berurutan.
                  </p>
                )}

                <button
                  type="button"
                  disabled={mergeFiles.length < 2 || mergeProcessing}
                  onClick={handleMergeClips}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  {mergeProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Menggabungkan Klip...
                    </>
                  ) : (
                    <>
                      <Combine className="h-3.5 w-3.5" />
                      Gabung Klip (.MP4)
                    </>
                  )}
                </button>

                {mergeProcessing && (
                  <ProgressBar progress={mergeProgress} label="Menormalkan & menggabungkan klip..." />
                )}

                {mergeError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                    {mergeError}
                  </div>
                )}

                {mergeOutput && (
                  <div className="space-y-2.5">
                    <video
                      controls
                      src={mergeOutput.url}
                      className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-black"
                    />
                    <OutputDownloadCard
                      title={mergeOutput.name}
                      subtitle={`Ukuran: ${formatFileSize(mergeOutput.blob.size)}`}
                      onDownload={() => triggerBlobDownload(mergeOutput.blob, mergeOutput.name)}
                    />
                  </div>
                )}
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Drawer Riwayat */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70">
          <div className="flex h-full w-full max-w-md flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#E11D48]" />
                <h2 className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                  Riwayat ({history.length}/15)
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:border-rose-500/50 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    Hapus Riwayat
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  aria-label="Tutup riwayat (Esc)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {history.length === 0 ? (
                <p className="py-12 text-center text-xs text-[var(--text-secondary)]">
                  Belum ada riwayat aktivitas.
                </p>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                  >
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
                      <span>
                        {item.tool} · {item.platform}
                      </span>
                      <span className="font-mono tabular-nums">{item.timestamp}</span>
                    </div>
                    <p className="line-clamp-1 text-xs font-medium text-[var(--text-primary)]">
                      {item.title}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[10px] text-[var(--text-secondary)]">
                        {item.url}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(item.url, item.id, "Tautan riwayat disalin.")
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:border-zinc-700"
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

      {/* Toast Status */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]"
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#E11D48]" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
