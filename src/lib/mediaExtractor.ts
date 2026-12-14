import { spawn } from "node:child_process";
import { access, readdir } from "node:fs/promises";
import path from "node:path";
import { detectPlatform, PlatformInfo } from "./platforms";

export interface DownloadOption {
  id: string;
  label: string;
  quality: string;
  ext: "mp4" | "mp3" | "jpg" | "png";
  type: "video" | "audio" | "image";
  mediaUrl: string;
  source: "ytdlp" | "direct";
  sizeText?: string;
}

export interface InspectedMedia {
  url: string;
  platform: PlatformInfo;
  engineMode: "local-ytdlp" | "web-fallback";
  title: string;
  author: string;
  thumbnail: string | null;
  duration: string | null;
  description: string;
  hashtags: string[];
  options: DownloadOption[];
}

export interface PageMetaResult {
  title: string;
  description: string;
  author: string;
  images: string[];
  videoUrl: string | null;
  hashtags: string[];
}

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * Sanitizes a filename into a clean ASCII slug without unsafe characters.
 */
export function sanitizeFilename(rawName: string, fallback = "simpanklip-media"): string {
  const cleaned = rawName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s\-_]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 72);

  return cleaned || fallback;
}

/**
 * Formats seconds into MM:SS or HH:MM:SS.
 */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatBytesText(bytes: number | null | undefined): string | undefined {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return undefined;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function testExecutable(binPath: string, versionFlag: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(binPath, [versionFlag], {
        shell: false,
        windowsHide: true,
      });

      const timer = setTimeout(() => {
        child.kill();
        resolve(false);
      }, 2500);

      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    } catch {
      resolve(false);
    }
  });
}

async function findInWinGetPackages(
  packagesDir: string,
  exeName: string,
  depth = 0
): Promise<string[]> {
  if (depth > 3) return [];
  const matches: string[] = [];
  try {
    const entries = await readdir(packagesDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(packagesDir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === exeName.toLowerCase()) {
        matches.push(fullPath);
      } else if (entry.isDirectory() && depth < 3) {
        if (
          depth === 0 &&
          !entry.name.toLowerCase().includes("yt-dlp") &&
          !entry.name.toLowerCase().includes("ffmpeg")
        ) {
          continue;
        }
        matches.push(...(await findInWinGetPackages(fullPath, exeName, depth + 1)));
      }
    }
  } catch {
    // Ignore unreadable directories
  }
  return matches;
}

async function resolveBinaryPath(
  binaryName: "yt-dlp" | "ffmpeg"
): Promise<string | null> {
  const versionFlag = binaryName === "yt-dlp" ? "--version" : "-version";
  const candidates: string[] = [];

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || "";
    if (localAppData) {
      candidates.push(
        path.join(localAppData, "Microsoft", "WinGet", "Links", `${binaryName}.exe`)
      );
      const packagesDir = path.join(localAppData, "Microsoft", "WinGet", "Packages");
      const pkgMatches = await findInWinGetPackages(packagesDir, `${binaryName}.exe`);
      candidates.push(...pkgMatches);
    }
  }

  candidates.push(binaryName);

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate)) {
      try {
        await access(candidate);
      } catch {
        continue;
      }
    }
    if (await testExecutable(candidate, versionFlag)) {
      return candidate;
    }
  }

  return null;
}

export function resolveYtDlpBinary(): Promise<string | null> {
  return resolveBinaryPath("yt-dlp");
}

export function resolveFfmpegBinary(): Promise<string | null> {
  return resolveBinaryPath("ffmpeg");
}

/**
 * Checks whether local `yt-dlp` binary is available via WinGet Links or system PATH.
 */
export async function isYtDlpAvailable(): Promise<boolean> {
  return (await resolveYtDlpBinary()) !== null;
}

export async function isFfmpegAvailable(): Promise<boolean> {
  return (await resolveFfmpegBinary()) !== null;
}

interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  height?: number | null;
  vcodec?: string;
  acodec?: string;
  url?: string;
  filesize?: number | null;
  filesize_approx?: number | null;
}

interface RawYtDlpJson {
  title?: string;
  uploader?: string;
  channel?: string;
  creator?: string;
  thumbnail?: string;
  duration?: number;
  description?: string;
  formats?: RawYtDlpFormat[];
  url?: string;
}

/**
 * Runs `yt-dlp --dump-single-json` with a safe argument array and parses metadata + format list.
 */
export async function extractWithYtDlp(targetUrl: string): Promise<InspectedMedia | null> {
  const ytdlpBin = await resolveYtDlpBinary();
  if (!ytdlpBin) return null;

  return new Promise((resolve) => {
    try {
      const child = spawn(
        ytdlpBin,
        ["--dump-single-json", "--no-warnings", "--no-playlist", targetUrl],
        {
          shell: false,
          windowsHide: true,
        }
      );

      let stdout = "";
      const timer = setTimeout(() => {
        child.kill();
        resolve(null);
      }, 25000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });

      child.on("error", () => {
        clearTimeout(timer);
        resolve(null);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0 || !stdout.trim()) {
          resolve(null);
          return;
        }

        try {
          const data = JSON.parse(stdout) as RawYtDlpJson;
          const formats = Array.isArray(data.formats) ? data.formats : [];
          const options: DownloadOption[] = [];
          const targetHeights = [1080, 720, 480];

          for (const h of targetHeights) {
            const matched = formats
              .filter(
                (f) =>
                  typeof f.height === "number" &&
                  f.height <= h &&
                  f.height >= h - 180 &&
                  f.vcodec !== "none"
              )
              .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];

            const size = matched?.filesize ?? matched?.filesize_approx;
            options.push({
              id: `ytdlp-${h}p`,
              label: `MP4 ${h}p`,
              quality: `${h}p`,
              ext: "mp4",
              type: "video",
              mediaUrl: targetUrl,
              source: "ytdlp",
              sizeText: formatBytesText(size),
            });
          }

          const audioFormat = formats
            .filter((f) => f.vcodec === "none" && f.acodec && f.acodec !== "none")
            .sort((a, b) => (b.filesize ?? 0) - (a.filesize ?? 0))[0];

          options.push({
            id: "ytdlp-mp3",
            label: "MP3 Audio",
            quality: "audio",
            ext: "mp3",
            type: "audio",
            mediaUrl: targetUrl,
            source: "ytdlp",
            sizeText: formatBytesText(audioFormat?.filesize ?? audioFormat?.filesize_approx),
          });

          const description = data.description ?? "";
          const hashtags = Array.from(new Set(description.match(/#[\p{L}\p{N}_]+/gu) ?? [])).slice(
            0,
            15
          );

          resolve({
            url: targetUrl,
            platform: detectPlatform(targetUrl),
            engineMode: "local-ytdlp",
            title: data.title?.trim() || "Media Tanpa Judul",
            author: data.uploader || data.channel || data.creator || "Kreator",
            thumbnail: data.thumbnail || null,
            duration: formatDuration(data.duration),
            description: description.slice(0, 500),
            hashtags,
            options,
          });
        } catch {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function extractMetaTag(html: string, keys: string[]): string | null {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(
        `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
        "i"
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
        "i"
      ),
    ];
    for (const pattern of patterns) {
      const match = pattern.exec(html);
      if (match?.[1]) {
        return decodeHtmlEntities(match[1].trim());
      }
    }
  }
  return null;
}

/**
 * Fetches OpenGraph/Twitter meta tags and oEmbed info from a public webpage.
 */
export async function fetchPageMetadata(targetUrl: string): Promise<PageMetaResult> {
  let title = "";
  let description = "";
  let author = "";
  const images = new Set<string>();
  let videoUrl: string | null = null;

  const platform = detectPlatform(targetUrl);
  try {
    if (platform.id === "youtube") {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (data.title) title = data.title;
        if (data.author_name) author = data.author_name;
        if (data.thumbnail_url) images.add(data.thumbnail_url);
      }
    } else if (platform.id === "tiktok") {
      const res = await fetch(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(targetUrl)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (data.title) title = data.title;
        if (data.author_name) author = data.author_name;
        if (data.thumbnail_url) images.add(data.thumbnail_url);
      }
    }
  } catch {
    // Continue to HTML OpenGraph scraping
  }

  try {
    const res = await fetch(targetUrl, {
      signal: AbortSignal.timeout(10000),
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      },
    });

    if (res.ok) {
      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.includes("text/html") || contentType.includes("application/xhtml")) {
        const html = await res.text();

        if (!title) {
          title =
            extractMetaTag(html, ["og:title", "twitter:title"]) ??
            decodeHtmlEntities(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1]?.trim() ?? "");
        }

        if (!description) {
          description =
            extractMetaTag(html, ["og:description", "twitter:description", "description"]) ?? "";
        }

        if (!author) {
          author =
            extractMetaTag(html, ["author", "og:site_name", "twitter:creator"]) ?? platform.name;
        }

        const ogImage = extractMetaTag(html, ["og:image:secure_url", "og:image"]);
        const twImage = extractMetaTag(html, ["twitter:image", "twitter:image:src"]);
        if (ogImage) images.add(ogImage);
        if (twImage) images.add(twImage);

        const ogVideo = extractMetaTag(html, [
          "og:video:secure_url",
          "og:video:url",
          "og:video",
          "twitter:player:stream",
        ]);
        if (ogVideo && (ogVideo.startsWith("http://") || ogVideo.startsWith("https://"))) {
          videoUrl = ogVideo;
        }
      }
    }
  } catch {
    // Ignore HTML fetch error if oEmbed already gave us partial metadata
  }

  const combinedText = `${title} ${description}`;
  const hashtags = Array.from(new Set(combinedText.match(/#[\p{L}\p{N}_]+/gu) ?? [])).slice(0, 15);

  return {
    title: title || "Media Tanpa Judul",
    description,
    author: author || platform.name,
    images: Array.from(images),
    videoUrl,
    hashtags,
  };
}

interface CobaltApiResponse {
  status?: string;
  url?: string;
  picker?: Array<{ url?: string; type?: string; thumb?: string }>;
}

/**
 * Queries open-source Cobalt resolver endpoints with a 10s timeout as fallback.
 */
export async function resolveWithOpenSourceApi(targetUrl: string): Promise<DownloadOption[]> {
  const endpoints = [
    "https://api.cobalt.tools/",
    "https://cobalt-api.kwiatekmiki.com/",
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: targetUrl,
          videoQuality: "1080",
          filenameStyle: "basic",
        }),
      });

      if (!res.ok) continue;
      const data = (await res.json()) as CobaltApiResponse;

      const options: DownloadOption[] = [];
      if ((data.status === "tunnel" || data.status === "redirect") && data.url) {
        options.push({
          id: "web-mp4-hd",
          label: "MP4 HD (1080p)",
          quality: "1080p",
          ext: "mp4",
          type: "video",
          mediaUrl: data.url,
          source: "direct",
        });
      } else if (data.status === "picker" && Array.isArray(data.picker)) {
        data.picker.forEach((item, idx) => {
          if (item.url) {
            options.push({
              id: `web-picker-${idx}`,
              label: item.type === "photo" ? `Gambar ${idx + 1}` : `Video ${idx + 1}`,
              quality: "HD",
              ext: item.type === "photo" ? "jpg" : "mp4",
              type: item.type === "photo" ? "image" : "video",
              mediaUrl: item.url,
              source: "direct",
            });
          }
        });
      }

      if (options.length > 0) {
        return options;
      }
    } catch {
      // Try next fallback endpoint
    }
  }

  return [];
}
