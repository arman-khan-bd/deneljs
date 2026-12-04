import { serializeSafeJson } from "../layout";

export interface ThemePageItem {
  id: number;
  slug: string;
  name: string;
  version: string;
  author: string;
  config: Record<string, unknown>;
  customSettings: Record<string, string>;
  active: boolean;
}

/**
 * Render the Theme Manager & Uploader view (/admin/themes).
 */
export function renderThemesPage(
  initialThemes: ThemePageItem[],
  activeTheme: string,
): string {
  const seed = serializeSafeJson({ themes: initialThemes, activeTheme });

  return `
    <script id="themes-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("themesManager", () => ({
          themes: [],
          activeTheme: "default",
          isDragging: false,
          uploading: false,
          uploadErrors: [],
          activatingSlug: null,

          aiSlug: "",
          aiPrompt: "",
          generatingAi: false,
          aiErrors: [],

          init() {
            const el = document.getElementById("themes-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.themes = Array.isArray(seed.themes) ? seed.themes : [];
            this.activeTheme = seed.activeTheme || "default";
          },

          async refreshThemes() {
            const res = await fetch("/api/themes?t=" + Date.now(), { cache: "no-store" });
            if (res.ok) {
              const data = await res.json();
              this.themes = Array.isArray(data.themes) ? data.themes : [];
              this.activeTheme = data.activeTheme || this.activeTheme;
            }
          },

          handleDrop(e) {
            this.isDragging = false;
            const file = e.dataTransfer?.files?.[0];
            if (file) this.uploadZip(file);
          },

          handleFileSelect(e) {
            const input = e.target;
            const file = input?.files?.[0];
            if (file) this.uploadZip(file);
            if (input) input.value = "";
          },

          async uploadZip(file) {
            this.uploading = true;
            this.uploadErrors = [];
            const fd = new FormData();
            fd.append("file", file);

            try {
              const res = await fetch("/api/themes/upload", { method: "POST", body: fd });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.uploadErrors = Array.isArray(data.errors) ? data.errors : ["Upload failed validation."];
                window.cmsToast("error", this.uploadErrors[0]);
                return;
              }
              await this.refreshThemes();
              window.cmsToast("success", "Installed theme " + data.theme.name + " v" + data.theme.version + ".");
            } catch {
              this.uploadErrors = ["Network error while uploading theme zip."];
            } finally {
              this.uploading = false;
            }
          },

          async activateTheme(slug) {
            this.activatingSlug = slug;
            try {
              const res = await fetch("/api/themes/" + encodeURIComponent(slug) + "/activate", { method: "POST" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to activate theme.");
                return;
              }
              this.activeTheme = data.activeTheme;
              this.themes = this.themes.map((t) => ({ ...t, active: t.slug === this.activeTheme }));
              window.cmsToast("success", 'Activated theme "' + slug + '".');
            } catch {
              window.cmsToast("error", "Network error while activating theme.");
            } finally {
              this.activatingSlug = null;
            }
          },

          async generateWithAi() {
            this.generatingAi = true;
            this.aiErrors = [];
            try {
              const res = await fetch("/api/ai/generate-theme", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ slug: this.aiSlug, prompt: this.aiPrompt })
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.aiErrors = Array.isArray(data.errors) ? data.errors : ["AI theme generation failed."];
                window.cmsToast("error", this.aiErrors[0]);
                return;
              }
              this.aiSlug = "";
              this.aiPrompt = "";
              await this.refreshThemes();
              window.cmsToast("success", "AI generated theme " + (data.theme?.name || "") + " in " + data.attempts + " attempt(s).");
            } catch {
              this.aiErrors = ["Network error during AI theme generation."];
            } finally {
              this.generatingAi = false;
            }
          }
        }));
      });
    </script>

    <div x-data="themesManager" class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-sm text-slate-500">Upload sandboxed <code>.zip</code> themes, generate themes with AI, or customize the active theme.</p>
        </div>
        <a
          href="/admin/themes/customize"
          class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition"
        >
          <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
          Customize Active Theme
        </a>
      </div>

      <!-- Drag & Drop .zip Theme Uploader -->
      <div
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="handleDrop($event)"
        :class="isDragging ? 'border-blue-500 bg-blue-50/70' : 'border-slate-300 bg-white'"
        class="rounded-xl border-2 border-dashed p-6 text-center transition"
      >
        <input x-ref="zipInput" type="file" accept=".zip,application/zip" class="hidden" @change="handleFileSelect($event)">
        <div class="max-w-md mx-auto space-y-2">
          <p class="text-sm font-medium text-slate-900" x-text="uploading ? 'Validating & installing theme zip...' : 'Drag and drop a theme .zip file here'"></p>
          <p class="text-xs text-slate-500">
            Max 10MB, 100 files. Requires <code>theme.json</code>, <code>layouts/base.liquid</code>, <code>layouts/home.liquid</code>, and <code>layouts/post.liquid</code>.
          </p>
          <div class="pt-2">
            <button type="button" :disabled="uploading" @click="$refs.zipInput.click()" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50">
              Choose .zip File
            </button>
          </div>
        </div>

        <div x-show="uploadErrors.length > 0" x-cloak class="mt-4 max-w-2xl mx-auto text-left rounded-lg bg-red-50 border border-red-200 p-4">
          <h4 class="text-xs font-semibold uppercase tracking-wide text-red-800 mb-1.5">Theme Security / Validation Failed</h4>
          <ul class="list-disc list-inside text-xs text-red-700 space-y-1">
            <template x-for="(err, idx) in uploadErrors" :key="idx">
              <li x-text="err"></li>
            </template>
          </ul>
        </div>
      </div>

      <!-- Installed Themes Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        <template x-for="theme in themes" :key="theme.slug">
          <article
            :class="theme.slug === activeTheme ? 'border-blue-500 ring-1 ring-blue-500/30' : 'border-slate-200'"
            class="bg-white rounded-xl border shadow-sm p-5 flex flex-col justify-between gap-4"
          >
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <h3 class="text-base font-semibold text-slate-900" x-text="theme.name"></h3>
                  <p class="text-xs font-mono text-slate-500" x-text="theme.slug"></p>
                </div>
                <span
                  x-show="theme.slug === activeTheme"
                  class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                >
                  Active
                </span>
              </div>

              <p class="text-xs text-slate-600" x-text="theme.config?.description || 'No description provided.'"></p>

              <div class="pt-1 flex items-center gap-2 text-xs text-slate-500">
                <span>v<span x-text="theme.version"></span></span>
                <span>&middot;</span>
                <span>By <span class="font-medium text-slate-700" x-text="theme.author"></span></span>
              </div>
            </div>

            <div class="pt-3 border-t border-slate-100 flex items-center gap-2">
              <button
                x-show="theme.slug !== activeTheme"
                type="button"
                :disabled="activatingSlug === theme.slug"
                @click="activateTheme(theme.slug)"
                class="flex-1 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition"
                x-text="activatingSlug === theme.slug ? 'Activating...' : 'Activate'"
              ></button>
              <a
                x-show="theme.slug === activeTheme"
                href="/admin/themes/customize"
                class="flex-1 text-center px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition"
              >
                Customize
              </a>
            </div>
          </article>
        </template>
      </div>

      <!-- AI Theme Generator Card -->
      <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-slate-900">Generate Theme with AI</h3>
            <p class="text-xs text-slate-500">Uses <code>POST /api/ai/generate-theme</code> with automatic self-correction against the validator.</p>
          </div>
          <a href="/api/ai/spec" target="_blank" rel="noopener" class="text-xs font-medium text-blue-600 hover:underline">View AI Spec &rarr;</a>
        </div>

        <div x-show="aiErrors.length > 0" x-cloak class="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
          <template x-for="(err, idx) in aiErrors" :key="idx">
            <p x-text="err"></p>
          </template>
        </div>

        <form @submit.prevent="generateWithAi()" class="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            type="text"
            required
            x-model="aiSlug"
            placeholder="dark-brutalist"
            class="md:col-span-3 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none"
          >
          <input
            type="text"
            required
            x-model="aiPrompt"
            placeholder="Describe the theme (e.g. Minimalist dark brutalist blog theme)"
            class="md:col-span-7 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
          <button
            type="submit"
            :disabled="generatingAi"
            class="md:col-span-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            x-text="generatingAi ? 'Generating...' : 'Generate'"
          ></button>
        </form>
      </div>
    </div>
  `;
}

