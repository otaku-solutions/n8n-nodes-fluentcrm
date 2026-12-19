import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { getManyFields, markSuccess, operationRouting } from '../../shared/routing';
import { fluentApiRequest } from '../../shared/transport';
import { movedIntoCollection, optionalParameter } from '../../shared/versioning';

/**
 * Setting routes beyond the read-only basics: global, double opt-in, compliance,
 * auto-subscribe, feature and abandoned cart settings, the setup wizard and plugin
 * installers, REST keys, integrations, old-log cleanup, database index health,
 * system logs and the audit log.
 * Routes: GET/PUT /setting, POST /setting/complete-installation, PUT /setting/double-optin,
 * POST /setting/double-optin/preview, POST /setting/install-{plugin},
 * GET /setting/bounce_configs, GET/POST /setting/auto_subscribe_settings,
 * GET/DELETE /setting/old_logs, GET /setting/db-index-health,
 * POST /setting/db-index-health/repair, GET/POST/DELETE /setting/rest-keys,
 * GET/POST /setting/integrations, POST /setting/compliance, GET/POST /setting/experiments,
 * GET /setting/experiments/campaigns, GET /setting/system-logs,
 * GET /setting/system-logs/export, DELETE /setting/system-logs/reset,
 * GET/DELETE /setting/audit-logs, GET /setting/audit-logs/filters,
 * POST /setting/audit-logs/export, GET/POST /setting/abandon-cart, GET /mcp/status,
 * POST /mcp/toggle, POST /mcp/install-adapter, POST /mcp/hub/enable, GET /mcp/config-snippet.
 * Not offered: /setting/test (a developer echo route) and POST /setting/reset_db, which
 * only works with the FLUENTCRM_IS_DEV_FEATURES constant and wipes every CRM table.
 */

const show = (operation: string[]) => ({ resource: ['setting'], operation });

const SETTINGS_HINT = 'Changing settings needs an Administrator account.';

function parseJson(context: IExecuteSingleFunctions, name: string, label: string): IDataObject {
	const raw = context.getNodeParameter(name, '{}');
	let value: unknown = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw || '{}');
		} catch {
			value = undefined;
		}
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new NodeOperationError(context.getNode(), `'${label}' isn't a JSON object`, {
			description: `Give a JSON object in '${label}'.`,
		});
	}
	return value as IDataObject;
}

function withQuery(requestOptions: IHttpRequestOptions, extra: IDataObject): IHttpRequestOptions {
	return { ...requestOptions, qs: { ...((requestOptions.qs as IDataObject) ?? {}), ...extra } };
}

/** `['a', 'b']` → `{ 'key[0]': 'a', 'key[1]': 'b' }`, the PHP array form FluentCRM reads. */
function arrayQuery(key: string, values: string[]): IDataObject {
	const out: IDataObject = {};
	values.forEach((value, index) => (out[`${key}[${index}]`] = value));
	return out;
}

/** preSend for Get Global Settings: `settings_keys[]`. */
export async function globalSettingsQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const keys = this.getNodeParameter('settingsKeys', []) as string[];
	return withQuery(requestOptions, arrayQuery('settings_keys', keys));
}

/** preSend for Update Global Settings: `{settings: {email_settings|business_settings: …}}`. */
export async function globalSettingsBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return { ...requestOptions, body: { settings: parseJson(this, 'globalSettings', 'Settings') } };
}

/** preSend for Complete Setup Wizard. */
export async function wizardBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const yes = (name: string) =>
		optionalParameter(this, name, 'completeSetupOptions', false) ? 'yes' : 'no';
	const body: IDataObject = {
		install_fluentform: yes('installFluentForms'),
		install_fluentcart: yes('installFluentCart'),
		share_essentials: yes('shareEssentials'),
	};
	const email = optionalParameter(this, 'optinEmail', 'completeSetupOptions', '');
	if (email) body.optin_email = email;
	return { ...requestOptions, body };
}

/** preSend for Update Double Opt-In Settings: `{settings, list_id?, global_double_optin?}`. */
export async function doubleOptinBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const body: IDataObject = { settings: parseJson(this, 'doubleOptinSettings', 'Settings') };
	const listId = optionalParameter<string | number>(
		this,
		'doubleOptinListId',
		'updateDoubleOptinOptions',
		'',
	);
	if (listId !== '' && listId !== 0) {
		body.list_id = listId;
		const mode = optionalParameter(this, 'listDoubleOptin', 'updateDoubleOptinOptions', '');
		if (mode) body.global_double_optin = mode;
	}
	return { ...requestOptions, body };
}

/** preSend for Preview Double Opt-In: `{settings, contact_id, target}`. */
export async function doubleOptinPreviewBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		body: {
			settings: parseJson(this, 'doubleOptinSettings', 'Settings'),
			contact_id: this.getNodeParameter('previewContactId', 0),
			target: this.getNodeParameter('previewTarget', 'email'),
		},
	};
}

/** preSend: the JSON parameter is the whole request body. */
export function jsonBody(name: string, label: string) {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return { ...requestOptions, body: parseJson(this, name, label) };
	};
}

