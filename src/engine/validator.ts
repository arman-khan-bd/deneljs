import type { Unzipped } from "fflate";
import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, posix, resolve, sep } from "node:path";
import { db, schema } from "../db";
import {
  clearThemeCache,
  createRenderer,
  mergeThemeSettings,
  THEMES_ROOT,
} from "./renderer";
import { extractZipSafely } from "./sandbox";
import {
  getThemeConfigErrors,
  type ThemeConfig,
  type ThemeSettingField,
} from "./schema";

export const MAX_THEME_ZIP_BYTES = 10 * 1024 * 1024;
export const MAX_THEME_ZIP_FILES = 100;

export const ALLOWED_THEME_EXTENSIONS = new Set([
  ".liquid",
  ".json",
  ".css",
  ".webp",
  ".png",
  ".jpg",
  ".jpeg",
  ".woff2",
]);

export const REQUIRED_THEME_FILES = [
  "theme.json",
  "layouts/base.liquid",
  "layouts/home.liquid",
  "layouts/post.liquid",
] as const;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface InstalledThemeSummary {
  id: number;
  slug: string;
  name: string;
  version: string;
  author: string;
  config: ThemeConfig;
  customSettings: Record<string, string>;
  resolvedSettings: Record<string, string>;
  fileCount: number;
}

export interface ThemeUploadResult {
  valid: boolean;
  errors: string[];
  theme?: InstalledThemeSummary;
}

