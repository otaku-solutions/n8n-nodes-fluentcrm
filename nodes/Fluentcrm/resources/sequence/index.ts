import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INodeExecutionData,
	INodeProperties,
	JsonObject,
	PostReceiveAction,
	PreSendAction,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { sequenceLocator } from '../../shared/descriptions';
import {
	getManyFields,
	idList,
	jsonValue,
	operationRouting,
	resolvePath,
	outputFields,
} from '../../shared/routing';
import { fluentApiRequest, getPath } from '../../shared/transport';
import { CAMPAIGN_FIELDS, recipientsBody } from '../campaign';
import { proSequenceFields, proSequenceLocatorOperations, proSequenceOperations } from './pro';

const show = (operation: string[]) => ({ resource: ['sequence'], operation });
const GET_PATH = '/sequences/{sequenceId}';

/** Fields kept by 'Simplify' (an email sequence is a campaign record). */
export const SEQUENCE_SIMPLE_FIELDS = [
	'id',
	'title',
	'slug',
	'status',
	'recipients_count',
	'created_by',
	'created_at',
	'updated_at',
	'stats',
];

const ids = (value: unknown): number[] =>
	(Array.isArray(value) ? value : []).map((id) => Number(id)).filter((id) => !Number.isNaN(id));

/** FluentCRM's targeting rows: one `{list, tag}` per list and per tag, the other side 'all'. */
const rows = (lists: unknown, tags: unknown): IDataObject[] => [
	...ids(lists).map((list) => ({ list: String(list), tag: 'all' })),
	...ids(tags).map((tag) => ({ list: 'all', tag: String(tag) })),
];

/**
 * preSend for Add Contacts: contacts in the chosen lists or tags
 * (`sending_filter: list_tag`), minus the excluded ones, starting at page 1.
 */
export const addContactsBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const addFrom = this.getNodeParameter('addFrom', 'listsTags') as string;
	if (addFrom === 'dynamicSegment' || addFrom === 'advancedFilters') {
		const advancedFilters =
			addFrom === 'advancedFilters'
				? jsonValue(this, this.getNodeParameter('addFilters', '[]'), 'Advanced Filters')
				: undefined;
		let target: IDataObject;
		try {
			target = recipientsBody({
				sendTo: addFrom,
				segmentSlug: this.getNodeParameter('addSegmentSlug', 'custom_segment'),
				segmentId: this.getNodeParameter('addSegmentId', 0),
				advancedFilters,
			});
		} catch (error) {
			throw new NodeOperationError(this.getNode(), (error as Error).message);
		}
		return { ...requestOptions, body: { ...target, page: 1 } };
	}
	const exclude = this.getNodeParameter('exclude', {}) as IDataObject;
	return {
		...requestOptions,
		body: {
			sending_filter: 'list_tag',
			subscribers: rows(this.getNodeParameter('lists', []), this.getNodeParameter('tags', [])),
			excludedSubscribers: rows(exclude.lists, exclude.tags),
			page: 1,
		},
	};
};

const SENDER_KEYS: Record<string, string> = {
	fromName: 'from_name',
	fromEmail: 'from_email',
	replyToName: 'reply_to_name',
	replyToEmail: 'reply_to_email',
};

/**
 * preSend for Update: FluentCRM needs the title and replaces `settings` with
 * what it is sent, so the current sequence is read when the title is left out
 * or a sender field is set, and the sender fields are merged into its
 * `settings.mailer_settings` (with `is_custom: yes`).
 */
export const updateSequenceBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const fields = this.getNodeParameter('updateFields', {}) as IDataObject;
	const body: IDataObject = { ...((requestOptions.body as IDataObject) ?? {}) };
	const title = String(fields.title ?? '').trim();
	if (title) body.title = title;
	const sender = Object.keys(SENDER_KEYS).filter((key) => fields[key] !== undefined);
	if (title && sender.length === 0) return { ...requestOptions, body };
	const { url, qs } = await resolvePath.call(this, GET_PATH);
	const current = (getPath(
		await fluentApiRequest.call(this, 'GET', url, qs, undefined, { pro: true }),
		'sequence',
	) ?? {}) as IDataObject;
	if (!title) body.title = current.title;
	if (sender.length > 0) {
		const settings = { ...((current.settings as IDataObject) ?? {}) };
		const mailer: IDataObject = {
			from_name: '',
			from_email: '',
			reply_to_name: '',
			reply_to_email: '',
			...((settings.mailer_settings as IDataObject) ?? {}),
			is_custom: 'yes',
		};
		for (const key of sender) mailer[SENDER_KEYS[key]] = String(fields[key] ?? '');
		body.settings = { ...settings, mailer_settings: mailer };
	}
	return { ...requestOptions, body };
};

