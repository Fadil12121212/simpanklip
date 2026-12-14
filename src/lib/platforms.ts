export type PlatformId =
  | "youtube"
  | "tiktok"
  | "instagram"
  | "facebook"
  | "twitter"
  | "pinterest"
  | "reddit"
  | "capcut"
  | "web";

export interface PlatformInfo {
  id: PlatformId;
  name: string;
  badgeColor: string;
}

export type UrlValidationResult =
  | { valid: true; url: URL }
  | { valid: false; error: string };

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
  "::",
  "[::]",
]);

/**
 * Checks whether a hostname or IPv4/IPv6 literal points to a local or private network.
 */
export function isPrivateOrLocalHost(rawHostname: string): boolean {
  const hostname = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) return true;

  if (BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_HOSTNAMES.has(`[${hostname}]`)) {
    return true;
  }

  if (
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    return true;
  }

  // IPv4 private & loopback ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4Match) {
    const [, aStr, bStr, cStr, dStr] = ipv4Match;
    const octets = [Number(aStr), Number(bStr), Number(cStr), Number(dStr)];
    if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  }

  // IPv6 loopback / ULA / link-local / IPv4-mapped loopback
  if (hostname.includes(":")) {
    if (
      hostname === "::1" ||
      hostname === "::" ||
      hostname.startsWith("fc") ||
      hostname.startsWith("fd") ||
      hostname.startsWith("fe80") ||
      hostname.startsWith("::ffff:127.") ||
      hostname.startsWith("::ffff:10.") ||
      hostname.startsWith("::ffff:192.168.") ||
      hostname.startsWith("::ffff:172.")
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates that a URL is well-formed, uses http/https, and does not target local/private networks.
 */
export function validateSafePublicUrl(rawUrl: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "Masukkan tautan URL terlebih dahulu." };
  }

  if (trimmed.length > 2048) {
    return {
      valid: false,
      error: "Tautan URL melebihi batas panjang maksimum (2048 karakter).",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: "Format URL tidak valid. Pastikan diawali dengan https:// atau http://.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      error: "Protokol tidak didukung. Gunakan tautan http:// atau https://.",
    };
  }

  if (isPrivateOrLocalHost(parsed.hostname)) {
    return {
      valid: false,
      error: "Tautan jaringan lokal atau alamat IP privat tidak diizinkan.",
    };
  }

  return { valid: true, url: parsed };
}

function hostMatches(hostname: string, domains: string[]): boolean {
  const clean = hostname.toLowerCase().replace(/^www\./, "");
  return domains.some((domain) => clean === domain || clean.endsWith(`.${domain}`));
}

/**
 * Detects the social/media platform from a URL or raw URL string.
 */
export function detectPlatform(input: string | URL): PlatformInfo {
  let urlObj: URL | null = null;
  if (typeof input === "string") {
    try {
      urlObj = new URL(input.trim());
    } catch {
      return { id: "web", name: "Web Umum", badgeColor: "zinc" };
    }
  } else {
    urlObj = input;
  }

  const host = urlObj.hostname.toLowerCase();
  const path = urlObj.pathname.toLowerCase();

  if (
    hostMatches(host, ["youtube.com", "youtu.be", "youtube-nocookie.com"]) ||
    (host.includes("youtube") && path.includes("/shorts"))
  ) {
    return { id: "youtube", name: "YouTube", badgeColor: "rose" };
  }

  if (hostMatches(host, ["tiktok.com", "vt.tiktok.com", "vm.tiktok.com"])) {
    return { id: "tiktok", name: "TikTok", badgeColor: "zinc" };
  }

  if (hostMatches(host, ["instagram.com", "instagr.am"])) {
    return { id: "instagram", name: "Instagram", badgeColor: "rose" };
  }

  if (hostMatches(host, ["facebook.com", "fb.watch", "fb.com"])) {
    return { id: "facebook", name: "Facebook", badgeColor: "zinc" };
  }

  if (hostMatches(host, ["x.com", "twitter.com", "mobile.twitter.com", "t.co"])) {
    return { id: "twitter", name: "X / Twitter", badgeColor: "zinc" };
  }

  if (hostMatches(host, ["pinterest.com", "pin.it", "id.pinterest.com"])) {
    return { id: "pinterest", name: "Pinterest", badgeColor: "rose" };
  }

  if (hostMatches(host, ["reddit.com", "redd.it", "old.reddit.com"])) {
    return { id: "reddit", name: "Reddit", badgeColor: "zinc" };
  }

  if (hostMatches(host, ["capcut.com"])) {
    return { id: "capcut", name: "CapCut", badgeColor: "zinc" };
  }

  return { id: "web", name: "Web Umum", badgeColor: "zinc" };
}

/**
 * Extracts an 11-character YouTube video ID from standard watch, shorts, embed, or youtu.be URLs.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl.trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, "");

    if (host === "youtu.be") {
      const candidate = url.pathname.split("/").filter(Boolean)[0] ?? "";
      return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
    }

    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      const vParam = url.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }

      const parts = url.pathname.split("/").filter(Boolean);
      const markerIndex = parts.findIndex((seg) =>
        ["shorts", "embed", "live", "v"].includes(seg)
      );
      if (markerIndex !== -1 && parts[markerIndex + 1]) {
        const candidate = parts[markerIndex + 1];
        return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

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
