import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { buildResource, type BuiltOperation, type FieldSpec } from '../../shared/builder';
import { fluentApiRequest } from '../../shared/transport';
import { optionalParameter } from '../../shared/versioning';

/**
 * FluentCRM Pro SMS and WhatsApp campaigns (the Messaging feature). Routes:
 * GET/POST /messaging/campaigns, GET/PUT/DELETE /messaging/campaigns/{id},
 * POST /{id}/duplicate, GET /{id}/estimated-recipients-count,
 * GET/DELETE /{id}/one-time-audience and its upload, paste, process, activate
 * and recipients routes, POST /{id}/pause, /resume, /schedule, /unschedule,
 * GET /{id}/processing-stat, /status, /recipients, POST /{id}/tag-actions,
 * PUT /{id}/update-labels, POST /messaging/campaigns/do-bulk-action,
 * POST /messaging/campaigns/estimated-contacts.
 */

export const MESSAGING_NOTE =
	" Needs the Messaging feature on and the SMS or WhatsApp channel turned on in 'Setting'.";

const SEND_HINT = 'This sends real SMS or WhatsApp messages to contacts.';

const CAMPAIGN_ID: FieldSpec = {
	displayName: 'Campaign ID',
	name: 'messageCampaignId',
	type: 'number',
	in: 'path',
	required: true,
	default: 0,
	description: "The SMS or WhatsApp campaign's ID. 'Get Many' lists them.",
};

const RECIPIENTS_DEFAULT =
	'{\n  "subscribers": [{ "list": "all", "tag": "all" }],\n  "excludedSubscribers": [],\n  "sending_filter": "list_tag"\n}';

const RECIPIENTS_HINT =
	"As JSON: 'subscribers' and 'excludedSubscribers' as list/tag rows ('all' for any), and 'sending_filter' (list_tag, dynamic_segment with 'dynamic_segment' {id, slug}, or advanced_filters with 'advanced_filters').";

const TOKEN: FieldSpec = {
	displayName: 'Import Session',
	name: 'audienceSession',
	type: 'string',
	required: true,
	key: 'token',
	default: '',
	description: "The 'token' that 'Upload Audience' or 'Paste Audience' returned",
};

function jsonValue(context: IExecuteSingleFunctions, raw: unknown, label: string): unknown {
	if (typeof raw !== 'string') return raw;
	try {
		return JSON.parse(raw);
	} catch {
		throw new NodeOperationError(context.getNode(), `'${label}' isn't valid JSON`, {
			description: `Give valid JSON in '${label}'.`,
		});
	}
}

/**
 * preSend for Update: FluentCRM needs the title and message on every save and
 * replaces the settings whole, so the current campaign is read and the
 * changes laid over it.
 */
export async function updateCampaignBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const id = this.getNodeParameter('messageCampaignId', 0) as number;
	const response = (await fluentApiRequest.call(
		this,
		'GET',
		`/messaging/campaigns/${id}`,
	)) as IDataObject;
	const current = (response.campaign as IDataObject | undefined) ?? {};
	const changes = this.getNodeParameter('messageCampaignUpdateFields', {}) as IDataObject;
	const body: IDataObject = {
		title: current.title,
		message_content: current.message_content,
	};
	if (changes.title) body.title = changes.title;
	if (changes.messageContent) body.message_content = changes.messageContent;
	if (changes.nextStep) body.next_step = Number(changes.nextStep);
	if (changes.recipients !== undefined && changes.recipients !== '') {
		const value = jsonValue(this, changes.recipients, 'Recipients');
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			throw new NodeOperationError(this.getNode(), "'Recipients' isn't a JSON object", {
				description: "Give a JSON object in 'Recipients'.",
			});
		}
		body.settings = {
			...((current.settings as IDataObject | undefined) ?? {}),
			...(value as IDataObject),
		};
	}
	return { ...requestOptions, body };
}

/** preSend for Upload Audience: the binary file as multipart form data. */
export async function audienceUploadBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const property = this.getNodeParameter('audienceBinaryProperty', 'data') as string;
	const binary = this.helpers.assertBinaryData(property);
	const buffer = await this.helpers.getBinaryDataBuffer(property);
	const form = new FormData();
	form.append(
		'file',
		new Blob([new Uint8Array(buffer)], { type: binary.mimeType || 'text/csv' }),
		binary.fileName ?? 'audience.csv',
	);
	const headers = { ...((requestOptions.headers as IDataObject) ?? {}) };
	delete headers['Content-Type'];
	delete headers['content-type'];
	return { ...requestOptions, headers, body: form, json: false };
}

