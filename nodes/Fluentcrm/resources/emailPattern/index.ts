import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import {
	addToBody,
	deletedCount,
	getManyFields,
	operationRouting,
	selectAllBody,
	selectAllFields,
	selectAllResult,
} from '../../shared/routing';
import { moreEmailPatternFields, moreEmailPatternOperations } from './more';
import { movedIntoCollection } from '../../shared/versioning';

/**
 * Email patterns: reusable blocks for the email editor, grouped by category.
 * Routes: /email-patterns (CRUD, do-bulk-action) and /email-patterns/categories.
 */

const show = (operation: string[]) => ({ resource: ['emailPattern'], operation });

const syncStatusOptions = [
	{
		name: 'Synced',
		value: 'synced',
		description: 'Edits to the pattern change every email using it',
	},
	{ name: 'Not Synced', value: 'unsynced', description: 'Each email gets its own copy' },
];

/** preSend for Create and Update: sends only the fields that have a value. */
export async function patternBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const operation = this.getNodeParameter('operation') as string;
	const values: IDataObject =
		operation === 'create'
			? {
					title: this.getNodeParameter('title', ''),
					content: this.getNodeParameter('content', ''),
					...(this.getNodeParameter('patternFields', {}) as IDataObject),
				}
			: (this.getNodeParameter('updateFields', {}) as IDataObject);
	const body: IDataObject = {};
	for (const key of ['title', 'content', 'category', 'description', 'sync_status']) {
		const value = values[key];
		if (value !== undefined && (key === 'description' || key === 'category' || value !== '')) {
			body[key] = value;
		}
	}
	return { ...requestOptions, body };
}

/** postReceive for Get Categories: one item per category name. */
export async function categoryItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const categories = items[0]?.json.categories;
	if (!Array.isArray(categories)) return [];
	return categories.map((name) => ({ json: { name } }));
}

export const emailPatternOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['emailPattern'] } },
	options: [
		{
			name: 'Bulk Delete',
			value: 'bulkDelete',
			action: 'Bulk delete email patterns',
			description: 'Permanently remove several email patterns',
			routing: operationRouting({
				method: 'POST',
				path: '/email-patterns/do-bulk-action',
				preSend: [
					addToBody({ action_name: 'delete_patterns' }),
					selectAllBody({
						selection: 'patternSelection',
						ids: 'patternIds',
						label: 'Pattern IDs',
						key: 'pattern_ids',
						search: 'patternSearch',
						selectAll: true,
					}),
				],
				postReceive: [
					selectAllResult('patternSelection', deletedCount('patternIds'), { deleted: true }),
				],
			}),
		},
		{
			name: 'Create',
			value: 'create',
			action: 'Create email pattern',
			description: 'Add a reusable block for the email editor',
			routing: operationRouting({
				method: 'POST',
				path: '/email-patterns',
				preSend: [patternBody],
				rootProperty: 'pattern',
			}),
		},
		{
			name: 'Create Category',
			value: 'createCategory',
			action: 'Create email pattern category',
			description:
				'Add a category to group email patterns. An existing name returns that category.',
			routing: operationRouting({ method: 'POST', path: '/email-patterns/categories' }),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete email pattern',
			description: 'Permanently remove an email pattern',
			routing: operationRouting({
				method: 'DELETE',
				path: '/email-patterns/{patternId}',
				deleted: true,
			}),
		},
		{
			name: 'Delete Category',
			value: 'deleteCategory',
			action: 'Delete email pattern category',
			description: 'Permanently remove a pattern category. Its patterns are kept.',
			routing: operationRouting({
				method: 'DELETE',
				path: '/email-patterns/categories/{categoryId}',
				deleted: true,
			}),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get email pattern',
			description: 'Retrieve one email pattern with its content',
			routing: operationRouting({
				method: 'GET',
				path: '/email-patterns/{patternId}',
				rootProperty: 'pattern',
			}),
		},
		{
			name: 'Get Categories',
			value: 'getCategories',
			action: 'Get email pattern categories',
			description: 'List the category names used by email patterns',
			routing: operationRouting({
				method: 'GET',
				path: '/email-patterns/categories',
				postReceive: [categoryItems],
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many email patterns',
			description: 'List email patterns, newest first',
			routing: operationRouting({
				method: 'GET',
				path: '/email-patterns',
				rootProperty: 'patterns.data',
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update email pattern',
			description: 'Change an email pattern. Fields not added keep their value.',
			routing: operationRouting({
				method: 'PUT',
				path: '/email-patterns/{patternId}',
				preSend: [patternBody],
				rootProperty: 'pattern',
			}),
		},
		...moreEmailPatternOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getAll',
};

const optionalFields: INodeProperties[] = [
	{
		displayName: 'Category',
		name: 'category',
		type: 'string',
		default: '',
		placeholder: 'e.g. Footers',
		description: "The category name. 'Get Categories' lists the names in use.",
	},
	{
		displayName: 'Description',
		name: 'description',
		type: 'string',
		default: '',
		description: 'A short note about the pattern',
	},
	{
		displayName: 'Sync Status',
		name: 'sync_status',
		type: 'options',
		options: syncStatusOptions,
		default: 'unsynced',
		description: 'Whether emails share the pattern or get their own copy',
	},
];

export const emailPatternFields: INodeProperties[] = [
	{
		displayName: 'Pattern ID',
		name: 'patternId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 23',
		description: 'The numeric ID of the email pattern. Get Many returns it.',
		displayOptions: { show: show(['delete', 'get', 'update']) },
	},
	...selectAllFields(show(['bulkDelete']), {
		selection: 'patternSelection',
		search: 'patternSearch',
		noun: 'patterns',
		idsLabel: 'Pattern IDs',
	}),
	{
		displayName: 'Pattern IDs',
		name: 'patternIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 23, 24',
		description: 'IDs of the email patterns to delete, separated by commas',
		displayOptions: { show: { ...show(['bulkDelete']), patternSelection: ['ids'] } },
	},
	{
		displayName: 'Category ID',
		name: 'categoryId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 22',
		description: "The numeric ID of the category. 'Create Category' returns it.",
		displayOptions: { show: show(['deleteCategory']) },
	},
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Footers',
		description: 'The category name',
		displayOptions: { show: show(['createCategory']) },
		routing: { send: { type: 'body', property: 'name' } },
	},
	{
		displayName: 'Title',
		name: 'title',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Footer with social links',
		description: 'The pattern name shown in the email editor',
		displayOptions: { show: show(['create', 'createBlockFormat']) },
	},
	{
		displayName: 'Content',
		name: 'content',
		type: 'string',
		required: true,
		typeOptions: { rows: 6 },
		default: '',
		placeholder: 'e.g. <!-- wp:paragraph --><p>Hello</p><!-- /wp:paragraph -->',
		description: 'The pattern content as block editor HTML',
		displayOptions: { show: show(['create', 'createBlockFormat']) },
	},
	{
		displayName: 'Additional Fields',
		name: 'patternFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['create']) },
		options: optionalFields,
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['update']) },
		options: [
			...optionalFields.slice(0, 1),
			{
				displayName: 'Content',
				name: 'content',
				type: 'string',
				typeOptions: { rows: 6 },
				default: '',
				description: 'New content as block editor HTML',
			},
			...optionalFields.slice(1),
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				description: 'A new pattern name',
			},
		],
	},
	...getManyFields(show(['getAll'])),
	...movedIntoCollection({
		collection: 'getAllFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['getAll']),
		moved: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. footer',
				description: 'Only return patterns whose title or content contains this text',
				displayOptions: { show: show(['getAll']) },
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	}),
	...moreEmailPatternFields,
];
