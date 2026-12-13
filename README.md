# Threads MCP Server

## セキュリティと認証情報の保存

Node.js 22.12以降を使用します。トークンや `.env` はGitへ登録しないでください。
Windowsでは、認証情報を保存する前に次を実行します。

```powershell
npm run security:permissions
```

実行フォルダーとPC内の保存先を、本人・管理者・SYSTEMだけが扱えるアクセス権にします。
`.env` の更新は、アクセス権を絞った一時ファイルへ書いてから置き換えます。
通常のAPI認証にはAuthorizationヘッダーを使い、ページ送りURLから認証情報を除去します。
投稿・削除の通信は自動で再試行しません。結果が不明ならThreads側を確認してから次の操作を決めてください。

Metaで再発行したトークンは、本人だけが読める `~/.threads-mcp/token-input.txt` に保存し、
リポジトリのフォルダーで次を実行すると、アカウント・投稿・反応データの読み取りを確認して設定できます。

```powershell
npm run auth:import
```

成功すると入力ファイルの内容を消去し、古いトークンがまだ有効かを値を表示せずに報告します。
投稿がまだ1件もないアカウントでは反応データを確認できないため、結果の `insightsReadable` は `null`（未確認）になります。
古いトークンの失効はMeta側で行ってください。認証用の補助画面は、stateを確認したうえで固定の文字列だけを表示します。
認証やアクセス権の変更は、Metaの画面でご本人が行います。

## トークンの取得と更新

トークンはMetaの画面で発行し、`npm run auth:import` で取り込みます。初めて設定するときも、あとで入れ替えるときも同じ手順です。

