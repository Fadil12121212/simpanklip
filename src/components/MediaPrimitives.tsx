"use client";

import { Download, FileVideo, Upload } from "lucide-react";
import { useRef } from "react";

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
  label = "Pilih atau jatuhkan berkas video (.mp4, .mov, .mkv, .webm)",
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);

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
      className="group cursor-pointer rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 p-5 text-center transition hover:border-rose-500/70 hover:bg-zinc-900/80"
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
      <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-900 text-zinc-300 ring-1 ring-zinc-800 group-hover:text-rose-400">
        {file ? <FileVideo className="h-5 w-5" /> : <Upload className="h-5 w-5" />}
      </div>
      {file ? (
        <div className="space-y-0.5">
          <p className="truncate text-sm font-medium text-zinc-100">{file.name}</p>
          <p className="text-xs text-zinc-400">
            {formatFileSize(file.size)} · Klik untuk mengganti berkas
          </p>
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-sm font-medium text-zinc-200">{label}</p>
          <p className="text-xs text-zinc-500">
            Diproses langsung di browser tanpa unggah ke server
          </p>
        </div>
      )}
    </div>
  );
}

interface ProgressBarProps {
  progress: number;
  label: string;
}

export function ProgressBar({ progress, label }: ProgressBarProps) {
  return (
    <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono font-medium text-rose-400">{progress}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full rounded-full bg-[#E11D48] transition-all duration-200"
          style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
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
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
      <div>
        <p className="text-sm font-medium text-zinc-100">{title}</p>
        <p className="text-xs text-zinc-400">{subtitle}</p>
      </div>
      <button
        type="button"
        onClick={onDownload}
        className="inline-flex items-center gap-2 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
      >
        <Download className="h-4 w-4" />
        Unduh Hasil
      </button>
    </div>
  );
}
