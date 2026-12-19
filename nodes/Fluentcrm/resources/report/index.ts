import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import {
	deletedCount,
	getManyFields,
	idListBody,
	operationRouting,
	outputFields,
} from '../../shared/routing';
import { moreReportFields, moreReportOperations } from './more';
import { proReportFields, proReportOperations } from './pro';
import { EMAIL_FIELDS, EMAIL_SIMPLE_FIELDS } from '../../shared/descriptions';
import { automationLocator } from '../automation';

/**
 * Reports: the numbers on FluentCRM's dashboard and Reports pages.
 * Routes: GET /reports/*, DELETE /reports/emails. All read-only except
 * Delete Email Log Entries.
 */

const show = (operation: string[]) => ({ resource: ['report'], operation });

const EMAIL_STAT_PATHS: Record<string, string> = {
	sent: '/reports/email-sents',
	opens: '/reports/email-opens',
	clicks: '/reports/email-clicks',
	unsubscribes: '/reports/email-unsubs',
};

/** `2026-12-05T10:00:00` or `2026-12-05` → `2026-12-05`; empty stays empty. */
function day(value: unknown): string {
	return String(value ?? '')
		.trim()
		.slice(0, 10);
}

/**
 * preSend: sends 'From' and 'To' (in 'Options') as FluentCRM's
 * `date_range[]=from&date_range[]=to`. Left empty, FluentCRM uses the last 30 days.
 */
export async function dateRangeQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('reportOptions', {}) as IDataObject;
	const qs: IDataObject = { ...((requestOptions.qs as IDataObject) ?? {}) };
	const from = day(options.from);
	const to = day(options.to);
	// Flat keys, so PHP reads an array whatever the query serializer does with arrays.
	if (from || to) {
		qs['date_range[0]'] = from;
		qs['date_range[1]'] = to;
	}
	const compareFrom = day(options.compareFrom);
	const compareTo = day(options.compareTo);
	if (options.compare_type === 'custom' && (compareFrom || compareTo)) {
		qs['compare_range[0]'] = compareFrom;
		qs['compare_range[1]'] = compareTo;
	}
	if (!from && !to && !qs['compare_range[0]'] && !qs['compare_range[1]']) return requestOptions;
	return { ...requestOptions, qs };
}

/** preSend for Get Email Stats: picks the route for the chosen 'Metric'. */
export async function emailStatsPath(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const metric = this.getNodeParameter('metric', 'sent') as string;
	return { ...requestOptions, url: EMAIL_STAT_PATHS[metric] ?? EMAIL_STAT_PATHS.sent };
}

/** `{ '2026-12-01': 3, … }` → total plus the per-day counts. */
function series(data: unknown): IDataObject {
	const byDay = data && typeof data === 'object' ? (data as IDataObject) : {};
	const total = Object.values(byDay).reduce<number>((sum, value) => sum + (Number(value) || 0), 0);
	return { total, by_day: byDay };
}

/** postReceive for Get Dashboard Stats: each stat's title-free count. */
export async function dashboardStats(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const stats = (items[0]?.json.stats as IDataObject | undefined) ?? {};
	const json: IDataObject = {};
	for (const [key, value] of Object.entries(stats)) {
		json[key] = value && typeof value === 'object' ? ((value as IDataObject).count ?? null) : value;
	}
	return [{ json }];
}

/** postReceive for Get Contact Growth: one item per date range (current, compare). */
export async function growthItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const sets = (items[0]?.json.data_sets as IDataObject[] | undefined) ?? [];
	return sets.map((set) => {
		const range = Array.isArray(set.range) ? set.range : [];
		return {
			json: { label: set.label, from: range[0] ?? null, to: range[1] ?? null, ...series(set.data) },
		};
	});
}

/** postReceive for Get Email Stats: the metric, its total and per-day counts. */
export async function emailStatsItem(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const metric = this.getNodeParameter('metric', 'sent') as string;
	return [{ json: { metric, ...series(items[0]?.json.stats) } }];
}

const EMAIL_TYPE_OPTIONS = [
	{ name: 'Automation', value: 'funnel_email_campaign' },
	{ name: 'Campaign', value: 'campaign' },
	{ name: 'Custom Email', value: 'custom_email_campaign' },
	{ name: 'Email Sequence', value: 'sequence' },
	{ name: 'Recurring Campaign', value: 'recurring_campaign' },
];

