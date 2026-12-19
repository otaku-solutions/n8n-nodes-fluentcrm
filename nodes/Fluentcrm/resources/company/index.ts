import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	PostReceiveAction,
	PreSendAction,
} from 'n8n-workflow';
import { COMPANY_FIELDS, COMPANY_SIMPLE_FIELDS, companyLocator } from '../../shared/descriptions';
import {
	addToBody,
	deletedCount,
	getManyFields,
	idList,
	idListBody,
	idsOf,
	keepCurrentValue,
	operationRouting,
	resolveIdParameter,
	outputFields,
} from '../../shared/routing';
import { movedIntoCollection } from '../../shared/versioning';

const show = (operation: string[]) => ({ resource: ['company'], operation });
const GET_PATH = '/companies/{companyId}';

/**
 * Companies are an optional FluentCRM module. While it is off, every company
 * route answers 403 (CompanyPolicy checks Helper::isCompanyEnabled()).
 */
export const COMPANIES_MODULE = 'Companies';
/** Not named `module`: a top-level `module` clashes with CommonJS in the built file. */
const companiesModule = COMPANIES_MODULE;

/** Company locator for Get: adds look-ups by name, email and phone (`find_by`). */
const lookupMode = (displayName: string, name: string, placeholder: string) => ({
	displayName,
	name,
	type: 'string' as const,
	placeholder,
});
export const companyGetLocator: INodeProperties = {
	...companyLocator,
	modes: [
		...(companyLocator.modes ?? []),
		lookupMode('By Name', 'name', 'e.g. Acme Inc'),
		lookupMode('By Email', 'email', 'e.g. hello@example.com'),
		lookupMode('By Phone', 'phone', 'e.g. +4930123456'),
	],
};

/** preSend: puts the chosen company in `company_ids`. */
export const companyIdsBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const companyId = await resolveIdParameter.call(this, 'companyId');
	return {
		...requestOptions,
		body: { ...((requestOptions.body as IDataObject) ?? {}), company_ids: [Number(companyId)] },
	};
};

/** preSend for Search Unattached Contacts: the chosen company goes in `company_id`. */
export const companyIdQuery: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const companyId = await resolveIdParameter.call(this, 'companyId');
	return { ...requestOptions, qs: { ...(requestOptions.qs ?? {}), company_id: companyId } };
};

/** postReceive factory for attach and detach: `{ [flag]: true, count }`. */
export function contactsChanged(flag: 'attached' | 'detached'): PostReceiveAction {
	return async function (this: IExecuteSingleFunctions): Promise<INodeExecutionData[]> {
		const count = idList.call(this, 'contactIds', 'Contact IDs').length;
		return [{ json: { [flag]: true, count } }];
	};
}

/** Company types FluentCRM ships with (`Helper::companyTypes()`; sites can add more with a filter). */
const companyTypeOptions = ['Other', 'Partner', 'Prospect', 'Reseller', 'Vendor'].map((value) => ({
	name: value,
	value,
}));

/** preSend for Set Property: the chosen company goes out as `companies: [id]`. */
export const setPropertyCompanies: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const companyId = await resolveIdParameter.call(this, 'companyId');
	return {
		...requestOptions,
		body: { ...((requestOptions.body as IDataObject) ?? {}), companies: [Number(companyId)] },
	};
};

/** preSend for Bulk Update: FluentCRM's category or type bulk action; the new value goes in `new_status`. */
export const bulkUpdateBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const property = this.getNodeParameter('bulkProperty', 'category') as string;
	const spec: Record<string, [string, string]> = {
		category: ['change_company_category', 'newCategory'],
		type: ['change_company_type', 'newType'],
	};
	const [action, parameter] = spec[property] ?? spec.category;
	return {
		...requestOptions,
		body: {
			...((requestOptions.body as IDataObject) ?? {}),
			action_name: action,
			new_status: this.getNodeParameter(parameter, '') as string,
		},
	};
};

/** preSend for Search's 'Always Include IDs': `values[]`. */
export const companySearchValues: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('searchOptions', {}) as IDataObject;
	const ids = idsOf(options.values);
	if (ids.length === 0) return requestOptions;
	return { ...requestOptions, qs: { ...((requestOptions.qs as IDataObject) ?? {}), values: ids } };
};

/** postReceive for Bulk Update: `{ updated: true, count }`. */
export const updatedCount: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
): Promise<INodeExecutionData[]> {
	return [
		{ json: { updated: true, count: idList.call(this, 'companyIds', 'Company IDs').length } },
	];
};

