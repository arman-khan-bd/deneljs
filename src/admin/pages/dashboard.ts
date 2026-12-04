import { escapeHtml } from "../layout";

export interface DashboardStats {
  totalPosts: number;
  publishedPosts: number;
  categoriesCount: number;
  mediaCount: number;
  usersCount: number;
  activeTheme: string;
  activeThemeDetails: {
    name: string;
    slug: string;
    version: string;
    author: string;
    description: string;
  } | null;
  recentPosts: Array<{
    id: number;
    title: string;
    slug: string;
    status: string;
    categoryName: string | null;
    updated_at: number;
  }>;
}

function formatDate(epochSeconds: number): string {
  if (!epochSeconds) return "—";
  return new Date(epochSeconds * 1000).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Render the Admin Dashboard overview page (/admin).
 */
export function renderDashboardPage(stats: DashboardStats, isAdmin: boolean): string {
  const cards = [
    { label: "Total Posts", value: String(stats.totalPosts), icon: "file-text", color: "text-blue-600 bg-blue-50" },
    { label: "Published Posts", value: String(stats.publishedPosts), icon: "check-circle", color: "text-emerald-600 bg-emerald-50" },
    { label: "Categories", value: String(stats.categoriesCount), icon: "folder-tree", color: "text-indigo-600 bg-indigo-50" },
    { label: "Media Files", value: String(stats.mediaCount), icon: "image", color: "text-amber-600 bg-amber-50" },
    { label: "Users", value: String(stats.usersCount), icon: "users", color: "text-violet-600 bg-violet-50" },
    { label: "Active Theme", value: stats.activeThemeDetails?.name || stats.activeTheme, icon: "palette", color: "text-rose-600 bg-rose-50" },
  ];

  const cardsHtml = cards
    .map(
      (card) => `
      <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-xs font-medium text-slate-500">${escapeHtml(card.label)}</p>
          <p class="mt-1 text-xl font-bold text-slate-900 truncate">${escapeHtml(card.value)}</p>
        </div>
        <div class="w-10 h-10 rounded-lg ${card.color} flex items-center justify-center shrink-0">
          <i data-lucide="${card.icon}" class="w-5 h-5"></i>
        </div>
      </div>`,
    )
    .join("");

  const theme = stats.activeThemeDetails;
  const activeThemeCardHtml = `
    <div class="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div class="space-y-1">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            Active Theme
          </span>
          <h2 class="text-base font-bold text-slate-900">${escapeHtml(theme?.name || stats.activeTheme)}</h2>
          <span class="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">${escapeHtml(theme?.slug || stats.activeTheme)}</span>
          ${theme?.version ? `<span class="text-xs text-slate-500">v${escapeHtml(theme.version)}</span>` : ""}
        </div>
        <p class="text-xs text-slate-600">${escapeHtml(theme?.description || "Active storefront LiquidJS theme.")}${theme?.author ? ` · By ${escapeHtml(theme.author)}` : ""}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <a href="/" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50">
          <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
          Preview Site
        </a>
        ${
          isAdmin
            ? `<a href="/admin/themes/customize" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700">
                <i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i>
                Customize Theme
              </a>
              <a href="/admin/themes" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">
                <i data-lucide="palette" class="w-3.5 h-3.5"></i>
                Manage Themes
              </a>`
            : ""
        }
      </div>
    </div>
  `;

  const recentRowsHtml =
    stats.recentPosts.length === 0
      ? `<tr><td colspan="5" class="px-5 py-8 text-center text-sm text-slate-500">No posts found yet.</td></tr>`
      : stats.recentPosts
          .map((post) => {
            const badgeCls =
              post.status === "published"
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-amber-50 text-amber-700 border-amber-200";
            return `
            <tr class="hover:bg-slate-50/70">
              <td class="px-5 py-3.5 text-sm font-medium text-slate-900">
                <a href="/admin/posts/${post.id}/edit" class="hover:text-blue-600">${escapeHtml(post.title)}</a>
              </td>
              <td class="px-5 py-3.5 text-xs text-slate-600">${escapeHtml(post.categoryName || "Uncategorized")}</td>
              <td class="px-5 py-3.5">
                <span class="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border ${badgeCls}">${escapeHtml(post.status)}</span>
              </td>
              <td class="px-5 py-3.5 text-xs text-slate-500">${escapeHtml(formatDate(post.updated_at))}</td>
              <td class="px-5 py-3.5 text-right text-xs font-medium space-x-2">
                <a href="/admin/posts/${post.id}/edit" class="text-blue-600 hover:underline">Edit</a>
                ${post.status === "published" ? `<a href="/post/${escapeHtml(post.slug)}" target="_blank" rel="noopener" class="text-slate-500 hover:text-slate-900">View</a>` : ""}
              </td>
            </tr>`;
          })
          .join("");

  return `
    <div class="space-y-6">
      <!-- Stat Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        ${cardsHtml}
      </div>

      <!-- Active Theme Showcase -->
      ${activeThemeCardHtml}

      <!-- Quick Actions -->
      <div class="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="text-sm font-semibold text-slate-900">Quick Actions</h2>
          <p class="text-xs text-slate-500">Jump straight into common CMS workflows.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5">
          <a href="/admin/posts/new" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition">
            <i data-lucide="plus" class="w-4 h-4"></i>
            New Post
          </a>
          <a href="/admin/media" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition">
            <i data-lucide="upload" class="w-4 h-4"></i>
            Upload Media
          </a>
          <a href="/admin/categories" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition">
            <i data-lucide="folder-tree" class="w-4 h-4"></i>
            Manage Categories
          </a>
          ${
            isAdmin
              ? `<a href="/admin/themes" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition">
                  <i data-lucide="palette" class="w-4 h-4"></i>
                  Upload Theme
                </a>`
              : ""
          }
        </div>
      </div>

      <!-- 5 Most Recent Posts -->
      <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 class="text-sm font-semibold text-slate-900">Recent Posts</h2>
          <a href="/admin/posts" class="text-xs font-medium text-blue-600 hover:text-blue-700">View all &rarr;</a>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th class="px-5 py-3">Title</th>
                <th class="px-5 py-3">Category</th>
                <th class="px-5 py-3">Status</th>
                <th class="px-5 py-3">Updated</th>
                <th class="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              ${recentRowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}