const dateOptions: INodeProperties[] = [
	{
		displayName: 'From',
		name: 'from',
		type: 'dateTime',
		default: '',
		description: 'First day of the report. Leave both dates empty for the last 30 days.',
	},
	{
		displayName: 'To',
		name: 'to',
		type: 'dateTime',
		default: '',
		description: 'Last day of the report',
	},
];

export const reportOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['report'] } },
	options: [
		{
			name: 'Delete Email Log Entries',
			value: 'deleteEmails',
			action: 'Delete email log entries',
			description: 'Permanently remove sent-email records from the email log by ID',
			routing: operationRouting({
				method: 'DELETE',
				path: '/reports/emails',
				preSend: [idListBody('emailIds', 'Email IDs', 'email_ids')],
				postReceive: [deletedCount('emailIds')],
			}),
		},
		{
			name: 'Get Automation Report',
			value: 'getAutomationSteps',
			action: 'Get automation step report',
			description: 'How many contacts reached and dropped off at each step of an automation',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/automations/{automationId}/steps',
				rootProperty: 'stats',
			}),
		},
		{
			name: 'Get Automations Overview',
			value: 'getAutomations',
			action: 'Get automations overview report',
			description: 'Automations with how many contacts entered, completed and are in progress',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/automations',
				rootProperty: 'automations.data',
			}),
		},
		{
			name: 'Get Campaign Reports',
			value: 'getCampaigns',
			action: 'Get campaign reports',
			description: 'Sent campaigns with their open, click and unsubscribe numbers',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/campaigns-list',
				rootProperty: 'campaigns.data',
			}),
		},
		{
			name: 'Get Contact Growth',
			value: 'getGrowth',
			action: 'Get contact growth report',
			description: 'New contacts per day, for all contacts or one list or tag',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/subscribers',
				preSend: [dateRangeQuery],
				postReceive: [growthItems],
			}),
		},
		{
			name: 'Get Contacts by Country',
			value: 'getByCountry',
			action: 'Get contacts by country report',
			description: 'Contact counts per country code',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/contacts-by-country',
				rootProperty: 'countries',
			}),
		},
		{
			name: 'Get Contacts by List',
			value: 'getByList',
			action: 'Get contacts by list report',
			description: 'Contact counts per list',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/contacts-by-lists',
				rootProperty: 'lists.data',
			}),
		},
		{
			name: 'Get Contacts by Status',
			value: 'getByStatus',
			action: 'Get contacts by status report',
			description: 'Contact counts per status, such as subscribed or unsubscribed',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/contacts-by-status',
				rootProperty: 'stats',
			}),
		},
		{
			name: 'Get Contacts by Tag',
			value: 'getByTag',
			action: 'Get contacts by tag report',
			description: 'Contact counts per tag',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/contacts-by-tags',
				rootProperty: 'tags.data',
			}),
		},
		{
			name: 'Get Dashboard Stats',
			value: 'getDashboard',
			action: 'Get dashboard stats',
			description: 'The headline counts from the FluentCRM dashboard',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/dashboard-stats',
				postReceive: [dashboardStats],
			}),
		},
		{
			name: 'Get Email Log',
			value: 'getEmails',
			action: 'Get email log',
			description: 'Emails FluentCRM sent or will send, newest first',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/emails',
				rootProperty: 'emails.data',
				simplifyFields: EMAIL_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Email Performance',
			value: 'getEmailPerformance',
			action: 'Get email performance report',
			description: 'Sent, delivered, opened, clicked and bounced totals with rates',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/email-performance',
				preSend: [dateRangeQuery],
				rootProperty: 'stats',
			}),
		},
		{
			name: 'Get Email Stats',
			value: 'getEmailStats',
			action: 'Get email stats report',
			description: 'Emails sent, opened, clicked or unsubscribed per day',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/email-sents',
				preSend: [emailStatsPath, dateRangeQuery],
				postReceive: [emailStatsItem],
			}),
		},
		{
			name: 'Get Recent Tags',
			value: 'getRecentTags',
			action: 'Get recently created tags',
			description: 'The newest tags with their contact counts',
			routing: operationRouting({
				method: 'GET',
				path: '/reports/recent-tags',
				rootProperty: 'tags',
			}),
		},
		...moreReportOperations,
		...proReportOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getDashboard',
};

