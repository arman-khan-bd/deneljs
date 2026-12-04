import { eq } from "drizzle-orm";
import { Liquid, type LiquidOptions } from "liquidjs";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { db, schema } from "../db";
import { sanitizeRichHtml } from "../utils/sanitize-html";
import {
  parseThemeConfig,
  THEME_SLUG_PATTERN,
  type ThemeConfig,
  type ThemeLayoutName,
} from "./schema";

const THEME_SLUG_REGEX = new RegExp(THEME_SLUG_PATTERN);

export const THEMES_ROOT = resolve(
  process.env.THEMES_DIR ?? resolve(import.meta.dir, "../../themes"),
);

export interface SiteCategoryItem {
  name: string;
  slug: string;
  post_count?: number;
}

export interface PagePaginationContext {
  page: number;
  per_page: number;
  total_posts: number;
  total_pages: number;
  has_prev: boolean;
  has_next: boolean;
  prev_page: number | null;
  next_page: number | null;
}

export interface SiteTemplateContext {
  title: string;
  tagline?: string;
  logo?: string;
  favicon?: string;
  seo_default_desc?: string;
  active_theme?: string;
  categories?: SiteCategoryItem[];
  user?: {
    name: string;
    role: string;
  } | null;
}

export interface PageTemplateContext {
  title: string;
  slug?: string;
  content?: string;
  excerpt?: string;
  featured_image?: string;
  meta_title?: string;
  meta_description?: string;
  status?: string;
  created_at?: number;
  category_name?: string;
  category_slug?: string;
  author_name?: string;
  search_query?: string;
  current_category?: {
    name: string;
    slug: string;
    description?: string;
  } | null;
  pagination?: PagePaginationContext | null;
}

export interface PostTemplateItem {
  id: number;
  slug: string;
  title: string;
  content: string;
  excerpt?: string;
  featured_image?: string;
  category_name?: string;
  category_slug?: string;
  author_name?: string;
  status: string;
  created_at: number;
}

export interface RenderThemeContext {
  site?: SiteTemplateContext;
  page?: PageTemplateContext | null;
  posts?: PostTemplateItem[];
}

export interface WhitelistedTemplateScope {
  site: {
    title: string;
    tagline: string;
    logo: string;
    favicon: string;
    seo_default_desc: string;
    active_theme: string;
    categories: SiteCategoryItem[];
    user: {
      name: string;
      role: string;
    } | null;
  };
  theme: {
    name: string;
    slug: string;
    version: string;
    author: string;
    description: string;
    settings: Record<string, string>;
  };
  page: PageTemplateContext | null;
  posts: PostTemplateItem[];
}

export interface RendererOptions {
  root?: string | string[];
  partials?: string | string[];
  layouts?: string | string[];
  templates?: Record<string, string>;
  strictVariables?: boolean;
  strictFilters?: boolean;
  outputEscape?: LiquidOptions["outputEscape"];
  cache?: boolean;
  relativeReference?: boolean;
}

interface CachedThemeEntry {
  config: ThemeConfig;
  engine: Liquid;
  layoutsDir: string;
}

const themeCache = new Map<string, CachedThemeEntry>();

/**
 * Verify that a path resolves strictly inside a base directory (including symlinks).
 */
function isPathInsideDirectory(baseDir: string, targetPath: string): boolean {
  if (!existsSync(baseDir) || !existsSync(targetPath)) {
    return false;
  }

  const realBase = realpathSync(baseDir);
  const realTarget = realpathSync(targetPath);
  const basePrefix = realBase.endsWith(sep) ? realBase : `${realBase}${sep}`;
  return realTarget.startsWith(basePrefix);
}

/**
 * Validate a theme slug and resolve its theme directory inside THEMES_ROOT.
 */
export function resolveThemeDirectory(themeSlug: string): string {
  if (!THEME_SLUG_REGEX.test(themeSlug)) {
    throw new Error(`Invalid theme slug: "${themeSlug}".`);
  }

  const themeDir = resolve(THEMES_ROOT, themeSlug);
  if (!isPathInsideDirectory(THEMES_ROOT, themeDir) || !statSync(themeDir).isDirectory()) {
    throw new Error(`Theme "${themeSlug}" was not found.`);
  }

  return themeDir;
}

/**
 * Resolve a static asset path strictly within themes/<slug>/assets/.
 * Returns null if the slug or relative asset path is invalid or escapes the assets root.
 */
export function resolveThemeAssetPath(themeSlug: string, rawAssetPath: string): string | null {
  if (!THEME_SLUG_REGEX.test(themeSlug) || !rawAssetPath) {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawAssetPath);
  } catch {
    return null;
  }

  for (const candidate of [rawAssetPath, decoded]) {
    if (
      !candidate ||
      candidate.includes("\0") ||
      candidate.includes("\\") ||
      candidate.startsWith("/") ||
      /^[a-zA-Z]:/.test(candidate)
    ) {
      return null;
    }

    const segments = candidate.split("/");
    if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
      return null;
    }
  }

  const assetsDir = resolve(THEMES_ROOT, themeSlug, "assets");
  const targetPath = resolve(assetsDir, decoded);

  if (!isPathInsideDirectory(THEMES_ROOT, assetsDir)) {
    return null;
  }
  if (!isPathInsideDirectory(assetsDir, targetPath)) {
    return null;
  }
  if (!statSync(targetPath).isFile()) {
    return null;
  }

  return realpathSync(targetPath);
}

