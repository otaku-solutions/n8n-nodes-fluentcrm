import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';
import { CONTACT_FIELDS, CONTACT_SIMPLE_FIELDS } from '../../shared/descriptions';
import {
	getManyFields,
	idListBody,
	operationRouting,
	outputFields,
	simplify,
} from '../../shared/routing';
import { movedIntoCollection, optionalParameter } from '../../shared/versioning';

/**
 * Campaign routes beyond create, send and report: title, wizard step,
 * recipients count, sending progress, email preview and revenue re-sync.
 * Routes: PUT /campaigns/{id}/title, POST /campaigns/{id}/step,
 * GET /campaigns/{id}/estimated-recipients-count, DELETE /campaigns/{id}/emails,
 * GET /campaigns/{id}/processing-stat, GET /campaigns/{id}/status,
 * POST /campaigns/{id}/revenues/resync, GET /campaigns/{id}/contacts-by-segment,
 * GET /campaigns/emails/{email_id}/preview.
 */

const show = (operation: string[]) => ({ resource: ['campaign'], operation });

/** preSend for Update Title: `{title, scheduled_at?}`; a scheduled campaign moves to the new time. */
export async function campaignTitleBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const body: IDataObject = { title: this.getNodeParameter('newTitle') };
	const scheduledAt = optionalParameter<string>(this, 'newScheduledAt', 'updateTitleOptions', '');
	if (scheduledAt) body.scheduled_at = scheduledAt.replace('T', ' ').slice(0, 19);
	return { ...requestOptions, body };
}

/** postReceive for Get Email Preview: the rendered email with its send record. */
export async function emailPreviewItem(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	return [{ json: { ...((json.email as IDataObject) ?? {}), info: json.info } }];
}

export const moreCampaignOperations: INodePropertyOptions[] = [
	{
		name: 'Delete Emails',
		value: 'deleteEmails',
		action: 'Delete campaign emails',
		description: "Remove queued emails from a campaign's recipient list by email ID",
		routing: operationRouting({
			method: 'DELETE',
			path: '/campaigns/{campaignId}/emails',
			preSend: [idListBody('campaignEmailIds', 'Email IDs', 'email_ids')],
		}),
	},
	{
		name: 'Get Email Preview',
		value: 'getEmailPreview',
		action: 'Get campaign email preview',
		description: 'Get one sent campaign email as its contact received it, with its clicks',
		routing: operationRouting({
			method: 'GET',
			path: '/campaigns/emails/{campaignEmailId}/preview',
			postReceive: [emailPreviewItem],
		}),
	},
	{
		name: 'Get Recipient Count',
		value: 'getRecipientCount',
		action: 'Get campaign recipient count',
		description: 'Count the contacts a campaign will go to, or went to',
		routing: operationRouting({
			method: 'GET',
			path: '/campaigns/{campaignId}/estimated-recipients-count',
		}),
	},
	{
		name: 'Get Recipients',
		value: 'getRecipients',
		action: 'Get campaign recipients',
		description: "List the contacts that match a campaign's lists, tags and filters",
		routing: operationRouting({
			method: 'GET',
			path: '/campaigns/{campaignId}/contacts-by-segment',
			rootProperty: 'subscribers.data',
			postReceive: [simplify(CONTACT_SIMPLE_FIELDS)],
		}),
	},
	{
		name: 'Get Sending Progress',
		value: 'getProcessingStat',
		action: 'Get campaign sending progress',
		description:
			'Check how far a campaign is in preparing its emails. Like the campaign page, this also starts a scheduled campaign that is due.',
		routing: operationRouting({
			method: 'GET',
			path: '/campaigns/{campaignId}/processing-stat',
		}),
	},
	{
		name: 'Get Status',
		value: 'getStatus',
		action: 'Get campaign status',
		description: 'Get a campaign with its sending counts and analytics',
		routing: operationRouting({
			method: 'GET',
			path: '/campaigns/{campaignId}/status',
		}),
	},
	{
		name: 'Resync Revenue',
		value: 'resyncRevenue',
		action: 'Resync campaign revenue',
		description: 'Recount the store orders a campaign brought in',
		routing: operationRouting({
			method: 'POST',
			path: '/campaigns/{campaignId}/revenues/resync',
		}),
	},
	{
		name: 'Set Editor Step',
		value: 'setStep',
		action: 'Set campaign editor step',
		description: 'Set which step the campaign editor opens on next time',
		routing: operationRouting({
			method: 'POST',
			path: '/campaigns/{campaignId}/step',
		}),
	},
	{
		name: 'Update Title',
		value: 'updateTitle',
		action: 'Update campaign title',
		description: 'Rename a campaign. For a scheduled campaign you can also move the send time.',
		routing: operationRouting({
			method: 'PUT',
			path: '/campaigns/{campaignId}/title',
			preSend: [campaignTitleBody],
			rootProperty: 'campaign',
		}),
	},
];

