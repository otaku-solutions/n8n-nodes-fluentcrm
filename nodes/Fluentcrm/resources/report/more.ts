import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';
import { operationRouting } from '../../shared/routing';
import { movedIntoCollection } from '../../shared/versioning';

/**
 * Report routes that feed the admin's pickers and health checks.
 * Routes: GET /reports/options, GET /reports/ajax-options, GET /reports/taxonomy-terms,
 * GET /reports/cascade_selections, GET /reports/advanced-providers,
 * GET /reports/campaign-options, GET /reports/ping.
 */

const show = (operation: string[]) => ({ resource: ['report'], operation });

/** postReceive: `{options: [...]}` → one item per option. */
export async function optionItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const options = items[0]?.json.options;
	if (!Array.isArray(options)) return [];
	return (options as IDataObject[]).map((json) => ({ json }));
}

/** preSend for Get Field Options: `fields` is a comma-separated list of option sets. */
export async function fieldOptionsQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const fields = (this.getNodeParameter('optionSets', []) as string[]).join(',');
	return { ...requestOptions, qs: { ...((requestOptions.qs as IDataObject) ?? {}), fields } };
}

export const moreReportOperations: INodePropertyOptions[] = [
	{
		name: 'Get Advanced Report Providers',
		value: 'getAdvancedProviders',
		action: 'Get advanced report providers',
		description: 'List the add-ons that register advanced reports, such as store reports',
		routing: operationRouting({ method: 'GET', path: '/reports/advanced-providers' }),
	},
	{
		name: 'Get Archived Campaign Options',
		value: 'getCampaignOptions',
		action: 'Get archived campaign options',
		description: 'List archived campaigns by ID and title, for report filters',
		routing: operationRouting({
			method: 'GET',
			path: '/reports/campaign-options',
			postReceive: [optionItems],
		}),
	},
	{
		name: 'Get Cascade Options',
		value: 'getCascadeOptions',
		action: 'Get cascade options',
		description: 'Get the nested choices an add-on offers for a condition, by provider key',
		routing: operationRouting({
			method: 'GET',
			path: '/reports/cascade_selections',
			postReceive: [optionItems],
		}),
	},
	{
		name: 'Get Field Options',
		value: 'getFieldOptions',
		action: 'Get field options',
		description:
			'Get the choices FluentCRM offers for fields such as lists, tags, statuses and countries, in one call',
		routing: operationRouting({
			method: 'GET',
			path: '/reports/options',
			preSend: [fieldOptionsQuery],
			rootProperty: 'options',
		}),
	},
	{
		name: 'Get Lookup Options',
		value: 'getLookupOptions',
		action: 'Get lookup options',
		description: 'Search the choices for a lookup, such as WordPress users, campaigns or products',
		routing: operationRouting({
			method: 'GET',
			path: '/reports/ajax-options',
			postReceive: [optionItems],
		}),
	},
	{
		name: 'Get Taxonomy Terms',
		value: 'getTaxonomyTerms',
		action: 'Get taxonomy terms',
		description: 'Search the terms of a WordPress taxonomy, such as post categories',
		routing: operationRouting({
			method: 'GET',
			path: '/reports/taxonomy-terms',
			postReceive: [optionItems],
		}),
	},
	{
		name: 'Ping',
		value: 'ping',
		action: 'Ping site',
		description:
			"Check that the API answers. Like the admin, this also runs FluentCRM's scheduled tasks if they have stalled.",
		routing: operationRouting({ method: 'GET', path: '/reports/ping' }),
	},
];