/** postReceive for Upload Audience: the answer can arrive as text because the request isn't JSON. */
export async function parseTextAnswer(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	return items.map((item) =>
		typeof item.json === 'string' ? { ...item, json: JSON.parse(item.json) as IDataObject } : item,
	);
}

/** preSend for Get Many: FluentCRM reads `with` as an array (a plain string answers 500). */
export async function withLabels(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const options = this.getNodeParameter('getAllOptions', {}) as IDataObject;
	if (options.includeLabels !== true) return requestOptions;
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), with: ['stats'] },
	};
}

/** preSend for Schedule: a send time also needs `sending_type: schedule`. */
export async function scheduleBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const when = String(
		optionalParameter(this, 'messageScheduledAt', 'scheduleOptions', '') ?? '',
	).trim();
	if (!when) return { ...requestOptions, body: {} };
	return {
		...requestOptions,
		body: { scheduled_at: when.replace('T', ' ').slice(0, 19), sending_type: 'schedule' },
	};
}

/**
 * postReceive for Process Audience: FluentCRM reads 500 rows per call, so the
 * call is repeated until the import session says it is complete.
 */
export async function processAudienceLoop(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	let session = (items[0]?.json.import_session as IDataObject | undefined) ?? {};
	const id = this.getNodeParameter('messageCampaignId', 0) as number;
	const options = this.getNodeParameter('processAudienceOptions', {}) as IDataObject;
	const body: IDataObject = { token: this.getNodeParameter('audienceSession', '') };
	if (options.default_country) body.default_country = options.default_country;
	if (options.mapping)
		body.mapping = jsonValue(this, options.mapping, 'Column Mapping') as IDataObject;
	let calls = 1;
	while (session.completed !== true && session.has_more !== false && calls < 1000) {
		const response = (await fluentApiRequest.call(
			this,
			'POST',
			`/messaging/campaigns/${id}/one-time-audience/process`,
			{},
			body,
		)) as IDataObject;
		session = (response.import_session as IDataObject | undefined) ?? {};
		calls += 1;
	}
	return [{ json: { ...session, calls } }];
}

/** postReceive for Tag Recipients: calls page after page until `has_more` is false. */
export async function tagActionsLoop(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	let last = items[0]?.json ?? {};
	const total = last.total_count;
	let processed = Number(last.processed_contacts ?? 0);
	const id = this.getNodeParameter('messageCampaignId', 0) as number;
	const tags = (this.getNodeParameter('messageTagIds', '') as string)
		.split(',')
		.map((tag) => tag.trim())
		.filter((tag) => tag !== '');
	let page = 1;
	while (last.has_more === true && page < 10_000) {
		page += 1;
		last = (await fluentApiRequest.call(
			this,
			'POST',
			`/messaging/campaigns/${id}/tag-actions`,
			{},
			{
				action_type: this.getNodeParameter('messageTagAction', 'add_tags'),
				tags,
				activity_type: this.getNodeParameter('messageActivityType', 'all_recipients'),
				processing_page: page,
			},
		)) as IDataObject;
		processed += Number(last.processed_contacts ?? 0);
	}
	return [{ json: { processed_contacts: processed, total_count: total, pages: page } }];
}

const RECIPIENTS_CHANGE_HINT = 'The recipient settings to change. ' + RECIPIENTS_HINT;