/**
 * Create a configured LiquidJS engine instance with prototype isolation and HTML escaping.
 */
export function createRenderer(options: RendererOptions = {}): Liquid {
  const liquidOptions: LiquidOptions = {
    extname: ".liquid",
    ownPropertyOnly: true,
    strictVariables: options.strictVariables ?? false,
    strictFilters: options.strictFilters ?? true,
    outputEscape: options.outputEscape ?? "escape",
    cache: options.cache ?? false,
    relativeReference: options.relativeReference ?? false,
  };

  if (options.templates) {
    liquidOptions.templates = options.templates;
  } else {
    if (options.root) {
      liquidOptions.root = options.root;
    }
    if (options.layouts) {
      liquidOptions.layouts = options.layouts;
    }
    if (options.partials) {
      liquidOptions.partials = options.partials;
    }
  }

  return new Liquid(liquidOptions);
}

/**
 * Render an inline Liquid template string against the provided scope object.
 */
export async function renderTemplate(
  template: string,
  scope: Record<string, unknown> = {},
  options: RendererOptions = {},
): Promise<string> {
  const engine = createRenderer(options);
  return String(await engine.parseAndRender(template, scope));
}

function loadThemeEntry(themeSlug: string): CachedThemeEntry {
  const cached = themeCache.get(themeSlug);
  if (cached) {
    return cached;
  }

  const themeDir = resolveThemeDirectory(themeSlug);
  const manifestPath = join(themeDir, "theme.json");
  if (!isPathInsideDirectory(themeDir, manifestPath) || !statSync(manifestPath).isFile()) {
    throw new Error(`Missing theme.json for theme "${themeSlug}".`);
  }

  const rawManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  const config = parseThemeConfig(rawManifest);
  if (config.slug !== themeSlug) {
    throw new Error(
      `Theme manifest slug "${config.slug}" does not match directory "${themeSlug}".`,
    );
  }

  const layoutsDir = resolve(themeDir, "layouts");
  const partialsDir = resolve(themeDir, "partials");

  if (!isPathInsideDirectory(themeDir, layoutsDir) || !statSync(layoutsDir).isDirectory()) {
    throw new Error(`Missing layouts directory for theme "${themeSlug}".`);
  }

  const roots = [layoutsDir];
  const partialsDirs: string[] = [];
  if (isPathInsideDirectory(themeDir, partialsDir) && statSync(partialsDir).isDirectory()) {
    roots.push(partialsDir);
    partialsDirs.push(partialsDir);
  }

  const engine = createRenderer({
    root: roots,
    layouts: [layoutsDir],
    partials: partialsDirs,
    strictVariables: false,
    strictFilters: true,
    outputEscape: "escape",
    cache: true,
    relativeReference: false,
  });

  const entry: CachedThemeEntry = { config, engine, layoutsDir };
  themeCache.set(themeSlug, entry);
  return entry;
}

/**
 * Evict parsed templates and manifest cache for a specific theme slug.
 */
export function clearThemeCache(slug: string): void {
  themeCache.delete(slug);
}

/**
 * Evict all cached theme engines.
 */
export function clearAllThemeCaches(): void {
  themeCache.clear();
}

/**
 * Merge theme.json setting defaults with stored custom_settings_json overrides.
 */
export function mergeThemeSettings(
  config: ThemeConfig,
  customSettingsJson?: string | null,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const field of config.settings) {
    merged[field.key] = field.default;
  }

  if (!customSettingsJson) {
    return merged;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(customSettingsJson);
  } catch {
    return merged;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return merged;
  }

  const overrides = parsed as Record<string, unknown>;
  for (const field of config.settings) {
    if (!Object.hasOwn(overrides, field.key)) {
      continue;
    }
    const value = overrides[field.key];
    if (typeof value !== "string") {
      continue;
    }
    if (field.type === "color" && !/^[a-zA-Z0-9#(),.%\s-]+$/.test(value)) {
      continue;
    }
    if (field.type === "select" && field.options && !field.options.includes(value)) {
      continue;
    }
    merged[field.key] = value;
  }

  return merged;
}

