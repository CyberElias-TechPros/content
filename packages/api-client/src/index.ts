/**
 * @createsphere/api-client — typed fetch client for the CreateSphere API.
 * Browser + Worker compatible. Never stores secrets; relies on HttpOnly session cookie.
 */
import type { ApiResponse } from "@createsphere/types";

export class ApiClientError extends Error {
  code: string;
  requestId: string;
  status: number;
  constructor(status: number, code: string, message: string, requestId: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  fetchFn?: typeof fetch;
}

export function createApiClient({ baseUrl, fetchFn = fetch }: ApiClientOptions) {
  const base = baseUrl.replace(/\/$/, "");

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchFn(`${base}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const body = (await res.json().catch(() => null)) as ApiResponse<T> | { error: { code: string; message: string; requestId: string } } | null;
    if (!res.ok) {
      const err = body as { error: { code: string; message: string; requestId: string } } | null;
      throw new ApiClientError(res.status, err?.error.code ?? "UNKNOWN", err?.error.message ?? res.statusText, err?.error.requestId ?? "");
    }
    return (body as ApiResponse<T>).data;
  }

  const get = <T>(path: string) => request<T>(path, { method: "GET" });
  const post = <T>(path: string, data?: unknown) =>
    request<T>(path, { method: "POST", body: data ? JSON.stringify(data) : undefined });
  const patch = <T>(path: string, data?: unknown) =>
    request<T>(path, { method: "PATCH", body: data ? JSON.stringify(data) : undefined });
  const put = <T>(path: string, data?: unknown) =>
    request<T>(path, { method: "PUT", body: data ? JSON.stringify(data) : undefined });
  const del = <T>(path: string) => request<T>(path, { method: "DELETE" });

  return {
    // Auth
    register: (payload: unknown) => post("/auth/register", payload),
    login: (payload: unknown) => post("/auth/login", payload),
    logout: () => post("/auth/logout"),
    me: () => get("/auth/me"),
    setPassword: (payload: unknown) => post("/auth/password", payload),

    // Passkeys (WebAuthn) — primary authentication method
    webauthnConfig: () => get("/auth/webauthn/config"),
    signupPasskeyOptions: (payload: unknown) => post("/auth/webauthn/signup/options", payload),
    signupPasskeyVerify: (payload: unknown) => post("/auth/webauthn/signup/verify", payload),
    registerPasskeyOptions: () => post("/auth/webauthn/register/options"),
    registerPasskeyVerify: (payload: unknown) => post("/auth/webauthn/register/verify", payload),
    passkeyLoginOptions: (payload: unknown) => post("/auth/webauthn/login/options", payload),
    passkeyLoginVerify: (payload: unknown) => post("/auth/webauthn/login/verify", payload),
    listPasskeys: () => get("/auth/webauthn/credentials"),
    removePasskey: (id: string) => del(`/auth/webauthn/credentials/${encodeURIComponent(id)}`),

    // Recovery codes — the way back in when every passkey is lost
    generateRecoveryCodes: () => post("/auth/recovery/generate"),
    recoveryStatus: () => get("/auth/recovery/status"),
    redeemRecoveryCode: (payload: unknown) => post("/auth/recovery/redeem", payload),

    // Media — raw binary upload; the server sniffs the type from the bytes rather than trusting `type`.
    uploadMedia: (file: Blob, opts: { purpose?: string; fileName?: string } = {}) => {
      const purpose = opts.purpose ?? "post";
      return request<{ id: string; url: string; contentType: string; byteSize: number }>(
        `/media?purpose=${encodeURIComponent(purpose)}`,
        {
          method: "POST",
          body: file,
          // Overrides the default JSON header: a specific type is required, and form types are rejected.
          headers: {
            "Content-Type": file.type || "application/octet-stream",
            ...(opts.fileName ? { "X-File-Name": opts.fileName } : {}),
          },
        },
      );
    },
    mediaUsage: () => get<{ usedBytes: number; objectCount: number; storageConfigured: boolean }>("/media/me/usage"),
    deleteMedia: (id: string) => del<void>(`/media/${id}`),
    mediaUrl: (id: string) => `${base}/media/${id}`,
    // Users
    updateMe: (payload: unknown) => patch("/users/me", payload),
    completeOnboarding: (payload: unknown) => post("/users/me/onboarding", payload),
    getUser: (username: string) => get(`/users/${encodeURIComponent(username)}`),
    exportMyData: () => get<Record<string, unknown>>("/users/me/export"),
    follow: (username: string) => post(`/users/${encodeURIComponent(username)}/follow`),
    unfollow: (username: string) => del(`/users/${encodeURIComponent(username)}/follow`),
    userCommunities: (username: string) => get(`/users/${encodeURIComponent(username)}/communities`),
    // Communities
    listCommunities: (qs = "") => get(`/communities${qs}`),
    getCommunity: (slug: string) => get(`/communities/${encodeURIComponent(slug)}`),
    createCommunity: (payload: unknown) => post("/communities", payload),
    joinCommunity: (id: string) => post(`/communities/${id}/join`),
    leaveCommunity: (id: string) => post(`/communities/${id}/leave`),
    // Content
    feed: (qs = "") => get(`/feed${qs}`),
    createPost: (payload: unknown) => post("/posts", payload),
    updatePost: (id: string, payload: unknown) => patch(`/posts/${id}`, payload),
    deletePost: (id: string) => del<void>(`/posts/${id}`),
    search: (q: string, limit = 5) => get(`/search?q=${encodeURIComponent(q)}&limit=${limit}`),
    getPost: (id: string) => get(`/posts/${id}`),
    listComments: (postId: string, qs = "") => get(`/posts/${postId}/comments${qs}`),
    addComment: (postId: string, payload: unknown) => post(`/posts/${postId}/comments`, payload),
    acceptComment: (postId: string, commentId: string) => post(`/posts/${postId}/accept-comment/${commentId}`),
    react: (type: string, id: string, reaction: string) => post(`/content/${type}/${id}/reactions`, { reaction }),
    bookmark: (type: string, id: string) => post(`/content/${type}/${id}/bookmark`),
    bookmarks: () => get("/bookmarks"),
    report: (payload: unknown) => post("/reports", payload),
    // Learning
    listCourses: (qs = "") => get(`/learning/courses${qs}`),
    getCourse: (slug: string) => get(`/learning/courses/${encodeURIComponent(slug)}`),
    getLesson: (id: string) => get(`/learning/lessons/${id}`),
    enrol: (id: string) => post(`/learning/courses/${id}/enrol`),
    saveLessonProgress: (id: string, payload: unknown) => put(`/learning/lessons/${id}/progress`, payload),
    myLearningProgress: () => get("/learning/my-progress"),
    // Studio
    listWorkflows: () => get("/studio/workflows"),
    getWorkflow: (slug: string) => get(`/studio/workflows/${encodeURIComponent(slug)}`),
    createProject: (payload: unknown) => post("/studio/projects", payload),
    listProjects: () => get("/studio/projects"),
    getProject: (id: string) => get(`/studio/projects/${id}`),
    completeStep: (projectId: string, stepKey: string, payload?: unknown) =>
      post(`/studio/projects/${projectId}/steps/${stepKey}/complete`, payload ?? {}),
    shareProject: (id: string, payload: unknown) => post(`/studio/projects/${id}/share`, payload),
    // Games
    listGames: () => get("/games"),
    startGameSession: (id: string, payload?: unknown) => post(`/games/${id}/sessions`, payload ?? {}),
    submitGameResult: (payload: unknown) => post("/games/sessions/results", payload),
    gameLeaderboard: (slug: string, period = "week") => get(`/games/${encodeURIComponent(slug)}/leaderboard?period=${period}`),
    myGameResults: () => get("/games/my-results"),
    // Resources
    listResources: (qs = "") => get(`/resources${qs}`),
    getResource: (slug: string) => get(`/resources/${encodeURIComponent(slug)}`),
    createResource: (payload: unknown) => post("/resources", payload),
    // Admin
    pendingCommunities: () => get("/admin/communities/pending"),
    reviewCommunity: (id: string, payload: unknown) => post(`/admin/communities/${id}/review`, payload),
    moderationReports: (status = "open") => get(`/admin/reports?status=${status}`),
    moderationAction: (reportId: string, payload: unknown) => post(`/admin/reports/${reportId}/action`, payload),
    moderationLog: () => get("/admin/moderation-log"),
    pendingResources: () => get("/admin/resources/pending"),
    reviewResource: (id: string, payload: unknown) => post(`/admin/resources/${id}/review`, payload),
    analyticsOverview: () => get("/admin/analytics/overview"),
    analyticsRetention: () => get("/admin/analytics/retention"),
    // Operations: flags are the kill switch, pending posts are the queue that had no door.
    adminFlags: () => get("/admin/flags"),
    adminDiagnostics: () => get("/admin/diagnostics"),
    adminQueue: () => get("/admin/queue"),
    setFlag: (key: string, enabled: boolean) => patch(`/admin/flags/${key}`, { enabled }),
    pendingPosts: (limit = 25) => get(`/admin/posts/pending?limit=${limit}`),
    reviewPost: (id: string, payload: unknown) => post(`/admin/posts/${id}/review`, payload),
    // Rewards
    myRewards: () => get("/rewards/me"),
    myXpHistory: (qs = "") => get(`/rewards/me/history${qs}`),
    missions: () => get("/missions"),
    // Notifications
    notifications: () => get("/notifications"),
    markRead: (id: string) => patch(`/notifications/${id}/read`),
    markAllRead: () => post("/notifications/read-all"),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