export const reportFields: INodeProperties[] = [
	{
		...automationLocator,
		displayOptions: { show: show(['getAutomationSteps']) },
	},
	{
		displayName: 'Email IDs',
		name: 'emailIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 120, 121',
		description:
			"IDs of the email log entries to delete, separated by commas. 'Get Email Log' returns them.",
		displayOptions: { show: show(['deleteEmails']) },
	},
	{
		displayName: 'Metric',
		name: 'metric',
		type: 'options',
		options: [
			{ name: 'Clicks', value: 'clicks' },
			{ name: 'Opens', value: 'opens' },
			{ name: 'Sent', value: 'sent' },
			{ name: 'Unsubscribes', value: 'unsubscribes' },
		],
		default: 'sent',
		description: 'Which email numbers to count per day',
		displayOptions: { show: show(['getEmailStats']) },
	},
	{
		displayName: 'Options',
		name: 'reportOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getEmailPerformance']) },
		options: [
			{
				displayName: 'Days',
				name: 'days',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 30,
				description: "How many days back to count, when 'From' and 'To' are empty. 0 counts all time.",
				routing: { send: { type: 'query', property: 'days' } },
			},
			...dateOptions,
		],
	},
	{
		displayName: 'Options',
		name: 'reportOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getEmailStats']) },
		options: [
			{
				displayName: 'Campaign ID',
				name: 'campaign_id',
				type: 'number',
				default: 0,
				description: "Count only this campaign's emails (not used for unsubscribes). 0 counts all.",
				routing: { send: { type: 'query', property: 'campaign_id' } },
			},
			...dateOptions,
		],
	},
	{
		displayName: 'Options',
		name: 'reportOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getGrowth']) },
		options: [
			{
				displayName: 'Compare From',
				name: 'compareFrom',
				type: 'dateTime',
				default: '',
				description: "First day of the comparison range, used when 'Compare With' is Custom Range",
			},
			{
				displayName: 'Compare To',
				name: 'compareTo',
				type: 'dateTime',
				default: '',
				description: "Last day of the comparison range, used when 'Compare With' is Custom Range",
			},
			{
				displayName: 'Compare With',
				name: 'compare_type',
				type: 'options',
				options: [
					{ name: 'Custom Range', value: 'custom', description: "Set 'Compare From' and 'Compare To'" },
					{ name: 'No Comparison', value: 'no_comparison' },
					{ name: 'Previous Month', value: 'previous_month' },
					{ name: 'Previous Period', value: 'previous_period' },
					{ name: 'Previous Quarter', value: 'previous_quarter' },
					{ name: 'Previous Year', value: 'previous_year' },
				],
				default: 'no_comparison',
				description: 'Also return a second date range to compare against',
				routing: { send: { type: 'query', property: 'compare_type' } },
			},
			...dateOptions,
			{
				displayName: 'List ID',
				name: 'list_id',
				type: 'number',
				default: 0,
				description: 'Count only contacts in this list. 0 counts all.',
				routing: { send: { type: 'query', property: 'list_id' } },
			},
			{
				displayName: 'Tag ID',
				name: 'tag_id',
				type: 'number',
				default: 0,
				description: 'Count only contacts with this tag. 0 counts all.',
				routing: { send: { type: 'query', property: 'tag_id' } },
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'emailFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getEmails']) },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. jane@example.com',
				description: 'Only return emails whose address or subject contains this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Email Types',
				name: 'types',
				type: 'multiOptions',
				options: EMAIL_TYPE_OPTIONS,
				default: [],
				description: 'Only return emails of these types',
				routing: { send: { type: 'query', property: 'types' } },
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Bounced', value: 'bounced' },
					{ name: 'Failed', value: 'failed' },
					{ name: 'Pending', value: 'pending' },
					{ name: 'Scheduled', value: 'scheduled' },
					{ name: 'Sent', value: 'sent' },
				],
				default: 'sent',
				description: 'Only return emails with this status',
				routing: { send: { type: 'query', property: 'status' } },
			},
		],
	},
	...getManyFields(show(['getAutomations', 'getByList', 'getByTag', 'getCampaigns', 'getEmails'])),
	...outputFields(show(['getEmails']), EMAIL_FIELDS),
	...moreReportFields,
	...proReportFields,
];
