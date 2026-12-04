import { and, asc, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { authRoutes, resolveCurrentUser } from "./admin/auth";
import { adminPageRoutes } from "./admin/routes";
import {
  AiConfigurationError,
  AiProviderError,
  generateAndInstallTheme,
  getAiThemeSpec,
  validateGenerationRequest,
} from "./ai";
import {
  clearSiteSettingsCache,
  db,
  getSiteSettings,
  initializeDatabase,
  isDatabaseHealthy,
  schema,
} from "./db";
import {
  clearThemeCache,
  MAX_THEME_ZIP_BYTES,
  mergeThemeSettings,
  parseThemeConfig,
  renderThemePage,
  resolveThemeAssetPath,
  resolveThemeDirectory,
  THEME_SLUG_PATTERN,
  validateAndInstallThemeZip,
  validateThemeSettingsOverrides,
  type PostTemplateItem,
  type SiteCategoryItem,
} from "./engine";
import { adminApiRoutes } from "./routes/admin-api";
import { postsRoutes } from "./routes/posts";
import { publicUploadsRoute } from "./routes/uploads";

const THEME_SLUG_REGEX = new RegExp(THEME_SLUG_PATTERN);

function safeJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeStringRecord(raw: string | null | undefined): Record<string, string> {
  const obj = safeJsonObject(raw);
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

function extractUploadedFile(body: unknown): File | null {
  if (!body || typeof body !== "object") {
    return null;
  }

  const record = body as Record<string, unknown>;
  if (record.file instanceof File) {
    return record.file;
  }

  for (const value of Object.values(record)) {
    if (value instanceof File) {
      return value;
    }
  }

  return null;
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
    },
  });
}

function notFoundResponse(message: string): Response {
  return new Response(message, {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
    },
  });
}

function listThemesState() {
  const site = getSiteSettings();
  const rows = db
    .select()
    .from(schema.themes)
    .orderBy(asc(schema.themes.id))
    .all();

  return {
    site,
    activeTheme: site.active_theme,
    themes: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      version: row.version,
      author: row.author,
      config: safeJsonObject(row.config_json),
      customSettings: safeStringRecord(row.custom_settings_json),
      active: row.slug === site.active_theme,
    created_at: row.created_at,
    })),
  };
}

function getPublicCategories(): SiteCategoryItem[] {
  const cats = db
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      slug: schema.categories.slug,
    })
    .from(schema.categories)
    .orderBy(asc(schema.categories.name))
    .all();

  const countsRows = db
    .select({
      category_id: schema.posts.category_id,
      count: sql<number>`count(*)`,
    })
    .from(schema.posts)
    .where(eq(schema.posts.status, "published"))
    .groupBy(schema.posts.category_id)
    .all();

  const countMap = new Map<number, number>();
  for (const row of countsRows) {
    if (row.category_id !== null) {
      countMap.set(row.category_id, Number(row.count));
    }
  }

  return cats.map((cat) => ({
    name: cat.name,
    slug: cat.slug,
    post_count: countMap.get(cat.id) ?? 0,
  }));
}

