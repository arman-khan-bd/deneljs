import { Elysia } from "elysia";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  ".webp",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".pdf",
]);

export const MAX_MEDIA_UPLOAD_BYTES = 15 * 1024 * 1024;

export function getUploadsRoot(): string {
  return resolve(process.env.UPLOADS_DIR ?? resolve(import.meta.dir, "../../public/uploads"));
}

/**
 * Sanitize an uploaded filename and verify its extension is on the strict allowlist.
 */
export function buildSafeUploadFilename(originalName: string): {
  filename: string;
  originalName: string;
  ext: string;
} | null {
  const cleanedOriginal = originalName.replace(/\\/g, "/").split("/").pop()?.trim() ?? "";
  if (!cleanedOriginal) {
    return null;
  }

  const ext = extname(cleanedOriginal).toLowerCase();
  if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return null;
  }

  const rawBase = cleanedOriginal.slice(0, cleanedOriginal.length - ext.length);
  const safeBase =
    rawBase
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "upload";

  const unique = randomUUID().slice(0, 8);
  const filename = `${Date.now()}-${unique}-${safeBase}${ext}`;
  return { filename, originalName: cleanedOriginal, ext };
}

/**
 * Resolve a static upload path strictly inside public/uploads/ with traversal checks.
 */
export function resolveSafeUploadPath(rawPath: string): string | null {
  if (!rawPath) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  for (const candidate of [rawPath, decoded]) {
    if (
      !candidate ||
      candidate.includes("\0") ||
      candidate.includes("\\") ||
      candidate.includes("/") ||
      candidate.includes("..") ||
      candidate === "." ||
      /^[a-zA-Z]:/.test(candidate)
    ) {
      return null;
    }
  }

  const uploadsRoot = getUploadsRoot();
  mkdirSync(uploadsRoot, { recursive: true });

  const targetPath = resolve(uploadsRoot, decoded);
  if (!existsSync(targetPath)) {
    return null;
  }

  const realRoot = realpathSync(uploadsRoot);
  const realTarget = realpathSync(targetPath);
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;

  if (!realTarget.startsWith(prefix) || !statSync(realTarget).isFile()) {
    return null;
  }

  return realTarget;
}

/**
 * Public static file route for serving uploaded media at /uploads/*.
 */
export const publicUploadsRoute = new Elysia().get("/uploads/*", ({ params }) => {
  const filePath = resolveSafeUploadPath(params["*"] ?? "");
  if (!filePath) {
    return new Response("File not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const file = Bun.file(filePath);
  return new Response(file, {
    headers: {
      "content-type": file.type || "application/octet-stream",
      "x-content-type-options": "nosniff",
    },
  });
});
