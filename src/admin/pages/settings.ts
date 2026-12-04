import type { SiteSettingsMap } from "../../db";
import { serializeSafeJson } from "../layout";

/**
 * Render the tabbed Settings Manager (/admin/settings).
 */
export function renderSettingsPage(initialSettings: SiteSettingsMap): string {
  const seed = serializeSafeJson({ settings: initialSettings });

  return `
    <script id="settings-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("settingsManager", () => ({
          tab: "general",
          form: {
            site_title: "",
            site_tagline: "",
            site_logo: "",
            favicon: "",
            posts_per_page: 10,
            seo_default_desc: "",
            ai_provider: "openai-compatible",
            ai_model: "gpt-4o-mini",
            ai_enabled: true
          },
          errors: [],
          saving: false,

          init() {
            const el = document.getElementById("settings-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            if (seed.settings) {
              this.form = { ...this.form, ...seed.settings };
            }
          },

          pickMedia(field) {
            window.openMediaPicker((url) => {
              this.form[field] = url;
            });
          },

          async save() {
            this.saving = true;
            this.errors = [];
            try {
              const res = await fetch("/api/admin/settings", {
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
              if (data.settings) {
                this.form = { ...this.form, ...data.settings };
              }
              window.cmsToast("success", "Settings saved and cache refreshed.");
            } catch {
              this.errors = ["Network error while saving settings."];
            } finally {
              this.saving = false;
            }
          }
        }));
      });
    </script>

    <div x-data="settingsManager" class="max-w-4xl space-y-5">
      <!-- Tabs -->
      <div class="flex items-center gap-1 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm w-fit">
        <button type="button" @click="tab = 'general'" :class="tab === 'general' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'" class="px-4 py-1.5 rounded-lg text-sm font-medium transition">General</button>
        <button type="button" @click="tab = 'seo'" :class="tab === 'seo' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'" class="px-4 py-1.5 rounded-lg text-sm font-medium transition">Reading &amp; SEO</button>
        <button type="button" @click="tab = 'ai'" :class="tab === 'ai' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'" class="px-4 py-1.5 rounded-lg text-sm font-medium transition">AI Agent Config</button>
      </div>

      <div x-show="errors.length > 0" x-cloak class="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-red-700 space-y-1">
        <template x-for="(err, idx) in errors" :key="idx">
          <p x-text="err"></p>
        </template>
      </div>

      <form @submit.prevent="save()" class="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-6">
        <!-- Tab 1: General -->
        <div x-show="tab === 'general'" class="space-y-4">
          <div>
            <label for="set-site-title" class="block text-xs font-semibold text-slate-700 mb-1">Site Title</label>
            <input id="set-site-title" type="text" required x-model="form.site_title" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
          </div>

          <div>
            <label for="set-tagline" class="block text-xs font-semibold text-slate-700 mb-1">Site Tagline</label>
            <input id="set-tagline" type="text" x-model="form.site_tagline" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div class="space-y-2">
              <label for="set-logo" class="block text-xs font-semibold text-slate-700">Site Logo</label>
              <div class="flex items-center gap-2">
                <input id="set-logo" type="text" x-model="form.site_logo" placeholder="/uploads/logo.png" class="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none">
                <button type="button" @click="pickMedia('site_logo')" class="px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100">Choose</button>
              </div>
              <img x-show="form.site_logo" :src="form.site_logo" alt="Site logo preview" class="h-12 rounded border border-slate-200 object-contain bg-slate-50 p-1">
            </div>

            <div class="space-y-2">
              <label for="set-favicon" class="block text-xs font-semibold text-slate-700">Favicon</label>
              <div class="flex items-center gap-2">
                <input id="set-favicon" type="text" x-model="form.favicon" placeholder="/uploads/favicon.png" class="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none">
                <button type="button" @click="pickMedia('favicon')" class="px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100">Choose</button>
              </div>
              <img x-show="form.favicon" :src="form.favicon" alt="Favicon preview" class="h-10 w-10 rounded border border-slate-200 object-contain bg-slate-50 p-1">
            </div>
          </div>
        </div>

        <!-- Tab 2: Reading & SEO -->
        <div x-show="tab === 'seo'" class="space-y-4">
          <div>
            <label for="set-per-page" class="block text-xs font-semibold text-slate-700 mb-1">Posts Per Page</label>
            <input id="set-per-page" type="number" min="1" max="100" required x-model.number="form.posts_per_page" class="w-40 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
          </div>

          <div>
            <label for="set-seo-desc" class="block text-xs font-semibold text-slate-700 mb-1">Default Meta Description</label>
            <textarea id="set-seo-desc" rows="3" x-model="form.seo_default_desc" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none"></textarea>
          </div>
        </div>

        <!-- Tab 3: AI Agent Config -->
        <div x-show="tab === 'ai'" class="space-y-4">
          <div>
            <label for="set-ai-provider" class="block text-xs font-semibold text-slate-700 mb-1">AI Provider</label>
            <input id="set-ai-provider" type="text" x-model="form.ai_provider" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none">
          </div>

          <div>
            <label for="set-ai-model" class="block text-xs font-semibold text-slate-700 mb-1">Default AI Model</label>
            <input id="set-ai-model" type="text" x-model="form.ai_model" placeholder="gpt-4o-mini" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none">
          </div>

          <div class="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div>
              <p class="text-sm font-medium text-slate-900">Enable AI Theme Generation</p>
              <p class="text-xs text-slate-500">Controls whether <code>POST /api/ai/generate-theme</code> accepts requests.</p>
            </div>
            <label class="inline-flex items-center cursor-pointer gap-2">
              <input type="checkbox" x-model="form.ai_enabled" class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500">
              <span class="text-xs font-medium text-slate-700" x-text="form.ai_enabled ? 'Enabled' : 'Disabled'"></span>
            </label>
          </div>
        </div>

        <div class="pt-4 border-t border-slate-200 flex items-center justify-end">
          <button
            type="submit"
            :disabled="saving"
            class="px-5 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition"
            x-text="saving ? 'Saving...' : 'Save Settings'"
          ></button>
        </div>
      </form>
    </div>
  `;
}