/**
 * preSend for Update Abandoned Cart Settings. FluentCRM saves only the keys it is sent and
 * drops the rest, so the current settings are read first and the changes merged over them.
 */
export async function abandonedCartSettingsBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const changes = parseJson(this, 'abandonedCartSettings', 'Settings');
	const current = (await fluentApiRequest.call(
		this,
		'GET',
		'/setting/abandon-cart',
	)) as IDataObject;
	const settings = { ...((current.settings as IDataObject) ?? {}), ...changes };
	return { ...requestOptions, body: { settings } };
}

/**
 * preSend for Update Auto-Subscribe Settings. FluentCRM overwrites every group, and empties
 * the ones it isn't sent, so the current groups are read first and the changes merged in.
 */
export async function autoSubscribeBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const changes = parseJson(this, 'autoSubscribeSettings', 'Settings');
	const current = (await fluentApiRequest.call(
		this,
		'GET',
		'/setting/auto_subscribe_settings',
	)) as IDataObject;
	return { ...requestOptions, body: { ...current, ...changes } };
}

/** preSend for Get Old Log Counts: `days_before` and `selected_logs[]` in the query. */
export async function oldLogsQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return withQuery(requestOptions, {
		days_before: this.getNodeParameter('daysBefore', 30),
		...arrayQuery('selected_logs', this.getNodeParameter('selectedLogs', []) as string[]),
	});
}

/** preSend for Delete Old Logs: the same values, in the body. */
export async function oldLogsBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		body: {
			days_before: this.getNodeParameter('daysBefore', 30),
			selected_logs: this.getNodeParameter('selectedLogs', []),
		},
	};
}

/** preSend for Save Integration: `{provider, action, …settings}`. */
export async function integrationBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		body: {
			...parseJson(this, 'integrationSettings', 'Settings'),
			provider: this.getNodeParameter('integrationProvider'),
			action: this.getNodeParameter('integrationAction', 'save'),
		},
	};
}

/** postReceive: `{key: {...}}` at `property` → one item per entry, with its key. */
export function keyedItems(property: string) {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
	): Promise<INodeExecutionData[]> {
		const map = (items[0]?.json[property] as IDataObject | undefined) ?? {};
		return Object.entries(map).map(([key, value]) => ({
			json: { key, ...((value as IDataObject) ?? {}) },
		}));
	};
}

/** postReceive: the array at `property` → one item per entry. */
export function listItems(property: string) {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
	): Promise<INodeExecutionData[]> {
		const list = items[0]?.json[property];
		return Array.isArray(list) ? (list as IDataObject[]).map((json) => ({ json })) : [];
	};
}

function auditFilters(context: IExecuteSingleFunctions): IDataObject {
	const filters = context.getNodeParameter('auditFilters', {}) as IDataObject;
	const qs: IDataObject = {};
	const pairs: Array<[string, string]> = [
		['action', 'action'],
		['group', 'group'],
		['objectId', 'object_id'],
		['objectType', 'object_type'],
		['search', 'search'],
		['severity', 'severity'],
		['userId', 'user_id'],
	];
	for (const [name, key] of pairs) if (filters[name]) qs[key] = filters[name];
	if (filters.dateFrom) qs.date_from = String(filters.dateFrom).slice(0, 10);
	if (filters.dateTo) qs.date_to = String(filters.dateTo).slice(0, 10);
	if (Array.isArray(filters.source) && filters.source.length) {
		Object.assign(qs, arrayQuery('source', filters.source as string[]));
	}
	return qs;
}

/** preSend for Get Audit Log and Export Audit Log: the filters in the query string. */
export async function auditLogQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const qs = auditFilters(this);
	if ((this.getNodeParameter('operation') as string) === 'getAuditLogs') {
		const returnAll = this.getNodeParameter('returnAll', false) as boolean;
		const limit = Number(this.getNodeParameter('limit', 50));
		qs.per_page = returnAll ? 100 : Math.min(100, Math.max(10, limit));
	}
	return withQuery(requestOptions, qs);
}

/**
 * postReceive for Get Audit Log: one item per entry. The log pages by cursor
 * (`has_more`, `next_cursor`), so Return All keeps asking until `has_more` is false.
 */
export async function auditLogItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	let page = items[0]?.json ?? {};
	const out: IDataObject[] = Array.isArray(page.logs) ? [...(page.logs as IDataObject[])] : [];
	const returnAll = this.getNodeParameter('returnAll', false) as boolean;
	const qs = { ...auditFilters(this), per_page: 100 };
	while (returnAll && page.has_more && page.next_cursor) {
		page = (await fluentApiRequest.call(this, 'GET', '/setting/audit-logs', {
			...qs,
			cursor: page.next_cursor,
		})) as IDataObject;
		if (Array.isArray(page.logs)) out.push(...(page.logs as IDataObject[]));
	}
	const limited = returnAll ? out : out.slice(0, Number(this.getNodeParameter('limit', 50)));
	return limited.map((json) => ({ json }));
}

