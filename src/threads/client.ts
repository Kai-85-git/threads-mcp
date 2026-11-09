import type {
  ThreadsDeleteResponse,
  PaginationOptions,
  ThreadsApiErrorShape,
  ThreadsConfig,
  ThreadsInsight,
   ThreadsListResponse,
  ThreadsLocation,
  ThreadsMedia,
  ThreadsPaging,
  ThreadsProfile,
  ThreadsPublishingLimit,
  ThreadsTokenResponse
} from "./types.js";
import { ThreadsApiError } from "./types.js";

type Primitive = string | number | boolean | null | undefined;
type RequestValue = Primitive | Primitive[] | Record<string, unknown> | Array<Record<string, unknown>>;
type QueryRecord = Record<string, RequestValue>;

type FetchLike = typeof globalThis.fetch;

type RequestOptions = {
  query?: QueryRecord;
  body?: QueryRecord;
  signal?: AbortSignal;
  accessTokenOverride?: string;
  includeBearerAuth?: boolean;
  includeAccessTokenQuery?: boolean;
};

type ContainerStatus = {
  id: string;
  status?: string;
  error_message?: string;
};

const RETRYABLE_META_CODES = new Set([1, 2, 4, 17, 341, 613]);

function graphObjectId(id: string): string {
  // Keep object IDs separate from named Graph endpoints and URL syntax.
  if (!id || /[^0-9]/.test(id)) {
    throw new ThreadsApiError({ message: "Threads object ID must contain only digits.", status: 400 });
  }
  return id;
}

function graphUserId(id: string): string {
  return id === "me" ? id : graphObjectId(id);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toSnakeCase(input: string): string {
  return input.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
}

function normalizeFieldValue(key: string, value: RequestValue): string {
  if (value === null) {
    return "null";
  }

  if (value === undefined) {
    return "";
  }

  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }

  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value)) {
    if (key === "fields" || key === "metric") {
      return value.join(",");
    }

    if (key === "children") {
      return value.map((entry) => String(entry)).join(",");
    }

    return JSON.stringify(value);
  }

  return JSON.stringify(value);
}

function serializeParams(input?: QueryRecord): URLSearchParams {
  const params = new URLSearchParams();
  if (!input) {
    return params;
  }

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) {
      continue;
    }

    params.set(toSnakeCase(key), normalizeFieldValue(toSnakeCase(key), value));
  }

  return params;
}

async function parseErrorPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";

  try {
    if (contentType.includes("application/json")) {
      return await response.json();
    }

    return await response.text();
  } catch {
    return undefined;
  }
}

function redactCredentialText(text: string, secrets: Array<string | undefined>): string {
  let safe = text;
  for (const secret of secrets) if (secret) safe = safe.split(secret).join("[REDACTED]");
  return safe;
}

function toThreadsApiError(responseStatus: number, payload: unknown, secrets: Array<string | undefined>): ThreadsApiError {
  const metaError = typeof payload === "object" && payload !== null && "error" in payload
    ? (payload as { error?: ThreadsApiErrorShape }).error
    : undefined;

  const fallbackMessage = `Threads API request failed with HTTP ${responseStatus}`;
  const message = metaError?.error_user_msg || metaError?.message || fallbackMessage;

  return new ThreadsApiError({
    message: redactCredentialText(message, secrets),
    status: responseStatus,
    type: metaError?.type,
    code: metaError?.code,
    subcode: metaError?.error_subcode,
    traceId: metaError?.fbtrace_id,
    isTransient: metaError?.is_transient || (metaError?.code ? RETRYABLE_META_CODES.has(metaError.code) : false),
    raw: payload
  });
}

export class ThreadsClient {
  readonly config: ThreadsConfig;
  private readonly fetchImpl: FetchLike;

