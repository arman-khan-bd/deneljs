import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { db, getSiteSettings, hasAdminAccount, schema } from "../db";
import { resolveCurrentUser, type CurrentUser } from "./auth";
import { escapeHtml, renderAdminLayout, renderForbiddenPage } from "./layout";
import { renderCategoriesPage } from "./pages/categories";
import { renderDashboardPage } from "./pages/dashboard";
import { renderMediaPage } from "./pages/media";
import { renderPostEditorPage, renderPostsListPage } from "./pages/posts";
import { renderSettingsPage } from "./pages/settings";
import { renderThemeCustomizerPage, renderThemesPage, type ThemePageItem } from "./pages/themes";
import { renderProfilePage, renderUsersPage } from "./pages/users";
import { getTiptapBundleJs } from "./tiptap-bundle";

function htmlPage(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function safeJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeStringRecord(raw: string): Record<string, string> {
  const obj = safeJsonObject(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") {
      out[k] = v;
    }
  }
  return out;
}

function loadThemeItems(activeSlug: string): ThemePageItem[] {
  return db
    .select()
    .from(schema.themes)
    .orderBy(asc(schema.themes.id))
    .all()
    .map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      version: row.version,
      author: row.author,
      config: safeJsonObject(row.config_json),
      customSettings: safeStringRecord(row.custom_settings_json),
      active: row.slug === activeSlug,
    }));
}

function guardAdminRole(user: CurrentUser, siteTitle: string): Response | null {
  if (user.role !== "admin") {
    return htmlPage(renderForbiddenPage(user, siteTitle), 403);
  }
  return null;
}

/**
 * Authenticated server-rendered Admin Panel routes (/admin/*).
 */
