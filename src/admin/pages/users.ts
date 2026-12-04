import { serializeSafeJson } from "../layout";

export interface UserListItem {
  id: number;
  name: string;
  email: string;
  role: "admin" | "editor" | "author";
  avatar_url: string;
  status: "active" | "suspended";
  created_at: number;
}

/**
 * Render the User Manager view (/admin/users).
 */
export function renderUsersPage(
  initialUsers: UserListItem[],
  currentUserId: number,
): string {
  const seed = serializeSafeJson({ users: initialUsers, currentUserId });

  return `
    <script id="users-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("usersManager", () => ({
          users: [],
          currentUserId: null,
          modalOpen: false,
          editingId: null,
          form: { name: "", email: "", password: "", role: "author", status: "active" },
          errors: [],
          saving: false,
          confirmDeleteId: null,

          detailsOpen: false,
          detailsLoading: false,
          detailsData: null,

          init() {
            const el = document.getElementById("users-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.users = Array.isArray(seed.users) ? seed.users : [];
            this.currentUserId = seed.currentUserId || null;
          },

          formatDate(sec) {
            if (!sec) return "—";
            return new Date(sec * 1000).toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            });
          },

          initials(name) {
            return String(name || "U")
              .trim()
              .split(/\\s+/)
              .slice(0, 2)
              .map((part) => part[0] ? part[0].toUpperCase() : "")
              .join("") || "U";
          },

          openCreate() {
            this.editingId = null;
            this.errors = [];
            this.form = { name: "", email: "", password: "", role: "author", status: "active" };
            this.modalOpen = true;
          },

          openEdit(u) {
            this.editingId = u.id;
            this.errors = [];
            this.form = {
              name: u.name,
              email: u.email,
              password: "",
              role: u.role,
              status: u.status,
            };
            this.detailsOpen = false;
            this.modalOpen = true;
          },

          async openDetails(id) {
            this.detailsOpen = true;
            this.detailsLoading = true;
            this.detailsData = null;
            try {
              const res = await fetch("/api/admin/users/" + id, { cache: "no-store" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.detailsOpen = false;
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to load user details.");
                return;
              }
              this.detailsData = data;
            } catch {
              this.detailsOpen = false;
              window.cmsToast("error", "Network error loading user details.");
            } finally {
              this.detailsLoading = false;
            }
          },

          async reload() {
            const res = await fetch("/api/admin/users?t=" + Date.now(), { cache: "no-store" });
            if (res.ok) {
              const data = await res.json();
              this.users = Array.isArray(data.users) ? data.users : [];
            }
          },

          async save() {
            this.saving = true;
            this.errors = [];
            const isEdit = Boolean(this.editingId);
            const url = isEdit ? "/api/admin/users/" + this.editingId : "/api/admin/users";
            const method = isEdit ? "PUT" : "POST";

            const payload = {
              name: this.form.name,
              email: this.form.email,
              role: this.form.role,
              status: this.form.status,
              ...(this.form.password ? { password: this.form.password } : {}),
            };

            try {
              const res = await fetch(url, {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload),
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Failed to save user."];
                return;
              }
              await this.reload();
              this.modalOpen = false;
              window.cmsToast("success", isEdit ? "User updated." : "User created.");
            } catch {
              this.errors = ["Network error while saving user."];
            } finally {
              this.saving = false;
            }
          },

          async deleteUser(id) {
            try {
              const res = await fetch("/api/admin/users/" + id, { method: "DELETE" });
              const data = await res.json();
              if (!res.ok || !data.success) {
                window.cmsToast("error", (data.errors && data.errors[0]) || "Failed to delete user.");
                return;
              }
              this.confirmDeleteId = null;
              await this.reload();
              window.cmsToast("success", "User deleted.");
            } catch {
              window.cmsToast("error", "Network error while deleting user.");
            }
          },
        }));
      });
    </script>

    <div x-data="usersManager" class="space-y-5">
      <div class="flex items-center justify-between gap-3">
        <p class="text-sm text-slate-500">Manage CMS users, roles, account details, and statuses.</p>
        <button
          type="button"
          @click="openCreate()"
          class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition"
        >
          <i data-lucide="user-plus" class="w-4 h-4"></i>
          New User
        </button>
      </div>

      <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th class="px-5 py-3">Name</th>
                <th class="px-5 py-3">Email</th>
                <th class="px-5 py-3">Role</th>
                <th class="px-5 py-3">Status</th>
                <th class="px-5 py-3">Created</th>
                <th class="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              <template x-for="u in users" :key="u.id">
                <tr class="hover:bg-slate-50/70">
                  <td class="px-5 py-3.5">
                    <div class="flex items-center gap-2.5">
                      <span class="w-8 h-8 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center shrink-0" x-text="initials(u.name)"></span>
                      <span class="text-sm font-semibold text-slate-900" x-text="u.name"></span>
                      <span x-show="u.id === currentUserId" class="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold">You</span>
                    </div>
                  </td>
                  <td class="px-5 py-3.5 text-sm text-slate-600" x-text="u.email"></td>
                  <td class="px-5 py-3.5">
                    <span
                      class="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border uppercase"
                      :class="u.role === 'admin' ? 'bg-violet-50 text-violet-700 border-violet-200' : (u.role === 'editor' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-700 border-slate-200')"
                      x-text="u.role"
                    ></span>
                  </td>
                  <td class="px-5 py-3.5">
                    <span
                      class="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border"
                      :class="u.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'"
                      x-text="u.status"
                    ></span>
                  </td>
                  <td class="px-5 py-3.5 text-xs text-slate-500" x-text="formatDate(u.created_at)"></td>
                  <td class="px-5 py-3.5 text-right whitespace-nowrap">
                    <div class="inline-flex items-center gap-2">
                      <button
                        type="button"
                        @click="openDetails(u.id)"
                        class="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Details
                      </button>
                      <button type="button" @click="openEdit(u)" class="text-xs font-medium text-blue-600 hover:underline">Edit</button>
                      <span x-show="u.id !== currentUserId" class="inline-flex items-center">
                        <button x-show="confirmDeleteId !== u.id" type="button" @click="confirmDeleteId = u.id" class="text-xs font-medium text-red-600 hover:underline">Delete</button>
                        <span x-show="confirmDeleteId === u.id" class="inline-flex items-center gap-1">
                          <button type="button" @click="deleteUser(u.id)" class="px-2 py-0.5 rounded bg-red-600 text-white text-xs font-medium">Confirm</button>
                          <button type="button" @click="confirmDeleteId = null" class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-medium">Cancel</button>
                        </span>
                      </span>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>

      <!-- User Details Modal -->
      <div x-show="detailsOpen" x-cloak class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
        <div @click.outside="detailsOpen = false" class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 space-y-5">
          <div class="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 class="text-base font-semibold text-slate-900">User Details</h3>
            <button type="button" @click="detailsOpen = false" class="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div x-show="detailsLoading" class="py-10 text-center text-sm text-slate-500">Loading user details...</div>

          <div x-show="!detailsLoading && detailsData" class="space-y-5">
            <div class="flex items-center gap-4">
              <div class="w-14 h-14 rounded-full bg-slate-900 text-white text-lg font-bold flex items-center justify-center shrink-0" x-text="initials(detailsData?.user?.name)"></div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <h4 class="text-base font-bold text-slate-900" x-text="detailsData?.user?.name"></h4>
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase bg-slate-100 text-slate-800" x-text="detailsData?.user?.role"></span>
                  <span
                    class="px-2 py-0.5 rounded-full text-[11px] font-medium border"
                    :class="detailsData?.user?.status === 'active' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'"
                    x-text="detailsData?.user?.status"
                  ></span>
                </div>
                <p class="text-sm text-slate-600 truncate" x-text="detailsData?.user?.email"></p>
                <p class="text-xs text-slate-400 mt-0.5">
                  User #<span x-text="detailsData?.user?.id"></span> &middot; Joined <span x-text="formatDate(detailsData?.user?.created_at)"></span>
                </p>
              </div>
            </div>

            <div class="grid grid-cols-4 gap-2.5 text-center">
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p class="text-lg font-bold text-slate-900" x-text="detailsData?.stats?.postsCount ?? 0"></p>
                <p class="text-[11px] text-slate-500">Total Posts</p>
              </div>
              <div class="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
                <p class="text-lg font-bold text-emerald-800" x-text="detailsData?.stats?.publishedCount ?? 0"></p>
                <p class="text-[11px] text-emerald-700">Published</p>
              </div>
              <div class="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
                <p class="text-lg font-bold text-amber-800" x-text="detailsData?.stats?.draftCount ?? 0"></p>
                <p class="text-[11px] text-amber-700">Drafts</p>
              </div>
              <div class="rounded-xl bg-blue-50/70 border border-blue-200 p-3">
                <p class="text-lg font-bold text-blue-800" x-text="detailsData?.stats?.mediaCount ?? 0"></p>
                <p class="text-[11px] text-blue-700">Media</p>
              </div>
            </div>

            <div class="space-y-2">
              <h5 class="text-xs font-semibold uppercase tracking-wide text-slate-500">Recent Authored Posts</h5>
              <div x-show="!detailsData?.recentPosts?.length" class="text-xs text-slate-500 py-2">No posts authored yet.</div>
              <ul x-show="detailsData?.recentPosts?.length" class="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                <template x-for="p in (detailsData?.recentPosts || [])" :key="p.id">
                  <li class="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-white hover:bg-slate-50">
                    <a :href="'/admin/posts/' + p.id + '/edit'" class="font-medium text-slate-800 hover:text-blue-600 truncate" x-text="p.title"></a>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-700" x-text="p.status"></span>
                  </li>
                </template>
              </ul>
            </div>

            <div class="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
              <button type="button" @click="detailsOpen = false" class="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50">Close</button>
              <button type="button" @click="openEdit(detailsData.user)" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">Edit User</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Create / Edit User Modal -->
      <div x-show="modalOpen" x-cloak class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
        <div @click.outside="modalOpen = false" class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-slate-900" x-text="editingId ? 'Edit User' : 'Create User'"></h3>
            <button type="button" @click="modalOpen = false" class="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
              <i data-lucide="x" class="w-4 h-4"></i>
            </button>
          </div>

          <div x-show="errors.length > 0" class="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
            <template x-for="(err, idx) in errors" :key="idx">
              <p x-text="err"></p>
            </template>
          </div>

          <form @submit.prevent="save()" class="space-y-4">
            <div>
              <label for="user-name" class="block text-xs font-medium text-slate-700 mb-1">Name</label>
              <input id="user-name" type="text" required x-model="form.name" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none">
            </div>

            <div>
              <label for="user-email" class="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input id="user-email" type="email" required x-model="form.email" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none">
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="user-role" class="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select id="user-role" x-model="form.role" :disabled="editingId === currentUserId" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100">
                  <option value="admin">admin</option>
                  <option value="editor">editor</option>
                  <option value="author">author</option>
                </select>
              </div>
              <div>
                <label for="user-status" class="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select id="user-status" x-model="form.status" :disabled="editingId === currentUserId" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100">
                  <option value="active">active</option>
                  <option value="suspended">suspended</option>
                </select>
              </div>
            </div>

            <div>
              <label for="user-password" class="block text-xs font-medium text-slate-700 mb-1" x-text="editingId ? 'Reset Password (optional)' : 'Password (min 6 chars)'"></label>
              <input
                id="user-password"
                type="password"
                :required="!editingId"
                x-model="form.password"
                placeholder="••••••••"
                class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
            </div>

            <div class="pt-2 flex items-center justify-end gap-2">
              <button type="button" @click="modalOpen = false" class="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" :disabled="saving" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50" x-text="saving ? 'Saving...' : 'Save User'"></button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
}

/**
 * Render the current user's Profile & Account Details page (/admin/profile).
 */
export function renderProfilePage(user: {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
}, stats: { postsCount: number; publishedCount: number; mediaCount: number }): string {
  const seed = serializeSafeJson({ user, stats });

  return `
    <script id="profile-seed" type="application/json">${seed}</script>
    <script>
      document.addEventListener("alpine:init", () => {
        Alpine.data("profileManager", () => ({
          user: {},
          stats: {},
          form: { name: "", current_password: "", new_password: "" },
          errors: [],
          saving: false,

          init() {
            const el = document.getElementById("profile-seed");
            const seed = el ? JSON.parse(el.textContent || "{}") : {};
            this.user = seed.user || {};
            this.stats = seed.stats || {};
            this.form.name = this.user.name || "";
          },

          async save() {
            this.saving = true;
            this.errors = [];
            try {
              const res = await fetch("/api/auth/profile", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(this.form)
              });
              const data = await res.json();
              if (!res.ok || !data.success) {
                this.errors = Array.isArray(data.errors) ? data.errors : ["Failed to update profile."];
                window.cmsToast("error", this.errors[0]);
                return;
              }
              this.user = data.user;
              this.form.current_password = "";
              this.form.new_password = "";
              window.cmsToast("success", "Account details updated.");
            } catch {
              this.errors = ["Network error while updating profile."];
            } finally {
              this.saving = false;
            }
          }
        }));
      });
    </script>

    <div x-data="profileManager" class="max-w-2xl space-y-6">
      <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="text-lg font-bold text-slate-900" x-text="user.name"></h2>
          <p class="text-sm text-slate-600" x-text="user.email"></p>
          <div class="mt-2 flex items-center gap-2">
            <span class="px-2 py-0.5 rounded-full text-xs font-semibold uppercase bg-slate-900 text-white" x-text="user.role"></span>
            <span class="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200" x-text="user.status"></span>
          </div>
        </div>
        <div class="flex items-center gap-3 text-center">
          <div class="px-4 py-2 rounded-lg bg-slate-50 border border-slate-200">
            <p class="text-base font-bold text-slate-900" x-text="stats.postsCount ?? 0"></p>
            <p class="text-[11px] text-slate-500">Posts</p>
          </div>
          <div class="px-4 py-2 rounded-lg bg-slate-50 border border-slate-200">
            <p class="text-base font-bold text-slate-900" x-text="stats.mediaCount ?? 0"></p>
            <p class="text-[11px] text-slate-500">Uploads</p>
          </div>
        </div>
      </div>

      <form @submit.prevent="save()" class="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
        <h3 class="text-base font-semibold text-slate-900">Update Account Details</h3>

        <div x-show="errors.length > 0" x-cloak class="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-1">
          <template x-for="(err, idx) in errors" :key="idx">
            <p x-text="err"></p>
          </template>
        </div>

        <div>
          <label for="prof-name" class="block text-xs font-semibold text-slate-700 mb-1">Display Name</label>
          <input id="prof-name" type="text" required x-model="form.name" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label for="prof-cur-pw" class="block text-xs font-semibold text-slate-700 mb-1">Current Password</label>
            <input id="prof-cur-pw" type="password" x-model="form.current_password" placeholder="Required to change password" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
          </div>
          <div>
            <label for="prof-new-pw" class="block text-xs font-semibold text-slate-700 mb-1">New Password (min 6 chars)</label>
            <input id="prof-new-pw" type="password" x-model="form.new_password" placeholder="Leave blank to keep current" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none">
          </div>
        </div>

        <div class="pt-2 flex justify-end">
          <button type="submit" :disabled="saving" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50" x-text="saving ? 'Saving...' : 'Save Account Details'"></button>
        </div>
      </form>
    </div>
  `;
}