/**
 * Render the Dynamic Theme Customizer view (/admin/themes/customize).
 */
export function renderThemeCustomizerPage(activeTheme: ThemePageItem | null): string {
  const seed = serializeSafeJson({ activeTheme });

  return `
    <script id="customizer-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("themeCustomizer", () => ({
          theme: null,
          schema: [],
          form: {},
          errors: [],
          saving: false,
          previewSrc: "/?preview=" + Date.now(),
          previewDevice: "desktop",

          init() {
            const el = document.getElementById("customizer-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.theme = seed.activeTheme || null;
            this.schema = Array.isArray(this.theme?.config?.settings) ? this.theme.config.settings : [];
            const next = {};
            const overrides = this.theme?.customSettings || {};
            for (const field of this.schema) {
              next[field.key] = typeof overrides[field.key] === "string" ? overrides[field.key] : field.default;
            }
            this.form = next;
          },

          refreshPreview() {
            this.previewSrc = "/?preview=" + Date.now();
          },

          async save() {
            if (!this.theme) return;
            this.saving = true;
            this.errors = [];
            try {
              const res = await fetch("/api/themes/" + encodeURIComponent(this.theme.slug) + "/settings", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(this.form)
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Failed to save settings."];
                window.cmsToast("error", this.errors[0]);
                return;
              }
              this.refreshPreview();
              window.cmsToast("success", "Theme settings saved.");
            } catch {
              this.errors = ["Network error while saving theme settings."];
            } finally {
              this.saving = false;
            }
          },

          async resetDefaults() {
            if (!this.theme) return;
            const resets = {};
            for (const field of this.schema) {
              this.form[field.key] = field.default;
              resets[field.key] = null;
            }
            this.saving = true;
            this.errors = [];
            try {
              const res = await fetch("/api/themes/" + encodeURIComponent(this.theme.slug) + "/settings", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(resets)
              });
              if (res.ok) {
                this.refreshPreview();
                window.cmsToast("success", "Reset to theme defaults.");
              }
            } finally {
              this.saving = false;
            }
          }
        }));
      });
    </script>

    <div x-data="themeCustomizer" class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <a href="/admin/themes" class="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900">
            <i data-lucide="arrow-left" class="w-4 h-4"></i>
            Back to Themes
          </a>
          <span class="text-slate-300">|</span>
          <span class="text-sm text-slate-600">
            Active Theme: <strong class="text-slate-900" x-text="theme?.name || 'None'"></strong>
            (<span class="font-mono text-xs" x-text="theme?.slug || ''"></span>)
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Dynamic Controls -->
        <div class="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-5">
          <div x-show="errors.length > 0" x-cloak class="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
            <template x-for="(err, idx) in errors" :key="idx">
              <p x-text="err"></p>
            </template>
          </div>

          <p x-show="schema.length === 0" class="text-sm text-slate-500">This theme does not define any settings in <code>theme.json</code>.</p>

          <form @submit.prevent="save()" class="space-y-4">
            <template x-for="field in schema" :key="field.key">
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label :for="'cust-' + field.key" class="block text-xs font-medium text-slate-700" x-text="field.label"></label>
                  <span class="text-[11px] font-mono text-slate-400" x-text="field.key"></span>
                </div>

                <div x-show="field.type === 'color'" class="flex items-center gap-2">
                  <input :id="'cust-' + field.key" type="color" x-model="form[field.key]" class="h-9 w-12 rounded border border-slate-300 bg-white p-0.5 cursor-pointer">
                  <input type="text" x-model="form[field.key]" class="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none">
                </div>

                <input x-show="field.type === 'text'" :id="'cust-' + field.key" type="text" x-model="form[field.key]" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none">

                <select x-show="field.type === 'select'" :id="'cust-' + field.key" x-model="form[field.key]" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none">
                  <template x-for="opt in (field.options || [])" :key="opt">
                    <option :value="opt" :selected="form[field.key] === opt" x-text="opt"></option>
                  </template>
                </select>
              </div>
            </template>

            <div x-show="schema.length > 0" class="pt-2 flex items-center gap-2">
              <button
                type="submit"
                :disabled="saving"
                class="flex-1 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                x-text="saving ? 'Saving...' : 'Save & Refresh Preview'"
              ></button>
              <button
                type="button"
                :disabled="saving"
                @click="resetDefaults()"
                class="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                Reset
              </button>
            </div>
          </form>
        </div>

        <!-- Side-by-Side Live Preview Iframe -->
        <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-slate-600">Live Preview</span>
              <span class="text-xs font-mono text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">/</span>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" @click="previewDevice = 'desktop'" :class="previewDevice === 'desktop' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'" class="px-2 py-1 rounded text-xs font-medium">Desktop</button>
              <button type="button" @click="previewDevice = 'mobile'" :class="previewDevice === 'mobile' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'" class="px-2 py-1 rounded text-xs font-medium">Mobile</button>
              <button type="button" @click="refreshPreview()" class="px-2.5 py-1 rounded text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50">Refresh</button>
            </div>
          </div>

          <div class="bg-slate-200/60 p-3 flex justify-center">
            <iframe
              :src="previewSrc"
              title="Live Theme Preview"
              :class="previewDevice === 'mobile' ? 'w-[390px]' : 'w-full'"
              class="h-[640px] bg-white rounded-lg border border-slate-200 shadow-sm transition-all duration-200"
            ></iframe>
          </div>
        </div>
      </div>
    </div>
  `;
}
