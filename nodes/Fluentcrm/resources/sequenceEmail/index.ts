import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	PostReceiveAction,
	PreSendAction,
} from 'n8n-workflow';
import { sequenceEmailLocator, sequenceLocator } from '../../shared/descriptions';
import {
	operationRouting,
	resolveIdParameter,
	resolvePath,
	outputFields,
} from '../../shared/routing';
import { fluentApiRequest, getPath } from '../../shared/transport';
import { CAMPAIGN_FIELDS } from '../campaign';
import {
	proSequenceEmailEmailOperations,
	proSequenceEmailFields,
	proSequenceEmailOperations,
	proSequenceEmailSequenceOperations,
} from './pro';
import { applyOrFail, DAYS, utmFieldOptions } from './fields';

export { applyEmailFields, applyUtmFields, UTM_KEYS, utmFieldOptions } from './fields';

const show = (operation: string[]) => ({ resource: ['sequenceEmail'], operation });
const BASE = '/sequences/{sequenceId}/email';
const ITEM = `${BASE}/{sequenceEmailId}`;

export const SEQUENCE_EMAIL_SIMPLE_FIELDS = [
	'id',
	'parent_id',
	'title',
	'email_subject',
	'email_pre_header',
	'status',
	'delay',
	'settings',
	'created_at',
	'updated_at',
];

/**
 * Delay units, as FluentCRM's sequence email editor sends them. The editor
 * really sends `Months` with a capital M (3.3.5 admin bundle, EditEmail.js).
 */
export const delayUnitOptions = [
	{ name: 'Days', value: 'days' },
	{ name: 'Hours', value: 'hours' },
	{ name: 'Minutes', value: 'minutes' },
	{ name: 'Months', value: 'Months' },
	{ name: 'Weeks', value: 'weeks' },
];

function itemIndexOf(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

async function currentEmail(this: IExecuteSingleFunctions, template: string): Promise<IDataObject> {
	const { url } = await resolvePath.call(this, template);
	const response = await fluentApiRequest.call(this, 'GET', url, { with: ['sequence'] }, undefined, {
		pro: true,
		itemIndex: itemIndexOf(this),
	});
	const email = getPath(response, 'email');
	return email && typeof email === 'object' ? (email as IDataObject) : {};
}

/**
 * preSend for Create: starts from FluentCRM's blank email (`email/0`), so the
 * new email gets the same default settings as one made in the editor.
 */
export const createEmailBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const blank = await currentEmail.call(this, `${BASE}/0`);
	const additional = this.getNodeParameter('additionalFields', {}) as IDataObject;
	const email = applyOrFail(this, blank, {
		...additional,
		subject: this.getNodeParameter('subject', '') as string,
		body: this.getNodeParameter('body', '') as string,
	});
	delete email.id;
	return { ...requestOptions, body: { email } };
};

/**
 * preSend for Update: FluentCRM saves the whole email, so the current email is
 * read first and only the fields the user set are changed.
 */
export const updateEmailBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const current = await currentEmail.call(this, ITEM);
	const fields = this.getNodeParameter('updateFields', {}) as IDataObject;
	return { ...requestOptions, body: { email: applyOrFail(this, current, fields) } };
};

/** preSend for Duplicate: the email to copy goes in the body as `email_id`. */
export const duplicateEmailBody: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const id = await resolveIdParameter.call(this, 'sequenceEmailId');
	return { ...requestOptions, body: { email_id: Number(id) } };
};

/**
 * preSend for Get: FluentCRM reads `with` with no default and passes it to
 * in_array(), so a request without it fails with a 500 (Pro 3.3.5).
 */
export const withSequence: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), with: ['sequence'] },
	};
};

/** preSend for Get Many: asks the sequence for its emails (`with[]=sequence_emails`). */
export const withSequenceEmails: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), with: ['sequence_emails'] },
	};
};

/** postReceive for Get Many: the list isn't paged, so 'Limit' is applied here. */
export const limitEmails: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	if (this.getNodeParameter('returnAll', false) as boolean) return items;
	return items.slice(0, Number(this.getNodeParameter('limit', 50)));
};

