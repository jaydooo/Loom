import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { getLocalAssetPath } from "@/lib/storage/file-store";

const CONTENT_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".webm": "audio/webm",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ storyId: string; filename: string }> }
) {
  const { storyId, filename } = await context.params;
  const fullPath = getLocalAssetPath(storyId, filename);
  if (!fullPath) {
    return NextResponse.json({ error: "Invalid asset path." }, { status: 400 });
  }

  try {
    const buffer = await fs.readFile(fullPath);
    const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase();
    const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return NextResponse.json({ error: "Asset not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to read asset." }, { status: 500 });
  }
}
