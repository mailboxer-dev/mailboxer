# mailboxer-monitor

A small, separate Cloudflare Worker that watches a mailboxer deployment every five minutes and alerts when it breaks. It runs outside the main Worker on purpose, so it still reports when mailboxer itself is down, misconfigured, or mid-deploy.

It uses only public endpoints. It never holds a user token, never reads mail, and creates no OAuth clients or KV records in the watched deployment.

## What it checks

| Check | Request | Fails when |
| --- | --- | --- |
| `liveness` | `GET /health` | not HTTP 200 |
| `readiness` | `GET /health/ready` | KV does not answer, or `MAIL_CREDENTIALS_ENCRYPTION_KEY` is missing or too short |
| `landing` | `GET /` | not an HTML 200 (covers static assets) |
| `oauth_metadata` | `GET /.well-known/oauth-authorization-server` | invalid JSON, wrong issuer, missing endpoints |
| `resource_metadata` | `GET /.well-known/oauth-protected-resource/mcp` | resource is not `<origin>/mcp` |
| `mcp_auth_wall` | unauthenticated `POST /mcp` | anything other than `401` with a `resource_metadata` challenge |
| `error_rate_http` / `error_rate_tool` | Analytics Engine SQL (optional) | more than `MAX_ERROR_RATE` of requests returned 5xx, or of MCP tool calls failed, over the last `ERROR_RATE_WINDOW_MINUTES` |

The error-rate checks read the metrics the main Worker writes to its `METRICS` dataset, so they catch IMAP, SMTP, CalDAV, and CardDAV failures that the endpoint checks cannot see. Responses slower than `SLOW_MS` are reported as warnings and do not alert.

## Alerting

An alert opens after `FAILURE_THRESHOLD` consecutive failing runs (default 2, so about ten minutes), repeats every `REMINDER_HOURS` while the outage lasts, and sends a recovery message when checks pass again. Alerts go to `ALERT_WEBHOOK_URL`, which accepts Slack, Discord, Google Chat, Mattermost, or any receiver that reads JSON (`text`, `content`, `event`, `results`). Every run is also logged as a structured `monitor_run` event in Workers Observability, and alerts as `monitor_alert`.

`GET /status` on the monitor returns the last run as JSON (HTTP 503 while failing), which also makes the monitor itself usable as a target for an external uptime service.

## Deploy

```sh
# 1. Point TARGET_URL in monitor/wrangler.jsonc at your deployment.
# 2. Deploy (a KV namespace for state is provisioned automatically).
npm run monitor:deploy

# 3. Optional secrets
npx wrangler secret put ALERT_WEBHOOK_URL -c monitor/wrangler.jsonc
npx wrangler secret put CF_ACCOUNT_ID     -c monitor/wrangler.jsonc   # with CF_API_TOKEN, enables error-rate checks
npx wrangler secret put CF_API_TOKEN      -c monitor/wrangler.jsonc   # token with "Account Analytics: Read" only
npx wrangler secret put MONITOR_TOKEN     -c monitor/wrangler.jsonc   # enables POST /run with a bearer token
```

To try it locally, run `npm run monitor:dev` and open `http://localhost:8787/cdn-cgi/handler/scheduled`.