async function renderPublicFeed(
  request: Request,
  options: {
    searchQuery?: string;
    categorySlug?: string;
    pageParam?: string;
    requireCategoryExists?: boolean;
  },
): Promise<Response> {
  const site = getSiteSettings();
  const currentUser = resolveCurrentUser(request);
  const categories = getPublicCategories();

  const rawCategorySlug = (options.categorySlug ?? "").trim();
  const categoryRow = rawCategorySlug
    ? db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.slug, rawCategorySlug))
        .get() ?? null
    : null;

  if (options.requireCategoryExists && !categoryRow) {
    return notFoundResponse("Category not found");
  }

  const searchQuery = (options.searchQuery ?? "").trim().slice(0, 100);
  const conditions: SQL[] = [eq(schema.posts.status, "published")];

  if (categoryRow) {
    conditions.push(eq(schema.posts.category_id, categoryRow.id));
  } else if (rawCategorySlug) {
    conditions.push(sql`1 = 0`);
  }

  if (searchQuery.length > 0) {
    const escaped = searchQuery.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;
    const searchCond = or(
      sql`${schema.posts.title} LIKE ${pattern} ESCAPE '\\'`,
      sql`${schema.posts.excerpt} LIKE ${pattern} ESCAPE '\\'`,
      sql`${schema.posts.content} LIKE ${pattern} ESCAPE '\\'`,
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  const whereClause = and(...conditions);
  const perPage = Math.max(1, Math.min(50, site.posts_per_page || 10));
  const totalPosts = Number(
    db
      .select({ count: sql<number>`count(*)` })
      .from(schema.posts)
      .where(whereClause)
      .get()?.count ?? 0,
  );

  const totalPages = Math.max(1, Math.ceil(totalPosts / perPage));
  const requestedPage = Number.parseInt(options.pageParam ?? "1", 10);
  const currentPage =
    Number.isFinite(requestedPage) && requestedPage >= 1
      ? Math.min(requestedPage, totalPages)
      : 1;
  const offset = (currentPage - 1) * perPage;

  const rows = db
    .select({
      id: schema.posts.id,
      slug: schema.posts.slug,
      title: schema.posts.title,
      content: schema.posts.content,
      excerpt: schema.posts.excerpt,
      featured_image: schema.posts.featured_image,
      status: schema.posts.status,
      created_at: schema.posts.created_at,
      category_name: schema.categories.name,
      category_slug: schema.categories.slug,
      author_name: schema.users.name,
    })
    .from(schema.posts)
    .leftJoin(schema.categories, eq(schema.posts.category_id, schema.categories.id))
    .leftJoin(schema.users, eq(schema.posts.author_id, schema.users.id))
    .where(whereClause)
    .orderBy(desc(schema.posts.created_at), desc(schema.posts.id))
    .limit(perPage)
    .offset(offset)
    .all();

  const posts: PostTemplateItem[] = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    content: row.content,
    excerpt: row.excerpt,
    featured_image: row.featured_image,
    category_name: row.category_name ?? undefined,
    category_slug: row.category_slug ?? undefined,
    author_name: row.author_name ?? undefined,
    status: row.status,
    created_at: row.created_at,
  }));

  const pageTitle = categoryRow
    ? `${categoryRow.name} — ${site.site_title}`
    : searchQuery
      ? `Search: ${searchQuery} — ${site.site_title}`
      : site.site_title;

  const html = await renderThemePage(site.active_theme, "home", {
    site: {
      title: site.site_title,
      tagline: site.site_tagline,
      logo: site.site_logo,
      favicon: site.favicon,
      seo_default_desc: site.seo_default_desc,
      active_theme: site.active_theme,
      categories,
      user: currentUser ? { name: currentUser.name, role: currentUser.role } : null,
    },
    page: {
      title: pageTitle,
      meta_description: categoryRow?.description || site.seo_default_desc,
      ...(searchQuery ? { search_query: searchQuery } : {}),
      current_category: categoryRow
        ? {
            name: categoryRow.name,
            slug: categoryRow.slug,
            description: categoryRow.description,
          }
        : null,
      pagination: {
        page: currentPage,
        per_page: perPage,
        total_posts: totalPosts,
        total_pages: totalPages,
        has_prev: currentPage > 1,
        has_next: currentPage < totalPages,
        prev_page: currentPage > 1 ? currentPage - 1 : null,
        next_page: currentPage < totalPages ? currentPage + 1 : null,
      },
    },
    posts,
  });

  return htmlResponse(html);
}

function requireAdminSession(
  request: Request,
  set: { status?: number | string },
): { ok: true } | { ok: false; body: { success: false; errors: string[] } } {
  const user = resolveCurrentUser(request);
  if (!user) {
    set.status = 401;
    return { ok: false, body: { success: false, errors: ["Authentication required."] } };
  }
  if (user.role !== "admin") {
    set.status = 403;
    return {
      ok: false,
      body: { success: false, errors: ["Forbidden: admin role required."] },
    };
  }
  return { ok: true };
}

/**
 * Initialize the SQLite database and build the Elysia application instance.
 */
