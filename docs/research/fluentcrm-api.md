# FluentCRM REST API: research for `n8n-nodes-fluentcrm`

Researched 2026-10-08. No node code is in this report.

## 0. Sources and how they were used

| Tag | Source | Notes |
|---|---|---|
| [DOCS] | https://developers.fluentcrm.com/rest-api/ (index), plus one page per operation at `https://developers.fluentcrm.com/rest-api/operations/<module>/<slug>.html` | Current official reference. It says it is "generated from the plugin's own route table and verified against live responses". All 365 linked pages were downloaded and parsed: 361 operation pages, plus auth, the index and the extending pages. The docs source repo is `github.com/FluentCRM/fluent-crm-developers-docs`. |
| [AUTH] | https://developers.fluentcrm.com/rest-api/authentication.html | Auth, permissions and troubleshooting. |
| [OLD] | https://rest-api.fluentcrm.com/ | Old Slate docs. The page itself says: "This API documentation is no longer maintained. Please visit the new documentation at developers.fluentcrm.com/rest-api". Use it for history only. |
| [SRC] | FluentCRM **3.2.5** free plugin, `https://downloads.wordpress.org/plugin/fluent-crm.latest-stable.zip` (version confirmed by the `api.wordpress.org/plugins/info/1.0/fluent-crm.json` "version":"3.2.5" and the `fluent-crm.php` header). Paths below are relative to the plugin root. | Ground truth for the free routes, in `app/Http/Routes/api.php`. |
| [PROSRC] | Third-party GitHub copy `kingfunnel/fluentcampaign-pro`, **v2.3.1, last commit 2022-03-11** | Old and unofficial. It was used for exactly one fact: the outgoing-webhook action key. That fact is backed up by the current [DOCS] `send-test-webhook` body schema. |
| [VAULT] | The maintainer's private notes on FluentCRM (a developer reference, MCP coverage notes, a custom-field note). | Leads only. Each one was checked again against [DOCS] and [SRC]. |
| [WP] | https://developer.wordpress.org/rest-api/key-concepts/ | WordPress core: the `rest_route` fallback. |

In this repo the machine-extracted list of all 361 operations is `docs/research/fluentcrm-operations.json`. The extracted free plugin and raw doc pages used during research were not kept.

---

## 1. Authentication and connection

### 1.1 Base URL
- `https://{site}/wp-json/fluent-crm/v2`. [DOCS index], [AUTH]
- The namespace can be changed. `config/app.php` contains `'rest_namespace' => defined('FLUENTCRM_REST_NAMESPACE') ? FLUENTCRM_REST_NAMESPACE : 'fluent-crm'` and `'rest_version' => 'v2'`. [SRC `config/app.php`] **Node implication:** add an optional "REST namespace" credential field, default `fluent-crm`.
- **Plain permalinks:** if `/wp-json/` returns 404, WordPress accepts the route as a query parameter: "If you are using non-pretty permalinks, you should pass the REST API route as a query string parameter". So the call becomes `https://{site}/?rest_route=/fluent-crm/v2/subscribers`. [WP] **Node implication:** add a credential toggle "Use ?rest_route= (plain permalinks)". The request builder must then append the route and the other query params with `&` and not `?`. That rules out a static `baseURL` for this mode, so the request needs a small programmatic `requestDefaults` or `preSend` hook. The docs' 404 troubleshooting also says "Check your WordPress permalink structure". [AUTH]

### 1.2 Credentials
- WordPress **Application Passwords** over HTTP **Basic** auth: `Authorization: Basic base64(username:app_password)`. [AUTH]
- The username is the **WP login, not the email**. Spaces in the app password are cosmetic: "WordPress strips every non-alphanumeric character before comparing". [AUTH]
- FluentCRM no longer has its own "Settings → REST API" key screen. Passwords are created on the WP user profile, and passwords created the old way keep working. [AUTH] The API can still create them: `POST /setting/rest-keys` with `{api_name, api_user_id}` needs `manage_options` and returns the password once. [DOCS settings/create-rest-key]
- Cookie + `X-WP-Nonce` auth exists, but it only works inside a WP admin session. It does not apply to n8n. [AUTH]
- **HTTPS:** "WordPress only offers [Application Passwords] over HTTPS, or when the site is set to the local environment type." [AUTH]
- **Missing Authorization header:** some Apache CGI/FastCGI setups strip the header, and the request then looks anonymous (401). The fix is `SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1` in `.htaccess`. [AUTH] Put this in the credential's help text.
- **Credential test:** `GET /reports/ping` returns `{message}`. It needs `fcrm_view_dashboard`, the lowest-privilege option. [DOCS reports/ping-report] The docs also suggest `GET /reports/options`. [AUTH] Avoid `/setting/test`, which needs `fcrm_manage_settings`. [DOCS settings/test-get-request]
- **Method override:** "The admin app sends PUT, PATCH, and DELETE as POST with an X-HTTP-Method-Override header. Direct API clients can use the real verbs." [DOCS index] This is a useful fallback for hosts or WAFs that block PUT and DELETE. A credential option could switch it on.

### 1.3 Permissions (capabilities)
Capabilities are scoped per module. [DOCS index], [AUTH]

| Capability | Grants |
|---|---|
| `fcrm_read_contacts` / `fcrm_manage_contacts` | Read / write contacts |
| `fcrm_manage_contacts_delete` | Delete contacts |
| `fcrm_manage_contacts_export` | Export |
| `fcrm_manage_contact_cats` / `_delete` | Tags, lists, companies, segments |
| `fcrm_read_emails` / `fcrm_manage_emails` | Campaigns, emails |
| `fcrm_manage_email_delete` | Delete emails |
| `fcrm_manage_email_templates` | Templates |
| `fcrm_read_funnels` / `fcrm_write_funnels` / `fcrm_delete_funnels` | Automations |
| `fcrm_manage_forms` | Form integrations |
| `fcrm_view_dashboard` | Reports |
| `fcrm_manage_settings` | Settings (the highest level) |

- Some routes need **core WP capabilities** instead: `install_plugins`, `manage_options` (for example `POST /funnels/{id}/export` and `/setting/rest-keys`), and `list_users` (`/users`, `/import/users`). [DOCS index + per-page]
- Write permissions require the matching read permission, and FluentCRM enforces this. [AUTH]
- **Free vs Pro:** granting scoped capabilities ("CRM Managers") is Pro. "On the free plugin there is no way to grant partial CRM permissions, so API access has to go through a user who can already manage FluentCRM — normally an Administrator." [AUTH]
- Many pages list "X or Y — which one applies depends on the action being performed". The policy picks read or write per HTTP method. [DOCS, e.g. contacts/list-contacts]
- 401 means not authenticated. 403 means authenticated but missing the capability. [AUTH]

---

## 2. API shape (applies to all endpoints)

### 2.1 Size of the surface
- **361 operations in 33 modules.** The index headline says "369 endpoints across 33 modules", but its own module table adds up to 361, and 361 operation pages exist. So 361 is correct and the headline is stale. [DOCS index; count verified locally]
- **Free 3.2.5 source registers 269 routes, and every one is documented.** That is 267 exact matches, plus the 2 bounce-handler routes, which are registered as `any` and documented as POST. The other **92 documented routes are not in the free source**, so they come from FluentCampaign Pro. Those modules: sequences, recurring-campaigns, campaigns-pro, dynamic-segments, commerce-reports, smart-links, all 11 export routes, messaging, whatsapp, pro-settings, and one report, `GET /reports/top-campaigns`. [SRC diff vs DOCS] The Free/Pro column in §3 comes from this diff and not from labels in the docs. **The Pro routes could not be checked against current Pro source, because the Pro plugin is paid.**
- **Undocumented free routes** are registered outside `api.php` by `app/Hooks/Handlers/FluentBlockEditorHandler.php`: `fluent-crm/v1/editor-autosave`, `/editor/cart-products`, `/editor-patterns[/{id}]` and `/editor-pattern-categories`. These are internal to the block editor, and the node should skip them. [SRC]

### 2.2 Response envelope and pagination
- Lists come back wrapped in a key named for the resource, holding a Laravel-style **LengthAwarePaginator**: `{ "subscribers": { total, per_page, current_page, last_page, from, to, next_page_url, prev_page_url, data:[...] } }`. [DOCS index "Response Format"]
- Pagination uses **`page` and `per_page`**. The default `per_page` is 15 (`app/Models/Model.php::getPerPage()` returns `isset($_REQUEST['per_page']) ? intval(...) : 15`). There is **no server-side maximum in the base model**. [SRC]
  - **Gotcha:** `per_page` is read from `$_REQUEST`, which holds the query string and form-encoded body but **not a JSON body**. Always send `page` and `per_page` as query parameters. [SRC `app/Models/Model.php:25-28`]
- **Not every collection paginates.** Option and picker endpoints return plain `limit`-capped arrays, and some counts are **strings** because they come straight from SQL aggregates (e.g. `GET /reports/contacts-by-lists`: "contact_count is returned as a string"). [DOCS index; reports/get-contacts-by-lists]
- Some list responses are **not** wrapped in a resource key. Example: `GET /sequences/{id}/subscribers` returns a bare paginator `{total, per_page, ..., data, links}`. `GET /email-patterns` returns `{patterns:{data,total}}`. `GET /forms` returns `{installed, forms:{data,page,per_page,total,last_page}}`. `GET /messaging/threads` returns `{conversations:[], total, per_page, current_page, has_more}`. [DOCS per page] **Node implication:** each list operation needs its own "rootProperty" or data path. No single generic paginator config covers them all.
- **Conditional keys:** extra data appears only when requested with `with[]` or a flag. Examples: `GET /funnels` returns `triggers` only with `with[]=triggers`. `GET /tags` returns `all_tags` only when `all_tags` is sent. [DOCS index]
- Arrays in query strings use PHP bracket syntax: `tags[]=1&tags[]=2`, `with[]=stats`, `statuses[]=subscribed`. [DOCS, e.g. contacts/list-contacts]

### 2.3 Filtering, search and sorting
- `search` is the free-text parameter on most list endpoints. Campaigns use `searchBy`. [DOCS]
- Sort parameter names **differ by module**:
  - `sort_by` + `sort_type` (ASC|DESC): contacts, campaigns, funnels, sequence subscribers, url-metrics.
  - `sort_by` + `sort_order`: tags, lists, companies.
  - `orderBy` + `order`: templates, sequences, recurring campaigns, smart links (smart links also accept `ascending|descending`).
  [DOCS per page]
- Contacts have two filter modes. [DOCS contacts/list-contacts], [SRC `SubscriberController::index`]
  - `filter_type=simple`: `tags[]`, `lists[]`, `statuses[]`, `sms_statuses[]`, `company_ids[]`.
  - `filter_type=advanced`: `advanced_filters`, a JSON-encoded string of filter groups, parsed with `Helper::parseArrayOrJson`.
  - `custom_fields=true` adds custom values to each row.