const ops: BuiltOperation[] = [
	{
		value: 'getAll',
		name: 'Get Many',
		action: 'Get many SMS or WhatsApp campaigns',
		description: 'List SMS and WhatsApp campaigns.' + MESSAGING_NOTE,
		method: 'GET',
		path: '/messaging/campaigns',
		pro: true,
		rootProperty: 'campaigns',
		list: 'paged',
		preSend: [withLabels],
		options: [
			{
				displayName: 'Search',
				name: 'searchBy',
				type: 'string',
				in: 'query',
				default: '',
				description: 'Text to search titles for',
			},
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				in: 'query',
				default: 'sms',
				options: [
					{ name: 'SMS', value: 'sms' },
					{ name: 'WhatsApp', value: 'whatsapp' },
				],
				description: 'Only campaigns on this channel',
			},
			{
				displayName: 'Statuses',
				name: 'statuses',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. draft, archived',
				description:
					'Statuses, comma-separated: draft, pending-scheduled, scheduled, processing, working, paused, archived, failed',
			},
			{
				displayName: 'Label IDs',
				name: 'labels',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. 2',
				description: 'Only campaigns with any of these labels, comma-separated',
			},
			{
				displayName: 'Include Labels',
				name: 'includeLabels',
				type: 'boolean',
				in: 'none',
				default: false,
				description: "Whether to add each campaign's labels and setup step",
			},
			{
				displayName: 'Sort By',
				name: 'sort_by',
				type: 'options',
				in: 'query',
				default: 'id',
				options: [
					{ name: 'Created At', value: 'created_at' },
					{ name: 'ID', value: 'id' },
					{ name: 'Scheduled At', value: 'scheduled_at' },
					{ name: 'Status', value: 'status' },
					{ name: 'Title', value: 'title' },
				],
				description: 'The field to sort by',
			},
			{
				displayName: 'Order',
				name: 'sort_type',
				type: 'options',
				in: 'query',
				default: 'DESC',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				description: 'The sort direction',
			},
		],
	},
	{
		value: 'get',
		name: 'Get',
		action: 'Get SMS or WhatsApp campaign',
		description: 'Get an SMS or WhatsApp campaign with its message and settings',
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}',
		pro: true,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'create',
		name: 'Create',
		action: 'Create SMS or WhatsApp campaign',
		description:
			"Create an SMS or WhatsApp campaign as a draft. Send it with 'Schedule'." + MESSAGING_NOTE,
		method: 'POST',
		path: '/messaging/campaigns',
		pro: true,
		rootProperty: 'campaign',
		fields: [
			{
				displayName: 'Title',
				name: 'messageCampaignTitle',
				type: 'string',
				key: 'title',
				required: true,
				default: '',
				description: 'The name of the campaign',
			},
			{
				displayName: 'Channel',
				name: 'messageChannel',
				type: 'options',
				key: 'channel',
				default: 'sms',
				options: [
					{ name: 'SMS', value: 'sms' },
					{ name: 'WhatsApp', value: 'whatsapp' },
				],
				description: 'Whether to send by SMS or WhatsApp',
			},
			{
				displayName: 'Message',
				name: 'messageContent',
				type: 'string',
				key: 'message_content',
				required: true,
				rows: 4,
				default: '',
				description: 'The text to send. Smart codes such as {{contact.first_name}} work.',
			},
		],
		options: [
			{
				displayName: 'Delay',
				name: 'delay',
				type: 'number',
				default: 0,
				description: 'A whole-number delay stored with the campaign',
			},
			{
				displayName: 'Recipients',
				name: 'settings',
				type: 'json',
				default: RECIPIENTS_DEFAULT,
				description: RECIPIENTS_HINT,
			},
			{
				displayName: 'Scheduled At',
				name: 'scheduled_at',
				type: 'string',
				default: '',
				placeholder: 'e.g. 2027-01-31 09:00:00',
				description:
					"A send time stored with the draft, Y-m-d H:i:s in the site's time zone. 'Schedule' is what sends it.",
			},
			{
				displayName: 'Sender Number',
				name: 'sender_number',
				type: 'string',
				default: '',
				placeholder: 'e.g. +15550100',
				description: 'The number to send from. Empty uses the channel setting.',
			},
		],
	},
	{
		value: 'update',
		name: 'Update',
		action: 'Update SMS or WhatsApp campaign',
		description:
			'Change the title, message or recipients. Values you leave out keep their current ones.',
		method: 'PUT',
		path: '/messaging/campaigns/{messageCampaignId}',
		pro: true,
		rootProperty: 'campaign',
		preSend: [updateCampaignBody],
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'duplicate',
		name: 'Duplicate',
		action: 'Duplicate SMS or WhatsApp campaign',
		description:
			"Copy a campaign as a draft. The copy's title starts with '[Duplicate]'; a one-time audience isn't copied.",
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/duplicate',
		pro: true,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'delete',
		name: 'Delete',
		action: 'Delete SMS or WhatsApp campaign',
		description: 'Permanently remove a campaign with its sent message history',
		method: 'DELETE',
		path: '/messaging/campaigns/{messageCampaignId}',
		pro: true,
		deleted: true,
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'deleteMany',
		name: 'Delete Many',
		action: 'Delete many SMS or WhatsApp campaigns',
		description: 'Permanently remove several campaigns with their sent message history',
		method: 'POST',
		path: '/messaging/campaigns/do-bulk-action',
		pro: true,
		deleted: true,
		fixedBody: { action_name: 'delete_campaigns' },
		fields: [
			{
				displayName: 'Campaign IDs',
				name: 'messageCampaignIds',
				type: 'string',
				key: 'campaign_ids',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 3, 4',
				description: 'SMS or WhatsApp campaign IDs, comma-separated',
			},
		],
	},
	{
		value: 'addLabels',
		name: 'Add Labels to Many',
		action: 'Add labels to SMS or WhatsApp campaigns',
		description: 'Add labels to several campaigns at once',
		method: 'POST',
		path: '/messaging/campaigns/do-bulk-action',
		pro: true,
		fixedBody: { action_name: 'apply_labels' },
		fields: [
			{
				displayName: 'Campaign IDs',
				name: 'messageCampaignIds',
				type: 'string',
				key: 'campaign_ids',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 3, 4',
				description: 'SMS or WhatsApp campaign IDs, comma-separated',
			},
			{
				displayName: 'Label IDs',
				name: 'messageBulkLabelIds',
				type: 'string',
				key: 'labels',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 2',
				description: 'Label IDs, comma-separated',
			},
		],
	},
	{
		value: 'updateLabels',
		name: 'Update Labels',
		action: 'Update SMS or WhatsApp campaign labels',
		description: 'Add labels to a campaign or remove them',
		method: 'PUT',
		path: '/messaging/campaigns/{messageCampaignId}/update-labels',
		pro: true,
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Action',
				name: 'messageLabelAction',
				type: 'options',
				key: 'action',
				default: 'attach',
				options: [
					{ name: 'Add', value: 'attach' },
					{ name: 'Remove', value: 'detach' },
				],
				description: 'Whether to add or remove the labels',
			},
			{
				displayName: 'Label IDs',
				name: 'messageLabelIds',
				type: 'string',
				key: 'label_ids',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 2, 5',
				description: 'Label IDs, comma-separated',
			},
		],
	},
	{
		value: 'estimateContacts',
		name: 'Count Matching Contacts',
		action: 'Count contacts for SMS or WhatsApp campaign',
		description:
			'Count the subscribed contacts some recipient settings would reach, leaving out those blocked on the channel',
		method: 'POST',
		path: '/messaging/campaigns/estimated-contacts',
		pro: true,
		fields: [
			{
				displayName: 'Channel',
				name: 'messageChannel',
				type: 'options',
				key: 'channel',
				default: 'sms',
				options: [
					{ name: 'SMS', value: 'sms' },
					{ name: 'WhatsApp', value: 'whatsapp' },
				],
				description: 'Whether to send by SMS or WhatsApp',
			},
			{
				displayName: 'Recipients',
				name: 'messageRecipients',
				type: 'json',
				in: 'none',
				default: RECIPIENTS_DEFAULT,
				description: RECIPIENTS_HINT,
			},
		],
		preSend: [
			async function (this: IExecuteSingleFunctions, requestOptions: IHttpRequestOptions) {
				const value = jsonValue(
					this,
					this.getNodeParameter('messageRecipients', '{}'),
					'Recipients',
				);
				if (!value || typeof value !== 'object' || Array.isArray(value)) {
					throw new NodeOperationError(this.getNode(), "'Recipients' isn't a JSON object", {
						description: "Give a JSON object in 'Recipients'.",
					});
				}
				return {
					...requestOptions,
					body: { ...((requestOptions.body as IDataObject) ?? {}), ...(value as IDataObject) },
				};
			},
		],
	},
	{
		value: 'getEstimatedCount',
		name: 'Get Recipient Count',
		action: 'Get SMS or WhatsApp campaign recipient count',
		description: "Count the contacts a campaign will reach (or reached, once it's sent)",
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/estimated-recipients-count',
		pro: true,
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'schedule',
		name: 'Schedule',
		action: 'Schedule SMS or WhatsApp campaign',
		description:
			"Send a draft campaign now, or at 'Send At'. A one-time audience needs consent confirmed when it was activated.",
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/schedule',
		pro: true,
		hint: SEND_HINT,
		preSend: [scheduleBody],
		fields: [CAMPAIGN_ID],
		options: [
			{
				displayName: 'Send At',
				name: 'messageScheduledAt',
				type: 'dateTime',
				in: 'none',
				default: '',
				description: "When to send, in the site's time zone. Empty sends now.",
				moved: true,
			},
		],
	},
	{
		value: 'unschedule',
		name: 'Unschedule',
		action: 'Unschedule SMS or WhatsApp campaign',
		description:
			'Return a scheduled campaign to draft. Messages still waiting to go out are removed; sent ones are kept.',
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/unschedule',
		pro: true,
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'pause',
		name: 'Pause',
		action: 'Pause SMS or WhatsApp campaign',
		description: 'Pause a campaign that is sending',
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/pause',
		pro: true,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'resume',
		name: 'Resume',
		action: 'Resume SMS or WhatsApp campaign',
		description: 'Carry on sending a paused campaign',
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/resume',
		pro: true,
		hint: SEND_HINT,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'getStatus',
		name: 'Get Status',
		action: 'Get SMS or WhatsApp campaign status',
		description: 'Get how many messages a campaign has sent, by status',
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/status',
		pro: true,
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'getProcessingStat',
		name: 'Get Processing State',
		action: 'Get SMS or WhatsApp campaign processing state',
		description: "Check whether a campaign is still preparing its messages ('reload' false)",
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/processing-stat',
		pro: true,
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'getRecipients',
		name: 'Get Recipients',
		action: 'Get SMS or WhatsApp campaign recipients',
		description: 'List the messages a campaign sent, with each contact and delivery status',
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/recipients',
		pro: true,
		rootProperty: 'recipients',
		list: 'paged',
		fields: [CAMPAIGN_ID],
		options: [
			{
				displayName: 'Delivery Status',
				name: 'filter_type',
				type: 'options',
				in: 'query',
				default: 'sent',
				options: [
					{ name: 'Delivered', value: 'delivered' },
					{ name: 'Failed', value: 'failed' },
					{ name: 'Sent', value: 'sent' },
				],
				description: 'Only messages with this status',
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				in: 'query',
				default: '',
				description: 'A phone number, name or email to look for',
			},
		],
	},
	{
		value: 'tagRecipients',
		name: 'Tag Recipients',
		action: 'Tag SMS or WhatsApp campaign recipients',
		description:
			'Add or remove tags on subscribed contacts the campaign messaged, for example everyone whose message failed. The campaign must be archived. Tags can start automations.',
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/tag-actions',
		pro: true,
		fixedBody: { processing_page: 1 },
		postReceive: [tagActionsLoop],
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Action',
				name: 'messageTagAction',
				type: 'options',
				key: 'action_type',
				default: 'add_tags',
				options: [
					{ name: 'Add Tags', value: 'add_tags' },
					{ name: 'Remove Tags', value: 'remove_tags' },
				],
				description: 'Whether to add or remove the tags',
			},
			{
				displayName: 'Tag IDs',
				name: 'messageTagIds',
				type: 'string',
				key: 'tags',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 1, 4',
				description: 'Tag IDs, comma-separated',
			},
			{
				displayName: 'Recipients',
				name: 'messageActivityType',
				type: 'options',
				key: 'activity_type',
				default: 'all_recipients',
				options: [
					{ name: 'All Recipients', value: 'all_recipients' },
					{ name: 'Delivered', value: 'sms_delivered' },
					{ name: 'Failed', value: 'sms_failed' },
					{ name: 'Sent', value: 'sms_sent' },
				],
				description: 'Which recipients to tag',
			},
		],
	},
	{
		value: 'getAudience',
		name: 'Get Audience',
		action: 'Get SMS or WhatsApp campaign audience',
		description:
			"Get a campaign's one-time audience: the imported phone numbers it sends to instead of contacts",
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience',
		pro: true,
		rootProperty: 'audience',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'uploadAudience',
		name: 'Upload Audience',
		action: 'Upload SMS or WhatsApp campaign audience',
		description:
			"Start a one-time audience for a draft campaign from a CSV or text file of phone numbers. Then run 'Process Audience' with the returned token.",
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience/upload',
		pro: true,
		preSend: [audienceUploadBody],
		postReceive: [parseTextAnswer],
		rootProperty: 'import_session',
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Input Binary Field',
				name: 'audienceBinaryProperty',
				type: 'string',
				in: 'none',
				required: true,
				default: 'data',
				description:
					'The binary field that holds the CSV or text file. The first row is read as headers.',
			},
		],
	},
	{
		value: 'pasteAudience',
		name: 'Paste Audience',
		action: 'Paste SMS or WhatsApp campaign audience',
		description:
			"Start a one-time audience for a draft campaign from a list of phone numbers. Then run 'Process Audience' with the returned token.",
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience/paste',
		pro: true,
		rootProperty: 'import_session',
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Phone Numbers',
				name: 'audienceNumbers',
				type: 'string',
				key: 'content',
				required: true,
				rows: 4,
				default: '',
				placeholder: 'e.g. +15550100, +15550101',
				description: 'Phone numbers separated by new lines, commas or semicolons',
			},
		],
	},
	{
		value: 'processAudience',
		name: 'Process Audience',
		action: 'Process SMS or WhatsApp campaign audience',
		description:
			'Read the uploaded or pasted numbers, check and de-duplicate them and drop opted-out ones. Runs until every row is read.',
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience/process',
		pro: true,
		postReceive: [processAudienceLoop],
		fields: [CAMPAIGN_ID, TOKEN],
		options: [
			{
				displayName: 'Default Country',
				name: 'default_country',
				type: 'string',
				default: '',
				placeholder: 'e.g. US',
				description: 'The two-letter country code for numbers without one. Default US.',
			},
			{
				displayName: 'Column Mapping',
				name: 'mapping',
				type: 'json',
				default: '{ "phone_number": 0, "full_name": 1 }',
				description:
					"For a CSV: the column number (from 0) of 'phone_number' and 'full_name'. Empty guesses from the headers.",
			},
		],
	},
	{
		value: 'activateAudience',
		name: 'Activate Audience',
		action: 'Activate SMS or WhatsApp campaign audience',
		description:
			"Make the processed numbers the campaign's recipients. Confirm consent, or 'Schedule' refuses to send.",
		method: 'POST',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience/activate',
		pro: true,
		fields: [
			CAMPAIGN_ID,
			TOKEN,
			{
				displayName: 'Confirm Consent',
				name: 'audienceConsent',
				type: 'boolean',
				key: 'confirm_consent',
				default: false,
				description: 'Whether you confirm these numbers agreed to get your messages',
			},
		],
	},
	{
		value: 'getAudienceRecipients',
		name: 'Get Audience Numbers',
		action: 'Get SMS or WhatsApp campaign audience numbers',
		description: "List the numbers in a campaign's one-time audience",
		method: 'GET',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience/recipients',
		pro: true,
		rootProperty: 'recipients',
		list: 'paged',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'clearAudience',
		name: 'Clear Audience',
		action: 'Clear SMS or WhatsApp campaign audience',
		description: "Remove a draft campaign's one-time audience, so it sends to contacts again",
		method: 'DELETE',
		path: '/messaging/campaigns/{messageCampaignId}/one-time-audience',
		pro: true,
		rootProperty: 'audience',
		fields: [CAMPAIGN_ID],
	},
];

const built = buildResource('messageCampaign', ops);

export const messageCampaignOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['messageCampaign'] } },
	options: built.operations.sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getAll',
};

export const messageCampaignFields: INodeProperties[] = [
	...built.fields,
	{
		displayName: 'Update Fields',
		name: 'messageCampaignUpdateFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['messageCampaign'], operation: ['update'] } },
		options: [
			{
				displayName: 'Message',
				name: 'messageContent',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				description: 'The text to send. Smart codes work.',
			},
			{
				displayName: 'Next Editor Step',
				name: 'nextStep',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: "The setup step FluentCRM's campaign editor opens at next",
			},
			{
				displayName: 'Recipients',
				name: 'recipients',
				type: 'json',
				default: RECIPIENTS_DEFAULT,
				description: RECIPIENTS_CHANGE_HINT,
			},
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				description: 'The name of the campaign',
			},
		],
	},
];
