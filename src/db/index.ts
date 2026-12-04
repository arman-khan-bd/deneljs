import { Database } from "bun:sqlite";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema";

const DEFAULT_DB_PATH = resolve(process.cwd(), "data/app.db");
const MIGRATIONS_DIR = resolve(import.meta.dir, "../../drizzle");

function resolveDatabasePath(): string {
  const configured = process.env.DATABASE_URL?.trim();
  if (!configured) {
    return DEFAULT_DB_PATH;
  }
  if (configured === ":memory:") {
    return configured;
  }
  return configured.startsWith("file:") ? configured.slice("file:".length) : configured;
}

function createSqliteClient(): Database {
  const dbPath = resolveDatabasePath();
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const client = new Database(dbPath, { create: true });
  if (dbPath !== ":memory:") {
    client.run("PRAGMA journal_mode = WAL;");
  }
  client.run("PRAGMA foreign_keys = ON;");
  return client;
}

export const sqlite = createSqliteClient();
export const db = drizzle(sqlite, { schema });
export { schema };

export const PUBLIC_SETTING_KEYS = [
  "site_title",
  "site_tagline",
  "site_logo",
  "favicon",
  "posts_per_page",
  "active_theme",
  "seo_default_desc",
  "ai_provider",
  "ai_model",
  "ai_enabled",
] as const;

export interface SiteSettingsMap {
  site_title: string;
  site_tagline: string;
  site_logo: string;
  favicon: string;
  posts_per_page: number;
  active_theme: string;
  seo_default_desc: string;
  ai_provider: string;
  ai_model: string;
  ai_enabled: boolean;
}

const DEFAULT_SETTINGS: schema.NewSetting[] = [
  { key: "site_title", value: "My Agentic Site" },
  { key: "site_tagline", value: "Built with Bun, ElysiaJS, Drizzle ORM, and LiquidJS" },
  { key: "site_logo", value: "" },
  { key: "favicon", value: "" },
  { key: "posts_per_page", value: "10" },
  { key: "active_theme", value: "default" },
  { key: "seo_default_desc", value: "A fast, AI-native CMS powered by Bun and ElysiaJS." },
  { key: "ai_provider", value: "openai-compatible" },
  { key: "ai_model", value: "gpt-4o-mini" },
  { key: "ai_enabled", value: "true" },
];

const DEFAULT_CATEGORIES: schema.NewCategory[] = [
  {
    name: "General",
    slug: "general",
    description: "General articles and platform guides.",
  },
  {
    name: "News",
    slug: "news",
    description: "Product updates and announcements.",
  },
];

let cachedSiteSettings: SiteSettingsMap | null = null;

export function clearSiteSettingsCache(): void {
  cachedSiteSettings = null;
}

export function getSiteSettings(): SiteSettingsMap {
  if (cachedSiteSettings) {
    return cachedSiteSettings;
  }

  const rows = db
    .select()
    .from(schema.settings)
    .where(inArray(schema.settings.key, [...PUBLIC_SETTING_KEYS]))
    .all();

  const map = new Map(rows.map((row) => [row.key, row.value]));
  const rawPerPage = Number(map.get("posts_per_page") ?? "10");
  const postsPerPage =
    Number.isInteger(rawPerPage) && rawPerPage > 0 && rawPerPage <= 100 ? rawPerPage : 10;

  cachedSiteSettings = {
    site_title: map.get("site_title") || "My Agentic Site",
    site_tagline: map.get("site_tagline") ?? "",
    site_logo: map.get("site_logo") ?? "",
    favicon: map.get("favicon") ?? "",
    posts_per_page: postsPerPage,
    active_theme: map.get("active_theme") || "default",
    seo_default_desc: map.get("seo_default_desc") ?? "",
    ai_provider: map.get("ai_provider") || "openai-compatible",
    ai_model: map.get("ai_model") || "gpt-4o-mini",
    ai_enabled: (map.get("ai_enabled") ?? "true") !== "false",
  };

  return cachedSiteSettings;
}

