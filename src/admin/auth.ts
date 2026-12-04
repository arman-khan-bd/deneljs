import { eq } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db, getSiteSettings, hasAdminAccount, schema, sqlite } from "../db";
import type { UserRole, UserStatus } from "../db/schema";

export const SESSION_COOKIE_NAME = "cms_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const INTERNAL_SECRET_KEY = "_internal_session_secret";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface CurrentUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  avatar_url: string;
  status: UserStatus;
}

interface SessionPayload {
  sub: number;
  exp: number;
}

const secretCache = new WeakMap<object, string>();

function getSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) {
    return envSecret;
  }

  const cached = secretCache.get(sqlite);
  if (cached) {
    return cached;
  }

  const existing = db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, INTERNAL_SECRET_KEY))
    .get();

  if (existing?.value) {
    secretCache.set(sqlite, existing.value);
    return existing.value;
  }

  const generated = randomBytes(32).toString("hex");
  db.insert(schema.settings)
    .values({ key: INTERNAL_SECRET_KEY, value: generated })
    .onConflictDoNothing({ target: schema.settings.key })
    .run();

  const stored = db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, INTERNAL_SECRET_KEY))
    .get();

  const secret = stored?.value || generated;
  secretCache.set(sqlite, secret);
  return secret;
}

function base64UrlEncode(input: string | Uint8Array): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

/**
 * Create a signed HMAC-SHA256 session token for a user ID.
 */
export function signSessionToken(userId: number): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload: SessionPayload = {
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${encodedPayload}`;
  const sig = createHmac("sha256", getSigningSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

/**
 * Verify a signed session token and return its payload if valid and unexpired.
 */
export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [header, encodedPayload, signature] = parts;
  if (!header || !encodedPayload || !signature) {
    return null;
  }

  const data = `${header}.${encodedPayload}`;
  const expectedSig = createHmac("sha256", getSigningSecret())
    .update(data)
    .digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as Partial<SessionPayload>;
    if (
      typeof parsed.sub !== "number" ||
      !Number.isInteger(parsed.sub) ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { sub: parsed.sub, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }

  return null;
}

/**
 * Resolve the authenticated active user from the request's session cookie.
 */
export function resolveCurrentUser(request: Request): CurrentUser | null {
  const token = parseCookieValue(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  if (!token) {
    return null;
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    return null;
  }

  const user = db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
      role: schema.users.role,
      avatar_url: schema.users.avatar_url,
      status: schema.users.status,
    })
    .from(schema.users)
    .where(eq(schema.users.id, payload.sub))
    .get();

  if (!user || user.status !== "active") {
    return null;
  }

  return user;
}

function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return request.url.startsWith("https://");
}

function buildCookieHeader(value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toSafeUser(user: typeof schema.users.$inferSelect): CurrentUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatar_url: user.avatar_url,
    status: user.status,
  };
}

function renderAuthShell(options: {
  pageTitle: string;
  siteTitle: string;
  subtitle: string;
  icon: string;
  badge?: string;
  cardHtml: string;
}): string {
  const safePageTitle = escapeHtml(options.pageTitle);
  const safeSiteTitle = escapeHtml(options.siteTitle);
  const safeSubtitle = escapeHtml(options.subtitle);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safePageTitle} — ${safeSiteTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js"></script>
  <script src="https://unpkg.com/lucide@latest"></script>
  <style>[x-cloak]{display:none!important;}</style>
</head>
<body class="min-h-screen bg-slate-950 flex items-center justify-center p-4 antialiased">
  <div class="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-8 space-y-6">
    <div class="text-center space-y-2">
      <div class="w-12 h-12 rounded-xl bg-slate-900 text-white mx-auto flex items-center justify-center">
        <i data-lucide="${escapeHtml(options.icon)}" class="w-6 h-6"></i>
      </div>
      ${
        options.badge
          ? `<span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide bg-blue-50 text-blue-700 border border-blue-200">${escapeHtml(options.badge)}</span>`
          : ""
      }
      <h1 class="text-xl font-bold text-slate-900">${safeSiteTitle}</h1>
      <p class="text-sm text-slate-500">${safeSubtitle}</p>
    </div>

    ${options.cardHtml}

    <div class="pt-2 border-t border-slate-100 text-center">
      <a href="/" class="text-xs font-medium text-slate-500 hover:text-slate-900">&larr; Back to live site</a>
    </div>
  </div>
  <script>document.addEventListener("DOMContentLoaded", () => window.lucide?.createIcons());</script>
