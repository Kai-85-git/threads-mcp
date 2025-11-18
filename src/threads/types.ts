export type ThreadsConfig = {
  accessToken: string;
  appId?: string;
  appSecret?: string;
  apiBaseUrl: string;
  userId: string;
  maxRetries: number;
  retryBaseDelayMs: number;
  timeoutMs: number;
  publishStatusTimeoutMs: number;
  publishStatusPollIntervalMs: number;
};

export type PaginationOptions = {
  limit?: number;
  before?: string;
  after?: string;
  since?: string;
  until?: string;
  reverse?: boolean;
};

export type ThreadsApiErrorShape = {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
  is_transient?: boolean;
  error_user_title?: string;
  error_user_msg?: string;
};

export class ThreadsApiError extends Error {
  readonly status: number;
  readonly type?: string;
  readonly code?: number;
  readonly subcode?: number;
  readonly traceId?: string;
  readonly isTransient: boolean;
  readonly raw?: unknown;

  constructor(params: {
    message: string;
    status: number;
    type?: string;
    code?: number;
    subcode?: number;
    traceId?: string;
    isTransient?: boolean;
    raw?: unknown;
  }) {
    super(params.message);
    this.name = "ThreadsApiError";
    this.status = params.status;
    this.type = params.type;
    this.code = params.code;
    this.subcode = params.subcode;
    this.traceId = params.traceId;
    this.isTransient = params.isTransient ?? false;
    this.raw = params.raw;
  }

  get isRateLimited(): boolean {
    return this.status === 429 || this.code === 4 || this.code === 17 || this.code === 613;
  }

  get isPermissionError(): boolean {
    return this.status === 403 || this.code === 10 || this.code === 200;
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.code === 190;
  }
}

export type ThreadsPaging = {
  cursors?: {
    before?: string;
    after?: string;
  };
  next?: string;
  previous?: string;
};

export type ThreadsListResponse<T> = {
  data: T[];
  paging?: ThreadsPaging;
};

export type ThreadsProfile = {
  id: string;
  username?: string;
  name?: string;
  threads_profile_picture_url?: string;
  threads_biography?: string;
  is_verified?: boolean;
  profile_picture_url?: string;
  recently_searched_keywords?: string[];
  is_eligible_for_geo_gating?: boolean;
};

export type ThreadsPublishingLimit = {
  quota_usage?: number;
  config?: {
    quota_total?: number;
  };
  reply_quota_usage?: number;
  reply_config?: {
    quota_total?: number;
  };
};

export type ThreadsMedia = Record<string, unknown>;

export type ThreadsInsight = Record<string, unknown>;

export type ThreadsLocation = {
  id: string;
  name?: string;
  address?: string;
  city?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  postal_code?: string;
};

export type ThreadsTokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  user_id?: string;
};

export type ThreadsDeleteResponse = {
  success: boolean;
  deleted_id?: string;
};

export type ValidateSetupResult = {
  tokenConfigured: boolean;
  apiBaseUrl: string;
  userId: string;
  appIdConfigured: boolean;
  appSecretConfigured: boolean;
  tokenDiagnostics: {
    present: boolean;
    preview: string | null;
  };
  account: {
    ok: boolean;
    id?: string;
    username?: string;
    error?: string;
    traceId?: string;
  };
  scopeChecks: {
    threads_basic: ScopeCheck;
    threads_content_publish: ScopeCheck;
    threads_read_replies: ScopeCheck;
    threads_manage_replies: ScopeCheck;
    threads_manage_insights: ScopeCheck;
    threads_keyword_search: ScopeCheck;
    threads_profile_discovery: ScopeCheck;
    threads_location_tagging: ScopeCheck;
    app_credentials: ScopeCheck;
  };
};

export type ScopeCheck = {
  status: "available" | "missing" | "unverified";
  detail: string;
  traceId?: string;
};