1. [Meta for Developers](https://developers.facebook.com/apps/) で、Threads用のアプリを開きます。
2. `Use Cases` → `Threads` → `Customize` → `Settings` を開き、投稿に使うThreadsアカウントをThreadsテスターとして追加します。
3. そのアカウントでThreadsにログインし、届いた招待を承認します。招待はThreadsの設定の中にあります（英語表示では `Account` → `Website permissions` → `Invites`）。
4. 手順2と同じ設定画面で、そのアカウントのトークンを発行してコピーします。
5. コピーしたトークンを、PC内の `~/.threads-mcp/token-input.txt` に貼り付けて保存します。ファイルの中身はトークン1つだけにします。
6. リポジトリのフォルダーで `npm run auth:import` を実行します。

Metaの画面の項目名は変わることがあります。見つからないときは、アプリのThreads用の設定画面で「テスター」と「トークン」を探してください。

手順5のファイルは、Windowsでは次のコマンドで作れます。1行目が保存先のフォルダーを作り、2行目がメモ帳でファイルを開きます。

```powershell
npm run security:permissions
notepad "$HOME\.threads-mcp\token-input.txt"
```

Mac / Linuxでは次のようにします。

```bash
mkdir -p ~/.threads-mcp && chmod 700 ~/.threads-mcp
nano ~/.threads-mcp/token-input.txt
```

`npm run auth:import` は、新しいトークンでアカウント・投稿・反応データを読めることを確かめてから `.env` に保存します。
失敗したときは、止まった段階と原因を表示し、`.env` は変更しません。

もう1つの方法である `npm run auth:token` は、このPCの `http://127.0.0.1` でコールバックを受け取ります。
MetaはこのURLをアプリに登録させない場合があり、そのときは使えません。上の手順を使ってください。

## 初期設定で使える機能

標準起動では、Threadsの読み取り・分析とPC内の下書き保存・編集が使えます。
追加の機能が必要なときは、MCPクライアントの `args` で起動ファイルの後ろに、使う機能のオプションを加えます。

| 起動オプション | 追加される機能 |
|---|---|
| `--enable-scheduling` | 予約投稿の登録と取り消し |
| `--enable-write-tools` | 即時投稿、再投稿、投稿の削除、返信の管理 |
| `--enable-auth-tools` | トークンの発行・交換・更新。結果にはトークンが含まれます |

トークンの設定には上記の認証ツールを開く代わりに、通常は `npm run auth:import` を使います。
MCPクライアントでツールを個別に制限できる場合は、実際に使うものだけを許可してください。

## IRIS版の下書きと予約投稿

下書きはPC内の `~/.threads-mcp/drafts.json` に保存します。保存先は
`THREADS_DATA_DIR` で変更できます。認証前から保存・取得・一覧・編集を使えます。

| MCPツール | 操作 |
|---|---|
| `save_draft` | `requestId` と `content` を指定して保存 |
| `get_draft` | `draftId` で取得 |
| `list_drafts` | 下書きと予約、公開結果を一覧表示 |
| `update_draft` | 取得した `revision` と新しい内容で更新 |
| `schedule_draft` | `revision` とタイムゾーン付きの日時で予約 |
| `cancel_scheduled_draft` | 実行前の予約を取り消して下書きに戻す |

`save_draft` の入力例です。同じ保存をやり直すときは同じ `requestId` を使います。

```json
{
  "requestId": "draft-test-001",
  "content": { "kind": "text", "text": "下書きの保存テストです。" }
}
```

予約する場合はMCPクライアントの起動オプションに `--enable-scheduling` を追加します。
トークンを `.env` に保存し、投稿権限
`threads_content_publish` を許可してください。`get_draft` で内容を確認してから、
`schedule_draft` に `draftId`、`revision`、`scheduledAt` を渡します。
日時には `2026-11-09T09:00:00+09:00` のようにタイムゾーンを含めます。
予約は認証したThreadsアカウントに結び付きます。

Windowsでは、ビルド後にPowerShellで次のコマンドを実行すると、
タスクスケジューラに `IRIS Threads MCP Scheduler` を無効の状態で登録します。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-scheduler.ps1
```

Windowsの既定の設定ではスクリプトの実行が止められるため、`-ExecutionPolicy Bypass` を付けています。
この指定はこの1回の実行にだけ効き、PCの設定は変わりません。

予約投稿を実際に使うときに、次のコマンドで有効にします。
有効にすると1分ごとに予約を確認します。

```powershell
Enable-ScheduledTask -TaskName 'IRIS Threads MCP Scheduler'
```

登録と有効化を同時に行う場合は、同じ形で `-Enable` を付けます。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-scheduler.ps1 -Enable
```

WindowsにログインしてPCが起動している間に動作します。起動や復帰が予約時刻より
遅れた場合は、次の実行で期限を過ぎた予約を公開します。ただし、予約時刻から24時間以上
遅れた予約は公開しません（下の「遅れすぎた予約は公開しない」を参照）。
一度だけ実行する場合は `node dist/src/index.js --run-due` を使います。
タスクを止める場合は `Disable-ScheduledTask -TaskName 'IRIS Threads MCP Scheduler'` を実行します。

### Mac / Linuxで予約を実行する

Mac / Linuxでは、`--run-due` を1分ごとに実行する設定を自分で追加します。cronの例です。
`crontab -e` で次の1行を追加し、2つのパスを自分の環境に合わせてください。nodeのパスは `which node` で確認できます。

```
* * * * * cd /absolute/path/to/threads-mcp && /usr/local/bin/node dist/src/index.js --run-due >/dev/null 2>&1
```

実行の結果は、下で説明する `scheduler-status.json` に記録されます。

### 予約の実行が読む設定

予約の実行（Windowsのタスク、cron、手動の `--run-due`）は、リポジトリ直下の `.env` を読みます。
MCPクライアントの設定に書いたトークンや環境変数は、予約の実行には使われません。

- トークンは `npm run auth:import` でリポジトリ直下の `.env` に保存します。
- `THREADS_DATA_DIR` で保存先を変えている場合は、MCPクライアント側とリポジトリ直下の `.env` に同じ値を設定します。
  値が違うと、予約の実行は別のフォルダーを見るため、予約した投稿が公開されません。

### 予約が実行されていないときの警告

予約の実行は画面に何も表示しないため、失敗に気づけるよう、実行のたびに結果を保存先の
`scheduler-status.json`（既定では `~/.threads-mcp/scheduler-status.json`）に記録します。

| 項目 | 内容 |
|---|---|
| `lastRunAt` | 最後に実行した日時 |
| `ok` | 最後の実行が成功したか |
| `lastSuccessAt` | 最後に成功した日時 |
| `failingSince` | 失敗が続いている場合、最初に失敗した日時 |
| `consecutiveFailures` | 続けて失敗した回数 |
| `error` | 失敗の原因。Threads側の応答文やトークンは含めません |

`list_drafts` と `schedule_draft` の結果には、この記録をもとにした `scheduler` が付きます。
予約があり、次のどちらかに当てはまると `scheduler.warning` に説明が入り、AIがその内容を伝えます。

- 最後の実行が失敗している：いつから、何回続けて失敗しているか、原因、解消するまで公開されないこと
- 10分以上実行した記録がない：タスクの有効化や `--run-due` の定期実行の方法

予約がないときは、最後の実行が失敗していても警告は出ません。記録の内容（`ok` や `error`）は `scheduler` に付きます。
予約も実行の記録もないときは、`scheduler` は付きません。

### トークンの期限は約60日

Threadsの長期トークンは約60日で失効します。失効すると予約は `scheduled` のまま公開されず、
`scheduler.warning` に認証の失敗が表示されます。「トークンの取得と更新」の手順で新しいトークンを発行し、
`npm run auth:import` で入れ替えてください。入れ替えると、次の実行で、遅れが24時間以内の予約が公開されます。

### 遅れすぎた予約は公開しない

トークンの失効やPCの停止で実行が止まっている間に予約がたまると、復旧した瞬間にまとめて公開されてしまいます。
これを防ぐため、予約時刻から24時間以上遅れた予約は公開せず、`failed` にして理由を残します。
公開する場合は、`update_draft` で下書きに戻してから、`schedule_draft` で日時を指定し直します。

上限は、リポジトリ直下の `.env` の `THREADS_SCHEDULE_MAX_DELAY_MINUTES` で変えられます。単位は分で、既定は `1440`（24時間）です。
`0` にすると上限がなくなり、どれだけ遅れた予約も公開します。空のままなら既定の値になります。

公開前の準備に失敗した予約は `failed` になります。内容や認証を確認して
`update_draft` で下書きに戻せます。公開結果が不明な場合や処理が中断された場合は
`needs_review` になります。Threads側で実際の投稿を確認してから次の操作を決めます。

自分の投稿の取得には `threads_basic`、反応の取得には
`threads_manage_insights` を使います。

`threads-mcp` is a stdio MCP server for the official Threads API. It is designed to stay close to the published Meta Threads documentation while exposing a practical MCP tool surface for auth, publishing, reading, moderation, insights, discovery, locations, and setup diagnostics.

The current build is intentionally limited to officially documented Threads capabilities and the official Postman collection. It does not rely on undocumented fallback endpoints or convenience wrappers that would be difficult to maintain in a public package.

## Highlights

- Official Threads API scope only
- MCP tools for auth, profile lookup, publishing, reading, replies, insights, search, locations, oEmbed, and diagnostics
- Publish inputs modeled in camelCase and serialized internally to the snake_case parameters expected by Threads
- Multi-step carousel publishing support
- Shared client layer for retries, polling, pagination, and normalized Meta API errors

## Quick start

1. Install dependencies:

```bash
npm install
```

2. Build the server:

```bash
npm run build
```

3. Create your local environment file by copying `.env.example` to `.env`. Leave `THREADS_ACCESS_TOKEN` empty; the next step fills it in.

4. Get a token from Meta and import it. In the Meta app dashboard, open `Use Cases` -> `Threads` -> `Customize` -> `Settings`, add your Threads account as a Threads tester, accept the invitation in Threads, and generate a token for that account on the same settings page. Save the token as the only content of `~/.threads-mcp/token-input.txt`, then run:

```bash
npm run auth:import
```

   The command checks that the token can read your account, posts, and insights, then writes it to `.env`. If it fails, it names the step that stopped and the cause, and leaves `.env` unchanged. Use the same steps to replace a token later.

   `npm run auth:token` is an alternative, but Meta may refuse to register the local callback URL it needs. See "Token helper script" below.

5. Start the server:

```bash
node dist/src/index.js
```

6. Call `validate_setup` to check the permissions needed for your workflow.

The default server exposes Threads read and analysis tools and local draft tools.
Pass `--enable-scheduling` for scheduling and cancellation, `--enable-write-tools`
for publishing, deleting, and moderating, or `--enable-auth-tools` for tools that return tokens.
Each option enables its own group.

## Tool catalog

### Auth

- `exchange_code_for_token`
- `get_long_lived_access_token`
- `refresh_access_token`
- `get_app_access_token`

### Profiles and discovery

- `get_me`
- `get_profile`
- `get_profile_threads`

### Publishing and lifecycle

- `get_publishing_limit`
- `create_thread_container`
- `publish_thread`
- `create_and_publish_thread`
- `repost_thread`
- `delete_thread`

### Reading and replies

- `get_threads`
- `get_thread`
- `get_replies`
- `get_thread_conversation`
- `get_pending_replies`
- `manage_reply`
- `manage_pending_reply`

### Insights, search, and embeds

- `get_user_insights`
- `get_thread_insights`
- `search_threads`
- `get_mentions`
- `get_oembed`

### Locations and diagnostics

- `search_locations`
- `get_location`
- `validate_setup`

## Explicitly out of scope for v1

- Webhooks
- Embedded OAuth callback hosting
- Any undocumented fallback endpoints or convenience features that are not covered by the official docs or official Postman collection

## Architecture

The server is split into a few clear layers:

- `src/index.ts` bootstraps the MCP stdio transport.
- `src/threads/client.ts` owns authenticated HTTP calls, retries, pagination, polling, and normalized Meta API errors.
- `src/tools/` contains one module per tool family plus shared schemas.

The publish input model is exposed as a single public discriminated union covering `text`, `image`, `video`, `carousel`, and `reply`.

## Prerequisites

You need all of the following before the server can make live API calls:

- A Meta app configured for the Threads use case
- A Threads user access token for the account you want to operate on
- Advanced access and app review where your integration requires it
- Node.js 22.12 or later on the machine where the server will run

## Environment variables

Required for most user-token tools:

- `THREADS_ACCESS_TOKEN`

Optional:

- `THREADS_APP_ID`
- `THREADS_APP_SECRET`
- `THREADS_REDIRECT_URI`
- `THREADS_API_BASE_URL`
- `THREADS_USER_ID`
- `THREADS_MAX_RETRIES`
- `THREADS_RETRY_BASE_DELAY_MS`
- `THREADS_TIMEOUT_MS`
- `THREADS_PUBLISH_STATUS_TIMEOUT_MS`
- `THREADS_PUBLISH_STATUS_POLL_INTERVAL_MS`
- `THREADS_SCHEDULE_MAX_DELAY_MINUTES` (scheduled runs only; default `1440`, `0` for no limit)

An optional setting left empty (a line such as `THREADS_TIMEOUT_MS=`) uses its default.

Copy `.env.example` and set at least the access token. `THREADS_APP_ID` and `THREADS_APP_SECRET` are also needed for the auth helper tools and for `get_oembed` when you do not pass an explicit app access token.

### Where to get `THREADS_APP_ID`

- Open your app in the Meta for Developers dashboard: https://developers.facebook.com/apps/
- Open the app created with the **Threads** use case
- Go to `Use Cases` -> `Threads` -> `Customize` -> `Settings`
- Copy the **Threads App ID** from that page
- Use that value as `THREADS_APP_ID`

Important:

- Do not use the general Meta app ID from the top-level app dashboard or settings page
- Use the Threads use-case-specific credentials from `Use Cases` -> `Threads` -> `Customize` -> `Settings`

`THREADS_APP_SECRET` comes from the same Threads use-case settings page. Keep it private.

## Token helper script

Use `npm run auth:import` (Quick start, step 4) unless you have a reason to run the OAuth flow yourself.

The helper below can only receive the callback on `http://127.0.0.1` or `http://localhost`. Meta may refuse to register that callback URL for your app and ask for an HTTPS URL instead. If you cannot register it, this helper cannot finish; use `npm run auth:import`. The helper prints the same note when it starts and in `--help`.

The repository includes a local OAuth helper that follows the Meta Threads access-token flow:

1. Open the Threads authorization window
2. Receive the authorization code on a local callback URL
3. Exchange it for a short-lived token
4. Exchange that for a long-lived token
5. Save the result into `.env` as `THREADS_ACCESS_TOKEN`

Setup:

- Add your Meta app credentials to `.env`
- Make sure your app's valid OAuth redirect URI matches `THREADS_REDIRECT_URI`

Run:

```bash
npm run auth:token
```

Optional flags:

- `--redirect-uri http://127.0.0.1:8788/callback`
- `--env-path .env.local`
- `--no-open`

Use `--env-path` to choose the settings file. `--env-file` is an option of Node.js itself: Node.js reads it even
when it comes after the script name, and when the file does not exist it stops before the helper starts
(exit code 9, with a message in English). With `--env-path`, the helper reports a missing file itself.

## Required scopes by tool family

- `threads_basic`
  Used by `get_me`, `get_profile`, `get_threads`, `get_thread`, and baseline setup validation.
- `threads_content_publish`
  Used by `get_publishing_limit`, `create_thread_container`, `publish_thread`, and `create_and_publish_thread`.
- `threads_read_replies`
  Used by `get_replies` and safe reply-read probes in `validate_setup`.
- `threads_manage_replies`
  Used by `manage_reply`.
- `threads_manage_insights`
  Used by `get_user_insights` and `get_thread_insights`.
- `threads_keyword_search`
  Used by `search_threads`.
- `threads_profile_discovery`
  Used by `get_profile` and `get_profile_threads` for public account discovery scenarios.
- `threads_location_tagging`
  Used by `search_locations`, `get_location`, and publish flows that set `locationId`.
- `threads_delete`
  Used by `delete_thread`.

`validate_setup` performs safe probes to infer access for `threads_basic`, `threads_content_publish`, `threads_read_replies`, `threads_manage_insights`, `threads_keyword_search`, `threads_profile_discovery`, and `threads_location_tagging`. It deliberately does not perform destructive probes for `threads_manage_replies` or `threads_delete`, so those scopes are not actively validated by setup.

## Publish behavior

The server models official container options in camelCase and serializes them internally to the snake_case parameters expected by the Threads API.

`create_thread_container` and `create_and_publish_thread` take the post under `content`, the same shape as `save_draft`. Choose the post type with `content.kind` (`text`, `image`, `video`, `carousel`, or `reply`):

```json
{"content": {"kind": "text", "text": "..."}}
```

```json
{"content": {"kind": "image", "imageUrl": "https://example.com/photo.jpg", "text": "..."}}
```

Earlier builds took these fields at the top level (`{"kind": "text", "text": "..."}`). That shape is now rejected, because MCP clients were never told that `kind` existed.

Supported inputs inside `content` include:

- Common fields: `text`, `replyControl`, `replyToId`, `quotePostId`, `topicTag`, `locationId`, `textEntities`, `allowlistedCountryCodes`
- Text-only fields: `linkAttachment`, `pollAttachment`, `textAttachment`, `gifAttachment`, `enableReplyApprovals`, `autoPublishText`, `isGhostPost`
- Image or video fields: `imageUrl`, `videoUrl`, `altText`, `isSpoilerMedia`
- Carousel items: validated arrays of image or video items with per-item media fields

Carousel publishing follows the official multi-step flow:

1. Create one item container per image or video with `is_carousel_item=true`
2. Create the parent carousel container with `children=[...]`
3. Publish the parent container

## Coverage notes

The repository currently covers these official Threads API families:

- Authorization helpers
- Publishing, including quote posts, repost publishing, and container status polling
- User profile lookup and public profile post retrieval
- Threads media retrieval
- Reply retrieval, flattened conversations, pending replies, hide and unhide, and approve and ignore flows
- User and post insights
- Keyword search and mentions
- Location search and location retrieval
- oEmbed
- Setup diagnostics

## Local MCP config example

Example Claude Desktop style config. Point Node's `--env-file` option to a private local `.env` file.
If you omit it, the server looks for `.env` in its working directory.

```json
{
  "mcpServers": {
    "threads": {
      "command": "node",
      "args": [
        "--env-file=/absolute/path/to/threads-mcp/.env",
        "/absolute/path/to/threads-mcp/dist/src/index.js"
      ]
    }
  }
}
```

If you later publish this package as a CLI, the `command` can become `threads-mcp`.

## Publishing

The package metadata is already configured for npm publication as a public package:

- package name: `threads-mcp`
- current version: `0.0.0`
- CLI entrypoint: `threads-mcp`
- publish access: `public`

Before publishing, run:

```bash
npm run build
npm test
npm publish --access public
```

`prepublishOnly` is configured to run the build and test steps automatically during `npm publish`.

## Development

Install dependencies once Node.js is available:

```bash
npm install
npm run build
npm test
```

Suggested manual checks:

1. Run `npm run build` to verify TypeScript compilation.
2. Run `npm test` to execute the schema, client, and tool registration tests.
3. Start the server with `node dist/src/index.js`.
4. Call `validate_setup` first with a real token.
5. To test publishing on a test Threads account, start with `--enable-write-tools` and exercise
   `create_thread_container` and `publish_thread`.

## Known limitations

- Transport is stdio only in v1
- The MCP server itself does not run an OAuth callback server. `npm run auth:token` starts a temporary local one for a single run, and it can only receive the callback on `http://127.0.0.1` or `http://localhost`; when Meta will not register that URL, use `npm run auth:import`. The token exchange tools (`exchange_code_for_token`, `refresh_access_token`) are registered only with `--enable-auth-tools`
- `validate_setup` cannot safely verify `threads_manage_replies` without performing a state-changing moderation call
- `validate_setup` also does not perform a state-changing delete probe
- `create_and_publish_thread` intentionally rejects `autoPublishText=true` because that flag conflicts with the tool's explicit two-step contract
- Reply publishing is modeled as a dedicated `reply` variant backed by the official `reply_to_id` parameter and currently targets text replies in the public schema
- Verification of live API behavior still depends on valid app credentials, approved scopes, and a real Threads account

## Sources used for API scope and endpoint selection

- Meta Threads API reference: https://developers.facebook.com/docs/threads/reference
- Meta Threads publishing reference: https://developers.facebook.com/docs/threads/reference/publishing
- Meta official Postman workspace: https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api
