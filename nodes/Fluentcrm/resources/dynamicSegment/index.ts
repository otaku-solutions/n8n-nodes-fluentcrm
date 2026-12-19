import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { buildResource, entriesAt, type BuiltOperation } from '../../shared/builder';

/**
 * FluentCRM Pro dynamic segments: saved filters that match contacts in real time.
 * Routes: GET/POST /dynamic-segments, GET /dynamic-segments/stats,
 * POST /dynamic-segments/estimated-contacts, PUT/DELETE /dynamic-segments/{id},
 * POST /dynamic-segments/duplicate/{id}, GET /dynamic-segments/{slug}/subscribers/{id},
 * GET /dynamic-segments/custom-fields.
 */

const FILTERS_HINT =
	'Filter groups as JSON: an array of groups, each an array of conditions {"source": [group, field], "operator", "value"}. Groups are joined with OR, conditions in a group with AND.';
const FILTERS_DEFAULT =
	'[\n  [\n    { "source": ["subscriber", "city"], "operator": "=", "value": "Austin" }\n  ]\n]';

function parseFilters(context: IExecuteSingleFunctions, raw: unknown): unknown[] {
	let value: unknown = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw.trim() === '' ? '[]' : raw);
		} catch {
			value = undefined;
		}
	}
	if (!Array.isArray(value)) {
		throw new NodeOperationError(context.getNode(), "'Filters' isn't a JSON array", {
			description: 'Give the filter groups as a JSON array of arrays.',
		});
	}
	return value;
}

/**
 * preSend for Create and Update: FluentCRM reads `segment` as a JSON-encoded
 * string holding the title and filters, not as a nested object.
 */
export async function segmentBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const title = String(this.getNodeParameter('segmentTitle', '') ?? '').trim();
	const filters = parseFilters(this, this.getNodeParameter('segmentFilters', '[]'));
	const segment: IDataObject = { title, filters: filters as IDataObject[] };
	return { ...requestOptions, body: { segment: JSON.stringify(segment) } };
}

const SEGMENT_ID = {
	displayName: 'Segment ID',
	name: 'segmentId',
	type: 'number' as const,
	in: 'path' as const,
	required: true,
	default: 0,
	description: "The custom segment's ID. 'Get Many' lists them.",
};

const SEGMENT_FIELDS = [
	{
		displayName: 'Title',
		name: 'segmentTitle',
		type: 'string' as const,
		in: 'none' as const,
		required: true,
		default: '',
		description: 'The name of the segment',
	},
	{
		displayName: 'Filters',
		name: 'segmentFilters',
		type: 'json' as const,
		in: 'none' as const,
		jsonArray: true,
		required: true,
		default: FILTERS_DEFAULT,
		description: FILTERS_HINT,
	},
];

const ESTIMATE_HINT = FILTERS_HINT + ' Empty counts every contact.';

