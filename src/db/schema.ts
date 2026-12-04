import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const userRoles = ["admin", "editor", "author"] as const;
export type UserRole = (typeof userRoles)[number];

export const userStatuses = ["active", "suspended"] as const;
export type UserStatus = (typeof userStatuses)[number];

export const postStatuses = ["draft", "published"] as const;
export type PostStatus = (typeof postStatuses)[number];

/** CMS users with role-based access control. */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  password_hash: text("password_hash").notNull(),
  role: text("role", { enum: userRoles }).notNull().default("author"),
  avatar_url: text("avatar_url").notNull().default(""),
  status: text("status", { enum: userStatuses }).notNull().default("active"),
  created_at: integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

/** Post categories. */
export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  created_at: integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

/** Site-wide key-value settings. */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** Blog posts and page content. */
export const posts = sqliteTable("posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  content: text("content").notNull(),
  excerpt: text("excerpt").notNull().default(""),
  featured_image: text("featured_image").notNull().default(""),
  category_id: integer("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  author_id: integer("author_id").references(() => users.id, {
    onDelete: "set null",
  }),
  meta_title: text("meta_title").notNull().default(""),
  meta_description: text("meta_description").notNull().default(""),
  status: text("status", { enum: postStatuses }).notNull().default("draft"),
  created_at: integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
  updated_at: integer("updated_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

/** Uploaded media files stored in public/uploads/. */
export const media = sqliteTable("media", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  filename: text("filename").notNull().unique(),
  original_name: text("original_name").notNull(),
  mime_type: text("mime_type").notNull(),
  size_bytes: integer("size_bytes").notNull(),
  url: text("url").notNull(),
  alt_text: text("alt_text").notNull().default(""),
  uploaded_by: integer("uploaded_by").references(() => users.id, {
    onDelete: "set null",
  }),
  created_at: integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

/** Registered themes and their JSON configuration payloads. */
export const themes = sqliteTable("themes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  version: text("version").notNull(),
  author: text("author").notNull(),
  config_json: text("config_json").notNull().default("{}"),
  custom_settings_json: text("custom_settings_json").notNull().default("{}"),
  created_at: integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

export type Setting = typeof settings.$inferSelect;
export type NewSetting = typeof settings.$inferInsert;

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;

export type MediaItem = typeof media.$inferSelect;
export type NewMediaItem = typeof media.$inferInsert;

export type Theme = typeof themes.$inferSelect;
export type NewTheme = typeof themes.$inferInsert;
