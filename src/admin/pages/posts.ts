import { serializeSafeJson } from "../layout";

export interface PostsPageCategory {
  id: number;
  name: string;
  slug: string;
}

export interface PostListItem {
  id: number;
  slug: string;
  title: string;
  excerpt: string;
  category_id: number | null;
  category_name: string | null;
  author_name: string | null;
  status: "draft" | "published";
  updated_at: number;
}

export interface EditablePost {
  id?: number;
  title: string;
  slug: string;
  content: string;
  excerpt: string;
  featured_image: string;
  category_id: number | null;
  meta_title: string;
  meta_description: string;
  status: "draft" | "published";
}

/**
 * Render the Posts Manager list page (/admin/posts).
 */
export function renderPostsListPage(
  initialPosts: PostListItem[],
  categories: PostsPageCategory[],
): string {
  const seed = serializeSafeJson({ posts: initialPosts, categories });

  return `
    <script id="posts-list-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("postsListManager", () => ({
          posts: [],
          categories: [],
          q: "",
          statusFilter: "all",
          categoryFilter: "",
          confirmDeleteId: null,
          togglingId: null,
          loading: false,

          init() {
            const el = document.getElementById("posts-list-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.posts = Array.isArray(seed.posts) ? seed.posts : [];
            this.categories = Array.isArray(seed.categories) ? seed.categories : [];
          },

          formatDate(sec) {
            if (!sec) return "—";
            return new Date(sec * 1000).toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            });
          },

          async fetchFiltered() {
            this.loading = true;
            try {
              const params = new URLSearchParams();
              if (this.q.trim()) params.set("q", this.q.trim());
              if (this.statusFilter !== "all") params.set("status", this.statusFilter);
              if (this.categoryFilter) params.set("category_id", this.categoryFilter);
              params.set("t", String(Date.now()));
              const res = await fetch("/api/admin/posts?" + params.toString(), { cache: "no-store" });
              const data = await res.json();
              if (res.ok) {
                this.posts = Array.isArray(data.posts) ? data.posts : [];
              }
            } finally {
              this.loading = false;
            }
          },

          async toggleStatus(post) {
            this.togglingId = post.id;
            const nextStatus = post.status === "published" ? "draft" : "published";
            try {
              const res = await fetch("/api/admin/posts/" + post.id, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ status: nextStatus }),
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to update status.");
                return;
              }
              post.status = nextStatus;
              if (data.post?.updated_at) post.updated_at = data.post.updated_at;
              window.cmsToast("success", nextStatus === "published" ? "Post published." : "Moved to draft.");
            } catch {
              window.cmsToast("error", "Network error while toggling status.");
            } finally {
              this.togglingId = null;
            }
          },

          async deletePost(id) {
            try {
              const res = await fetch("/api/admin/posts/" + id, { method: "DELETE" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to delete post.");
                return;
              }
              this.confirmDeleteId = null;
              this.posts = this.posts.filter((p) => p.id !== id);
              window.cmsToast("success", "Post deleted.");
            } catch {
              window.cmsToast("error", "Network error while deleting post.");
            }
          },
        }));
      });
    </script>

    <div x-data="postsListManager" class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2.5 flex-1">
          <input
            type="search"
            x-model="q"
            @input.debounce.250ms="fetchFiltered()"
            placeholder="Search posts..."
            class="w-full sm:w-64 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
          <select
            x-model="statusFilter"
            @change="fetchFiltered()"
            class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="published">Published</option>
            <option value="draft">Draft</option>
          </select>
          <select
            x-model="categoryFilter"
            @change="fetchFiltered()"
            class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="">All categories</option>
            <template x-for="cat in categories" :key="cat.id">
              <option :value="String(cat.id)" x-text="cat.name"></option>
            </template>
          </select>
        </div>

        <a
          href="/admin/posts/new"
          class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition"
        >
          <i data-lucide="plus" class="w-4 h-4"></i>
          New Post
        </a>
      </div>

      <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th class="px-5 py-3">Post</th>
                <th class="px-5 py-3">Category</th>
                <th class="px-5 py-3">Author</th>
                <th class="px-5 py-3">Status</th>
                <th class="px-5 py-3">Updated</th>
                <th class="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              <tr x-show="posts.length === 0">
                <td colspan="6" class="px-5 py-10 text-center text-sm text-slate-500">No matching posts found.</td>
              </tr>
              <template x-for="post in posts" :key="post.id">
                <tr class="hover:bg-slate-50/70">
                  <td class="px-5 py-3.5">
                    <a :href="'/admin/posts/' + post.id + '/edit'" class="text-sm font-semibold text-slate-900 hover:text-blue-600" x-text="post.title"></a>
                    <div class="text-xs font-mono text-slate-400" x-text="'/post/' + post.slug"></div>
                  </td>
                  <td class="px-5 py-3.5 text-xs text-slate-600" x-text="post.category_name || 'Uncategorized'"></td>
                  <td class="px-5 py-3.5 text-xs text-slate-600" x-text="post.author_name || '—'"></td>
                  <td class="px-5 py-3.5">
                    <button
                      type="button"
                      :disabled="togglingId === post.id"
                      @click="toggleStatus(post)"
                      title="Click to toggle Published / Draft"
                      class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium border cursor-pointer transition hover:opacity-80"
                      :class="post.status === 'published' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'"
                      x-text="post.status"
                    ></button>
                  </td>
                  <td class="px-5 py-3.5 text-xs text-slate-500" x-text="formatDate(post.updated_at)"></td>
                  <td class="px-5 py-3.5 text-right whitespace-nowrap">
                    <div class="inline-flex items-center gap-2">
                      <a x-show="post.status === 'published'" :href="'/post/' + post.slug" target="_blank" rel="noopener" class="text-xs font-medium text-slate-500 hover:text-slate-900">View</a>
                      <a :href="'/admin/posts/' + post.id + '/edit'" class="text-xs font-medium text-blue-600 hover:underline">Edit</a>
                      <button x-show="confirmDeleteId !== post.id" type="button" @click="confirmDeleteId = post.id" class="text-xs font-medium text-red-600 hover:underline">Delete</button>
                      <span x-show="confirmDeleteId === post.id" class="inline-flex items-center gap-1">
                        <button type="button" @click="deletePost(post.id)" class="px-2 py-0.5 rounded bg-red-600 text-white text-xs font-medium">Confirm</button>
                        <button type="button" @click="confirmDeleteId = null" class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">Cancel</button>
                      </span>
                    </div>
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

/**
 * Render the Post Create/Edit view (/admin/posts/new & /admin/posts/:id/edit) with Tiptap rich text editor.
 */
export function renderPostEditorPage(
  post: EditablePost,
  categories: PostsPageCategory[],
): string {
  const seed = serializeSafeJson({ post, categories, postId: post.id ?? null });
  const isEdit = Boolean(post.id);

  return `
    <style>
      .tiptap-prose p.is-editor-empty:first-child::before {
        content: attr(data-placeholder);
        float: left;
        color: #94a3b8;
        pointer-events: none;
        height: 0;
      }
      .tiptap-prose > * + * { margin-top: 0.75em; }
      .tiptap-prose h1 { font-size: 1.65rem; line-height: 1.25; font-weight: 700; color: #0f172a; margin-top: 1.1em; }
      .tiptap-prose h2 { font-size: 1.35rem; line-height: 1.3; font-weight: 700; color: #0f172a; margin-top: 1em; }
      .tiptap-prose h3 { font-size: 1.125rem; line-height: 1.35; font-weight: 600; color: #0f172a; margin-top: 0.9em; }
      .tiptap-prose ul { list-style-type: disc; padding-left: 1.5rem; }
      .tiptap-prose ol { list-style-type: decimal; padding-left: 1.5rem; }
      .tiptap-prose li > p { margin: 0.15em 0; }
      .tiptap-prose blockquote {
        border-left: 3px solid #2563eb;
        padding: 0.4rem 0.9rem;
        background: #f8fafc;
        color: #475569;
        border-radius: 0 0.5rem 0.5rem 0;
      }
      .tiptap-prose code {
        background: #f1f5f9;
        color: #0f172a;
        padding: 0.15rem 0.35rem;
        border-radius: 0.35rem;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 0.85em;
      }
      .tiptap-prose pre {
        background: #0f172a;
        color: #e2e8f0;
        padding: 0.9rem 1rem;
        border-radius: 0.65rem;
        overflow-x: auto;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 0.82rem;
      }
      .tiptap-prose pre code { background: transparent; color: inherit; padding: 0; font-size: inherit; }
      .tiptap-prose hr { border: 0; border-top: 1px solid #e2e8f0; margin: 1.25rem 0; }
      .tiptap-prose a { color: #2563eb; text-decoration: underline; }
      .tiptap-prose img { max-width: 100%; max-height: 380px; border-radius: 0.65rem; border: 1px solid #e2e8f0; object-fit: cover; }
      .tiptap-prose img.ProseMirror-selectednode { outline: 2px solid #2563eb; outline-offset: 2px; }
    </style>
    <script id="post-editor-seed" type="application/json">${seed}</script>
    <script src="/admin/assets/tiptap-editor.js"></script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("postEditor", () => ({
          isEdit: ${isEdit ? "true" : "false"},
          postId: null,
          slugEdited: ${isEdit ? "true" : "false"},
          editorTab: "write",
          editorReady: false,
          tiptap: null,
          plainText: "",
          linkOpen: false,
          linkUrl: "",
          toolbarState: {
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            code: false,
            paragraph: true,
            heading1: false,
            heading2: false,
            heading3: false,
            bulletList: false,
            orderedList: false,
            blockquote: false,
            codeBlock: false,
            link: false,
            linkHref: "",
            canUndo: false,
            canRedo: false,
          },
          categories: [],
          form: {
            title: "",
            slug: "",
            content: "",
            excerpt: "",
            featured_image: "",
            category_id: "",
            meta_title: "",
            meta_description: "",
            status: "draft"
          },
          errors: [],
          saving: false,

          init() {
            const el = document.getElementById("post-editor-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.categories = Array.isArray(seed.categories) ? seed.categories : [];
            this.postId = seed.postId || null;
            const p = seed.post || {};
            this.form = {
              title: p.title || "",
              slug: p.slug || "",
              content: p.content || "",
              excerpt: p.excerpt || "",
              featured_image: p.featured_image || "",
              category_id: p.category_id ? String(p.category_id) : "",
              meta_title: p.meta_title || "",
              meta_description: p.meta_description || "",
              status: p.status || "draft"
            };
            this.plainText = this.extractPlainText(this.form.content);
            this.$nextTick(() => this.mountTiptap());
          },

          destroy() {
            if (this.tiptap) {
              this.tiptap.destroy();
              this.tiptap = null;
            }
          },

          mountTiptap() {
            if (this.tiptap || !this.$refs.tiptapHost || !window.CmsTiptap) {
              return;
            }
            this.tiptap = window.CmsTiptap.createEditor({
              element: this.$refs.tiptapHost,
              content: this.form.content || "",
              placeholder: "Write your post content with rich headings, formatting, links, and images...",
              onUpdate: ({ html, text }) => {
                this.form.content = html;
                this.plainText = text;
              },
              onStateChange: (state) => {
                this.toolbarState = state;
              },
            });
            this.plainText = this.tiptap.getText();
            this.editorReady = true;
          },

          extractPlainText(html) {
            const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
            return (doc.body?.textContent || "").trim();
          },

          switchTab(nextTab) {
            if (nextTab === this.editorTab) return;
            if (this.editorTab === "write" && this.tiptap) {
              this.form.content = this.tiptap.getHTML();
              this.plainText = this.tiptap.getText();
            } else if (this.editorTab === "html") {
              this.plainText = this.extractPlainText(this.form.content);
            }

            this.editorTab = nextTab;

            if (nextTab === "write" && this.tiptap) {
              this.tiptap.setContent(this.form.content || "");
              this.plainText = this.tiptap.getText();
              this.$nextTick(() => this.tiptap?.focus());
            }
          },

          get wordCount() {
            const text = (this.editorTab === "html" ? this.extractPlainText(this.form.content) : this.plainText).trim();
            return text ? text.split(/\\s+/).length : 0;
          },

          get readingMinutes() {
            return Math.max(1, Math.ceil(this.wordCount / 200));
          },

          get previewHtml() {
            const raw = this.editorTab === "write" && this.tiptap ? this.tiptap.getHTML() : (this.form.content || "");
            if (!raw.trim()) {
              return "<p class='text-slate-400 italic'>Nothing to preview yet.</p>";
            }
            const doc = new DOMParser().parseFromString(raw, "text/html");
            const blocked = doc.body.querySelectorAll("script,style,iframe,object,embed,svg,math,form");
            blocked.forEach((node) => node.remove());
            const all = doc.body.querySelectorAll("*");
            all.forEach((el) => {
              for (const attr of Array.from(el.attributes)) {
                const name = attr.name.toLowerCase();
                if (name.startsWith("on") || name === "style") {
                  el.removeAttribute(attr.name);
                } else if ((name === "href" || name === "src") && /^\\s*(javascript|data|vbscript):/i.test(attr.value)) {
                  el.removeAttribute(attr.name);
                }
              }
            });
            return doc.body.innerHTML;
          },

          slugify(v) {
            return String(v || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          },

          onTitleInput() {
            if (!this.isEdit && !this.slugEdited) {
              this.form.slug = this.slugify(this.form.title);
            }
          },

          toggleLinkBar() {
            this.linkOpen = !this.linkOpen;
            if (this.linkOpen) {
              this.linkUrl = this.toolbarState.linkHref || "https://";
            }
          },

          applyLink() {
            if (!this.tiptap) return;
            this.tiptap.setLink(this.linkUrl);
            this.linkOpen = false;
          },

          removeLink() {
            if (!this.tiptap) return;
            this.tiptap.unsetLink();
            this.linkUrl = "";
            this.linkOpen = false;
          },

          insertImageFromMedia() {
            window.openMediaPicker((url, file) => {
              const alt = (file && (file.alt_text || file.original_name)) || "image";
              if (this.editorTab !== "write") {
                this.switchTab("write");
              }
              if (this.tiptap) {
                this.tiptap.insertImage(url, alt);
                this.form.content = this.tiptap.getHTML();
              } else {
                this.form.content = (this.form.content || "") + '<p><img src="' + url + '" alt="' + alt.replace(/"/g, "") + '"></p>';
              }
            });
          },

          pickFeaturedImage() {
            window.openMediaPicker((url) => {
              this.form.featured_image = url;
            });
          },

          async save() {
            this.saving = true;
            this.errors = [];
            if (this.editorTab === "write" && this.tiptap) {
              this.form.content = this.tiptap.getHTML();
            }

            const payload = {
              title: this.form.title,
              slug: this.form.slug,
              content: this.form.content,
              excerpt: this.form.excerpt,
              featured_image: this.form.featured_image,
              category_id: this.form.category_id ? Number(this.form.category_id) : null,
              meta_title: this.form.meta_title,
              meta_description: this.form.meta_description,
              status: this.form.status
            };

            const url = this.isEdit ? "/api/admin/posts/" + this.postId : "/api/admin/posts";
            const method = this.isEdit ? "PUT" : "POST";

            try {
              const res = await fetch(url, {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload)
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Failed to save post."];
                window.cmsToast("error", this.errors[0]);
                return;
              }

              if (data.post && typeof data.post.content === "string") {
                this.form.content = data.post.content;
              }
              window.cmsToast("success", this.isEdit ? "Post updated." : "Post created.");
              if (!this.isEdit && data.post && data.post.id) {
                window.location.href = "/admin/posts/" + data.post.id + "/edit";
              }
            } catch {
              this.errors = ["Network error while saving post."];
            } finally {
              this.saving = false;
            }
          }
        }));
      });
    </script>

    <div x-data="postEditor" class="space-y-5">
      <div class="flex items-center justify-between gap-3">
        <a href="/admin/posts" class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
          <i data-lucide="arrow-left" class="w-4 h-4"></i>
          Back to Posts
        </a>
        <div class="flex items-center gap-2">
          <a x-show="isEdit && form.status === 'published'" :href="'/post/' + form.slug" target="_blank" rel="noopener" class="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50">
            View Published Post &rarr;
          </a>
          <button
            type="button"
            @click="save()"
            :disabled="saving"
            class="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 transition"
            x-text="saving ? 'Saving...' : (isEdit ? 'Update Post' : 'Create Post')"
          ></button>
        </div>
      </div>

      <div x-show="errors.length > 0" x-cloak class="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-red-700 space-y-1">
        <template x-for="(err, idx) in errors" :key="idx">
          <p x-text="err"></p>
        </template>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Main Content Column -->
        <div class="lg:col-span-8 space-y-5">
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div>
              <label for="editor-title" class="block text-xs font-semibold text-slate-700 mb-1">Title</label>
              <input
                id="editor-title"
                type="text"
                x-model="form.title"
                @input="onTitleInput()"
                placeholder="Post title"
                class="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base font-medium focus:border-blue-500 focus:outline-none"
              >
            </div>

            <div>
              <label for="editor-slug" class="block text-xs font-semibold text-slate-700 mb-1">Slug</label>
              <input
                id="editor-slug"
                type="text"
                x-model="form.slug"
                @input="slugEdited = true"
                placeholder="post-url-slug"
                class="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none"
              >
            </div>

            <!-- Tiptap Rich Text Editor -->
            <div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-1.5">
                  <button type="button" @click="switchTab('write')" :class="editorTab === 'write' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'" class="px-2.5 py-1 rounded-md text-xs font-medium transition">Visual Editor</button>
                  <button type="button" @click="switchTab('html')" :class="editorTab === 'html' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'" class="px-2.5 py-1 rounded-md text-xs font-medium transition">HTML Source</button>
                  <button type="button" @click="switchTab('preview')" :class="editorTab === 'preview' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'" class="px-2.5 py-1 rounded-md text-xs font-medium transition">Preview</button>
                </div>
                <div class="flex items-center gap-2 text-xs text-slate-500">
                  <span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">Tiptap WYSIWYG</span>
                  <span x-text="wordCount + ' words · ' + readingMinutes + ' min read'"></span>
                </div>
              </div>

              <div x-show="editorTab === 'write'" class="rounded-xl border border-slate-300 overflow-hidden bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 transition">
                <!-- Formatting Toolbar -->
                <div class="flex flex-wrap items-center gap-1 px-2.5 py-2 bg-slate-50 border-b border-slate-200">
                  <button type="button" @click="tiptap?.undo()" :disabled="!toolbarState.canUndo" title="Undo" class="px-2 py-1 rounded text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-40">
                    <i data-lucide="undo-2" class="w-3.5 h-3.5"></i>
                  </button>
                  <button type="button" @click="tiptap?.redo()" :disabled="!toolbarState.canRedo" title="Redo" class="px-2 py-1 rounded text-xs font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-40">
                    <i data-lucide="redo-2" class="w-3.5 h-3.5"></i>
                  </button>

                  <span class="w-px h-4 bg-slate-300 mx-1"></span>

                  <button type="button" @click="tiptap?.setParagraph()" :class="toolbarState.paragraph ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Paragraph" class="px-2 py-1 rounded text-xs font-medium">P</button>
                  <button type="button" @click="tiptap?.toggleHeading(1)" :class="toolbarState.heading1 ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Heading 1" class="px-2 py-1 rounded text-xs font-bold">H1</button>
                  <button type="button" @click="tiptap?.toggleHeading(2)" :class="toolbarState.heading2 ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Heading 2" class="px-2 py-1 rounded text-xs font-bold">H2</button>
                  <button type="button" @click="tiptap?.toggleHeading(3)" :class="toolbarState.heading3 ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Heading 3" class="px-2 py-1 rounded text-xs font-bold">H3</button>

                  <span class="w-px h-4 bg-slate-300 mx-1"></span>

                  <button type="button" @click="tiptap?.toggleBold()" :class="toolbarState.bold ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Bold" class="px-2 py-1 rounded text-xs font-bold">B</button>
                  <button type="button" @click="tiptap?.toggleItalic()" :class="toolbarState.italic ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Italic" class="px-2 py-1 rounded text-xs italic font-serif">I</button>
                  <button type="button" @click="tiptap?.toggleUnderline()" :class="toolbarState.underline ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Underline" class="px-2 py-1 rounded text-xs underline">U</button>
                  <button type="button" @click="tiptap?.toggleStrike()" :class="toolbarState.strike ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Strikethrough" class="px-2 py-1 rounded text-xs line-through">S</button>
                  <button type="button" @click="tiptap?.toggleCode()" :class="toolbarState.code ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Inline code" class="px-2 py-1 rounded text-xs font-mono">&lt;/&gt;</button>

                  <span class="w-px h-4 bg-slate-300 mx-1"></span>

                  <button type="button" @click="tiptap?.toggleBulletList()" :class="toolbarState.bulletList ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Bullet list" class="px-2 py-1 rounded text-xs font-medium">
                    <i data-lucide="list" class="w-3.5 h-3.5"></i>
                  </button>
                  <button type="button" @click="tiptap?.toggleOrderedList()" :class="toolbarState.orderedList ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Numbered list" class="px-2 py-1 rounded text-xs font-medium">
                    <i data-lucide="list-ordered" class="w-3.5 h-3.5"></i>
                  </button>
                  <button type="button" @click="tiptap?.toggleBlockquote()" :class="toolbarState.blockquote ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Quote" class="px-2 py-1 rounded text-xs font-medium">
                    <i data-lucide="quote" class="w-3.5 h-3.5"></i>
                  </button>
                  <button type="button" @click="tiptap?.toggleCodeBlock()" :class="toolbarState.codeBlock ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Code block" class="px-2 py-1 rounded text-xs font-mono">{ }</button>
                  <button type="button" @click="tiptap?.setHorizontalRule()" title="Divider line" class="px-2 py-1 rounded text-xs font-medium text-slate-700 hover:bg-slate-200">&mdash;</button>

                  <span class="w-px h-4 bg-slate-300 mx-1"></span>

                  <button type="button" @click="toggleLinkBar()" :class="toolbarState.link || linkOpen ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'" title="Insert or edit link" class="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium">
                    <i data-lucide="link" class="w-3.5 h-3.5"></i>
                    <span>Link</span>
                  </button>
                  <button type="button" @click="insertImageFromMedia()" title="Insert image from Media Library" class="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100">
                    <i data-lucide="image-plus" class="w-3.5 h-3.5"></i>
                    <span>Image</span>
                  </button>
                  <button type="button" @click="tiptap?.clearFormatting()" title="Clear formatting" class="px-2 py-1 rounded text-xs text-slate-500 hover:bg-slate-200">Clear</button>
                </div>

                <!-- Inline Link Popover Bar -->
                <div x-show="linkOpen" x-cloak class="flex flex-wrap items-center gap-2 px-3 py-2 bg-blue-50/70 border-b border-blue-200">
                  <input
                    type="url"
                    x-model="linkUrl"
                    @keydown.enter.prevent="applyLink()"
                    placeholder="https://example.com"
                    class="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs focus:border-blue-500 focus:outline-none"
                  >
                  <button type="button" @click="applyLink()" class="px-2.5 py-1 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700">Apply</button>
                  <button x-show="toolbarState.link" type="button" @click="removeLink()" class="px-2.5 py-1 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-medium hover:bg-red-100">Unlink</button>
                  <button type="button" @click="linkOpen = false" class="px-2 py-1 rounded-md text-xs text-slate-600 hover:bg-slate-200">Cancel</button>
                </div>

                <!-- Tiptap Mount Node -->
                <div x-ref="tiptapHost" class="bg-white cursor-text"></div>
              </div>

              <!-- HTML Source Mode -->
              <textarea
                x-show="editorTab === 'html'"
                x-cloak
                rows="14"
                x-model="form.content"
                placeholder="<p>Write HTML post content...</p>"
                class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs font-mono focus:border-blue-500 focus:outline-none"
              ></textarea>

              <!-- Rendered Preview Mode -->
              <div
                x-show="editorTab === 'preview'"
                x-cloak
                x-html="previewHtml"
                class="tiptap-prose min-h-[320px] rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-sm text-slate-800"
              ></div>
            </div>

            <div>
              <label for="editor-excerpt" class="block text-xs font-semibold text-slate-700 mb-1">Excerpt</label>
              <textarea
                id="editor-excerpt"
                rows="3"
                x-model="form.excerpt"
                placeholder="Short summary for post listings..."
                class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none"
              ></textarea>
            </div>
          </div>

          <!-- SEO Settings -->
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <h3 class="text-sm font-semibold text-slate-900">SEO Metadata</h3>
            <div>
              <label for="editor-meta-title" class="block text-xs font-medium text-slate-700 mb-1">Meta Title</label>
              <input
                id="editor-meta-title"
                type="text"
                x-model="form.meta_title"
                placeholder="Defaults to post title if blank"
                class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
            </div>
            <div>
              <label for="editor-meta-desc" class="block text-xs font-medium text-slate-700 mb-1">Meta Description</label>
              <textarea
                id="editor-meta-desc"
                rows="2"
                x-model="form.meta_description"
                placeholder="Search engine description..."
                class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              ></textarea>
            </div>
          </div>
        </div>

        <!-- Sidebar Column -->
        <div class="lg:col-span-4 space-y-5">
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <h3 class="text-sm font-semibold text-slate-900">Publish Settings</h3>

            <div>
              <label for="editor-status" class="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                id="editor-status"
                x-model="form.status"
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </select>
            </div>

            <div>
              <label for="editor-category" class="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                id="editor-category"
                x-model="form.category_id"
                class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                <option value="">Uncategorized</option>
                <template x-for="cat in categories" :key="cat.id">
                  <option :value="String(cat.id)" :selected="form.category_id === String(cat.id)" x-text="cat.name"></option>
                </template>
              </select>
            </div>
          </div>

          <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-semibold text-slate-900">Featured Image</h3>
              <button
                type="button"
                x-show="form.featured_image"
                @click="form.featured_image = ''"
                class="text-xs text-red-600 hover:underline"
              >
                Remove
              </button>
            </div>

            <div x-show="form.featured_image" class="rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
              <img :src="form.featured_image" alt="Featured preview" class="w-full h-40 object-cover">
            </div>

            <input
              type="text"
              x-model="form.featured_image"
              placeholder="/uploads/image.webp"
              class="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
            >

            <button
              type="button"
              @click="pickFeaturedImage()"
              class="w-full px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-50 text-xs font-medium text-slate-800 hover:bg-slate-100 transition"
            >
              Select Featured Image
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}