export const companyOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['company'] } },
	options: [
		{
			name: 'Add Contacts',
			value: 'attachContacts',
			action: 'Add contacts to company',
			description: 'Link contacts to a company',
			routing: operationRouting({
				method: 'POST',
				path: '/companies/attach-subscribers',
				module: companiesModule,
				preSend: [companyIdsBody, idListBody('contactIds', 'Contact IDs', 'subscriber_ids')],
				postReceive: [contactsChanged('attached')],
			}),
		},
		{
			name: 'Bulk Delete',
			value: 'bulkDelete',
			action: 'Bulk delete companies',
			description: 'Permanently remove several companies',
			routing: operationRouting({
				method: 'POST',
				path: '/companies/do-bulk-action',
				module: companiesModule,
				preSend: [
					addToBody({ action_name: 'delete_companies' }),
					idListBody('companyIds', 'Company IDs', 'company_ids'),
				],
				postReceive: [deletedCount('companyIds')],
			}),
		},
		{
			name: 'Bulk Update',
			value: 'bulkUpdate',
			action: 'Bulk update companies',
			description: 'Change the category or type of several companies',
			routing: operationRouting({
				method: 'POST',
				path: '/companies/do-bulk-action',
				module: companiesModule,
				preSend: [idListBody('companyIds', 'Company IDs', 'company_ids'), bulkUpdateBody],
				postReceive: [updatedCount],
			}),
		},
		{
			name: 'Create',
			value: 'create',
			action: 'Create company',
			description: 'Add a new company',
			routing: operationRouting({
				method: 'POST',
				path: '/companies',
				module: companiesModule,
				rootProperty: 'company',
				simplifyFields: COMPANY_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete company',
			description: 'Permanently remove a company',
			routing: operationRouting({
				method: 'DELETE',
				path: GET_PATH,
				module: companiesModule,
				deleted: true,
			}),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get company',
			description: 'Retrieve a company by ID, name, email or phone',
			routing: operationRouting({
				method: 'GET',
				path: GET_PATH,
				module: companiesModule,
				findBy: { parameter: 'companyId', label: 'Company' },
				notFoundParameter: 'options.ifNotFound',
				rootProperty: 'company',
				simplifyFields: COMPANY_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many companies',
			description: 'List companies',
			routing: operationRouting({
				method: 'GET',
				path: '/companies',
				module: companiesModule,
				rootProperty: 'companies.data',
				simplifyFields: COMPANY_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Profile Section',
			value: 'getProfileSection',
			action: 'Get company profile section',
			description: 'Get a custom section another plugin adds to the company profile',
			routing: operationRouting({
				method: 'GET',
				path: '/companies/{companyId}/custom_tab_view',
				module: companiesModule,
			}),
		},
		{
			name: 'Remove Contacts',
			value: 'detachContacts',
			action: 'Remove contacts from company',
			description: 'Unlink contacts from a company. The contacts stay in FluentCRM.',
			routing: operationRouting({
				method: 'POST',
				path: '/companies/detach-subscribers',
				module: companiesModule,
				preSend: [companyIdsBody, idListBody('contactIds', 'Contact IDs', 'subscriber_ids')],
				postReceive: [contactsChanged('detached')],
			}),
		},
		{
			name: 'Search',
			value: 'search',
			action: 'Search companies',
			description: 'Find companies whose name matches a search term',
			routing: operationRouting({
				method: 'GET',
				path: '/companies/search',
				module: companiesModule,
				preSend: [companySearchValues],
				rootProperty: 'results',
			}),
		},
		{
			name: 'Search Unattached Contacts',
			value: 'searchUnattachedContacts',
			action: 'Search contacts not in company',
			description: 'Find contacts that are not linked to a company yet',
			routing: operationRouting({
				method: 'GET',
				path: '/companies/search-unattached-contacts',
				module: companiesModule,
				preSend: [companyIdQuery],
				rootProperty: 'results',
			}),
		},
		{
			name: 'Set Property',
			value: 'setProperty',
			action: 'Set property on company',
			description: 'Set the type, logo or owner of a company',
			routing: operationRouting({
				method: 'PUT',
				path: '/companies/companies-property',
				module: companiesModule,
				preSend: [setPropertyCompanies],
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update company',
			description: "Change a company's details",
			routing: operationRouting({
				method: 'PUT',
				path: GET_PATH,
				module: companiesModule,
				rootProperty: 'company',
				simplifyFields: COMPANY_SIMPLE_FIELDS,
				preSend: [keepCurrentValue(GET_PATH, 'company', '', 'name')],
			}),
		},
	],
	default: 'create',
};

const text = (
	displayName: string,
	name: string,
	key: string,
	placeholder: string,
): INodeProperties => ({
	displayName,
	name,
	type: 'string',
	default: '',
	placeholder,
	routing: { send: { type: 'body', property: key } },
});

function companyFields(includeName: boolean, isCreate = false): INodeProperties[] {
	const fields: INodeProperties[] = [
		text('Address Line 1', 'addressLine1', 'address_line_1', 'e.g. 1 Main Street'),
		text('Address Line 2', 'addressLine2', 'address_line_2', 'e.g. Suite 200'),
		text('City', 'city', 'city', 'e.g. Berlin'),
		{ ...text('Country', 'country', 'country', 'e.g. DE'), description: 'Two-letter country code' },
		{
			...text('Description', 'description', 'description', 'e.g. Our biggest reseller'),
			typeOptions: { rows: 3 },
		},
		text('Email', 'email', 'email', 'e.g. hello@example.com'),
		{
			displayName: 'Employees',
			name: 'employeesNumber',
			type: 'number',
			default: 0,
			typeOptions: { minValue: 0 },
			description: 'Number of employees',
			routing: { send: { type: 'body', property: 'employees_number' } },
		},
		text('Facebook URL', 'facebookUrl', 'facebook_url', 'e.g. https://facebook.com/example'),
		text('Industry', 'industry', 'industry', 'e.g. Software'),
		text(
			'LinkedIn URL',
			'linkedinUrl',
			'linkedin_url',
			'e.g. https://linkedin.com/company/example',
		),
		text('Logo URL', 'logo', 'logo', 'e.g. https://example.com/logo.png'),
		...(includeName ? [text('Name', 'name', 'name', 'e.g. Acme Inc')] : []),
		{
			displayName: 'Owner Contact ID',
			name: 'ownerId',
			type: 'number',
			default: 0,
			typeOptions: { minValue: 0 },
			description: 'ID of the contact who owns the company',
			routing: { send: { type: 'body', property: 'owner_id' } },
		},
		text('Phone', 'phone', 'phone', 'e.g. +4930123456'),
		text('Postal Code', 'postalCode', 'postal_code', 'e.g. 10115'),
		text('State', 'state', 'state', 'e.g. Berlin'),
		text('Twitter URL', 'twitterUrl', 'twitter_url', 'e.g. https://x.com/example'),
		text('Type', 'type', 'type', 'e.g. customer'),
		text('Website', 'website', 'website', 'e.g. https://example.com'),
	];
	if (isCreate) {
		fields.splice(fields.findIndex((field) => field.name === 'country') + 1, 0, {
			displayName: 'Contact ID to Link',
			name: 'intendedContactId',
			type: 'number',
			default: 0,
			typeOptions: { minValue: 0 },
			description:
				"Link the new company to this contact, and make it the contact's primary company if it has none",
			routing: { send: { type: 'body', property: 'intended_contact_id' } },
		});
	}
	return fields;
}

export const companyFieldsDescription: INodeProperties[] = [
	{
		...companyLocator,
		displayOptions: {
			show: show([
				'attachContacts',
				'delete',
				'detachContacts',
				'getProfileSection',
				'searchUnattachedContacts',
				'setProperty',
				'update',
			]),
		},
	},
	{
		displayName: 'Property',
		name: 'property',
		description: 'Which property to set on the company',
		type: 'options',
		required: true,
		default: 'type',
		options: [
			{ name: 'Logo URL', value: 'logo' },
			{ name: 'Owner', value: 'owner_id' },
			{ name: 'Type', value: 'type' },
		],
		displayOptions: { show: show(['setProperty']) },
		routing: { send: { type: 'body', property: 'property' } },
	},
	{
		displayName: 'Type',
		name: 'typeValue',
		type: 'options',
		required: true,
		default: 'Prospect',
		options: companyTypeOptions,
		description:
			'The company type. Types added on the site with a filter can be set with an expression.',
		displayOptions: { show: { ...show(['setProperty']), property: ['type'] } },
		routing: { send: { type: 'body', property: 'value' } },
	},
	{
		displayName: 'Logo URL',
		name: 'logoValue',
		description: 'A public URL of the logo image',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://example.com/logo.png',
		displayOptions: { show: { ...show(['setProperty']), property: ['logo'] } },
		routing: { send: { type: 'body', property: 'value' } },
	},
	{
		displayName: 'Owner User ID',
		name: 'ownerValue',
		type: 'number',
		required: true,
		default: 0,
		typeOptions: { minValue: 1 },
		description: "The contact ID of the company's owner",
		displayOptions: { show: { ...show(['setProperty']), property: ['owner_id'] } },
		routing: { send: { type: 'body', property: 'value' } },
	},
	{ ...companyGetLocator, displayOptions: { show: show(['get']) } },
	{
		displayName: 'Contact IDs',
		name: 'contactIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 12, 15, 40',
		description: 'IDs of the contacts, separated by commas',
		displayOptions: { show: show(['attachContacts', 'detachContacts']) },
	},
	{
		displayName: 'Company IDs',
		name: 'companyIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 3, 8',
		description: 'IDs of the companies, separated by commas',
		displayOptions: { show: show(['bulkDelete', 'bulkUpdate']) },
	},
	{
		displayName: 'Property',
		name: 'bulkProperty',
		type: 'options',
		options: [
			{ name: 'Category', value: 'category' },
			{ name: 'Type', value: 'type' },
		],
		default: 'category',
		description: 'What to change on every company',
		displayOptions: { show: show(['bulkUpdate']) },
	},
	{
		displayName: 'Category Name or ID',
		name: 'newCategory',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getCompanyCategories' },
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: { ...show(['bulkUpdate']), bulkProperty: ['category'] } },
	},
	{
		displayName: 'Type Name or ID',
		name: 'newType',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getCompanyTypes' },
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: { ...show(['bulkUpdate']), bulkProperty: ['type'] } },
	},
	{
		displayName: 'Search',
		name: 'search',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. acme',
		description: 'Text to look for in company names',
		displayOptions: { show: show(['search']) },
		routing: { send: { type: 'query', property: 'search' } },
	},
	{
		displayName: 'Options',
		name: 'searchOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['search']) },
		options: [
			{
				displayName: 'Always Include IDs',
				name: 'values',
				type: 'string',
				default: '',
				placeholder: 'e.g. 3, 8',
				description: 'Company IDs to return even when they do not match, separated by commas',
			},
			{
				displayName: 'Exclude Companies of Contact ID',
				name: 'subscriberId',
				type: 'number',
				default: 0,
				typeOptions: { minValue: 0 },
				description: 'Leave out the companies this contact already belongs to',
				routing: { send: { type: 'query', property: 'subscriber_id' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['get']) },
		options: [
			{
				displayName: 'If No Company Found',
				name: 'ifNotFound',
				type: 'options',
				default: 'error',
				options: [
					{
						name: 'Return Nothing',
						value: 'returnNothing',
						description: 'Output no items and carry on',
					},
					{
						name: 'Stop With Message',
						value: 'error',
						description: 'Stop the workflow with a message',
					},
				],
				description: 'What to do when no company matches',
			},
		],
	},
	{
		...text('Name', 'name', 'name', 'e.g. Acme Inc'),
		required: true,
		description: 'The company name shown in FluentCRM',
		displayOptions: { show: show(['create']) },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['create']) },
		options: companyFields(false, true),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['update']) },
		options: companyFields(true),
	},
	{
		displayName: 'Section',
		name: 'sectionProvider',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. my_plugin_section',
		description: 'Key the plugin registered the profile section under',
		displayOptions: { show: show(['getProfileSection']) },
		routing: { send: { type: 'query', property: 'section_provider' } },
	},
	...movedIntoCollection({
		collection: 'searchUnattachedContactsFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['searchUnattachedContacts']),
		moved: [
			{
				displayName: 'Search',
				name: 'contactSearch',
				type: 'string',
				default: '',
				placeholder: 'e.g. nathan',
				description:
					'Text to look for in contact names and emails. Leave empty for the newest contacts.',
				displayOptions: { show: show(['searchUnattachedContacts']) },
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	}),
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: show(['searchUnattachedContacts']) },
		routing: { send: { type: 'query', property: 'limit' } },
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
				...text('Search', 'search', 'search', 'e.g. acme'),
				description: 'Matches the company name and other text fields',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Category Names or IDs',
				name: 'categories',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getCompanyCategories' },
				default: [],
				description:
					'Only companies in these categories. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				routing: { send: { type: 'query', property: 'inline_filters.company_categories' } },
			},
			{
				displayName: 'Type Names or IDs',
				name: 'types',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getCompanyTypes' },
				default: [],
				description:
					'Only companies of these types. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				routing: { send: { type: 'query', property: 'inline_filters.company_types' } },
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
				type: 'options',
				options: [
					{ name: 'Created At', value: 'created_at' },
					{ name: 'Employees', value: 'employees_number' },
					{ name: 'ID', value: 'id' },
					{ name: 'Industry', value: 'industry' },
					{ name: 'Name', value: 'name' },
					{ name: 'Type', value: 'type' },
					{ name: 'Updated At', value: 'updated_at' },
				],
				default: 'id',
				description: 'The field to sort the results by',
				routing: { send: { type: 'query', property: 'sort_by' } },
			},
			{
				displayName: 'Sort Order',
				name: 'sortOrder',
				type: 'options',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				default: 'DESC',
				description: 'Whether to sort from lowest to highest or highest to lowest',
				routing: { send: { type: 'query', property: 'sort_order' } },
			},
		],
	},
	...outputFields(show(['create', 'get', 'getAll', 'update']), COMPANY_FIELDS),
];
