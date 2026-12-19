import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
} from 'n8n-workflow';
import { buildResource, entriesAt, type BuiltOperation } from '../../shared/builder';
import { fluentApiRequest } from '../../shared/transport';
import { nodeVersion } from '../../shared/versioning';

/**
 * FluentCRM Pro campaign actions and the email editor's dynamic content.
 * Routes: POST /campaigns-pro/{id}/resend-emails, /resend-failed-emails,
 * /resend-unopened-emails, /tag-actions; GET /campaigns-pro/posts,
 * /campaigns-pro/posts/taxonomies, /campaigns-pro/products.
 */

const SEND_HINT = 'This sends real emails to the campaign recipients.';

const RECIPIENT_FILTER = {
	displayName: 'Recipients',
	name: 'recipientFilter',
	type: 'options' as const,
	in: 'none' as const,
	default: 'all',
	options: [
		{ name: 'All', value: 'all' },
		{ name: 'Clicked', value: 'click' },
		{ name: 'Failed', value: 'failed' },
		{ name: 'Opened', value: 'view' },
		{ name: 'Not Opened', value: 'unopened' },
	],
	description:
		"Which of the campaign's emails to act on. 'Email IDs' in 'Options' picks emails directly instead.",
};

const SELECTION_OPTIONS = [
	{
		displayName: 'Email IDs',
		name: 'emailIds',
		type: 'string' as const,
		in: 'none' as const,
		list: true,
		default: '',
		placeholder: 'e.g. 101, 102',
		description:
			"Campaign email IDs, comma-separated, as 'Get Recipients' lists them. When set, 'Recipients' is ignored.",
	},
	{
		displayName: 'Link IDs',
		name: 'linkIds',
		type: 'string' as const,
		in: 'none' as const,
		list: true,
		default: '',
		placeholder: 'e.g. 4',
		description: "Only recipients who clicked these links, comma-separated. Use with 'Clicked'.",
	},
	{
		displayName: 'Search',
		name: 'recipientSearch',
		type: 'string' as const,
		in: 'none' as const,
		default: '',
		description: 'Only recipients whose name or email contains this text',
	},
];

function listValue(raw: unknown): number[] {
	return String(raw ?? '')
		.split(',')
		.map((part) => Number(part.trim()))
		.filter((id) => Number.isFinite(id) && id > 0);
}

/** The `selection` object FluentCRM's batched campaign actions take. */
function selectionOf(context: IExecuteSingleFunctions, operation: string): IDataObject {
	const options = context.getNodeParameter(`${operation}Options`, {}) as IDataObject;
	const emailIds = listValue(options.emailIds);
	if (emailIds.length) return { mode: 'ids', email_ids: emailIds };
	const selection: IDataObject = {
		mode: 'matching',
		filter_type: context.getNodeParameter('recipientFilter', 'all') as string,
	};
	if (options.recipientSearch) selection.search = String(options.recipientSearch);
	const linkIds = listValue(options.linkIds);
	if (linkIds.length) selection.link_ids = linkIds;
	return selection;
}

function batchBody(context: IExecuteSingleFunctions, operation: string): IDataObject {
	const body: IDataObject = { selection: selectionOf(context, operation) };
	if (operation === 'tagRecipients') {
		body.action_type = context.getNodeParameter('tagAction', 'add_tags') as string;
		body.tags = listValue(context.getNodeParameter('tagIdsToChange', ''));
	}
	return body;
}

/** preSend factory: the selection body for Resend Emails or Tag Recipients. */
export function selectionPreSend(operation: string) {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return { ...requestOptions, body: batchBody(this, operation) };
	};
}

/**
 * postReceive factory: FluentCRM handles a batch per call and answers
 * `next_after_id`/`max_email_id` while `has_more`. The rest is requested here,
 * and the totals come back as one item.
 */