const ops: BuiltOperation[] = [
	{
		value: 'getAll',
		name: 'Get Many',
		action: 'Get many dynamic segments',
		description: 'List the built-in and custom dynamic segments',
		method: 'GET',
		path: '/dynamic-segments',
		pro: true,
		rootProperty: 'dynamic_segments',
		list: 'local',
	},
	{
		value: 'getStats',
		name: 'Get Counts',
		action: 'Get dynamic segment counts',
		description: "Count each segment's contacts, one item per segment as 'slug_id'",
		method: 'GET',
		path: '/dynamic-segments/stats',
		pro: true,
		postReceive: [entriesAt('stats', 'segment')],
	},
	{
		value: 'getContacts',
		name: 'Get Contacts',
		action: 'Get contacts in dynamic segment',
		description: 'List the contacts a segment matches right now',
		method: 'GET',
		path: '/dynamic-segments/{segmentSlug}/subscribers/{segmentContactsId}',
		pro: true,
		rootProperty: 'subscribers',
		list: 'paged',
		fields: [
			{
				displayName: 'Segment Type',
				name: 'segmentSlug',
				type: 'options',
				in: 'path',
				default: 'custom_segment',
				options: [
					{ name: 'AffiliateWP Affiliates', value: 'affiliate_wp' },
					{ name: 'Custom Segment', value: 'custom_segment' },
					{ name: 'Easy Digital Downloads Customers', value: 'edd_customers' },
					{ name: 'Paid Memberships Pro Members', value: 'pmpro_memberships' },
					{ name: 'WooCommerce Active Subscribers', value: 'wc_active_subscription_customers' },
					{ name: 'WooCommerce Customers', value: 'wc_customers' },
					{ name: 'WordPress Users', value: 'wp_users' },
				],
				description:
					'Which segment to read. Built-in segments other than WordPress Users need their plugin.',
			},
			{
				displayName: 'Segment ID',
				name: 'segmentContactsId',
				type: 'number',
				in: 'path',
				required: true,
				showWhen: { segmentSlug: ['custom_segment'] },
				default: 0,
				description: "The custom segment's ID. 'Get Many' lists them.",
			},
		],
		options: [
			{
				displayName: 'Include Commerce Data',
				name: 'has_commerce',
				type: 'options',
				in: 'query',
				default: '',
				options: [
					{ name: 'Yes', value: 'yes' },
					{ name: 'No', value: '' },
				],
				description:
					"Whether to add each contact's store data from the active commerce integration",
			},
			{
				displayName: 'List IDs',
				name: 'lists',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. 1,4',
				description: 'Only contacts in any of these lists. Comma-separated list IDs.',
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				in: 'query',
				default: '',
				description: 'Text to search contact names and emails for',
			},
			{
				displayName: 'Sort By',
				name: 'sort_by',
				type: 'string',
				in: 'query',
				default: '',
				placeholder: 'e.g. created_at',
				description: 'The contact field to sort by',
			},
			{
				displayName: 'Sort Order',
				name: 'sort_type',
				type: 'options',
				in: 'query',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				description: "The sort direction, used with 'Sort By'",
			},
			{
				displayName: 'Statuses',
				name: 'statuses',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. subscribed,pending',
				description:
					'Only contacts with any of these statuses. Comma-separated: subscribed, pending, unsubscribed, bounced, complained, spammed, transactional.',
			},
			{
				displayName: 'Tag IDs',
				name: 'tags',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. 2,3',
				description: 'Only contacts with any of these tags. Comma-separated tag IDs.',
			},
			{
				displayName: 'Include Custom Fields',
				name: 'custom_fields',
				type: 'options',
				in: 'query',
				default: 'true',
				options: [
					{ name: 'Yes', value: 'true' },
					{ name: 'No', value: '' },
				],
				description: "Whether to add each contact's custom fields",
			},
		],
	},
	{
		value: 'estimate',
		name: 'Count Matching Contacts',
		action: 'Count contacts matching filters',
		description: 'Count the contacts some filters match, without saving a segment',
		method: 'POST',
		path: '/dynamic-segments/estimated-contacts',
		pro: true,
		fields: [
			{
				displayName: 'Filters',
				name: 'estimateFilters',
				type: 'json',
				key: 'filters',
				jsonArray: true,
				default: FILTERS_DEFAULT,
				description: ESTIMATE_HINT,
			},
		],
	},
	{
		value: 'create',
		name: 'Create',
		action: 'Create dynamic segment',
		description: 'Save filters as a custom segment',
		method: 'POST',
		path: '/dynamic-segments',
		pro: true,
		rootProperty: 'segment',
		preSend: [segmentBody],
		fields: SEGMENT_FIELDS,
	},
	{
		value: 'update',
		name: 'Update',
		action: 'Update dynamic segment',
		description: "Replace a custom segment's title and filters",
		method: 'PUT',
		path: '/dynamic-segments/{segmentId}',
		pro: true,
		rootProperty: 'segment',
		preSend: [segmentBody],
		fields: [SEGMENT_ID, ...SEGMENT_FIELDS],
	},
	{
		value: 'duplicate',
		name: 'Duplicate',
		action: 'Duplicate dynamic segment',
		description: "Copy a custom segment. The copy's title starts with '[Duplicate]'.",
		method: 'POST',
		path: '/dynamic-segments/duplicate/{segmentId}',
		pro: true,
		fields: [SEGMENT_ID],
	},
	{
		value: 'delete',
		name: 'Delete',
		action: 'Delete dynamic segment',
		description: 'Permanently remove a custom segment. Contacts are not touched.',
		method: 'DELETE',
		path: '/dynamic-segments/{segmentId}',
		pro: true,
		deleted: true,
		fields: [SEGMENT_ID],
	},
	{
		value: 'getConditionFields',
		name: 'Get Condition Fields',
		action: 'Get dynamic segment condition fields',
		description: 'List the fields and operators of the older condition builder',
		method: 'GET',
		path: '/dynamic-segments/custom-fields',
		pro: true,
		rootProperty: 'fields',
	},
];

const built = buildResource('dynamicSegment', ops);

export const dynamicSegmentOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['dynamicSegment'] } },
	options: built.operations.sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getAll',
};

export const dynamicSegmentFields: INodeProperties[] = [
	...built.fields,
	{
		// Built-in segments have no ID; the route takes 0 in its place.
		displayName: 'Segment ID',
		name: 'segmentContactsId',
		type: 'hidden',
		default: 0,
		displayOptions: {
			show: { resource: ['dynamicSegment'], operation: ['getContacts'] },
			hide: { segmentSlug: ['custom_segment'] },
		},
	},
];
