import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { addToBody, idListBody, operationRouting } from '../../shared/routing';
import { movedIntoCollection, optionalParameter } from '../../shared/versioning';

/**
 * Automation routes beyond the editor basics: FluentCRM's ready-made
 * automation templates, sticky notes, the email action, step sync and webhook testing.
 * Routes: GET /funnels/templates, POST /funnels/create-from-template,
 * POST /funnels/remove-bulk-subscribers, PUT /funnels/{id}/sticky-note,
 * POST /funnels/{id}/sequences/save-email-action, GET /funnels/{id}/syncable-counts,
 * POST /funnels/{id}/sync-new-steps, POST /funnels/send-test-webhook.
 * Not offered: POST /funnels/{id}/export checks a browser-session nonce
 * (wp_verify_nonce), so it always answers 403 to application passwords.
 */

const show = (operation: string[]) => ({ resource: ['automation'], operation });

function parseJson(
	context: IExecuteSingleFunctions,
	name: string,
	label: string,
	raw: unknown = context.getNodeParameter(name, '{}'),
): IDataObject {
	if (typeof raw !== 'string') return (raw as IDataObject) ?? {};
	try {
		return JSON.parse(raw || '{}') as IDataObject;
	} catch {
		throw new NodeOperationError(context.getNode(), `'${label}' isn't valid JSON`, {
			description: `Give a JSON object in '${label}'.`,
		});
	}
}

/** postReceive for Get Templates: one item per template, with its category names. */
export async function automationTemplateItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const templates = (items[0]?.json.templates as IDataObject[] | undefined) ?? [];
	return (Array.isArray(templates) ? templates : Object.values(templates)).map((json) => ({
		json: json as IDataObject,
	}));
}

/** preSend for Create From Template: `{template: {content: <template JSON URL>}}`. */
export async function fromTemplateBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		body: { template: { content: this.getNodeParameter('templateUrl') } },
	};
}

/** preSend for Save Email Action: `action_data` is the email step's settings JSON. */
export async function emailActionBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	return {
		...requestOptions,
		body: { action_data: parseJson(this, 'actionData', 'Email Action') },
	};
}

/** preSend for Send Test Webhook: `{data: {remote_url, sending_method, request_format, …}}`. */
export async function testWebhookBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const extra = parseJson(
		this,
		'webhookSettings',
		'Webhook Settings',
		optionalParameter(this, 'webhookSettings', 'sendTestWebhookOptions', '{}'),
	);
	return {
		...requestOptions,
		body: {
			data: {
				remote_url: this.getNodeParameter('remoteUrl'),
				sending_method: this.getNodeParameter('sendingMethod', 'POST'),
				request_format: this.getNodeParameter('requestFormat', 'json'),
				body_data_type: 'subscriber_data',
				...extra,
			},
		},
	};
}

/** preSend for Bulk Add Labels: the label IDs as `labels`. */
async function labelsBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const raw = this.getNodeParameter('bulkLabelIds', []) as string[] | string;
	const labels = (Array.isArray(raw) ? raw : String(raw).split(','))
		.map((id) => Number(String(id).trim()))
		.filter((id) => id > 0);
	return {
		...requestOptions,
		body: { ...((requestOptions.body as IDataObject) ?? {}), labels },
	};
}

export const moreAutomationOperations: INodePropertyOptions[] = [
	{
		name: 'Bulk Add Labels',
		value: 'bulkAddLabels',
		action: 'Bulk add labels to automations',
		description: 'Add labels to several automations',
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/do-bulk-action',
			preSend: [
				addToBody({ action_name: 'apply_labels' }),
				idListBody('labelAutomationIds', 'Automation IDs', 'funnel_ids'),
				labelsBody,
			],
		}),
	},
	{
		name: 'Bulk Set Status',
		value: 'bulkSetStatus',
		action: 'Bulk set automation status',
		description: 'Publish several automations or set them back to draft',
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/do-bulk-action',
			preSend: [
				addToBody({ action_name: 'change_funnel_status' }),
				idListBody('statusAutomationIds', 'Automation IDs', 'funnel_ids'),
			],
		}),
	},
	{
		name: 'Create From Template',
		value: 'createFromTemplate',
		action: 'Create automation from template',
		description: "Create an automation from one of FluentCRM's ready-made templates",
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/create-from-template',
			preSend: [fromTemplateBody],
			rootProperty: 'funnel',
		}),
	},
	{
		name: 'Get Syncable Counts',
		value: 'getSyncableCounts',
		action: 'Get automation syncable counts',
		description: 'Count the contacts that would get the steps added since they entered',
		routing: operationRouting({
			method: 'GET',
			path: '/funnels/{automationId}/syncable-counts',
		}),
	},
	{
		name: 'Get Templates',
		value: 'getTemplates',
		action: 'Get automation templates',
		description: "List FluentCRM's ready-made automation templates",
		routing: operationRouting({
			method: 'GET',
			path: '/funnels/templates',
			postReceive: [automationTemplateItems],
		}),
	},
	{
		name: 'Remove Contact Runs',
		value: 'removeRuns',
		action: 'Remove automation contact runs',
		description:
			"Remove contacts from automations by their run ID (the 'ID' from 'Get Contacts'), across automations",
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/remove-bulk-subscribers',
			preSend: [idListBody('runIds', 'Run IDs', 'funnel_subscriber_ids')],
		}),
	},
	{
		name: 'Save Email Action',
		value: 'saveEmailAction',
		action: 'Save automation email action',
		description: 'Create or update the email a Send Email step sends',
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/{automationId}/sequences/save-email-action',
			preSend: [emailActionBody],
		}),
	},
	{
		name: 'Send Test Webhook',
		value: 'sendTestWebhook',
		action: 'Send automation test webhook',
		description: 'Send a sample contact to a URL the way an Outgoing Webhook step would',
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/send-test-webhook',
			preSend: [testWebhookBody],
		}),
	},
	{
		name: 'Sync New Steps',
		value: 'syncNewSteps',
		action: 'Sync automation new steps',
		description:
			'Requires FluentCRM Pro. Run steps added to a published automation for the contacts already in it.',
		routing: operationRouting({
			method: 'POST',
			path: '/funnels/{automationId}/sync-new-steps',
		}),
	},
	{
		name: 'Update Sticky Note',
		value: 'updateStickyNote',
		action: 'Update automation sticky note',
		description: 'Set or clear the note shown on the automation editor',
		routing: operationRouting({
			method: 'PUT',
			path: '/funnels/{automationId}/sticky-note',
		}),
	},
];

