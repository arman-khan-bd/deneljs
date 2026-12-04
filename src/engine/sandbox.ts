import { unzipSync, type UnzipFileInfo, type Unzipped } from "fflate";

export interface ZipExtractionOptions {
  maxZipBytes?: number;
  maxFiles?: number;
  maxFileSizeBytes?: number;
  maxTotalSizeBytes?: number;
  validateEntry?: (file: UnzipFileInfo) => void;
}

const DEFAULT_MAX_ZIP_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_FILES = 100;
const DEFAULT_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_SIZE_BYTES = 50 * 1024 * 1024;

/**
 * Reject archive entry paths that contain traversal sequences, leading slashes, or backslashes.
 */
export function isSafeArchivePath(entryName: string): boolean {
  if (
    !entryName ||
    entryName.includes("\0") ||
    entryName.includes("\\") ||
    entryName.includes("..")
  ) {
    return false;
  }

  if (entryName.startsWith("/") || /^[a-zA-Z]:/.test(entryName)) {
    return false;
  }

  const trimmed = entryName.endsWith("/") ? entryName.slice(0, -1) : entryName;
  if (!trimmed) {
    return false;
  }

  const segments = trimmed.split("/");
  return !segments.some((segment) => segment === "" || segment === ".");
}

/**
 * Safely decompress a ZIP archive in memory with path-traversal, file-count, and size bounds.
 */
export function extractZipSafely(
  archiveBytes: Uint8Array,
  options: ZipExtractionOptions = {},
): Unzipped {
  const maxZipBytes = options.maxZipBytes ?? DEFAULT_MAX_ZIP_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const maxTotalSizeBytes = options.maxTotalSizeBytes ?? DEFAULT_MAX_TOTAL_SIZE_BYTES;

  if (archiveBytes.byteLength === 0) {
    throw new Error("Zip archive is empty.");
  }
  if (archiveBytes.byteLength > maxZipBytes) {
    throw new Error(
      `Zip archive size (${archiveBytes.byteLength} bytes) exceeds maximum allowed (${maxZipBytes} bytes).`,
    );
  }

  let fileCount = 0;
  let totalSize = 0;

  const entries = unzipSync(archiveBytes, {
    filter(file: UnzipFileInfo): boolean {
      if (!isSafeArchivePath(file.name)) {
        throw new Error(`Unsafe archive entry path: "${file.name}".`);
      }

      if (file.name.endsWith("/")) {
        return false;
      }

      fileCount += 1;
      if (fileCount > maxFiles) {
        throw new Error(`Archive exceeds maximum file limit of ${maxFiles} files.`);
      }

      if (file.originalSize > maxFileSizeBytes) {
        throw new Error(`Archive entry "${file.name}" exceeds max file size.`);
      }

      totalSize += file.originalSize;
      if (totalSize > maxTotalSizeBytes) {
        throw new Error(`Archive exceeds maximum total uncompressed size.`);
      }

      options.validateEntry?.(file);
      return true;
    },
  });

  // Verify actual decompressed byte lengths in case ZIP header sizes were spoofed.
  let actualTotal = 0;
  for (const [name, content] of Object.entries(entries)) {
    if (content.byteLength > maxFileSizeBytes) {
      throw new Error(`Decompressed entry "${name}" exceeds max file size.`);
    }
    actualTotal += content.byteLength;
    if (actualTotal > maxTotalSizeBytes) {
      throw new Error(`Decompressed archive exceeds maximum total size.`);
    }
  }

  return entries;
}