const MAX_PAGES = 10_000;

/**
 * postReceive for Add Contacts: FluentCRM adds contacts in batches. While
 * `remaining` is above 0, the same request is sent again with `next_page`.
 */
export const finishAddContacts: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
	_items: INodeExecutionData[],
	response: IN8nHttpFullResponse,
): Promise<INodeExecutionData[]> {
	const first = (response.body ?? {}) as IDataObject;
	let body = first;
	let itemIndex = 0;
	try {
		itemIndex = this.getItemIndex();
	} catch {
		itemIndex = 0;
	}
	const request = await addContactsBody.call(this, { url: '' });
	const { url } = await resolvePath.call(this, `${GET_PATH}/subscribers`, 'POST');
	for (let round = 0; Number(body.remaining ?? 0) > 0; round++) {
		if (round >= MAX_PAGES || body.next_page === undefined) {
			throw new NodeApiError(this.getNode(), body as JsonObject, {
				message: `FluentCRM didn't finish adding the contacts [item ${itemIndex}]`,
				description: 'Run the node again; contacts already in the sequence are skipped.',
				itemIndex,
			});
		}
		body = (await fluentApiRequest.call(
			this,
			'POST',
			url,
			{},
			{ ...(request.body as IDataObject), page: body.next_page },
			{ pro: true, itemIndex },
		)) as IDataObject;
	}
	return [{ json: { added: Number(first.total ?? 0), matched: Number(first.in_total ?? 0) } }];
};

const removeBy = (context: IExecuteSingleFunctions) =>
	context.getNodeParameter('removeBy', 'contact') as string;

/** preSend for Remove Contacts: by contact ID (`subscriber_ids`) or by tracker ID (`tracker_ids`). */
export const removeContactsBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const byTracker = removeBy(this) === 'tracker';
	const list = byTracker
		? idList.call(this, 'trackerIds', 'Tracker IDs')
		: idList.call(this, 'contactIds', 'Contact IDs');
	return {
		...requestOptions,
		body: { [byTracker ? 'tracker_ids' : 'subscriber_ids']: list },
	};
};

/** postReceive for Remove Contacts: `{ removed: true, count }`. */
export const removedContacts: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
): Promise<INodeExecutionData[]> {
	const list =
		removeBy(this) === 'tracker'
			? idList.call(this, 'trackerIds', 'Tracker IDs')
			: idList.call(this, 'contactIds', 'Contact IDs');
	return [{ json: { removed: true, count: list.length } }];
};

