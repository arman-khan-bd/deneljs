import type { CurrentUser } from "./auth";

export type AdminNavKey =
  | "dashboard"
  | "posts"
  | "categories"
  | "media"
  | "themes"
  | "users"
  | "settings";

export interface AdminLayoutOptions {
  title: string;
  activeNav: AdminNavKey;
  currentUser: CurrentUser;
  siteTitle: string;
  content: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function serializeSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

interface NavItem {
  key: AdminNavKey;
  label: string;
  href: string;
  icon: string;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", href: "/admin", icon: "layout-dashboard" },
  { key: "posts", label: "Posts", href: "/admin/posts", icon: "file-text" },
  { key: "categories", label: "Categories", href: "/admin/categories", icon: "folder-tree" },
  { key: "media", label: "Media Library", href: "/admin/media", icon: "image" },
  { key: "themes", label: "Theme Manager", href: "/admin/themes", icon: "palette", adminOnly: true },
  { key: "users", label: "Users", href: "/admin/users", icon: "users", adminOnly: true },
  { key: "settings", label: "Settings", href: "/admin/settings", icon: "settings", adminOnly: true },
];

/**
 * Render the persistent Admin Shell (sidebar, top bar, toast system, and reusable Media Picker modal).
 */
export function renderAdminLayout(options: AdminLayoutOptions): string {
  const { title, activeNav, currentUser, siteTitle, content } = options;
  const safeTitle = escapeHtml(title);
  const safeSiteTitle = escapeHtml(siteTitle);
  const safeUserName = escapeHtml(currentUser.name);
  const safeUserRole = escapeHtml(currentUser.role);

  const navLinksHtml = NAV_ITEMS.filter(
    (item) => !item.adminOnly || currentUser.role === "admin",
  )
    .map((item) => {
      const active = item.key === activeNav;
      const cls = active
        ? "bg-slate-800 text-white shadow-sm"
        : "text-slate-300 hover:bg-slate-800/60 hover:text-white";
      return `<a href="${item.href}" class="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${cls}">
        <i data-lucide="${item.icon}" class="w-4 h-4 shrink-0"></i>
        <span>${escapeHtml(item.label)}</span>
      </a>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle} — ${safeSiteTitle} Admin</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://unpkg.com/lucide@latest"></script>
  <style>
    [x-cloak] { display: none !important; }
  </style>
  <script>
    window.cmsToast = function (type, message) {
      window.dispatchEvent(new CustomEvent("cms-toast", { detail: { type, message } }));
    };

    window.openMediaPicker = function (onSelect) {
      window.dispatchEvent(new CustomEvent("cms-open-media-picker", { detail: { onSelect } }));
    };

    document.addEventListener("alpine:init", () => {
      Alpine.data("adminShell", () => ({
        sidebarOpen: false,
        toast: null,
        toastTimer: null,
        loggingOut: false,

        init() {
          window.addEventListener("cms-toast", (e) => {
            const detail = e.detail || {};
            this.showToast(detail.type || "success", detail.message || "");
          });
        },

        showToast(type, message) {
          this.toast = { type, message };
          if (this.toastTimer) clearTimeout(this.toastTimer);
          this.toastTimer = setTimeout(() => {
            this.toast = null;
          }, 3500);
        },

        async logout() {
          this.loggingOut = true;
          try {
            await fetch("/api/auth/logout", { method: "POST" });
          } finally {
            window.location.href = "/admin/login";
          }
        },
      }));

      Alpine.data("mediaPickerModal", () => ({
        open: false,
        loading: false,
        uploading: false,
        search: "",
        files: [],
        error: "",
        onSelectCallback: null,

        init() {
          window.addEventListener("cms-open-media-picker", (e) => {
            this.onSelectCallback = e.detail?.onSelect || null;
            this.search = "";
            this.open = true;
            this.loadFiles();
          });
        },

        get filteredFiles() {
          const q = this.search.trim().toLowerCase();
          if (!q) return this.files;
          return this.files.filter((f) =>
            String(f.original_name || "").toLowerCase().includes(q) ||
            String(f.alt_text || "").toLowerCase().includes(q)
          );
        },

        async loadFiles() {
          this.loading = true;
          this.error = "";
          try {
            const res = await fetch("/api/admin/media?t=" + Date.now(), { cache: "no-store" });
            const data = await res.json();
            this.files = Array.isArray(data.files) ? data.files : [];
          } catch {
            this.error = "Failed to load media library.";
          } finally {
            this.loading = false;
          }
        },

        async uploadInline(event) {
          const input = event.target;
          const fileList = input?.files;
          if (!fileList || fileList.length === 0) return;

          this.uploading = true;
          this.error = "";
          const fd = new FormData();
          for (const f of fileList) {
            fd.append("files", f);
          }

          try {
            const res = await fetch("/api/admin/media/upload", { method: "POST", body: fd });
            const data = await res.json();
            if (!res.ok || !data.success) {
              this.error = (data.errors && data.errors[0]) || "Upload failed.";
              return;
            }
            if (Array.isArray(data.files) && data.files.length > 0) {
              const existingIds = new Set(this.files.map((f) => f.id));
              const added = data.files.filter((f) => !existingIds.has(f.id));
              this.files = [...added, ...this.files];
              window.dispatchEvent(new CustomEvent("cms-media-uploaded", { detail: { files: data.files } }));
            }
            window.cmsToast("success", "Uploaded media file.");
          } catch {
            this.error = "Network error during upload.";
          } finally {
            this.uploading = false;
            if (input) input.value = "";
          }
        },

        choose(file) {
          if (typeof this.onSelectCallback === "function") {
            this.onSelectCallback(file.url, file);
          }
          this.open = false;
        },

        isImage(file) {
          return String(file?.mime_type || "").startsWith("image/") || /\\.(webp|png|jpe?g|gif)$/i.test(file?.filename || "");
        },
      }));
    });
  </script>
  <script defer src="https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js"></script>
</head>
<body class="min-h-screen bg-slate-100 text-slate-900 antialiased" x-data="adminShell">
  <div class="min-h-screen flex">
    <!-- Mobile Sidebar Backdrop -->
    <div
      x-show="sidebarOpen"
      x-cloak
      @click="sidebarOpen = false"
      class="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
    ></div>

    <!-- Persistent Left Sidebar -->
    <aside
      :class="sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'"
      class="fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-100 flex flex-col transition-transform duration-200 lg:static lg:shrink-0"
    >
      <div class="h-16 px-4 border-b border-slate-800 flex items-center justify-between">
        <a href="/admin" class="flex items-center gap-2.5 min-w-0">
          <span class="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-sm shrink-0">A</span>
          <span class="font-semibold text-sm text-white truncate">${safeSiteTitle}</span>
        </a>
        <button
          type="button"
          @click="sidebarOpen = false"
          class="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
          aria-label="Close sidebar"
        >
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>

      <nav class="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Admin navigation">
        ${navLinksHtml}
      </nav>

      <div class="p-3 border-t border-slate-800 text-xs text-slate-400 flex items-center justify-between">
        <span>Bun + Elysia CMS</span>
        <span class="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">SSR</span>
      </div>
    </aside>

    <!-- Main Column -->
    <div class="flex-1 min-w-0 flex flex-col">
      <!-- Top Bar -->
      <header class="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
        <div class="flex items-center gap-3 min-w-0">
          <button
            type="button"
            @click="sidebarOpen = true"
            class="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            aria-label="Open sidebar"
          >
            <i data-lucide="menu" class="w-5 h-5"></i>
          </button>
          <h1 class="text-base sm:text-lg font-semibold text-slate-900 truncate">${safeTitle}</h1>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <a
            href="/"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
          >
            <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
            <span class="hidden sm:inline">View Live Site</span>
          </a>

          <a
            href="/admin/profile"
            title="View your account details"
            class="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs hover:bg-slate-200/70 transition"
          >
            <span class="font-medium text-slate-800">${safeUserName}</span>
            <span class="px-1.5 py-0.5 rounded bg-slate-900 text-white uppercase text-[10px] font-semibold">${safeUserRole}</span>
          </a>

          <button
            type="button"
            @click="logout()"
            :disabled="loggingOut"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-red-600 hover:bg-red-50 transition"
          >
            <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
            <span class="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      <!-- Main View Content -->
      <main class="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        ${content}
      </main>
    </div>
  </div>

  <!-- Global Toast Notification -->
  <div
    x-show="toast"
    x-cloak
    x-transition
    class="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl px-4 py-3 text-sm font-medium shadow-lg border flex items-center gap-2"
    :class="toast?.type === 'error' ? 'bg-red-50 text-red-800 border-red-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'"
  >
    <span x-text="toast?.message"></span>
  </div>

  <!-- Reusable Media Picker Modal -->
  <div
    x-data="mediaPickerModal"
    x-show="open"
    x-cloak
    class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
  >
    <div @click.outside="open = false" class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
      <div class="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base font-semibold text-slate-900">Select Media</h3>
          <p class="text-xs text-slate-500">Pick an existing upload or upload a new file inline.</p>
        </div>
        <div class="flex items-center gap-2">
          <input
            type="search"
            x-model="search"
            placeholder="Filter media..."
            class="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
          >
          <label class="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">
            <span x-text="uploading ? 'Uploading...' : '+ Upload File'"></span>
            <input type="file" multiple accept=".webp,.png,.jpg,.jpeg,.gif,.pdf" class="hidden" @change="uploadInline($event)">
          </label>
          <button type="button" @click="open = false" class="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>
      </div>

      <div x-show="error" class="mx-5 mt-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700" x-text="error"></div>

      <div class="flex-1 overflow-y-auto p-5">
        <div x-show="loading" class="py-12 text-center text-sm text-slate-500">Loading media...</div>
        <div x-show="!loading && filteredFiles.length === 0" class="py-12 text-center text-sm text-slate-500">
          No media files found.
        </div>

        <div x-show="!loading && filteredFiles.length > 0" class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          <template x-for="file in filteredFiles" :key="file.id">
            <button
              type="button"
              @click="choose(file)"
              class="group text-left rounded-xl border border-slate-200 overflow-hidden hover:border-blue-500 hover:ring-2 hover:ring-blue-500/20 transition bg-slate-50"
            >
              <div class="aspect-square bg-slate-100 flex items-center justify-center overflow-hidden">
                <img x-show="isImage(file)" :src="file.url" :alt="file.alt_text || file.original_name" class="w-full h-full object-cover group-hover:scale-105 transition">
                <span x-show="!isImage(file)" class="px-2 py-1 rounded bg-slate-200 text-slate-700 text-xs font-mono uppercase">PDF</span>
              </div>
              <div class="p-2 bg-white border-t border-slate-200">
                <p class="text-xs font-medium text-slate-800 truncate" x-text="file.original_name"></p>
              </div>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>

  <script>
    document.addEventListener("DOMContentLoaded", () => {
      window.lucide?.createIcons();
    });
  </script>
</body>
</html>`;
}

/**
 * Render a clean 403 Forbidden page inside the persistent admin shell.
 */
export function renderForbiddenPage(currentUser: CurrentUser, siteTitle: string): string {
  return renderAdminLayout({
    title: "Access Denied",
    activeNav: "dashboard",
    currentUser,
    siteTitle,
    content: `
      <div class="max-w-lg mx-auto mt-12 bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 shadow-sm">
        <div class="w-12 h-12 rounded-full bg-red-50 text-red-600 mx-auto flex items-center justify-center">
          <i data-lucide="lock" class="w-6 h-6"></i>
        </div>
        <h2 class="text-lg font-semibold text-slate-900">Admin Role Required</h2>
        <p class="text-sm text-slate-600">Your current role (<span class="font-mono">${escapeHtml(currentUser.role)}</span>) does not have permission to access this section.</p>
        <div class="pt-2">
          <a href="/admin" class="inline-flex items-center px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800">Return to Dashboard</a>
        </div>
      </div>
    `,
  });
}