/** postReceive for the exports: the CSV FluentCRM streams, as a binary file. */
export function csvFile(fileName: string) {
	return async function (
		this: IExecuteSingleFunctions,
		_items: INodeExecutionData[],
		response: IN8nHttpFullResponse,
	): Promise<INodeExecutionData[]> {
		const raw = response.body;
		const buffer = Buffer.isBuffer(raw)
			? raw
			: Buffer.from(typeof raw === 'string' ? raw : JSON.stringify(raw ?? ''));
		if (response.statusCode >= 300) {
			let body: JsonObject = {};
			try {
				body = JSON.parse(buffer.toString('utf8')) as JsonObject;
			} catch {
				body = { message: buffer.toString('utf8').slice(0, 200) };
			}
			throw new NodeApiError(this.getNode(), body, {
				message: `${typeof body.message === 'string' ? body.message : `FluentCRM answered ${response.statusCode}`} [item ${this.getItemIndex()}]`,
				httpCode: String(response.statusCode),
			});
		}
		const binary = await this.helpers.prepareBinaryData(buffer, fileName, 'text/csv');
		return [{ json: { fileName }, binary: { data: binary } }];
	};
}

function csvRouting(
	method: 'GET' | 'POST',
	path: string,
	fileName: string,
	preSend = [auditLogQuery],
) {
	return {
		request: { method, url: path, encoding: 'arraybuffer' as const, json: false },
		send: { preSend },
		output: { postReceive: [csvFile(fileName)] },
	};
}

