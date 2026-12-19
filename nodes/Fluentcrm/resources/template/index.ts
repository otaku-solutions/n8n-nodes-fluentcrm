import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { templateLocator } from '../../shared/descriptions';
import {
	deletedCount,
	getManyFields,
	operationRouting,
	selectAllBody,
	selectAllFields,
	selectAllResult,
	resolveIdParameter,
	outputFields,
	jsonValue,
} from '../../shared/routing';
import { moreTemplateFields, moreTemplateOperations } from './more';
import { fluentApiRequest, getPath } from '../../shared/transport';

/** postReceive for Get Library Templates: drops image URLs; `file` is what Get Library Template takes. */
export async function builtInSummary(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	return items.map((item) => ({
		json: {
			id: item.json.id,
			title: item.json.title,
			description: item.json.short_description,
			file: item.json.content,
			link: item.json.link,
		},
	}));
}

type PreSendAction = (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
) => Promise<IHttpRequestOptions>;

/** Fields kept by 'Simplify' on Get Many (templates are WordPress posts). */
export const TEMPLATE_SIMPLE_FIELDS = [
	'ID',
	'post_title',
	'post_status',
	'design_template',
	'post_date',
	'post_modified',
];

/** Every template list field (WordPress post columns). */
export const TEMPLATE_FIELDS = [
	'ID',
	'post_author',
	'post_date',
	'post_date_gmt',
	'post_content',
	'post_title',
	'post_excerpt',
	'post_status',
	'comment_status',
	'ping_status',
	'post_name',
	'post_modified',
	'post_modified_gmt',
	'post_parent',
	'guid',
	'menu_order',
	'post_type',
	'comment_count',
	'design_template',
];

export const designOptions = [
	{ name: 'Classic', value: 'classic' },
	{ name: 'Plain', value: 'plain' },
	{ name: 'Raw HTML', value: 'raw_html' },
	{ name: 'Simple', value: 'simple' },
];

/** Node field name → FluentCRM template key. */
const FIELD_MAP: Record<string, string> = {
	name: 'post_title',
	subject: 'email_subject',
	body: 'post_content',
	preheader: 'post_excerpt',
	design: 'design_template',
};

/** Copies the node's fields that are set onto a template record. */
export function applyTemplateFields(current: IDataObject, fields: IDataObject): IDataObject {
	const next = { ...current };
	for (const [name, key] of Object.entries(FIELD_MAP)) {
		const value = fields[name];
		if (value !== undefined && value !== '') next[key] = value;
	}
	if (fields.editType) next.edit_type = fields.editType;
	if (fields.settings !== undefined && fields.settings !== '') next.settings = fields.settings;
	return next;
}

