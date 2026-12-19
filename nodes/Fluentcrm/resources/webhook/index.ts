import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { contactStatusOptions } from '../../shared/descriptions';
import { applyLimit, localLimitFields, operationRouting } from '../../shared/routing';
import { fluentApiRequest, getPath } from '../../shared/transport';
import { movedIntoCollection } from '../../shared/versioning';

/**
 * Incoming webhooks: each one gives a URL that creates or updates a contact
 * when data is posted to it, and adds the contact to the chosen lists and tags.
 * Routes: GET/POST /webhooks, PUT/DELETE /webhooks/{id}. There is no single GET.
 */

const show = (operation: string[]) => ({ resource: ['webhook'], operation });

const SEGMENT_KEYS = ['lists', 'tags', 'companies'];

/** A stored webhook row (`{id, key, value:{…}}`) as one flat record. */
export function flattenWebhook(row: IDataObject): IDataObject {
	const value = (row.value as IDataObject | null) ?? {};
	return {
		id: row.id,
		name: value.name,
		status: value.status,
		url: value.url,
		lists: value.lists ?? [],
		tags: value.tags ?? [],
		companies: value.companies ?? [],
		key: row.key,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

/**
 * preSend for Update. FluentCRM's PUT clears lists, tags and companies that
 * the body leaves out, so the current webhook is read first and every value
 * not set here is sent again.
 */
export async function webhookUpdateBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const id = String(this.getNodeParameter('webhookId'));
	const changes = this.getNodeParameter('updateFields', {}) as IDataObject;
	const response = await fluentApiRequest.call(this, 'GET', '/webhooks');
	const rows = (getPath(response, 'webhooks') as IDataObject[] | undefined) ?? [];
	const current = rows.find((row) => String(row.id) === id);
	const value = (current?.value as IDataObject | undefined) ?? {};
	const body: IDataObject = {};
	for (const key of ['name', 'status', ...SEGMENT_KEYS]) {
		if (changes[key] !== undefined) body[key] = changes[key];
		else if (value[key] !== undefined && value[key] !== null) body[key] = value[key];
	}
	return { ...requestOptions, body };
}

/** postReceive for Create: `{id, webhook:{…}}` as one flat record. */
export async function createdWebhook(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	const rows = (json.webhooks as IDataObject[] | undefined) ?? [];
	const row = rows.find((item) => String(item.id) === String(json.id));
	if (row) return [{ json: flattenWebhook(row) }];
	return [{ json: flattenWebhook({ id: json.id, value: json.webhook }) }];
}

/** postReceive for Update: the updated webhook, picked out of the returned list. */
export async function updatedWebhook(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const id = String(this.getNodeParameter('webhookId'));
	const rows = (items[0]?.json.webhooks as IDataObject[] | undefined) ?? [];
	const row = rows.find((item) => String(item.id) === id);
	return row ? [{ json: flattenWebhook(row) }] : [];
}

/** postReceive for Get Many: one flat webhook per item. */
export async function flatWebhooks(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	return items.map((item) => ({ ...item, json: flattenWebhook(item.json) }));
}

export const webhookOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['webhook'] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create webhook',
			description: 'Add an incoming webhook URL that creates or updates contacts',
			routing: operationRouting({
				method: 'POST',
				path: '/webhooks',
				postReceive: [createdWebhook],
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete webhook',
			description: 'Permanently remove an incoming webhook. Its URL stops working.',
			routing: operationRouting({ method: 'DELETE', path: '/webhooks/{webhookId}', deleted: true }),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many webhooks',
			description: 'List incoming webhooks with their URLs',
			routing: operationRouting({
				method: 'GET',
				path: '/webhooks',
				rootProperty: 'webhooks',
				postReceive: [flatWebhooks, applyLimit],
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update webhook',
			description:
				"Change a webhook's name, contact status, lists, tags or companies. Fields not added keep their value.",
			routing: operationRouting({
				method: 'PUT',
				path: '/webhooks/{webhookId}',
				preSend: [webhookUpdateBody],
				postReceive: [updatedWebhook],
			}),
		},
	],
	default: 'getAll',
};

const segmentFields: INodeProperties[] = [
	{
		displayName: 'List Names or IDs',
		name: 'lists',
		type: 'multiOptions',
		typeOptions: { loadOptionsMethod: 'getLists' },
		default: [],
		description:
			'Lists the contact is added to. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Tag Names or IDs',
		name: 'tags',
		type: 'multiOptions',
		typeOptions: { loadOptionsMethod: 'getTags' },
		default: [],
		description:
			'Tags the contact gets. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Company Names or IDs',
		name: 'companies',
		type: 'multiOptions',
		typeOptions: { loadOptionsMethod: 'getCompanies' },
		default: [],
		description:
			'Companies the contact is linked to (needs the Companies module). Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
];

export const webhookFields: INodeProperties[] = [
	{
		displayName: 'Webhook ID',
		name: 'webhookId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 21',
		description: 'The numeric ID of the webhook. Get Many returns it.',
		displayOptions: { show: show(['delete', 'update']) },
	},
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Website signups',
		description: 'The webhook name shown in FluentCRM',
		displayOptions: { show: show(['create']) },
		routing: { send: { type: 'body', property: 'name' } },
	},
	{
		displayName: 'Contact Status',
		name: 'status',
		type: 'options',
		required: true,
		options: contactStatusOptions,
		default: 'subscribed',
		description: 'The status given to contacts this webhook creates',
		displayOptions: { show: show(['create']) },
		routing: { send: { type: 'body', property: 'status' } },
	},
	...movedIntoCollection({
		collection: 'createOptions',
		show: show(['create']),
		moved: segmentFields.map((field) => ({
			...field,
			displayOptions: { show: show(['create']) },
			routing: { send: { type: 'body' as const, property: field.name } },
		})),
	}),
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		description: 'Add a field with nothing chosen to clear it',
		displayOptions: { show: show(['update']) },
		options: [
			...segmentFields,
			{
				displayName: 'Contact Status',
				name: 'status',
				type: 'options',
				options: contactStatusOptions,
				default: 'subscribed',
				description: 'The status given to contacts this webhook creates',
			},
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				default: '',
				description: 'A new webhook name',
			},
		],
	},
	...localLimitFields(show(['getAll'])),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getAll']) },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. signup',
				description: 'Return only webhooks whose name contains this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	},
];
