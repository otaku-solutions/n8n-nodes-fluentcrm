import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { listLocator, tagLocator } from '../../shared/descriptions';
import {
	attachResponseKeys,
	deletedCount,
	getManyFields,
	idListBody,
	keepCurrentValue,
	operationRouting,
} from '../../shared/routing';

/** preSend factory for Bulk Create: `{ tags|lists: [{ title, slug }] }`, skipping empty rows. */
export function bulkCreateBody(plural: string) {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const rows = (this.getNodeParameter('items.item', []) as IDataObject[])
			.map((row) => ({
				title: String(row.title ?? '').trim(),
				slug: String(row.slug ?? '').trim(),
			}))
			.filter((row) => row.title !== '')
			.map((row) => (row.slug ? row : { title: row.title }));
		return { ...requestOptions, body: { [plural]: rows } };
	};
}

/** postReceive for Bulk Create: one item per created or updated ID. */
export async function createdIds(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const ids = (items[0]?.json.ids as Array<string | number> | undefined) ?? [];
	return ids.map((id) => ({ json: { id } }));
}

/**
 * Tags and lists share one API shape (`/tags`, `/lists`), so both resources
 * are built here. Differences: a tag's Get wraps the record in `tag`, a
 * list's Get returns it bare.
 */
/** preSend for a list's Get Many: 'Include Contact Counts' sends `with[]=subscribersCount`. */
async function segmentWithQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('listOptions', {}) as IDataObject;
	if (options.subscribersCount !== true) return requestOptions;
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), with: ['subscribersCount'] },
	};
}