export interface SettingsValidationResult {
  valid: boolean;
  errors: string[];
  customSettings: Record<string, string>;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Validate a parsed theme.json payload against ThemeConfigSchema and semantic rules.
 */
export function validateThemeConfig(config: unknown): ValidationResult {
  const errors = getThemeConfigErrors(config);
  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const parsed = config as ThemeConfig;
  const seenKeys = new Set<string>();

  for (const field of parsed.settings) {
    if (seenKeys.has(field.key)) {
      errors.push(`Duplicate setting key: "${field.key}".`);
    }
    seenKeys.add(field.key);

    if (field.type === "select") {
      if (!field.options || field.options.length === 0) {
        errors.push(`Select setting "${field.key}" must define non-empty options.`);
      } else if (!field.options.includes(field.default)) {
        errors.push(`Select setting "${field.key}" default must match one of its options.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Validate and merge incoming theme setting overrides against theme.json declarations.
 */
export function validateThemeSettingsOverrides(
  config: ThemeConfig,
  payload: unknown,
  existingOverrides: Record<string, string> = {},
): SettingsValidationResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      valid: false,
      errors: ["Request body must be a JSON object of setting key-value pairs."],
      customSettings: existingOverrides,
    };
  }

  const fieldMap = new Map<string, ThemeSettingField>(
    config.settings.map((field) => [field.key, field]),
  );
  const nextOverrides: Record<string, string> = { ...existingOverrides };
  const errors: string[] = [];

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const field = fieldMap.get(key);
    if (!field) {
      errors.push(`Unknown setting key "${key}" for theme "${config.slug}".`);
      continue;
    }

    if (value === null) {
      delete nextOverrides[key];
      continue;
    }

    if (typeof value !== "string") {
      errors.push(`Setting "${key}" must be a string (or null to reset to default).`);
      continue;
    }

    if (field.type === "color" && !/^[a-zA-Z0-9#(),.%\s-]+$/.test(value)) {
      errors.push(`Setting "${key}" contains an invalid CSS color value.`);
      continue;
    }

    if (field.type === "select" && (!field.options || !field.options.includes(value))) {
      errors.push(
        `Setting "${key}" must be one of: ${(field.options ?? []).join(", ")}.`,
      );
      continue;
    }

    nextOverrides[key] = value;
  }

  return {
    valid: errors.length === 0,
    errors,
    customSettings: nextOverrides,
  };
}

function validateRequiredFilesAndLayouts(
  entries: Unzipped,
): string | null {
  for (const requiredPath of REQUIRED_THEME_FILES) {
    if (!Object.hasOwn(entries, requiredPath)) {
      return `Missing required theme file: "${requiredPath}".`;
    }
  }
  return null;
}

function parseManifestEntry(rawBytes: Uint8Array): { config?: ThemeConfig; errors: string[] } {
  let text: string;
  try {
    text = utf8Decoder.decode(rawBytes);
  } catch {
    return { errors: ["theme.json must be valid UTF-8 text."] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Invalid JSON";
    return { errors: [`Failed to parse theme.json: ${detail}`] };
  }

  const check = validateThemeConfig(parsed);
  if (!check.valid) {
    return { errors: check.errors };
  }

  return { config: parsed as ThemeConfig, errors: [] };
}

function preParseLiquidTemplates(entries: Unzipped): string | null {
  const parserEngine = createRenderer({
    strictVariables: false,
    strictFilters: true,
    outputEscape: "escape",
  });

  const paths = Object.keys(entries).sort();
  for (const entryPath of paths) {
    if (posix.extname(entryPath).toLowerCase() !== ".liquid") {
      continue;
    }

    const bytes = entries[entryPath];
    if (!bytes) {
      continue;
    }

    let source: string;
    try {
      source = utf8Decoder.decode(bytes);
    } catch {
      return `Template "${entryPath}" must be valid UTF-8 text.`;
    }

    try {
      parserEngine.parse(source, entryPath);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return `Liquid syntax error in "${entryPath}": ${detail}`;
    }
  }

  return null;
}

function writeThemeFilesAtomically(slug: string, entries: Unzipped): void {
  mkdirSync(THEMES_ROOT, { recursive: true });
  const targetDir = resolve(THEMES_ROOT, slug);
  const themesPrefix = THEMES_ROOT.endsWith(sep) ? THEMES_ROOT : `${THEMES_ROOT}${sep}`;
  if (!targetDir.startsWith(themesPrefix)) {
    throw new Error(`Invalid target directory for theme "${slug}".`);
  }

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const stagingDir = resolve(THEMES_ROOT, `.staging-${slug}-${suffix}`);
  const backupDir = resolve(THEMES_ROOT, `.backup-${slug}-${suffix}`);

  mkdirSync(stagingDir, { recursive: true });

  try {
    const stagingPrefix = `${stagingDir}${sep}`;
    for (const [entryPath, content] of Object.entries(entries)) {
      const destPath = resolve(stagingDir, entryPath);
      if (!destPath.startsWith(stagingPrefix)) {
        throw new Error(`Resolved path escapes staging directory: "${entryPath}".`);
      }
      mkdirSync(dirname(destPath), { recursive: true });
      writeFileSync(destPath, content);
    }

    const hadExisting = existsSync(targetDir);
    if (hadExisting) {
      renameSync(targetDir, backupDir);
    }

    try {
      renameSync(stagingDir, targetDir);
    } catch (swapErr) {
      if (hadExisting && existsSync(backupDir) && !existsSync(targetDir)) {
        renameSync(backupDir, targetDir);
      }
      throw swapErr;
    }

    if (hadExisting && existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }
  } catch (err) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Validate an uploaded theme .zip archive in memory, install it to themes/<slug>/,
 * upsert its SQLite record, and clear the renderer cache for that slug.
 */
export function validateAndInstallThemeZip(zipBytes: Uint8Array): ThemeUploadResult {
  if (!(zipBytes instanceof Uint8Array)) {
    return { valid: false, errors: ["Expected binary Uint8Array zip payload."] };
  }
  if (zipBytes.byteLength === 0) {
    return { valid: false, errors: ["Uploaded zip archive is empty."] };
  }
  if (zipBytes.byteLength > MAX_THEME_ZIP_BYTES) {
    return {
      valid: false,
      errors: [`Zip archive exceeds maximum allowed size of 10MB (${MAX_THEME_ZIP_BYTES} bytes).`],
    };
  }

  let entries: Unzipped;
  try {
    entries = extractZipSafely(zipBytes, {
      maxZipBytes: MAX_THEME_ZIP_BYTES,
      maxFiles: MAX_THEME_ZIP_FILES,
      validateEntry(file) {
        const ext = posix.extname(file.name).toLowerCase();
        if (!ALLOWED_THEME_EXTENSIONS.has(ext)) {
          throw new Error(
            `Disallowed file extension in "${file.name}". Allowed extensions: ${Array.from(ALLOWED_THEME_EXTENSIONS).join(", ")}.`,
          );
        }
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to extract zip archive.";
    return { valid: false, errors: [message] };
  }

  const missingError = validateRequiredFilesAndLayouts(entries);
  if (missingError) {
    return { valid: false, errors: [missingError] };
  }

  const manifestResult = parseManifestEntry(entries["theme.json"]!);
  if (!manifestResult.config) {
    return { valid: false, errors: manifestResult.errors };
  }
  const config = manifestResult.config;

  for (const key of ["home", "post"] as const) {
    const layoutEntry = `layouts/${config.layouts[key]}`;
    if (!Object.hasOwn(entries, layoutEntry)) {
      return {
        valid: false,
        errors: [`theme.json references missing layout file "${layoutEntry}".`],
      };
    }
  }

  const liquidError = preParseLiquidTemplates(entries);
  if (liquidError) {
    return { valid: false, errors: [liquidError] };
  }

  writeThemeFilesAtomically(config.slug, entries);

  const configJson = JSON.stringify(config);
  const row = db
    .insert(schema.themes)
    .values({
      slug: config.slug,
      name: config.name,
      version: config.version,
      author: config.author,
      config_json: configJson,
      custom_settings_json: "{}",
    })
    .onConflictDoUpdate({
      target: schema.themes.slug,
      set: {
        name: config.name,
        version: config.version,
        author: config.author,
        config_json: configJson,
      },
    })
    .returning()
    .get();

  clearThemeCache(config.slug);

  let customOverrides: Record<string, string> = {};
  try {
    const parsed = JSON.parse(row.custom_settings_json) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      customOverrides = parsed as Record<string, string>;
    }
  } catch {
    customOverrides = {};
  }

  return {
    valid: true,
    errors: [],
    theme: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      version: row.version,
      author: row.author,
      config,
      customSettings: customOverrides,
      resolvedSettings: mergeThemeSettings(config, JSON.stringify(customOverrides)),
      fileCount: Object.keys(entries).length,
    },
  };
}
