<div align="center">

# 📇 n8n-nodes-fluentcrm

### Your WordPress CRM, wired into every workflow.

**n8n-nodes-fluentcrm is an [n8n](https://n8n.io/) community node for [FluentCRM](https://fluentcrm.com/)**, the self-hosted CRM and email marketing plugin for WordPress. Add contacts from any form, tag them from any app, keep companies in sync, start email sequences, and react when contacts are added or changed — all from n8n, against the REST API on your own WordPress site.

[![CI](https://github.com/otaku-solutions/n8n-nodes-fluentcrm/actions/workflows/ci.yml/badge.svg)](https://github.com/otaku-solutions/n8n-nodes-fluentcrm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](#-license)
[![Status: beta](https://img.shields.io/badge/status-beta-orange)](CHANGELOG.md)
[![n8n: 2.46.1+](https://img.shields.io/badge/n8n-2.46.1%2B-EA4B71?logo=n8n&logoColor=white)](#-compatibility)
[![FluentCRM: 3.2.6+](https://img.shields.io/badge/FluentCRM-3.2.6%2B-7743E6)](https://fluentcrm.com/)
[![n8n community node](https://img.shields.io/badge/n8n-community%20node-111)](https://docs.n8n.io/integrations/community-nodes/)

</div>

---

> **Open source, and a template.** This node is the first of a family of n8n nodes for the WPManageNinja plugins (FluentCRM, FluentCart, FluentCommunity, FluentBoards). It follows n8n's community node guidelines line by line, so it doubles as a worked example for anyone building a verified n8n node for a WordPress plugin.

## ⚡ What it does

Drop the **FluentCRM** node into a workflow and pick a resource and an operation:

> _"Add everyone who fills in the Typeform to the Newsletter list."_ · _"Send the monthly newsletter to everyone tagged `Customer`."_ · _"Tag a contact `Customer` when Stripe takes a payment."_ · _"Start the onboarding sequence for new signups."_ · _"Post a Slack message when a contact unsubscribes."_

- **Contacts**: create, create or update by email, get, search, tag, add to lists, set custom fields, send a one-off email, track events.
- **Companies**: create, update, link contacts, bulk update category or type, keep notes.
- **Tags and lists**: full create, update, delete and bulk actions.
- **Automations**: create, publish and clone automations, save their steps from JSON, and see or manage the contacts in them.
- **Campaigns**: create and send email campaigns to lists and tags, schedule them, send a test, and read the stats.
- **Email templates**: create, copy and edit templates, and list the smart codes they can use.
- **Custom fields**: add, change, remove and regroup contact and company custom fields.
- **Email sequences and sequence emails** (FluentCRM Pro): build sequences, add or remove contacts, edit each email.
- **FluentCRM Pro**: dynamic segments, recurring campaigns, smart links, contact export, campaign resends, and SMS and WhatsApp campaigns, messages and conversations.
- **FluentCRM Trigger**: start a workflow when a contact is added or updated, starts an automation, or is sent an email, or the moment a FluentCRM Pro automation posts a contact.

The node also works as a **tool for n8n AI agents**, so an agent can look up or update contacts on its own.

---

## 💬 What a workflow looks like

One form submission → one contact, tagged and on a list → a clean record back in n8n.

<details>
<summary><b>"Add the form lead to FluentCRM and tag it"</b> (click to expand)</summary>

**Workflow:**

```
Form Trigger ──▶ FluentCRM · Contact · Create or Update ──▶ FluentCRM · Contact · Add Tags
```

**FluentCRM · Contact · Create or Update** matches the contact by email. If it's new, it's created; if it exists, it's updated; if nothing changed, it says so:

```json
{
	"action": "created",
	"id": 42,
	"email": "ada@example.com",
	"first_name": "Ada",
	"last_name": "Lovelace",
	"status": "subscribed"
}
```

**FluentCRM · Contact · Add Tags** then adds the `Lead` tag. Only the tags you pick are added; the contact's other tags stay as they are.

</details>

> Illustrative. Field values depend on your form and your FluentCRM setup. Creating a contact never sends a double opt-in email unless you turn on **Send Double Opt-In Email**.

---

## 🎯 Why this node?

- **🧩 Built for n8n, not wrapped.** Searchable dropdowns for contacts, tags, lists, companies, sequences and custom fields. Pick by list, by ID or by email.
- **✂️ Simplified output by default.** Get, Get Many, Create and Update return the fields you actually use; set **Output** to Raw for the full record, or Selected Fields to choose.
- **🛡️ Safe updates.** Update changes only the fields you set. Where FluentCRM requires a field on every update (titles, names, descriptions), the node reads the current value first, so nothing is wiped by accident.
- **🔁 Polling trigger that works on the free plugin.** No Pro licence and no webhook setup needed. The first check only records where to start, so old records don't flood the workflow.
- **🔐 WordPress application passwords.** No extra plugin, no API key add-on. Works with plain permalinks and with hosts that block PUT and DELETE.
- **💬 Clear errors.** Pro-only operations on a free site, a switched-off Companies module or a blocked `Authorization` header each get a message that says what to change, not a bare 404.
- **🤖 AI agent ready.** Usable as a tool by n8n AI agents.

---

## 🧠 How it works

```
            n8n workflow / AI agent
                      │
                      ▼
      ┌──────────────────────────────────┐
      │    FluentCRM node / Trigger      │   resource + operation,
      │  (declarative, n8n node-cli)     │   dropdowns, output
      └────────────────┬─────────────────┘
                       │ Basic auth: WordPress user + application password
                       ▼
      ┌──────────────────────────────────┐
      │   https://your-site.com/wp-json  │   or /?rest_route=…
      │        /fluent-crm/v2/…          │   for plain permalinks
      └────────────────┬─────────────────┘
                       ▼
              FluentCRM on your WordPress site
```

Each operation maps to one FluentCRM REST endpoint. A few operations need more than one call (Create or Update, safe Update, Sequence Email Create); the node makes those calls for you and returns one clean result. The trigger polls on the schedule you set and starts the workflow once per new or changed contact.

---

## 📦 Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package name is `n8n-nodes-fluentcrm`.

On a self-hosted n8n: **Settings > Community Nodes > Install**, then enter `n8n-nodes-fluentcrm`.

---

## 🛠️ Operations

**FluentCRM node**

| Resource                                  | Operations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contact                                   | Create, Create or Update, Bulk Create or Update, Delete, Delete Many, Get (by ID or email), Get Many, Search, Update, Add Tags, Remove Tags, Add to Lists, Remove From Lists, Set Property, Send Double Opt-In, Send Email, Track Event, Get Emails, Delete Emails, Get URL Clicks, Get Tracking Events, Get Purchase History, Get Form Submissions, Bulk Action, Get Adjacent Contact IDs, Save Quick Pins, Get Email Template Mock, Get Support Tickets, Get Info Widgets, Get Dynamic Item View, Get Profile Section, Save Profile Section; Pro: Export                                                                                                                                                                                                                                              |
| Contact Note                              | Create, Bulk Delete, Delete, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Tag                                       | Create, Bulk Create, Bulk Delete, Delete, Get, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| List                                      | Create, Bulk Create, Bulk Delete, Delete, Get, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Company                                   | Create, Bulk Delete, Bulk Update (category or type), Delete, Get (by ID, name, email or phone), Get Many, Search, Update, Add Contacts, Remove Contacts, Set Property, Search Unattached Contacts, Get Profile Section                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Company Note                              | Create, Bulk Delete, Delete, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Email Sequence (FluentCRM Pro)            | Create, Delete, Duplicate, Get, Get Many, Update, Add Contacts, Remove Contacts, Get Contacts, Delete Many, Get for Contact, Continue for Finished Contacts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Sequence Email (FluentCRM Pro)            | Create, Delete, Duplicate, Get, Get Many, Update (subject, body, preheader, wait time), Update Wait Time, Create or Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Custom Field                              | Create, Delete, Get Many, Rename Group, Update (for contacts or companies)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Template                                  | Create, Bulk Delete, Delete, Duplicate, Get, Get Many, Get Smart Codes, Update, Get Library Templates, Get Library Template, Get All Published, Set Status, Set Global Style                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Campaign                                  | Create, Create and Send, Bulk Delete, Delete, Duplicate, Estimate Recipients, Get, Get Emails, Get Many, Get Stats, Pause, Preview HTML, Resume, Schedule, Send Test, Set Recipients, Unschedule, Update, Add Labels, Remove Labels, Get Link Report, Get Unsubscribes, Get Revenue, Get Share URL, Update Title, Set Editor Step, Get Recipient Count, Get Recipients, Delete Emails, Get Sending Progress, Get Status, Resync Revenue, Get Email Preview; Pro: Resend Emails, Resend Failed Emails, Resend Unopened Emails, Tag Recipients, Get Latest Posts, Get Post Taxonomies, Get Products                                                                                                                                                                                                       |
| Automation                                | Create, Clone, Delete, Get, Get Many, Import, Save Steps, Set Status, Update Title, Change Trigger, Get Triggers, Get Report, Get Email Reports, Get Contacts, Get for Contact, Set Contact Status, Advance Contact, Remove Contacts, Add Labels, Remove Labels, Bulk Delete, Get Activities, Get Contact Progress, Get Templates, Create From Template, Bulk Set Status, Remove Contact Runs, Save Email Action, Update Sticky Note, Get Syncable Counts, Sync New Steps, Send Test Webhook                                                                                                                                                                                                                                                                                                            |
| Label                                     | Create, Delete, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Webhook (incoming)                        | Create, Delete, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Email Pattern                             | Create, Bulk Delete, Delete, Get, Get Many, Update, Get Categories, Create Category, Delete Category, Create (Block Format), Get Many (Block Format)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Report                                    | Get Dashboard Stats, Get Contacts by Status / List / Tag / Country, Get Contact Growth, Get Email Stats, Get Email Performance, Get Campaign Reports, Get Automations Overview, Get Automation Report, Get Email Log, Delete Email Log Entries, Get Recent Tags, Get Field Options, Get Lookup Options, Get Taxonomy Terms, Get Cascade Options, Get Advanced Report Providers, Get Archived Campaign Options, Ping; Pro: Campaign Calendar, Top Campaigns, Messaging Performance, Messaging Stats, Commerce Overview, Commerce Report                                                                                                                                                                                                                                                                  |
| Form                                      | Create, Get Entries, Get Entry, Get Many, Get Templates (needs Fluent Forms)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Global Search                             | Search (contacts, campaigns, automations, companies)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Help Article                              | Get, Get Many, Get Add-ons                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Import                                    | Upload CSV, Import Contacts From CSV, Import Companies From CSV, Get Sources, Get Source, Import From Source, Get Migrators, Verify Migrator Account, Get Migrator Mappings, Get Migrator Summary, Run Migrator Import                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Setting                                   | Get Compliance Settings, Get Cron Status, Get Double Opt-In Settings, Run Cron Job, Get / Update Global, Double Opt-In, Compliance, Auto-Subscribe, Feature and Abandoned Cart Settings, Preview Double Opt-In, Complete Setup Wizard, Install Plugin, Get Bounce Handler URLs, Get Old Log Counts, Delete Old Logs, Get / Repair Database Index Health, Get / Create / Delete REST API Keys, Get / Save Integrations, Get Archive Campaign Choices, Get / Export / Delete System Logs, Get / Export / Delete Audit Log, Get Audit Log Filters, Get MCP Status, Get MCP Config Snippet, Set MCP Tools, Install MCP Adapter, Enable FluentHub MCP; Pro: Get / Activate / Deactivate License, Get / Add / Update / Remove Manager, Get / Update SMS Settings, Disable SMS, Get / Update WhatsApp Settings |
| Abandoned Cart                            | Bulk Delete, Get Many, Get Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| AI                                        | Rewrite Text, Generate Email Body, Get Contact Summary, Get Settings, Update Settings, Get Models, Test Connection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| WordPress User                            | Get Many, Get Roles, Import to Contacts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dynamic Segment (FluentCRM Pro)           | Count Matching Contacts, Create, Delete, Duplicate, Get Condition Fields, Get Contacts, Get Counts, Get Many, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Email Editor                              | Create / Delete / Get / Get Many / Update Pattern, Get / Create Pattern Categories, Get Cart Products                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Recurring Campaign (FluentCRM Pro)        | Create, Delete, Duplicate, Get, Get Many, Change Status, Update Settings, Update Email Content, Update Labels, Add Labels to Many, Get Emails, Get Email, Update Email, Cancel or Restore Email                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Smart Link (FluentCRM Pro)                | Create, Delete, Get Many, Turn On, Update                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| SMS/WhatsApp Campaign (FluentCRM Pro)     | Create, Delete, Delete Many, Duplicate, Get, Get Many, Update, Schedule, Unschedule, Pause, Resume, Get Status, Get Processing State, Get Recipients, Get Recipient Count, Count Matching Contacts, Tag Recipients, Update Labels, Add Labels to Many, one-time audiences (Upload, Paste, Process, Activate, Get, Get Numbers, Clear)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| SMS/WhatsApp Message (FluentCRM Pro)      | Get Many, Delete Many, Resend, Send SMS, Send WhatsApp, Get Contact Messages, Get Contact WhatsApp Messages, Get Contact Stats, Get Contact WhatsApp Stats, Get Contact WhatsApp Window, Get / Update Contact Consent, Get Old SMS Move Status, Move Old SMS Messages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| SMS/WhatsApp Conversation (FluentCRM Pro) | Create, Find Recipients, Get Many, Get Messages, Link Contact, Mark as Read, Send Message, Update Consent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| SMS/WhatsApp Template (FluentCRM Pro)     | Check, Create, Delete, Get Many, Sync                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**FluentCRM Trigger** (polling)

| Event                      | Notes                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New Contact                | Starts once for each contact added since the last check.                                                                                                                                                      |
| Updated Contact            | Leaves out contacts that were just added, unless you turn on **Include New Contacts**.                                                                                                                        |
| Contact Entered Automation | Starts once for each contact that starts an automation. **Filters > Automations** limits it to the ones you pick.                                                                                             |
| New Email                  | Starts once for each email FluentCRM queues to a contact (campaign, automation, sequence and others). The item shows the email's status at the time of the check. **Filters > Email Types** limits the kinds. |

The first check after you activate the workflow only records where to start, so older records don't start it.

**FluentCRM Trigger** (webhook, FluentCRM Pro)

Set **Mode** to **Webhook (FluentCRM Pro)** to start the workflow the moment an automation reaches a step, with no polling. FluentCRM has no API to subscribe to events, so you add the step yourself:

1. In n8n, copy the trigger's **Production URL** and activate the workflow. The WordPress site must be able to reach that URL.
2. In FluentCRM, open an automation (any trigger: tag added, list added, form submitted and so on) and add the **Send Data to External Server** action.
3. Set **Data Send Method** to **POST**, paste the URL into **Remote URL**, and pick **Send as JSON** (form data works too).
4. Pick **Full Contact Data (Raw)** to get the whole contact, or **Custom Data** to send only the keys you map.
5. Recommended: set a **Webhook Secret** in the FluentCRM credential, choose **With Headers** in the step and add a header `X-N8n-Webhook-Secret` with the same value. The trigger then answers 401 to any post without it.

Each post starts the workflow once, with the posted data as the item.

- **Pro operations.** Operations marked FluentCRM Pro need the Pro add-on on your site. Without it, the node tells you so instead of failing with a 404.
- **Companies module.** Companies are an optional FluentCRM module. If it is off, FluentCRM refuses company requests and the node tells you where to turn it on; the node never turns it on itself.

<a id="credentials"></a>

---

## 🔑 Credentials

You need a WordPress user that can manage FluentCRM (on the free plugin this must be an Administrator) and an application password for that user.

1. In WordPress, go to **Users > Profile > Application Passwords**, enter a name such as `n8n` and click **Add New Application Password**. Copy the password.
2. In n8n, create a **FluentCRM API** credential:
   - **WordPress URL**: your site address, such as `https://example.com`. A pasted `/wp-json/...` or `/wp-admin/...` address is fine; it's trimmed.
   - **Username**: the WordPress login name (not the email).
   - **Application Password**: the password from step 1.
3. Click **Test**. n8n calls FluentCRM's `reports/ping` endpoint.

**Advanced settings**, for sites that need them:

- **URL Style**: choose **Plain Permalinks** if the site uses plain permalinks (`?p=123`). Requests then go to `/?rest_route=/fluent-crm/v2/...`.
- **Send PUT, PATCH and DELETE as POST**: turn on if the host or a firewall blocks those methods. Requests are sent as POST with an `X-HTTP-Method-Override` header.
- **REST Namespace**: change only if the site sets `FLUENTCRM_REST_NAMESPACE`.
- **Webhook Secret**: only for the trigger's webhook mode. See the webhook steps under Operations.

If the test fails with a 401 on Apache, the server may be dropping the `Authorization` header. Add this to `.htaccess`:

```
RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]
```

---

## ✅ Compatibility

|               | Version                                                               |
| ------------- | --------------------------------------------------------------------- |
| n8n           | 2.46.1 or later                                                       |
| FluentCRM     | 3.2.6 or later (tested on 3.3.5)                                      |
| FluentCRM Pro | Needed only for operations marked FluentCRM Pro (tested on Pro 3.3.5) |
| n8n-workflow  | Tested with 3.4.1                                                     |

The node is at version 2 since 0.6.0 (the trigger since 0.6.1): optional fields sit in collections (Options, Filters, Additional Fields). Workflows saved with version 1 keep their old fields and behaviour.

---

## 🧭 Usage

- **Create or Update** matches the contact by email. It returns `action` (`created`, `updated` or `unchanged`) with the contact's ID, email and status.
- **Custom Fields** on contact create and update are chosen from the fields defined in FluentCRM. For checkbox and multi-select fields, separate values with commas.
- **Add Tags**, **Remove Tags**, **Add to Lists** and **Remove From Lists** change only the tags or lists you pick; the contact's others stay as they are.
- **Get** for a contact or company has an **If No Contact Found** / **If No Company Found** option: stop with a message (the default) or output nothing and carry on.
- **Get Many** for contacts can be filtered by company.
- **Delete Many**, **Bulk Delete**, **Bulk Update**, **Add Contacts** and **Remove Contacts** take IDs separated by commas, e.g. `12, 15, 40`, and return how many records they acted on.
- **Send Email** sends a one-off email to one contact. FluentCRM only sends it to contacts whose status is Subscribed or Transactional.
- **Track Event** needs event tracking turned on in **FluentCRM > Settings > Experimental Features**.
- **Set Property** changes one field (status, contact type, photo, company or SMS status) on several contacts at once.
- **Add Contacts** on an email sequence starts it for everyone in the lists and tags you pick, minus any you exclude. Contacts already in the sequence are skipped.
- **Custom Field** Create, Update and Delete keep every other field. FluentCRM saves all custom fields at once, so the node reads the current fields first. Deleting a field removes its definition, not the values stored on records.
- **Create and Send** for a campaign creates it, sets its subject, body and recipients, and sends it now or schedules it. If a step fails, the message says which one, and the draft stays in FluentCRM. Schedule times are in the WordPress site's time zone.
- **Save Steps** for an automation takes the steps, trigger settings and status as JSON and replaces the current steps. Contacts enter an automation through its trigger; FluentCRM has no call to add one directly.
- Campaigns go only to subscribed contacts. **Set Recipients** fails if no subscribed contact matches the lists and tags.
- **Report** date ranges are in the site's time zone; leave **From** and **To** empty for the last 30 days. Growth and email stats return a total plus the count for each day.
- **Import to Contacts** for WordPress users imports every user with the chosen roles, 100 per request, and returns how many there were.
- **Abandoned Cart** needs abandoned cart tracking turned on in FluentCRM with a connected store.
- **Webhook** is FluentCRM's incoming webhook: Create returns a URL that creates or updates a contact when data is posted to it. It does not notify n8n of anything.
- **Return All** follows FluentCRM's pages for you. A few calls can't page in FluentCRM (Search Unattached Contacts, WordPress User Get Many, Get Archived Campaign Options, up to 100; Get Cart Products, up to 20), so they have only **Limit**.
- **Update** for a tag, list, label, webhook, company, email sequence, template, email pattern or campaign changes only the fields you set. The node reads the current title or name first because FluentCRM requires it on every update.

---

## 🗺️ Roadmap

- 🪝 **Self-setup webhook trigger**: let the node add its own automation step on activation (FluentCRM Pro).
- 🔎 **Dynamic segments, smart links, labels** and the rest of the FluentCRM REST API.
- ☁️ **n8n verification**, so the node can be installed on n8n Cloud.

See [CHANGELOG.md](CHANGELOG.md) for what each release adds.

---

## ❓ FAQ

- **Do I need FluentCRM Pro?** No. Only the operations marked FluentCRM Pro need it (sequences, dynamic segments, recurring campaigns, smart links, SMS and WhatsApp, and a few extras); everything else works on the free plugin, including the trigger. SMS and WhatsApp operations also need the Messaging feature and the channel turned on.
- **Does creating a contact send an email?** No. A double opt-in email goes out only if you turn on **Send Double Opt-In Email** or run **Send Double Opt-In**.
- **Which WordPress user should I use?** One that can manage FluentCRM. On the free plugin that means an Administrator. Use an application password, never the account's login password.
- **My site uses plain permalinks. Will it work?** Yes. Set **URL Style** to **Plain Permalinks** in the credential.
- **My host blocks PUT and DELETE.** Turn on **Send PUT, PATCH and DELETE as POST** in the credential.
- **Can I use it on n8n Cloud?** Once the node is verified by n8n. Until then, install it on a self-hosted n8n.
- **Can an AI agent use it?** Yes. Add the FluentCRM node as a tool on an n8n AI Agent. Leave **Output** on Simplified, or pick Selected Fields, so the agent gets only the fields it needs instead of the whole record.
- **Where does my data go?** Straight from your n8n to your WordPress site. The node calls no other service.

---

## 🤝 Contributing

Issues and pull requests are welcome. The developer docs live in [`CLAUDE.md`](CLAUDE.md), [`AGENTS.md`](AGENTS.md) and [`docs/`](docs/): the FluentCRM API research in [`docs/research/fluentcrm-api.md`](docs/research/fluentcrm-api.md) and the n8n compliance checklist in [`docs/n8n-node-checklist.md`](docs/n8n-node-checklist.md). **The README is for orientation; the docs are for working in the code.**

```bash
npm install
npm run dev     # n8n with the node loaded, hot reload, http://localhost:5678
npm run build && npm run lint && npm test
```

Issue tracking runs on **bd (beads)**: `bd ready` to find work, `bd create` to file it.

---

## 🙏 Acknowledgments

- **[FluentCRM](https://fluentcrm.com/)** by WPManageNinja: the CRM and its [REST API](https://developers.fluentcrm.com/rest-api).
- **[n8n](https://n8n.io/)**: the workflow platform, the [`@n8n/node-cli`](https://docs.n8n.io/integrations/creating-nodes/build/n8n-node/) toolchain and the [community node guidelines](https://docs.n8n.io/integrations/creating-nodes/build/reference/ux-guidelines/).
- **[WordPress](https://wordpress.org/)**: [application passwords](https://make.wordpress.org/core/2020/11/05/application-passwords-integration-guide/) and the REST API.

---

## 📜 License

**MIT.** See [LICENSE](LICENSE). Copyright © 2026 Otaku Solutions.

Version history is in [CHANGELOG.md](CHANGELOG.md). Questions: **hello@otakusolutions.io**.
