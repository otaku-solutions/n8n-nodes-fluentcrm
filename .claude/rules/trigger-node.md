---
paths: ["nodes/FluentcrmTrigger/**", "test/**/*trigger*"]
---
# Trigger node

- Two modes in one trigger node: polling (works on free FluentCRM) and webhook (receives posts from a FluentCRM Pro "Outgoing Webhook" automation action). FluentCRM has no API to subscribe to events, so the webhook mode cannot register itself; the node shows the setup steps instead (research §4).
- Polling keeps its cursor in `this.getWorkflowStaticData('node')` (last seen ID or timestamp). The first run sets the cursor and emits nothing, unless the user turns on an option to emit existing records. Never emit the same record twice.
- Manual test runs (`this.getMode() === 'manual'`) return one recent record so the user sees the output shape, without moving the cursor.
- Webhook mode checks the credential's optional Webhook Secret against an `X-N8n-Webhook-Secret` header (timing-safe) and answers 401 before emitting anything when it is missing or wrong. The 'Send Data to External Server' step (`http_send_data`) stores custom headers as `header_type: with_headers` + `header_data: [{data_key, data_value}]` (Pro lab, 3.3.5, 2026-12-18). The lifecycle methods register nothing and return true; the webhook only listens for POST.
- No `usableAsTool` on the trigger.