export const moreAutomationFields: INodeProperties[] = [
	{
		displayName: 'Automation IDs',
		name: 'labelAutomationIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 3, 4',
		description: 'IDs of the automations to label, separated by commas',
		displayOptions: { show: show(['bulkAddLabels']) },
	},
	{
		displayName: 'Label Names or IDs',
		name: 'bulkLabelIds',
		type: 'multiOptions',
		typeOptions: { loadOptionsMethod: 'getLabels' },
		required: true,
		default: [],
		description:
			'Labels to add. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: show(['bulkAddLabels']) },
	},
	{
		displayName: 'Automation IDs',
		name: 'statusAutomationIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 12, 13',
		description: 'IDs of the automations to change, separated by commas',
		displayOptions: { show: show(['bulkSetStatus']) },
	},
	{
		displayName: 'Status',
		name: 'bulkAutomationStatus',
		type: 'options',
		required: true,
		default: 'draft',
		description: 'The status the automations get',
		options: [
			{ name: 'Draft', value: 'draft' },
			{ name: 'Published', value: 'published' },
		],
		displayOptions: { show: show(['bulkSetStatus']) },
		routing: { send: { type: 'body', property: 'status' } },
	},
	{
		displayName: 'Template URL',
		name: 'templateUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://fluentcrm.com/.../welcome.json',
		description:
			"The template's JSON URL: the 'content' value from 'Get Templates'. Only fluentcrm.com and wpmanageninja.com URLs are accepted.",
		displayOptions: { show: show(['createFromTemplate']) },
	},
	{
		displayName: 'Run IDs',
		name: 'runIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 31, 32',
		description: 'Automation run IDs to remove, separated by commas',
		displayOptions: { show: show(['removeRuns']) },
	},
	{
		displayName: 'Email Action',
		name: 'actionData',
		type: 'json',
		required: true,
		default: '{\n  "campaign": {\n    "email_subject": "",\n    "email_body": ""\n  }\n}',
		description:
			"The Send Email step's settings as JSON: 'campaign' (email_subject, email_body, design_template, settings) and 'mailer_settings'",
		displayOptions: { show: show(['saveEmailAction']) },
	},
	{
		displayName: 'Note',
		name: 'stickyNote',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		description: 'Text of the note. Leave empty to remove the note.',
		displayOptions: { show: show(['updateStickyNote']) },
		routing: { send: { type: 'body', property: 'content' } },
	},
	{
		displayName: 'URL',
		name: 'remoteUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://example.com/hook',
		description: 'Where to send the test request',
		displayOptions: { show: show(['sendTestWebhook']) },
	},
	{
		displayName: 'Method',
		name: 'sendingMethod',
		type: 'options',
		default: 'POST',
		description: 'HTTP method of the test request',
		options: [
			{ name: 'GET', value: 'GET' },
			{ name: 'POST', value: 'POST' },
		],
		displayOptions: { show: show(['sendTestWebhook']) },
	},
	{
		displayName: 'Format',
		name: 'requestFormat',
		type: 'options',
		default: 'json',
		description: 'How the body is encoded',
		options: [
			{ name: 'Form', value: 'form' },
			{ name: 'JSON', value: 'json' },
		],
		displayOptions: { show: show(['sendTestWebhook']) },
	},
	...movedIntoCollection({
		collection: 'sendTestWebhookOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['sendTestWebhook']),
		moved: [
			{
				displayName: 'Webhook Settings',
				name: 'webhookSettings',
				type: 'json',
				default: '{}',
				description:
					'Other Outgoing Webhook step settings as JSON, e.g. body_data_type, body_data_values, header_type, header_data',
				displayOptions: { show: show(['sendTestWebhook']) },
			},
		],
	}),
];