function segmentResource(kind: 'tag' | 'list'): {
	operations: INodeProperties;
	fields: INodeProperties[];
} {
	const lower = kind;
	const plural = `${kind}s`;
	const idName = `${kind}Id`;
	const getPath = `/${plural}/{${idName}}`;
	const getRoot = kind === 'tag' ? 'tag' : '';
	const show = (operation: string[]) => ({ resource: [kind], operation });
	const label = kind === 'tag' ? 'Tag' : 'List';
	const bulkIdsName = `${kind}Ids`;
	const bulkIdsLabel = `${label} IDs`;
	const locator = kind === 'tag' ? tagLocator : listLocator;

	const operations: INodeProperties = {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [kind] } },
		options: [
			{
				name: 'Bulk Create',
				value: 'bulkCreate',
				action: `Bulk create ${plural}`,
				description: `Add several ${plural} at once. A ${lower} whose slug already exists gets the new title.`,
				routing: operationRouting({
					method: 'POST',
					path: `/${plural}/bulk`,
					preSend: [bulkCreateBody(plural)],
					postReceive: [createdIds],
				}),
			},
			{
				name: 'Bulk Delete',
				value: 'bulkDelete',
				action: `Bulk delete ${plural}`,
				description: `Permanently remove several ${plural} by ID`,
				routing: operationRouting({
					method: 'POST',
					path: `/${plural}/do-bulk-action`,
					preSend: [idListBody(bulkIdsName, bulkIdsLabel, `${kind}Ids`)],
					postReceive: [deletedCount(bulkIdsName)],
				}),
			},
			{
				name: 'Create',
				value: 'create',
				action: `Create ${lower}`,
				description: `Add a new ${lower}`,
				routing: operationRouting({ method: 'POST', path: `/${plural}`, rootProperty: 'item' }),
			},
			{
				name: 'Delete',
				value: 'delete',
				action: `Delete ${lower}`,
				description: `Permanently remove a ${lower}. Contacts keep their other ${plural}.`,
				routing: operationRouting({ method: 'DELETE', path: getPath, deleted: true }),
			},
			{
				name: 'Get',
				value: 'get',
				action: `Get ${lower}`,
				description: `Retrieve a ${lower} by ID`,
				routing: operationRouting({
					method: 'GET',
					path: getPath,
					...(getRoot ? { rootProperty: getRoot } : {}),
				}),
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: `Get many ${plural}`,
				description: `List ${plural}`,
				routing: operationRouting({
					method: 'GET',
					path: `/${plural}`,
					// Tags come as a paginator, lists (3.3.5) as a plain array; unwrap reads both.
					rootProperty: plural,
					preSend: [segmentWithQuery],
					postReceive: [attachResponseKeys([`all_${plural}`])],
				}),
			},
			{
				name: 'Update',
				value: 'update',
				action: `Update ${lower}`,
				description: `Change a ${lower}'s title, slug or description`,
				routing: operationRouting({
					method: 'PUT',
					path: getPath,
					// FluentCRM requires 'title' and clears an omitted 'description'; an omitted tag
					// slug is rebuilt from the title. Send the current values for fields left unset.
					preSend: [keepCurrentValue(getPath, getRoot, '', ['title', 'slug', 'description'])],
					// The answer holds the saved record under 'lists', for tags too (live, 3.3.5).
					rootProperty: 'lists',
				}),
			},
		],
		default: 'create',
	};

	const textField = (
		displayName: string,
		name: string,
		placeholder: string,
		description?: string,
	): INodeProperties => ({
		displayName,
		name,
		type: 'string',
		default: '',
		placeholder,
		...(description ? { description } : {}),
		routing: { send: { type: 'body', property: name } },
	});

	const examples = kind === 'tag' ? ['VIP', 'vip'] : ['Newsletter', 'newsletter'];

	const fields: INodeProperties[] = [
		{
			displayName: `${label}s`,
			name: 'items',
			type: 'fixedCollection',
			typeOptions: { multipleValues: true },
			placeholder: `Add ${label}`,
			required: true,
			description: `The ${kind}s to add, each with a title and an optional slug`,
			default: {},
			displayOptions: { show: show(['bulkCreate']) },
			options: [
				{
					displayName: label,
					name: 'item',
					values: [
						{
							...textField('Title', 'title', `e.g. ${examples[0]}`, `The ${kind} name shown in FluentCRM`),
							routing: undefined,
							required: true,
						},
						{
							...textField(
								'Slug',
								'slug',
								`e.g. ${examples[1]}`,
								'Made from the title when left empty',
							),
							routing: undefined,
						},
					],
				},
			],
		},
		{
			displayName: `${label} IDs`,
			name: bulkIdsName,
			type: 'string',
			required: true,
			default: '',
			placeholder: 'e.g. 3, 5, 8',
			description: `IDs of the ${plural} to delete, separated by commas`,
			displayOptions: { show: show(['bulkDelete']) },
		},
		{ ...locator, displayOptions: { show: show(['delete', 'get', 'update']) } },
		{
			...textField('Title', 'title', `e.g. ${examples[0]}`, `The ${kind} name shown in FluentCRM`),
			required: true,
			displayOptions: { show: show(['create']) },
		},
		{
			displayName: 'Additional Fields',
			name: 'additionalFields',
			type: 'collection',
			placeholder: 'Add Field',
			default: {},
			displayOptions: { show: show(['create']) },
			options: [
				textField('Description', 'description', 'e.g. Customers who bought twice'),
				textField('Slug', 'slug', `e.g. ${examples[1]}`, 'Made from the title when left empty'),
			],
		},
		{
			displayName: 'Update Fields',
			name: 'updateFields',
			type: 'collection',
			placeholder: 'Add Field',
			default: {},
			displayOptions: { show: show(['update']) },
			options: [
				textField('Description', 'description', 'e.g. Customers who bought twice'),
				textField('Slug', 'slug', `e.g. ${examples[1]}`),
				textField('Title', 'title', `e.g. ${examples[0]}`, `The ${kind} name shown in FluentCRM`),
			],
		},
		...getManyFields(show(['getAll'])),
		{
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add Filter',
			default: {},
			displayOptions: { show: show(['getAll']) },
			options: [
				{
					...textField(
						'Search',
						'search',
						`e.g. ${examples[1]}`,
						'Matches title, slug or description',
					),
					routing: { send: { type: 'query', property: 'search' } },
				},
			],
		},
		{
			displayName: 'Options',
			name: 'listOptions',
			type: 'collection',
			placeholder: 'Add Option',
			default: {},
			displayOptions: { show: show(['getAll']) },
			options: [
				{
					displayName: `Include All ${label}s`,
					name: 'allItems',
					type: 'boolean',
					default: false,
					description: `Whether to add 'all_${plural}' to each item: the ID, title and slug of every ${kind}`,
					routing: {
						send: {
							type: 'query',
							property: `all_${plural}`,
							value: '={{ $value ? "true" : "" }}',
						},
					},
				},
				...(kind === 'list'
					? [
							{
								displayName: 'Include Contact Counts',
								name: 'subscribersCount',
								type: 'boolean' as const,
								default: false,
								description: 'Whether to add the number of contacts in each list',
							},
						]
					: []),
				{
					displayName: 'Leave Out Counts',
					name: 'excludeCounts',
					type: 'boolean',
					default: false,
					description: `Whether to skip the contact counts for each ${kind}, which makes the request faster`,
					routing: {
						send: {
							type: 'query',
							property: 'exclude_counts',
							value: '={{ $value ? "true" : "" }}',
						},
					},
				},
			],
		},
		{
			displayName: 'Sort',
			name: 'sort',
			type: 'collection',
			placeholder: 'Add Sort',
			default: {},
			displayOptions: { show: show(['getAll']) },
			options: [
				{
					displayName: 'Sort By',
					name: 'sortBy',
					description: 'The field to sort the results by',
					type: 'options',
					options: [
						{ name: 'Created At', value: 'created_at' },
						{ name: 'ID', value: 'id' },
						{ name: 'Slug', value: 'slug' },
						{ name: 'Title', value: 'title' },
					],
					default: 'id',
					routing: { send: { type: 'query', property: 'sort_by' } },
				},
				{
					displayName: 'Sort Order',
					name: 'sortOrder',
					description: 'Whether to sort from lowest to highest or highest to lowest',
					type: 'options',
					options: [
						{ name: 'Ascending', value: 'ASC' },
						{ name: 'Descending', value: 'DESC' },
					],
					default: 'DESC',
					routing: { send: { type: 'query', property: 'sort_order' } },
				},
			],
		},
	];
	return { operations, fields };
}

export const tagResource = segmentResource('tag');
export const listResource = segmentResource('list');