export function createApp() {
  initializeDatabase();

  return new Elysia()
    .onError(({ code, error, set }) => {
      if (code === "VALIDATION") {
        set.status = 400;
        const errors = error.all.map((item) => {
          const field = item.path?.replace(/^\//, "");
          return field ? `${field}: ${item.message}` : item.message;
        });
        return {
          success: false,
          errors: errors.length > 0 ? errors : ["Validation error."],
        };
      }
      if (code === "PARSE") {
        set.status = 400;
        return {
          success: false,
          errors: ["Invalid request body."],
        };
      }
    })
    .use(authRoutes)
    .use(adminPageRoutes)
    .use(adminApiRoutes)
    .use(publicUploadsRoute)
    .use(postsRoutes)
    .get("/health", ({ set }) => {
      const dbOk = isDatabaseHealthy();
      if (!dbOk) {
        set.status = 503;
        return {
          status: "error",
          database: "disconnected",
          timestamp: new Date().toISOString(),
        };
      }

      return {
        status: "ok",
        database: "connected",
        timestamp: new Date().toISOString(),
      };
    })
    .get("/", async ({ query, request }) => {
      return renderPublicFeed(request, {
        searchQuery: typeof query.q === "string" ? query.q : undefined,
        categorySlug: typeof query.category === "string" ? query.category : undefined,
        pageParam: typeof query.page === "string" ? query.page : undefined,
      });
    })
    .get("/category/:slug", async ({ params, query, request }) => {
      return renderPublicFeed(request, {
        searchQuery: typeof query.q === "string" ? query.q : undefined,
        categorySlug: params.slug,
        pageParam: typeof query.page === "string" ? query.page : undefined,
        requireCategoryExists: true,
      });
    })
    .get("/post/:slug", async ({ params, request }) => {
      const site = getSiteSettings();
      const currentUser = resolveCurrentUser(request);
      const categories = getPublicCategories();
      const post = db
        .select({
          id: schema.posts.id,
          slug: schema.posts.slug,
          title: schema.posts.title,
          content: schema.posts.content,
          excerpt: schema.posts.excerpt,
          featured_image: schema.posts.featured_image,
          meta_title: schema.posts.meta_title,
          meta_description: schema.posts.meta_description,
          status: schema.posts.status,
          created_at: schema.posts.created_at,
          category_name: schema.categories.name,
          category_slug: schema.categories.slug,
          author_name: schema.users.name,
        })
        .from(schema.posts)
        .leftJoin(schema.categories, eq(schema.posts.category_id, schema.categories.id))
        .leftJoin(schema.users, eq(schema.posts.author_id, schema.users.id))
        .where(
          and(
            eq(schema.posts.slug, params.slug),
            eq(schema.posts.status, "published"),
          ),
        )
        .get();

      if (!post) {
        return notFoundResponse("Post not found");
      }

      const html = await renderThemePage(site.active_theme, "post", {
        site: {
          title: site.site_title,
          tagline: site.site_tagline,
          logo: site.site_logo,
          favicon: site.favicon,
          seo_default_desc: site.seo_default_desc,
          active_theme: site.active_theme,
          categories,
          user: currentUser ? { name: currentUser.name, role: currentUser.role } : null,
        },
        page: {
          title: post.title,
          slug: post.slug,
          content: post.content,
          excerpt: post.excerpt,
          featured_image: post.featured_image,
          meta_title: post.meta_title || post.title,
          meta_description: post.meta_description || post.excerpt || site.seo_default_desc,
          status: post.status,
          created_at: post.created_at,
          category_name: post.category_name ?? undefined,
          category_slug: post.category_slug ?? undefined,
          author_name: post.author_name ?? undefined,
        },
        posts: [],
      });

      return htmlResponse(html);
    })
    .get("/themes/:slug/assets/*", ({ params }) => {
      const assetPath = resolveThemeAssetPath(params.slug, params["*"] ?? "");
      if (!assetPath) {
        return notFoundResponse("Asset not found");
      }

      const file = Bun.file(assetPath);
      return new Response(file, {
        headers: {
          "content-type": file.type || "application/octet-stream",
          "x-content-type-options": "nosniff",
        },
      });
    })
    .get("/api/themes", ({ set }) => {
      set.headers["cache-control"] = "no-store, no-cache, must-revalidate";
      const { activeTheme, themes } = listThemesState();
      return { activeTheme, themes };
    })
    .post("/api/themes/upload", async ({ body, request, set }) => {
      const guard = requireAdminSession(request, set);
      if (!guard.ok) return guard.body;

      const uploaded = extractUploadedFile(body);
      if (!uploaded) {
        set.status = 400;
        return {
          success: false,
          errors: ["Missing .zip file upload in multipart/form-data request."],
        };
      }

      if (uploaded.size > MAX_THEME_ZIP_BYTES) {
        set.status = 400;
        return {
          success: false,
          errors: [
            `Zip archive exceeds maximum allowed size of 10MB (${MAX_THEME_ZIP_BYTES} bytes).`,
          ],
        };
      }

      const zipBytes = new Uint8Array(await uploaded.arrayBuffer());
      const result = validateAndInstallThemeZip(zipBytes);
      if (!result.valid) {
        set.status = 400;
        return {
          success: false,
          errors: result.errors,
        };
      }

      set.status = 201;
      return {
        success: true,
        theme: result.theme,
      };
    })
    .post("/api/themes/:slug/activate", ({ params, request, set }) => {
      const guard = requireAdminSession(request, set);
      if (!guard.ok) return guard.body;

      const slug = params.slug;
      if (!THEME_SLUG_REGEX.test(slug)) {
        set.status = 400;
        return { success: false, errors: [`Invalid theme slug "${slug}".`] };
      }

      const row = db
        .select()
        .from(schema.themes)
        .where(eq(schema.themes.slug, slug))
        .get();

      if (!row) {
        set.status = 404;
        return { success: false, errors: [`Theme "${slug}" is not installed.`] };
      }

      try {
        resolveThemeDirectory(slug);
      } catch {
        set.status = 404;
        return { success: false, errors: [`Theme directory for "${slug}" was not found.`] };
      }

      const previous = getSiteSettings().active_theme;

      db.insert(schema.settings)
        .values({ key: "active_theme", value: slug })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value: slug },
        })
        .run();

      clearSiteSettingsCache();
      clearThemeCache(previous);
      clearThemeCache(slug);

      return {
        success: true,
        activeTheme: slug,
      };
    })
    .post("/api/themes/:slug/settings", ({ params, body, request, set }) => {
      const guard = requireAdminSession(request, set);
      if (!guard.ok) return guard.body;

      const slug = params.slug;
      if (!THEME_SLUG_REGEX.test(slug)) {
        set.status = 400;
        return { success: false, errors: [`Invalid theme slug "${slug}".`] };
      }

      const row = db
        .select()
        .from(schema.themes)
        .where(eq(schema.themes.slug, slug))
        .get();

      if (!row) {
        set.status = 404;
        return { success: false, errors: [`Theme "${slug}" is not installed.`] };
      }

      const config = parseThemeConfig(safeJsonObject(row.config_json));
      const existingOverrides = safeStringRecord(row.custom_settings_json);
      const validation = validateThemeSettingsOverrides(config, body, existingOverrides);

      if (!validation.valid) {
        set.status = 400;
        return {
          success: false,
          errors: validation.errors,
        };
      }

      const serialized = JSON.stringify(validation.customSettings);
      db.update(schema.themes)
        .set({ custom_settings_json: serialized })
        .where(eq(schema.themes.slug, slug))
        .run();

      clearThemeCache(slug);

      return {
        success: true,
        slug,
        customSettings: validation.customSettings,
        resolvedSettings: mergeThemeSettings(config, serialized),
      };
    })
    .get("/api/ai/spec", () => getAiThemeSpec())
    .post(
      "/api/ai/generate-theme",
      async ({ body, set }) => {
        if (!getSiteSettings().ai_enabled) {
          set.status = 403;
          return {
            success: false,
            errors: ["AI theme generation is disabled in Settings."],
          };
        }

        const validated = validateGenerationRequest(body);
        if (!validated.valid || !validated.parsed) {
          set.status = 400;
          return {
            success: false,
            errors: validated.errors,
          };
        }

        try {
          const result = await generateAndInstallTheme(validated.parsed);
          if (!result.success) {
            set.status = 422;
            return result;
          }

          set.status = 201;
          return result;
        } catch (err) {
          if (err instanceof AiConfigurationError) {
            set.status = 503;
            return { success: false, errors: [err.message] };
          }
          if (err instanceof AiProviderError) {
            set.status = 502;
            return { success: false, errors: [err.message] };
          }
          throw err;
        }
      },
      {
        body: t.Object({
          prompt: t.String({ minLength: 1 }),
          slug: t.String({ pattern: THEME_SLUG_PATTERN }),
        }),
      },
    );
}

export const app = createApp();

if (import.meta.main) {
  const configuredPort = Number(process.env.PORT ?? 3000);
  const port = Number.isFinite(configuredPort) && configuredPort >= 0 ? configuredPort : 3000;

  app.listen(port);
  console.log(
    `Server listening at http://${app.server?.hostname ?? "localhost"}:${app.server?.port ?? port}`,
  );
}
