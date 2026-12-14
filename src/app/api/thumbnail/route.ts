import { NextRequest, NextResponse } from "next/server";
import {
  detectPlatform,
  extractYouTubeVideoId,
  validateSafePublicUrl,
} from "@/lib/platforms";
import { fetchPageMetadata } from "@/lib/mediaExtractor";

export interface ThumbnailVariant {
  id: string;
  label: string;
  resolution: string;
  url: string;
  ext: "jpg" | "png";
  available: boolean;
  status: number;
}

async function checkImageStatus(url: string): Promise<number> {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 405) {
      const getRes = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(5000),
      });
      return getRes.status;
    }
    return res.status;
  } catch {
    return 0;
  }
}

export async function POST(req: NextRequest) {
  let rawUrl = "";
  try {
    const body = (await req.json()) as { url?: unknown };
    rawUrl = typeof body.url === "string" ? body.url : "";
  } catch {
    return NextResponse.json(
      { error: "Permintaan JSON tidak valid." },
      { status: 400 }
    );
  }

  const validation = validateSafePublicUrl(rawUrl);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const targetUrl = validation.url.toString();
  const platform = detectPlatform(validation.url);
  const ytId = extractYouTubeVideoId(targetUrl);

  const meta = await fetchPageMetadata(targetUrl);

  if (ytId) {
    const candidates = [
      {
        id: "yt-maxres",
        label: "Max HD",
        resolution: "1280×720",
        url: `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`,
      },
      {
        id: "yt-sd",
        label: "SD",
        resolution: "640×480",
        url: `https://i.ytimg.com/vi/${ytId}/sddefault.jpg`,
      },
      {
        id: "yt-hq",
        label: "HQ",
        resolution: "480×360",
        url: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      },
    ];

    const thumbnails: ThumbnailVariant[] = await Promise.all(
      candidates.map(async (item) => {
        const status = await checkImageStatus(item.url);
        return {
          ...item,
          ext: "jpg" as const,
          available: status === 200,
          status,
        };
      })
    );

    return NextResponse.json({
      url: targetUrl,
      platform,
      title: meta.title,
      description: meta.description,
      author: meta.author,
      hashtags: meta.hashtags,
      thumbnails,
    });
  }

  if (meta.images.length === 0) {
    return NextResponse.json(
      {
        error:
          "Tidak ditemukan gambar sampul (og:image / twitter:image) pada tautan tersebut atau halaman memblokir akses.",
      },
      { status: 422 }
    );
  }

  const thumbnails: ThumbnailVariant[] = await Promise.all(
    meta.images.map(async (imgUrl, index) => {
      const status = await checkImageStatus(imgUrl);
      const isPng = imgUrl.toLowerCase().includes(".png");
      return {
        id: `og-thumb-${index}`,
        label: index === 0 ? "Sampul Utama (OG)" : `Sampul Alternatif ${index + 1}`,
        resolution: "Asli",
        url: imgUrl,
        ext: isPng ? ("png" as const) : ("jpg" as const),
        available: status === 200 || status === 0,
        status,
      };
    })
  );

  return NextResponse.json({
    url: targetUrl,
    platform,
    title: meta.title,
    description: meta.description,
    author: meta.author,
    hashtags: meta.hashtags,
    thumbnails,
  });
}
