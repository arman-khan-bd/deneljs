import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { resolveCurrentUser, type CurrentUser } from "../admin/auth";
import { clearSiteSettingsCache, db, getSiteSettings, schema } from "../db";
import { clearAllThemeCaches } from "../engine";
import { sanitizeRichHtml } from "../utils/sanitize-html";
import {
  ALLOWED_MEDIA_EXTENSIONS,
  buildSafeUploadFilename,
  getUploadsRoot,
  MAX_MEDIA_UPLOAD_BYTES,
  resolveSafeUploadPath,
} from "./uploads";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parsePositiveId(raw: string): number | null {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function requireAdmin(
  user: CurrentUser | null,
  set: { status?: number | string },
): boolean {
  if (!user) {
    set.status = 401;
    return false;
  }
  if (user.role !== "admin") {
    set.status = 403;
    return false;
  }
  return true;
}

function extractUploadedFiles(body: unknown): File[] {
  if (!body || typeof body !== "object") {
    return [];
  }

  const collected: File[] = [];
  for (const val of Object.values(body as Record<string, unknown>)) {
    if (val instanceof File) {
      collected.push(val);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (item instanceof File) {
          collected.push(item);
        }
      }
    }
  }
  return collected;
}

/**
 * Authenticated Admin CRUD endpoints mounted at /api/admin.
 */
