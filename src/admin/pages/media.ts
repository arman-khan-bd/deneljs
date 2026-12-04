import { serializeSafeJson } from "../layout";

export interface MediaListItem {
  id: number;
  filename: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  alt_text: string;
  created_at: number;
}

/**
 * Render the Media Library Manager (/admin/media).
 */
export function renderMediaPage(initialFiles: MediaListItem[]): string {
  const seed = serializeSafeJson({ files: initialFiles });

  return `
    <script id="media-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("mediaLibrary", () => ({
          files: [],
          search: "",
          typeFilter: "all",
          isDragging: false,
          uploading: false,
          errors: [],
          confirmDeleteId: null,

          init() {
            const el = document.getElementById("media-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.files = Array.isArray(seed.files) ? seed.files : [];

            window.addEventListener("cms-media-uploaded", (e) => {
              const incoming = e.detail?.files;
              if (Array.isArray(incoming) && incoming.length > 0) {
                this.prependFiles(incoming);
              }
            });
          },

          get filteredFiles() {
            const q = this.search.trim().toLowerCase();
            return this.files.filter((file) => {
              if (this.typeFilter === "images" && !this.isImage(file)) return false;
              if (this.typeFilter === "documents" && this.isImage(file)) return false;
              if (q) {
                const hay = (String(file.original_name || "") + " " + String(file.alt_text || "")).toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            });
          },

          prependFiles(newFiles) {
            const existingIds = new Set(this.files.map((f) => f.id));
            const uniqueNew = newFiles.filter((f) => !existingIds.has(f.id));
            this.files = [...uniqueNew, ...this.files];
          },

          isImage(file) {
            return String(file?.mime_type || "").startsWith("image/") || /\\.(webp|png|jpe?g|gif)$/i.test(file?.filename || "");
          },

          formatBytes(bytes) {
            if (!bytes) return "0 B";
            if (bytes < 1024) return bytes + " B";
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
            return (bytes / (1024 * 1024)).toFixed(2) + " MB";
          },

          async refresh() {
            const res = await fetch("/api/admin/media?t=" + Date.now(), { cache: "no-store" });
            if (res.ok) {
              const data = await res.json();
              this.files = Array.isArray(data.files) ? data.files : [];
            }
          },

          handleDrop(e) {
            this.isDragging = false;
            if (e.dataTransfer?.files?.length) {
              this.uploadFiles(e.dataTransfer.files);
            }
          },

          handleSelect(e) {
            const input = e.target;
            if (input?.files?.length) {
              this.uploadFiles(input.files);
            }
            if (input) input.value = "";
          },

          async uploadFiles(fileList) {
            this.uploading = true;
            this.errors = [];
            const fd = new FormData();
            for (const f of fileList) {
              fd.append("files", f);
            }

            try {
              const res = await fetch("/api/admin/media/upload", { method: "POST", body: fd });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Upload failed."];
                window.cmsToast("error", this.errors[0]);
                return;
              }
              if (Array.isArray(data.files) && data.files.length > 0) {
                this.prependFiles(data.files);
              } else {
                await this.refresh();
              }
              window.cmsToast("success", "Uploaded " + (data.files?.length || 1) + " file(s).");
            } catch {
              this.errors = ["Network error while uploading files."];
            } finally {
              this.uploading = false;
            }
          },

          async copyUrl(url) {
            const absolute = window.location.origin + url;
            try {
              await navigator.clipboard.writeText(absolute);
              window.cmsToast("success", "Copied URL to clipboard.");
            } catch {
              window.cmsToast("success", "URL: " + url);
            }
          },

          async saveAlt(file) {
            try {
              const res = await fetch("/api/admin/media/" + file.id, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ alt_text: file.alt_text || "" })
              });
              if (res.ok) {
                window.cmsToast("success", "Alt text saved.");
              }
            } catch {
              window.cmsToast("error", "Failed to update alt text.");
            }
          },

          async deleteFile(id) {
            try {
              const res = await fetch("/api/admin/media/" + id, { method: "DELETE" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", "Failed to delete media.");
                return;
              }
              this.confirmDeleteId = null;
              this.files = this.files.filter((f) => f.id !== id);
              window.cmsToast("success", "Media file deleted.");
            } catch {
              window.cmsToast("error", "Network error while deleting media.");
            }
          }
        }));
      });
    </script>

    <div x-data="mediaLibrary" class="space-y-6">
      <!-- Multi-file Dropzone -->
      <div
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="handleDrop($event)"
        :class="isDragging ? 'border-blue-500 bg-blue-50/70' : 'border-slate-300 bg-white'"
        class="rounded-xl border-2 border-dashed p-6 text-center transition"
      >
        <input x-ref="fileInput" type="file" multiple accept=".webp,.png,.jpg,.jpeg,.gif,.pdf" class="hidden" @change="handleSelect($event)">
        <div class="max-w-md mx-auto space-y-2">
          <p class="text-sm font-medium text-slate-900" x-text="uploading ? 'Uploading files...' : 'Drag and drop images or PDFs here'"></p>
          <p class="text-xs text-slate-500">Allowed extensions: <code>.webp</code>, <code>.png</code>, <code>.jpg</code>, <code>.jpeg</code>, <code>.gif</code>, <code>.pdf</code> (max 15MB each).</p>
          <div class="pt-2">
            <button type="button" :disabled="uploading" @click="$refs.fileInput.click()" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50">
              Select Files
            </button>
          </div>
        </div>

        <div x-show="errors.length > 0" x-cloak class="mt-4 max-w-xl mx-auto text-left rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
          <template x-for="(err, idx) in errors" :key="idx">
            <p x-text="err"></p>
          </template>
        </div>
      </div>

      <!-- Filter Bar -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            x-model="search"
            placeholder="Search filename or alt text..."
            class="w-full sm:w-64 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
          <select
            x-model="typeFilter"
            class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All types</option>
            <option value="images">Images only</option>
            <option value="documents">PDF documents</option>
          </select>
        </div>
        <span class="text-xs font-medium text-slate-500">
          Showing <span x-text="filteredFiles.length"></span> of <span x-text="files.length"></span> file(s)
        </span>
      </div>

      <!-- Responsive Grid -->
      <div x-show="filteredFiles.length === 0" x-cloak class="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
        No media files found.
      </div>

      <div x-show="filteredFiles.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
        <template x-for="file in filteredFiles" :key="file.id">
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div class="aspect-video bg-slate-100 flex items-center justify-center overflow-hidden">
              <img x-show="isImage(file)" :src="file.url" :alt="file.alt_text || file.original_name" class="w-full h-full object-cover">
              <div x-show="!isImage(file)" class="flex flex-col items-center gap-1 text-slate-500">
                <span class="px-2.5 py-1 rounded bg-slate-200 text-slate-800 font-mono text-xs font-semibold">PDF</span>
              </div>
            </div>

            <div class="p-4 space-y-3 flex-1 flex flex-col justify-between">
              <div class="space-y-1">
                <p class="text-sm font-semibold text-slate-900 truncate" x-text="file.original_name"></p>
                <div class="flex items-center justify-between text-xs text-slate-500">
                  <span x-text="formatBytes(file.size_bytes)"></span>
                  <button type="button" @click="copyUrl(file.url)" class="text-blue-600 font-medium hover:underline">Copy URL</button>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <input
                  type="text"
                  x-model="file.alt_text"
                  placeholder="Alt text..."
                  class="flex-1 min-w-0 rounded border border-slate-300 px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
                >
                <button type="button" @click="saveAlt(file)" class="px-2.5 py-1 rounded bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-200">Save</button>
              </div>

              <div class="pt-2 border-t border-slate-100 flex items-center justify-between">
                <a :href="file.url" target="_blank" rel="noopener" class="text-xs text-slate-500 hover:text-slate-900">Open</a>
                <button x-show="confirmDeleteId !== file.id" type="button" @click="confirmDeleteId = file.id" class="text-xs font-medium text-red-600 hover:underline">Delete</button>
                <span x-show="confirmDeleteId === file.id" class="inline-flex items-center gap-1">
                  <button type="button" @click="deleteFile(file.id)" class="px-2 py-0.5 rounded bg-red-600 text-white text-xs font-medium">Confirm</button>
                  <button type="button" @click="confirmDeleteId = null" class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">Cancel</button>
                </span>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  `;
}