</body>
</html>`;
}

function renderAdminSetupHtml(siteTitle: string): string {
  return renderAuthShell({
    pageTitle: "Create Admin Account",
    siteTitle,
    subtitle: "No administrator account exists yet. Create your first admin account to get started.",
    icon: "user-cog",
    badge: "Initial Setup",
    cardHtml: `
      <div
        x-data="{
          name: '',
          email: '',
          password: '',
          confirmPassword: '',
          loading: false,
          error: '',
          async submit() {
            this.error = '';
            if (this.password.length < 6) {
              this.error = 'Password must be at least 6 characters.';
              return;
            }
            if (this.password !== this.confirmPassword) {
              this.error = 'Passwords do not match.';
              return;
            }
            this.loading = true;
            try {
              const res = await fetch('/api/auth/setup-admin', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: this.name, email: this.email, password: this.password })
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.error = (data.errors && data.errors[0]) || data.error || 'Failed to create admin account.';
                return;
              }
              window.location.href = '/admin';
            } catch {
              this.error = 'Network error while creating admin account.';
            } finally {
              this.loading = false;
            }
          }
        }"
        class="space-y-4"
      >
        <div x-show="error" x-cloak class="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700" x-text="error"></div>

        <form @submit.prevent="submit()" class="space-y-4">
          <div>
            <label for="setup-name" class="block text-xs font-semibold text-slate-700 mb-1">Admin Name</label>
            <input id="setup-name" type="text" required autocomplete="name" x-model="name" placeholder="Site Administrator" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="setup-email" class="block text-xs font-semibold text-slate-700 mb-1">Admin Email</label>
            <input id="setup-email" type="email" required autocomplete="email" x-model="email" placeholder="admin@example.com" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="setup-password" class="block text-xs font-semibold text-slate-700 mb-1">Password (min 6 characters)</label>
            <input id="setup-password" type="password" required minlength="6" autocomplete="new-password" x-model="password" placeholder="••••••••" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="setup-confirm" class="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
            <input id="setup-confirm" type="password" required minlength="6" autocomplete="new-password" x-model="confirmPassword" placeholder="••••••••" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>

          <button type="submit" :disabled="loading" class="w-full py-2.5 px-4 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition" x-text="loading ? 'Creating Admin...' : 'Create Admin Account'"></button>
        </form>
      </div>
    `,
  });
}

function renderLoginHtml(siteTitle: string): string {
  return renderAuthShell({
    pageTitle: "Sign In",
    siteTitle,
    subtitle: "Sign in to your account",
    icon: "shield-check",
    cardHtml: `
      <div
        x-data="{
          email: '',
          password: '',
          loading: false,
          error: '',
          async submit() {
            this.loading = true;
            this.error = '';
            try {
              const res = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: this.email, password: this.password })
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.error = (data.errors && data.errors[0]) || data.error || 'Invalid credentials.';
                return;
              }
              window.location.href = '/admin';
            } catch {
              this.error = 'Network error while signing in.';
            } finally {
              this.loading = false;
            }
          }
        }"
        class="space-y-4"
      >
        <div x-show="error" x-cloak class="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700" x-text="error"></div>

        <form @submit.prevent="submit()" class="space-y-4">
          <div>
            <label for="login-email" class="block text-xs font-semibold text-slate-700 mb-1">Email</label>
            <input id="login-email" type="email" required autocomplete="email" x-model="email" placeholder="you@example.com" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>

          <div>
            <label for="login-password" class="block text-xs font-semibold text-slate-700 mb-1">Password</label>
            <input id="login-password" type="password" required autocomplete="current-password" x-model="password" placeholder="••••••••" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>

          <button type="submit" :disabled="loading" class="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 transition" x-text="loading ? 'Signing in...' : 'Sign In'"></button>
        </form>

        <p class="text-center text-xs text-slate-500">
          Don't have an account?
          <a href="/register" class="font-semibold text-blue-600 hover:underline">Register</a>
        </p>
      </div>
    `,
  });
}

function renderRegisterHtml(siteTitle: string): string {
  return renderAuthShell({
    pageTitle: "Create Account",
    siteTitle,
    subtitle: "Register a new author account",
    icon: "user-plus",
    cardHtml: `
      <div
        x-data="{
          name: '',
          email: '',
          password: '',
          confirmPassword: '',
          loading: false,
          error: '',
          async submit() {
            this.error = '';
            if (this.password.length < 6) {
              this.error = 'Password must be at least 6 characters.';
              return;
            }
            if (this.password !== this.confirmPassword) {
              this.error = 'Passwords do not match.';
              return;
            }
            this.loading = true;
            try {
              const res = await fetch('/api/auth/register', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name: this.name, email: this.email, password: this.password })
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.error = (data.errors && data.errors[0]) || data.error || 'Registration failed.';
                return;
              }
              window.location.href = '/admin';
            } catch {
              this.error = 'Network error while creating account.';
            } finally {
              this.loading = false;
            }
          }
        }"
        class="space-y-4"
      >
        <div x-show="error" x-cloak class="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700" x-text="error"></div>

        <form @submit.prevent="submit()" class="space-y-4">
          <div>
            <label for="reg-name" class="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
            <input id="reg-name" type="text" required autocomplete="name" x-model="name" placeholder="Jane Doe" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="reg-email" class="block text-xs font-semibold text-slate-700 mb-1">Email</label>
            <input id="reg-email" type="email" required autocomplete="email" x-model="email" placeholder="jane@example.com" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="reg-password" class="block text-xs font-semibold text-slate-700 mb-1">Password (min 6 characters)</label>
            <input id="reg-password" type="password" required minlength="6" autocomplete="new-password" x-model="password" placeholder="••••••••" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>
          <div>
            <label for="reg-confirm" class="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
            <input id="reg-confirm" type="password" required minlength="6" autocomplete="new-password" x-model="confirmPassword" placeholder="••••••••" class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20">
          </div>

          <button type="submit" :disabled="loading" class="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 transition" x-text="loading ? 'Creating account...' : 'Create Account'"></button>
        </form>

        <p class="text-center text-xs text-slate-500">
          Already have an account?
          <a href="/login" class="font-semibold text-blue-600 hover:underline">Sign In</a>
        </p>
      </div>
    `,
  });
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

function handleSetupPageRequest(request: Request): Response {
  if (hasAdminAccount()) {
    const current = resolveCurrentUser(request);
    return redirect(current ? "/admin" : "/admin/login");
  }

  const site = getSiteSettings();
  return new Response(renderAdminSetupHtml(site.site_title), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function handleLoginPageRequest(request: Request): Response {
  if (!hasAdminAccount()) {
    return redirect("/admin/setup");
  }
  if (resolveCurrentUser(request)) {
    return redirect("/admin");
  }

  const site = getSiteSettings();
  return new Response(renderLoginHtml(site.site_title), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function handleRegisterPageRequest(request: Request): Response {
  if (!hasAdminAccount()) {
    return redirect("/admin/setup");
  }
  if (resolveCurrentUser(request)) {
    return redirect("/admin");
  }

  const site = getSiteSettings();
  return new Response(renderRegisterHtml(site.site_title), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

/**
 * Auth UI & API routes (/admin/setup, /setup, /login, /admin/login, /register, /api/auth/*).
 */
export const authRoutes = new Elysia()
  .get("/admin/setup", ({ request }) => handleSetupPageRequest(request))
  .get("/setup", ({ request }) => handleSetupPageRequest(request))
  .get("/admin/login", ({ request }) => handleLoginPageRequest(request))
  .get("/login", ({ request }) => handleLoginPageRequest(request))
  .get("/register", ({ request }) => handleRegisterPageRequest(request))
  .post(
    "/api/auth/setup-admin",
    async ({ body, request, set }) => {
      if (hasAdminAccount()) {
        set.status = 403;
        return {
          success: false,
          errors: ["An admin account already exists. Setup is disabled."],
        };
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

      const passwordHash = await Bun.password.hash(body.password);

      const outcome = db.transaction(
        (
          tx,
        ):
          | { ok: true; user: typeof schema.users.$inferSelect }
          | { ok: false; status: 403 | 409; error: string } => {
          const existingAdmin = tx
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(eq(schema.users.role, "admin"))
            .limit(1)
            .get();

          if (existingAdmin) {
            return {
              ok: false,
              status: 403,
              error: "An admin account already exists. Setup is disabled.",
            };
          }

          const duplicateEmail = tx
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(eq(schema.users.email, email))
            .get();

          if (duplicateEmail) {
            return {
              ok: false,
              status: 409,
              error: `A user with email "${email}" already exists.`,
            };
          }

          const created = tx
            .insert(schema.users)
            .values({
              name,
              email,
              password_hash: passwordHash,
              role: "admin",
              avatar_url: "",
              status: "active",
            })
            .returning()
            .get();

          return { ok: true, user: created };
        },
      );

      if (!outcome.ok) {
        set.status = outcome.status;
        return { success: false, errors: [outcome.error] };
      }

      const token = signSessionToken(outcome.user.id);
      set.headers["set-cookie"] = buildCookieHeader(
        token,
        SESSION_TTL_SECONDS,
        isSecureRequest(request),
      );
      set.status = 201;

      return {
        success: true,
        user: toSafeUser(outcome.user),
      };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        email: t.String({ minLength: 3 }),
        password: t.String({ minLength: 6 }),
      }),
    },
  )
  .post(
    "/api/auth/register",
    async ({ body, request, set }) => {
      if (!hasAdminAccount()) {
        set.status = 400;
        return {
          success: false,
          errors: ["Please create the initial admin account at /admin/setup first."],
        };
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
        return { success: false, errors: ["An account with this email already exists."] };
      }

      const passwordHash = await Bun.password.hash(body.password);
      const created = db
        .insert(schema.users)
        .values({
          name,
          email,
          password_hash: passwordHash,
          role: "author",
          avatar_url: "",
          status: "active",
        })
        .returning()
        .get();

      const token = signSessionToken(created.id);
      set.headers["set-cookie"] = buildCookieHeader(
        token,
        SESSION_TTL_SECONDS,
        isSecureRequest(request),
      );
      set.status = 201;

      return {
        success: true,
        user: toSafeUser(created),
      };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        email: t.String({ minLength: 3 }),
        password: t.String({ minLength: 6 }),
      }),
    },
  )
  .post(
    "/api/auth/login",
    async ({ body, request, set }) => {
      const email = body.email.trim().toLowerCase();
      const user = db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email))
        .get();

      if (!user) {
        set.status = 401;
        return { success: false, errors: ["Invalid email or password."] };
      }

      const validPassword = await Bun.password.verify(body.password, user.password_hash);
      if (!validPassword) {
        set.status = 401;
        return { success: false, errors: ["Invalid email or password."] };
      }

      if (user.status !== "active") {
        set.status = 403;
        return { success: false, errors: ["Account is suspended."] };
      }

      const token = signSessionToken(user.id);
      set.headers["set-cookie"] = buildCookieHeader(
        token,
        SESSION_TTL_SECONDS,
        isSecureRequest(request),
      );

      return {
        success: true,
        user: toSafeUser(user),
      };
    },
    {
      body: t.Object({
        email: t.String({ minLength: 3 }),
        password: t.String({ minLength: 1 }),
      }),
    },
  )
  .post("/api/auth/logout", ({ request, set }) => {
    set.headers["set-cookie"] = buildCookieHeader("", 0, isSecureRequest(request));
    return { success: true };
  })
  .get("/api/auth/me", ({ request }) => {
    const user = resolveCurrentUser(request);
    return {
      authenticated: Boolean(user),
      hasAdmin: hasAdminAccount(),
      user,
    };
  })
  .post(
    "/api/auth/profile",
    async ({ body, request, set }) => {
      const current = resolveCurrentUser(request);
      if (!current) {
        set.status = 401;
        return { success: false, errors: ["Authentication required."] };
      }

      const name = body.name.trim();
      if (!name) {
        set.status = 400;
        return { success: false, errors: ["Name cannot be empty."] };
      }

      const existing = db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, current.id))
        .get();
      if (!existing) {
        set.status = 404;
        return { success: false, errors: ["User not found."] };
      }

      let passwordHash = existing.password_hash;
      if (body.new_password && body.new_password.length > 0) {
        if (body.new_password.length < 6) {
          set.status = 400;
          return { success: false, errors: ["New password must be at least 6 characters."] };
        }
        if (!body.current_password) {
          set.status = 400;
          return {
            success: false,
            errors: ["Current password is required to set a new password."],
          };
        }
        const verified = await Bun.password.verify(
          body.current_password,
          existing.password_hash,
        );
        if (!verified) {
          set.status = 400;
          return { success: false, errors: ["Current password is incorrect."] };
        }
        passwordHash = await Bun.password.hash(body.new_password);
      }

      const updated = db
        .update(schema.users)
        .set({ name, password_hash: passwordHash })
        .where(eq(schema.users.id, current.id))
        .returning()
        .get();

      return {
        success: true,
        user: toSafeUser(updated),
      };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        current_password: t.Optional(t.String()),
        new_password: t.Optional(t.String()),
      }),
    },
  );
