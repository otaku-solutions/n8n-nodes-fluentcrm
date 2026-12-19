import type {
	IDataObject,
	IExecuteSingleFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	applyLimit,
	attachResponseKeys,
	localLimitFields,
	operationRouting,
} from '../../shared/routing';
import { movedIntoCollection, optionalParameter } from '../../shared/versioning';

/**
 * Docs: FluentCRM's help articles, as the admin's in-app library shows them.
 * Routes: GET /docs, GET /docs/{doc_id}, GET /docs/addons.
 */

const show = (operation: string[]) => ({ resource: ['doc'], operation });

/** postReceive for Get Many: one item per article; the HTML body only when asked for. */
export async function docItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const docs = items[0]?.json.docs;
	if (!Array.isArray(docs)) return [];
	const withContent = optionalParameter(this, 'includeContent', 'getAllOptions', false);
	const search = String(optionalParameter(this, 'docSearch', 'getAllOptions', '') ?? '')
		.trim()
		.toLowerCase();
	return (docs as IDataObject[])
		.filter(
			(doc) =>
				!search ||
				String(doc.title ?? '')
					.toLowerCase()
					.includes(search),
		)
		.map((doc) => {
			if (withContent) return { json: doc };
			const rest = { ...doc };
			delete rest.content;
			return { json: rest };
		});
}

/** postReceive for Get: FluentCRM answers 200 `{is_error: true}` when it can't fetch the article. */
export async function docOrError(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	if (json.is_error) {
		throw new NodeOperationError(
			this.getNode(),
			`FluentCRM couldn't load the article '${String(this.getNodeParameter('docId', ''))}'`,
			{ description: "Check the 'Article ID' against 'Get Many', or try again later." },
		);
	}
	return items;
}

/** postReceive for Get Add-ons: `{addons: {key: {...}}}` → one item per add-on, with its key. */
export async function addonItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const addons = (items[0]?.json.addons as IDataObject | undefined) ?? {};
	return Object.entries(addons).map(([key, value]) => ({
		json: { key, ...((value as IDataObject) ?? {}) },
	}));
}

export const docOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['doc'] } },
	options: [
		{
			name: 'Get',
			value: 'get',
			action: 'Get help article',
			description: 'Get one FluentCRM help article with its HTML content',
			routing: operationRouting({
				method: 'GET',
				path: '/docs/{docId}',
				postReceive: [docOrError],
			}),
		},
		{
			name: 'Get Add-Ons',
			value: 'getAddons',
			action: 'Get add ons',
			description: 'List the companion plugins FluentCRM recommends and whether each is installed',
			routing: operationRouting({
				method: 'GET',
				path: '/docs/addons',
				postReceive: [addonItems, attachResponseKeys(['experimental_features'])],
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many help articles',
			description: "List FluentCRM's help articles",
			routing: operationRouting({
				method: 'GET',
				path: '/docs',
				postReceive: [docItems, applyLimit],
			}),
		},
	],
	default: 'getAll',
};

export const docFields: INodeProperties[] = [
	{
		displayName: 'Options',
		name: 'addonOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { resource: ['doc'], operation: ['getAddons'] } },
		options: [
			{
				displayName: 'Include Experimental Features',
				name: 'experimentalFeatures',
				type: 'boolean',
				default: false,
				description:
					"Whether to add 'experimental_features' to each item: FluentCRM's experimental feature settings",
				routing: {
					send: {
						type: 'query',
						property: 'with',
						value: '={{ $value ? ["experimental_features"] : [] }}',
					},
				},
			},
		],
	},
	{
		displayName: 'Article ID',
		name: 'docId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. setting-up-campaign',
		description: "The article's slug: the 'ID' from 'Get Many'",
		displayOptions: { show: show(['get']) },
	},
	...movedIntoCollection({
		collection: 'getAllOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['getAll']),
		moved: [
			{
				displayName: 'Search',
				name: 'docSearch',
				type: 'string',
				default: '',
				description: 'Only return articles whose title contains this text',
				displayOptions: { show: show(['getAll']) },
			},
			{
				displayName: 'Include Content',
				name: 'includeContent',
				type: 'boolean',
				default: false,
				description: "Whether to include each article's HTML body (large)",
				displayOptions: { show: show(['getAll']) },
			},
		],
	}),
	...localLimitFields(show(['getAll'])),
];