export const sequenceEmailOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['sequenceEmail'] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create sequence email',
			description: 'Requires FluentCRM Pro. Add an email to the end of an email sequence.',
			routing: operationRouting({
				method: 'POST',
				path: BASE,
				pro: true,
				rootProperty: 'email',
				preSend: [createEmailBody],
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete sequence email',
			description: 'Requires FluentCRM Pro. Permanently remove an email from an email sequence.',
			routing: operationRouting({ method: 'DELETE', path: ITEM, pro: true, deleted: true }),
		},
		{
			name: 'Duplicate',
			value: 'duplicate',
			action: 'Duplicate sequence email',
			description: 'Requires FluentCRM Pro. Copy an email within its email sequence.',
			routing: operationRouting({
				method: 'POST',
				path: `${BASE}/duplicate`,
				pro: true,
				rootProperty: 'email',
				preSend: [duplicateEmailBody],
			}),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get sequence email',
			description: 'Requires FluentCRM Pro. Retrieve one email of an email sequence.',
			routing: operationRouting({
				method: 'GET',
				path: ITEM,
				pro: true,
				rootProperty: 'email',
				preSend: [withSequence],
				simplifyFields: SEQUENCE_EMAIL_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many sequence emails',
			description:
				'Requires FluentCRM Pro. List the emails of an email sequence, in sending order.',
			routing: operationRouting({
				method: 'GET',
				path: '/sequences/{sequenceId}',
				pro: true,
				rootProperty: 'sequence_emails',
				simplifyFields: SEQUENCE_EMAIL_SIMPLE_FIELDS,
				preSend: [withSequenceEmails],
				postReceive: [limitEmails],
			}),
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update sequence email',
			description: "Requires FluentCRM Pro. Change an email's subject, body or wait time.",
			routing: operationRouting({
				method: 'PUT',
				path: ITEM,
				pro: true,
				rootProperty: 'email',
				preSend: [updateEmailBody],
			}),
		},
		...proSequenceEmailOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'get',
};

const emailFieldOptions = (forUpdate: boolean): INodeProperties[] => [
	...(forUpdate
		? [
				{
					displayName: 'Body',
					name: 'body',
					type: 'string' as const,
					typeOptions: { rows: 6 },
					default: '',
					placeholder: 'e.g. <p>Welcome aboard!</p>',
					description: 'The email content, in HTML',
				},
			]
		: []),
	{
		displayName: 'Allowed Days',
		name: 'allowedDays',
		type: 'multiOptions',
		options: DAYS,
		default: [],
		description: 'Send only on these days. Empty sends on any day.',
	},
	{
		displayName: 'Delay',
		name: 'delay',
		type: 'number',
		typeOptions: { minValue: 0 },
		default: 0,
		description:
			"How long after the contact starts the sequence this email is sent, in 'Delay Unit'",
	},
	{
		displayName: 'Delay Unit',
		name: 'delayUnit',
		description: 'The unit of the wait time before this email is sent',
		type: 'options',
		options: delayUnitOptions,
		default: 'days',
	},
	{
		displayName: 'Design',
		name: 'design',
		type: 'options',
		options: [
			{ name: 'Classic', value: 'classic' },
			{ name: 'Plain', value: 'plain' },
			{ name: 'Raw HTML', value: 'raw_html' },
			{ name: 'Simple', value: 'simple' },
			{ name: 'Visual Builder', value: 'visual_builder' },
		],
		default: 'simple',
		description: 'The email layout FluentCRM wraps the body in',
	},
	{
		displayName: 'Preheader',
		name: 'preheader',
		type: 'string',
		default: '',
		placeholder: 'e.g. A quick hello from the team',
		description: 'The preview text shown after the subject in most inboxes',
	},
	{
		displayName: 'Send From',
		name: 'sendFrom',
		type: 'string',
		default: '',
		placeholder: 'e.g. 09:00',
		description:
			"Start of the time window to send in, HH:MM in the site's time zone. Empty both to send at any time.",
	},
	{
		displayName: 'Send Until',
		name: 'sendUntil',
		type: 'string',
		default: '',
		placeholder: 'e.g. 17:00',
		description: "End of the time window to send in, HH:MM in the site's time zone",
	},
	...(forUpdate
		? [
				{
					displayName: 'Subject',
					name: 'subject',
					description:
						'The email subject line. Smart codes such as {{contact.first_name}} work here.',
					type: 'string' as const,
					default: '',
					placeholder: 'e.g. Welcome to the club',
				},
			]
		: []),
	{
		displayName: 'Template ID',
		name: 'templateId',
		type: 'number',
		default: 0,
		description: 'ID of the email template the email is based on',
	},
	...utmFieldOptions,
	{
		displayName: 'Visual Builder Design',
		name: 'visualDesign',
		type: 'json',
		default: '{}',
		description: "The visual builder's design JSON, used when 'Design' is Visual Builder",
	},
];

export const sequenceEmailFields: INodeProperties[] = [
	{
		...sequenceLocator,
		displayOptions: {
			show: show([
				...proSequenceEmailSequenceOperations,
				'create',
				'delete',
				'duplicate',
				'get',
				'getAll',
				'update',
			]),
		},
	},
	{
		...sequenceEmailLocator,
		displayOptions: {
			show: show([...proSequenceEmailEmailOperations, 'delete', 'duplicate', 'get', 'update']),
		},
	},
	{
		displayName: 'Subject',
		name: 'subject',
		description: 'The email subject line. Smart codes such as {{contact.first_name}} work here.',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Welcome to the club',
		displayOptions: { show: show(['create']) },
	},
	{
		displayName: 'Body',
		name: 'body',
		type: 'string',
		required: true,
		typeOptions: { rows: 6 },
		default: '',
		placeholder: 'e.g. <p>Welcome aboard!</p>',
		description: 'The email content, in HTML',
		displayOptions: { show: show(['create']) },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['create']) },
		options: emailFieldOptions(false),
	},
	{
		displayName: 'Update Fields',
		name: 'updateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: show(['update']) },
		options: emailFieldOptions(true),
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
	...outputFields(show(['get', 'getAll']), CAMPAIGN_FIELDS),
	...proSequenceEmailFields,
];
