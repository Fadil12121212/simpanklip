"use client";

import { Download, FileVideo, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatSecondsClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

interface VideoMeta {
  duration: number;
  width: number;
  height: number;
}

interface FileDropzoneProps {
  file: File | null;
  onFileSelect: (file: File) => void;
  accept?: string;
  label?: string;
}

export function FileDropzone({
  file,
  onFileSelect,
  accept = "video/*,.mp4,.mov,.mkv,.webm",
  label = "Jatuhkan atau pilih berkas video (.mp4, .mov, .mkv, .webm)",
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [meta, setMeta] = useState<VideoMeta | null>(null);

  useEffect(() => {
    if (!file) return;

    let cancelled = false;
    const objectUrl = URL.createObjectURL(file);
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.src = objectUrl;
    probe.onloadedmetadata = () => {
      if (!cancelled) {
        setMeta({
          duration: probe.duration || 0,
          width: probe.videoWidth || 0,
          height: probe.videoHeight || 0,
        });
      }
      URL.revokeObjectURL(objectUrl);
    };
    probe.onerror = () => {
      URL.revokeObjectURL(objectUrl);
    };

    return () => {
      cancelled = true;
    };
  }, [file]);

  const activeMeta = file ? meta : null;

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) onFileSelect(dropped);
      }}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className="group cursor-pointer rounded-lg border border-dashed border-[#27272A] bg-[#09090B] p-4 transition hover:border-zinc-600 hover:bg-[#141417]"
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onFileSelect(picked);
        }}
      />
      <div className="flex items-center gap-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#27272A] bg-[#111113] text-zinc-400 group-hover:text-zinc-200">
          {file ? <FileVideo className="h-4 w-4 text-[#E11D48]" /> : <Upload className="h-4 w-4" />}
        </div>
        {file ? (
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-zinc-100">{file.name}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
              <span>{formatFileSize(file.size)}</span>
              {activeMeta && activeMeta.duration > 0 && (
                <span>{formatSecondsClock(activeMeta.duration)}</span>
              )}
              {activeMeta && activeMeta.width > 0 && activeMeta.height > 0 && (
                <span>
                  {activeMeta.width}×{activeMeta.height}
                </span>
              )}
              <span className="font-sans text-zinc-500">Klik untuk ganti</span>
            </div>
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-zinc-200">{label}</p>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Eksekusi lokal via WebAssembly
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

interface ProgressBarProps {
  progress: number;
  label: string;
}

export function ProgressBar({ progress, label }: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, progress));
  return (
    <div className="space-y-1.5 rounded-lg border border-[#27272A] bg-[#09090B] p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono font-medium tabular-nums text-[#E11D48]">
          {clamped}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full rounded-full bg-[#E11D48] transition-all duration-150"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

interface OutputDownloadCardProps {
  title: string;
  subtitle: string;
  onDownload: () => void;
}

export function OutputDownloadCard({
  title,
  subtitle,
  onDownload,
}: OutputDownloadCardProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#27272A] bg-[#09090B] p-3">
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-zinc-100">{title}</p>
        <p className="font-mono text-[11px] tabular-nums text-zinc-400">{subtitle}</p>
      </div>
      <button
        type="button"
        onClick={onDownload}
        className="inline-flex items-center gap-1.5 rounded-md bg-[#E11D48] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
      >
        <Download className="h-3.5 w-3.5" />
        Unduh
      </button>
    </div>
  );
}