export function selectionLoop(operation: string) {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
	): Promise<INodeExecutionData[]> {
		let last = items[0]?.json ?? {};
		let processed = Number(last.processed_count ?? 0);
		let skipped = Number(last.skipped_count ?? 0);
		let calls = 1;
		const url = `/campaigns-pro/${encodeURIComponent(
			String(this.getNodeParameter('campaignId', '', { extractValue: true })),
		)}/${operation === 'tagRecipients' ? 'tag-actions' : 'resend-emails'}`;
		while (last.has_more === true && calls < 1000) {
			last = (await fluentApiRequest.call(
				this,
				'POST',
				url,
				{},
				{
					...batchBody(this, operation),
					after_id: last.next_after_id,
					max_email_id: last.max_email_id,
				},
			)) as IDataObject;
			processed += Number(last.processed_count ?? 0);
			skipped += Number(last.skipped_count ?? 0);
			calls += 1;
		}
		return [{ json: { processed_count: processed, skipped_count: skipped, batches: calls } }];
	};
}

/**
 * preSend for Get Products: the route has no page, but WooCommerce takes -1 for
 * every product, so 'Return All' asks for -1 and 'Limit' for that many.
 */
export async function productCount(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	if (nodeVersion(this) < 2) return requestOptions;
	const returnAll = this.getNodeParameter('returnAll', false) as boolean;
	const perPage = returnAll ? -1 : Number(this.getNodeParameter('limit', 50));
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), per_page: perPage },
	};
}