export const moreReportFields: INodeProperties[] = [
	{
		displayName: 'Option Sets',
		name: 'optionSets',
		type: 'multiOptions',
		required: true,
		default: ['lists', 'tags'],
		description: 'Which sets of choices to return',
		options: [
			{ name: 'Automations', value: 'automation_funnels' },
			{ name: 'Campaigns', value: 'campaigns' },
			{ name: 'Companies', value: 'companies' },
			{ name: 'Contact Types', value: 'contact_types' },
			{ name: 'Countries', value: 'countries' },
			{ name: 'Custom Fields', value: 'custom_fields' },
			{ name: 'Editable Statuses', value: 'editable_statuses' },
			{ name: 'Email Sequences', value: 'email_sequences' },
			{ name: 'Lists', value: 'lists' },
			{ name: 'Profile Sections', value: 'profile_sections' },
			{ name: 'Sample CSV', value: 'sampleCsv' },
			{ name: 'Segments', value: 'segments' },
			{ name: 'Statuses', value: 'statuses' },
			{ name: 'Tags', value: 'tags' },
			{ name: 'User Role Options', value: 'user_roles_options' },
			{ name: 'User Roles', value: 'roles' },
		],
		displayOptions: { show: show(['getFieldOptions']) },
	},
	{
		displayName: 'Lookup',
		name: 'optionKey',
		type: 'options',
		required: true,
		default: 'users',
		description: 'What to look up',
		options: [
			{ name: 'Automations', value: 'funnels' },
			{ name: 'Campaigns', value: 'campaigns' },
			{ name: 'Companies', value: 'companies' },
			{ name: 'Company Industries', value: 'company_industries' },
			{ name: 'Company Types', value: 'company_types' },
			{ name: 'Easy Digital Downloads Products', value: 'edd_products' },
			{ name: 'Email Sequences', value: 'email_sequences' },
			{ name: 'Post Types', value: 'post_type' },
			{ name: 'Product Selector (Easy Digital Downloads)', value: 'product_selector_edd' },
			{ name: 'Product Selector (Voxel)', value: 'product_selector_voxel' },
			{ name: 'Product Selector (WooCommerce Orders)', value: 'product_selector_woo_order' },
			{ name: 'Product Selector (WooCommerce)', value: 'product_selector_woo' },
			{ name: 'Voxel Product Types', value: 'voxel_product_types' },
			{ name: 'Voxel Products', value: 'voxel_products' },
			{ name: 'WooCommerce Categories', value: 'woo_categories' },
			{ name: 'WooCommerce Products', value: 'woo_products' },
			{ name: 'WordPress Users', value: 'users' },
		],
		displayOptions: { show: show(['getLookupOptions']) },
		routing: { send: { type: 'query', property: 'option_key' } },
	},
	{
		displayName: 'Taxonomy',
		name: 'taxonomy',
		type: 'string',
		required: true,
		default: 'category',
		placeholder: 'e.g. category',
		description: "The taxonomy's slug, such as category, post_tag or product_cat",
		displayOptions: { show: show(['getTaxonomyTerms']) },
		routing: { send: { type: 'query', property: 'taxonomy' } },
	},
	{
		displayName: 'Provider',
		name: 'cascadeProvider',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. woo_products',
		description: 'The provider key the add-on registered for the condition',
		displayOptions: { show: show(['getCascadeOptions']) },
		routing: { send: { type: 'query', property: 'provider' } },
	},
	...movedIntoCollection({
		collection: 'optionFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['getLookupOptions', 'getTaxonomyTerms', 'getCampaignOptions']),
		moved: [
			{
				displayName: 'Search',
				name: 'optionSearch',
				type: 'string',
				default: '',
				description: 'Only return choices whose name matches this text',
				displayOptions: {
					show: show(['getLookupOptions', 'getTaxonomyTerms', 'getCampaignOptions']),
				},
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	}),
	{
		displayName: 'Options',
		name: 'lookupOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getLookupOptions', 'getTaxonomyTerms']) },
		options: [
			{
				displayName: 'Always Include IDs',
				name: 'values',
				type: 'string',
				default: '',
				placeholder: 'e.g. 3, 8',
				description: 'IDs to return even when the search leaves them out, separated by commas',
				routing: {
					send: {
						type: 'query',
						property: 'values',
						value: '={{ String($value).split(",").map(id => id.trim()).filter(id => id !== "") }}',
					},
				},
			},
		],
	},
	{
		displayName: 'Options',
		name: 'subOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: { ...show(['getLookupOptions']), optionKey: ['post_type', 'woo_products'] } },
		options: [
			{
				displayName: 'Sub-Type',
				name: 'subOptionKey',
				type: 'string',
				default: '',
				placeholder: 'e.g. page',
				description: 'For Post Types, the post type slug to list. For WooCommerce Products, the product type.',
				routing: { send: { type: 'query', property: 'sub_option_key' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'fieldOptionOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getFieldOptions']) },
		options: [
			{
				displayName: 'Include List Contact Counts',
				name: 'withCount',
				type: 'boolean',
				default: false,
				description: 'Whether to add the number of contacts to each list',
				routing: {
					send: { type: 'query', property: 'with_count', value: '={{ $value ? ["lists"] : [] }}' },
				},
			},
		],
	},
	{
		displayName: 'Limit',
		name: 'campaignOptionsLimit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: show(['getCampaignOptions']) },
		routing: { send: { type: 'query', property: 'per_page' } },
	},
];
