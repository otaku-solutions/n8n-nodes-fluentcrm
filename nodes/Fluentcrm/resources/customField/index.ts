import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { attachResponseKeys, operationRouting, withValues } from '../../shared/routing';
import { fluentApiRequest, getPath } from '../../shared/transport';

type PreSendAction = (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
) => Promise<IHttpRequestOptions>;

/**
 * Custom field definitions for contacts (`/custom-fields/contacts`) and
 * companies (`/companies/custom-fields`). FluentCRM has no per-field endpoint:
 * a save replaces the whole set. Add, Update and Delete therefore read the
 * current set, change one field and save the full list.
 */
export const CUSTOM_FIELD_PATH =
	"={{ $parameter.object === 'company' ? '/companies/custom-fields' : '/custom-fields/contacts' }}";

/** FluentCRM's UI field types: key shown in the editor → type stored on the field. */
export const FIELD_TYPES: Record<string, { label: string; stored: string; options: boolean }> = {
	text: { label: 'Single Line Text', stored: 'text', options: false },
	textarea: { label: 'Multi Line Text', stored: 'textarea', options: false },
	number: { label: 'Numeric Field', stored: 'number', options: false },
	'single-select': { label: 'Select Choice', stored: 'select-one', options: true },
	'multi-select': { label: 'Multiple Select Choice', stored: 'select-multi', options: true },
	radio: { label: 'Radio Choice', stored: 'radio', options: true },
	checkbox: { label: 'Checkboxes', stored: 'checkbox', options: true },
	date: { label: 'Date', stored: 'date', options: false },
	date_time: { label: 'Date and Time', stored: 'date_time', options: false },
};

const DEFAULT_GROUP = 'Default';

/** Turns a label into a field slug FluentCRM accepts: lowercase letters, digits and underscores. */
export function slugify(label: string): string {
	return label
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '');
}

/** Splits a comma-separated option list (or takes an array from an expression). */
export function optionList(value: unknown): string[] {
	const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
	return raw.map((option) => String(option).trim()).filter((option) => option !== '');
}

export interface FieldInput {
	label?: string;
	slug?: string;
	type?: string;
	options?: unknown;
	group?: string;
}

/** Builds one stored field definition from the node's inputs. */
export function buildField(input: FieldInput, current: IDataObject = {}): IDataObject {
	const typeKey = input.type ?? String(current.field_key ?? current.type ?? 'text');
	const type = FIELD_TYPES[typeKey] ?? FIELD_TYPES.text;
	const field: IDataObject = {
		...current,
		label: input.label ?? current.label,
		slug: input.slug ?? current.slug,
		field_key: FIELD_TYPES[typeKey] ? typeKey : 'text',
		type: type.stored,
		group: input.group ?? current.group ?? DEFAULT_GROUP,
	};
	if (type.options) {
		const options = input.options !== undefined ? optionList(input.options) : current.options;
		field.options = Array.isArray(options) ? options : [];
	} else {
		delete field.options;
	}
	return field;
}

/** Adds a field to the set. Refuses a slug that's already used. */
export function addField(fields: IDataObject[], field: IDataObject): IDataObject[] {
	if (fields.some((existing) => existing.slug === field.slug)) {
		throw new Error(`A custom field with the slug '${String(field.slug)}' already exists`);
	}
	return [...fields, field];
}

/** Replaces the field with `slug`, keeping every other field and the order. */
export function replaceField(
	fields: IDataObject[],
	slug: string,
	change: (current: IDataObject) => IDataObject,
): IDataObject[] {
	const index = fields.findIndex((field) => field.slug === slug);
	if (index === -1) throw new Error(`No custom field with the slug '${slug}'`);
	return fields.map((field, i) => (i === index ? change(field) : field));
}

