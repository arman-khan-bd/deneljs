import { serializeSafeJson } from "../layout";

export interface CategoryListItem {
  id: number;
  name: string;
  slug: string;
  description: string;
  post_count: number;
}

/**
 * Render the WordPress-style two-column Categories Manager (/admin/categories).
 */
export function renderCategoriesPage(initialCategories: CategoryListItem[]): string {
  const seed = serializeSafeJson({ categories: initialCategories });

  return `
    <script id="categories-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("categoriesManager", () => ({
          categories: [],
          editingId: null,
          slugEdited: false,
          form: { name: "", slug: "", description: "" },
          errors: [],
          saving: false,
          confirmDeleteId: null,

          init() {
            const el = document.getElementById("categories-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.categories = Array.isArray(seed.categories) ? seed.categories : [];
          },

          slugify(v) {
            return String(v || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          },

          onNameInput() {
            if (!this.editingId && !this.slugEdited) {
              this.form.slug = this.slugify(this.form.name);
            }
          },

          startEdit(cat) {
            this.editingId = cat.id;
            this.slugEdited = true;
            this.errors = [];
            this.form = { name: cat.name, slug: cat.slug, description: cat.description || "" };
          },

          resetForm() {
            this.editingId = null;
            this.slugEdited = false;
            this.errors = [];
            this.form = { name: "", slug: "", description: "" };
          },

          async reload() {
            const res = await fetch("/api/admin/categories?t=" + Date.now(), { cache: "no-store" });
            if (res.ok) {
              const data = await res.json();
              this.categories = Array.isArray(data.categories) ? data.categories : [];
            }
          },

          async save() {
            this.saving = true;
            this.errors = [];
            const url = this.editingId ? "/api/admin/categories/" + this.editingId : "/api/admin/categories";
            const method = this.editingId ? "PUT" : "POST";

            try {
              const res = await fetch(url, {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify(this.form)
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Failed to save category."];
                return;
              }
              await this.reload();
              this.resetForm();
              window.cmsToast("success", method === "POST" ? "Category created." : "Category updated.");
            } catch {
              this.errors = ["Network error while saving category."];
            } finally {
              this.saving = false;
            }
          },

          async remove(id) {
            try {
              const res = await fetch("/api/admin/categories/" + id, { method: "DELETE" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to delete category.");
                return;
              }
              if (this.editingId === id) this.resetForm();
              this.confirmDeleteId = null;
              await this.reload();
              window.cmsToast("success", "Category deleted.");
            } catch {
              window.cmsToast("error", "Network error while deleting category.");
            }
          }
        }));
      });
    </script>

    <div x-data="categoriesManager" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <!-- Left Form -->
      <div class="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <h2 class="text-base font-semibold text-slate-900 mb-4" x-text="editingId ? 'Edit Category' : 'Add New Category'"></h2>

        <div x-show="errors.length > 0" x-cloak class="mb-4 rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
          <template x-for="(err, idx) in errors" :key="idx">
            <p x-text="err"></p>
          </template>
        </div>

        <form @submit.prevent="save()" class="space-y-4">
          <div>
            <label for="cat-name" class="block text-xs font-medium text-slate-700 mb-1">Name</label>
            <input
              id="cat-name"
              type="text"
              required
              x-model="form.name"
              @input="onNameInput()"
              placeholder="e.g. Tutorials"
              class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            >
          </div>

          <div>
            <label for="cat-slug" class="block text-xs font-medium text-slate-700 mb-1">Slug</label>
            <input
              id="cat-slug"
              type="text"
              required
              x-model="form.slug"
              @input="slugEdited = true"
              placeholder="tutorials"
              class="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none"
            >
          </div>

          <div>
            <label for="cat-desc" class="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <textarea
              id="cat-desc"
              rows="3"
              x-model="form.description"
              placeholder="Optional description..."
              class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            ></textarea>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="submit"
              :disabled="saving"
              class="flex-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
              x-text="saving ? 'Saving...' : (editingId ? 'Update Category' : 'Add Category')"
            ></button>
            <button x-show="editingId" type="button" @click="resetForm()" class="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50">
              Cancel
            </button>
          </div>
        </form>
      </div>

      <!-- Right Table -->
      <div class="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <span class="text-sm font-semibold text-slate-800">Categories (<span x-text="categories.length"></span>)</span>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th class="px-5 py-3">Name</th>
                <th class="px-5 py-3">Slug</th>
                <th class="px-5 py-3">Description</th>
                <th class="px-5 py-3 text-center">Posts</th>
                <th class="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              <tr x-show="categories.length === 0">
                <td colspan="5" class="px-5 py-8 text-center text-sm text-slate-500">No categories yet.</td>
              </tr>
              <template x-for="cat in categories" :key="cat.id">
                <tr class="hover:bg-slate-50/70">
                  <td class="px-5 py-3.5 text-sm font-semibold text-slate-900" x-text="cat.name"></td>
                  <td class="px-5 py-3.5 text-xs font-mono text-slate-500" x-text="cat.slug"></td>
                  <td class="px-5 py-3.5 text-xs text-slate-600 max-w-xs truncate" x-text="cat.description || '—'"></td>
                  <td class="px-5 py-3.5 text-center">
                    <span class="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700" x-text="cat.post_count"></span>
                  </td>
                  <td class="px-5 py-3.5 text-right whitespace-nowrap space-x-2">
                    <button type="button" @click="startEdit(cat)" class="text-xs font-medium text-blue-600 hover:underline">Edit</button>
                    <button x-show="confirmDeleteId !== cat.id" type="button" @click="confirmDeleteId = cat.id" class="text-xs font-medium text-red-600 hover:underline">Delete</button>
                    <span x-show="confirmDeleteId === cat.id" class="inline-flex items-center gap-1">
                      <button type="button" @click="remove(cat.id)" class="px-2 py-0.5 rounded bg-red-600 text-white text-xs font-medium">Confirm</button>
                      <button type="button" @click="confirmDeleteId = null" class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">Cancel</button>
                    </span>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}
