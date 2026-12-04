# deneljs

A fast, AI-native CMS built with **Bun**, **ElysiaJS**, **Drizzle ORM (`bun:sqlite`)**, **sandboxed LiquidJS themes**, **Tiptap WYSIWYG rich-text editing**, and **Tailwind CSS + Alpine.js + Lucide icons**.

## Features

- **Sandboxed LiquidJS Theme Engine**: Locks template lookup strictly to `themes/<slug>/layouts/` and `partials/`, enforces `strictFilters: true`, `outputEscape: "escape"`, `ownPropertyOnly: true`, and passes a strictly whitelisted `{ site, theme, page, posts }` scope.
- **Secure `.zip` Theme Upload & Live Switching**: Validates archives in memory with `fflate` (max 10 MB, 100 files), blocks Zip Slip / path traversal, enforces a strict file extension allowlist, validates `theme.json` with TypeBox (`ThemeConfigSchema`), and pre-parses every `.liquid` file before installation.
- **AI Theme Generator**: Exposes a machine-readable theme specification at `GET /api/ai/spec` and generates + installs validated themes via `POST /api/ai/generate-theme` with automatic self-correction on validation errors.
- **Tiptap Rich Text Editor**: Visual WYSIWYG editor (`@tiptap/core`, `StarterKit`, `Image`, `Placeholder`) with formatting toolbar, inline link bar, Media Library image insertion, HTML source view, live preview, word count, and server-side `HTMLRewriter` sanitization.
- **Complete Admin CMS Panel (`/admin`)**:
  - **First-Run Admin Setup & Auth**: Guided setup at `/admin/setup` when no admin exists, plus login, public registration (`/register`), self-profile (`/admin/profile`), and HMAC-signed `HttpOnly` cookie sessions (`cms_session`).
  - **Posts & Categories**: Search, status/category filters, one-click status toggle, SEO metadata (`meta_title`, `meta_description`), featured image selection, and WordPress-style category management.
  - **Media Library (`/admin/media`)**: Multi-file uploader (`.webp`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.pdf`, max 15 MB per file), alt-text editing, type filters, copy URL, and reusable inline Media Picker modal.
  - **Theme Store & Live Customizer**: Drag-and-drop `.zip` uploader, instant theme activation, auto-generated customization controls (`color`, `text`, `select`) with side-by-side live preview, and AI theme generation UI.
  - **Users & Settings (Admin Only)**: Role-based user CRUD (`admin`, `editor`, `author`), user stats & recent posts modal, and site/SEO/AI configuration.
- **Public Blog & Starter Theme (`themes/default` v1.1.0)**: Responsive post grid, category archives (`/category/:slug`), keyword search (`/?q=...`), pagination (`posts_per_page`), and customizable accent color, typography, and surface style.

## Requirements

- [Bun](https://bun.sh) `>= 1.2.0` (required for `bun:sqlite`, `Bun.password`, `Bun.build`, `Bun.file`, and `HTMLRewriter`).

## Quick Start (CLI)

Run directly in any project folder:

```bash
bunx deneljs --port 3000
```

Or install globally:

```bash
bun add -g deneljs
deneljs --port 3000 --data-dir ./my-site
```

On first run, `deneljs` automatically initializes inside your working directory (or `--data-dir`):

- `data/app.db` (SQLite database with Drizzle migrations & seed data)
- `themes/default/` (copied starter LiquidJS theme if missing)
- `public/uploads/` (media upload directory)

Open `http://localhost:3000/admin/setup` to create your initial admin account.

## Programmatic Usage

You can also embed the Elysia app inside a Bun project:

```ts
import { createApp } from "deneljs";

const app = createApp();
app.listen(3000);
```

## CLI Options & Environment Variables

| CLI Option | Environment Variable | Default | Description |
| --- | --- | --- | --- |
| `-p, --port <port>` | `PORT` | `3000` | HTTP port to listen on |
| `-d, --data-dir <path>` | — | `process.cwd()` | Base directory for SQLite, themes, and uploads |
| `-v, --version` | — | — | Print package version |
| `-h, --help` | — | — | Show CLI help message |
| — | `DATABASE_URL` | `<data-dir>/data/app.db` | SQLite file path or `":memory:"` |
| — | `THEMES_DIR` | `<data-dir>/themes` | Theme storage directory |
| — | `UPLOADS_DIR` | `<data-dir>/public/uploads` | Uploaded media directory |
| — | `SESSION_SECRET` | Auto-generated in DB | HMAC signing secret for `cms_session` cookies |
| — | `AI_API_KEY` | — | API key for OpenAI-compatible AI theme generation |
| — | `AI_BASE_URL` | `https://api.openai.com/v1` | Custom OpenAI-compatible API base URL |

## Routes & API Overview

### Public & Auth Pages

- `GET /` — Active theme home feed (supports `?q=`, `?category=`, `?page=`)
- `GET /category/:slug` — Category archive page (`404` if missing)
- `GET /post/:slug` — Single published post page
- `GET /themes/:slug/assets/*` — Path-traversal-safe static theme assets
- `GET /uploads/*` — Path-traversal-safe uploaded media files
- `GET /health` — Database connectivity check
- `GET /admin/setup` (alias `/setup`), `GET /admin/login` (alias `/login`), `GET /register`

### Auth APIs

- `POST /api/auth/setup-admin` — Create the first admin account (only when no admin exists)
- `POST /api/auth/register` — Register a new author account
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/profile`

### Admin Panel Pages (`/admin/*`)

- `GET /admin` — Dashboard overview & active theme card
- `GET /admin/posts`, `GET /admin/posts/new`, `GET /admin/posts/:id/edit`
- `GET /admin/categories`
- `GET /admin/media`
- `GET /admin/themes`, `GET /admin/themes/customize` *(admin role)*
- `GET /admin/users` *(admin role)*
- `GET /admin/settings` *(admin role)*
- `GET /admin/profile`

### CMS & Theme APIs

- `GET/POST /api/posts`, `PUT/DELETE /api/posts/:id`
- `GET/POST /api/admin/posts`, `GET/PUT/DELETE /api/admin/posts/:id`
- `GET/POST /api/admin/categories`, `PUT/DELETE /api/admin/categories/:id`
- `GET /api/admin/media`, `POST /api/admin/media/upload`, `PUT/DELETE /api/admin/media/:id`
- `GET/POST/PUT/DELETE /api/admin/users`, `GET /api/admin/users/:id` *(admin role)*
- `GET/POST /api/admin/settings` *(admin role)*
- `GET /api/themes`
- `POST /api/themes/upload`, `POST /api/themes/:slug/activate`, `POST /api/themes/:slug/settings` *(admin role)*
- `GET /api/ai/spec`, `POST /api/ai/generate-theme`

## Theme Package Specification

Uploaded `.zip` themes must satisfy:

- **Max archive size**: 10 MB, max 100 files
- **Required files**: `theme.json`, `layouts/base.liquid`, `layouts/home.liquid`, `layouts/post.liquid`
- **Allowed extensions only**: `.liquid`, `.json`, `.css`, `.webp`, `.png`, `.jpg`, `.jpeg`, `.woff2` (scripts like `.js`, `.ts`, `.html`, `.svg`, `.php`, `.sh` are rejected)
- **Theme `slug`**: lowercase alphanumeric with hyphens (`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
- **Settings types**: `"color"`, `"text"`, `"select"` (with `options`)
- **Whitelisted Liquid variables**: `site` (`title`, `tagline`, `logo`, `favicon`, `seo_default_desc`, `active_theme`, `categories`, `user`), `theme` (`name`, `slug`, `version`, `author`, `description`, `settings`), `page`, and `posts`.

## Development

```bash
bun install
bun run dev         # Start server with watch reload
bun run start       # Start server directly
bun run cli         # Run CLI entrypoint
bun run typecheck   # Run TypeScript check (bun check)
bun run db:generate # Generate Drizzle migrations
bun run db:push     # Push Drizzle schema changes
bun run db:studio   # Open Drizzle Studio
```

## Project Structure

```text
src/
  cli.ts                 # CLI entrypoint & starter theme bootstrap
  server.ts              # Elysia app factory, public routes, themes & AI routes
  admin/                 # Auth, persistent shell, Tiptap bundle, SSR admin pages
  ai/                    # AI theme specification & LLM generator
  db/                    # SQLite connection, Drizzle schema & seed logic
  engine/                # LiquidJS sandbox renderer, TypeBox schema & zip validator
  routes/                # /api/admin/*, /api/posts, and /uploads/* handlers
  utils/                 # HTMLRewriter rich-text sanitizer
drizzle/                 # SQLite SQL migrations
themes/default/          # Built-in default LiquidJS theme (v1.1.0)
```

## License

[MIT](LICENSE)