function buildWhitelistedScope(
  themeSlug: string,
  config: ThemeConfig,
  mergedSettings: Record<string, string>,
  context: RenderThemeContext,
): WhitelistedTemplateScope {
  const site = {
    title: context.site ? String(context.site.title) : config.name,
    tagline: context.site?.tagline ? String(context.site.tagline) : "",
    logo: context.site?.logo ? String(context.site.logo) : "",
    favicon: context.site?.favicon ? String(context.site.favicon) : "",
    seo_default_desc: context.site?.seo_default_desc
      ? String(context.site.seo_default_desc)
      : "",
    active_theme: context.site?.active_theme ? String(context.site.active_theme) : themeSlug,
    categories: Array.isArray(context.site?.categories)
      ? context.site.categories.map((cat) => ({
          name: String(cat.name),
          slug: String(cat.slug),
          ...(cat.post_count !== undefined ? { post_count: Number(cat.post_count) } : {}),
        }))
      : [],
    user: context.site?.user
      ? {
          name: String(context.site.user.name),
          role: String(context.site.user.role),
        }
      : null,
  };

  const page: PageTemplateContext | null = context.page
    ? {
        title: String(context.page.title),
        ...(context.page.slug !== undefined ? { slug: String(context.page.slug) } : {}),
        ...(context.page.content !== undefined
          ? { content: sanitizeRichHtml(String(context.page.content)) }
          : {}),
        ...(context.page.excerpt !== undefined ? { excerpt: String(context.page.excerpt) } : {}),
        ...(context.page.featured_image !== undefined
          ? { featured_image: String(context.page.featured_image) }
          : {}),
        ...(context.page.meta_title !== undefined
          ? { meta_title: String(context.page.meta_title) }
          : {}),
        ...(context.page.meta_description !== undefined
          ? { meta_description: String(context.page.meta_description) }
          : {}),
        ...(context.page.status !== undefined ? { status: String(context.page.status) } : {}),
        ...(context.page.created_at !== undefined
          ? { created_at: Number(context.page.created_at) }
          : {}),
        ...(context.page.category_name !== undefined
          ? { category_name: String(context.page.category_name) }
          : {}),
        ...(context.page.category_slug !== undefined
          ? { category_slug: String(context.page.category_slug) }
          : {}),
        ...(context.page.author_name !== undefined
          ? { author_name: String(context.page.author_name) }
          : {}),
        ...(context.page.search_query !== undefined
          ? { search_query: String(context.page.search_query) }
          : {}),
        ...(context.page.current_category
          ? {
              current_category: {
                name: String(context.page.current_category.name),
                slug: String(context.page.current_category.slug),
                ...(context.page.current_category.description !== undefined
                  ? { description: String(context.page.current_category.description) }
                  : {}),
              },
            }
          : {}),
        ...(context.page.pagination
          ? {
              pagination: {
                page: Number(context.page.pagination.page),
                per_page: Number(context.page.pagination.per_page),
                total_posts: Number(context.page.pagination.total_posts),
                total_pages: Number(context.page.pagination.total_pages),
                has_prev: Boolean(context.page.pagination.has_prev),
                has_next: Boolean(context.page.pagination.has_next),
                prev_page:
                  context.page.pagination.prev_page !== null
                    ? Number(context.page.pagination.prev_page)
                    : null,
                next_page:
                  context.page.pagination.next_page !== null
                    ? Number(context.page.pagination.next_page)
                    : null,
              },
            }
          : {}),
      }
    : null;

  const posts: PostTemplateItem[] = Array.isArray(context.posts)
    ? context.posts.map((post) => ({
        id: Number(post.id),
        slug: String(post.slug),
        title: String(post.title),
        content: sanitizeRichHtml(String(post.content)),
        ...(post.excerpt !== undefined ? { excerpt: String(post.excerpt) } : {}),
        ...(post.featured_image !== undefined
          ? { featured_image: String(post.featured_image) }
          : {}),
        ...(post.category_name !== undefined
          ? { category_name: String(post.category_name) }
          : {}),
        ...(post.category_slug !== undefined
          ? { category_slug: String(post.category_slug) }
          : {}),
        ...(post.author_name !== undefined ? { author_name: String(post.author_name) } : {}),
        status: String(post.status),
        created_at: Number(post.created_at),
      }))
    : [];

  return {
    site,
    theme: {
      name: config.name,
      slug: config.slug,
      version: config.version,
      author: config.author,
      description: config.description,
      settings: mergedSettings,
    },
    page,
    posts,
  };
}

/**
 * Render a named layout for a theme with SQLite custom settings and a strictly whitelisted context.
 */
export async function renderThemePage(
  themeSlug: string,
  layoutName: ThemeLayoutName,
  context: RenderThemeContext = {},
): Promise<string> {
  const { config, engine, layoutsDir } = loadThemeEntry(themeSlug);
  const layoutFilename = config.layouts[layoutName];
  const layoutPath = resolve(layoutsDir, layoutFilename);

  if (!isPathInsideDirectory(layoutsDir, layoutPath) || !statSync(layoutPath).isFile()) {
    throw new Error(`Layout "${layoutName}" (${layoutFilename}) not found in theme "${themeSlug}".`);
  }

  const themeRow = db
    .select({ custom_settings_json: schema.themes.custom_settings_json })
    .from(schema.themes)
    .where(eq(schema.themes.slug, themeSlug))
    .get();

  const mergedSettings = mergeThemeSettings(config, themeRow?.custom_settings_json);
  const scope = buildWhitelistedScope(themeSlug, config, mergedSettings, context);

  return String(await engine.renderFile(layoutFilename, scope));
}