/** Removes the field with `slug`, keeping every other field. */
export function removeField(fields: IDataObject[], slug: string): IDataObject[] {
	if (!fields.some((field) => field.slug === slug)) {
		throw new Error(`No custom field with the slug '${slug}'`);
	}
	return fields.filter((field) => field.slug !== slug);
}

function itemIndex(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

/** Reads the current definition set from the endpoint the request is about to save to. */
async function currentFields(
	this: IExecuteSingleFunctions,
	url: string,
): Promise<IDataObject[]> {
	const response = await fluentApiRequest.call(this, 'GET', url, {}, undefined, {
		itemIndex: itemIndex(this),
	});
	const fields = getPath(response, 'fields');
	return Array.isArray(fields) ? (fields as IDataObject[]) : [];
}

function fail(context: IExecuteSingleFunctions, error: unknown): never {
	throw new NodeOperationError(context.getNode(), (error as Error).message, {
		itemIndex: itemIndex(context),
	});
}

function selectedSlug(context: IExecuteSingleFunctions): string {
	const slug = String(context.getNodeParameter('fieldSlug', '') ?? '').trim();
	if (slug === '') {
		throw new NodeOperationError(context.getNode(), "'Field' is empty", {
			description: 'Choose the custom field from the list, or enter its slug.',
			itemIndex: itemIndex(context),
		});
	}
	return slug;
}

/** preSend for Create: current set + the new field. */
export const createFieldBody: PreSendAction = async function (requestOptions) {
	const label = String(this.getNodeParameter('label', '') ?? '').trim();
	const extra = this.getNodeParameter('additionalFields', {}) as IDataObject;
	const slug = String(extra.slug ?? '').trim() || slugify(label);
	if (label === '' || slug === '') {
		throw new NodeOperationError(this.getNode(), "'Label' is empty", {
			itemIndex: itemIndex(this),
		});
	}
	const field = buildField({
		label,
		slug,
		type: this.getNodeParameter('fieldType', 'text') as string,
		options: this.getNodeParameter('fieldOptions', '') as string,
		group: (extra.group as string | undefined) || undefined,
	});
	const fields = await currentFields.call(this, String(requestOptions.url));
	try {
		return { ...requestOptions, body: { fields: addField(fields, field) } };
	} catch (error) {
		fail(this, error);
	}
};

/** preSend for Update: current set with one field changed. */
export const updateFieldBody: PreSendAction = async function (requestOptions) {
	const slug = selectedSlug(this);
	const changes = this.getNodeParameter('updateFields', {}) as IDataObject;
	const fields = await currentFields.call(this, String(requestOptions.url));
	try {
		const next = replaceField(fields, slug, (current) =>
			buildField(
				{
					label: (changes.label as string | undefined) || undefined,
					type: (changes.fieldType as string | undefined) || undefined,
					options: changes.fieldOptions,
					group: (changes.group as string | undefined) || undefined,
				},
				current,
			),
		);
		return { ...requestOptions, body: { fields: next } };
	} catch (error) {
		fail(this, error);
	}
};

/** preSend for Delete: current set without one field. */
export const deleteFieldBody: PreSendAction = async function (requestOptions) {
	const slug = selectedSlug(this);
	const fields = await currentFields.call(this, String(requestOptions.url));
	try {
		return { ...requestOptions, body: { fields: removeField(fields, slug) } };
	} catch (error) {
		fail(this, error);
	}
};

/** postReceive for Create and Update: returns the saved field. */
export async function savedField(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const operation = this.getNodeParameter('operation') as string;
	const slug =
		operation === 'create'
			? String(
					((this.getNodeParameter('additionalFields', {}) as IDataObject).slug as string) ||
						slugify(String(this.getNodeParameter('label', ''))),
				)
			: String(this.getNodeParameter('fieldSlug', ''));
	const fields = getPath(items[0]?.json, 'fields');
	const field = Array.isArray(fields)
		? (fields as IDataObject[]).find((entry) => entry.slug === slug.trim())
		: undefined;
	return field ? [{ json: field }] : items;
}

/** postReceive for Get Many: one item per field, cut to 'Limit'. */
export async function fieldItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const fields = getPath(items[0]?.json, 'fields');
	const list = Array.isArray(fields) ? (fields as IDataObject[]) : [];
	const all = list.map((json) => ({ json }));
	if (this.getNodeParameter('returnAll', false) as boolean) return all;
	return all.slice(0, Number(this.getNodeParameter('limit', 50)));
}

