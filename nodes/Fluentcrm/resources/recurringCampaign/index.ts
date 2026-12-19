import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { buildResource, type BuiltOperation, type FieldSpec } from '../../shared/builder';
import { optionalParameter } from '../../shared/versioning';
import { fluentApiRequest } from '../../shared/transport';
import { applyUtmFields } from '../sequenceEmail/fields';

/**
 * FluentCRM Pro recurring campaigns: an email that FluentCRM rebuilds and sends
 * on a schedule (for example a weekly digest of new posts). Each run makes a
 * "recurring email". Routes: GET/POST /recurring-campaigns, GET /recurring-campaigns/{id},
 * POST /{id}/update-settings, POST /update-campaign-data, POST /{id}/change-status,
 * POST /{id}/duplicate, PUT /{id}/update-labels, GET /{id}/emails,
 * GET/PUT /{id}/emails/{email_id}, POST /{id}/emails/update-email,
 * POST /delete-bulk, POST /do-bulk-action.
 */

const SETTINGS_DEFAULT =
	'{\n  "scheduling_settings": { "type": "weekly", "day": "mon", "time": "09:00", "send_automatically": "no" },\n  "subscribers_settings": { "subscribers": [{ "list": "all", "tag": "all" }], "excludedSubscribers": [], "sending_filter": "list_tag" },\n  "sending_conditions": []\n}';

const SETTINGS_HINT =
	"As JSON: 'scheduling_settings' (type daily, weekly or monthly; time 'HH:MM'; day such as 'mon' or a day of the month; send_automatically yes or no), 'subscribers_settings' (subscribers and excludedSubscribers as list/tag rows, sending_filter) and 'sending_conditions'.";

const SETTINGS_CHANGE_HINT =
	'The settings to change. Keys you leave out keep their values. ' + SETTINGS_HINT;

const CAMPAIGN_ID: FieldSpec = {
	displayName: 'Recurring Campaign ID',
	name: 'recurringCampaignId',
	type: 'number',
	in: 'path',
	required: true,
	default: 0,
	description: "The recurring campaign's ID. 'Get Many' lists them.",
};

const EMAIL_ID: FieldSpec = {
	displayName: 'Email ID',
	name: 'recurringEmailId',
	type: 'number',
	in: 'path',
	required: true,
	default: 0,
	description: "The recurring email's ID. 'Get Emails' lists them.",
};

function deepMerge(base: IDataObject, changes: IDataObject): IDataObject {
	const out: IDataObject = { ...base };
	for (const [key, value] of Object.entries(changes)) {
		const current = out[key];
		out[key] =
			value &&
			typeof value === 'object' &&
			!Array.isArray(value) &&
			current &&
			typeof current === 'object' &&
			!Array.isArray(current)
				? deepMerge(current as IDataObject, value as IDataObject)
				: value;
	}
	return out;
}

function jsonObject(context: IExecuteSingleFunctions, raw: unknown, label: string): IDataObject {
	let value: unknown = raw;
	if (typeof raw === 'string') {
		try {
			value = JSON.parse(raw.trim() === '' ? '{}' : raw);
		} catch {
			value = undefined;
		}
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new NodeOperationError(context.getNode(), `'${label}' isn't a JSON object`, {
			description: `Give a JSON object in '${label}'.`,
		});
	}
	return value as IDataObject;
}

async function currentCampaign(context: IExecuteSingleFunctions): Promise<IDataObject> {
	const id = context.getNodeParameter('recurringCampaignId', 0) as number;
	const response = (await fluentApiRequest.call(
		context,
		'GET',
		`/recurring-campaigns/${id}`,
	)) as IDataObject;
	return (response.campaign as IDataObject | undefined) ?? {};
}

/**
 * preSend for Update Settings: FluentCRM replaces the whole settings object and
 * needs the title, so the current campaign is read and the changes merged in.
 */