function loadDefaultThemeSeed(): schema.NewTheme | null {
  const themesDir = resolve(process.env.THEMES_DIR ?? resolve(import.meta.dir, "../../themes"));
  const manifestPath = resolve(themesDir, "default/theme.json");
  if (!existsSync(manifestPath)) {
    return null;
  }

  try {
    const raw = readFileSync(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as {
      slug?: unknown;
      name?: unknown;
      version?: unknown;
      author?: unknown;
    };
    if (
      typeof parsed.slug !== "string" ||
      typeof parsed.name !== "string" ||
      typeof parsed.version !== "string" ||
      typeof parsed.author !== "string"
    ) {
      return null;
    }

    return {
      slug: parsed.slug,
      name: parsed.name,
      version: parsed.version,
      author: parsed.author,
      config_json: JSON.stringify(parsed),
      custom_settings_json: "{}",
    };
  } catch {
    return null;
  }
}

export function hasAdminAccount(): boolean {
  const admin = db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .limit(1)
    .get();
  return Boolean(admin);
}

/**
 * Populate initial settings, categories, default theme, and sample posts idempotently.
 */
export function seedDatabase(): void {
  const defaultTheme = loadDefaultThemeSeed();

  db.transaction((tx) => {
    tx.insert(schema.settings)
      .values(DEFAULT_SETTINGS)
      .onConflictDoNothing({ target: schema.settings.key })
      .run();

    tx.insert(schema.categories)
      .values(DEFAULT_CATEGORIES)
      .onConflictDoNothing({ target: schema.categories.slug })
      .run();

    if (defaultTheme) {
      tx.insert(schema.themes)
        .values(defaultTheme)
        .onConflictDoUpdate({
          target: schema.themes.slug,
          set: {
            name: defaultTheme.name,
            version: defaultTheme.version,
            author: defaultTheme.author,
            config_json: defaultTheme.config_json,
          },
        })
        .run();
    }

    const existingPosts = tx
      .select({ id: schema.posts.id })
      .from(schema.posts)
      .limit(1)
      .all();

    if (existingPosts.length === 0) {
      const generalCat = tx
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(eq(schema.categories.slug, "general"))
        .get();

      tx.insert(schema.posts)
        .values([
          {
            slug: "welcome-to-my-agentic-site",
            title: "Welcome to My Agentic Site",
            content:
              "Your new Bun + ElysiaJS web framework project is live with SQLite, Drizzle ORM, and LiquidJS.",
            excerpt:
              "Explore a fast, AI-native CMS powered by Bun, ElysiaJS, Drizzle ORM, and LiquidJS.",
            category_id: generalCat?.id ?? null,
            author_id: null,
            meta_title: "Welcome to My Agentic Site",
            meta_description: "Getting started with your new Bun + ElysiaJS CMS.",
            status: "published",
          },
          {
            slug: "building-safe-liquid-themes",
            title: "Building Safe Liquid Themes",
            content:
              "Upload or generate modular themes validated and extracted safely in memory before rendering.",
            excerpt:
              "Learn how sandboxed LiquidJS themes keep your site fast, customizable, and secure.",
            category_id: generalCat?.id ?? null,
            author_id: null,
            meta_title: "Building Safe Liquid Themes",
            meta_description: "How themes are validated, sandboxed, and rendered.",
            status: "published",
          },
        ])
        .onConflictDoNothing({ target: schema.posts.slug })
        .run();
    }
  });

  clearSiteSettingsCache();
}

/**
 * Apply Drizzle migrations and seed default database records idempotently.
 */
export function initializeDatabase(): void {
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  seedDatabase();
}

/**
 * Verify database connectivity for health checks.
 */
export function isDatabaseHealthy(): boolean {
  try {
    const row = sqlite.query<{ ok: number }, []>("SELECT 1 AS ok").get();
    return row?.ok === 1;
  } catch {
    return false;
  }
}