export const adminApiRoutes = new Elysia({ prefix: "/api/admin" })
  .derive(({ request }) => ({
    currentUser: resolveCurrentUser(request),
  }))
  .onBeforeHandle(({ currentUser, set }) => {
    set.headers["cache-control"] = "no-store, no-cache, must-revalidate";
    if (!currentUser) {
      set.status = 401;
      return { success: false, errors: ["Authentication required."] };
    }
  })
  // ---------------- POSTS ----------------
  .get(
    "/posts",
    ({ query }) => {
      const rows = db
        .select({
          id: schema.posts.id,
          slug: schema.posts.slug,
          title: schema.posts.title,
          content: schema.posts.content,
          excerpt: schema.posts.excerpt,
          featured_image: schema.posts.featured_image,
          category_id: schema.posts.category_id,
          category_name: schema.categories.name,
          category_slug: schema.categories.slug,
          author_id: schema.posts.author_id,
          author_name: schema.users.name,
          meta_title: schema.posts.meta_title,
          meta_description: schema.posts.meta_description,
          status: schema.posts.status,
          created_at: schema.posts.created_at,
          updated_at: schema.posts.updated_at,
        })
        .from(schema.posts)
        .leftJoin(schema.categories, eq(schema.posts.category_id, schema.categories.id))
        .leftJoin(schema.users, eq(schema.posts.author_id, schema.users.id))
        .orderBy(desc(schema.posts.updated_at), desc(schema.posts.id))
        .all();

      const search = query.q?.trim().toLowerCase() ?? "";
      const statusFilter = query.status?.trim() ?? "all";
      const categoryFilter = query.category_id ? Number(query.category_id) : null;

      const filtered = rows.filter((row) => {
        if (statusFilter !== "all" && row.status !== statusFilter) {
          return false;
        }
        if (categoryFilter && Number.isInteger(categoryFilter) && row.category_id !== categoryFilter) {
          return false;
        }
        if (search) {
          const hay = `${row.title} ${row.slug} ${row.excerpt}`.toLowerCase();
          if (!hay.includes(search)) {
            return false;
          }
        }
        return true;
      });

      return { posts: filtered };
    },
    {
      query: t.Object({
        q: t.Optional(t.String()),
        status: t.Optional(t.String()),
        category_id: t.Optional(t.String()),
      }),
    },
  )
  .get("/posts/:id", ({ params, set }) => {
    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid post ID."] };
    }

    const post = db.select().from(schema.posts).where(eq(schema.posts.id, id)).get();
    if (!post) {
      set.status = 404;
      return { success: false, errors: ["Post not found."] };
    }

    return { post };
  })
  .post(
    "/posts",
    ({ body, currentUser, set }) => {
      const title = body.title.trim();
      if (!title) {
        set.status = 400;
        return { success: false, errors: ["Post title is required."] };
      }

      const rawSlug = body.slug?.trim();
      const slug = rawSlug ? rawSlug : slugify(title);
      if (!slug || !SLUG_REGEX.test(slug)) {
        set.status = 400;
        return {
          success: false,
          errors: ["Post slug must be lowercase alphanumeric with hyphens only."],
        };
      }

      const duplicate = db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(eq(schema.posts.slug, slug))
        .get();
      if (duplicate) {
        set.status = 409;
        return { success: false, errors: [`A post with slug "${slug}" already exists.`] };
      }

      let categoryId: number | null = null;
      if (typeof body.category_id === "number" && body.category_id > 0) {
        const cat = db
          .select({ id: schema.categories.id })
          .from(schema.categories)
          .where(eq(schema.categories.id, body.category_id))
          .get();
        if (!cat) {
          set.status = 400;
          return { success: false, errors: ["Selected category does not exist."] };
        }
        categoryId = cat.id;
      }

      const now = Math.floor(Date.now() / 1000);
      const post = db
        .insert(schema.posts)
        .values({
          title,
          slug,
          content: sanitizeRichHtml(body.content),
          excerpt: body.excerpt?.trim() ?? "",
          featured_image: body.featured_image?.trim() ?? "",
          category_id: categoryId,
          author_id: currentUser?.id ?? null,
          meta_title: body.meta_title?.trim() ?? "",
          meta_description: body.meta_description?.trim() ?? "",
          status: body.status ?? "draft",
          created_at: now,
          updated_at: now,
        })
        .returning()
        .get();

      set.status = 201;
      return { success: true, post };
    },
    {
      body: t.Object({
        title: t.String({ minLength: 1 }),
        slug: t.Optional(t.String()),
        content: t.String(),
        excerpt: t.Optional(t.String()),
        featured_image: t.Optional(t.String()),
        category_id: t.Optional(t.Union([t.Number(), t.Null()])),
        meta_title: t.Optional(t.String()),
        meta_description: t.Optional(t.String()),
        status: t.Optional(t.Union([t.Literal("draft"), t.Literal("published")])),
      }),
    },
  )
  .put(
    "/posts/:id",
    ({ params, body, set }) => {
      const id = parsePositiveId(params.id);
      if (!id) {
        set.status = 400;
        return { success: false, errors: ["Invalid post ID."] };
      }

      const existing = db.select().from(schema.posts).where(eq(schema.posts.id, id)).get();
      if (!existing) {
        set.status = 404;
        return { success: false, errors: ["Post not found."] };
      }

      const title = body.title !== undefined ? body.title.trim() : existing.title;
      if (!title) {
        set.status = 400;
        return { success: false, errors: ["Post title cannot be empty."] };
      }

      const slug = body.slug !== undefined ? body.slug.trim() : existing.slug;
      if (!slug || !SLUG_REGEX.test(slug)) {
        set.status = 400;
        return {
          success: false,
          errors: ["Post slug must be lowercase alphanumeric with hyphens only."],
        };
      }

      const slugConflict = db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(and(eq(schema.posts.slug, slug), ne(schema.posts.id, id)))
        .get();
      if (slugConflict) {
        set.status = 409;
        return { success: false, errors: [`A post with slug "${slug}" already exists.`] };
      }

      let categoryId = existing.category_id;
      if (body.category_id !== undefined) {
        if (body.category_id === null || body.category_id === 0) {
          categoryId = null;
        } else {
          const cat = db
            .select({ id: schema.categories.id })
            .from(schema.categories)
            .where(eq(schema.categories.id, body.category_id))
            .get();
          if (!cat) {
            set.status = 400;
            return { success: false, errors: ["Selected category does not exist."] };
          }
          categoryId = cat.id;
        }
      }

      const post = db
        .update(schema.posts)
        .set({
          title,
          slug,
          content:
            body.content !== undefined ? sanitizeRichHtml(body.content) : existing.content,
          excerpt: body.excerpt !== undefined ? body.excerpt.trim() : existing.excerpt,
          featured_image:
            body.featured_image !== undefined
              ? body.featured_image.trim()
              : existing.featured_image,
          category_id: categoryId,
          meta_title:
            body.meta_title !== undefined ? body.meta_title.trim() : existing.meta_title,
          meta_description:
            body.meta_description !== undefined
              ? body.meta_description.trim()
              : existing.meta_description,
          status: body.status ?? existing.status,
          updated_at: Math.floor(Date.now() / 1000),
        })
        .where(eq(schema.posts.id, id))
        .returning()
        .get();

      return { success: true, post };
    },
    {
      body: t.Object({
        title: t.Optional(t.String()),
        slug: t.Optional(t.String()),
        content: t.Optional(t.String()),
        excerpt: t.Optional(t.String()),
        featured_image: t.Optional(t.String()),
        category_id: t.Optional(t.Union([t.Number(), t.Null()])),
        meta_title: t.Optional(t.String()),
        meta_description: t.Optional(t.String()),
        status: t.Optional(t.Union([t.Literal("draft"), t.Literal("published")])),
      }),
    },
  )
  .delete("/posts/:id", ({ params, set }) => {
    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid post ID."] };
    }

    const deleted = db
      .delete(schema.posts)
      .where(eq(schema.posts.id, id))
      .returning()
      .get();
    if (!deleted) {
      set.status = 404;
      return { success: false, errors: ["Post not found."] };
    }

    return { success: true, deletedId: deleted.id };
  })
  // ---------------- CATEGORIES ----------------
  .get("/categories", () => {
    const rows = db
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        slug: schema.categories.slug,
        description: schema.categories.description,
        created_at: schema.categories.created_at,
        post_count: sql<number>`count(${schema.posts.id})`,
      })
      .from(schema.categories)
      .leftJoin(schema.posts, eq(schema.posts.category_id, schema.categories.id))
      .groupBy(schema.categories.id)
      .orderBy(asc(schema.categories.name))
      .all();

    return { categories: rows };
  })
  .post(
    "/categories",
    ({ body, set }) => {
      const name = body.name.trim();
      if (!name) {
        set.status = 400;
        return { success: false, errors: ["Category name is required."] };
      }

      const rawSlug = body.slug?.trim();
      const slug = rawSlug ? rawSlug : slugify(name);
      if (!slug || !SLUG_REGEX.test(slug)) {
        set.status = 400;
        return {
          success: false,
          errors: ["Category slug must be lowercase alphanumeric with hyphens only."],
        };
      }

      const duplicate = db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(eq(schema.categories.slug, slug))
        .get();
      if (duplicate) {
        set.status = 409;
        return { success: false, errors: [`Category slug "${slug}" already exists.`] };
      }

      const category = db
        .insert(schema.categories)
        .values({
          name,
          slug,
          description: body.description?.trim() ?? "",
        })
        .returning()
        .get();

      set.status = 201;
      return { success: true, category };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        slug: t.Optional(t.String()),
        description: t.Optional(t.String()),
      }),
    },
  )
  .put(
    "/categories/:id",
    ({ params, body, set }) => {
      const id = parsePositiveId(params.id);
      if (!id) {
        set.status = 400;
        return { success: false, errors: ["Invalid category ID."] };
      }

      const existing = db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.id, id))
        .get();
      if (!existing) {
        set.status = 404;
        return { success: false, errors: ["Category not found."] };
      }

      const name = body.name !== undefined ? body.name.trim() : existing.name;
      if (!name) {
        set.status = 400;
        return { success: false, errors: ["Category name cannot be empty."] };
      }

      const slug = body.slug !== undefined ? body.slug.trim() : existing.slug;
      if (!slug || !SLUG_REGEX.test(slug)) {
        set.status = 400;
        return {
          success: false,
          errors: ["Category slug must be lowercase alphanumeric with hyphens only."],
        };
      }

      const conflict = db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(and(eq(schema.categories.slug, slug), ne(schema.categories.id, id)))
        .get();
      if (conflict) {
        set.status = 409;
        return { success: false, errors: [`Category slug "${slug}" already exists.`] };
      }

      const category = db
        .update(schema.categories)
        .set({
          name,
          slug,
          description:
            body.description !== undefined ? body.description.trim() : existing.description,
        })
        .where(eq(schema.categories.id, id))
        .returning()
        .get();

      return { success: true, category };
    },
    {
      body: t.Object({
        name: t.Optional(t.String()),
        slug: t.Optional(t.String()),
        description: t.Optional(t.String()),
      }),
    },
  )
  .delete("/categories/:id", ({ params, set }) => {
    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid category ID."] };
    }

    const deleted = db
      .delete(schema.categories)
      .where(eq(schema.categories.id, id))
      .returning()
      .get();
    if (!deleted) {
      set.status = 404;
      return { success: false, errors: ["Category not found."] };
    }

    return { success: true, deletedId: deleted.id };
  })
  // ---------------- MEDIA ----------------
  .get("/media", () => {
    const files = db
      .select()
      .from(schema.media)
      .orderBy(desc(schema.media.created_at), desc(schema.media.id))
      .all();

    return { files };
  })
  .post("/media/upload", async ({ body, currentUser, set }) => {
    const uploadedFiles = extractUploadedFiles(body);
    if (uploadedFiles.length === 0) {
      set.status = 400;
      return {
        success: false,
        errors: ["No files provided in multipart/form-data upload."],
      };
    }

    const prepared: Array<{
      file: File;
      filename: string;
      originalName: string;
    }> = [];

    for (const file of uploadedFiles) {
      const sanitized = buildSafeUploadFilename(file.name || "upload");
      if (!sanitized) {
        set.status = 400;
        return {
          success: false,
          errors: [
            `Disallowed file type for "${file.name}". Allowed: ${Array.from(ALLOWED_MEDIA_EXTENSIONS).join(", ")}.`,
          ],
        };
      }
      if (file.size <= 0 || file.size > MAX_MEDIA_UPLOAD_BYTES) {
        set.status = 400;
        return {
          success: false,
          errors: [
            `File "${file.name}" must be between 1 byte and ${MAX_MEDIA_UPLOAD_BYTES} bytes.`,
          ],
        };
      }
      prepared.push({
        file,
        filename: sanitized.filename,
        originalName: sanitized.originalName,
      });
    }

    const uploadsRoot = getUploadsRoot();
    mkdirSync(uploadsRoot, { recursive: true });

    const writtenPaths: string[] = [];
    const inserted: Array<typeof schema.media.$inferSelect> = [];

    try {
      for (const item of prepared) {
        const destPath = resolve(uploadsRoot, item.filename);
        await Bun.write(destPath, item.file);
        writtenPaths.push(destPath);

        const row = db
          .insert(schema.media)
          .values({
            filename: item.filename,
            original_name: item.originalName,
            mime_type: item.file.type || "application/octet-stream",
            size_bytes: item.file.size,
            url: `/uploads/${item.filename}`,
            alt_text: "",
            uploaded_by: currentUser?.id ?? null,
          })
          .returning()
          .get();

        inserted.push(row);
      }
    } catch (err) {
      for (const p of writtenPaths) {
        try {
          unlinkSync(p);
        } catch {
          // ignore cleanup failures
        }
      }
      throw err;
    }

    set.status = 201;
    return { success: true, files: inserted };
  })
  .put(
    "/media/:id",
    ({ params, body, set }) => {
      const id = parsePositiveId(params.id);
      if (!id) {
        set.status = 400;
        return { success: false, errors: ["Invalid media ID."] };
      }

      const updated = db
        .update(schema.media)
        .set({ alt_text: body.alt_text.trim() })
        .where(eq(schema.media.id, id))
        .returning()
        .get();

      if (!updated) {
        set.status = 404;
        return { success: false, errors: ["Media item not found."] };
      }

      return { success: true, file: updated };
    },
    {
      body: t.Object({
        alt_text: t.String(),
      }),
    },
  )
  .delete("/media/:id", ({ params, set }) => {
    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid media ID."] };
    }

    const deleted = db
      .delete(schema.media)
      .where(eq(schema.media.id, id))
      .returning()
      .get();
    if (!deleted) {
      set.status = 404;
      return { success: false, errors: ["Media item not found."] };
    }

    const diskPath = resolveSafeUploadPath(deleted.filename);
    if (diskPath) {
      try {
        unlinkSync(diskPath);
      } catch {
        // ignore missing file on disk
      }
    }

    return { success: true, deletedId: deleted.id };
  })
  // ---------------- USERS (ADMIN ONLY) ----------------
  .get("/users", ({ currentUser, set }) => {
    if (!requireAdmin(currentUser, set)) {
      return {
        success: false,
        errors: ["Forbidden: admin role required."],
      };
    }

    const rows = db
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

    return { users: rows };
  })
  .get("/users/:id", ({ params, currentUser, set }) => {
    if (!requireAdmin(currentUser, set)) {
      return { success: false, errors: ["Forbidden: admin role required."] };
    }

    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid user ID."] };
    }

    const user = db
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
      .where(eq(schema.users.id, id))
      .get();

    if (!user) {
      set.status = 404;
      return { success: false, errors: ["User not found."] };
    }

    const postsCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.posts)
        .where(eq(schema.posts.author_id, id))
        .get()?.count ?? 0;

    const publishedCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.posts)
        .where(and(eq(schema.posts.author_id, id), eq(schema.posts.status, "published")))
        .get()?.count ?? 0;

    const mediaCount =
      db
        .select({ count: sql<number>`count(*)` })
        .from(schema.media)
        .where(eq(schema.media.uploaded_by, id))
        .get()?.count ?? 0;

    const recentPosts = db
      .select({
        id: schema.posts.id,
        title: schema.posts.title,
        slug: schema.posts.slug,
        status: schema.posts.status,
        updated_at: schema.posts.updated_at,
      })
      .from(schema.posts)
      .where(eq(schema.posts.author_id, id))
      .orderBy(desc(schema.posts.updated_at), desc(schema.posts.id))
      .limit(5)
      .all();

    return {
      success: true,
      user,
      stats: {
        postsCount,
        publishedCount,
        draftCount: Math.max(0, postsCount - publishedCount),
        mediaCount,
      },
      recentPosts,
    };
  })
  .post(
    "/users",
    async ({ body, currentUser, set }) => {
      if (!requireAdmin(currentUser, set)) {
        return { success: false, errors: ["Forbidden: admin role required."] };
      }

      const name = body.name.trim();
      const email = body.email.trim().toLowerCase();
      if (!name) {
        set.status = 400;
        return { success: false, errors: ["Name is required."] };
      }
      if (!EMAIL_REGEX.test(email)) {
        set.status = 400;
        return { success: false, errors: ["Valid email address is required."] };
      }
      if (body.password.length < 6) {
        set.status = 400;
        return { success: false, errors: ["Password must be at least 6 characters."] };
      }

      const duplicate = db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .get();
      if (duplicate) {
        set.status = 409;
        return { success: false, errors: [`A user with email "${email}" already exists.`] };
      }

      const passwordHash = await Bun.password.hash(body.password);
      const user = db
        .insert(schema.users)
        .values({
          name,
          email,
          password_hash: passwordHash,
          role: body.role,
          avatar_url: body.avatar_url?.trim() ?? "",
          status: body.status ?? "active",
        })
        .returning({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.users.role,
          avatar_url: schema.users.avatar_url,
          status: schema.users.status,
          created_at: schema.users.created_at,
        })
        .get();

      set.status = 201;
      return { success: true, user };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        email: t.String({ minLength: 3 }),
        password: t.String({ minLength: 6 }),
        role: t.Union([t.Literal("admin"), t.Literal("editor"), t.Literal("author")]),
        status: t.Optional(t.Union([t.Literal("active"), t.Literal("suspended")])),
        avatar_url: t.Optional(t.String()),
      }),
    },
  )
  .put(
    "/users/:id",
    async ({ params, body, currentUser, set }) => {
      if (!requireAdmin(currentUser, set)) {
        return { success: false, errors: ["Forbidden: admin role required."] };
      }

      const id = parsePositiveId(params.id);
      if (!id) {
        set.status = 400;
        return { success: false, errors: ["Invalid user ID."] };
      }

      const existing = db.select().from(schema.users).where(eq(schema.users.id, id)).get();
      if (!existing) {
        set.status = 404;
        return { success: false, errors: ["User not found."] };
      }

      if (currentUser && id === currentUser.id) {
        if (body.status === "suspended") {
          set.status = 400;
          return { success: false, errors: ["You cannot suspend your own account."] };
        }
        if (body.role && body.role !== "admin") {
          set.status = 400;
          return { success: false, errors: ["You cannot demote your own admin role."] };
        }
      }

      const name = body.name !== undefined ? body.name.trim() : existing.name;
      if (!name) {
        set.status = 400;
        return { success: false, errors: ["Name cannot be empty."] };
      }

      const email = body.email !== undefined ? body.email.trim().toLowerCase() : existing.email;
      if (!EMAIL_REGEX.test(email)) {
        set.status = 400;
        return { success: false, errors: ["Valid email address is required."] };
      }

      const conflict = db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.email, email), ne(schema.users.id, id)))
        .get();
      if (conflict) {
        set.status = 409;
        return { success: false, errors: [`A user with email "${email}" already exists.`] };
      }

      let nextPasswordHash = existing.password_hash;
      if (body.password !== undefined && body.password.length > 0) {
        if (body.password.length < 6) {
          set.status = 400;
          return { success: false, errors: ["New password must be at least 6 characters."] };
        }
        nextPasswordHash = await Bun.password.hash(body.password);
      }

      const user = db
        .update(schema.users)
        .set({
          name,
          email,
          password_hash: nextPasswordHash,
          role: body.role ?? existing.role,
          status: body.status ?? existing.status,
          avatar_url: body.avatar_url !== undefined ? body.avatar_url.trim() : existing.avatar_url,
        })
        .where(eq(schema.users.id, id))
        .returning({
          id: schema.users.id,
          name: schema.users.name,
          email: schema.users.email,
          role: schema.users.role,
          avatar_url: schema.users.avatar_url,
          status: schema.users.status,
          created_at: schema.users.created_at,
        })
        .get();

      return { success: true, user };
    },
    {
      body: t.Object({
        name: t.Optional(t.String()),
        email: t.Optional(t.String()),
        password: t.Optional(t.String()),
        role: t.Optional(t.Union([t.Literal("admin"), t.Literal("editor"), t.Literal("author")])),
        status: t.Optional(t.Union([t.Literal("active"), t.Literal("suspended")])),
        avatar_url: t.Optional(t.String()),
      }),
    },
  )
  .delete("/users/:id", ({ params, currentUser, set }) => {
    if (!requireAdmin(currentUser, set)) {
      return { success: false, errors: ["Forbidden: admin role required."] };
    }

    const id = parsePositiveId(params.id);
    if (!id) {
      set.status = 400;
      return { success: false, errors: ["Invalid user ID."] };
    }

    if (currentUser && id === currentUser.id) {
      set.status = 400;
      return { success: false, errors: ["You cannot delete your own account."] };
    }

    const deleted = db
      .delete(schema.users)
      .where(eq(schema.users.id, id))
      .returning({ id: schema.users.id })
      .get();
    if (!deleted) {
      set.status = 404;
      return { success: false, errors: ["User not found."] };
    }

    return { success: true, deletedId: deleted.id };
  })
  // ---------------- SETTINGS (ADMIN ONLY) ----------------
  .get("/settings", ({ currentUser, set }) => {
    if (!requireAdmin(currentUser, set)) {
      return { success: false, errors: ["Forbidden: admin role required."] };
    }

    return { settings: getSiteSettings() };
  })
  .post(
    "/settings",
    ({ body, currentUser, set }) => {
      if (!requireAdmin(currentUser, set)) {
        return { success: false, errors: ["Forbidden: admin role required."] };
      }

      const siteTitle = body.site_title.trim();
      if (!siteTitle) {
        set.status = 400;
        return { success: false, errors: ["Site title cannot be empty."] };
      }

      const parsedPerPage = Number(body.posts_per_page);
      if (!Number.isInteger(parsedPerPage) || parsedPerPage < 1 || parsedPerPage > 100) {
        set.status = 400;
        return {
          success: false,
          errors: ["Posts per page must be a whole number between 1 and 100."],
        };
      }

      const aiEnabled =
        typeof body.ai_enabled === "boolean"
          ? body.ai_enabled
          : body.ai_enabled !== "false";

      const entries: Array<{ key: string; value: string }> = [
        { key: "site_title", value: siteTitle },
        { key: "site_tagline", value: body.site_tagline?.trim() ?? "" },
        { key: "site_logo", value: body.site_logo?.trim() ?? "" },
        { key: "favicon", value: body.favicon?.trim() ?? "" },
        { key: "posts_per_page", value: String(parsedPerPage) },
        { key: "seo_default_desc", value: body.seo_default_desc?.trim() ?? "" },
        { key: "ai_provider", value: body.ai_provider?.trim() || "openai-compatible" },
        { key: "ai_model", value: body.ai_model?.trim() || "gpt-4o-mini" },
        { key: "ai_enabled", value: aiEnabled ? "true" : "false" },
      ];

      db.transaction((tx) => {
        for (const entry of entries) {
          tx.insert(schema.settings)
            .values(entry)
            .onConflictDoUpdate({
              target: schema.settings.key,
              set: { value: entry.value },
            })
            .run();
        }
      });

      clearSiteSettingsCache();
      clearAllThemeCaches();

      return {
        success: true,
        settings: getSiteSettings(),
      };
    },
    {
      body: t.Object({
        site_title: t.String({ minLength: 1 }),
        site_tagline: t.Optional(t.String()),
        site_logo: t.Optional(t.String()),
        favicon: t.Optional(t.String()),
        posts_per_page: t.Union([t.Number(), t.String()]),
        seo_default_desc: t.Optional(t.String()),
        ai_provider: t.Optional(t.String()),
        ai_model: t.Optional(t.String()),
        ai_enabled: t.Optional(t.Union([t.Boolean(), t.String()])),
      }),
    },
  );