/** preSend for Get Many: the 'Options' toggles become `with[]` values. */
export async function fieldsWithQuery(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('fieldListOptions', {}) as IDataObject;
	const values = withValues(options, { fieldTypes: 'field_types', fieldGroups: 'field_groups' });
	if (values.length === 0) return requestOptions;
	return { ...requestOptions, qs: { ...((requestOptions.qs as IDataObject) ?? {}), with: values } };
}

/** postReceive for Rename Group: one item per field now in the new group. */
export async function renamedGroup(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const newName = String(this.getNodeParameter('newName', ''));
	const fields = getPath(items[0]?.json, 'fields');
	const list = Array.isArray(fields) ? (fields as IDataObject[]) : [];
	return [
		{
			json: {
				group: newName,
				fields: list.filter((field) => field.group === newName).map((field) => field.slug),
			},
		},
	];
}

const show = (operation: string[]) => ({ resource: ['customField'], operation });

const typeOptions = Object.entries(FIELD_TYPES)
	.map(([value, type]) => ({ name: type.label, value }))
	.sort((a, b) => a.name.localeCompare(b.name));

const optionsTypes = Object.entries(FIELD_TYPES)
	.filter(([, type]) => type.options)
	.map(([key]) => key);

export const customFieldOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['customField'] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create custom field',
			description:
				'Add a custom field. FluentCRM saves all fields at once, so the node reads the current fields first and keeps them.',
			routing: operationRouting({
				method: 'PUT',
				path: CUSTOM_FIELD_PATH,
				preSend: [createFieldBody],
				postReceive: [savedField],
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete custom field',
			description:
				'Remove a custom field definition. Every other field is kept. Values already stored on records are not removed.',
			routing: operationRouting({
				method: 'PUT',
				path: CUSTOM_FIELD_PATH,
				preSend: [deleteFieldBody],
				deleted: true,
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many custom fields',
			description: 'List the custom field definitions',
			routing: operationRouting({
				method: 'GET',
				path: CUSTOM_FIELD_PATH,
				preSend: [fieldsWithQuery],
				postReceive: [fieldItems, attachResponseKeys(['field_types', 'field_groups'])],
			}),
		},
		{
			name: 'Rename Group',
			value: 'renameGroup',
			action: 'Rename custom field group',
			description: 'Rename a group of custom fields',
			routing: operationRouting({
				method: 'PUT',
				path: "={{ $parameter.object === 'company' ? '/companies/custom-fields/update_group_name' : '/custom-fields/contacts/update_group_name' }}",
				postReceive: [renamedGroup],
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update custom field',
			description:
				'Change one custom field. FluentCRM saves all fields at once, so the node reads the current fields first and keeps the others.',
			routing: operationRouting({
				method: 'PUT',
				path: CUSTOM_FIELD_PATH,
				preSend: [updateFieldBody],
				postReceive: [savedField],
			}),
		},
	],
	default: 'getAll',
};

export const customFieldFields: INodeProperties[] = [
	{
		displayName: 'Record Type',
		name: 'object',
		type: 'options',
		displayOptions: { show: { resource: ['customField'] } },
		options: [
			{ name: 'Contact', value: 'contact' },
			{ name: 'Company', value: 'company' },
		],
		default: 'contact',
		description:
			'Whether the custom fields belong to contacts or companies. Contact fields need a WordPress user that can manage FluentCRM settings.',
	},
	{
		displayName: 'Field Name or ID',
		name: 'fieldSlug',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getObjectCustomFields', loadOptionsDependsOn: ['object'] },
		required: true,
		displayOptions: { show: show(['update', 'delete']) },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	},
	{
		displayName: 'Label',
		name: 'label',
		type: 'string',
		required: true,
		displayOptions: { show: show(['create']) },
		default: '',
		placeholder: 'e.g. Membership Level',
		description: 'The field name shown in FluentCRM',
	},
	{
		displayName: 'Field Type',
		name: 'fieldType',
		description: 'The kind of value the field holds, such as text, a number, a date or a choice',
		type: 'options',
		displayOptions: { show: show(['create']) },
		options: typeOptions,
		default: 'text',
	},
	{
		displayName: 'Choices',
		name: 'fieldOptions',
		type: 'string',
		required: true,
		displayOptions: { show: { ...show(['create']), fieldType: optionsTypes } },
		default: '',
		placeholder: 'e.g. Bronze, Silver, Gold',
		description: 'The choices to offer, separated by commas',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: { show: show(['create']) },
		default: {},
		options: [
			{
				displayName: 'Group',
				name: 'group',
				type: 'string',
				default: '',
				placeholder: 'e.g. Default',
				description: 'The group to show the field in. Leave empty for Default.',
			},
			{
				displayName: 'Slug',
				name: 'slug',
				type: 'string',
				default: '',
				placeholder: 'e.g. membership_level',
				description:
					'The key the value is stored under. Leave empty to build it from the label. It cannot be changed later.',
			},
		],
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: { show: show(['update']) },
		default: {},
		options: [
			{
				displayName: 'Choices',
				name: 'fieldOptions',
				type: 'string',
				default: '',
				placeholder: 'e.g. Bronze, Silver, Gold',
				description:
					'The full list of choices, separated by commas. Replaces the current choices. Only used by select, radio and checkbox fields.',
			},
			{
				displayName: 'Field Type',
				name: 'fieldType',
				description:
					'The kind of value the field holds, such as text, a number, a date or a choice',
				type: 'options',
				options: typeOptions,
				default: 'text',
			},
			{
				displayName: 'Group',
				name: 'group',
				description:
					'The group the field is shown under in FluentCRM, for example "Custom Profile Data"',
				type: 'string',
				default: '',
				placeholder: 'e.g. Default',
			},
			{
				displayName: 'Label',
				name: 'label',
				description: 'The field name shown in FluentCRM',
				type: 'string',
				default: '',
				placeholder: 'e.g. Membership Level',
			},
		],
	},
	{
		displayName: 'Current Group Name or ID',
		name: 'oldName',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getCustomFieldGroups', loadOptionsDependsOn: ['object'] },
		required: true,
		displayOptions: { show: show(['renameGroup']) },
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		routing: { send: { type: 'body', property: 'old_name' } },
	},
	{
		displayName: 'New Group Name',
		name: 'newName',
		description: 'The new name for the group',
		type: 'string',
		required: true,
		displayOptions: { show: show(['renameGroup']) },
		default: '',
		placeholder: 'e.g. Membership',
		routing: { send: { type: 'body', property: 'new_name' } },
	},
	{
		displayName: 'Options',
		name: 'fieldListOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getAll']) },
		options: [
			{
				displayName: 'Include Field Groups',
				name: 'fieldGroups',
				type: 'boolean',
				default: false,
				description: "Whether to add 'field_groups' to each item: the groups fields can be put in",
			},
			{
				displayName: 'Include Field Types',
				name: 'fieldTypes',
				type: 'boolean',
				default: false,
				description: "Whether to add 'field_types' to each item: the field types FluentCRM offers",
			},
		],
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		displayOptions: { show: show(['getAll']) },
		default: false,
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		displayOptions: { show: { ...show(['getAll']), returnAll: [false] } },
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
	},
];