function itemIndex(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

async function readTemplate(this: IExecuteSingleFunctions, id: string): Promise<IDataObject> {
	const response = await fluentApiRequest.call(this, 'GET', `/templates/${id}`, {}, undefined, {
		itemIndex: itemIndex(this),
	});
	const template = getPath(response, 'template');
	return template && typeof template === 'object' ? { ...(template as IDataObject) } : {};
}

/** preSend for Create: `{ template: { post_title, email_subject, post_content, … } }`. */
export const createTemplateBody: PreSendAction = async function (requestOptions) {
	const extra = this.getNodeParameter('additionalFields', {}) as IDataObject;
	const template = applyTemplateFields(
		{ design_template: 'simple', edit_type: 'html' },
		{
			...extra,
			settings: jsonValue(this, extra.settings, 'Settings') as IDataObject | undefined,
			name: this.getNodeParameter('name', ''),
			subject: this.getNodeParameter('subject', ''),
			body: this.getNodeParameter('body', ''),
		},
	);
	return { ...requestOptions, body: { template } };
};

/**
 * preSend for Update: FluentCRM resets a subject left out of the body to
 * "Email template created at …", so the node sends the current template with
 * only the changed fields replaced.
 */
export const updateTemplateBody: PreSendAction = async function (requestOptions) {
	const id = await resolveIdParameter.call(this, 'templateId');
	const current = await readTemplate.call(this, id);
	const fields = this.getNodeParameter('updateFields', {}) as IDataObject;
	const settings = jsonValue(this, fields.settings, 'Settings') as IDataObject | undefined;
	return {
		...requestOptions,
		body: { template: applyTemplateFields(current, { ...fields, settings }) },
	};
};

/** postReceive for Get: the template record has no ID of its own; add it. */
export async function withTemplateId(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const id = Number(await resolveIdParameter.call(this, 'templateId'));
	return items.map((item) => ({ ...item, json: { id, ...item.json } }));
}

/** postReceive for Create, Duplicate and Update: reads the saved template back by `template_id`. */
export async function savedTemplate(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const id = String(items[0]?.json.template_id ?? '');
	if (id === '') return items;
	return [{ json: { id: Number(id), ...(await readTemplate.call(this, id)) } }];
}

/** preSend for Bulk Delete. */
export const bulkDeleteTemplatesBody: PreSendAction = async function (requestOptions) {
	const withIds = await selectAllBody({
		selection: 'templateSelection',
		ids: 'templateIds',
		label: 'Template IDs',
		key: 'template_ids',
		search: 'templateSearch',
		selectAll: 'true',
	}).call(this, requestOptions);
	return {
		...withIds,
		body: { ...((withIds.body as IDataObject) ?? {}), action_name: 'delete_templates' },
	};
};

const show = (operation: string[]) => ({ resource: ['template'], operation });
const byId = '/templates/{templateId}';

export const templateOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['template'] } },
	options: [
		{
			name: 'Bulk Delete',
			value: 'bulkDelete',
			action: 'Bulk delete templates',
			description: 'Permanently remove several email templates by ID',
			routing: operationRouting({
				method: 'POST',
				path: '/templates/do-bulk-action',
				preSend: [bulkDeleteTemplatesBody],
				postReceive: [
					selectAllResult('templateSelection', deletedCount('templateIds'), { deleted: true }),
				],
			}),
		},
		{
			name: 'Create',
			value: 'create',
			action: 'Create template',
			description: 'Add a new email template',
			routing: operationRouting({
				method: 'POST',
				path: '/templates',
				preSend: [createTemplateBody],
				postReceive: [savedTemplate],
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete template',
			description: 'Permanently remove an email template',
			routing: operationRouting({ method: 'DELETE', path: byId, deleted: true }),
		},
		{
			name: 'Duplicate',
			value: 'duplicate',
			action: 'Duplicate template',
			description: 'Copy an email template. The copy is saved as a draft.',
			routing: operationRouting({
				method: 'POST',
				path: '/templates/duplicate/{templateId}',
				postReceive: [savedTemplate],
			}),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get template',
			description: 'Retrieve an email template by ID',
			routing: operationRouting({
				method: 'GET',
				path: byId,
				rootProperty: 'template',
				postReceive: [withTemplateId],
			}),
		},
		{
			name: 'Get Library Template',
			value: 'getBuiltIn',
			action: 'Get library template',
			description:
				"Download one of FluentCRM's ready-made templates. It is not saved; use Create to keep it.",
			routing: operationRouting({
				method: 'POST',
				path: '/templates/built-in-template',
				rootProperty: 'template',
			}),
		},
		{
			name: 'Get Library Templates',
			value: 'getBuiltInList',
			action: 'Get library templates',
			description: "List FluentCRM's ready-made email templates",
			routing: operationRouting({
				method: 'GET',
				path: '/templates/built-in-templates',
				rootProperty: 'templates',
				postReceive: [builtInSummary],
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many templates',
			description: 'List email templates',
			routing: operationRouting({
				method: 'GET',
				path: '/templates',
				rootProperty: 'templates',
				simplifyFields: TEMPLATE_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Smart Codes',
			value: 'getSmartCodes',
			action: 'Get smart codes',
			description:
				'List the smart codes, such as {{contact.first_name}}, that templates and emails can use',
			routing: operationRouting({
				method: 'GET',
				path: '/templates/smartcodes',
				rootProperty: 'smartcodes',
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update template',
			description: "Change an email template's name, subject, body, preheader or design",
			routing: operationRouting({
				method: 'PUT',
				path: byId,
				preSend: [updateTemplateBody],
				postReceive: [savedTemplate],
			}),
		},
		...moreTemplateOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'get',
};

const templateFieldOptions: INodeProperties[] = [
	{
		displayName: 'Body',
		name: 'body',
		type: 'string',
		typeOptions: { rows: 6 },
		default: '',
		placeholder: 'e.g. <p>Hi {{contact.first_name}},</p>',
		description:
			'The email content, in HTML. Smart codes such as {{contact.first_name}} work here.',
	},
	{
		displayName: 'Design',
		name: 'design',
		type: 'options',
		options: designOptions,
		default: 'simple',
		description: 'The email layout FluentCRM wraps the body in',
	},
	{
		displayName: 'Name',
		name: 'name',
		description: 'The template name shown in FluentCRM',
		type: 'string',
		default: '',
		placeholder: 'e.g. Welcome Email',
	},
	{
		displayName: 'Editor Type',
		name: 'editType',
		type: 'string',
		default: '',
		placeholder: 'e.g. html',
		description:
			"The editor the template is edited in, such as 'html'. On Update, FluentCRM clears it when left out, so the node keeps the current one.",
	},
	{
		displayName: 'Preheader',
		name: 'preheader',
		type: 'string',
		default: '',
		description: 'The preview text email clients show after the subject',
	},
	{
		displayName: 'Settings',
		name: 'settings',
		type: 'json',
		default: '{}',
		description:
			"Template settings as JSON: 'template_config' (e.g. content_padding) and 'footer_settings' (custom_footer, footer_content). Replaces the stored settings.",
	},
	{
		displayName: 'Subject',
		name: 'subject',
		description: 'The email subject line. Smart codes such as {{contact.first_name}} work here.',
		type: 'string',
		default: '',
		placeholder: 'e.g. Welcome aboard, {{contact.first_name}}',
	},
];

export const templateFields: INodeProperties[] = [
	{
		...templateLocator,
		displayOptions: { show: show(['delete', 'duplicate', 'get', 'update']) },
	},
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		required: true,
		displayOptions: { show: show(['create']) },
		default: '',
		placeholder: 'e.g. Welcome Email',
		description: 'The template name shown in FluentCRM',
	},
	{
		displayName: 'Subject',
		name: 'subject',
		description: 'The email subject line. Smart codes such as {{contact.first_name}} work here.',
		type: 'string',
		required: true,
		displayOptions: { show: show(['create']) },
		default: '',
		placeholder: 'e.g. Welcome aboard, {{contact.first_name}}',
	},
	{
		displayName: 'Body',
		name: 'body',
		type: 'string',
		typeOptions: { rows: 6 },
		required: true,
		displayOptions: { show: show(['create']) },
		default: '',
		placeholder: 'e.g. <p>Hi {{contact.first_name}},</p>',
		description:
			'The email content, in HTML. Smart codes such as {{contact.first_name}} work here.',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: { show: show(['create']) },
		default: {},
		options: templateFieldOptions.filter((field) =>
			['design', 'editType', 'preheader', 'settings'].includes(field.name),
		),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: { show: show(['update']) },
		default: {},
		options: templateFieldOptions,
	},
	...selectAllFields(show(['bulkDelete']), {
		selection: 'templateSelection',
		search: 'templateSearch',
		noun: 'templates',
		idsLabel: 'Template IDs',
	}),
	{
		displayName: 'Template IDs',
		name: 'templateIds',
		type: 'string',
		required: true,
		displayOptions: { show: { ...show(['bulkDelete']), templateSelection: ['ids'] } },
		default: '',
		placeholder: 'e.g. 12, 15, 40',
		description: 'The IDs of the templates to delete, separated by commas',
	},
	...getManyFields(show(['getAll'])),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: { show: show(['getAll']) },
		default: {},
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Only templates whose name contains this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Statuses',
				name: 'types',
				type: 'multiOptions',
				options: [
					{ name: 'Draft', value: 'draft' },
					{ name: 'Published', value: 'publish' },
				],
				default: [],
				description: 'Only templates with one of these statuses',
				routing: { send: { type: 'query', property: 'types' } },
			},
			{
				displayName: 'Sort By',
				name: 'orderBy',
				description: 'The field to sort the results by',
				type: 'options',
				options: [
					{ name: 'Created', value: 'ID' },
					{ name: 'Name', value: 'post_title' },
					{ name: 'Updated', value: 'post_modified' },
				],
				default: 'ID',
				routing: { send: { type: 'query', property: 'orderBy' } },
			},
			{
				displayName: 'Sort Order',
				name: 'order',
				description: 'Whether to sort from lowest to highest or highest to lowest',
				type: 'options',
				options: [
					{ name: 'Ascending', value: 'asc' },
					{ name: 'Descending', value: 'desc' },
				],
				default: 'desc',
				routing: { send: { type: 'query', property: 'order' } },
			},
		],
	},
	...outputFields(show(['getAll']), TEMPLATE_FIELDS),

	{
		displayName: 'Template File URL',
		name: 'file',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://fluentcrm.com/wp-content/uploads/fluent-template-files/….json',
		description: "The template's 'file' from Get Library Templates",
		displayOptions: { show: show(['getBuiltIn']) },
		routing: { send: { type: 'body', property: 'file' } },
	},
	...moreTemplateFields,
];