  constructor(config: ThreadsConfig, fetchImpl: FetchLike = globalThis.fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async getMe(fields?: string[]): Promise<ThreadsProfile> {
    return this.request<ThreadsProfile>("GET", `/${graphUserId(this.config.userId)}`, {
      query: {
        fields
      }
    });
  }

  async getProfileByUsername(username: string): Promise<ThreadsProfile> {
    return this.request<ThreadsProfile>("GET", "/profile_lookup", {
      query: { username }
    });
  }

  async getProfileThreads(username: string, params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", "/profile_posts", {
      query: {
        username,
        ...params
      }
    });
  }

  async getPublishingLimit(): Promise<ThreadsPublishingLimit> {
    return this.request<ThreadsPublishingLimit>("GET", `/${graphUserId(this.config.userId)}/threads_publishing_limit`);
  }

  async createMediaContainer(input: QueryRecord, userId = this.config.userId): Promise<{ id: string }> {
    return this.request<{ id: string }>("POST", `/${graphUserId(userId)}/threads`, {
      body: input
    });
  }

  async publishThread(creationId: string, userId = this.config.userId): Promise<{ id: string }> {
    return this.request<{ id: string }>("POST", `/${graphUserId(userId)}/threads_publish`, {
      body: { creationId }
    });
  }

  async createRepostContainer(threadId: string): Promise<{ id: string }> {
    return this.request<{ id: string }>("POST", `/${graphObjectId(threadId)}/repost`);
  }

  async getContainerStatus(containerId: string): Promise<ContainerStatus> {
    return this.request<ContainerStatus>("GET", `/${graphObjectId(containerId)}`, {
      query: {
        fields: ["id", "status", "error_message"]
      }
    });
  }

  async waitForContainerReady(containerId: string): Promise<ContainerStatus> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < this.config.publishStatusTimeoutMs) {
      const status = await this.getContainerStatus(containerId);
      const normalized = status.status?.toUpperCase();

      if (!normalized || normalized === "FINISHED" || normalized === "PUBLISHED") {
        return status;
      }

      if (normalized === "ERROR" || normalized === "EXPIRED") {
        throw new ThreadsApiError({
          message: status.error_message || `Container ${containerId} is not publishable (${normalized})`,
          status: 400,
          traceId: undefined,
          raw: status
        });
      }

      await sleep(this.config.publishStatusPollIntervalMs);
    }

    throw new ThreadsApiError({
      message: `Timed out waiting for container ${containerId} to become publishable`,
      status: 408
    });
  }

  async getThreads(params: QueryRecord, userId = this.config.userId): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", `/${graphUserId(userId)}/threads`, {
      query: params
    });
  }

  async getThread(threadId: string, fields?: string[]): Promise<ThreadsMedia> {
    return this.request<ThreadsMedia>("GET", `/${graphObjectId(threadId)}`, {
      query: {
        fields
      }
    });
  }

  async getReplies(threadId: string, params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", `/${graphObjectId(threadId)}/replies`, {
      query: params
    });
  }

  async getConversation(threadId: string, params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", `/${graphObjectId(threadId)}/conversation`, {
      query: params
    });
  }

  async getPendingReplies(threadId: string, params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", `/${graphObjectId(threadId)}/pending_replies`, {
      query: params
    });
  }

  async manageReply(replyId: string, hide: boolean): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>("POST", `/${graphObjectId(replyId)}/manage_reply`, {
      body: { hide }
    });
  }

  async managePendingReply(replyId: string, approve: boolean): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>("POST", `/${graphObjectId(replyId)}/manage_pending_reply`, {
      body: { approve }
    });
  }

  async deleteThread(threadId: string): Promise<ThreadsDeleteResponse> {
    return this.request<ThreadsDeleteResponse>("DELETE", `/${graphObjectId(threadId)}`);
  }

  async getUserInsights(params: QueryRecord, userId = this.config.userId): Promise<ThreadsListResponse<ThreadsInsight>> {
    return this.request<ThreadsListResponse<ThreadsInsight>>("GET", `/${graphUserId(userId)}/threads_insights`, {
      query: params
    });
  }

  async getThreadInsights(threadId: string, metrics: string[]): Promise<ThreadsListResponse<ThreadsInsight>> {
    return this.request<ThreadsListResponse<ThreadsInsight>>("GET", `/${graphObjectId(threadId)}/insights`, {
      query: {
        metric: metrics
      }
    });
  }

  async probeReadRepliesScope(): Promise<void> {
    await this.request("GET", `/${graphUserId(this.config.userId)}/replies`, {
      query: {
        fields: ["id"],
        limit: 1
      }
    });
  }

  async searchThreads(params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", "/keyword_search", {
      query: params
    });
  }

  async getMentions(params: QueryRecord): Promise<ThreadsListResponse<ThreadsMedia>> {
    return this.request<ThreadsListResponse<ThreadsMedia>>("GET", `/${graphUserId(this.config.userId)}/mentions`, {
      query: params
    });
  }

  async searchLocations(params: QueryRecord): Promise<ThreadsListResponse<ThreadsLocation>> {
    return this.request<ThreadsListResponse<ThreadsLocation>>("GET", "/location_search", {
      query: params
    });
  }

  async getLocation(locationId: string, fields?: string[]): Promise<ThreadsLocation> {
    return this.request<ThreadsLocation>("GET", `/${graphObjectId(locationId)}`, {
      query: { fields }
    });
  }

  async getOEmbed(url: string, accessToken: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "/oembed", {
      query: { url },
      accessTokenOverride: accessToken,
      includeBearerAuth: false,
      includeAccessTokenQuery: true
    });
  }

  async exchangeCodeForToken(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  }): Promise<ThreadsTokenResponse> {
    return this.request<ThreadsTokenResponse>("POST", "/oauth/access_token", {
      body: {
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        code: input.code,
        grantType: "authorization_code",
        redirectUri: input.redirectUri
      },
      includeBearerAuth: false,
      includeAccessTokenQuery: false
    });
  }

  async getLongLivedAccessToken(shortLivedToken: string, clientSecret: string): Promise<ThreadsTokenResponse> {
    return this.request<ThreadsTokenResponse>("GET", "/access_token", {
      query: {
        grantType: "th_exchange_token",
        clientSecret
      },
      accessTokenOverride: shortLivedToken,
      includeAccessTokenQuery: false
    });
  }

  async refreshAccessToken(longLivedToken: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("GET", "/refresh_access_token", {
      query: {
        grantType: "th_refresh_token"
      },
      accessTokenOverride: longLivedToken,
      includeAccessTokenQuery: false
    });
  }

  async getAppAccessToken(clientId: string, clientSecret: string): Promise<ThreadsTokenResponse> {
    return this.request<ThreadsTokenResponse>("GET", "/oauth/access_token", {
      query: {
        grantType: "client_credentials",
        clientId,
        clientSecret
      },
      includeBearerAuth: false,
      includeAccessTokenQuery: false
    });
  }

  async request<T>(method: "GET" | "POST" | "DELETE", path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(`${this.config.apiBaseUrl}${path}`);
    const accessToken = options.accessTokenOverride ?? this.config.accessToken;
    const secrets = [accessToken, this.config.appSecret,
      typeof options.query?.clientSecret === "string" ? options.query.clientSecret : undefined,
      typeof options.body?.clientSecret === "string" ? options.body.clientSecret : undefined,
      typeof options.query?.code === "string" ? options.query.code : undefined,
      typeof options.body?.code === "string" ? options.body.code : undefined];
    if (!accessToken && (options.includeBearerAuth !== false || options.includeAccessTokenQuery !== false)) {
      throw new ThreadsApiError({
        message: "THREADS_ACCESS_TOKENを.envに保存してください。下書きの保存は認証前でも使えます。",
        status: 401
      });
    }
    const query = serializeParams({
      ...options.query,
      ...(options.includeAccessTokenQuery === true ? { accessToken } : {})
    });
    for (const [key, value] of query.entries()) {
      url.searchParams.set(key, value);
    }

    const bodyParams = options.body
      ? serializeParams({
        ...options.body,
          ...(options.includeAccessTokenQuery === true ? { accessToken } : {})
        })
      : undefined;

    // A lost response does not prove a write failed. Only reads may be retried.
    const maxRetries = method === "GET" ? this.config.maxRetries : 0;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
      const signal = options.signal ?? controller.signal;

      try {
        const response = await this.fetchImpl(url, {
          method,
          headers: {
            Accept: "application/json",
            ...(options.includeBearerAuth === false ? {} : { Authorization: `Bearer ${accessToken}` }),
            ...(bodyParams ? { "Content-Type": "application/x-www-form-urlencoded" } : {})
          },
          body: bodyParams?.toString(),
          redirect: "error",
          signal
        });

        clearTimeout(timeout);

        if (!response.ok) {
          const payload = await parseErrorPayload(response);
          const error = toThreadsApiError(response.status, payload, secrets);

          if (attempt < maxRetries && (error.isTransient || error.isRateLimited || response.status >= 500)) {
            await sleep(this.backoffDelayMs(attempt, error.isRateLimited));
            continue;
          }

          throw error;
        }

        if (response.status === 204) {
          return {} as T;
        }

        const text = await response.text();
        return (text ? JSON.parse(text) : {}) as T;
      } catch (error) {
        clearTimeout(timeout);

        if (error instanceof ThreadsApiError) {
          throw error;
        }

        if (attempt < maxRetries) {
          await sleep(this.backoffDelayMs(attempt, false));
          continue;
        }

        throw new ThreadsApiError({
          message: redactCredentialText(error instanceof Error ? error.message : String(error), secrets),
          status: 0,
          isTransient: true,
          raw: error
        });
      }
    }

    throw new ThreadsApiError({
      message: "Retries exhausted",
      status: 0,
      isTransient: true
    });
  }

  async *paginate<T>(
    path: string,
    params: QueryRecord,
    options: {
      pageSize?: number;
      limit?: number;
    } = {}
  ): AsyncGenerator<T, void, void> {
    const pageSize = options.pageSize ?? 50;
    const requestedLimit = options.limit ?? Number.POSITIVE_INFINITY;
    let emitted = 0;
    let after = typeof params.after === "string" ? params.after : undefined;

    while (emitted < requestedLimit) {
      const response = await this.request<ThreadsListResponse<T>>("GET", path, {
        query: {
          ...params,
          limit: Math.min(pageSize, requestedLimit - emitted),
          after
        }
      });

      for (const item of response.data ?? []) {
        yield item;
        emitted += 1;
        if (emitted >= requestedLimit) {
          return;
        }
      }

      after = response.paging?.cursors?.after;
      if (!after) {
        return;
      }
    }
  }

  private backoffDelayMs(attempt: number, rateLimited: boolean): number {
    const base = this.config.retryBaseDelayMs * 2 ** attempt;
    const jitter = Math.floor(Math.random() * 250);
    return base + jitter + (rateLimited ? 500 : 0);
  }
}

export function toPaginationQuery(options: PaginationOptions): QueryRecord {
  return {
    limit: options.limit,
    before: options.before,
    after: options.after,
    since: options.since,
    until: options.until,
    reverse: options.reverse
  };
}

function safePagingUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const original = new URL(value);
    if (original.protocol !== "https:" || original.hostname !== "graph.threads.net") return undefined;
    const safe = new URL(original.pathname, original.origin);
    // Rebuild with pagination fields only. Never pass an API credential to MCP.
    const allowed = new Set(["after", "before", "limit", "fields", "since", "until", "reverse", "metric"]);
    for (const [key, value] of original.searchParams) {
      if (allowed.has(key)) safe.searchParams.append(key, value);
    }
    return safe.toString();
  } catch {
    return undefined;
  }
}

export function extractPaging(paging?: ThreadsPaging): { before?: string; after?: string; next?: string; previous?: string } {
  return {
    before: paging?.cursors?.before,
    after: paging?.cursors?.after,
    next: safePagingUrl(paging?.next),
    previous: safePagingUrl(paging?.previous)
  };
}