const ops: BuiltOperation[] = [
	{
		value: 'resendEmails',
		name: 'Resend Emails',
		action: 'Resend campaign emails',
		description:
			'Send a sent campaign again to the recipients you pick. Only subscribed contacts get it. The campaign must be finished or paused.',
		method: 'POST',
		path: '/campaigns-pro/{campaignId}/resend-emails',
		pro: true,
		hint: SEND_HINT,
		fields: [RECIPIENT_FILTER],
		options: SELECTION_OPTIONS,
		preSend: [selectionPreSend('resendEmails')],
		postReceive: [selectionLoop('resendEmails')],
	},
	{
		value: 'resendFailedEmails',
		name: 'Resend Failed Emails',
		action: 'Resend failed campaign emails',
		description: 'Queue every failed email of a campaign to be sent again',
		method: 'POST',
		path: '/campaigns-pro/{campaignId}/resend-failed-emails',
		pro: true,
		hint: SEND_HINT,
	},
	{
		value: 'resendUnopenedEmails',
		name: 'Resend Unopened Emails',
		action: 'Resend unopened campaign emails',
		description: "Queue the campaign again for subscribed contacts who didn't open it",
		method: 'POST',
		path: '/campaigns-pro/{campaignId}/resend-unopened-emails',
		pro: true,
		hint: SEND_HINT,
	},
	{
		value: 'tagRecipients',
		name: 'Tag Recipients',
		action: 'Tag campaign recipients',
		description:
			'Add or remove tags on the recipients you pick, for example everyone who clicked. Tags can start automations.',
		method: 'POST',
		path: '/campaigns-pro/{campaignId}/tag-actions',
		pro: true,
		fields: [
			{
				displayName: 'Action',
				name: 'tagAction',
				type: 'options',
				in: 'none',
				default: 'add_tags',
				options: [
					{ name: 'Add Tags', value: 'add_tags' },
					{ name: 'Remove Tags', value: 'remove_tags' },
				],
				description: 'Whether to add or remove the tags',
			},
			{
				displayName: 'Tag IDs',
				name: 'tagIdsToChange',
				type: 'string',
				in: 'none',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 3, 7',
				description: 'Tag IDs, comma-separated',
			},
			RECIPIENT_FILTER,
		],
		options: SELECTION_OPTIONS,
		preSend: [selectionPreSend('tagRecipients')],
		postReceive: [selectionLoop('tagRecipients')],
	},
	{
		value: 'getLatestPosts',
		name: 'Get Latest Posts',
		action: 'Get latest posts for campaign',
		description: "List published posts the way the email editor's Latest Posts block shows them",
		method: 'GET',
		path: '/campaigns-pro/posts',
		pro: true,
		rootProperty: 'posts',
		listFromV2: true,
		pager: { sizeKey: 'per_page', pageSize: 100, mode: 'offset', stepKey: 'offset' },
		options: [
			{
				displayName: 'Post Type',
				name: 'post_type',
				type: 'string',
				in: 'query',
				default: '',
				placeholder: 'e.g. post',
				description: 'The WordPress post type. Empty means posts.',
			},
			{
				displayName: 'Per Page',
				name: 'per_page',
				type: 'number',
				in: 'query',
				default: 5,
				description: 'How many posts to return. -1 returns all.',
				v1Only: true,
			},
			{
				displayName: 'Offset',
				name: 'offset',
				type: 'number',
				in: 'query',
				default: 0,
				description: 'How many posts to skip first',
				v1Only: true,
			},
			{
				displayName: 'Order By',
				name: 'orderBy',
				type: 'options',
				in: 'query',
				default: 'date',
				options: [
					{ name: 'Date', value: 'date' },
					{ name: 'Menu Order', value: 'menu_order' },
					{ name: 'Modified', value: 'modified' },
					{ name: 'Random', value: 'rand' },
					{ name: 'Title', value: 'title' },
				],
				description: 'The post field to sort by',
			},
			{
				displayName: 'Order',
				name: 'order',
				type: 'options',
				in: 'query',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				description: 'The sort direction',
			},
			{
				displayName: 'Days',
				name: 'days',
				type: 'number',
				in: 'query',
				default: 0,
				description: 'Only posts published in this many days. 0 means no limit.',
			},
			{
				displayName: 'Excerpt Length',
				name: 'excerptLength',
				type: 'number',
				in: 'query',
				default: 55,
				description: 'Words in each excerpt',
			},
			{
				displayName: 'Taxonomy Terms',
				name: 'taxTypes',
				type: 'json',
				in: 'query',
				key: 'taxTypes.0',
				default: '{}',
				description:
					'Only posts with these terms: taxonomy slugs mapped to term names, e.g. {"category": ["News"]}',
			},
			{
				displayName: 'Taxonomy Match',
				name: 'operator',
				type: 'options',
				in: 'query',
				default: 'OR',
				options: [
					{ name: 'Any Taxonomy (OR)', value: 'OR' },
					{ name: 'Every Taxonomy (AND)', value: 'AND' },
				],
				description: "How the taxonomies in 'Taxonomy Terms' combine",
			},
		],
	},
	{
		value: 'getPostTaxonomies',
		name: 'Get Post Taxonomies',
		action: 'Get post taxonomies for campaign',
		description: 'List the categories and terms of each public post type, one item per post type',
		method: 'GET',
		path: '/campaigns-pro/posts/taxonomies',
		pro: true,
		postReceive: [entriesAt('taxonomies', 'post_type')],
	},
	{
		value: 'getProducts',
		name: 'Get Products',
		action: 'Get WooCommerce products for campaign',
		description:
			"List published WooCommerce products the way the email editor's product block shows them. Needs WooCommerce.",
		method: 'GET',
		path: '/campaigns-pro/products',
		pro: true,
		rootProperty: 'products',
		listFromV2: true,
		list: 'local',
		preSend: [productCount],
		options: [
			{
				displayName: 'Per Page',
				name: 'per_page',
				type: 'number',
				in: 'query',
				default: 10,
				description: 'How many products to return',
				v1Only: true,
			},
			{
				displayName: 'Category ID',
				name: 'taxType',
				type: 'string',
				in: 'query',
				default: '',
				placeholder: 'e.g. 15',
				description: 'Only products in this product category',
			},
		],
	},
];

const built = buildResource('campaign', ops);
export const proCampaignOperations = built.operations;
export const proCampaignFields = built.fields;
/** Operations that take the shared 'Campaign' picker. */
export const proCampaignLocatorOperations = [
	'resendEmails',
	'resendFailedEmails',
	'resendUnopenedEmails',
	'tagRecipients',
];