export const moreSettingOperations: INodePropertyOptions[] = [
	{
		name: 'Enable FluentHub MCP',
		value: 'enableMcpHub',
		action: 'Enable FluentHub MCP',
		description: 'Turn on the FluentHub MCP server, or a Fluent plugin on it. Needs FluentHub.',
		routing: operationRouting({ method: 'POST', path: '/mcp/hub/enable' }),
	},
	{
		name: 'Get MCP Config Snippet',
		value: 'getMcpSnippet',
		action: 'Get MCP config snippet',
		description:
			"Get the setup command or config that connects an AI app to FluentCRM's MCP server",
		routing: operationRouting({ method: 'GET', path: '/mcp/config-snippet' }),
	},
	{
		name: 'Get MCP Status',
		value: 'getMcpStatus',
		action: 'Get MCP status',
		description: "Check FluentCRM's MCP server: whether it is on, its endpoint and its tools",
		routing: operationRouting({ method: 'GET', path: '/mcp/status' }),
	},
	{
		name: 'Install MCP Adapter',
		value: 'installMcpAdapter',
		action: 'Install MCP adapter',
		description: 'Install and activate the WordPress MCP adapter plugin FluentCRM uses',
		routing: operationRouting({
			method: 'POST',
			path: '/mcp/install-adapter',
			hint: 'Installing plugins needs a user who can install plugins.',
		}),
	},
	{
		name: 'Set MCP Tools',
		value: 'toggleMcp',
		action: 'Set MCP tools',
		description: "Turn FluentCRM's MCP tools on or off",
		routing: operationRouting({ method: 'POST', path: '/mcp/toggle' }),
	},
	{
		name: 'Complete Setup Wizard',
		value: 'completeSetup',
		action: 'Complete setup wizard',
		description: 'Finish the first-run wizard, optionally installing Fluent Forms or FluentCart',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/complete-installation',
			preSend: [wizardBody],
			hint: SETTINGS_HINT,
		}),
	},
	{
		name: 'Create REST API Key',
		value: 'createRestKey',
		action: 'Create REST API key',
		description:
			'Create an application password for a WordPress user with FluentCRM access. The output holds the password.',
		routing: operationRouting({ method: 'POST', path: '/setting/rest-keys', hint: SETTINGS_HINT }),
	},
	{
		name: 'Delete Audit Log Entries',
		value: 'purgeAuditLogs',
		action: 'Delete audit log entries',
		description: 'Permanently remove audit log entries older than a date',
		routing: operationRouting({ method: 'DELETE', path: '/setting/audit-logs' }),
	},
	{
		name: 'Delete Old Logs',
		value: 'deleteOldLogs',
		action: 'Delete old logs',
		description:
			"Permanently remove old email history, opens, clicks or system logs, up to 10,000 rows a run. Run again while 'has_more' is true.",
		routing: operationRouting({
			method: 'DELETE',
			path: '/setting/old_logs',
			preSend: [oldLogsBody],
		}),
	},
	{
		name: 'Delete REST API Key',
		value: 'deleteRestKey',
		action: 'Delete REST API key',
		description: "Revoke an application password made with 'Create REST API Key'",
		routing: operationRouting({
			method: 'DELETE',
			path: '/setting/rest-keys',
			hint: SETTINGS_HINT,
		}),
	},
	{
		name: 'Delete System Logs',
		value: 'resetSystemLogs',
		action: 'Delete system logs',
		description: "Permanently remove every entry in FluentCRM's system log",
		routing: operationRouting({ method: 'DELETE', path: '/setting/system-logs/reset' }),
	},
	{
		name: 'Export Audit Log',
		value: 'exportAuditLogs',
		action: 'Export audit log',
		description: 'Download the audit log as a CSV file, with the same filters as Get Audit Log',
		routing: csvRouting('POST', '/setting/audit-logs/export', 'fluentcrm-audit-log.csv'),
	},
	{
		name: 'Export System Logs',
		value: 'exportSystemLogs',
		action: 'Export system logs',
		description: 'Download the system log as a CSV file',
		routing: csvRouting('GET', '/setting/system-logs/export', 'fluentcrm-system-logs.csv', [
			async function (this: IExecuteSingleFunctions, requestOptions: IHttpRequestOptions) {
				const qs: IDataObject = {
					range: optionalParameter(this, 'exportRange', 'exportSystemLogsOptions', 'all'),
				};
				const search = optionalParameter(this, 'logSearch', 'exportSystemLogsOptions', '');
				if (search) qs.search = search;
				return withQuery(requestOptions, qs);
			},
		]),
	},
	{
		name: 'Get Abandoned Cart Settings',
		value: 'getAbandonedCartSettings',
		action: 'Get abandoned cart settings',
		description: 'Read how abandoned carts are captured and when they count as lost',
		routing: operationRouting({ method: 'GET', path: '/setting/abandon-cart' }),
	},
	{
		name: 'Get Archive Campaign Choices',
		value: 'getArchiveCampaigns',
		action: 'Get archive campaign choices',
		description: 'List the campaigns that can be picked for the public campaign archive',
		routing: operationRouting({
			method: 'GET',
			path: '/setting/experiments/campaigns',
			postReceive: [listItems('campaigns')],
		}),
	},
	{
		name: 'Get Audit Log',
		value: 'getAuditLogs',
		action: 'Get audit log',
		description:
			'List who changed what in FluentCRM, newest first. The audit log must be turned on.',
		routing: operationRouting({
			method: 'GET',
			path: '/setting/audit-logs',
			preSend: [auditLogQuery],
			postReceive: [auditLogItems],
		}),
	},
	{
		name: 'Get Audit Log Filters',
		value: 'getAuditLogFilters',
		action: 'Get audit log filters',
		description: 'List the event types, users and sources the audit log can be filtered by',
		routing: operationRouting({ method: 'GET', path: '/setting/audit-logs/filters' }),
	},
	{
		name: 'Get Auto-Subscribe Settings',
		value: 'getAutoSubscribe',
		action: 'Get auto subscribe settings',
		description:
			'Read how WordPress sign-ups, comments, user sync and store checkouts add contacts',
		routing: operationRouting({ method: 'GET', path: '/setting/auto_subscribe_settings' }),
	},
	{
		name: 'Get Bounce Handler URLs',
		value: 'getBounceHandlers',
		action: 'Get bounce handler URLs',
		description: 'List the webhook URLs email services call to report bounces and complaints',
		routing: operationRouting({
			method: 'GET',
			path: '/setting/bounce_configs',
			postReceive: [keyedItems('bounce_settings')],
		}),
	},
	{
		name: 'Get Database Index Health',
		value: 'getDbIndexHealth',
		action: 'Get database index health',
		description: "Check that FluentCRM's database indexes are in place",
		routing: operationRouting({
			method: 'GET',
			path: '/setting/db-index-health',
			postReceive: [listItems('indexes')],
		}),
	},
	{
		name: 'Get Feature Settings',
		value: 'getExperiments',
		action: 'Get feature settings',
		description:
			'Read the optional modules and features, such as companies, the campaign archive and the audit log',
		routing: operationRouting({
			method: 'GET',
			path: '/setting/experiments',
			rootProperty: 'settings',
		}),
	},
	{
		name: 'Get Global Settings',
		value: 'getGlobal',
		action: 'Get global settings',
		description: 'Read the email and business settings',
		routing: operationRouting({
			method: 'GET',
			path: '/setting',
			preSend: [globalSettingsQuery],
		}),
	},
	{
		name: 'Get Integrations',
		value: 'getIntegrations',
		action: 'Get integrations',
		description: 'List the plugins FluentCRM integrates with and whether each is active',
		routing: operationRouting({
			method: 'GET',
			path: '/setting/integrations',
			postReceive: [keyedItems('integrations')],
		}),
	},
	{
		name: 'Get Old Log Counts',
		value: 'getOldLogCounts',
		action: 'Get old log counts',
		description: "Count the log rows 'Delete Old Logs' would remove",
		routing: operationRouting({
			method: 'GET',
			path: '/setting/old_logs',
			preSend: [oldLogsQuery],
			postReceive: [listItems('log_counts')],
		}),
	},
	{
		name: 'Get REST API Keys',
		value: 'getRestKeys',
		action: 'Get REST API keys',
		description:
			'List the application passwords made for FluentCRM, and the users who can have one',
		routing: operationRouting({ method: 'GET', path: '/setting/rest-keys' }),
	},
	{
		name: 'Get System Logs',
		value: 'getSystemLogs',
		action: 'Get system logs',
		description: "List FluentCRM's system log, newest first. System logs must be turned on.",
		routing: operationRouting({
			method: 'GET',
			path: '/setting/system-logs',
			rootProperty: 'logs.data',
		}),
	},
	{
		name: 'Install Plugin',
		value: 'installPlugin',
		action: 'Install plugin',
		description: 'Install and activate a companion plugin from WordPress.org',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/install-{companionPlugin}',
			hint: 'Installing plugins needs a user who can install plugins.',
		}),
	},
	{
		name: 'Preview Double Opt-In',
		value: 'previewDoubleOptin',
		action: 'Preview double opt in',
		description: 'Render the confirmation email or the after-confirmation page for a contact',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/double-optin/preview',
			preSend: [doubleOptinPreviewBody],
		}),
	},
	{
		name: 'Repair Database Indexes',
		value: 'repairDbIndexes',
		action: 'Repair database indexes',
		description: 'Add any missing FluentCRM database indexes, cleaning up duplicates first',
		routing: operationRouting({ method: 'POST', path: '/setting/db-index-health/repair' }),
	},
	{
		name: 'Save Integration',
		value: 'saveIntegration',
		action: 'Save integration',
		description: "Save or sync an integration's settings, by provider key from 'Get Integrations'",
		routing: operationRouting({
			method: 'POST',
			path: '/setting/integrations',
			preSend: [integrationBody],
		}),
	},
	{
		name: 'Update Abandoned Cart Settings',
		value: 'updateAbandonedCartSettings',
		action: 'Update abandoned cart settings',
		description: 'Change abandoned cart settings. Keys you leave out keep their current values.',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/abandon-cart',
			preSend: [abandonedCartSettingsBody],
			rootProperty: 'settings',
		}),
	},
	{
		name: 'Update Auto-Subscribe Settings',
		value: 'updateAutoSubscribe',
		action: 'Update auto subscribe settings',
		description:
			'Change how WordPress sign-ups, comments, user sync and checkouts add contacts. Groups you leave out keep their values.',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/auto_subscribe_settings',
			preSend: [autoSubscribeBody],
		}),
	},
	{
		name: 'Update Compliance Settings',
		value: 'updateCompliance',
		action: 'Update compliance settings',
		description: 'Change privacy and tracking settings. Keys you leave out keep their values.',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/compliance',
			preSend: [jsonBody('complianceSettings', 'Settings')],
		}),
	},
	{
		name: 'Update Double Opt-In Settings',
		value: 'updateDoubleOptin',
		action: 'Update double opt in settings',
		description: 'Change the confirmation email, for the whole site or for one list',
		routing: operationRouting({
			method: 'PUT',
			path: '/setting/double-optin',
			preSend: [doubleOptinBody],
		}),
	},
	{
		name: 'Update Feature Settings',
		value: 'updateExperiments',
		action: 'Update feature settings',
		description:
			'Turn optional modules and features on or off. Keys you leave out keep their values.',
		routing: operationRouting({
			method: 'POST',
			path: '/setting/experiments',
			preSend: [jsonBody('featureSettings', 'Settings')],
		}),
	},
	{
		name: 'Update Global Settings',
		value: 'updateGlobal',
		action: 'Update global settings',
		description:
			'Replace the email or business settings. Each top-level key you send replaces that whole group.',
		routing: operationRouting({
			method: 'PUT',
			path: '/setting',
			preSend: [globalSettingsBody],
			postReceive: [markSuccess],
		}),
	},
];

