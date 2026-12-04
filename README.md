# deno-elysiajs

A fast CMS built with **Bun**, **ElysiaJS**, **Drizzle ORM (`bun:sqlite`)**, **sandboxed LiquidJS themes**, **Tiptap rich-text editing**, and **AI theme generation**.

## Requirements

- [Bun](https://bun.sh) `>= 1.2.0` (uses `bun:sqlite`, `Bun.password`, `Bun.build`, and `HTMLRewriter`).

## Quick Start (CLI)

Run directly in any empty project folder:

```bash
bunx deno-elysiajs --port 3000
```

Or install globally:

```bash
bun add -g deno-elysiajs
deno-elysiajs --port 3000 --data-dir ./my-site
```

On first launch, the CLI initializes:

- `data/app.db` (SQLite + Drizzle migrations)
- `themes/default/` (starter LiquidJS theme)
- `public/uploads/` (media uploads directory)

Visit `http://localhost:3000/admin/setup` to create the initial admin account.

## CLI Options & Environment Variables

| Option | Env Variable | Default | Description |
| --- | --- | --- | --- |
| `-p, --port <port>` | `PORT` | `3000` | HTTP port to bind |
| `-d, --data-dir <path>` | — | `process.cwd()` | Base directory for SQLite, themes, and uploads |
| — | `DATABASE_URL` | `<data-dir>/data/app.db` | SQLite path or `:memory:` |
| — | `THEMES_DIR` | `<data-dir>/themes` | Themes storage directory |
| — | `UPLOADS_DIR` | `<data-dir>/public/uploads` | Media uploads directory |
| — | `SESSION_SECRET` | — | Signing secret for session cookies |
| — | `AI_API_KEY` | — | API key for `/api/ai/generate-theme` |

## Local Development

```bash
bun install
bun run dev
bun run typecheck
```

## Publishing to npm

```bash
bun pm pack --dry-run
npm login
npm publish --access public
```