export const sequenceOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['sequence'] } },
	options: [
		{
			name: 'Add Contacts',
			value: 'addContacts',
			action: 'Add contacts to email sequence',
			description:
				'Requires FluentCRM Pro. Start the sequence for every contact in some lists, tags, a dynamic segment or filters.',
			routing: operationRouting({
				method: 'POST',
				path: `${GET_PATH}/subscribers`,
				pro: true,
				preSend: [addContactsBody],
				postReceive: [finishAddContacts],
			}),
		},
		{
			name: 'Create',
			value: 'create',
			action: 'Create email sequence',
			description: 'Requires FluentCRM Pro. Add a new email sequence, with no emails yet.',
			routing: operationRouting({
				method: 'POST',
				path: '/sequences',
				pro: true,
				rootProperty: 'sequence',
				simplifyFields: SEQUENCE_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete email sequence',
			description: 'Requires FluentCRM Pro. Permanently remove an email sequence.',
			routing: operationRouting({ method: 'DELETE', path: GET_PATH, pro: true, deleted: true }),
		},
		{
			name: 'Duplicate',
			value: 'duplicate',
			action: 'Duplicate email sequence',
			description: 'Requires FluentCRM Pro. Copy an email sequence and its emails.',
			routing: operationRouting({
				method: 'POST',
				path: `${GET_PATH}/duplicate`,
				pro: true,
				rootProperty: 'sequence',
				simplifyFields: SEQUENCE_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get email sequence',
			description: 'Requires FluentCRM Pro. Retrieve an email sequence by ID.',
			routing: operationRouting({
				method: 'GET',
				path: GET_PATH,
				pro: true,
				rootProperty: 'sequence',
				simplifyFields: SEQUENCE_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Contacts',
			value: 'getContacts',
			action: 'Get contacts in email sequence',
			description:
				'Requires FluentCRM Pro. List the contacts in an email sequence and where each one is.',
			routing: operationRouting({
				method: 'GET',
				path: `${GET_PATH}/subscribers`,
				pro: true,
				rootProperty: 'data',
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many email sequences',
			description: 'Requires FluentCRM Pro. List email sequences.',
			routing: operationRouting({
				method: 'GET',
				path: '/sequences',
				pro: true,
				rootProperty: 'sequences.data',
				simplifyFields: SEQUENCE_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Remove Contacts',
			value: 'removeContacts',
			action: 'Remove contacts from email sequence',
			description: 'Requires FluentCRM Pro. Stop the sequence for contacts, by contact ID.',
			routing: operationRouting({
				method: 'DELETE',
				path: `${GET_PATH}/subscribers`,
				pro: true,
				preSend: [removeContactsBody],
				postReceive: [removedContacts],
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update email sequence',
			description: "Requires FluentCRM Pro. Rename an email sequence or change its sender.",
			routing: operationRouting({
				method: 'PUT',
				path: GET_PATH,
				pro: true,
				rootProperty: 'sequence',
				simplifyFields: SEQUENCE_SIMPLE_FIELDS,
				preSend: [updateSequenceBody],
			}),
		},
		...proSequenceOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'get',
};

const segmentOptions = (
	displayName: string,
	name: 'lists' | 'tags',
	method: string,
): INodeProperties => ({
	displayName,
	name,
	type: 'multiOptions',
	typeOptions: { loadOptionsMethod: method },
	default: [],
	description:
		'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
});

export const sequenceFields: INodeProperties[] = [
	{
		...sequenceLocator,
		displayOptions: {
			show: show([
				...proSequenceLocatorOperations,
				'addContacts',
				'delete',
				'duplicate',
				'get',
				'getContacts',
				'removeContacts',
				'update',
			]),
		},
	},
	{
		displayName: 'Title',
		name: 'title',
		description: 'The email sequence name. Contacts never see it.',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. New customer onboarding',
		displayOptions: { show: show(['create']) },
		routing: { send: { type: 'body', property: 'title' } },
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['update']) },
		options: [
			{
				displayName: 'From Email',
				name: 'fromEmail',
				type: 'string',
				placeholder: 'e.g. name@email.com',
				default: '',
				description: "The sender's email address for every email in the sequence",
			},
			{
				displayName: 'From Name',
				name: 'fromName',
				type: 'string',
				default: '',
				description: "The sender's name for every email in the sequence",
			},
			{
				displayName: 'Reply-To Email',
				name: 'replyToEmail',
				type: 'string',
				placeholder: 'e.g. name@email.com',
				default: '',
				description: 'Where replies go',
			},
			{
				displayName: 'Reply-To Name',
				name: 'replyToName',
				type: 'string',
				default: '',
				description: 'The name replies go to',
			},
			{
				displayName: 'Title',
				name: 'title',
				description: 'The email sequence name. Contacts never see it.',
				type: 'string',
				default: '',
				placeholder: 'e.g. New customer onboarding',
			},
		],
	},
	{
		displayName: 'Add From',
		name: 'addFrom',
		type: 'options',
		displayOptions: { show: show(['addContacts']) },
		options: [
			{ name: 'Lists and Tags', value: 'listsTags' },
			{
				name: 'Dynamic Segment',
				value: 'dynamicSegment',
				description: 'The contacts a dynamic segment matches',
			},
			{
				name: 'Advanced Filters',
				value: 'advancedFilters',
				description: 'The contacts some filter groups match',
			},
		],
		default: 'listsTags',
		description: 'Which contacts to start the sequence for',
	},
	{
		...segmentOptions('List Names or IDs', 'lists', 'getLists'),
		displayOptions: { show: { ...show(['addContacts']), addFrom: ['listsTags'] } },
	},
	{
		...segmentOptions('Tag Names or IDs', 'tags', 'getTags'),
		displayOptions: { show: { ...show(['addContacts']), addFrom: ['listsTags'] } },
	},
	{
		displayName: 'Segment Type',
		name: 'addSegmentSlug',
		type: 'options',
		displayOptions: { show: { ...show(['addContacts']), addFrom: ['dynamicSegment'] } },
		options: [
			{ name: 'AffiliateWP Affiliates', value: 'affiliate_wp' },
			{ name: 'Custom Segment', value: 'custom_segment' },
			{ name: 'Easy Digital Downloads Customers', value: 'edd_customers' },
			{ name: 'Paid Memberships Pro Members', value: 'pmpro_memberships' },
			{ name: 'WooCommerce Active Subscribers', value: 'wc_active_subscription_customers' },
			{ name: 'WooCommerce Customers', value: 'wc_customers' },
			{ name: 'WordPress Users', value: 'wp_users' },
		],
		default: 'custom_segment',
		description:
			'Which dynamic segment to add. Built-in segments other than WordPress Users need their plugin.',
	},
	{
		displayName: 'Segment ID',
		name: 'addSegmentId',
		type: 'number',
		required: true,
		displayOptions: {
			show: {
				...show(['addContacts']),
				addFrom: ['dynamicSegment'],
				addSegmentSlug: ['custom_segment'],
			},
		},
		default: 0,
		description: "The custom segment's ID. Dynamic Segment > Get Many lists them.",
	},
	{
		displayName: 'Advanced Filters',
		name: 'addFilters',
		type: 'json',
		required: true,
		displayOptions: { show: { ...show(['addContacts']), addFrom: ['advancedFilters'] } },
		default: '[]',
		description:
			'Filter groups as JSON, the same shape as dynamic segment filters. A contact matching any group is added.',
	},
	{
		displayName: 'Exclude',
		name: 'exclude',
		type: 'collection',
		placeholder: 'Add Exclusion',
		default: {},
		displayOptions: { show: { ...show(['addContacts']), addFrom: ['listsTags'] } },
		options: [
			segmentOptions('List Names or IDs', 'lists', 'getLists'),
			segmentOptions('Tag Names or IDs', 'tags', 'getTags'),
		],
	},
	{
		displayName: 'Remove By',
		name: 'removeBy',
		type: 'options',
		displayOptions: { show: show(['removeContacts']) },
		options: [
			{ name: 'Contact ID', value: 'contact' },
			{
				name: 'Tracker ID',
				value: 'tracker',
				description: "The 'ID' of each row 'Get Contacts' returns",
			},
		],
		default: 'contact',
		description: 'Which IDs to remove the contacts by',
	},
	{
		displayName: 'Contact IDs',
		name: 'contactIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 12, 15, 40',
		description: 'IDs of the contacts, separated by commas',
		displayOptions: { show: { ...show(['removeContacts']), removeBy: ['contact'] } },
	},
	{
		displayName: 'Tracker IDs',
		name: 'trackerIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 3, 4',
		description: "IDs of the sequence's contact rows, separated by commas",
		displayOptions: { show: { ...show(['removeContacts']), removeBy: ['tracker'] } },
	},
	...getManyFields(show(['getAll', 'getContacts'])),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getAll']) },
		options: [
			{
				displayName: 'Include Stats',
				name: 'includeStats',
				type: 'boolean',
				default: false,
				description: "Whether to add each sequence's email stats",
				routing: {
					send: { type: 'query', property: 'with', value: '={{ $value ? ["stats"] : [] }}' },
				},
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. onboarding',
				description: 'Matches the sequence title',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Sort By',
				name: 'orderBy',
				type: 'options',
				default: 'id',
				options: [
					{ name: 'Created At', value: 'created_at' },
					{ name: 'ID', value: 'id' },
					{ name: 'Status', value: 'status' },
					{ name: 'Title', value: 'title' },
					{ name: 'Updated At', value: 'updated_at' },
				],
				description: 'The field to sort the sequences by',
				routing: { send: { type: 'query', property: 'orderBy' } },
			},
			{
				displayName: 'Sort Order',
				name: 'order',
				type: 'options',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				description: "The sort direction, used with 'Sort By'",
				routing: { send: { type: 'query', property: 'order' } },
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'contactFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getContacts']) },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. nathan',
				description: 'Matches the contact name or email',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Sort By',
				name: 'sortBy',
				type: 'options',
				default: 'id',
				options: [
					{ name: 'Added At', value: 'created_at' },
					{ name: 'ID', value: 'id' },
					{ name: 'Status', value: 'status' },
				],
				description: 'The field to sort the contacts by',
				routing: { send: { type: 'query', property: 'sort_by' } },
			},
			{
				displayName: 'Sort Order',
				name: 'sortType',
				type: 'options',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				description: "The sort direction, used with 'Sort By'",
				routing: { send: { type: 'query', property: 'sort_type' } },
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 'active',
				options: [
					{ name: 'Active', value: 'active' },
					{ name: 'Cancelled', value: 'cancelled' },
					{ name: 'Completed', value: 'completed' },
				],
				description: "Only contacts in this state of the sequence",
				routing: { send: { type: 'query', property: 'status' } },
			},
		],
	},
	...outputFields(show(['create', 'duplicate', 'get', 'getAll', 'update']), CAMPAIGN_FIELDS),
	...proSequenceFields,
];