export const moreCampaignFields: INodeProperties[] = [
	{
		displayName: 'Email IDs',
		name: 'campaignEmailIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 101, 102',
		description: "IDs of the emails to remove, from 'Get Emails', separated by commas",
		displayOptions: { show: show(['deleteEmails']) },
	},
	{
		displayName: 'Email ID',
		name: 'campaignEmailId',
		type: 'number',
		required: true,
		default: 0,
		description: "ID of one sent campaign email, from 'Get Emails'",
		displayOptions: { show: show(['getEmailPreview']) },
	},
	{
		displayName: 'Step',
		name: 'nextStep',
		type: 'options',
		required: true,
		default: 1,
		description: 'The editor step to open on',
		options: [
			{ name: 'Compose', value: 0 },
			{ name: 'Settings', value: 1 },
			{ name: 'Recipients', value: 2 },
			{ name: 'Review and Send', value: 3 },
		],
		displayOptions: { show: show(['setStep']) },
		routing: { send: { type: 'body', property: 'next_step' } },
	},
	{
		displayName: 'New Title',
		name: 'newTitle',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. December Newsletter',
		description: 'The new campaign name',
		displayOptions: { show: show(['updateTitle']) },
	},
	...movedIntoCollection({
		collection: 'updateTitleOptions',
		displayName: 'Options',
		placeholder: 'Add Option',
		show: show(['updateTitle']),
		moved: [
			{
				displayName: 'New Send Time',
				name: 'newScheduledAt',
				type: 'dateTime',
				default: '',
				description:
					"For a scheduled campaign, the new send time in the site's time zone. Leave empty to keep it.",
				displayOptions: { show: show(['updateTitle']) },
			},
		],
	}),
	...movedIntoCollection({
		collection: 'getRecipientsFilters',
		displayName: 'Filters',
		placeholder: 'Add Filter',
		show: show(['getRecipients']),
		moved: [
			{
				displayName: 'Search',
				name: 'recipientSearch',
				type: 'string',
				default: '',
				description: 'Only return recipients whose name or email matches this text',
				displayOptions: { show: show(['getRecipients']) },
				routing: { send: { type: 'query', property: 'search' } },
			},
		],
	}),
	{
		displayName: 'Options',
		name: 'statusOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: { show: show(['getStatus']) },
		default: {},
		options: [
			{
				displayName: 'Request Counter',
				name: 'requestCounter',
				type: 'number',
				default: 0,
				description:
					'The polling count. On every 4th request FluentCRM also clears emails stuck in sending.',
				routing: { send: { type: 'query', property: 'request_counter' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'resyncOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: { show: show(['resyncRevenue']) },
		default: {},
		options: [
			{
				displayName: 'Silent Recount',
				name: 'auto',
				type: 'boolean',
				default: false,
				description:
					'Whether to recount only when every stored order is still there, without clearing the record. FluentCRM limits how often this runs.',
				routing: { send: { type: 'body', property: 'auto', value: '={{ $value ? "yes" : "no" }}' } },
			},
		],
	},
	{
		displayName: 'Sort',
		name: 'recipientSort',
		type: 'collection',
		placeholder: 'Add Sort',
		displayOptions: { show: show(['getRecipients']) },
		default: {},
		options: [
			{
				displayName: 'Sort By',
				name: 'sortBy',
				type: 'options',
				options: [
					{ name: 'Created', value: 'created_at' },
					{ name: 'Email', value: 'email' },
					{ name: 'First Name', value: 'first_name' },
					{ name: 'ID', value: 'id' },
					{ name: 'Last Name', value: 'last_name' },
				],
				default: 'id',
				description: 'The field to sort the recipients by',
				routing: { send: { type: 'query', property: 'sort_by' } },
			},
			{
				displayName: 'Sort Order',
				name: 'sortType',
				type: 'options',
				options: [
					{ name: 'Ascending', value: 'asc' },
					{ name: 'Descending', value: 'desc' },
				],
				default: 'desc',
				description: 'Whether to sort from lowest to highest or highest to lowest',
				routing: { send: { type: 'query', property: 'sort_type' } },
			},
		],
	},
	...getManyFields(show(['getRecipients'])),
	...outputFields(show(['getRecipients']), CONTACT_FIELDS),
];
