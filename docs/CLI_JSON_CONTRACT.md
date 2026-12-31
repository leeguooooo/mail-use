# CLI JSON Contract (Python CLI Baseline)

This document captures the current JSON output shapes of the Python CLI.
The Node rewrite should preserve these fields for compatibility with skills.

Captured date: 2026-02-01

## Global Contract
- `--json` outputs a single JSON object to stdout.
- When stdout is non-TTY, JSON output is used by default (even without `--json`).
- `success: boolean` is always present.
- `error: string` appears when `success=false`.
- Exit codes: `0` success, `1` operation failed, `2` invalid usage.

## account

### account list
```json
{
  "success": true,
  "accounts": [
    {
      "id": "acc_id",
      "email": "user@example.com",
      "provider": "gmail",
      "description": "optional",
      "imap_host": "imap.example.com",
      "smtp_host": "smtp.example.com"
    }
  ],
  "count": 1
}
```

### account plan
`account plan <email>` says what `account add` would do and changes nothing.
```json
{
  "success": true,
  "email": "user@example.com",
  "provider": "exmail",
  "label": "腾讯企业邮",
  "kind": "password",
  "url": "https://exmail.qq.com",
  "source": "mx",
  "exists": false,
  "imap": { "host": "imap.exmail.qq.com", "port": 993, "secure": true },
  "smtp": { "host": "smtp.exmail.qq.com", "port": 465, "secure": true }
}
```
- `kind`: `code` (made on the provider's page), `app_password` (the same, needs two-step verification),
  `password` (such a code where the page offers one, else the usual password), `web` (not supported).
- `like`, where present, is a pattern for the whole code.
- `unconfirmed`: true where the provider is known but nobody has seen it work yet (Sina).
- `source`: `known`, `mx`, `ispdb`, `domain`, or empty when nothing was found.
- Otherwise `success` is false with `error_code` `unsupported_provider`, or `reason` `unknown_servers`.

### account add
Adds to the account: `stored` (`keychain`, `bitwarden`, `file`) and `latest` (`{ subject, date }` of the newest
mail in the inbox, or null). A failed sign-in has a `reason`: `needs_app_password`, `imap_off`,
`blocked_for_now`, `refused` (the server does not say why), `no_such_server`, `unreachable`, `unreadable`.
`error_code` `secret_store_failed`: the place named with `--store` did not take the code, nothing was saved.

### account remove
Without `--confirm`: `{ "success": true, "dry_run": true, "confirmation_required": true, "account": { "id", "email" } }`.

### account test-connection
```json
{
  "success": true,
  "accounts": [
    {
      "email": "user@example.com",
      "provider": "gmail",
      "success": true,
      "imap": { "success": true, "total_emails": 123, "unread_emails": 4 },
      "smtp": { "success": true }
    }
  ],
  "total_accounts": 1
}
```
Legacy fallback: when no configured accounts exist, the output may be a single
test result without `accounts`/`total_accounts`, but still includes `success`,
`imap`, and `smtp`.

## email

### email list
CLI adds fields: `limit`, `offset`, `unread_only`, `folder`, `use_cache`,
and `account_id` when provided. Optional filters: `date_from`, `date_to`.

Common shape (superset):
```json
{
  "success": true,
  "emails": [
    {
      "id": "123",
      "uid": "123",
      "message_id": "<...>",
      "subject": "Hello",
      "from": "sender@example.com",
      "date": "2025-01-01 12:34:56",
      "unread": true,
      "has_attachments": false,
      "account": "user@example.com",
      "account_id": "acc_id",
      "folder": "INBOX",
      "source": "cache_sync_db"
    }
  ],
  "total_in_folder": 200,
  "unread_count": 10,
  "total_emails": 200,
  "total_unread": 10,
  "accounts_count": 1,
  "accounts_info": [
    { "account": "user@example.com", "total": 200, "unread": 10, "fetched": 50 }
  ],
  "offset": 0,
  "limit": 50,
  "from_cache": true,
  "unread_as_of": "2026-06-11T00:00:00.000Z",
  "cache_age_seconds": 42,
  "cache_complete": false,
  "cache_covers_from": "2026-08-14 09:12:00",
  "hint": "served from cache (age 42s); pass --live (or use_cache=false) to force a live IMAP fetch"
}
```
Notes:
- Fields vary by source (cache vs live, single vs multi-account).
- Each email may include `source` (e.g. `cache_sync_db` or `imap_fetch`).
- `--folder` takes one folder. `all` is refused with `invalid_argument`; use `email search --folder all`.
- When an account cannot be read, `success` is false, `error` says why and `failed_accounts` lists
  `{ account, account_id, error }`. `emails` still holds what the other accounts returned.
- When multiple accounts are merged, `limit`/`offset` apply to the merged list
  after sorting by date.
- `accounts_info[].fetched` is the count returned in the merged list.
- `accounts_info[].fetched_raw` is the count fetched per account before merge.
- **Cache freshness** (`list`/`recent`) — always present, even on an empty list:
  - `from_cache` (bool), `unread_as_of` (ISO snapshot time), `cache_age_seconds`
    (snapshot age in seconds; `null` when served live or unknown).
  - `hint` (string) appears only on a *thin* cached result (fewer rows than
    `limit`, e.g. empty) to point at `--live`. These fields survive
    `--format compact` and `--lean`, so an empty cached list is never a silent
    failure.
  - Self-heal: a thin **and** stale (older than `MAILBOX_CACHE_FRESH_SECONDS`,
    default 120s; `0` disables) cached read auto-falls back to live IMAP, so a
    just-arrived email is picked up without an explicit `--live`.
  - Coverage (cached reads only): the daemon caches only the newest N messages
    per folder. `cache_complete` is `true` when every scoped folder is fully
    cached, `false` when the server folder holds more than the cache, `null`
    when there is no folder snapshot. `cache_covers_from` (`YYYY-MM-DD HH:MM:SS`,
    or `null` when complete/unknown/empty) is the date from which the partial
    cache is known to be complete. The cache window is by UID while pages sort
    by date, so this is derived conservatively: the date of the lowest-UID
    cached message (uncached mail has lower UIDs, so arrived no later), never
    earlier than the oldest cached date.
  - Coverage self-heal: on a partial cache, a cached page is served only when
    what it answers lies inside the covered range — the `--since`/`--date-from`
    window starts at or after `cache_covers_from`, or the page is **full** and
    its oldest row is at or after `cache_covers_from` (the common "newest N"
    read). Otherwise (a thin page with no or an earlier window, `--offset`
    paging past the cached rows, a full page reaching below the boundary) it
    auto-falls back to live IMAP **however fresh the cache is**. Unread-only
    reads stay on the cache when every unread message is cached.
    `MAILBOX_CACHE_FRESH_SECONDS=0` disables this fallback too.

### email search
Two main variants (optimized vs fallback). Keep a union of fields:
```json
{
  "success": true,
  "emails": [
    {
      "id": "123",
      "uid": "123",
      "subject": "Hello",
      "from": "sender@example.com",
      "to": "recipient@example.com",
      "date": "2025-01-01 12:34:56",
      "unread": true,
      "flagged": false,
      "is_flagged": false,
      "has_attachments": false,
      "message_id": "<...>",
      "account": "user@example.com",
      "account_id": "acc_id",
      "folder": "INBOX",
      "special_use": "\\Inbox",
      "preview": "optional body preview"
    }
  ],
  "total_found": 200,
  "duplicates_removed": 13,
  "displayed": 50,
  "accounts_count": 1,
  "offset": 0,
  "limit": 50,
  "total_emails": 50,
  "accounts_searched": 1,
  "accounts_info": [],
  "search_time": 0.42,
  "search_params": {},
  "failed_accounts": [],
  "failed_searches": [],
  "partial_success": true
}
```
Notes:
- `--folder all` returns **one row per message**. Gmail exposes labels as folders,
  so the same message is listed under INBOX, `[Gmail]/Important`, Starred and
  every user label; rows are collapsed per account by the server email id
  (Gmail `X-GM-MSGID` / RFC 8474 `EMAILID`), else `Message-ID`. Rows with
  neither are never merged (sender+date+subject is too weak an identity). The
  surviving row is the most canonical folder: INBOX, then
  user folders/labels, then Archive/Sent/Drafts/Junk/Trash, then Important /
  Starred / All Mail. Dedupe happens before `limit`/`offset` (folders are
  re-fetched with a larger cap when aliases would leave the page short), and
  `total_found` excludes the collapsed rows. `duplicates_removed` (only when
  > 0) counts them. `total_found_is_upper_bound: true` (only when set) means a
  folder held more matches than were fetched, so aliases beyond the cap could
  not be subtracted and `total_found` may over-count.
  A single-folder search is never deduped.
- Gmail `--folder all` searches `[Gmail]/All Mail` (localized, found by its
  `\All` special-use, e.g. `[Gmail]/所有邮件`) plus Spam and Trash instead of
  every label folder, so **archived mail (no longer in INBOX, no user label) is
  found**. Each hit is reported at the folder it lives in, from its Gmail labels
  (`X-GM-LABELS`): INBOX if labelled Inbox, else its first user label, else
  Sent / Drafts, else it stays in All Mail (`folder: "[Gmail]/All Mail"`,
  `special_use: "\All"`) — archived mail, or mail that is only Important /
  Starred. All Mail gids work with `show` and every mutation (on Gmail, a
  `delete` from All Mail moves the message to Trash, as from any label). All
  Mail, Spam and Trash are disjoint, so this path never reports
  `duplicates_removed` or `total_found_is_upper_bound` and `total_found` is
  exact. If All Mail is hidden from IMAP (Gmail's "Show in IMAP" setting) the
  per-folder scan above is used and archived mail without a label is not
  reachable.
- `special_use` (only on `--folder all` rows whose folder has one) is the
  folder's RFC 6154 role (`\Inbox`, `\Sent`, `\Trash`, `\Important`, ...), so
  callers can recognise localized names like `[Gmail]/已发邮件`.
- Filtered `mark`/`delete --all-folders` searches with dedupe off for ordinary
  IMAP servers (a real copy in two folders is two messages, and each is acted
  on), but Gmail label aliases are still collapsed so one message is never
  marked or trashed twice. Its special-folder skip uses `special_use` too.
  On Gmail that one copy is the canonical row described above, so archived
  matches are acted on through `[Gmail]/All Mail` (once), while Sent / Drafts /
  Spam / Trash matches are still skipped without `--include-special`.

### email show
```json
{
  "success": true,
  "id": "123",
  "requested_id": "123",
  "from": "sender@example.com",
  "to": "recipient@example.com",
  "cc": "cc@example.com",
  "subject": "Hello",
  "date": "2025-01-01 12:34:56",
  "body": "plain text body",
  "html_body": "<p>HTML</p>",
  "has_html": true,
  "html_included": true,
  "body_url_stripped": false,
  "attachments": [
    { "filename": "a.pdf", "size": 1234, "content_type": "application/pdf" }
  ],
  "attachment_count": 1,
  "unread": true,
  "message_id": "<...>",
  "folder": "INBOX",
  "account": "user@example.com",
  "account_id": "acc_id",
  "from_cache": true,
  "body_length": 12000,
  "html_length": 45000,
  "body_truncated": false,
  "html_truncated": false
}
```
Notes:
- `--extract-code` adds `codes: [...]` — verification/OTP candidates scanned from
  subject+body (bare 4–8 digit codes plus prefixed `LL-DDDDDD` forms like
  `QB-046193`), ordered as found and de-duplicated. On a batch `show` the array
  is attached per email. Survives `--format compact`.

- `list_unsubscribe` is `{ mailto, http, one_click }` from the List-Unsubscribe
  header, or `null`. `one_click` is true when the sender also sent
  `List-Unsubscribe-Post` with an https address. When the header is missing,
  `unsubscribe_links` (up to 3, absent if none) are links in the body that look
  like it: a guess, never opened by mail-use.

Batch (`email show <id> <id> ...`, MCP `email_show` with several `ids`):
```json
{
  "success": false,
  "emails": [ { "id": "123", "gid": "acc_id:INBOX:123", "folder": "INBOX", "subject": "Hello", "...": "..." } ],
  "failed_ids": [ { "id": "999", "error": "not_found" } ],
  "requested": 2,
  "returned": 1,
  "account_id": "acc_id"
}
```
- `emails[]` follows the order the ids were requested in.
- Gids are self-describing (`account_id:folder:uid`), so one call may mix
  accounts and folders. Ids are grouped per account (fetched in parallel) and
  per folder, then merged into one response. When the gids name **more than one
  account**, the top-level `account_id` is **omitted** and replaced by
  `account_ids: ["acc_a", "acc_b"]` (a new field, so a reader of `account_id`
  never sees its type change); every `emails[]` and `failed_ids[]` entry then
  carries its own `account_id`. An account whose fetch fails outright (unknown
  account, connection error) degrades to `failed_ids` for its ids.
- `success` is `false` (exit 1) when any id failed; the found emails are still
  returned.
- Errors (exit 2): `ambiguous_account` — a bare uid next to gids from several
  accounts (use full gids). `account_mismatch` — `--account-id` (MCP:
  `account_id`) names a different account than a gid; an email address that
  names the gid's account is accepted.

### email mark
Dry-run:
```json
{
  "success": true,
  "dry_run": true,
  "would_mark": 2,
  "mark_as": "read",
  "email_ids": ["1", "2"],
  "message": "Dry run: would mark 2 emails as read"
}
```
Batch or single:
```json
{
  "success": true,
  "marked_count": 2,
  "total": 2,
  "total_requested": 2,
  "mark_as": "read",
  "results": [
    { "success": true, "email_id": "1", "folder": "INBOX", "account_id": "acc_id" }
  ]
}
```

### email delete
Dry-run:
```json
{
  "success": true,
  "dry_run": true,
  "would_delete": 2,
  "permanent": false,
  "email_ids": ["1", "2"],
  "message": "Dry run: would move to trash 2 emails"
}
```
Batch or single:
```json
{
  "success": true,
  "deleted_count": 2,
  "total": 2,
  "total_requested": 2,
  "results": [
    { "success": true, "email_id": "1", "folder": "INBOX", "account_id": "acc_id" }
  ]
}
```

### email send / reply / forward
Body input:
- `--body-file <path>` (send/reply) reads the body from a file; `--body-file -`
  reads stdin. This is the robust way to pass multi-line text.
- An inline `--body` (send/reply/forward) that contains literal `\n` (backslash +
  n, which shell quotes do not expand) and **no** real line break is sent with
  `\n` / `\r\n` turned into line breaks, and the result (dry-run and sent)
  carries `warnings: ["--body had literal \\n sequences ..."]`. `--literal-body`
  sends the value as typed. A body that already has real newlines, an escaped
  `\\n`, and `--body-file` input are never rewritten. MCP `email_send` takes a
  JSON string and sends it byte-for-byte.

Default dry-run for send:
```json
{
  "success": true,
  "dry_run": true,
  "would_send": {
    "to": ["a@example.com"],
    "cc": [],
    "bcc": [],
    "subject": "Hello",
    "account_id": "acc_id",
    "is_html": false,
    "body_bytes": 42,
    "body_preview": "message preview",
    "attachment_count": 1,
    "attachments": [
      { "filename": "quote.txt", "path": "/path/to/quote.txt", "size_bytes": 1234 }
    ]
  },
  "confirmation_required": true,
  "confirmation_hint": "Re-run with --confirm to actually send"
}
```
Default dry-run for reply:
```json
{
  "success": true,
  "dry_run": true,
  "would_reply": {
    "email_id": "123",
    "folder": "INBOX",
    "account_id": "acc_id",
    "to": ["sender@example.com"],
    "cc": [],
    "subject": "Re: Hello",
    "is_html": false,
    "body_bytes": 42,
    "body_preview": "message preview",
    "attachment_count": 1,
    "attachments": [
      { "filename": "reply.txt", "path": "/path/to/reply.txt", "content_type": "text/plain" }
    ]
  },
  "confirmation_required": true,
  "confirmation_hint": "Re-run with --confirm to actually send"
}
```
Default dry-run for forward:
```json
{
  "success": true,
  "dry_run": true,
  "would_forward": {
    "email_id": "123",
    "folder": "INBOX",
    "account_id": "acc_id",
    "to": ["a@example.com"],
    "subject": "Fwd: Hello",
    "body_bytes": 42,
    "body_preview": "message preview",
    "include_original_attachments": true,
    "original_attachment_count": 1
  },
  "confirmation_required": true,
  "confirmation_hint": "Re-run with --confirm to actually send"
}
```
Confirmed send/reply/forward:
```json
{
  "success": true,
  "message": "Email sent successfully to 2 recipient(s)",
  "recipients": ["a@example.com", "b@example.com"],
  "from": "user@example.com",
  "attachment_count": 1,
  "message_id": "<...@example.com>"
}
```
`message_id` is the Message-ID the mail was sent with, which answers carry in
`In-Reply-To` / `References`. It is absent when the transport reports none, and a
server may replace it in the delivered copy.

On error: `{"success": false, "error": "...", "from": "user@example.com"}`.

### email folders
```json
{
  "success": true,
  "folders": [
    {
      "name": "INBOX",
      "attributes": "\\HasNoChildren",
      "special_use": "\\Inbox",
      "delimiter": "/",
      "message_count": 123,
      "path": "INBOX"
    }
  ],
  "folder_tree": {},
  "total_folders": 1,
  "account": "user@example.com"
}
```
`message_count` comes from one STATUS per folder. It is `null` when unknown: a
container folder that holds no mail itself, or a folder whose STATUS the server
refused. `special_use` is the folder's role (`\\Trash`, `\\Junk`, ...), empty for
ordinary folders.

### email attachments
```json
{
  "success": true,
  "attachments": [
    {
      "filename": "a.pdf",
      "size": 1234,
      "size_formatted": "1.2 KB",
      "content_type": "application/pdf",
      "saved_path": "/path/to/a.pdf"
    }
  ],
  "attachment_count": 1,
  "email_id": "123",
  "folder": "INBOX",
  "account": "user@example.com"
}
```

### email flag
```json
{
  "success": true,
  "message": "Flag \"flagged\" set",
  "email_id": "123",
  "flag_type": "flagged",
  "set_flag": true,
  "folder": "INBOX",
  "account": "user@example.com"
}
```

### email move
```json
{
  "success": true,
  "message": "Moved 2/2 emails to \"Archive\"",
  "moved_count": 2,
  "source_folder": "INBOX",
  "target_folder": "Archive",
  "account": "user@example.com",
  "failed_ids": []
}
```

### email senders
Counts per sender in one folder, live, most first.
```json
{
  "success": true,
  "senders": [
    { "address": "news@example.com", "name": "News", "count": 42, "unread": 40, "latest": "2025-01-01 12:34:56", "latest_gid": "acc_id:INBOX:123" }
  ],
  "total_senders": 1,
  "total_messages": 42,
  "folder": "INBOX"
}
```
`latest_gid` can go straight into `email unsubscribe`.

### email unsubscribe
Without `--confirm` nothing is sent (`dry_run`, `confirmation_required`).
```json
{
  "success": true,
  "dry_run": false,
  "results": [
    { "id": "123", "gid": "acc_id:INBOX:123", "from": "news@example.com", "subject": "Hello", "method": "one_click", "target": "https://example.com/u/1", "status": "done" }
  ],
  "failed_ids": [],
  "account_id": "acc_id"
}
```
- `method`: `one_click` (a POST to `target`, RFC 8058), `mail` (a mail from this
  account to `target`), `web` (only a page is offered) or `none`.
- `status`: `would` (dry run), `done`, `failed` (with `error`), `open_page` (not
  opened; the user has to), `none`.
- In a dry run, `mail` rows also carry `mail_subject` and, unless it is empty,
  `mail_body`: the sender of the list wrote both, and they go out from this account.
- The POST goes only to public hosts over https and follows no redirect. Several
  emails of one list are told once.
- `done` means the sender accepted the request, not that it stops writing.

### Other mail that disappeared (delete, move)
`email delete` and `email move` compare the folder before and after. If mail
that was not in the request is gone, the result (per folder group) also has:
```json
{
  "unexpected_missing_ids": ["104", "105"],
  "warnings": ["2 other emails disappeared from \"INBOX\" during this operation. ..."]
}
```
Both fields are absent otherwise, and `success` still describes only the
requested ids. Another client working on the same folder can also cause this.

On `imap.qq.com` and `imap.exmail.qq.com` these commands send one id per IMAP command, so large batches
take longer.

### Ids across folders / accounts (mark, delete, move)
`email mark` / `email delete` / `email move` (and MCP `email_mark` /
`email_delete` / `email_move`) group explicit ids by account, then by folder
(the gid's folder; an explicit `--folder` / `--source-folder` wins). One group
returns the per-command shape above, stamped with `folder`. Several groups:
```json
{
  "success": true,
  "accounts_count": 2,
  "folders_count": 3,
  "results": [
    { "account_id": "acc_a", "folder": "INBOX", "success": true, "dry_run": true, "email_ids": ["1"], "...": "..." },
    { "account_id": "acc_b", "folder": "INBOX", "success": true, "dry_run": true, "email_ids": ["2"], "...": "..." },
    { "account_id": "acc_b", "folder": "Trash", "success": true, "dry_run": true, "email_ids": ["3"], "...": "..." }
  ]
}
```
`accounts_count` is present only when the ids span accounts (one account with
several folders reports `folders_count` + `results` alone). The same
`ambiguous_account` / `account_mismatch` errors as `email show` apply
(`email flag` takes one id and can only hit `account_mismatch`).

## sync

### sync status / watch
```json
{
  "success": true,
  "scheduler_running": true,
  "config": {},
  "last_sync_times": { "incremental": "2025-01-01T00:00:00", "full": null },
  "next_jobs": [
    { "job": "<function>", "next_run": "2025-01-01T01:00:00", "interval": "5" }
  ],
  "accounts": [
    { "id": "acc_id", "email": "user@example.com", "provider": "gmail", "last_sync": null, "total_emails": 0, "sync_status": "pending" }
  ],
  "total_emails": 0,
  "database_size": 0
}
```

### sync force / sync init
All accounts:
```json
{
  "success": true,
  "accounts_synced": 1,
  "total_accounts": 1,
  "emails_added": 100,
  "emails_updated": 5,
  "sync_time": 3.2,
  "results": [
    { "success": true, "account_id": "acc_id", "folders_synced": 5, "emails_added": 100, "emails_updated": 5 }
  ]
}
```
Single account (`--account-id`):
```json
{
  "success": true,
  "account_id": "acc_id",
  "folders_synced": 5,
  "emails_added": 100,
  "emails_updated": 5
}
```

### sync health
```json
{
  "success": true,
  "status": "healthy",
  "total_accounts": 1,
  "healthy_accounts": 1,
  "warning_accounts": 0,
  "critical_accounts": 0,
  "average_health_score": 100.0,
  "total_syncs": 10,
  "total_failures": 0,
  "success_rate": 100.0,
  "timestamp": "2025-01-01T00:00:00"
}
```

## digest

### digest run / daemon
```json
{
  "success": true,
  "date": "2025-01-01",
  "total_emails": 40,
  "displayed": 40,
  "total_found": 40,
  "important_emails": 5,
  "categories": { "work": 10, "finance": 3 },
  "truncated": false,
  "summary": "summary text",
  "missing_details": 0,
  "dry_run": false,
  "debug_log": "/path/to/debug.jsonl",
  "lark_payload": {},
  "telegram_message": "text",
  "telegram_parse_mode": "HTML",
  "telegram_session_id": "token",
  "notification": {},
  "notifications": { "lark": {}, "telegram": {} }
}
```

### digest config
```json
{ "success": true, "config": { "...": "..." } }
```

## monitor

### monitor run
```json
{
  "success": true,
  "message": "Monitoring cycle completed",
  "stats": {
    "fetched_emails": 10,
    "important_emails": 10,
    "notifications_sent": 10,
    "filter_success": true,
    "notification_success": true
  },
  "important_emails": [],
  "details": {
    "fetch_result": { "...": "..." },
    "filter_result": { "...": "..." },
    "notification_result": { "...": "..." }
  }
}
```

### monitor status
```json
{
  "success": true,
  "status": {
    "config_path": "/path/to/email_monitor_config.json",
    "notification_enabled": true,
    "notification_config_path": "/path/to/notification_config.json",
    "env": { "MAILBOX_CONFIG_DIR": "" }
  }
}
```

### monitor config / test
```json
{ "success": true, "config": { "...": "..." } }
```
```json
{ "success": true, "fetch": { "...": "..." }, "notify": { "...": "..." } }
```

## inbox / cleanup — AI review

Both commands return live mail metadata and body previews. The calling AI decides
what each message means and which actions match the user's request. No model runs
inside the program and no keyword classifier selects mutations.

```json
{
  "success": true,
  "plan_only": true,
  "decision_required": true,
  "decision_by": "agent",
  "emails": [
    { "gid": "account:INBOX:123", "account_id": "account", "folder": "INBOX",
      "subject": "...", "from": "...", "date": "...", "unread": true,
      "preview": "...", "preview_truncated": true }
  ],
  "scanned": 50,
  "scan_limit": 50,
  "offset": 0,
  "total_in_folder": 4312,
  "truncated": true,
  "scan_note": "Returned 50 emails at offset 0; use offset 50 to review the next page.",
  "preview_count": 50,
  "next_step": "Read full messages as needed and execute explicitly selected gids."
}
```

- `cleanup` defaults to 50 emails; `inbox` defaults to 15. CLI options:
  `--limit`, `--offset`, `--account-id`, `--folder`, `--unread-only`,
  `--with-preview` (0–2000 characters, default 400). MCP tools `cleanup` and
  `inbox_organize` accept `offset` and `preview_chars` with the same behavior.
- `emails` preserves list metadata, including gids, attachment indicators and
  previews when available. Previews require at most 50 fetched messages per
  account; bigger fetches may omit them. `preview_count` reports actual coverage.
  Use `email show <gid...>` / `email_show` to read full content before deciding.
- `truncated` reports whether there may be more mail beyond this page. In
  unread-only mode it uses the unread count. Unknown server totals are not zero.
- Existing cleanup fields `by_category`, `candidates_by_category`,
  `protected_counts` remain empty objects, `candidate_count` and `protected_total`
  remain zero. These compatibility placeholders are not classification results.
- `inbox` retains `processed`, empty `actions` arrays, `important_summaries` and
  `stats` (action counts zero). `decision_required` means the AI has not supplied
  an action decision; unread messages are not automatically marked or flagged.
- CLI `cleanup --confirm`, category flags and mutation flags fail before any mail
  lookup. MCP `confirm: true`, `categories`, or `permanent: true` and workflow
  `cleanup.apply` likewise fail with `explicit_selection_required`.
- Execution uses existing `email move`, `mark`, `flag`, `delete` (or corresponding
  MCP tools) with specific gids. Dry-run and confirmation behavior is unchanged.
- Review workflows execute locally even when an older daemon is running, so that
  the old daemon cannot reintroduce keyword classification or category deletion.
- Compact and lean review output preserve the decision boundary, scan coverage,
  preview count and page offset. Compact email snippets use `body_text_preview`.
- `--limit 0` returns no emails; when more mail exists, the scan note asks for a
  positive limit instead of suggesting a non-advancing offset.

```json
{
  "success": false,
  "error_code": "explicit_selection_required",
  "error": "Cleanup no longer selects or deletes emails by category. Review cleanup.emails, read full messages with email show, then pass the selected gids to email move, mark, flag or delete."
}
```