const SETTINGS_KEYS = [
	{ name: 'Business Settings', value: 'business_settings' },
	{ name: 'Email Settings', value: 'email_settings' },
];

export const moreSettingFields: INodeProperties[] = [
	{
		displayName: 'Options',
		name: 'mcpSnippetOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getMcpSnippet']) },
		options: [
			{
				displayName: 'Local Development',
				name: 'localDev',
				type: 'options',
				options: [
					{ name: 'Yes', value: 'yes', description: 'Build the snippet for a local development site' },
					{ name: 'No', value: 'no', description: 'Build the snippet for a public site' },
				],
				default: 'yes',
				description: 'Whether the site is a local development site. FluentCRM detects it when this is not set.',
				routing: { send: { type: 'query', property: 'local_dev' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'fieldDefinitionOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getAutoSubscribe', 'getIntegrations']) },
		options: [
			{
				displayName: 'Include Form Fields',
				name: 'includeFields',
				type: 'boolean',
				default: false,
				description: 'Whether to add the settings form field definitions to the output',
				routing: {
					send: { type: 'query', property: 'with', value: '={{ $value ? ["fields"] : [] }}' },
				},
			},
		],
	},
	{
		displayName: 'MCP Tools On',
		name: 'mcpEnabled',
		type: 'boolean',
		default: true,
		description: "Whether FluentCRM's MCP tools are on",
		displayOptions: { show: show(['toggleMcp']) },
		routing: {
			send: { type: 'body', property: 'mcp_enabled', value: '={{ $value ? "yes" : "no" }}' },
		},
	},
	{
		displayName: 'Target',
		name: 'mcpHubTarget',
		type: 'string',
		default: 'hub',
		description:
			"'hub' for the FluentHub MCP server itself, or a Fluent plugin's slug to turn on its tools there",
		displayOptions: { show: show(['enableMcpHub']) },
		routing: { send: { type: 'body', property: 'target' } },
	},
	{
		displayName: 'AI App',
		name: 'mcpClient',
		type: 'options',
		default: 'claude-code',
		description: 'Which app the snippet is for',
		options: [
			{ name: 'Claude Code', value: 'claude-code' },
			{ name: 'Claude Desktop', value: 'claude-desktop' },
			{ name: 'Codex', value: 'codex' },
			{ name: 'Cursor', value: 'cursor' },
			{ name: 'Other HTTP Client', value: 'generic' },
		],
		displayOptions: { show: show(['getMcpSnippet']) },
		routing: { send: { type: 'query', property: 'client' } },
	},
	{
		displayName: 'Settings Groups',
		name: 'settingsKeys',
		type: 'multiOptions',
		required: true,
		default: ['email_settings', 'business_settings'],
		description: 'Which groups of settings to return',
		options: SETTINGS_KEYS,
		displayOptions: { show: show(['getGlobal']) },
	},
	{
		displayName: 'Settings',
		name: 'globalSettings',
		type: 'json',
		required: true,
		default: '{\n  "business_settings": {}\n}',
		description:
			"The groups to save, keyed 'email_settings' or 'business_settings'. Get the current values with 'Get Global Settings'. An email footer must keep the unsubscribe or manage-subscription link.",
		displayOptions: { show: show(['updateGlobal']) },
	},
	...movedIntoCollection({
		collection: 'completeSetupOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['completeSetup']),
		moved: [
			{
				displayName: 'Install Fluent Forms',
				name: 'installFluentForms',
				type: 'boolean',
				default: false,
				description: 'Whether to install and activate Fluent Forms',
				displayOptions: { show: show(['completeSetup']) },
			},
			{
				displayName: 'Install FluentCart',
				name: 'installFluentCart',
				type: 'boolean',
				default: false,
				description: 'Whether to install and activate FluentCart',
				displayOptions: { show: show(['completeSetup']) },
			},
			{
				displayName: 'Share Essentials',
				name: 'shareEssentials',
				type: 'boolean',
				default: false,
				description: 'Whether to share non-sensitive usage data with the FluentCRM team',
				displayOptions: { show: show(['completeSetup']) },
			},
			{
				displayName: 'Opt-In Email',
				name: 'optinEmail',
				type: 'string',
				placeholder: 'e.g. name@example.com',
				default: '',
				description:
					'An email address to send to the FluentCRM team for product news. Leave empty to share none.',
				displayOptions: { show: show(['completeSetup']) },
			},
		],
	}),
	{
		displayName: 'Settings',
		name: 'doubleOptinSettings',
		type: 'json',
		required: true,
		default:
			'{\n  "email_subject": "Please confirm your subscription",\n  "email_body": "<p>Please confirm: {{crm.activate_button|Confirm Subscription}}</p>",\n  "after_confirm_message": "<p>Thanks for confirming.</p>"\n}',
		description:
			"The double opt-in settings as JSON: email_subject, email_body (must hold the activation button), after_confirm_message, and the rest from 'Get Double Opt-In Settings'",
		displayOptions: { show: show(['updateDoubleOptin', 'previewDoubleOptin']) },
	},
	...movedIntoCollection({
		collection: 'updateDoubleOptinOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['updateDoubleOptin']),
		moved: [
			{
				displayName: 'List ID',
				name: 'doubleOptinListId',
				type: 'string',
				default: '',
				placeholder: 'e.g. 7',
				description:
					'Save the settings for this list only. Leave empty for the site-wide settings.',
				displayOptions: { show: show(['updateDoubleOptin']) },
			},
			{
				displayName: 'List Uses',
				name: 'listDoubleOptin',
				type: 'options',
				default: '',
				description: 'For a list: whether it uses its own email or the site-wide one',
				options: [
					{ name: 'Leave Unchanged', value: '' },
					{ name: 'Its Own Email', value: 'no' },
					{ name: 'The Site-Wide Email', value: 'yes' },
				],
				displayOptions: { show: show(['updateDoubleOptin']) },
			},
		],
	}),
	{
		displayName: 'Contact ID',
		name: 'previewContactId',
		type: 'number',
		required: true,
		default: 0,
		description: 'The contact whose details fill in the preview',
		displayOptions: { show: show(['previewDoubleOptin']) },
	},
	{
		displayName: 'Preview',
		name: 'previewTarget',
		type: 'options',
		default: 'email',
		description: 'What to render',
		options: [
			{ name: 'After-Confirmation Page', value: 'confirmation' },
			{ name: 'Confirmation Email', value: 'email' },
		],
		displayOptions: { show: show(['previewDoubleOptin']) },
	},
	{
		displayName: 'Plugin',
		name: 'companionPlugin',
		type: 'options',
		required: true,
		default: 'fluentsmtp',
		description: 'The plugin to install',
		options: [
			{ name: 'Fluent Boards', value: 'fluent-boards' },
			{ name: 'Fluent Booking', value: 'fluent-booking' },
			{ name: 'Fluent Community', value: 'fluent-community' },
			{ name: 'Fluent Forms', value: 'fluentform' },
			{ name: 'Fluent Support', value: 'fluent-support' },
			{ name: 'FluentCart', value: 'fluent-cart' },
			{ name: 'FluentSMTP', value: 'fluentsmtp' },
		],
		displayOptions: { show: show(['installPlugin']) },
	},
	{
		displayName: 'Settings',
		name: 'autoSubscribeSettings',
		type: 'json',
		required: true,
		default: '{}',
		description:
			"The groups to change as JSON, each in full as 'Get Auto-Subscribe Settings' returns it: registration_setting, comment_settings, user_syncing_settings, date_time_settings and, when the store is active, woo_checkout_settings or fluent_cart_checkout_settings",
		displayOptions: { show: show(['updateAutoSubscribe']) },
	},
	{
		displayName: 'Older Than (Days)',
		name: 'daysBefore',
		type: 'number',
		required: true,
		typeOptions: { minValue: 7 },
		default: 30,
		description: 'Only rows older than this many days. FluentCRM needs at least 7.',
		displayOptions: { show: show(['getOldLogCounts', 'deleteOldLogs']) },
	},
	{
		displayName: 'Logs',
		name: 'selectedLogs',
		type: 'multiOptions',
		required: true,
		default: ['system_logs'],
		description: 'Which logs to count or clean up',
		options: [
			{ name: 'Activity Logs', value: 'activity_logs' },
			{ name: 'Email Clicks', value: 'email_clicks' },
			{ name: 'Email History', value: 'emails' },
			{ name: 'Email Opens', value: 'email_open' },
			{ name: 'System Logs', value: 'system_logs' },
		],
		displayOptions: { show: show(['getOldLogCounts', 'deleteOldLogs']) },
	},
	{
		displayName: 'Key Name',
		name: 'apiName',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Zapier',
		description: 'A name for the key',
		displayOptions: { show: show(['createRestKey']) },
		routing: { send: { type: 'body', property: 'api_name' } },
	},
	{
		displayName: 'User ID',
		name: 'apiUserId',
		type: 'number',
		required: true,
		default: 0,
		description:
			"The WordPress user the key acts as. The user needs FluentCRM access ('Get REST API Keys' lists them).",
		displayOptions: { show: show(['createRestKey']) },
		routing: { send: { type: 'body', property: 'api_user_id' } },
	},
	{
		displayName: 'User ID',
		name: 'restUserId',
		type: 'number',
		required: true,
		default: 0,
		description: "The WordPress user the key belongs to: 'user_id' from 'Get REST API Keys'",
		displayOptions: { show: show(['deleteRestKey']) },
		routing: { send: { type: 'body', property: 'user_id' } },
	},
	{
		displayName: 'UUID',
		name: 'restUuid',
		type: 'string',
		required: true,
		default: '',
		description: "The key's 'uuid' from 'Get REST API Keys'",
		displayOptions: { show: show(['deleteRestKey']) },
		routing: { send: { type: 'body', property: 'uuid' } },
	},
	...movedIntoCollection({
		collection: 'getDbIndexHealthOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['getDbIndexHealth']),
		moved: [
			{
				displayName: 'Fresh Check',
				name: 'freshCheck',
				type: 'boolean',
				default: false,
				description:
					'Whether to read the indexes from the database now instead of the cached result',
				displayOptions: { show: show(['getDbIndexHealth']) },
				routing: { send: { type: 'query', property: 'fresh', value: '={{ $value ? "1" : "0" }}' } },
			},
		],
	}),
	{
		displayName: 'Provider',
		name: 'integrationProvider',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. woocommerce',
		description: "The integration's key from 'Get Integrations'",
		displayOptions: { show: show(['saveIntegration']) },
	},
	{
		displayName: 'Action',
		name: 'integrationAction',
		type: 'options',
		default: 'save',
		description: 'Whether to save the settings or run a sync',
		options: [
			{ name: 'Save', value: 'save' },
			{ name: 'Sync', value: 'sync' },
		],
		displayOptions: { show: show(['saveIntegration']) },
	},
	{
		displayName: 'Settings',
		name: 'integrationSettings',
		type: 'json',
		default: '{}',
		description: "The integration's settings as JSON, as its add-on expects them",
		displayOptions: { show: show(['saveIntegration']) },
	},
	{
		displayName: 'Settings',
		name: 'complianceSettings',
		type: 'json',
		required: true,
		default: '{\n  "email_open_tracking": "yes"\n}',
		description:
			"The keys to change, from 'Get Compliance Settings'. Values are yes, no, or anonymous where FluentCRM allows it.",
		displayOptions: { show: show(['updateCompliance']) },
	},
	{
		displayName: 'Settings',
		name: 'featureSettings',
		type: 'json',
		required: true,
		default: '{\n  "company_module": "yes"\n}',
		description: "The keys to change, from 'Get Feature Settings', with yes or no",
		displayOptions: { show: show(['updateExperiments']) },
	},
	{
		displayName: 'Settings',
		name: 'abandonedCartSettings',
		type: 'json',
		required: true,
		default: '{\n  "capture_after_minutes": 30\n}',
		description: "The keys to change, from 'Get Abandoned Cart Settings'",
		displayOptions: { show: show(['updateAbandonedCartSettings']) },
	},
	...movedIntoCollection({
		collection: 'getArchiveCampaignsFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['getArchiveCampaigns']),
		moved: [
			{
				displayName: 'Search',
				name: 'archiveCampaignSearch',
				type: 'string',
				default: '',
				description: 'Only return campaigns whose title matches this text',
				displayOptions: { show: show(['getArchiveCampaigns']) },
				routing: { send: { type: 'query', property: 'searchBy' } },
			},
		],
		existing: [
			{
				displayName: 'Always Include Campaign IDs',
				name: 'includeIds',
				type: 'string',
				default: '',
				placeholder: 'e.g. 12, 15',
				description:
					'Campaign IDs, separated by commas, to add to the result even when the search or limit leaves them out',
				routing: {
					send: {
						type: 'query',
						property: 'include_ids',
						value:
							'={{ String($value).split(",").map(id => id.trim()).filter(id => id !== "") }}',
					},
				},
			},
		],
	}),
	...movedIntoCollection({
		collection: 'getSystemLogsFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['getSystemLogs']),
		moved: [
			{
				displayName: 'Search',
				name: 'logSearch',
				type: 'string',
				default: '',
				description: 'Only return log entries whose title or description matches this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	}),
	...movedIntoCollection({
		collection: 'exportSystemLogsOptions',
		show: show(['exportSystemLogs']),
		moved: [
			{
				displayName: 'Search',
				name: 'logSearch',
				type: 'string',
				default: '',
				description: 'Only return log entries whose title or description matches this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Range',
				name: 'exportRange',
				type: 'options',
				default: 'all',
				description: 'How far back to export',
				options: [
					{ name: 'All Time', value: 'all' },
					{ name: 'Last 7 Days', value: '7' },
					{ name: 'Last 15 Days', value: '15' },
					{ name: 'Last 30 Days', value: '30' },
				],
			},
		],
	}),
	...getManyFields(show(['getSystemLogs'])),
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: show(['getAuditLogs']) },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { ...show(['getAuditLogs']), returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'auditFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getAuditLogs', 'exportAuditLogs']) },
		options: [
			{
				displayName: 'Event',
				name: 'action',
				type: 'string',
				default: '',
				placeholder: 'e.g. campaign.created',
				description: "An event key from 'Get Audit Log Filters'",
			},
			{
				displayName: 'From Date',
				name: 'dateFrom',
				type: 'dateTime',
				default: '',
				description: 'Only entries on or after this day',
			},
			{
				displayName: 'Group',
				name: 'group',
				type: 'string',
				default: '',
				placeholder: 'e.g. campaign',
				description: 'Only events of this group',
			},
			{
				displayName: 'Minimum Severity',
				name: 'severity',
				type: 'options',
				default: 1,
				options: [
					{ name: 'Info', value: 1 },
					{ name: 'Important', value: 2 },
					{ name: 'Critical', value: 3 },
				],
				description: 'Only entries at or above this severity',
			},
			{
				displayName: 'Object ID',
				name: 'objectId',
				type: 'number',
				default: 0,
				description: 'Only entries about the record with this ID',
			},
			{
				displayName: 'Object Type',
				name: 'objectType',
				type: 'string',
				default: '',
				placeholder: 'e.g. campaign',
				description: 'Only entries about this kind of record',
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Only entries matching this text',
			},
			{
				displayName: 'Sources',
				name: 'source',
				type: 'multiOptions',
				default: [],
				description: 'Only entries made through these channels',
				options: [
					{ name: 'Admin', value: 'admin' },
					{ name: 'CLI', value: 'cli' },
					{ name: 'Cron', value: 'cron' },
					{ name: 'MCP', value: 'mcp' },
					{ name: 'REST API', value: 'rest_api' },
					{ name: 'System', value: 'system' },
				],
			},
			{
				displayName: 'To Date',
				name: 'dateTo',
				type: 'dateTime',
				default: '',
				description: 'Only entries on or before this day',
			},
			{
				displayName: 'User ID',
				name: 'userId',
				type: 'number',
				default: 0,
				description: 'Only entries by this WordPress user',
			},
		],
	},
	{
		displayName: 'Before Date',
		name: 'purgeBefore',
		type: 'dateTime',
		required: true,
		default: '',
		description: 'Remove entries older than this day',
		displayOptions: { show: show(['purgeAuditLogs']) },
		routing: {
			send: { type: 'body', property: 'before', value: '={{ String($value).slice(0, 10) }}' },
		},
	},
];