export const adminPageRoutes = new Elysia({ prefix: "/admin" })
  .derive(({ request }) => ({
    currentUser: resolveCurrentUser(request),
  }))
  .onBeforeHandle(({ currentUser }) => {
    if (!hasAdminAccount()) {
      return new Response(null, {
        status: 302,
        headers: { location: "/admin/setup" },
      });
    }
    if (!currentUser) {
      return new Response(null, {
        status: 302,
        headers: { location: "/admin/login" },
      });
    }
  })
  .get("/assets/tiptap-editor.js", async () => {
    const js = await getTiptapBundleJs();
    return new Response(js, {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  })
  .get("/", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();

    const totalPosts =
      db.select({ count: sql<number>`count(*)` }).from(schema.posts).get()?.count ?? 0;
    const publishedPosts =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.posts)
        .where(eq(schema.posts.status, "published"))
        .get()?.count ?? 0;
    const categoriesCount =
      db.select({ count: sql<number>`count(*)` }).from(schema.categories).get()?.count ?? 0;
    const mediaCount =
      db.select({ count: sql<number>`count(*)` }).from(schema.media).get()?.count ?? 0;
    const usersCount =
      db.select({ count: sql<number>`count(*)` }).from(schema.users).get()?.count ?? 0;

    const recentPosts = db
      .select({
        id: schema.posts.id,
        title: schema.posts.title,
        slug: schema.posts.slug,
        status: schema.posts.status,
        categoryName: schema.categories.name,
        updated_at: schema.posts.updated_at,
      })
      .from(schema.posts)
      .leftJoin(schema.categories, eq(schema.posts.category_id, schema.categories.id))
      .orderBy(desc(schema.posts.updated_at), desc(schema.posts.id))
      .limit(5)
      .all();

    const activeThemeRow = db
      .select()
      .from(schema.themes)
      .where(eq(schema.themes.slug, site.active_theme))
      .get();
    const activeThemeCfg = activeThemeRow ? safeJsonObject(activeThemeRow.config_json) : {};

    const content = renderDashboardPage(
      {
        totalPosts,
        publishedPosts,
        categoriesCount,
        mediaCount,
        usersCount,
        activeTheme: site.active_theme,
        activeThemeDetails: activeThemeRow
          ? {
              name: activeThemeRow.name,
              slug: activeThemeRow.slug,
              version: activeThemeRow.version,
              author: activeThemeRow.author,
              description:
                typeof activeThemeCfg.description === "string"
                  ? activeThemeCfg.description
                  : "",
            }
          : null,
        recentPosts,
      },
      user.role === "admin",
    );

    return htmlPage(
      renderAdminLayout({
        title: "Dashboard",
        activeNav: "dashboard",
        currentUser: user,
        siteTitle: site.site_title,
        content,
      }),
    );
  })
  .get("/posts", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const categories = db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        slug: schema.categories.slug,
      })
      .from(schema.categories)
      .orderBy(asc(schema.categories.name))
      .all();

    const posts = db
      .select({
        id: schema.posts.id,
        slug: schema.posts.slug,
        title: schema.posts.title,
        excerpt: schema.posts.excerpt,
        category_id: schema.posts.category_id,
        category_name: schema.categories.name,
        author_name: schema.users.name,
        status: schema.posts.status,
        updated_at: schema.posts.updated_at,
      })
      .from(schema.posts)
      .leftJoin(schema.categories, eq(schema.posts.category_id, schema.categories.id))
      .leftJoin(schema.users, eq(schema.posts.author_id, schema.users.id))
      .orderBy(desc(schema.posts.updated_at), desc(schema.posts.id))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: "Posts",
        activeNav: "posts",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderPostsListPage(posts, categories),
      }),
    );
  })
  .get("/posts/new", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const categories = db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        slug: schema.categories.slug,
      })
      .from(schema.categories)
      .orderBy(asc(schema.categories.name))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: "New Post",
        activeNav: "posts",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderPostEditorPage(
          {
            title: "",
            slug: "",
            content: "",
            excerpt: "",
            featured_image: "",
            category_id: null,
            meta_title: "",
            meta_description: "",
            status: "draft",
          },
          categories,
        ),
      }),
    );
  })
  .get("/posts/:id/edit", ({ params, currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const postId = Number(params.id);
    const post = Number.isInteger(postId) && postId > 0
      ? db.select().from(schema.posts).where(eq(schema.posts.id, postId)).get()
      : null;

    if (!post) {
      return htmlPage(
        renderAdminLayout({
          title: "Post Not Found",
          activeNav: "posts",
          currentUser: user,
          siteTitle: site.site_title,
          content: `<div class="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3"><p class="text-sm text-slate-600">Post #${escapeHtml(params.id)} was not found.</p><a href="/admin/posts" class="inline-block px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium">Back to Posts</a></div>`,
        }),
        404,
      );
    }

    const categories = db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        slug: schema.categories.slug,
      })
      .from(schema.categories)
      .orderBy(asc(schema.categories.name))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: `Edit: ${post.title}`,
        activeNav: "posts",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderPostEditorPage(post, categories),
      }),
    );
  })
  .get("/categories", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const categories = db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        slug: schema.categories.slug,
        description: schema.categories.description,
        post_count: sql<number>`count(${schema.posts.id})`,
      })
      .from(schema.categories)
      .leftJoin(schema.posts, eq(schema.posts.category_id, schema.categories.id))
      .groupBy(schema.categories.id)
      .orderBy(asc(schema.categories.name))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: "Categories",
        activeNav: "categories",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderCategoriesPage(categories),
      }),
    );
  })
  .get("/media", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const files = db
      .select()
      .from(schema.media)
      .orderBy(desc(schema.media.created_at), desc(schema.media.id))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: "Media Library",
        activeNav: "media",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderMediaPage(files),
      }),
    );
  })
  .get("/themes", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const denied = guardAdminRole(user, site.site_title);
    if (denied) return denied;

    const themes = loadThemeItems(site.active_theme);
    return htmlPage(
      renderAdminLayout({
        title: "Theme Manager",
        activeNav: "themes",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderThemesPage(themes, site.active_theme),
      }),
    );
  })
  .get("/themes/customize", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const denied = guardAdminRole(user, site.site_title);
    if (denied) return denied;

    const themes = loadThemeItems(site.active_theme);
    const active = themes.find((t) => t.slug === site.active_theme) ?? themes[0] ?? null;

    return htmlPage(
      renderAdminLayout({
        title: "Theme Customizer",
        activeNav: "themes",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderThemeCustomizerPage(active),
      }),
    );
  })
  .get("/users", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const denied = guardAdminRole(user, site.site_title);
    if (denied) return denied;

    const users = db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.users.role,
        avatar_url: schema.users.avatar_url,
        status: schema.users.status,
        created_at: schema.users.created_at,
      })
      .from(schema.users)
      .orderBy(asc(schema.users.id))
      .all();

    return htmlPage(
      renderAdminLayout({
        title: "Users",
        activeNav: "users",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderUsersPage(users, user.id),
      }),
    );
  })
  .get("/settings", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();
    const denied = guardAdminRole(user, site.site_title);
    if (denied) return denied;

    return htmlPage(
      renderAdminLayout({
        title: "Settings",
        activeNav: "settings",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderSettingsPage(site),
      }),
    );
  })
  .get("/profile", ({ currentUser }) => {
    const user = currentUser!;
    const site = getSiteSettings();

    const postsCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.posts)
        .where(eq(schema.posts.author_id, user.id))
        .get()?.count ?? 0;
    const publishedCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.posts)
        .where(and(eq(schema.posts.author_id, user.id), eq(schema.posts.status, "published")))
        .get()?.count ?? 0;
    const mediaCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.media)
        .where(eq(schema.media.uploaded_by, user.id))
        .get()?.count ?? 0;

    return htmlPage(
      renderAdminLayout({
        title: "My Account",
        activeNav: "dashboard",
        currentUser: user,
        siteTitle: site.site_title,
        content: renderProfilePage(user, { postsCount, publishedCount, mediaCount }),
      }),
    );
  });