export async function settingsBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const current = await currentCampaign(this);
	const changes = jsonObject(
		this,
		this.getNodeParameter('recurringSettingsChanges', '{}'),
		'Settings',
	);
	const title = String(
		optionalParameter(this, 'recurringNewTitle', 'updateSettingsOptions', '') ?? '',
	).trim();
	const campaign: IDataObject = {
		title: title || current.title,
		settings: deepMerge((current.settings as IDataObject | undefined) ?? {}, changes),
	};
	return { ...requestOptions, body: { campaign } };
}

const EMAIL_DATA_KEYS: Array<[string, string]> = [
	['recurringSubject', 'email_subject'],
	['recurringBody', 'email_body'],
];

/**
 * preSend for Update Email Content: FluentCRM needs the subject, body and
 * settings on every save, so unset values come from the current campaign.
 */
export async function emailDataBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const current = await currentCampaign(this);
	const options = this.getNodeParameter('updateEmailContentOptions', {}) as IDataObject;
	const campaign: IDataObject = {
		title: current.title,
		email_subject: current.email_subject,
		email_body: current.email_body,
		email_pre_header: current.email_pre_header,
		template_id: current.template_id,
		design_template: current.design_template,
		settings: current.settings,
	};
	for (const [parameter, key] of EMAIL_DATA_KEYS) {
		const value = String(optionalParameter(this, parameter, 'updateEmailContentOptions', '') ?? '');
		if (value !== '') campaign[key] = value;
	}
	if (options.preHeader !== undefined) campaign.email_pre_header = options.preHeader;
	if (options.designTemplate) campaign.design_template = options.designTemplate;
	if (options.templateId) campaign.template_id = options.templateId;
	const withUtm = applyUtmFields(campaign, options);
	return {
		...requestOptions,
		body: { campaign_id: this.getNodeParameter('recurringCampaignId', 0), campaign: withUtm },
	};
}

/**
 * preSend for Update Email: FluentCRM overwrites the email's settings (and on
 * 'edit' its design) with what is sent, so the current email is read first.
 */
export async function generatedEmailBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const campaignId = this.getNodeParameter('recurringCampaignId', 0) as number;
	const emailId = this.getNodeParameter('recurringEmailId', 0) as number;
	const response = (await fluentApiRequest.call(
		this,
		'GET',
		`/recurring-campaigns/${campaignId}/emails/${emailId}`,
	)) as IDataObject;
	const current = (response.email as IDataObject | undefined) ?? {};
	const step = this.getNodeParameter('recurringEmailStep', 'edit') as string;
	const email: IDataObject = {
		id: emailId,
		settings: current.settings,
		design_template: current.design_template,
	};
	if (step === 'edit') {
		const body = String(
			optionalParameter(this, 'recurringEmailBody', 'updateEmailOptions', '') ?? '',
		);
		email.email_body = body || current.email_body;
	} else {
		const subject = String(
			optionalParameter(this, 'recurringEmailSubject', 'updateEmailOptions', '') ?? '',
		);
		const when = String(
			optionalParameter(this, 'recurringEmailScheduledAt', 'updateEmailOptions', '') ?? '',
		);
		email.email_subject = subject || current.email_subject;
		email.scheduled_at = when ? when.replace('T', ' ').slice(0, 19) : current.scheduled_at;
		email.status = this.getNodeParameter('recurringEmailStatus', 'pending-scheduled');
	}
	return { ...requestOptions, body: { step, email } };
}

/**
 * postReceive for Get Emails: the page's emails, with the drafts FluentCRM
 * lists separately on page 1 put first.
 */
export async function emailItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	const drafts = (json.drafts as IDataObject[] | undefined) ?? [];
	const page = (json.emails as IDataObject | undefined)?.data as IDataObject[] | undefined;
	return [...drafts, ...(page ?? [])].map((email) => ({ json: email }));
}

