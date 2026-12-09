import { ZodError } from "zod";

import { ThreadsApiError } from "./types.js";

/**
 * An error whose message this project wrote itself. Only these messages are shown as they are.
 * Never build one from a provider response, a token, or callback contents.
 */
export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupError";
  }
}

/** Records which step failed, and optionally what the user should check next. */
export class StageError extends Error {
  readonly stage: string;
  readonly hint?: string;

  constructor(stage: string, cause: unknown, hint?: string) {
    super(stage, { cause });
    this.name = "StageError";
    this.stage = stage;
    this.hint = hint;
  }
}

/** A hint can depend on the error, so that advice is shown only where it applies. */
export type StageHint = string | ((error: unknown) => string | undefined);

export async function runStage<T>(stage: string, action: () => T | Promise<T>, hint?: StageHint): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof StageError) throw error;
    throw new StageError(stage, error, typeof hint === "function" ? hint(error) : hint);
  }
}

export function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === code;
}

export type ThreadsFailureKind = "auth" | "permission" | "rate_limit" | "unreachable" | "other";

export function classifyThreadsFailure(error: ThreadsApiError): ThreadsFailureKind {
  // Status 0 means no usable response arrived: refused, timed out, or unreadable.
  if (error.status === 0) return "unreachable";
  if (error.isAuthError) return "auth";
  // Meta reports some rate limits with HTTP 403, so check them before permissions.
  if (error.isRateLimited) return "rate_limit";
  if (error.isPermissionError) return "permission";
  return "other";
}

// Only numbers are taken from the response. The provider's wording is never shown.
function responseNumbers(error: ThreadsApiError): string {
  const parts: string[] = [];
  if (Number.isInteger(error.status) && error.status > 0) parts.push(`HTTP ${error.status}`);
  if (typeof error.code === "number" && Number.isInteger(error.code)) parts.push(`code ${error.code}`);
  return parts.length > 0 ? `（${parts.join("、")}）` : "";
}

function describeThreadsFailure(error: ThreadsApiError): string {
  const numbers = responseNumbers(error);
  switch (classifyThreadsFailure(error)) {
    case "unreachable":
      return "Threads APIに接続できませんでした。ネットワークの接続と THREADS_API_BASE_URL を確認してください。";
    case "auth":
      return `Threads APIに認証を拒否されました${numbers}。トークンが設定されていないか、無効か、期限が切れています。`;
    case "rate_limit":
      return `Threads APIの利用制限に達しています${numbers}。時間をおいてからやり直してください。`;
    case "permission":
      return `Threads APIに権限不足として拒否されました${numbers}。Metaのアプリで必要な権限を許可し、トークンを発行し直してください。`;
    default:
      return `Threads APIがエラーを返しました${numbers}。`;
  }
}

function describeInvalidValues(error: ZodError): string {
  // Item names only. A rejected value can be a secret.
  const names = [...new Set(error.issues.map((issue) => {
    const name = issue.path.map(String).join(".");
    return /^[A-Za-z0-9_.-]+$/.test(name) ? name : "（項目名なし）";
  }))];
  return `値の形式が正しくありません（項目: ${names.join("、")}）。`;
}

type SystemError = Error & { code: string; path?: unknown; address?: unknown; port?: unknown };

function isSystemError(error: unknown): error is SystemError {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^E[A-Z0-9_]+$/.test(code);
}

function describeSystemFailure(error: SystemError): string {
  const location = typeof error.path === "string" && error.path
    ? `: ${error.path}`
    : typeof error.port === "number"
      ? `: ${typeof error.address === "string" ? `${error.address}:` : "ポート "}${error.port}`
      : "";
  const detail = `（${error.code}${location}）`;
  switch (error.code) {
    case "ENOENT":
      return `ファイルまたはフォルダーが見つかりません${detail}。`;
    case "EACCES":
    case "EPERM":
      return `アクセスが拒否されました${detail}。`;
    case "EADDRINUSE":
      return `ポートがほかのプログラムに使われています${detail}。`;
    default:
      return `PC内の操作に失敗しました${detail}。`;
  }
}

function errorKind(error: Error): string {
  return /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(error.name) ? error.name : "Error";
}

/** One sentence about the cause that is safe to print or store. */
export function describeFailure(error: unknown): string {
  if (error instanceof StageError) return describeFailure(error.cause);
  if (error instanceof SetupError) return error.message;
  if (error instanceof ThreadsApiError) return describeThreadsFailure(error);
  if (error instanceof ZodError) return describeInvalidValues(error);
  if (isSystemError(error)) return describeSystemFailure(error);
  if (error instanceof Error) return `想定していないエラーです（種類: ${errorKind(error)}）。`;
  return "想定していないエラーです。";
}

/** Lines for a setup script to print: where it stopped, why, and what to check. */
export function failureLines(error: unknown): string[] {
  const lines: string[] = [];
  if (error instanceof StageError) lines.push(`止まった段階: ${error.stage}`);
  lines.push(`原因: ${describeFailure(error)}`);
  if (error instanceof StageError && error.hint) lines.push(`確認すること: ${error.hint}`);
  return lines;
}