- Bulk endpoints: §3 marks every `do-bulk-action`, `/bulk` and `bulk-*` endpoint. The contact `do-bulk-action` with `is_all=yes` processes **400 contacts per call** (filter `fluent_crm/contact_bulk_action_limit`). It returns `last_contact_id` and `is_completed`, and the caller loops until `is_completed`. [SRC `SubscriberController.php:1366`], [DOCS contacts/bulk-action-contacts]
- Imports run in batches. CSV import does "100 per request" and the caller loops on `importing_page` while `has_more`. WP-user import loops on `page`. [DOCS import/*]

### 2.4 Errors
- Status codes: 200, 400, 401, 403, 404, 422 ("Validation failed — the message names the offending field"). [DOCS index]
- Shapes in the framework [SRC `vendor/wpfluent/framework/src/WPFluent/Http/Route.php:907-931`, `Response.php:113-118`]:
  - Validation (`ValidationException`) returns **422** with body `{ "<field>": { "<rule>": "<message>" } }`. The body is `$e->errors()`.
  - `ModelNotFoundException` returns **404** `{message}`.
  - Controller `sendError($data, $code=422)` forces any code below 400 to 422. So "not found" is often **422**, not 404. Example: `GET /subscribers/{id}` returns `sendError(['message'=>'Subscriber not found'])`, which is a 422. [SRC `SubscriberController::show`] The docs list 404 for that endpoint, which is a **doc-vs-source mismatch**.
  - Permission failures come back from WordPress core's REST layer. The standard WP error body is `{code, message, data:{status}}`. **UNVERIFIED** against a live FluentCRM 403 body.
- **Failures can arrive inside a 200:** the bounce handler returns `{"status": false}`, and `POST /setting/db-index-health/repair` returns 200 with `pending: true`. [DOCS index] **Node implication:** a generic error parser must handle both `{message}` and the field→rule→message map. For known endpoints, check the body even on a 200.

### 2.5 Rate limits and timeouts
- **No FluentCRM route opts into rate limiting.** The framework has `Route::rateLimit()` and `rateLimitPerMinute()`, but `api.php` never calls them. [SRC `Route.php:687-715`; grep of `app/` found no route-level use] Real limits come from the host, PHP `max_execution_time`, and any WAF or security plugin. **UNVERIFIED** for any particular host.
- Long work is designed around **client-driven paging**: the contact export page endpoint ("keeps a six-figure export from timing out in a single request" [DOCS export/export-contacts-page]), the import loops, the 400-per-call bulk actions, and `GET /campaigns/{id}/processing-stat`, which "processes a chunk of emails on each call". [DOCS campaigns/get-campaign-processing-stat] **Node implication:** treat these as loops in the node, or expose them as single steps and let the workflow loop. Never assume one call finishes the job.
- Some endpoints call external services: AI test ("15-second timeout"), built-in templates (cached 24h), and docs (cached 1 week). [DOCS]


---

## 3. Full endpoint inventory (361 operations)

Paths are relative to `/wp-json/fluent-crm/v2`. The method, path, purpose, parameters, body, response and capability columns are machine-extracted from each [DOCS] operation page (`https://developers.fluentcrm.com/rest-api/operations/<module>/<slug>.html`). `*` marks a required parameter. **Tier**: `Free` means the route is registered in [SRC] `app/Http/Routes/api.php` (3.2.5). `Pro` means it is documented but not in the free source, so FluentCampaign Pro registers it. Body and response columns list only the top-level keys. Nested `{...}` lists the keys one level down. Values ending in `...` were cut short; the full shapes are in `docs/research/fluentcrm-operations.json`.

Notes on module names:
- "contacts" is served at `/subscribers`.
- "funnels" are automations.
- "settings" is served at `/setting`, singular.
- "pro-settings" is served at `/campaign-pro-settings`.
- The contact export lives at `/subscribers-export`. The other exports are at `/exports/*`.

#### contacts (32)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| DELETE | `/subscribers` | Delete Contacts |  | {subscribers:[]} | {message} | fcrm_manage_contacts_delete | Free |
| GET | `/subscribers` | List Contacts | filter_type[simple\|advanced]=simple, search, sort_by=id, sort_type[ASC\|DESC]=DESC, has_commerce, custom_fields[true\|false], tags[], statuses[], sms_statuses[], lists[], company_ids[], advanced_filters, per_page=15, page |  | {subscribers:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, custom} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers` | Create Contact |  | {email, status, first_name, last_name, prefix, contact_type, address_line_1, address_line_2, postal_code, city, state, country, phone, timezone, date_of_birth, source, tags:[], lists:[], double_opt... | {message, contact:{id,user_id,hash,contact_owner,company_id,prefix,first_name,last_name,full_name,email,status,contact_type,address_line_1,address_line_2,pos... | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/bulk-add-update` | Bulk Add/Update Contacts |  | {contacts:[{email,first_name,last_name,prefix,status,contact_type,address_line_1,address_line_2,postal_code,city,state,country,phone,timezone,date_of_birth,source,tags,lists}], double_optin, force_... | {message, created:[{id,email,status}], updated:[{id,email,status}], invalids:[{}]} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/do-bulk-action` | Bulk Action Contacts |  | {action_name, subscriber_ids:[], is_all, contact_query:{filter_type,search,tags,statuses,lists,company_ids,advanced_filters}, last_id, action_options:[], new_status, custom_field:{key,value,operati... | {message, completed_contacts, last_contact_id, is_completed} | fcrm_manage_contacts | Free |
| GET | `/subscribers/prev-next-ids` | Get Contact Prev/Next IDs | current_id*, filter_type*, sort_type[ASC\|DESC]=DESC, search, tags[], statuses[], lists[], advanced_filters |  | {navigation:{next,prev}, has_next, has_prev} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/search-contacts` | Search Contacts | search, limit=20, load_default[true\|false\|1\|0\|yes], values[], offset=0 |  | {contacts:{additionalProperties}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| PUT | `/subscribers/subscribers-property` | Update Contacts Property |  | {property, value, subscribers:[]} | {message} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/sync-segments` | Sync Contact Segments |  | {subscribers:[], type, attach:[], detach:[], find_by} | {message, subscribers:[{id,user_id,hash,contact_owner,company_id,prefix,first_name,last_name,full_name,email,status,contact_type,address_line_1,address_line_... | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/track-event` | Track Contact Event |  | {event_key, title, value, subscriber_id, email, provider, repeatable} | {message, id} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| DELETE | `/subscribers/{id}` | Delete Contact | path:id* |  | {message} | fcrm_manage_contacts_delete | Free |
| GET | `/subscribers/{id}` | Get Contact | path:id*, get_by_email, with[] |  | {subscriber:{id,user_id,hash,contact_owner,company_id,prefix,first_name,last_name,full_name,email,status,contact_type,address_line_1,address_line_2,postal_co... | fcrm_read_contacts or fcrm_manage_contacts | Free |
| PUT | `/subscribers/{id}` | Update Contact | path:id* | {subscriber:{email,first_name,last_name,prefix,status,contact_type,address_line_1,address_line_2,postal_code,city,state,country,phone,timezone,date_of_birth,source,custom_values,attach_tags,detach_... | {message, contact:{id,user_id,hash,contact_owner,company_id,prefix,first_name,last_name,full_name,email,status,contact_type,address_line_1,address_line_2,pos... | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/dynamic-item-view` | Get Contact Dynamic Item View | path:id*, provider*, params |  | {data_view:{type,title,content_html,footer_content}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| DELETE | `/subscribers/{id}/emails` | Delete Contact Emails | path:id* | {email_ids:[]} | {message} | fcrm_manage_email_delete | Free |
| GET | `/subscribers/{id}/emails` | Get Contact Emails | path:id*, filter[open\|click\|unopened], tab[crm\|fluentsmtp]=crm, per_page=15, page |  | {emails:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/{id}/emails/send` | Send Contact Custom Email | path:id* | {campaign:{title,email_subject,email_pre_header,email_body,settings,design_template}} | {message} | fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/emails/template-mock` | Get Contact Template Mock | path:id* |  | {email_mock:{title,email_subject,email_pre_header,email_body,settings,design_template}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/external_view` | Get Contact External View | path:id*, section_provider* |  | {heading, content_html} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/{id}/external_view` | Save Contact External View | path:id* | {section_provider, data:{additionalProperties}} | {additionalProperties} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/form-submissions` | Get Contact Form Submissions | path:id*, provider* |  | {submissions:{data,total}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/info-widgets` | Get Contact Info Widgets | path:id*, by_widget |  | {widgets:{top_widgets,other_widgets,widgets_count}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/notes` | Get Contact Notes | path:id*, search, per_page=15, page, include_id |  | {notes:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, fields:{fields}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/{id}/notes` | Create Contact Note | path:id* | {note:{title,description,type,created_at}} | {note:{id,subscriber_id,title,description,type,created_at,updated_at,added_by}, message} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/{id}/notes/bulk-delete` | Bulk Delete Contact Notes | path:id* | {note_ids:[]} | {message} | fcrm_manage_contacts_delete | Free |
| DELETE | `/subscribers/{id}/notes/{note_id}` | Delete Contact Note | path:id*, path:note_id* |  | {message} | fcrm_manage_contacts_delete | Free |
| PUT | `/subscribers/{id}/notes/{note_id}` | Update Contact Note | path:id*, path:note_id* | {note:{title,description,type,created_at}} | {note:{id,subscriber_id,title,description,type,created_at,updated_at,added_by}, message} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/purchase-history` | Get Contact Purchase History | path:id*, provider* |  | {orders:{orders,total}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| POST | `/subscribers/{id}/send-double-optin` | Send Contact Double Opt-in | path:id* |  | {message} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/support-tickets` | Get Contact Support Tickets | path:id*, provider* |  | {tickets:{data,total,columns_config}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/tracking-events` | Get Contact Tracking Events | path:id*, per_page=15, page |  | {events:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_contacts or fcrm_manage_contacts | Free |
| GET | `/subscribers/{id}/url-metrics` | Get Contact URL Metrics | path:id*, sort_by=id, sort_type[ASC\|DESC]=DESC, per_page=15, page |  | {urlMetrics:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_contacts or fcrm_manage_contacts | Free |

#### tags (7)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/tags` | List Tags | search, sort_by[id\|title\|slug\|created_at]=id, sort_order[ASC\|DESC]=DESC, per_page=15, page, exclude_counts, all_tags |  | {tags:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, all_tags:[{id,title,slug}]} | fcrm_manage_contact_cats | Free |
| POST | `/tags` | Create Tag |  | {title, slug, description} | {lists:{id,title,slug,description,created_at,updated_at}, item:{id,title,slug,description,created_at,updated_at}, message} | fcrm_manage_contact_cats | Free |
| POST | `/tags/bulk` | Bulk Create Tags |  | {tags:[{title,slug}], items:[{title,slug}]} | {message, ids:[]} | fcrm_manage_contact_cats | Free |
| POST | `/tags/do-bulk-action` | Bulk Action Tags |  | {tagIds:[]} | {message} | fcrm_manage_contact_cats_delete | Free |
| DELETE | `/tags/{id}` | Delete Tag | path:id* |  | {message} | fcrm_manage_contact_cats_delete | Free |
| GET | `/tags/{id}` | Get Tag | path:id* |  | {tag:{id,title,slug,description,created_at,updated_at}} | fcrm_manage_contact_cats | Free |
| PUT | `/tags/{id}` | Update Tag | path:id* | {title, slug, description, update_by} | {lists, message} | fcrm_manage_contact_cats | Free |

#### lists (7)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/lists` | List Lists | search, sort_by[id\|title\|slug\|created_at]=id, sort_order[ASC\|DESC]=DESC, per_page=15, page, exclude_counts, all_lists, with[] |  | {lists:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, pagination:{total}, all_lists:[{id,title,slug}]} | fcrm_manage_contact_cats | Free |
| POST | `/lists` | Create List |  | {title, slug, description} | {lists:{id,title,slug,description,is_public,created_at,updated_at}, item:{id,title,slug,description,is_public,created_at,updated_at}, message} | fcrm_manage_contact_cats | Free |
| POST | `/lists/bulk` | Bulk Create Lists |  | {lists:[{title,slug}], items:[{title,slug}]} | {message, ids:[]} | fcrm_manage_contact_cats | Free |
| POST | `/lists/do-bulk-action` | Bulk Action Lists |  | {listIds:[]} | {message} | fcrm_manage_contact_cats_delete | Free |
| DELETE | `/lists/{id}` | Delete List | path:id* |  | {message} | fcrm_manage_contact_cats_delete | Free |
| GET | `/lists/{id}` | Get List | path:id* |  | {id, title, slug, description, is_public, created_at, updated_at} | fcrm_manage_contact_cats | Free |
| PUT | `/lists/{id}` | Update List | path:id* | {title, slug, description, update_by} | {lists, message} | fcrm_manage_contact_cats | Free |

#### companies (21)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/companies` | List Companies | search, sort_by=id, sort_order[ASC\|DESC]=DESC, inline_filters[company_categories][], inline_filters[company_types][], per_page=15, page, inline_filters |  | {companies:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_manage_contact_cats | Free |
| POST | `/companies` | Create Company |  | {name, description, email, phone, address_line_1, address_line_2, city, state, postal_code, country, type, industry, logo, website, linkedin_url, facebook_url, twitter_url, owner_user_id, employees... | {message, company:{id,name,description,email,phone,address_line_1,address_line_2,city,state,postal_code,country,type,industry,logo,website,linkedin_url,faceb... | fcrm_manage_contact_cats | Free |
| POST | `/companies/attach-subscribers` | Attach Subscribers to Companies |  | {subscriber_ids:[], company_ids:[]} | {message, companies:[{id,name,description,email,phone,address_line_1,address_line_2,city,state,postal_code,country,type,industry,logo,website,linkedin_url,fa... | fcrm_manage_contact_cats | Free |
| PUT | `/companies/companies-property` | Update Companies Property |  | {property, value, companies} | {message, updated_logo} | fcrm_manage_contact_cats | Free |
| POST | `/companies/csv-import` | Import Companies from CSV |  | {map:[{csv,table}], file, update, create_owner, delimiter, importing_page} | {total, completed, total_page, skipped, has_more, last_page, offset} | fcrm_manage_contact_cats | Free |
| GET | `/companies/custom-fields` | Get Company Custom Fields | with[] |  | {fields:[{key,label,type,options,settings}]} | fcrm_manage_contact_cats | Free |
| PUT | `/companies/custom-fields` | Save Company Custom Fields |  | {fields:[{key,label,type,options,settings}]} | {fields:[{key,label,type,options,settings}], message} | fcrm_manage_contact_cats | Free |
| PUT | `/companies/custom-fields/update_group_name` | Rename Company Custom Field Group |  | {old_name, new_name} | {fields:[{slug,label,type,group}], message} | fcrm_manage_contact_cats | Free |
| POST | `/companies/detach-subscribers` | Detach Subscribers from Companies |  | {subscriber_ids:[], company_ids:[]} | {message} | fcrm_manage_contact_cats | Free |
| POST | `/companies/do-bulk-action` | Bulk Action on Companies |  | {action_name, company_ids:[], new_status, search, last_id, company_query:{inline_filters}} | {message, last_company_id, completed_companies, is_completed} | fcrm_manage_contact_cats_delete or fcrm_manage_contact_cats | Free |
| GET | `/companies/search` | Search Companies | search, subscriber_id, values[] |  | {results:[{id,name,email,logo,phone,website}], has_more} | fcrm_manage_contact_cats | Free |
| GET | `/companies/search-unattached-contacts` | Search Unattached Contacts | company_id*, search, limit=20 |  | {results:[{id,first_name,last_name,full_name,email,status,photo}]} | fcrm_manage_contact_cats | Free |
| DELETE | `/companies/{id}` | Delete Company | path:id* |  | {message} | fcrm_manage_contact_cats_delete | Free |
| GET | `/companies/{id}` | Get Company | path:id*, find_by[id\|name\|email\|phone]=id, find_by_value |  | {company:{id,name,description,email,phone,address_line_1,address_line_2,city,state,postal_code,country,type,industry,logo,website,linkedin_url,facebook_url,t... | fcrm_manage_contact_cats | Free |
| PUT | `/companies/{id}` | Update Company | path:id* | {name, description, email, phone, address_line_1, address_line_2, city, state, postal_code, country, type, industry, logo, website, linkedin_url, facebook_url, twitter_url, owner_user_id, employees... | {message, company:{id,name,description,email,phone,address_line_1,address_line_2,city,state,postal_code,country,type,industry,logo,website,linkedin_url,faceb... | fcrm_manage_contact_cats | Free |
| GET | `/companies/{id}/custom_tab_view` | Get Company External View | path:id*, section_provider* |  | {heading, content_html} | fcrm_manage_contact_cats | Free |
| GET | `/companies/{id}/notes` | Get Company Notes | path:id*, search, per_page=15, page, include_id |  | {notes:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, fields:{fields}} | fcrm_manage_contact_cats | Free |
| POST | `/companies/{id}/notes` | Create Company Note | path:id* | {note:{title,description,type,created_at}} | {note:{id,subscriber_id,title,description,type,created_at,updated_at,added_by}, message} | fcrm_manage_contact_cats | Free |
| POST | `/companies/{id}/notes/bulk-delete` | Bulk Delete Company Notes | path:id* | {note_ids:[]} | {message} | fcrm_manage_contact_cats_delete | Free |
| DELETE | `/companies/{id}/notes/{note_id}` | Delete Company Note | path:id*, path:note_id* |  | {message} | fcrm_manage_contact_cats_delete | Free |
| PUT | `/companies/{id}/notes/{note_id}` | Update Company Note | path:id*, path:note_id* | {note:{title,description,type,created_at}} | {note:{id,subscriber_id,title,description,type,created_at,updated_at,added_by}, message} | fcrm_manage_contact_cats | Free |

#### custom-fields (3)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/custom-fields/contacts` | Get Contact Custom Fields | with[] |  | {fields:[{label,slug,type,group,options}], field_types:{additionalProperties}, field_groups:[{slug,title}]} | fcrm_manage_settings | Free |
| PUT | `/custom-fields/contacts` | Save Contact Custom Fields |  | {fields:[{label,slug,type,group,options}]} | {fields:[{label,slug,type,group,options}], message} | fcrm_manage_settings | Free |
| PUT | `/custom-fields/contacts/update_group_name` | Update Custom Field Group Name |  | {old_name, new_name} | {fields:[{label,slug,type,group,options}], message} | fcrm_manage_settings | Free |

#### labels (4)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/labels` | List Labels |  |  | {labels:[{id,parent_id,slug,title,description,position,settings,created_at,updated_at}]} | any FluentCRM permission | Free |
| POST | `/labels` | Create Label |  | {label:{slug,title,color}} | {label:{id,parent_id,slug,title,description,position,settings,created_at,updated_at}, message} | fcrm_manage_emails | Free |
| DELETE | `/labels/{id}` | Delete Label | path:id* |  | {message} | fcrm_manage_email_delete | Free |
| PUT | `/labels/{id}` | Update Label | path:id* | {label:{slug,title,color}} | {label:{id,parent_id,slug,title,description,position,settings,created_at,updated_at}, message} | fcrm_manage_emails | Free |

#### campaigns (32)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/campaigns` | List Campaigns | searchBy, statuses[], sort_by=created_at, sort_type[ASC\|DESC]=DESC, with[], labels[], per_page=15, page |  | {campaigns:{total,per_page,current_page,last_page,data}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns` | Create Campaign |  | {title, design_template} | {id, title, slug, status, template_id, email_subject, email_pre_header, email_body, settings:{}, created_at, updated_at, template:{}, subjects:[{}]} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/do-bulk-action` | Bulk Action Campaigns |  | {action_name, campaign_ids:[], select_all, labels:[]} | {message} | fcrm_manage_email_delete | Free |
| POST | `/campaigns/email-preview-html` | Preview Campaign Email HTML |  | {campaign_id, campaign:{email_body,email_pre_header,design_template,settings,post_content,post_excerpt}, contact_id, disable_subscriber} | {preview_html} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/emails/{email_id}/preview` | Preview Campaign Email | path:email_id* |  | {info:{id,campaign_id,subscriber_id,email_subject,email_pre_header,email_body,status,is_open,click_counter,scheduled_at,created_at,updated_at}, email:{email_... | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/estimated-contacts` | Estimate Campaign Contacts |  | {sending_filter, subscribers:{lists,tags}, excludedSubscribers:{lists,tags}, dynamic_segment:{slug,id}, advanced_filters:[{}]} | {count, execution_time} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/send-test-email` | Send Campaign Test Email |  | {test_campaign, campaign_id, campaign:{email_subject,email_pre_header,email_body,design_template,settings}, email} | {message, result:{}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/update-single-campaign` | Update Single Campaign (Simulate) |  | {campaign_id, title, slug, template_id, email_subject, email_pre_header, email_body, utm_status, utm_source, utm_medium, utm_campaign, utm_term, utm_content, scheduled_at, design_template, settings... | {campaign:{id,title,slug,status,template_id,email_subject,email_pre_header,email_body,recipients_count,design_template,scheduled_at,settings,created_at,updat... | fcrm_read_emails or fcrm_manage_emails | Free |
| DELETE | `/campaigns/{id}` | Delete Campaign | path:id* |  | {success} | fcrm_manage_email_delete | Free |
| GET | `/campaigns/{id}` | Get Campaign | path:id*, with[], viewCampaign |  | {campaign:{id,title,slug,status,template_id,email_subject,email_pre_header,email_body,recipients_count,design_template,scheduled_at,settings,server_time,crea... | fcrm_read_emails or fcrm_manage_emails | Free |
| PUT | `/campaigns/{id}` | Update Campaign | path:id* | {title, slug, template_id, email_subject, email_pre_header, email_body, utm_status, utm_source, utm_medium, utm_campaign, utm_term, utm_content, scheduled_at, design_template, settings:{}, update_s... | {campaign:{id,title,status,email_subject,email_pre_header,email_body,design_template,settings,subjects,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/contacts-by-segment` | Get Campaign Contacts by Segment | path:id*, search, sort_by=id, sort_type[asc\|desc]=desc, per_page=15, page |  | {subscribers:{total,per_page,current_page,last_page,data}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/draft-recipients` | Draft Campaign Recipients | path:id* | {sending_filter, subscribers:{lists,tags}, excludedSubscribers:{lists,tags}, dynamic_segment:{slug,id}, advanced_filters:[{}]} | {message, count} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/duplicate` | Duplicate Campaign | path:id* |  | {campaign:{id,title,slug,status,email_subject,email_pre_header,email_body,design_template,settings,created_at,updated_at}, message} | fcrm_read_emails or fcrm_manage_emails | Free |
| DELETE | `/campaigns/{id}/emails` | Delete Campaign Emails | path:id* | {email_ids:[]} | {message, recipients_count} | fcrm_manage_email_delete | Free |
| GET | `/campaigns/{id}/emails` | Get Campaign Emails | path:id*, filter_type[click\|view\|unopened\|failed], search, with_campaign, per_page=15, page |  | {emails:{total,per_page,current_page,last_page,data}, failed_counts, campaign:{id,title,open_tracking_status,click_tracking_status}} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/estimated-recipients-count` | Get Campaign Recipients Count | path:id* |  | {estimated_count} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/link-report` | Get Campaign Link Report | path:id* |  | {links:[{url,total,unique}], click_status, open_status} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/overview_stats` | Get Campaign Overview Stats | path:id* |  | {sent_count, stat:[{status,total}], analytics:{open,click}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/pause` | Pause Campaign | path:id* |  | {message, campaign:{id,title,status,recipients_count,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/processing-stat` | Get Campaign Processing Stat | path:id* |  | {campaign:{id,status,recipients_count}, didRun, scheduling_method} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/resume` | Resume Campaign | path:id* |  | {message, campaign:{id,title,status,recipients_count,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/revenues` | Get Campaign Revenues | path:id*, per_page=10, page |  | {orders:[{id,title,status,date,total}], labels:{id,title,status,date,total}, total} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/revenues/resync` | Resync Campaign Revenues | path:id* | {auto} | {message, total} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/schedule` | Schedule Campaign | path:id* | {scheduled_at, sending_type} | {campaign:{id,title,status,scheduled_at,recipients_count,settings,created_at,updated_at}, message, current_timestamp} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/share-url` | Get Campaign Share URL | path:id* |  | {sharable_url} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/status` | Get Campaign Status | path:id*, request_counter |  | {current_timestamp, stat:[{status,total}], campaign:{id,title,status,recipients_count,scheduled_at,settings,sent_by,open_tracking_status,click_tracking_statu... | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/step` | Update Campaign Step | path:id* | {next_step} | {message} | fcrm_read_emails or fcrm_manage_emails | Free |
| PUT | `/campaigns/{id}/title` | Update Campaign Title | path:id* | {title, scheduled_at} | {message, campaign:{id,title,status,scheduled_at,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/campaigns/{id}/un-schedule` | Un-Schedule Campaign | path:id* |  | {message} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/campaigns/{id}/unsubscribers` | Get Campaign Unsubscribers | path:id*, per_page=15, page |  | {unsubscribes:{total,per_page,current_page,last_page,data}} | fcrm_read_emails or fcrm_manage_emails | Free |
| PUT | `/campaigns/{id}/update-labels` | Update Campaign Labels | path:id* | {action, label_ids:[]} | {message} | fcrm_read_emails or fcrm_manage_emails | Free |

#### campaigns-pro (7)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/campaigns-pro/posts` | Dynamic Posts | post_type=post, per_page, orderBy, order[ASC\|DESC], days, excerptLength=55, taxTypes, operator[OR\|AND]=OR |  | {posts:[{post_title,post_excerpt,comment_count,date,thumbnail,author_avatar,author}], post_types:[{value,label}]} | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/campaigns-pro/posts/taxonomies` | Dynamic Post Taxonomies |  |  | {taxonomies:{additionalProperties}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/campaigns-pro/products` | Dynamic Products | per_page, taxType |  | {products:[{name,price_html,product_link,short_description,image}], taxonomies:{additionalProperties}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/campaigns-pro/{id}/resend-emails` | Resend Campaign Emails | path:id* | {email_ids:[]} | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/campaigns-pro/{id}/resend-failed-emails` | Resend Failed Emails | path:id* |  | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/campaigns-pro/{id}/resend-unopened-emails` | Resend Unopened Emails | path:id* |  | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/campaigns-pro/{id}/tag-actions` | Campaign Tag Actions | path:id* | {action_type, tags:[], activity_type, processing_page, link_ids:[]} | {processed_page, processed_contacts, has_more, total_count, subscriber_ids:[]} | fcrm_read_emails or fcrm_manage_emails | Pro |

#### templates (12)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/templates` | List Templates | search, types[]=publish""draft, orderBy=ID, order[asc\|desc]=desc, per_page=15, page |  | {templates:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_emails | Free |
| POST | `/templates` | Create Template |  | {template_id, template:{post_title,post_content,post_excerpt,email_subject,edit_type,design_template,settings}} | {message, template_id} | fcrm_manage_email_templates | Free |
| GET | `/templates/all` | List All Templates |  |  | {templates:[{ID,post_title,post_content,post_excerpt,post_status,post_type,post_date,post_modified,design_template}], smartcodes:[{key,title,shortcodes}]} | fcrm_manage_email_templates | Free |
| POST | `/templates/built-in-template` | Fetch A Built-In Template |  | {file} | {message, template:{post_title,post_content,email_subject,design_template,_visual_builder_design}} | fcrm_manage_email_templates | Free |
| GET | `/templates/built-in-templates` | Get Built-In Templates |  |  | {templates:[{id,title,content,short_description,link,media_url,status,cover_image}]} | fcrm_manage_email_templates | Free |
| POST | `/templates/do-bulk-action` | Bulk Action Templates |  | {action_name, template_ids:[], select_all, status, search} | {message} | fcrm_manage_email_delete | Free |
| POST | `/templates/duplicate/{id}` | Duplicate Template | path:id* |  | {message, template_id} | fcrm_manage_email_templates | Free |
| POST | `/templates/set-global-style` | Set Global Style |  | {config:{additionalProperties}} | {message} | fcrm_manage_email_templates | Free |
| GET | `/templates/smartcodes` | Get Smart Codes |  |  | {smartcodes:[{key,title,shortcodes}]} | fcrm_manage_email_templates | Free |
| DELETE | `/templates/{id}` | Delete Template | path:id* |  | {message} | fcrm_manage_email_delete | Free |
| GET | `/templates/{id}` | Get Template | path:id* |  | {template:{post_title,post_content,post_excerpt,email_subject,edit_type,design_template,settings}} | fcrm_read_emails or fcrm_manage_emails | Free |
| PUT | `/templates/{id}` | Update Template | path:id* | {template:{post_title,post_content,post_excerpt,email_subject,edit_type,design_template,settings}} | {message, template_id} | fcrm_manage_email_templates | Free |

#### email-patterns (11)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/email-patterns` | List Email Patterns | search, page, per_page=15 |  | {patterns:{data,total}} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/email-patterns` | Create Email Pattern |  | {title, content, category, description, sync_status} | {message, pattern:{id,slug,title,content,category,description,sync_status,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| GET | `/email-patterns/categories` | List Pattern Categories |  |  | {categories:[]} | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/email-patterns/categories` | Create Pattern Category |  | {name} | {id, count, name, slug, parent} | fcrm_read_emails or fcrm_manage_emails | Free |
| DELETE | `/email-patterns/categories/{id}` | Delete Pattern Category | path:id* |  | {message} | fcrm_manage_email_delete | Free |
| POST | `/email-patterns/do-bulk-action` | Bulk Delete Email Patterns |  | {action_name, select_all, search, pattern_ids:[]} | {message} | fcrm_manage_email_delete | Free |
| GET | `/email-patterns/wp-format` | List Patterns In wp_block Format |  |  | [{id, date, date_gmt, modified, modified_gmt, slug, status, type, link, title:{raw}, content:{raw,protected}, meta:{}, wp_pattern_sync_status, wp_pattern_cat... | fcrm_read_emails or fcrm_manage_emails | Free |
| POST | `/email-patterns/wp-format` | Create Pattern From wp_block Payload |  | {title, content, meta:{wp_pattern_sync_status}, wp_pattern_category:[]} | {id, date, date_gmt, modified, modified_gmt, slug, status, type, link, title:{raw}, content:{raw,protected}, meta:{}, wp_pattern_sync_status, wp_pattern_cate... | fcrm_read_emails or fcrm_manage_emails | Free |
| DELETE | `/email-patterns/{id}` | Delete Email Pattern | path:id* |  | {message} | fcrm_manage_email_delete | Free |
| GET | `/email-patterns/{id}` | Single Email Pattern | path:id* |  | {pattern:{id,slug,title,content,category,description,sync_status,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |
| PUT | `/email-patterns/{id}` | Update Email Pattern | path:id* | {title, content, category, description, sync_status, meta:{wp_pattern_sync_status}, wp_pattern_category:[]} | {message, pattern:{id,slug,title,content,category,description,sync_status,created_at,updated_at}} | fcrm_read_emails or fcrm_manage_emails | Free |

#### sequences (19)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/sequences` | List Sequences | order[asc\|desc]=desc, orderBy=id, search, with[], per_page=15, page |  | {sequences:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences` | Create Sequence |  | {title} | {sequence:{id,title,slug,status,type,design_template,settings,created_by,created_at,updated_at,stats}, message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/do-bulk-action` | Bulk Action Sequences |  | {sequence_ids:[], select_all} | {message} | fcrm_manage_email_delete | Pro |
| POST | `/sequences/sequence-email-update-create` | Create or Update Sequence Email |  | {route_method, sequence_id, mail_id, email:{email_subject,email_pre_header,email_body,design_template,template_id,settings,utm_status,utm_source,utm_medium,utm_campaign,utm_term,utm_content,_visual... | {message, email:{id,parent_id,title,slug,type,status,design_template,template_id,email_subject,email_pre_header,email_body,delay,settings,utm_status,utm_sour... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/sequences/subscriber/{subscriber_id}/sequences` | Get Subscriber Sequences | path:subscriber_id*, per_page=15, page |  | {sequence_trackers:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| DELETE | `/sequences/{id}` | Delete Sequence | path:id* |  | {message} | fcrm_manage_email_delete | Pro |
| GET | `/sequences/{id}` | Get Sequence | path:id*, with[] |  | {sequence:{id,title,slug,status,type,design_template,settings,created_by,created_at,updated_at,stats}, sequence_emails:[{id,parent_id,title,slug,type,status,... | fcrm_read_emails or fcrm_manage_emails | Pro |
| PUT | `/sequences/{id}` | Update Sequence | path:id* | {title, settings:{mailer_settings}} | {sequence:{id,title,slug,status,type,design_template,settings,created_by,created_at,updated_at,stats}, message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/{id}/duplicate` | Duplicate Sequence | path:id* |  | {sequence:{id,title,slug,status,type,design_template,settings,created_by,created_at,updated_at,stats}, message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/{id}/email` | Create Sequence Email | path:id* | {email:{email_subject,email_pre_header,email_body,design_template,template_id,settings,utm_status,utm_source,utm_medium,utm_campaign,utm_term,utm_content,_visual_builder_design,title}} | {message, email:{id,parent_id,title,slug,type,status,design_template,template_id,email_subject,email_pre_header,email_body,delay,settings,utm_status,utm_sour... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/{id}/email/duplicate` | Duplicate Sequence Email | path:id* | {email_id} | {message, email:{id,parent_id,title,slug,type,status,design_template,template_id,email_subject,email_pre_header,email_body,delay,settings,utm_status,utm_sour... | fcrm_read_emails or fcrm_manage_emails | Pro |
| DELETE | `/sequences/{id}/email/{email_id}` | Delete Sequence Email | path:id*, path:email_id* |  | {message} | fcrm_manage_email_delete | Pro |
| GET | `/sequences/{id}/email/{email_id}` | Get Sequence Email | path:id*, path:email_id*, with[] |  | {sequence:{id,title,slug,status,type,design_template,settings,created_by,created_at,updated_at,stats}, email:{id,parent_id,title,slug,type,status,design_temp... | fcrm_read_emails or fcrm_manage_emails | Pro |
| PUT | `/sequences/{id}/email/{email_id}` | Update Sequence Email | path:id*, path:email_id* | {email:{email_subject,email_pre_header,email_body,design_template,template_id,settings,utm_status,utm_source,utm_medium,utm_campaign,utm_term,utm_content,_visual_builder_design,title}} | {message, email:{id,parent_id,title,slug,type,status,design_template,template_id,email_subject,email_pre_header,email_body,delay,settings,utm_status,utm_sour... | fcrm_read_emails or fcrm_manage_emails | Pro |
| PATCH | `/sequences/{id}/email/{email_id}/delay` | Update Sequence Email Delay | path:id*, path:email_id* | {delay, delay_unit} | {message, email:{id,parent_id,title,settings}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/{id}/reapply` | Reapply Sequence | path:id* |  | {result:{next_email,last_completed,calculations,update_result}, message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| DELETE | `/sequences/{id}/subscribers` | Remove Sequence Subscribers | path:id* | {tracker_ids:[], subscriber_ids:[]} | {message} | fcrm_manage_email_delete | Pro |
| GET | `/sequences/{id}/subscribers` | Get Sequence Subscribers | path:id*, per_page=15, page, search, status, sort_by[id\|created_at\|status]=id, sort_type[ASC\|DESC]=DESC |  | {total, per_page, current_page, last_page, next_page_url, prev_page_url, from, to, data:[{id,campaign_id,subscriber_id,last_sequence_id,next_sequence_id,stat... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/sequences/{id}/subscribers` | Add Sequence Subscribers | path:id* | {subscribers:{lists,tags}, excludedSubscribers:{lists,tags}, sending_filter, dynamic_segment:{}, advanced_filters:[{}], page} | {total, remaining, next_page, page_total, in_total} | fcrm_read_emails or fcrm_manage_emails | Pro |

#### recurring-campaigns (14)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/recurring-campaigns` | List Recurring Campaigns | search, order[asc\|desc]=desc, orderBy=id, labels[], per_page=15, page, statuses[] |  | {campaigns:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns` | Create Recurring Campaign |  | {campaign:{title,settings}} | {message, campaign_id} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns/delete-bulk` | Delete Bulk Recurring Campaigns |  | {campaign_ids:[]} | {message} | fcrm_manage_email_delete | Pro |
| POST | `/recurring-campaigns/do-bulk-action` | Bulk Action Recurring Campaigns |  | {action_name, campaign_ids:[], labels:[]} | {message} | fcrm_manage_emails or fcrm_manage_email_delete | Pro |
| POST | `/recurring-campaigns/update-campaign-data` | Update Recurring Campaign Email Data |  | {campaign_id, campaign:{title,email_subject,email_body,email_pre_header,template_id,utm_status,utm_source,utm_medium,utm_campaign,utm_term,utm_content,design_template,settings}} | {message, campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_medium,utm_cam... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/recurring-campaigns/{campaign_id}` | Get Recurring Campaign | path:campaign_id* |  | {campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_medium,utm_campaign,utm... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns/{campaign_id}/change-status` | Change Recurring Campaign Status | path:campaign_id* | {status} | {message, new_status, campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_me... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns/{campaign_id}/duplicate` | Duplicate Recurring Campaign | path:campaign_id* |  | {campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_medium,utm_campaign,utm... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/recurring-campaigns/{campaign_id}/emails` | Get Recurring Campaign Emails | path:campaign_id*, per_page=15, page |  | {emails:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, drafts:[{id,parent_id,title,slug,type,status,template_id,email_subj... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns/{campaign_id}/emails/update-email` | Update Recurring Campaign Email | path:campaign_id* | {step, email:{id,email_body,design_template,settings}} | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/recurring-campaigns/{campaign_id}/emails/{email_id}` | Get Recurring Campaign Email | path:campaign_id*, path:email_id* |  | {campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_medium,utm_campaign,utm... | fcrm_read_emails or fcrm_manage_emails | Pro |
| PUT | `/recurring-campaigns/{campaign_id}/emails/{email_id}` | Patch Recurring Campaign Email Status | path:campaign_id*, path:email_id* | {status} | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| PUT | `/recurring-campaigns/{campaign_id}/update-labels` | Update Recurring Campaign Labels | path:campaign_id* | {action, label_ids:[]} | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/recurring-campaigns/{campaign_id}/update-settings` | Update Recurring Campaign Settings | path:campaign_id* | {campaign:{title,settings}} | {message, campaign:{id,title,slug,status,type,template_id,email_subject,email_pre_header,email_body,recipients_count,utm_status,utm_source,utm_medium,utm_cam... | fcrm_read_emails or fcrm_manage_emails | Pro |

#### messaging (12)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/messaging/campaigns` | List Messaging Campaigns | searchBy, statuses, channel[sms\|whatsapp], labels, with[stats], sort_by=id, sort_type[ASC\|DESC]=DESC, page, per_page=15 |  | {campaigns:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/messaging/campaigns` | Create Messaging Campaign |  | {title, message_content, channel, sender_number, delay, scheduled_at, settings:{sending_filter,sending_type,is_transactional,subscribers,excludedSubscribers,dynamic_segment,advanced_filters,templat... | {campaign:{id,parent_id,type,title,slug,status,message_content,sender_number,recipients_count,sent_count,failed_count,delay,scheduled_at,settings,channel,cre... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/campaigns/{id}` | Get Messaging Campaign | path:id* |  | {campaign:{id,parent_id,type,title,slug,status,message_content,sender_number,recipients_count,sent_count,failed_count,delay,scheduled_at,settings,channel,cre... | fcrm_read_emails or fcrm_manage_emails | Pro |
| PUT | `/messaging/campaigns/{id}` | Update Messaging Campaign | path:id* | {title, message_content, settings:{sending_filter,sending_type,is_transactional,subscribers,excludedSubscribers,dynamic_segment,advanced_filters,template_id,template_variables,one_time_audience}, n... | {campaign:{id,parent_id,type,title,slug,status,message_content,sender_number,recipients_count,sent_count,failed_count,delay,scheduled_at,settings,channel,cre... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/messaging/campaigns/{id}/schedule` | Schedule Messaging Campaign | path:id* | {scheduled_at, sending_type} | {campaign:{id,parent_id,type,title,slug,status,message_content,sender_number,recipients_count,sent_count,failed_count,delay,scheduled_at,settings,channel,cre... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/campaigns/{id}/status` | Get Messaging Campaign Status | path:id* |  | {current_timestamp, stat:[{status,total}], campaign:{id,parent_id,type,title,slug,status,message_content,sender_number,recipients_count,sent_count,failed_cou... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/messages` | List Messaging Messages | channel[sms\|whatsapp], status, sms_type, search, page, per_page=10 |  | {sms:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}, statuses:[{value,label,count}]} | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/subscribers/{id}/logs` | Get Subscriber Message Logs | path:id*, channel[sms\|whatsapp]=sms, filter[all\|campaign\|automation\|incoming\|custom_sms]=all, order[asc\|desc]=asc, page, per_page=20 |  | {logs:{data,total,per_page,current_page,last_page}} | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/messaging/subscribers/{id}/send` | Send Subscriber SMS | path:id* | {message, from_number} | {message} | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/threads` | List Message Threads | channel[sms\|whatsapp], search, unread_only, before, page, per_page=25 |  | {conversations:[{id,channel,phone_number,profile_name,wa_id,status,unread_count,updated_at,session,subscriber,last_message}], total, per_page, current_page, ... | fcrm_read_emails or fcrm_manage_emails | Pro |
| GET | `/messaging/threads/{id}/messages` | List Thread Messages | path:id*, before, per_page=25 |  | {messages:[{id,thread_id,direction,message_type,content,template_name,media,status,error_message,created_at}], has_more, thread:{id,channel,phone_number,prof... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/messaging/threads/{id}/messages` | Send Thread Message | path:id* | {message_type, content, template_name, template_language, template_variables:{additionalProperties}} | {sent_message:{id,thread_id,direction,message_type,content,template_name,media,status,error_message,created_at}, message} | fcrm_read_emails or fcrm_manage_emails | Pro |

#### whatsapp (4)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/whatsapp/subscribers/{id}/messages` | Subscriber WhatsApp Messages | path:id*, page, per_page=20, order[asc\|desc]=asc, filter_type[sent\|received\|campaign\|custom\|read] |  | {messages:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}, stats:{total,sent,received,campaign,read}, session:{has_active_se... | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/whatsapp/subscribers/{id}/send` | Send Subscriber WhatsApp Message | path:id* | {message_type, message, template_name, template_language, template_variables:{additionalProperties}} | {message, wa_message:{id,thread_id,direction,content,message_content,message_type,template_name,ref_type,ref_id,status,provider_message_id,scheduled_at,sent_... | fcrm_manage_emails | Pro |
| GET | `/whatsapp/templates` | WhatsApp Templates | channel[whatsapp\|sms\|all]=whatsapp, status, approved_only, search, per_page=20, page |  | {templates:[{id,channel,provider,name,language,category,status,header_text,body_text,footer_text,buttons,variables,provider_template_id,rejection_reason,last... | fcrm_read_emails or fcrm_manage_email_templates | Pro |
| POST | `/whatsapp/templates` | Create WhatsApp Template |  | {channel, name, language, category, header_text, body_text, footer_text, buttons:[{type,text,url,phone_number}], variables:{additionalProperties}} | {message, template:{id,channel,provider,name,language,category,status,header_text,body_text,footer_text,buttons,variables,provider_template_id,rejection_reas... | fcrm_manage_email_templates | Pro |

#### funnels (33)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/funnels` | List Funnels | sort_by=id, sort_type[ASC\|DESC]=DESC, search, labels[], with[], per_page=15, page, tags[], lists[], statuses[] |  | {funnels:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}, triggers:{additionalProperties}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels` | Create Funnel |  | {funnel:{trigger_name,title,description}} | {funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels}, message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/all-activities` | Get All Funnel Activities | search, status[active\|completed\|cancelled\|pending\|waiting], per_page=15, page |  | {activities:{total,per_page,current_page,last_page,data}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/create-from-template` | Create Funnel from Template |  | {template:{content}} | {funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels}, message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/do-bulk-action` | Bulk Action Funnels |  | {action_name, funnel_ids:[], status} | {message} | fcrm_delete_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/funnel/save-email-action-fallback` | Save Email Action (Fallback) |  | {funnel_id, action_data:{campaign,mailer_settings}} | {type, reference_campaign, campaign:{}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/funnel/save-funnel-sequences` | Save Funnel Sequences (Fallback) |  | {funnel_id, sequences:[{action_name,title,type,settings,delay,parent_id,condition_type}], conditions:[{}], settings:{}, status} | {sequences:[{id,funnel_id,action_name,title,type,settings,conditions,sequence,delay,c_delay,status,parent_id,condition_type,children,created_by,created_at,up... | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/funnel/{id}/title` | Update Funnel Title | path:id* | {title} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/import` | Import Funnel |  | {funnel:{title,trigger_name,conditions,settings,labels}, sequences:[]} | {message, funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/remove-bulk-subscribers` | Remove Bulk Subscribers from Funnels |  | {funnel_subscriber_ids:[]} | {message} | fcrm_delete_funnels | Free |
| POST | `/funnels/send-test-webhook` | Send Test Webhook |  | {data:{remote_url,sending_method,request_format,body_data_type,body_data_values,header_type,header_data}} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/subscriber/{subscriber_id}/automations` | Get Subscriber Automations | path:subscriber_id*, per_page=15, page |  | {automations:{total,per_page,current_page,last_page,data}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/templates` | Get Funnel Templates |  |  | {templates:[{id,title,short_description,type,dependencies,content,link,media,status}], all:[{id,title,short_description,type,dependencies,content,link,media,... | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/triggers` | Get Funnel Triggers |  |  | {triggers:{additionalProperties}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| DELETE | `/funnels/{id}` | Delete Funnel | path:id* |  | {message} | fcrm_delete_funnels | Free |
| GET | `/funnels/{id}` | Get Funnel | path:id*, with[] |  | {funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels,trigger}, blocks:{additionalP... | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/{id}` | Update Funnel Property | path:id* | {status} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/{id}/change-trigger` | Change Funnel Trigger | path:id* | {trigger_name, title} | {message, funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/clone` | Clone Funnel | path:id* |  | {message, funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,subscribers_count,description,labels}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/{id}/email_reports` | Get Funnel Email Reports | path:id* |  | {email_sequences:[{id,funnel_id,action_name,title,sequence,settings,campaign}]} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/export` | Export Automation | path:id* | ? |  | manage_options | Free |
| GET | `/funnels/{id}/report` | Get Funnel Report | path:id* |  | {stats:{}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/sequences` | Save Funnel Sequences | path:id* | {sequences:[{action_name,title,type,settings,delay,parent_id,condition_type}], conditions:[{}], settings:{}, status} | {sequences:[{id,funnel_id,action_name,title,type,settings,conditions,sequence,delay,c_delay,status,parent_id,condition_type,children,created_by,created_at,up... | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/sequences/save-email-action` | Save Funnel Email Action | path:id* | {action_data:{campaign,mailer_settings}} | {type, reference_campaign, campaign:{}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/{id}/sticky-note` | Update Automation Sticky Note | path:id* | {content} | {message, sticky_note} | fcrm_read_funnels or fcrm_write_funnels | Free |
| DELETE | `/funnels/{id}/subscribers` | Delete Funnel Subscribers | path:id*, subscriber_ids[]* |  | {message} | fcrm_delete_funnels | Free |
| GET | `/funnels/{id}/subscribers` | Get Funnel Subscribers | path:id*, search, status[all\|active\|completed\|cancelled\|pending\|waiting], sequence_id, with[], per_page=15, page |  | {funnel_subscribers:{total,per_page,current_page,last_page,data}, funnel:{id,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at,s... | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/{id}/subscribers/{contact_id}` | Get Funnel Subscriber Reporting | path:id*, path:contact_id* |  | {funnel_subscriber:{id,funnel_id,subscriber_id,status,last_sequence_id,next_sequence_id,next_execution_time,created_at,updated_at,last_sequence,next_sequence... | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/subscribers/{subscriber_id}/advance` | Force Advance Funnel Subscriber | path:id*, path:subscriber_id* | {sequence_id} | {message, funnel_subscriber:{id,funnel_id,subscriber_id,status,last_sequence_id,next_sequence_id,next_execution_time,last_sequence,next_sequence_item}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/{id}/subscribers/{subscriber_id}/status` | Update Funnel Subscription Status | path:id*, path:subscriber_id* | {status} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/funnels/{id}/sync-new-steps` | Sync Funnel New Steps | path:id* |  | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/funnels/{id}/syncable-counts` | Get Funnel Syncable Counts | path:id* |  | {syncable_count} | fcrm_read_funnels or fcrm_write_funnels | Free |
| PUT | `/funnels/{id}/update-labels` | Update Funnel Labels | path:id* | {action, label_ids:[]} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |

#### reports (25)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/reports/advanced-providers` | Advanced Report Providers |  |  | {providers:[{}]} | fcrm_view_dashboard | Free |
| GET | `/reports/ajax-options` | Ajax Options | option_key*, search, values, sub_option_key |  | {options:[{id,title}]} | fcrm_view_dashboard | Free |
| GET | `/reports/automations` | Automation Reports | per_page=15, page |  | {automations:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}, overview:{total,subscribers,completed,in_progress}, top_automa... | fcrm_view_dashboard | Free |
| GET | `/reports/automations/{id}/steps` | Automation Step Report | path:id* |  | {funnel:{id,type,title,trigger_name,status,conditions,settings,created_by,created_at,updated_at}, stats:[{label,count,sequence_id,type,percent,percent_text,p... | fcrm_view_dashboard | Free |
| GET | `/reports/campaign-options` | Campaign Options | search, per_page=50 |  | {options:[{id,title}]} | fcrm_view_dashboard | Free |
| GET | `/reports/campaigns-list` | Campaigns List Report | per_page=15, page |  | {campaigns:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}} | fcrm_view_dashboard | Free |
| GET | `/reports/cascade_selections` | Cascade Selections | provider* |  | {options:[{}], has_more} | fcrm_view_dashboard | Free |
| GET | `/reports/contacts-by-country` | Contacts By Country |  |  | {countries:[{country_code,contact_count}]} | fcrm_view_dashboard | Free |
| GET | `/reports/contacts-by-lists` | Contacts By Lists | per_page=20, page |  | {lists:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}} | fcrm_view_dashboard | Free |
| GET | `/reports/contacts-by-status` | Contacts By Status |  |  | {stats:[{status,count}], total} | fcrm_view_dashboard | Free |
| GET | `/reports/contacts-by-tags` | Contacts By Tags | per_page=20, page |  | {tags:{total,per_page,current_page,last_page,from,to,next_page_url,prev_page_url,data}} | fcrm_view_dashboard | Free |
| GET | `/reports/dashboard-stats` | Dashboard Stats |  |  | {stats:{total_subscribers,total_campaigns,email_sent,total_automations,email_pending}, sales:[{}], dashboard_notices:[], onboarding:{total,completed,steps}, ... | fcrm_view_dashboard | Free |
| GET | `/reports/email-clicks` | Email Click Stats | date_range, campaign_id=0 |  | {stats:{additionalProperties}} | fcrm_view_dashboard | Free |
| GET | `/reports/email-opens` | Email Open Stats | date_range, campaign_id=0 |  | {stats:{additionalProperties}} | fcrm_view_dashboard | Free |
| GET | `/reports/email-performance` | Email Performance | days |  | {stats:{totals,percentages}} | fcrm_view_dashboard | Free |
| GET | `/reports/email-sents` | Email Sent Stats | date_range, campaign_id=0 |  | {stats:{additionalProperties}} | fcrm_view_dashboard | Free |
| GET | `/reports/email-unsubs` | Email Unsubscribe Stats | date_range[] |  | {stats:{additionalProperties}} | fcrm_view_dashboard | Free |
| DELETE | `/reports/emails` | Report Emails |  | {email_ids:[]} | {message} | fcrm_manage_email_delete | Free |
| GET | `/reports/emails` | Report Emails | status, page, per_page=15, search, types[] |  | {emails:{current_page,data,last_page,per_page,total}, statuses:{additionalProperties}, types:[{}]} | fcrm_read_emails | Free |
| GET | `/reports/options` | Report Options | fields*, with_count |  | {options:{lists,tags,statuses,campaigns,countries,additionalProperties}} | fcrm_view_dashboard | Free |
| GET | `/reports/ping` | Ping Report |  |  | {message} | fcrm_view_dashboard | Free |
| GET | `/reports/recent-tags` | Recently Created Tags | per_page=5 |  | {tags:[{id,title,created_at,contact_count}]} | fcrm_view_dashboard | Free |
| GET | `/reports/subscribers` | Contact Growth | date_range, tag_id=0, list_id=0, compare_type[no_comparison\|previous_period\|previous_month\|previous_quarter\|previous_year\|custom], compare_range[] |  | {data_sets:[{label,data,range,backgroundColor,borderColor,fill}], current_range:[]} | fcrm_view_dashboard | Free |
| GET | `/reports/taxonomy-terms` | Taxonomy Terms | taxonomy*, search, values |  | {options:[{id,title}]} | fcrm_view_dashboard | Free |
| GET | `/reports/top-campaigns` | Top Campaigns | sort_by[open_rate\|click_rate\|total_sent]=open_rate, per_page=10 |  | {campaigns:[{id,title,updated_at,total_sent,open_rate,click_rate}], available} | fcrm_manage_settings | Pro |

#### dynamic-segments (9)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/dynamic-segments` | List Dynamic Segments |  |  | {dynamic_segments:[{slug,title,subtitle,id,count}]} | fcrm_manage_contact_cats | Pro |
| POST | `/dynamic-segments` | Create Dynamic Segment |  | {segment} | {message, segment:{id,slug,title,conditions,condition_match,email_activities}} | fcrm_manage_contact_cats | Pro |
| GET | `/dynamic-segments/custom-fields` | Get Dynamic Segment Custom Fields |  |  | {fields:[{type,key,heading,label,fields}], settings_defaults:{conditions,condition_match,email_activities}} | fcrm_manage_contact_cats | Pro |
| POST | `/dynamic-segments/duplicate/{id}` | Duplicate Dynamic Segment | path:id* |  | {message, segment_id} | fcrm_manage_contact_cats | Pro |
| POST | `/dynamic-segments/estimated-contacts` | Estimate Dynamic Segment Contacts |  | {filters:{conditions,condition_match,email_activities}} | {count} | fcrm_manage_contact_cats | Pro |
| GET | `/dynamic-segments/stats` | Get Dynamic Segment Stats |  |  | {stats:{additionalProperties}} | fcrm_manage_contact_cats | Pro |
| DELETE | `/dynamic-segments/{id}` | Delete Dynamic Segment | path:id* |  | {message} | fcrm_manage_contact_cats_delete | Pro |
| PUT | `/dynamic-segments/{id}` | Update Dynamic Segment | path:id* | {segment} | {message, segment:{id,title,conditions,condition_match,email_activities}} | fcrm_manage_contact_cats | Pro |
| GET | `/dynamic-segments/{slug}/subscribers/{id}` | Get Dynamic Segment Subscribers | path:slug*, path:id*, search, sort_by, sort_type[ASC\|DESC], custom_fields[true\|false], has_commerce, per_page=15, page, tags[], lists[], statuses[] |  | {segment:{}, subscribers:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_manage_contact_cats | Pro |

#### commerce-reports (2)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/commerce-reports/{provider}` | Commerce Reports | path:provider* |  | {report:{}} | fcrm_manage_settings | Pro |
| GET | `/commerce-reports/{provider}/report` | Commerce Report | path:provider*, report_type |  | {} | fcrm_manage_settings | Pro |

#### smart-links (5)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/smart-links` | List Smart Links | search, orderBy=id, order[ascending\|descending\|asc\|desc]=desc, per_page=15, page |  | {action_links:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_manage_settings or fcrm_manage_contacts | Pro |
| POST | `/smart-links` | Create Smart Link |  | {link:{title,target_url,actions,detach_actions,auto_login,notes}, auto_login, detach_actions:{tags,lists}} | {link:{id,title,short,target_url,actions,notes,created_by,created_at,updated_at,short_url}, message} | fcrm_manage_settings or fcrm_manage_contacts | Pro |
| POST | `/smart-links/activate` | Activate Smart Links Module |  |  | {message} | fcrm_manage_settings or fcrm_manage_contacts | Pro |
| DELETE | `/smart-links/{id}` | Delete Smart Link | path:id* |  | {message} | fcrm_manage_settings or fcrm_manage_contacts | Pro |
| PUT | `/smart-links/{id}` | Update Smart Link | path:id* | {link:{title,target_url,actions,detach_actions,auto_login,notes}, auto_login, detach_actions:{tags,lists}} | {link:{id,title,short,target_url,actions,notes,created_by,created_at,updated_at,short_url}, message} | fcrm_manage_settings or fcrm_manage_contacts | Pro |

#### import (6)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| POST | `/import/csv-import` | Import Contacts from CSV |  | {file, map:[{csv,table}], tags:[], lists:[], update, new_status, double_optin_email, import_silently, force_update_status, existing_only, keep_existing_data, delimiter, importing_page} | {total, completed, total_page, skipped, invalid_contacts:[{}], skipped_contacts:[{}], invalid_email_counts, inserted, updated, has_more, last_page, tags:[], ... | fcrm_manage_contacts | Free |
| POST | `/import/csv-upload` | Upload CSV for Import |  | multipart/form-data (file, delimiter, type) | {file, headers:[], fields:{additionalProperties}, columns:[], map:[{csv,table}]} | fcrm_manage_contacts | Free |
| GET | `/import/drivers` | Import Drivers |  |  | {drivers:{additionalProperties}} | fcrm_manage_contacts | Free |
| GET | `/import/drivers/{driver}` | Import Driver Details | path:driver*, summary, config[roles][] |  | {config:{roles}, fields:{roles}, labels:{step_2,step_3}} | list_users or fcrm_manage_contacts | Free |
| POST | `/import/drivers/{driver}` | Import Data via Driver | path:driver* | {config:{roles,tags,lists,status,update,double_optin_email,import_silently}, importing_page} | {page_total, record_total, has_more, current_page, next_page} | list_users or fcrm_manage_contacts | Free |
| POST | `/import/users` | Import WordPress Users |  | {roles:[], tags:[], lists:[], map:{additionalProperties}, update, new_status, double_optin_email, import_silently, page} | {message, page_total, record_total, has_more, current_page, next_page} | list_users | Free |

#### export (11)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| POST | `/exports/campaign-emails` | Export Campaign Emails |  | ? |  | fcrm_manage_contacts_export | Pro |
| POST | `/exports/campaigns` | Export Email Campaign |  | ? |  | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/exports/companies` | Export Companies |  | ? |  | fcrm_manage_contacts_export | Pro |
| POST | `/exports/dynamic-segments` | Export Dynamic Segment |  | ? |  | fcrm_manage_contact_cats | Pro |
| POST | `/exports/message-campaigns` | Export Messaging Campaign |  | ? |  | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/exports/notes` | Export Contact Notes |  | ? |  | fcrm_manage_contacts_export | Pro |
| POST | `/exports/recurring-campaigns` | Export Recurring Campaign |  | ? |  | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/exports/sequences` | Export Email Sequence |  | ? |  | fcrm_read_emails or fcrm_manage_emails | Pro |
| POST | `/exports/templates` | Export Email Template |  | ? |  | fcrm_manage_email_templates | Pro |
| GET | `/subscribers-export` | Fetch Contact Export Page | columns[], custom_fields[], commerce_columns[], page, limit, offset, filter_type[simple\|advanced]=simple, tags[], lists[], statuses[], advanced_filters, contact_ids[], company_ids[], search, sort_by=id, sort_type[ASC\|DESC]=DESC, has_commerce |  | {page, total, headers:[], rows:[[]], has_more} | fcrm_manage_contacts_export | Pro |
| POST | `/subscribers-export` | Fetch Contact Export Page |  | {columns:[], custom_fields:[], commerce_columns:[], page, limit, offset, filter_type, tags:[], lists:[], statuses:[], advanced_filters, contact_ids:[], company_ids:[], search, sort_by, sort_type, h... | {page, total, headers:[], rows:[[]], has_more} | fcrm_manage_contacts_export | Pro |

#### migrators (5)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/migrators` | Migrator Drivers |  |  | {drivers:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/migrators/import` | Execute Migrator Import |  | {driver, credential:{additionalProperties}, map_settings:{additionalProperties}} | {import_info:{additionalProperties}} | fcrm_manage_settings | Free |
| GET | `/migrators/list-tag-mappings` | Migrator List/Tag Mappings | driver*, credential |  | {options:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/migrators/summary` | Get Migrator Import Summary |  | {driver, credential:{additionalProperties}, map_settings:{additionalProperties}} | {import_summary:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/migrators/verify-cred` | Verify Migrator Credential |  | {driver, credential:{additionalProperties}} | {message} | fcrm_manage_settings | Free |

#### webhooks (4)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/webhooks` | List Webhooks | search |  | {webhooks:[{id,object_type,key,value,created_at,updated_at}], fields:[{key,field}], custom_fields:[{key,field}], lists:[{id,title,slug}], tags:[{id,title,slu... | fcrm_manage_settings | Free |
| POST | `/webhooks` | Create Webhook |  | {name, status, lists:[], tags:[], companies:[], type, sms_provider} | {id, webhook:{name,status,lists,tags,url}, webhooks:[{id,object_type,key,value,created_at,updated_at}], message} | fcrm_manage_settings | Free |
| DELETE | `/webhooks/{id}` | Delete Webhook | path:id* |  | {webhooks:[{id,object_type,key,value,created_at,updated_at}], message} | fcrm_manage_settings | Free |
| PUT | `/webhooks/{id}` | Update Webhook | path:id* | {name, status, lists:[], tags:[], companies:[]} | {webhooks:[{id,object_type,key,value,created_at,updated_at}], message} | fcrm_manage_settings | Free |

#### forms (5)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/forms` | List Forms | page, per_page=10, search |  | {installed, forms:{data,page,per_page,total,last_page}} | fcrm_manage_forms | Free |
| POST | `/forms` | Create Form |  | {template_id, title, selected_tags:[], selected_list, double_optin} | {message, created_form:{id,shortcode,feed_url,edit_url,preview_url}} | fcrm_manage_forms | Free |
| GET | `/forms/templates` | Form Templates |  |  | {templates:{additionalProperties}} | fcrm_manage_forms | Free |
| GET | `/forms/{form_id}/entries/{id}` | Form Entry | path:form_id*, path:id* |  | {entry:{content_html}} | fcrm_manage_forms | Free |
| GET | `/forms/{id}/entries` | Form Entries | path:id*, page, per_page=10, search |  | {entries:{data,page,per_page,total,last_page}, form:{id,title}} | fcrm_manage_forms | Free |

#### public-bounce (2)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| POST | `/public/bounce_handler/{service_name}/handle/{security_code}` | Handle Bounce Webhook | path:service_name*, path:security_code* |  | {success, message, service, result, time} |  | Free |
| POST | `/public/bounce_handler/{service_name}/{security_code}` | Handle Bounce Webhook | path:service_name*, path:security_code* |  | {success, message, service, result, time} |  | Free |

#### settings (41)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/setting` | Global Settings | settings_keys[] |  | {additionalProperties} | fcrm_manage_settings | Free |
| PUT | `/setting` | Save Global Settings |  | {settings:{additionalProperties}, email_footer:{footer_content}} | {message} | fcrm_manage_settings | Free |
| GET | `/setting/abandon-cart` | Abandon Cart Settings |  |  | {settings:{enabled,additionalProperties}, available_providers:[{slug,label,settings_fields}], fluent_cartOptions:{}, wooOptions:{all_statuses,paid_statuses},... | fcrm_manage_settings | Free |
| POST | `/setting/abandon-cart` | Save Abandon Cart Settings |  | {settings:{enabled,additionalProperties}} | {message, reload, settings:{}} | fcrm_manage_settings | Free |
| GET | `/setting/auto_subscribe_settings` | Auto Subscribe Settings | with[] |  | {registration_setting:{}, comment_settings:{}, user_syncing_settings:{}, role_based_tagging_settings:{}, registration_fields:{}, comment_fields:{}, user_sync... | fcrm_manage_settings | Free |
| POST | `/setting/auto_subscribe_settings` | Save Auto Subscribe Settings |  | {registration_setting:{}, comment_settings:{}, user_syncing_settings:{}, role_based_tagging_settings:{}, woo_checkout_settings:{}, date_time_settings:{}, fluent_cart_checkout_settings:{}} | {message} | fcrm_manage_settings | Free |
| GET | `/setting/bounce_configs` | Bounce Handler Configurations |  |  | {bounce_settings:{additionalProperties}, fluentsmtp_info:{configured,verified_senders,config_url}} | fcrm_manage_settings | Free |
| POST | `/setting/complete-installation` | Complete Installation Wizard |  | {install_fluentform, install_fluentcart, optin_email, share_essentials} | {message} | install_plugins or fcrm_manage_settings | Free |
| GET | `/setting/compliance` | Compliance Settings |  |  | {settings:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/setting/compliance` | Update Compliance Settings |  | {additionalProperties} | {message, settings:{additionalProperties}} | fcrm_manage_settings | Free |
| GET | `/setting/cron_status` | Cron Status |  |  | {cron_events:[{hook,is_overdue,human_name,next_run,interval}], server:{memory_limit,usage_percent,max_execution_time,has_server_cron}} | fcrm_manage_settings | Free |
| GET | `/setting/db-index-health` | Database Index Health | fresh[1] |  | {indexes:[{name,title,table,type,columns,cleanup,status}]} | fcrm_manage_settings | Free |
| POST | `/setting/db-index-health/repair` | Repair Database Indexes |  |  | {message, pending, repaired:[], indexes:[{name,title,table,type,columns,cleanup,status}]} | fcrm_manage_settings | Free |
| GET | `/setting/double-optin` | Double Opt-in Settings | list_id, with[] |  | {settings:{design_template,email_subject,email_pre_header,email_body,after_confirmation_type,after_confirm_message,after_conf_redirect_url,tag_based_redirect... | fcrm_manage_settings | Free |
| PUT | `/setting/double-optin` | Save Double Opt-in Settings |  | {list_id, global_double_optin, settings:{design_template,email_subject,email_pre_header,email_body,after_confirmation_type,after_confirm_message,after_conf_redirect_url,tag_based_redirect,tag_redir... | {message} | fcrm_manage_settings | Free |
| GET | `/setting/experiments` | Experimental Settings |  |  | {settings:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/setting/experiments` | Update Experimental Settings |  | {company_module, event_tracking, activity_log, campaign_ids:[], frontend_portal, additionalProperties} | {message} | fcrm_manage_settings | Free |
| GET | `/setting/experiments/campaigns` | Experiment Campaigns | searchBy, limit, include_ids |  | {campaigns:[{id,title,status,email_subject}]} | fcrm_manage_settings | Free |
| POST | `/setting/install-fluent-boards` | Install Fluent Boards Plugin |  |  | {is_installed, message} | install_plugins | Free |
| POST | `/setting/install-fluent-booking` | Install Fluent Booking Plugin |  |  | {is_installed, message} | install_plugins | Free |
| POST | `/setting/install-fluent-cart` | Install FluentCart Plugin |  |  | {is_installed, message} | install_plugins | Free |
| POST | `/setting/install-fluent-community` | Install Fluent Community Plugin |  |  | {is_installed, message} | install_plugins | Free |
| POST | `/setting/install-fluent-support` | Install Fluent Support Plugin |  |  | {is_installed, message} | install_plugins | Free |
| POST | `/setting/install-fluentform` | Install Fluent Forms Plugin |  |  | {is_installed, message, ff_config:{is_installed,create_form_link}} | install_plugins | Free |
| POST | `/setting/install-fluentsmtp` | Install FluentSMTP Plugin |  |  | {is_installed, config_url, message} | install_plugins | Free |
| GET | `/setting/integrations` | Deep Integration Providers | with[] |  | {integrations:[{additionalProperties}]} | fcrm_manage_settings | Free |
| POST | `/setting/integrations` | Save Integration Settings |  | {provider, action, additionalProperties} | {additionalProperties} | fcrm_manage_settings | Free |
| DELETE | `/setting/old_logs` | Remove Old Logs | days_before*, selected_logs[]* |  | {message, has_more} | fcrm_manage_settings | Free |
| GET | `/setting/old_logs` | Old Log Details | days_before*, selected_logs[]* |  | {log_counts:[{title,count}]} | fcrm_manage_settings | Free |
| POST | `/setting/reset_db` | Reset Database |  |  | {message, tables:[]} | manage_options | Free |
| DELETE | `/setting/rest-keys` | REST API Key | user_id*, uuid* |  | {message} | manage_options | Free |
| GET | `/setting/rest-keys` | REST API Keys |  |  | {managers:[{id,full_name,email}], rest_keys:[{id,first_name,last_name,email,api_keys,manage_url}]} | fcrm_manage_settings | Free |
| POST | `/setting/rest-keys` | Create REST API Key |  | {api_name, api_user_id} | {item:{uuid,name,created,info}, message} | manage_options | Free |
| POST | `/setting/run_cron` | Run Cron Event |  | {hook} | {message} | fcrm_manage_settings | Free |
| GET | `/setting/system-logs` | System Logs | search, per_page=20, page |  | {logs:{total,per_page,current_page,last_page,next_page_url,prev_page_url,from,to,data}} | fcrm_manage_settings | Free |
| GET | `/setting/system-logs/export` | Export System Logs (CSV) | range=all, search |  |  | fcrm_manage_settings | Free |
| DELETE | `/setting/system-logs/reset` | Reset System Logs |  |  | {message} | fcrm_manage_settings | Free |
| DELETE | `/setting/test` | Test Request Resolver | any_param |  | {message, params:{additionalProperties}} | fcrm_manage_settings | Free |
| GET | `/setting/test` | Test Request Resolver | any_param |  | {message, params:{additionalProperties}} | fcrm_manage_settings | Free |
| POST | `/setting/test` | Test Request Resolver |  | {additionalProperties} | {message, params:{additionalProperties}} | fcrm_manage_settings | Free |
| PUT | `/setting/test` | Test Request Resolver |  | {additionalProperties} | {message, params:{additionalProperties}} | fcrm_manage_settings | Free |

#### pro-settings (8)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| POST | `/campaign-pro-settings/import_funnel` | Import Funnel |  | {file} | {message} | fcrm_manage_settings | Pro |
| DELETE | `/campaign-pro-settings/license` | Deactivate License |  |  | {license_data:{}, message} | fcrm_manage_settings | Pro |
| GET | `/campaign-pro-settings/license` | License Status |  |  | {status, license_key, purchase_url, renew_url, error, variation_id, variation_title, expires, account_url, support_url, license_key_masked, product_title, is... | fcrm_manage_settings | Pro |
| POST | `/campaign-pro-settings/license` | Save License |  | {license_key} | {license_data:{}, message} | fcrm_manage_settings | Pro |
| GET | `/campaign-pro-settings/managers` | List Managers | per_page=10, page |  | {managers:{data,total}, permissions:{additionalProperties}} | fcrm_manage_settings or manage_options | Pro |
| POST | `/campaign-pro-settings/managers` | Add Manager |  | {manager:{email,permissions}} | {message} | fcrm_manage_settings or manage_options | Pro |
| DELETE | `/campaign-pro-settings/managers/{id}` | Remove Manager | path:id* |  | {message} | fcrm_manage_settings or manage_options | Pro |
| PUT | `/campaign-pro-settings/managers/{id}` | Update Manager | path:id* | {manager:{email,permissions}} | {message} | fcrm_manage_settings or manage_options | Pro |

#### ai (7)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| POST | `/ai/contact-summary` | Get Or Generate Contact Summary |  | {subscriber_id, generate, regenerate} | {summary:{content,generated_at,provider,model,locale,counts}, cached} | fcrm_read_contacts | Free |
| POST | `/ai/generate` | Rewrite Or Generate Text |  | {action, content, tone, custom_prompt} | {content} | fcrm_manage_emails | Free |
| POST | `/ai/generate-email-body` | Generate Email Body |  | {prompt, tone, audience, length, cta, context:{output_format}} | {email_body, subject_suggestions:[], preview_text, provider, model} | fcrm_manage_emails | Free |
| POST | `/ai/models` | List Models For Provider |  | {settings:{provider,api_key}} | {models:[{id,title}]} | manage_options | Free |
| GET | `/ai/settings` | AI Settings |  |  | {settings:{is_enabled,provider,model,api_key,custom_prompt}, has_wordpress_ai, connectors_url} | fcrm_manage_settings | Free |
| POST | `/ai/settings` | Save AI Settings |  | {settings:{is_enabled,provider,model,api_key,custom_prompt}} | {message} | fcrm_manage_settings | Free |
| POST | `/ai/test` | Test AI Connection |  | {settings:{provider,model,api_key}} | {message} | fcrm_manage_settings | Free |

#### mcp (4)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/mcp/config-snippet` | MCP Client Config Snippet | client[claude-code\|claude-desktop\|cursor\|codex\|generic]=claude-code, local_dev[yes\|no\|1\|0\|true\|false] |  | {client, snippet, instructions, endpoint, app_passwords_url, is_local_dev} | fcrm_manage_settings | Free |
| POST | `/mcp/install-adapter` | Install MCP Adapter |  |  | {is_installed, adapter_active, toolkit_active, toolkit_adapter_available, message} | install_plugins | Free |
| GET | `/mcp/status` | MCP Status |  |  | {adapter_installed, adapter_active, adapter_provider, standalone_adapter_installed, toolkit_installed, toolkit_active, toolkit_adapter_available, adapter_run... | fcrm_manage_settings | Free |
| POST | `/mcp/toggle` | Toggle MCP Tools |  | {mcp_enabled} | {ok, mcp_enabled, message} | fcrm_manage_settings | Free |

#### users (2)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/users` | List WordPress Users | roles[], limit=5, fields[]=ID""display_name""user_email |  | {users:[{ID,display_name,user_email}], total} | list_users | Free |
| GET | `/users/roles` | WordPress User Roles |  |  | {roles:{additionalProperties}} | list_users | Free |

#### abandon-carts (3)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/abandon-carts` | List Abandoned Carts | query[status][processing\|recovered\|lost\|draft\|opt_out], query[search], date_range[], per_page=15, page |  | {carts:{total,per_page,current_page,last_page,data}, haveAutomation, missingAutomations:[], drivers:{additionalProperties}} | fcrm_read_funnels or fcrm_write_funnels | Free |
| POST | `/abandon-carts/bulk-delete` | Bulk Delete Abandoned Carts |  | {cart_ids:[]} | {message} | fcrm_read_funnels or fcrm_write_funnels | Free |
| GET | `/abandon-carts/report-summary` | Get Abandon Cart Report Summary | date_range[] |  | {widgets:{recovered_revenue,processing_revenue,lost_revenue,draft_revenue,optout_revenue,recovery_rate}} | fcrm_read_funnels or fcrm_write_funnels | Free |

#### docs (3)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/docs` | List Docs |  |  | {docs:[{title,content,link,category}]} | fcrm_view_dashboard | Free |
| GET | `/docs/addons` | Get Addons | with[] |  | {addons:{additionalProperties}, experimental_features:{additionalProperties}} | fcrm_view_dashboard | Free |
| GET | `/docs/{doc_id}` | Get Doc | path:doc_id* |  | {title, content, link, id} | fcrm_view_dashboard | Free |

#### global-search (1)

| Method | Path | Purpose | Key query/path params | Body (top-level) | Response (top-level) | Capability | Tier |
|---|---|---|---|---|---|---|---|
| GET | `/global-search` | Global Search | search*, scope[all\|subscribers\|campaigns\|funnels\|companies]=all |  | {subscribers:[{id,email,first_name,last_name,full_name,photo}], campaigns:[{id,title,status}], funnels:[{id,title,status}], companies:[{id,name,logo}]} | fcrm_read_contacts or fcrm_read_emails or fcrm_read_funnels or fcrm_manage_contact_cats | Free |

_Total rows: 361_

---

## 4. Webhooks and events for an n8n TRIGGER node

### 4.1 What FluentCRM offers
1. **The `/webhooks` module is inbound only.**
   - The docs describe it as "Inbound webhooks that create and update contacts" [DOCS index] and "Create a new webhook for receiving contact data". [DOCS webhooks/create-webhook]
   - The body is `{name, status, lists[], tags[], companies[], type, sms_provider}`, and the response returns the generated `url`.
   - **It cannot notify n8n of anything.** It does not help with a trigger node.
2. **The "Outgoing Webhook" automation action is FluentCampaign Pro.**
   - It is not in the free source: `app/Services/Funnel/Actions/` contains only Apply/Detach Tag/List/Company, SendEmail and WaitTime. [SRC]
   - Its action key is **`http_send_data`**. [PROSRC `app/Services/Funnel/Actions/HTTPSendDataAction.php:15`]
   - Its settings are `sending_method` (GET|POST, default POST), `remote_url`, `request_format` (json|form), `body_data_type` (`subscriber_data` or custom data plus `body_data_values`), `header_type` (`no_headers`|`with_headers`) plus `header_data`, and `run_on_background` (yes|no, default yes). [PROSRC lines 30-41]
   - The **current** docs back up these field names: `POST /funnels/send-test-webhook` takes `{data:{remote_url, sending_method, request_format, body_data_type, body_data_values, header_type, header_data}}`. [DOCS funnels/send-test-webhook]
   - The user-facing description matches: choose GET/POST, URL, JSON/Form, "Full Subscriber Data or Custom Data", headers, background processing. [https://fluentcrm.com/docs/webhook-integration/, via search snippet] One third-party guide says it "need[s] FluentCRM Pro v2.2.0 or higher". [https://wpfusion.com/documentation/webhooks/fluentcrm-webhooks/]
3. **There is no REST endpoint for event subscriptions.** Nothing in [SRC] or [DOCS] lets a client say "POST me on contact_created". Events exist only as PHP action hooks (`fluent_crm/contact_created`, `fluent_crm/contact_updated`, `fluentcrm_subscriber_status_to_{status}`, `fluent_crm/contact_email_changed`, the company note hooks, and others). [SRC `app/Models/Subscriber.php:1044,1069,1081,1176,1227-1246`] Using them needs a WordPress-side plugin. That is out of scope for an n8n node.

### 4.2 Trigger designs, in order of preference
**A. Webhook trigger that creates its own automation (Pro only).** The n8n `webhookMethods` lifecycle maps onto the REST API like this:
- `create`:
  1. `POST /funnels` with `{funnel:{trigger_name, title:"[n8n] <workflow>"}}`. [DOCS funnels/create-funnel]
  2. `POST /funnels/{id}/sequences` with `{sequences:[{action_name:"http_send_data", title, type, settings:{remote_url:<n8n webhook URL>, sending_method:"POST", request_format:"json", body_data_type:"subscriber_data", header_type:"no_headers", run_on_background:"yes"}}], conditions, settings, status}`. [DOCS funnels/save-funnel-sequences]
  3. `PUT /funnels/{id}` with `{status:"published"}`. [DOCS funnels/update-funnel-property: "Only allows changing between draft and published"]
  4. Store the funnel id in `staticData`.
- `checkExists`: `GET /funnels/{id}`.
- `delete`: `DELETE /funnels/{id}`, which needs `fcrm_delete_funnels`.
- Event choices come from `GET /funnels/triggers` through loadOptions.

  The free plugin's trigger names are [SRC `app/Services/Funnel/Triggers`, grep of `triggerName`]:
  - `fluentcrm_contact_added_to_tags`, `fluentcrm_contact_removed_from_tags`
  - `fluentcrm_contact_added_to_lists`, `fluentcrm_contact_removed_from_lists`
  - `user_register`, `fluentform_submission_inserted`
  - `fluentform/subscription_payment_active`, `fluentform/subscription_payment_canceled`
  - a set of `fluent_cart/*` triggers

  Pro adds more triggers, which are **UNVERIFIED**. Read them at runtime.

  **UNVERIFIED:**
  - the exact `type` value for an action sequence, and the trigger-specific `settings`/`conditions` shape (for example, which tag ids fire `fluentcrm_contact_added_to_tags`). Capture both by reading a funnel built in the UI with `GET /funnels/{id}?with[]=funnel_sequences&with[]=blocks&with[]=block_fields`.
  - whether a funnel created over REST fires without an editor save.

  Risk: the node writes into the user's automation list. Use a clear title prefix and labels (`PUT /funnels/{id}/update-labels`).

**B. Manual-setup webhook trigger (Pro, low risk).** The node exposes its webhook URL and parses the `subscriber_data` JSON payload. The user adds an Outgoing Webhook action to any automation they choose. No API calls are needed.

**C. Polling trigger (works on Free).**
- New contacts: `GET /subscribers?sort_by=id&sort_type=DESC&per_page=N`, tracking the highest `id` in `staticData`. [DOCS contacts/list-contacts]
- Funnel activity: `GET /funnels/all-activities?status=...`. [DOCS]
- Sent email events: `GET /reports/emails`. [DOCS]
- Updated contacts: `sort_by=updated_at` is passed through `sanitize_sql_orderby` [SRC `SubscriberController::index`], so it should work. **UNVERIFIED** live.

**Recommendation:** ship C (polling, works on Free) and B (manual webhook) first. Add A behind a "Pro: auto-create automation" option once the sequence shape has been captured from a live install.

---

## 5. Gotchas

**Contacts: upsert, email and status**
- **Email is unique.**
  - `POST /subscribers` without `__force_update` validates `email: required|email|unique:fc_subscribers` and `status: required`. A duplicate gets 422 "Provided email already assigned to another subscriber." [SRC `SubscriberController::store`]
  - `PUT /subscribers/{id}` validates uniqueness only when `email` is present. [SRC `updateSubscriber`]
- **`status` is required on create** (single create). [SRC]
- **`__force_update: "yes"`** (single create) updates the existing contact. It forces the status overwrite only if the existing contact is **not** `subscribed`. Up to 3.2.5 it then sent a double opt-in email whenever the resulting status was not `subscribed`, whatever `double_optin` said. **Fixed in 3.2.6**: it now sends one only when `double_optin` is true and the status is `pending` (source 3.2.5/3.2.6/3.3.5, live 3.3.5, 2026-12-04). It answers `{message, contact, action_type}`. **The node's Create or Update uses this documented upsert** (since 2026-12-04).
- `POST /subscribers/bulk-add-update` (bulk upsert, not used for single contacts since 2026-12-04):
  - It returns `created[]`, `updated[]` and `invalids[]`, so the node can report the action.
  - It sends DOI only if `double_optin` is true.
  - `force_update` is passed straight to `updateOrCreate`, where it "honor[s] [status] unconditionally, including moving a bounced or [unsubscribed contact]". Default it to **false**. [SRC `bulkAddUpdate`; `app/Models/Subscriber.php:1135-1162`]
- **Status guard when not forced** [SRC `Subscriber::updateOrCreate`]:
  - Strict statuses (`unsubscribed`, `bounced`, `complained`, `spammed`) are always written.
  - If the existing contact is strict or `subscribed`, any other incoming status (for example `pending`) is **silently dropped**.
- **Status enum:** `subscribed`, `pending`, `unsubscribed`, `transactional`, `bounced`, `complained`, `spammed`. Sites can extend it with the filter `fluent_crm/contact_statuses`. [SRC `app/functions/helpers.php:562-580`] The editable statuses leave out `bounced`, `complained` and `spammed`. [SRC `fluentcrm_subscriber_editable_statuses`] `PUT /subscribers/subscribers-property` checks the value against the allowed options. [DOCS]
- **`contact_type` enum:** `lead`, `customer`, extendable with the filter `fluent_crm/contact_types`. [SRC helpers.php:664-677]
- **Status changes in `PUT /subscribers/{id}` go through `updateStatus()`,** so hooks and automation side effects fire. An unknown status, or the same status as now, is **silently ignored**. [SRC `updateSubscriber`]
- **Get by email:** `GET /subscribers/0?get_by_email=<email>`. The controller uses `get_by_email` when `id` is falsy. "Not found" returns **422** `{message:"Subscriber not found"}`, not 404. [SRC `SubscriberController::show`]
- **`PUT /subscribers/{id}` body:** send `{subscriber:{...}}`. The field may be an object or a JSON string, and if it is missing the whole body is used.
  - It accepts `custom_values{}`, `attach_tags[]`, `detach_tags[]`, `attach_lists[]` and `detach_lists[]`.
  - `user_id` from the client is always ignored, for security.
  - An empty `date_of_birth` becomes NULL.
  [SRC `updateSubscriber`]

**Custom fields**
- On create or upsert, custom values may be sent as top-level keys named after the field **slug** or as a `custom_values` object. Empty values are removed by `array_filter`, so **create or upsert cannot clear a custom field**. Use PUT with `custom_values` for that. [SRC `app/Api/Classes/Contacts.php::createOrUpdate`]
- **Field types.** The definition keys are `text`, `textarea`, `number`, `single-select`, `multi-select`, `radio`, `checkbox`, `date` and `date_time`. The stored `type` for the two selects is **`select-one` / `select-multi`**. Value types are string, numeric, array, date and datetime. [SRC `app/Models/CustomContactField.php:94-139`]
- `checkbox` and `select-multi` accept a comma-separated string and split it into an array. [SRC `formatCustomFieldValues`]
- **`PUT /custom-fields/contacts` replaces the whole definition set.** "This overwrites the entire set of custom fields." [DOCS custom-fields/save-contact-custom-fields] Any "add field" operation must do GET → merge → PUT. Company custom fields behave the same way. [DOCS companies/save-company-custom-fields]
- Custom fields can't be compared numerically in segments or automation conditions; they get exact match, in/not_in, contains and is_null only. [VAULT `reference_fluentcrm_custom_fields_not_numeric.md`, verified there against 3.2.0 source, **not re-verified in 3.2.5**]

**Dates**
- `date_of_birth` takes `Y-m-d` only ("Date of Birth (Y-m-d Format only)"). [SRC `Subscriber.php:779`]
- Timestamps such as `created_at` use MySQL format `Y-m-d H:i:s` in **site-local time** (`current_time('mysql')`). [SRC `store`]
- Messaging `scheduled_at` "is stored in site-local time". [DOCS messaging/schedule-campaign]
- The format for email-campaign `scheduled_at` is **UNVERIFIED**; it is assumed to be the same `Y-m-d H:i:s` site-local.

**Tags and lists**
- **`POST /subscribers/sync-segments` matches tags and lists by `slug` by default.** Pass `find_by=id` to use IDs. [SRC `SubscriberController::attachments`, `find_by` default `'slug'`]
- **Response quirks:**
  - Tag create returns the record under `lists` **and** `item`, and tag update returns `{lists, message}`. Read `item`. [DOCS tags/create-tag, update-tag]
  - `GET /lists/{id}` returns the bare object, but `GET /tags/{id}` returns `{tag:{}}`. [DOCS]
- **Bulk create of tags or lists** is idempotent by slug: an existing slug has its title updated. [DOCS tags/bulk-create-tags, lists/bulk-create-lists]
- **Update by slug:** `PUT /tags/0` or `PUT /lists/0` with `update_by=slug`. [DOCS]

**Campaigns**
- Send flow:
  1. `POST /campaigns` with `{title}`, which creates a draft.
  2. `PUT /campaigns/{id}` with subject, body and `subjects[]`.
  3. `POST /campaigns/{id}/draft-recipients` with `{subscribers:{lists,tags}, excludedSubscribers, sending_filter, dynamic_segment, advanced_filters}`.
  4. `POST /campaigns/{id}/schedule`. With no `scheduled_at` it sends instantly. A string schedules it, and an array of two datetimes schedules a range.
  [DOCS campaigns/*]
- `GET /campaigns/{id}/processing-stat` "processes a chunk of emails on each call". Whether WP-cron alone finishes an instant send without polling is **UNVERIFIED**.
- `POST /subscribers/{id}/emails/send` needs the contact to be `subscribed` or `transactional`. [DOCS]

**Other modules**
- **Automations:** `PUT /funnels/{id}` only toggles draft and published. Title, trigger, labels and sticky note have separate endpoints. [DOCS]
- **Contact feature flags:** event tracking (`POST /subscribers/track-event`) needs the `event_tracking` experimental flag. [DOCS] Companies depend on the `company_module` experimental flag (`Helper::isCompanyEnabled()`). Enabling it through `POST /setting/experiments` runs migrations. [SRC `SubscriberController::index`; DOCS settings/update-experimental-settings]
- **Smart links (Pro):** `POST /smart-links/activate` must run once before the other smart-link endpoints work. [DOCS]
- **Destructive admin endpoints:** `POST /setting/reset_db`, `DELETE /setting/system-logs/reset`, the `install-*` plugin endpoints, licence activation and deactivation, and `mcp/install-adapter`. **Leave these out of the node.**

---

## 6. Recommended n8n resource → operation map

Legend:
- **D** = declarative-routing friendly: a static method and path, parameters mapped straight to qs or body, and one response root.
- **P** = needs programmatic code (`execute()`, or `preSend` / `postReceive` hooks): loops, multi-call flows, GET-merge-PUT, response normalisation or JSON-string encoding.

Two cross-cutting needs are programmatic. The `?rest_route=` credential mode affects every request (§1.1). Pagination differs per resource (§2.2). n8n's declarative `routing.request.pagination` (generic type) could cover the standard paginator, but its current syntax is **UNVERIFIED** against the n8n docs and must be checked before relying on it.

| Resource | Operations (endpoint) | Mode | Tier |
|---|---|---|---|
| **Contact** | Create (`POST /subscribers`, without `__force_update`) | D | Free |
| | Create or Update / Upsert (`POST /subscribers` with `__force_update: yes`; output `contact` with `action_type`) | P | Free |
| | Get by ID (`GET /subscribers/{id}`, `with[]`) | D | Free |
| | Get by Email (`GET /subscribers/0?get_by_email=`; map 422 "not found" to empty or an error) | P | Free |
| | Get Many (`GET /subscribers`: simple filters, `search`, sort, return-all paging) | D* | Free |
| | Get Many with advanced filter (JSON-encode `advanced_filters`) | P | Free |
| | Update (`PUT /subscribers/{id}`: fields + `custom_values` + attach/detach tags and lists) | D | Free |
| | Delete (`DELETE /subscribers/{id}`) / Delete Many (`DELETE /subscribers`) | D | Free |
| | Add/Remove Tags or Lists (`POST /subscribers/sync-segments`, force `find_by=id`) | D | Free |
| | Set Property (`PUT /subscribers/subscribers-property`: status, contact_type, avatar, company_id, sms_status) | D | Free |
| | Bulk Action (`POST /subscribers/do-bulk-action`; loop until `is_completed` when `is_all`) | P | Free |
| | Bulk Upsert (`POST /subscribers/bulk-add-update`, batch input items) | P | Free |
| | Send Double Opt-in (`POST /subscribers/{id}/send-double-optin`) | D | Free |
| | Send Email (`POST /subscribers/{id}/emails/send`) | D | Free |
| | Get Emails / URL Metrics / Tracking Events / Purchase History / Form Submissions / Support Tickets | D | Free |
| | Track Event (`POST /subscribers/track-event`) | D | Free (flag) |
| | Search (`GET /subscribers/search-contacts`) | D | Free |
| **Contact Note** | Create / Get Many / Update / Delete / Bulk Delete (`/subscribers/{id}/notes...`) | D | Free |
| **Tag** | Create, Get, Get Many, Update, Delete, Bulk Create (`/tags/bulk`), Bulk Delete (`/tags/do-bulk-action`) | D | Free |
| **List** | Same set at `/lists` | D | Free |
| **Company** | Create, Get (by id, or `find_by` = name/email/phone), Get Many, Update, Delete, Search, Attach/Detach Contacts, Set Property, Bulk Action | D (Bulk Action P) | Free (needs company module) |
| **Company Note** | Create / Get Many / Update / Delete / Bulk Delete | D | Free |
| **Custom Field (contact/company)** | Get Definitions (D); Add/Update/Remove Field (GET → merge → PUT) (P); Rename Group (D) | D / P | Free |
| **Label** | Create, Get Many, Update, Delete (`/labels`) | D | Free |
| **Campaign** | Create, Get, Get Many, Update, Update Title, Delete, Duplicate, Pause, Resume, Schedule, Unschedule, Set Recipients (`draft-recipients`), Estimate Recipients, Send Test, Preview HTML, Get Emails, Get Stats (status, overview_stats, link-report, revenues, unsubscribers), Bulk Delete | D | Free |
| | "Create and Send" convenience (create → update → draft-recipients → schedule) | P | Free |
| | Resend Failed / Unopened / Specific; Tag by Activity (`/campaigns-pro/*`) | D (tag-actions paging P) | Pro |
| **Template** | Create, Get, Get Many, Get All, Update, Duplicate, Delete, Bulk Action, Get Smart Codes | D | Free |
| **Email Pattern** | CRUD + categories | D | Free (low priority) |
| **Sequence** | Create, Get, Get Many, Update, Delete, Duplicate, Add Subscribers (paged by `page`; P loop), Remove Subscribers, Get Subscribers, Get Contact's Sequences, Reapply; Sequence Email CRUD, Duplicate and Delay | D (+P for add loop) | Pro |
| **Recurring Campaign** | Create, Get, Get Many, Update Settings/Data, Change Status, Duplicate, Delete Bulk, Emails get/update/patch status, Labels | D | Pro |
| **Automation (Funnel)** | Get, Get Many, Create, Clone, Delete, Set Status (draft/published), Update Title, Change Trigger, Labels, Get Subscribers, Get Contact's Automations, Set Contact Status in Automation, Advance Contact, Remove Contacts, Report, Email Reports, Get Triggers, Import (JSON) | D | Free |
| | Save Sequences (steps) | P (complex nested body) | Free |
| **Dynamic Segment** | Create/Update (body `segment` is a **JSON-encoded string**; P), Get Many, Get Contacts, Estimate, Duplicate, Delete, Stats | D / P | Pro |
| **Smart Link** | Activate, Create, Get Many, Update, Delete | D | Pro |
| **Webhook (inbound)** | Create, Get Many, Update, Delete | D | Free |
| **Report** | Dashboard Stats, Contact Growth, Email Sent/Open/Click/Unsub stats, Email Performance, Contacts by Status/Tags/Lists/Country, Automation Reports and Step Report, Campaigns List, Get Emails (log), Ping | D | Free (`top-campaigns`, `commerce-reports` are Pro) |
| **Form (Fluent Forms)** | Get Many, Create (with CRM feed), Get Entries, Get Entry, Get Templates | D | Free (needs Fluent Forms) |
| **Import** | Upload CSV (multipart; P), CSV Import (loop on `importing_page`; P), Import WP Users (loop; P), Drivers | P | Free |
| **Export** | Contact Export page (`/subscribers-export`, loop while `has_more`; P), file exports (`/exports/*` return files; binary output; P) | P | Pro |
| **Messaging / WhatsApp** | Send SMS to Contact, Send WhatsApp to Contact, Send Thread Message, SMS campaign create/update/schedule/status, threads and logs, WhatsApp templates | D | Pro |
| **Manager** | Get Many, Add, Update, Remove (`/campaign-pro-settings/managers`) | D | Pro |
| **Settings (read-mostly)** | Get Settings (`settings_keys[]`), Double Opt-in get/save, Compliance get/save, Cron Status, System Logs | D | Free (admin-level; optional) |
| **Global Search** | Search (`GET /global-search`) | D | Free |
| **Trigger node** | Polling: new contacts / funnel activity / email log (C). Webhook: manual Outgoing Webhook (B), auto-created automation (A) | P | C=Free, A/B=Pro |

`D*` = declarative request, but return-all paging needs a pagination config (see the note above).

**Load-options endpoints** (for dropdowns): `GET /tags?all_tags=true`, `GET /lists?all_lists=true`, `GET /reports/options?fields=tags,lists,statuses,campaigns,countries`, `GET /custom-fields/contacts`, `GET /funnels/triggers`, `GET /templates/all`, `GET /labels`, `GET /companies/search`. [DOCS]

**Leave out of the node:** AI (7), MCP (4), Docs/addons (3), Migrators (5), plugin installers, licence, reset_db, DB index repair, email-pattern `wp-format` and editor-internal routes, the public bounce handler, and the `/setting/test` echo routes. These are admin or UI plumbing, or destructive.

---

## 7. Prior art

- **No FluentCRM node in n8n core.** `npm view n8n-nodes-base@latest n8n.nodes` lists 436 node files. None is FluentCRM; the closest are `Mautic` and `Wordpress`. (Checked 2026-10-08.)
- **No FluentCRM n8n community node on npm.** `npm search n8n-nodes-fluentcrm` and `npm search "n8n fluent crm"` return none. The only FluentCRM packages are MCP/CLI tools: `@thenavidm/fluent-wp-mcp-cli` 3.0.0 (AGPL), `@wplaunchify/ml-mcp-server` 2.7.19 and `@wplaunchify/ml-mcp` 1.3.2.
- **GitHub:** `gh search repos "fluentcrm n8n"` and `"n8n-nodes-fluentcrm"` return only `otaku-solutions/n8n-nodes-fluentcrm`, which is this repo. A code search for `fluent-crm/v2/subscribers` finds ad-hoc app integrations, the official docs repo `FluentCRM/fluent-crm-developers-docs`, and agent skill files. None is an n8n node.
- **FluentCRM's own MCP** (FluentHub/`fluent-toolkit`, 25 tools) covers contacts, tags/lists, campaigns and reading automations. It does **not** cover companies, building automations, custom field definitions, forms, templates or settings. [VAULT `reference_fluentcrm_mcp_coverage.md`, verified there against 3.2.0] The REST API covers **all** of those gaps (companies §3, funnels `sequences`, custom-fields PUT, templates, forms, settings). That is the node's main advantage over the MCP.

---

## 8. Vault notes vs current vendor docs

| Vault claim (`FluentCRM Developer Reference.md`) | Current docs/source | Status |
|---|---|---|
| "363 endpoints across 32 modules" | 361 operations, 33 modules (headline says 369; module table sums to 361) | Out of date |
| Modules list "SMS (25, Pro)" | Now **Messaging (12) + WhatsApp (4)**, Pro | Out of date |
| "Pro Settings (11)", "Funnels (32)", "Export (2, Pro)", "Users (2)" | Pro Settings 8, Funnels 33, Export 11 | Out of date |
| Auth: app passwords, Basic, login-not-email, HTTPS, .htaccess fix, bounce handler public | Same in [AUTH] | Confirmed |
| Capability table | Same, plus `fcrm_manage_contacts_export` and `fcrm_manage_email_templates` | Confirmed (vault table incomplete) |
| "Not every collection paginates", string counts, `with[]` conditional keys | Same in [DOCS index] | Confirmed |
| MCP note: "`life_time_value` blocked from MCP/API write allowlist" | REST `Sanitize::contact` still has a `life_time_value` sanitizer entry [SRC `app/Services/Sanitize.php:178`]; whether REST create actually persists it was not tested | **UNVERIFIED** for REST |

---

## 9. Open items / UNVERIFIED (to settle on the live install before building)

1. The exact `POST /funnels/{id}/sequences` payload for an `http_send_data` step, and the trigger-specific `settings`/`conditions`. Capture them from a UI-built funnel with `GET /funnels/{id}?with[]=funnel_sequences`.
   - **Settled (Pro lab, FluentCRM + Pro 3.3.5, 2026-12-18).** `POST /funnels` `{funnel:{trigger_name:'fluentcrm_contact_added_to_tags', title}}` makes a draft with settings `{tags:[], select_type:'any'}` and conditions `{run_multiple:'no'}`. `POST /funnels/{id}/sequences` with `{sequences:[{action_name:'http_send_data', type:'action', title, description, settings}], funnel_settings:{tags:[2], select_type:'any'}, conditions:{run_multiple:'yes'}, status:'draft'}` saves the step; `PUT /funnels/{id}` `{status:'published'}` publishes it.
   - The step's `block_fields` (title "Send Data to External Server") and defaults: `sending_method` POST|GET, `remote_url`, `request_format` json|form, `body_data_type` `subscriber_data` ("Full Contact Data (Raw)") | `custom_data` with `body_data_values:[{data_key,data_value}]`, `header_type` `no_headers`|`with_headers` with `header_data:[{data_key,data_value}]`, `run_on_background` yes|no. Custom headers are stored and sent as given, so a shared-secret header works.
   - Stored row: `{id, funnel_id, parent_id:'0', action_name, condition_type:null, type:'action', title, description, status:'published', conditions:[], settings:{…as sent}, note:null, delay:'0', c_delay:'0', sequence:'1', created_by}` (numbers come back as strings).
   - Fired live: tagging a contact by ID (`sync-segments` with `find_by:'id'`; without it the IDs are read as slugs and nothing is attached) ran the automation within a second, and the step POSTed JSON to n8n. **`subscriber_data` payload** = the bare contact row: `id, user_id, hash, contact_owner, company_id, prefix, first_name, last_name, email, timezone, address_line_1, address_line_2, postal_code, city, state, country, ip, latitude, longitude, total_points, life_time_value, phone, status, contact_type, source, avatar, date_of_birth, created_at, last_activity, updated_at, full_name, photo, custom_field` (numbers as strings, `custom_field: []` when none). No tags, lists or trigger name. FluentCRM saves the receiver's reply body in the step metric's `notes`.
2. **The maintainer's own FluentCRM install is on the free plugin.** So the 92 Pro routes and trigger designs A/B **cannot be tested in-house** until Pro is active. The node should still ship Pro operations, labelled Pro, and test credentials need an Administrator app password.
3. The body of a live 403 (WP core `{code,message,data:{status}}` is expected).
   - **Settled (live, 3.3.5).** An unauthenticated call answers 401 `{code:'rest_forbidden', message:'Sorry, you are not allowed to do that.', data:{status:401}}` (free lab, 2026-12-18). Logged-in users without the capability get the same body with status 403 (WP core `rest_authorization_required_code`); seen live on Pro Messaging routes with no channel on (Pro lab, 2026-12-08). Company routes with Companies off also answer 403 (2026-12-02).
4. `scheduled_at` format for email campaigns, and whether an instant send finishes without polling `processing-stat`.
   - **Settled (live, 3.3.5, 2026-12-04).** `schedule` with no `scheduled_at` sends without polling `processing-stat`; `scheduled_at` as `Y-m-d H:i:s` (site time) gives status `pending-scheduled`. Also in the rules quirks list.
5. `sort_by=updated_at` on `/subscribers` for an "updated contacts" poll. **Settled (2026-12-02) from source:** FluentCRM 3.3.5 `ContactsQuery::SORTABLE_COLUMNS` includes `updated_at`, and any sort other than `id` adds an `id` tie-break. Still to check live: whether adding or removing a tag or list changes a contact's `updated_at` (the trigger only promises "details change").
6. The current n8n declarative pagination syntax, and the request-builder approach for `?rest_route=` mode. Check these against the current n8n node-building docs before writing code. Per the workflow, fetch the docs and present the method list and a minimal example before implementing.
7. Pro route behaviour was taken from [DOCS] only. The current Pro source was not available.
   - **Settled (2026-12-08).** Every Pro route the node covers was run live on the Pro lab (FluentCRM + Pro 3.3.5); differences from the docs are in the rules quirks list. Item 2 is settled the same way: the Pro lab is the in-house Pro install.
8. Read the current n8n credential docs before writing the credential. The FluentCRM side is settled: Basic auth with a WP app password.
9. Item 6 is settled (2026-12-02): pagination is a `paginateAll` function on `routing.operations.pagination`; the credential's `authenticate` function builds both URL styles. Both were run through n8n-core 3.4.1's `RoutingNode` against a mock server, not yet against a live site.
10. Added during the first build (2026-12-02), each to check on a live site with `npm run dev`:
    - `custom_values` inside `contacts[0]` on `POST /subscribers/bulk-add-update` (Create or Update). The OpenAPI body doesn't list it.
    - What `bulk-add-update` returns for an existing contact that didn't change: the node reports `action: unchanged` when it is in neither `created` nor `updated` and `invalids` is empty.
    - That `POST /subscribers/sync-segments` returns full contact records under `subscribers`.
    - Whether `per_page` above 100 is capped on `/subscribers` (Get Many sends the 'Limit' as `per_page` when 'Return All' is off).
    - Array query values are sent as `statuses[0]=subscribed` (n8n's default), which PHP reads the same as `statuses[]=`.
    - Companies module off: **settled from source (3.3.5, 2026-12-02).** The routes stay registered; `CompanyPolicy` returns false while `Helper::isCompanyEnabled()` is off, so every company call answers 403. The node's 403 message on company operations names the setting. Still unverified: the menu path "Settings > Experimental Features".
    - Get company by name, email or phone: **settled from source.** `CompanyController::find` reads `find_by` (`name`, `email`, `phone`) + `find_by_value` and ignores the path ID; no match is a 422 "Company not found".
    - `POST /companies/do-bulk-action`: **settled from source.** It acts on the `company_ids` given in one call and has no `is_completed` loop; the node sends one request. Company types come from `Helper::companyTypes()` (Prospect, Partner, Reseller, Vendor, Other, filterable).
    - Send Email sends `campaign.settings: {}` and `design_template: simple`, copied from the API reference example. Check the email arrives with that shape, or read the real values from `GET /subscribers/{id}/emails/template-mock`.
    - SMS Status values for Set Property: the node takes free text because the allowed values aren't documented.
    - The exact 422 body for Track Event with event tracking off (the reference shows `error_code` but no example). The node adds a hint naming the setting to any 422 from that route.
    - `GET /subscribers/search-contacts` returns `contacts` keyed by ID; check whether a PHP list comes back as an array when the keys are sequential. The node handles both.
    - Sequence Add Contacts repeats `POST /sequences/{id}/subscribers` with `page: next_page` while `remaining` is above 0. Check that `remaining` reaches 0 and that a repeat with the same body doesn't add anyone twice.
    - Sequence Update sends only `title`; check that leaving `settings` out keeps the sequence's mailer settings.
11. **Live check, 2026-12-02.** Free FluentCRM 3.3.5 on a lab WordPress site with no other data. The built node ran through n8n-core's `RoutingNode` with real HTTP. Every free operation was run; records were cleaned up afterwards and the experimental settings were put back.
    - Worked as built: contact Create, Get (by ID and by email), Get Many (sort by `updated_at`, filters by tag and company), Create or Update, Update, Delete, Delete Many, Search, Add/Remove Tags, Add to Lists, Set Property (status, contact type, company), Send Double Opt-In, Send Email (`settings: {}` and `design_template: simple` are accepted), Track Event (by ID and by email); contact notes and company notes (all operations); tags (all operations); list Create, Get, Update, Delete, Bulk Create, Bulk Delete; company Create, Get by ID/name/email/phone, Search, Update, Add/Remove Contacts, Set Property (type, logo), Delete, Bulk Delete.
    - **Fixed after the check:** `GET /lists` returns `{ lists: [...], pagination: { total } }`, not a paginator, so List Get Many and the list dropdowns were empty. The node now reads either shape. Paging with `page` + `per_page` still works on `/lists`.
    - **Fixed after the check:** a missing company by ID is a 404 with Laravel's "No query results for model ..." text; the node now says "FluentCRM couldn't find that record". Track Event with tracking off is `422 { message: 'Event Tracker is not enabled', error_code: 'not_enabled' }`; the node now shows that message plus the setting hint.
    - Settled: with Companies off, company calls answer 403. Adding or removing tags or lists does **not** change a contact's `updated_at`, so the Updated Contact trigger covers detail changes only. `sync-segments` returns full contacts under `subscribers`. `search-contacts` returns `contacts` as an object keyed by ID. Send Double Opt-In to a subscribed contact is a 422 "Contact is already subscribed"; Send Email to a pending contact is a 422 "The contact's status needs to be Subscribed."
    - `bulk-add-update` with `force_update` reports an unchanged contact under `updated`, so the node's `action` is `updated` in that case, not `unchanged`.
    - Not checkable on this site: every Pro operation (sequences answer `rest_no_route`, which the node maps to "This operation needs FluentCRM Pro"), SMS status values, and `per_page` above 100.
12. **Added 2026-12-03, read from the free 3.3.5 source and admin bundle.**
    - Sequence Email (Pro): the sequence editor ships in the free plugin's assets. It saves through `POST /sequences/sequence-email-update-create` with `email` as a JSON string, and keeps the wait in `email.settings.timings.{delay, delay_unit}`. Delay units are `minutes`, `hours`, `days`, `weeks` and `Months` (capital M, as the editor sends it). The node uses the documented routes instead: Create reads the blank email from `GET /sequences/{id}/email/0` and posts it with the user's fields; Update reads the current email and PUTs it back with only the changed fields; Get Many is `GET /sequences/{id}?with[]=sequence_emails`, which isn't paged. To check on a Pro site: an `email` object (not a string) is accepted on POST and PUT.
    - Company Bulk Update (run live on the lab 2026-12-03: category and type change on two companies; an unknown type is a 422 "Please select a new type"): `POST /companies/do-bulk-action` with `action_name` `change_company_category` or `change_company_type` and the new value in `new_status`; each value must be in `Helper::companyCategories()` / `companyTypes()`. `change_company_status` exists in the source but companies have no status column and the UI never sends it, so the node leaves it out. The choices come from `GET /reports/ajax-options?option_key=company_industries|company_types`, which includes values a site adds with a filter.
13. **n8n test, 2026-12-04.** The built node ran in a local n8n 2.50.6 against the lab site: credential test, contact, contact note, tag and list operations, the not-found and Pro errors, the New Contact trigger, and the dropdowns all passed. Two fixes came out of it: Tag and List Update now send the current title, slug and description for any the user left out, because FluentCRM clears the description otherwise; and the company dropdowns now give the Companies module hint on a 403. Custom contact fields (text, number, select) were also checked live: Create sends them under `custom_values`, and Update changes only the fields given.

