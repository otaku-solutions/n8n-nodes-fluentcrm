import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { contactStatusOptions } from '../../shared/descriptions';
import { operationRouting } from '../../shared/routing';
import { fluentApiRequest } from '../../shared/transport';
import { movedIntoCollection, optionalParameter } from '../../shared/versioning';

/**
 * WordPress users on the site, and importing them as contacts.
 * Routes: GET /users, GET /users/roles, POST /import/users.
 */

const show = (operation: string[]) => ({ resource: ['wpUser'], operation });

/** Most pages one Import run walks through (100 users each). */
const MAX_IMPORT_PAGES = 1000;

function roleList(this: IExecuteSingleFunctions): string[] {
	const raw = this.getNodeParameter('roles', []) as string[] | string;
	return (Array.isArray(raw) ? raw : String(raw).split(','))
		.map((role) => String(role).trim())
		.filter((role) => role !== '');
}

/** preSend for Import to Contacts: the body for page 1. */
export async function importBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('importOptions', {}) as IDataObject;
	const body: IDataObject = {
		roles: roleList.call(this),
		tags: optionalParameter<string[]>(this, 'tags', 'importOptions', []) ?? [],
		lists: optionalParameter<string[]>(this, 'lists', 'importOptions', []) ?? [],
		new_status: this.getNodeParameter('status', 'subscribed'),
		update: options.update === false ? 'no' : 'yes',
		double_optin_email: options.double_optin_email === true ? 'yes' : 'no',
		import_silently: options.import_silently === true ? 'yes' : 'no',
		page: 1,
	};
	return { ...requestOptions, body };
}

/**
 * postReceive for Import to Contacts: FluentCRM imports 100 users per call,
 * so the node calls again with the next page until `has_more` is false.
 */
export async function importAllPages(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	let response: IDataObject = items[0]?.json ?? {};
	const total = response.record_total;
	const request = await importBody.call(this, { url: '/import/users', method: 'POST' });
	const body = request.body as IDataObject;
	let page = 1;
	while (response.has_more === true && page < MAX_IMPORT_PAGES) {
		page++;
		response = (await fluentApiRequest.call(
			this,
			'POST',
			'/import/users',
			{},
			{
				...body,
				page,
			},
		)) as IDataObject;
	}
	return [{ json: { imported: true, users: total, pages: page } }];
}

export const wpUserOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['wpUser'] } },
	options: [
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many users',
			description: 'List WordPress users on the site, up to 100',
			routing: operationRouting({
				method: 'GET',
				path: '/users',
				rootProperty: 'users',
			}),
		},
		{
			name: 'Get Roles',
			value: 'getRoles',
			action: 'Get user roles',
			description: 'List the user roles on the site',
			routing: operationRouting({
				method: 'GET',
				path: '/users/roles',
				postReceive: [roleItems],
			}),
		},
		{
			name: 'Import to Contacts',
			value: 'import',
			action: 'Import users as contacts',
			description: 'Add WordPress users with the chosen roles as contacts, with lists and tags',
			routing: operationRouting({
				method: 'POST',
				path: '/import/users',
				preSend: [importBody],
				postReceive: [importAllPages],
				hint: 'WordPress user import must be allowed in FluentCRM settings.',
			}),
		},
	],
	default: 'getAll',
};

/** postReceive for Get Roles: `{roles:{key:{name}}}` → one item per role, without capabilities. */
export async function roleItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const roles = (items[0]?.json.roles as IDataObject | undefined) ?? {};
	return Object.entries(roles).map(([key, value]) => ({
		json: { role: key, name: (value as IDataObject)?.name ?? key },
	}));
}

const LISTS: INodeProperties = {
	displayName: 'List Names or IDs',
	name: 'lists',
	type: 'multiOptions',
	typeOptions: { loadOptionsMethod: 'getLists' },
	default: [],
	description:
		'Lists to add the contacts to. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
};

const TAGS: INodeProperties = {
	displayName: 'Tag Names or IDs',
	name: 'tags',
	type: 'multiOptions',
	typeOptions: { loadOptionsMethod: 'getTags' },
	default: [],
	description:
		'Tags to give the contacts. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
};

/** Import's Options on node version 1. */
const IMPORT_OPTIONS: INodeProperties[] = [
	{
		displayName: 'Import Silently',
		name: 'import_silently',
		type: 'boolean',
		default: false,
		description: 'Whether to skip automations that list and tag changes would start',
	},
	{
		displayName: 'Send Double Opt-In Email',
		name: 'double_optin_email',
		type: 'boolean',
		default: false,
		description: 'Whether pending contacts get the confirmation email',
	},
	{
		displayName: 'Update Existing Contacts',
		name: 'update',
		type: 'boolean',
		default: true,
		description: 'Whether contacts that already exist are updated from their WordPress user',
	},
];

export const wpUserFields: INodeProperties[] = [
	{
		displayName: 'Roles',
		name: 'roles',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. customer, subscriber',
		description:
			"Role keys separated by commas. Users with any of them are imported. 'Get Roles' lists them.",
		displayOptions: { show: show(['import']) },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: show(['getAll']) },
		routing: { send: { type: 'query', property: 'limit' } },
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
				displayName: 'Fields',
				name: 'fields',
				type: 'multiOptions',
				options: [
					{ name: 'Display Name', value: 'display_name' },
					{ name: 'Email', value: 'user_email' },
					{ name: 'ID', value: 'ID' },
					{ name: 'Login', value: 'user_login' },
					{ name: 'Nice Name', value: 'user_nicename' },
				],
				default: [],
				description: 'User fields to return. FluentCRM returns ID, display name and email when none are chosen.',
				routing: { send: { type: 'query', property: 'fields' } },
			},
			{
				displayName: 'Role',
				name: 'role',
				type: 'string',
				default: '',
				placeholder: 'e.g. subscriber',
				description: "Return only users with this role key. 'Get Roles' lists them.",
				routing: { send: { type: 'query', property: 'roles' } },
			},
		],
	},
	{
		displayName: 'Contact Status',
		name: 'status',
		type: 'options',
		options: contactStatusOptions,
		default: 'subscribed',
		description: 'The status new contacts get',
		displayOptions: { show: show(['import']) },
	},
	...movedIntoCollection({
		collection: 'importOptions',
		show: show(['import']),
		moved: [LISTS, TAGS],
		existing: IMPORT_OPTIONS,
	}),
];
