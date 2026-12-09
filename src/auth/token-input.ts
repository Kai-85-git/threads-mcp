import { SetupError } from "../threads/failures.js";

// Threads tokens start with "TH" and two capital letters (Meta's documentation shows THQVJ...).
// Tokens that start with EAA are accepted as before.
const TOKEN_PATTERN = /(?:TH[A-Z]{2}|EAA)[A-Za-z0-9_-]{40,}/g;

export function decodeTokenInput(bytes: Uint8Array): string {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Older Windows editors save plain text as UTF-16 with a byte order mark.
  return buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2).toString("utf16le") : buffer.toString("utf8");
}

export function findThreadsTokens(text: string): string[] {
  return [...new Set(text.match(TOKEN_PATTERN) ?? [])];
}

export function looksLikeThreadsToken(text: string): boolean {
  return findThreadsTokens(text).length > 0;
}

/** Returns the one token in the input file, or explains what is wrong with the file. */
export function readSingleToken(text: string, inputPath: string): string {
  if (text.replace(/^﻿/, "").trim() === "") {
    throw new SetupError(`入力ファイルが空です: ${inputPath}\nMetaで発行したトークンを貼り付けて保存してから、もう一度実行してください。`);
  }
  const tokens = findThreadsTokens(text);
  if (tokens.length === 0) {
    throw new SetupError(
      `入力ファイルにThreadsのトークンが見つかりません: ${inputPath}\n` +
      "トークンは TH と大文字2字、または EAA で始まる長い英数字です。途中で切れていないか、別の文字列を貼っていないか確認してください。"
    );
  }
  if (tokens.length > 1) {
    throw new SetupError(`入力ファイルにトークンが${tokens.length}個あります: ${inputPath}\n新しいトークン1つだけを残して保存してください。`);
  }
  return tokens[0];
}
