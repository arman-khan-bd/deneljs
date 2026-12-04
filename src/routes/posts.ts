import { and, desc, eq, ne } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { resolveCurrentUser } from "../admin/auth";
import { db, schema } from "../db";
import { postStatuses, type PostStatus } from "../db/schema";
import { sanitizeRichHtml } from "../utils/sanitize-html";

const POST_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parsePostId(rawId: string): number | null {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return id;
}

function isPostStatus(value: unknown): value is PostStatus {
  return typeof value === "string" && (postStatuses as readonly string[]).includes(value);
}

interface ValidatedPostInput {
  errors: string[];
  title?: string;
  slug?: string;
  content?: string;
  status?: PostStatus;
}

function validateCreatePostBody(body: unknown): ValidatedPostInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { errors: ["Request body must be a JSON object."] };
  }

  const input = body as Record<string, unknown>;
  const errors: string[] = [];

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) {
    errors.push("Post title is required.");
  }

  let slug = "";
  if (typeof input.slug === "string" && input.slug.trim().length > 0) {
    slug = input.slug.trim();
    if (!POST_SLUG_REGEX.test(slug)) {
      errors.push("Post slug must be lowercase alphanumeric with hyphens only.");
    }
  } else if (title) {
    slug = slugify(title);
    if (!slug) {
      errors.push("Could not derive a valid slug from title; please provide a slug.");
    }
  }

  const content = typeof input.content === "string" ? input.content : "";
  if (input.content !== undefined && typeof input.content !== "string") {
    errors.push("Post content must be a string.");
  }

  let status: PostStatus = "draft";
  if (input.status !== undefined) {
    if (!isPostStatus(input.status)) {
      errors.push('Post status must be either "draft" or "published".');
    } else {
      status = input.status;
    }
  }

  return { errors, title, slug, content, status };
}

function validateUpdatePostBody(
  body: unknown,
  existing: typeof schema.posts.$inferSelect,
): ValidatedPostInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { errors: ["Request body must be a JSON object."] };
  }

  const input = body as Record<string, unknown>;
  const errors: string[] = [];

  let title = existing.title;
  if (input.title !== undefined) {
    if (typeof input.title !== "string" || !input.title.trim()) {
      errors.push("Post title must be a non-empty string.");
    } else {
      title = input.title.trim();
    }
  }

  let slug = existing.slug;
  if (input.slug !== undefined) {
    if (typeof input.slug !== "string" || !POST_SLUG_REGEX.test(input.slug.trim())) {
      errors.push("Post slug must be lowercase alphanumeric with hyphens only.");
    } else {
      slug = input.slug.trim();
    }
  }

  let content = existing.content;
  if (input.content !== undefined) {
    if (typeof input.content !== "string") {
      errors.push("Post content must be a string.");
    } else {
      content = input.content;
    }
  }

  let status: PostStatus = existing.status;
  if (input.status !== undefined) {
    if (!isPostStatus(input.status)) {
      errors.push('Post status must be either "draft" or "published".');
    } else {
      status = input.status;
    }
  }

  return { errors, title, slug, content, status };
}

/**
 * Elysia routes for managing blog posts (/api/posts).
 */
export const postsRoutes = new Elysia({ prefix: "/api/posts" })
  .get("/", () => {
    const rows = db
      .select()
      .from(schema.posts)
      .where(eq(schema.posts.status, "published"))
      .orderBy(desc(schema.posts.created_at), desc(schema.posts.id))
      .all();

    return { posts: rows };
  })
  .post(
    "/",
    ({ body, request, set }) => {
      const actor = resolveCurrentUser(request);
      if (!actor) {
        set.status = 401;
        return { success: false, errors: ["Authentication required."] };
      }

      const validated = validateCreatePostBody(body);
      if (validated.errors.length > 0 || !validated.title || !validated.slug) {
        set.status = 400;
        return { success: false, errors: validated.errors };
      }

      const existing = db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(eq(schema.posts.slug, validated.slug))
        .get();

      if (existing) {
        set.status = 409;
        return {
          success: false,
          errors: [`A post with slug "${validated.slug}" already exists.`],
        };
      }

      const post = db
        .insert(schema.posts)
        .values({
          title: validated.title,
          slug: validated.slug,
          content: sanitizeRichHtml(validated.content ?? ""),
          author_id: actor.id,
          status: validated.status ?? "draft",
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
        content: t.Optional(t.String()),
        status: t.Optional(t.Union([t.Literal("draft"), t.Literal("published")])),
      }),
    },
  )
  .put(
    "/:id",
    ({ params, body, request, set }) => {
      if (!resolveCurrentUser(request)) {
        set.status = 401;
        return { success: false, errors: ["Authentication required."] };
      }

      const id = parsePostId(params.id);
      if (id === null) {
        set.status = 400;
        return { success: false, errors: ["Invalid post ID."] };
      }

      const existing = db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.id, id))
        .get();

      if (!existing) {
        set.status = 404;
        return { success: false, errors: ["Post not found."] };
      }

      const validated = validateUpdatePostBody(body, existing);
      if (validated.errors.length > 0 || !validated.title || !validated.slug) {
        set.status = 400;
        return { success: false, errors: validated.errors };
      }

      const slugConflict = db
        .select({ id: schema.posts.id })
        .from(schema.posts)
        .where(and(eq(schema.posts.slug, validated.slug), ne(schema.posts.id, id)))
        .get();

      if (slugConflict) {
        set.status = 409;
        return {
          success: false,
          errors: [`A post with slug "${validated.slug}" already exists.`],
        };
      }

      const post = db
        .update(schema.posts)
        .set({
          title: validated.title,
          slug: validated.slug,
          content:
            body.content !== undefined
              ? sanitizeRichHtml(validated.content ?? "")
              : existing.content,
          status: validated.status ?? existing.status,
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
        status: t.Optional(t.Union([t.Literal("draft"), t.Literal("published")])),
      }),
    },
  )
  .delete("/:id", ({ params, request, set }) => {
    if (!resolveCurrentUser(request)) {
      set.status = 401;
      return { success: false, errors: ["Authentication required."] };
    }

    const id = parsePostId(params.id);
    if (id === null) {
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
  });