const ops: BuiltOperation[] = [
	{
		value: 'getAll',
		name: 'Get Many',
		action: 'Get many recurring campaigns',
		description: 'List recurring campaigns with their schedule and labels',
		method: 'GET',
		path: '/recurring-campaigns',
		pro: true,
		rootProperty: 'campaigns',
		list: 'paged',
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				in: 'query',
				default: '',
				description: 'Text to search titles for',
			},
			{
				displayName: 'Statuses',
				name: 'statuses',
				type: 'string',
				in: 'query',
				list: true,
				default: '',
				placeholder: 'e.g. active',
				description: 'Statuses, comma-separated: active, draft',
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
				displayName: 'Sort By',
				name: 'orderBy',
				type: 'options',
				in: 'query',
				default: 'id',
				options: [
					{ name: 'Created At', value: 'created_at' },
					{ name: 'ID', value: 'id' },
					{ name: 'Next Send', value: 'scheduled_at' },
					{ name: 'Status', value: 'status' },
					{ name: 'Title', value: 'title' },
				],
				description: 'The field to sort by',
			},
			{
				displayName: 'Order',
				name: 'order',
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
		action: 'Get recurring campaign',
		description: 'Get a recurring campaign with its email and settings',
		method: 'GET',
		path: '/recurring-campaigns/{recurringCampaignId}',
		pro: true,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'create',
		name: 'Create',
		action: 'Create recurring campaign',
		description:
			"Create a recurring campaign as a draft. Add its email with 'Update Email Content', then activate it.",
		method: 'POST',
		path: '/recurring-campaigns',
		pro: true,
		fields: [
			{
				displayName: 'Title',
				name: 'recurringTitle',
				type: 'string',
				key: 'campaign.title',
				required: true,
				default: '',
				description: 'The name of the campaign. Titles must be unique.',
			},
			{
				displayName: 'Settings',
				name: 'recurringSettings',
				type: 'json',
				key: 'campaign.settings',
				required: true,
				default: SETTINGS_DEFAULT,
				description: SETTINGS_HINT,
			},
		],
	},
	{
		value: 'updateSettings',
		name: 'Update Settings',
		action: 'Update recurring campaign settings',
		description:
			'Change the title, schedule, recipients or sending conditions. Keys you leave out keep their values.',
		method: 'POST',
		path: '/recurring-campaigns/{recurringCampaignId}/update-settings',
		pro: true,
		preSend: [settingsBody],
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Settings',
				name: 'recurringSettingsChanges',
				type: 'json',
				in: 'none',
				default: '{}',
				description: SETTINGS_CHANGE_HINT,
			},
		],
		options: [
			{
				displayName: 'New Title',
				name: 'recurringNewTitle',
				type: 'string',
				in: 'none',
				default: '',
				description: 'The new name. Empty keeps the current one.',
				moved: true,
			},
		],
	},
	{
		value: 'updateEmailContent',
		name: 'Update Email Content',
		action: 'Update recurring campaign email',
		description:
			'Set the subject and body each run sends. Values you leave empty keep the current ones.',
		method: 'POST',
		path: '/recurring-campaigns/update-campaign-data',
		pro: true,
		preSend: [emailDataBody],
		fields: [{ ...CAMPAIGN_ID, in: 'none' }],
		options: [
			{
				displayName: 'Subject',
				name: 'recurringSubject',
				type: 'string',
				in: 'none',
				default: '',
				description: 'The email subject. Smart codes work.',
				moved: true,
			},
			{
				displayName: 'Body',
				name: 'recurringBody',
				type: 'string',
				in: 'none',
				rows: 6,
				default: '',
				description: 'The email body as HTML',
				moved: true,
			},
			{
				displayName: 'Preheader',
				name: 'preHeader',
				type: 'string',
				in: 'none',
				default: '',
				description: 'The preview text shown after the subject',
			},
			{
				displayName: 'Template ID',
				name: 'templateId',
				type: 'number',
				in: 'none',
				default: 0,
				description: 'The email template to use',
			},
			{
				displayName: 'Design',
				name: 'designTemplate',
				type: 'options',
				in: 'none',
				default: 'simple',
				options: [
					{ name: 'Classic', value: 'classic' },
					{ name: 'Plain', value: 'plain' },
					{ name: 'Raw HTML', value: 'raw_html' },
					{ name: 'Simple', value: 'simple' },
				],
				description: 'The email design',
			},
			{
				displayName: 'UTM Campaign',
				name: 'utmCampaign',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. weekly-digest',
				description: 'The utm_campaign value added to links',
			},
			{
				displayName: 'UTM Content',
				name: 'utmContent',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. header-link',
				description: 'The utm_content value added to links',
			},
			{
				displayName: 'UTM Medium',
				name: 'utmMedium',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. email',
				description: 'The utm_medium value added to links',
			},
			{
				displayName: 'UTM Source',
				name: 'utmSource',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. fluentcrm',
				description: 'The utm_source value added to links',
			},
			{
				displayName: 'UTM Tags On',
				name: 'utmStatus',
				type: 'boolean',
				in: 'none',
				default: true,
				description: 'Whether FluentCRM adds the UTM values to the links in the email',
			},
			{
				displayName: 'UTM Term',
				name: 'utmTerm',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. digest',
				description: 'The utm_term value added to links',
			},
		],
	},
	{
		value: 'changeStatus',
		name: 'Change Status',
		action: 'Change recurring campaign status',
		description: 'Activate a recurring campaign or pause it. Activating needs a subject and body.',
		method: 'POST',
		path: '/recurring-campaigns/{recurringCampaignId}/change-status',
		pro: true,
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Status',
				name: 'recurringStatus',
				type: 'options',
				key: 'status',
				default: 'active',
				options: [
					{ name: 'Active', value: 'active' },
					{ name: 'Paused', value: 'draft' },
				],
				description: 'The new status',
			},
		],
	},
	{
		value: 'duplicate',
		name: 'Duplicate',
		action: 'Duplicate recurring campaign',
		description:
			"Copy a recurring campaign as a draft. The copy's title starts with '[Duplicate]'.",
		method: 'POST',
		path: '/recurring-campaigns/{recurringCampaignId}/duplicate',
		pro: true,
		rootProperty: 'campaign',
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'updateLabels',
		name: 'Update Labels',
		action: 'Update recurring campaign labels',
		description: 'Add labels to a recurring campaign or remove them',
		method: 'PUT',
		path: '/recurring-campaigns/{recurringCampaignId}/update-labels',
		pro: true,
		fields: [
			CAMPAIGN_ID,
			{
				displayName: 'Action',
				name: 'recurringLabelAction',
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
				name: 'recurringLabelIds',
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
		value: 'addLabels',
		name: 'Add Labels to Many',
		action: 'Add labels to recurring campaigns',
		description: 'Add labels to several recurring campaigns at once',
		method: 'POST',
		path: '/recurring-campaigns/do-bulk-action',
		pro: true,
		fixedBody: { action_name: 'apply_labels' },
		fields: [
			{
				displayName: 'Recurring Campaign IDs',
				name: 'recurringCampaignIds',
				type: 'string',
				key: 'campaign_ids',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 3, 4',
				description: 'Recurring campaign IDs, comma-separated',
			},
			{
				displayName: 'Label IDs',
				name: 'recurringBulkLabelIds',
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
		value: 'delete',
		name: 'Delete',
		action: 'Delete recurring campaigns',
		description: 'Permanently remove recurring campaigns and every email they made',
		method: 'POST',
		path: '/recurring-campaigns/delete-bulk',
		pro: true,
		deleted: true,
		fields: [
			{
				displayName: 'Recurring Campaign IDs',
				name: 'recurringCampaignIds',
				type: 'string',
				key: 'campaign_ids',
				list: true,
				required: true,
				default: '',
				placeholder: 'e.g. 3, 4',
				description: 'Recurring campaign IDs, comma-separated',
			},
		],
	},
	{
		value: 'getEmails',
		name: 'Get Emails',
		action: 'Get recurring campaign emails',
		description:
			'List the emails a recurring campaign has made, drafts first, then the rest newest first',
		method: 'GET',
		path: '/recurring-campaigns/{recurringCampaignId}/emails',
		pro: true,
		list: 'paged',
		fixedQuery: { page: 1 },
		postReceive: [emailItems],
		fields: [CAMPAIGN_ID],
	},
	{
		value: 'getEmail',
		name: 'Get Email',
		action: 'Get recurring campaign email',
		description:
			'Get one email a recurring campaign made. Reading a scheduled email whose time has passed starts sending it.',
		method: 'GET',
		path: '/recurring-campaigns/{recurringCampaignId}/emails/{recurringEmailId}',
		pro: true,
		rootProperty: 'email',
		fields: [CAMPAIGN_ID, EMAIL_ID],
	},
	{
		value: 'changeEmailStatus',
		name: 'Cancel or Restore Email',
		action: 'Cancel or restore recurring email',
		description:
			'Cancel a draft email of a recurring campaign, or bring a cancelled one back as a draft',
		method: 'PUT',
		path: '/recurring-campaigns/{recurringCampaignId}/emails/{recurringEmailId}',
		pro: true,
		fields: [
			CAMPAIGN_ID,
			EMAIL_ID,
			{
				displayName: 'Status',
				name: 'recurringEmailNewStatus',
				type: 'options',
				key: 'status',
				default: 'cancelled',
				options: [
					{ name: 'Cancelled', value: 'cancelled' },
					{ name: 'Draft', value: 'draft' },
				],
				description: 'The new status',
			},
		],
	},
	{
		value: 'updateEmail',
		name: 'Update Email',
		action: 'Update recurring email',
		description:
			'Edit the body of an email a recurring campaign made, or set its subject and send time',
		method: 'POST',
		path: '/recurring-campaigns/{recurringCampaignId}/emails/update-email',
		pro: true,
		preSend: [generatedEmailBody],
		fields: [
			CAMPAIGN_ID,
			{ ...EMAIL_ID, in: 'none' },
			{
				displayName: 'Change',
				name: 'recurringEmailStep',
				type: 'options',
				in: 'none',
				default: 'edit',
				options: [
					{ name: 'Body', value: 'edit' },
					{ name: 'Subject and Send Time', value: 'review' },
				],
				description: 'What to change',
			},
			{
				displayName: 'Status',
				name: 'recurringEmailStatus',
				type: 'options',
				in: 'none',
				default: 'pending-scheduled',
				options: [
					{ name: 'Draft', value: 'draft' },
					{ name: 'Scheduled', value: 'pending-scheduled' },
				],
				description:
					"For 'Subject and Send Time': Scheduled sends it (the campaign must be active)",
			},
		],
		options: [
			{
				displayName: 'Body',
				name: 'recurringEmailBody',
				type: 'string',
				in: 'none',
				rows: 6,
				default: '',
				description: "The new body as HTML, for 'Body'. Empty keeps the current one.",
				moved: true,
			},
			{
				displayName: 'Subject',
				name: 'recurringEmailSubject',
				type: 'string',
				in: 'none',
				default: '',
				description: "The new subject, for 'Subject and Send Time'. Empty keeps the current one.",
				moved: true,
			},
			{
				displayName: 'Send At',
				name: 'recurringEmailScheduledAt',
				type: 'dateTime',
				in: 'none',
				default: '',
				description:
					"When to send, in site time, for 'Subject and Send Time'. A past time means now.",
				moved: true,
			},
		],
	},
];

const built = buildResource('recurringCampaign', ops);

export const recurringCampaignOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['recurringCampaign'] } },
	options: built.operations.sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getAll',
};

export const recurringCampaignFields: INodeProperties[] = built.fields;
