#!/usr/bin/env bun
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

interface CliArgs {
  help: boolean;
  version: boolean;
  port?: number;
  dataDir?: string;
}

function readPackageVersion(): string {
  try {
    const pkgPath = resolve(import.meta.dir, "../package.json");
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function printHelp(): void {
  console.log(`deno-elysiajs v${readPackageVersion()}

Usage:
  deno-elysiajs [options]

Options:
  -p, --port <port>       Port to listen on (default: $PORT or 3000)
  -d, --data-dir <path>   Base directory for data/, themes/, and public/uploads/ (default: cwd)
  -v, --version           Show version number
  -h, --help              Show this help message

Environment Variables:
  PORT                    HTTP server port (default: 3000)
  DATABASE_URL            SQLite file path or ":memory:" (default: <data-dir>/data/app.db)
  THEMES_DIR              Directory for themes (default: <data-dir>/themes)
  UPLOADS_DIR             Directory for uploaded media (default: <data-dir>/public/uploads)
  SESSION_SECRET          HMAC secret for admin session cookies
  AI_API_KEY              OpenAI-compatible API key for AI theme generation
`);
}

function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = { help: false, version: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "-h" || arg === "--help") {
      result.help = true;
    } else if (arg === "-v" || arg === "--version") {
      result.version = true;
    } else if (arg === "-p" || arg === "--port") {
      const next = argv[++i];
      const parsed = Number(next);
      if (!next || !Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        console.error(`Invalid port: "${next ?? ""}"`);
        process.exit(1);
      }
      result.port = parsed;
    } else if (arg.startsWith("--port=")) {
      const raw = arg.slice("--port=".length);
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        console.error(`Invalid port: "${raw}"`);
        process.exit(1);
      }
      result.port = parsed;
    } else if (arg === "-d" || arg === "--data-dir") {
      const next = argv[++i];
      if (!next) {
        console.error("Missing path argument for --data-dir");
        process.exit(1);
      }
      result.dataDir = next;
    } else if (arg.startsWith("--data-dir=")) {
      const raw = arg.slice("--data-dir=".length);
      if (!raw) {
        console.error("Missing path argument for --data-dir");
        process.exit(1);
      }
      result.dataDir = raw;
    } else {
      console.error(`Unknown option: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  return result;
}

function bootstrapStarterTheme(themesDir: string): void {
  const bundledDefault = resolve(import.meta.dir, "../themes/default");
  const targetDefault = resolve(themesDir, "default");
  const targetManifest = resolve(targetDefault, "theme.json");

  if (!existsSync(targetManifest) && existsSync(bundledDefault)) {
    mkdirSync(themesDir, { recursive: true });
    cpSync(bundledDefault, targetDefault, { recursive: true });
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.version) {
    console.log(readPackageVersion());
    return;
  }

  const baseDir = resolve(args.dataDir ?? process.cwd());
  const dbPath = process.env.DATABASE_URL?.trim() || resolve(baseDir, "data/app.db");
  const themesDir = process.env.THEMES_DIR?.trim() || resolve(baseDir, "themes");
  const uploadsDir = process.env.UPLOADS_DIR?.trim() || resolve(baseDir, "public/uploads");

  process.env.DATABASE_URL = dbPath;
  process.env.THEMES_DIR = themesDir;
  process.env.UPLOADS_DIR = uploadsDir;

  if (dbPath !== ":memory:") {
    const rawFile = dbPath.startsWith("file:") ? dbPath.slice("file:".length) : dbPath;
    mkdirSync(dirname(resolve(rawFile)), { recursive: true });
  }
  mkdirSync(themesDir, { recursive: true });
  mkdirSync(uploadsDir, { recursive: true });
  bootstrapStarterTheme(themesDir);

  if (args.port !== undefined) {
    process.env.PORT = String(args.port);
  }

  const { createApp } = await import("./server");
  const configuredPort = Number(process.env.PORT ?? 3000);
  const port = Number.isFinite(configuredPort) && configuredPort >= 0 ? configuredPort : 3000;

  const app = createApp();
  app.listen(port);

  const host = app.server?.hostname ?? "localhost";
  const actualPort = app.server?.port ?? port;
  console.log(`Server listening at http://${host}:${actualPort}`);
  console.log(`Data directory: ${baseDir}`);
}

await main();
