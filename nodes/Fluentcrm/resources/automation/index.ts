import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { contactLocator, locator } from '../../shared/descriptions';
import {
	deletedCount,
	getManyFields,
	idList,
	idListBody,
	addToBody,
	attachResponseKeys,
	labelIdsBody,
	markSuccess,
	keepCurrentValue,
	operationRouting,
	refetch,
	resolveIdParameter,
	simplify,
	outputFields,
} from '../../shared/routing';
import { moreAutomationFields, moreAutomationOperations } from './more';

type PreSendAction = (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
) => Promise<IHttpRequestOptions>;

/** FluentCRM calls automations "funnels" in its API. */
export const automationLocator = locator('Automation', 'automationId', 'searchAutomations');

/** Fields kept by 'Simplify'. */
export const AUTOMATION_SIMPLE_FIELDS = [
	'id',
	'title',
	'trigger_name',
	'status',
	'description',
	'subscribers_count',
	'created_at',
	'updated_at',
];

/** Every automation field. */
export const AUTOMATION_FIELDS = [
	'id',
	'type',
	'title',
	'trigger_name',
	'status',
	'conditions',
	'settings',
	'created_by',
	'created_at',
	'updated_at',
	'trigger',
	'description',
	'sticky_note',
	'subscribers_count',
	'in_progress_subscribers_count',
	'labels',
];

/**
 * Fields kept by 'Simplify' on a contact's run through an automation. Get Contacts adds the
 * contact ('subscriber'), Get for Contact adds the automation ('funnel').
 */
export const AUTOMATION_RUN_SIMPLE_FIELDS = [
	'id',
	'funnel_id',
	'subscriber_id',
	'status',
	'last_sequence_id',
	'next_sequence_id',
	'next_execution_time',
	'created_at',
	'updated_at',
];

/** Every field of a contact's run through an automation. */
export const AUTOMATION_RUN_FIELDS = [
	'id',
	'funnel_id',
	'starting_sequence_id',
	'next_sequence',
	'subscriber_id',
	'last_sequence_id',
	'next_sequence_id',
	'last_sequence_status',
	'status',
	'type',
	'last_executed_time',
	'next_execution_time',
	'notes',
	'source_trigger_name',
	'source_ref_id',
	'created_at',
	'updated_at',
	'last_sequence',
	'next_sequence_item',
];

const byId = '/funnels/{automationId}';

function itemIndex(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

/** Parses a JSON parameter that may arrive as text or as an object from an expression. */
export function jsonParameter(value: unknown, label: string): IDataObject {
	if (value && typeof value === 'object') return value as IDataObject;
	try {
		const parsed: unknown = JSON.parse(String(value ?? ''));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
			return parsed as IDataObject;
	} catch {
		// Reported below.
	}
	throw new Error(`'${label}' is not a JSON object`);
}

function readJson(context: IExecuteSingleFunctions, name: string, label: string): IDataObject {
	try {
		return jsonParameter(context.getNodeParameter(name, '{}'), label);
	} catch (error) {
		throw new NodeOperationError(context.getNode(), (error as Error).message, {
			itemIndex: itemIndex(context),
			description: 'Paste an object, e.g. the one FluentCRM exports for an automation.',
		});
	}
}

/**
 * preSend for Save Steps: sends the user's JSON as it is. FluentCRM reads the
 * trigger's settings from `funnel_settings` (FunnelHelper, live 3.3.5); its docs
 * say `settings`, which is ignored. Reported upstream; the node does not rename keys.
 */
export const saveStepsBody: PreSendAction = async function (requestOptions) {
	const json = readJson(this, 'stepsJson', 'Steps (JSON)');
	const body: IDataObject = { ...json };
	if (!Array.isArray(body.sequences)) {
		throw new NodeOperationError(this.getNode(), "'Steps (JSON)' has no 'sequences' list", {
			itemIndex: itemIndex(this),
			description: 'Add a "sequences" array with one object per step.',
		});
	}
	return { ...requestOptions, body };
};

/** preSend for Import: `{ funnel, sequences }` from the exported JSON. */
export const importBody: PreSendAction = async function (requestOptions) {
	return { ...requestOptions, body: readJson(this, 'automationJson', 'Automation (JSON)') };
};

/** preSend for Remove Contacts: IDs go in the query as `subscriber_ids[]`. */
export const removeContactsQuery: PreSendAction = async function (requestOptions) {
	const ids = idList.call(this, 'contactIds', 'Contact IDs');
	return {
		...requestOptions,
		qs: { ...((requestOptions.qs as IDataObject) ?? {}), subscriber_ids: ids },
	};
};

/** postReceive for Remove Contacts. */
export async function removedCount(this: IExecuteSingleFunctions): Promise<INodeExecutionData[]> {
	return [
		{ json: { removed: true, count: idList.call(this, 'contactIds', 'Contact IDs').length } },
	];
}

/** postReceive for Get Triggers: one item per trigger, with its key in `name`. */
export async function triggerItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const triggers = (items[0]?.json.triggers as IDataObject | undefined) ?? {};
	return Object.entries(triggers).map(([name, trigger]) => {
		const value = (trigger as IDataObject) ?? {};
		return {
			json: {
				name,
				label: value.label,
				category: value.category,
				description: value.description,
			},
		};
	});
}

/** postReceive for Set Contact Status and Advance Contact: the contact's place in the automation. */
export async function contactProgress(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	const progress = json.funnel_subscriber as IDataObject | undefined;
	if (progress) return [{ json: { ...progress, message: json.message } }];
	const automationId = Number(await resolveIdParameter.call(this, 'automationId'));
	const contactId = Number(await resolveIdParameter.call(this, 'contactId'));
	return [{ json: { automation_id: automationId, contact_id: contactId, ...json } }];
}

/** preSend for Advance Contact: the step to move to. */
export const advanceBody: PreSendAction = async function (requestOptions) {
	const step = Number(this.getNodeParameter('stepId', 0));
	return { ...requestOptions, body: { sequence_id: step } };
};

const show = (operation: string[]) => ({ resource: ['automation'], operation });

export const automationOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['automation'] } },
	options: [
		{
			name: 'Add Labels',
			value: 'addLabels',
			action: 'Add labels to automation',
			description: 'Add labels to an automation. Its other labels stay.',
			routing: operationRouting({
				method: 'PUT',
				path: '/funnels/{automationId}/update-labels',
				preSend: [labelIdsBody('label_ids', { action: 'attach' })],
				postReceive: [markSuccess],
			}),
		},
		{
			name: 'Advance Contact',
			value: 'advanceContact',
			action: 'Advance contact in automation',
			description: 'Move a contact in an automation straight to a given step',
			routing: operationRouting({
				method: 'POST',
				path: '/funnels/{automationId}/subscribers/{contactId}/advance',
				preSend: [advanceBody],
				postReceive: [contactProgress],
			}),
		},
		{
			name: 'Bulk Delete',
			value: 'bulkDelete',
			action: 'Bulk delete automations',
			description: 'Permanently remove several automations and their reports by ID',
			routing: operationRouting({
				method: 'POST',
				path: '/funnels/do-bulk-action',
				preSend: [
					addToBody({ action_name: 'delete_funnels' }),
					idListBody('automationIds', 'Automation IDs', 'funnel_ids'),
				],
				postReceive: [deletedCount('automationIds')],
			}),
		},
		{
			name: 'Change Trigger',
			value: 'changeTrigger',
			action: 'Change automation trigger',
			description: 'Switch the event that starts an automation. Its trigger settings are cleared.',
			routing: operationRouting({
				method: 'PUT',
				path: '/funnels/{automationId}/change-trigger',
				preSend: [keepCurrentValue(byId, 'funnel', '', 'title')],
				rootProperty: 'funnel',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Clone',
			value: 'clone',
			action: 'Clone automation',
			description: 'Copy an automation and its steps as a new draft',
			routing: operationRouting({
				method: 'POST',
				path: '/funnels/{automationId}/clone',
				rootProperty: 'funnel',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Create',
			value: 'create',
			action: 'Create automation',
			description: 'Add a draft automation with a trigger. Add its steps with Save Steps.',
			routing: operationRouting({
				method: 'POST',
				path: '/funnels',
				rootProperty: 'funnel',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete automation',
			description: 'Permanently remove an automation and its reports',
			routing: operationRouting({ method: 'DELETE', path: byId, deleted: true }),
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get automation',
			description: 'Retrieve an automation by ID',
			routing: operationRouting({
				method: 'GET',
				path: byId,
				rootProperty: 'funnel',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
				postReceive: [attachResponseKeys(['blocks', 'block_fields', 'funnel_sequences'])],
			}),
		},
		{
			name: 'Get Activities',
			value: 'getActivities',
			action: 'Get automation activities',
			description: "List contacts' progress across all automations, newest first",
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/all-activities',
				rootProperty: 'activities.data',
			}),
		},
		{
			name: 'Get Contact Progress',
			value: 'getContactProgress',
			action: 'Get contact progress in automation',
			description: 'Get where one contact is in an automation and what happens next',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/{automationId}/subscribers/{contactId}',
				rootProperty: 'funnel_subscriber',
			}),
		},
		{
			name: 'Get Contacts',
			value: 'getContacts',
			action: 'Get automation contacts',
			description: 'List the contacts in an automation and where each one is',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/{automationId}/subscribers',
				rootProperty: 'funnel_subscribers',
				simplifyFields: [...AUTOMATION_RUN_SIMPLE_FIELDS, 'subscriber'],
				postReceive: [attachResponseKeys(['funnel', 'sequences'])],
			}),
		},
		{
			name: 'Get for Contact',
			value: 'getContactAutomations',
			action: 'Get automations for contact',
			description: 'List the automations a contact is in',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/subscriber/{contactId}/automations',
				rootProperty: 'automations',
				simplifyFields: [...AUTOMATION_RUN_SIMPLE_FIELDS, 'funnel'],
			}),
		},
		{
			name: 'Get Email Reports',
			value: 'getEmailReports',
			action: 'Get automation email reports',
			description: 'Get the send, open and click numbers of each email step',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/{automationId}/email_reports',
				rootProperty: 'email_sequences',
			}),
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many automations',
			description: 'List automations',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels',
				rootProperty: 'funnels',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
				postReceive: [attachResponseKeys(['triggers'])],
			}),
		},
		{
			name: 'Get Report',
			value: 'getReport',
			action: 'Get automation report',
			description: 'Get how many contacts entered and reached each step',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/{automationId}/report',
				rootProperty: 'stats',
			}),
		},
		{
			name: 'Get Triggers',
			value: 'getTriggers',
			action: 'Get automation triggers',
			description: 'List the events that can start an automation on this site',
			routing: operationRouting({
				method: 'GET',
				path: '/funnels/triggers',
				postReceive: [triggerItems],
			}),
		},
		{
			name: 'Import',
			value: 'import',
			action: 'Import automation',
			description: 'Create an automation from exported JSON',
			routing: operationRouting({
				method: 'POST',
				path: '/funnels/import',
				preSend: [importBody],
				rootProperty: 'funnel',
				simplifyFields: AUTOMATION_SIMPLE_FIELDS,
			}),
		},
		{
			name: 'Remove Contacts',
			value: 'removeContacts',
			action: 'Remove contacts from automation',
			description: 'Take contacts out of an automation. The contacts are not deleted.',
			routing: operationRouting({
				method: 'DELETE',
				path: '/funnels/{automationId}/subscribers',
				preSend: [removeContactsQuery],
				postReceive: [removedCount],
			}),
		},
		{
			name: 'Remove Labels',
			value: 'removeLabels',
			action: 'Remove labels from automation',
			description: 'Take labels off an automation',
			routing: operationRouting({
				method: 'PUT',
				path: '/funnels/{automationId}/update-labels',
				preSend: [labelIdsBody('label_ids', { action: 'detach' })],
				postReceive: [markSuccess],
			}),
		},
		{
			name: 'Save Steps',
			value: 'saveSteps',
			action: 'Save automation steps',
			description:
				"Replace an automation's steps, trigger settings and status with a JSON definition",
			routing: operationRouting({
				method: 'POST',
				path: '/funnels/{automationId}/sequences',
				preSend: [saveStepsBody],
				rootProperty: 'sequences',
			}),
		},
		{
			name: 'Set Contact Status',
			value: 'setContactStatus',
			action: 'Set contact status in automation',
			description: "Pause, resume or cancel one contact's run through an automation",
			routing: operationRouting({
				method: 'PUT',
				path: '/funnels/{automationId}/subscribers/{contactId}/status',
				postReceive: [contactProgress],
			}),
		},
		{
			name: 'Set Status',
			value: 'setStatus',
			action: 'Set automation status',
			description: 'Publish an automation or turn it back into a draft',
			routing: operationRouting({
				method: 'PUT',
				path: byId,
				postReceive: [refetch(byId, 'funnel'), simplify(AUTOMATION_SIMPLE_FIELDS)],
			}),
		},
		{
			name: 'Update Title',
			value: 'updateTitle',
			action: 'Update automation title',
			description: "Rename an automation. Contacts don't see it.",
			routing: operationRouting({
				method: 'PUT',
				path: '/funnels/funnel/{automationId}/title',
				postReceive: [refetch(byId, 'funnel'), simplify(AUTOMATION_SIMPLE_FIELDS)],
			}),
		},
		...moreAutomationOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'get',
};

const triggerField = (operation: string[]): INodeProperties => ({
	displayName: 'Trigger Name or ID',
	name: 'triggerName',
	type: 'options',
	typeOptions: { loadOptionsMethod: 'getAutomationTriggers' },
	required: true,
	displayOptions: { show: show(operation) },
	default: '',
	description:
		'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	routing: { send: { type: 'body', property: 'trigger_name' } },
});

export const automationFields: INodeProperties[] = [
	{
		...automationLocator,
		displayOptions: {
			show: show([
				'getSyncableCounts',
				'saveEmailAction',
				'syncNewSteps',
				'updateStickyNote',
				'addLabels',
				'advanceContact',
				'changeTrigger',
				'clone',
				'delete',
				'get',
				'getContactProgress',
				'getContacts',
				'getEmailReports',
				'getReport',
				'removeContacts',
				'removeLabels',
				'saveSteps',
				'setContactStatus',
				'setStatus',
				'updateTitle',
			]),
		},
	},
	{
		...contactLocator,
		displayOptions: {
			show: show([
				'advanceContact',
				'getContactAutomations',
				'getContactProgress',
				'setContactStatus',
			]),
		},
	},
	{
		displayName: 'Title',
		name: 'title',
		description: 'The automation name. Contacts never see it.',
		type: 'string',
		required: true,
		displayOptions: { show: show(['create']) },
		default: '',
		placeholder: 'e.g. Welcome Series',
		routing: { send: { type: 'body', property: 'funnel.title' } },
	},
	{
		displayName: 'Title',
		name: 'title',
		description: 'The automation name. Contacts never see it.',
		type: 'string',
		required: true,
		displayOptions: { show: show(['updateTitle']) },
		default: '',
		placeholder: 'e.g. Welcome Series',
		routing: { send: { type: 'body', property: 'title' } },
	},
	{
		...triggerField(['create']),
		routing: { send: { type: 'body', property: 'funnel.trigger_name' } },
	},
	triggerField(['changeTrigger']),
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: { show: show(['create']) },
		default: {},
		options: [
			{
				displayName: 'Description',
				name: 'description',
				description: 'A note about what the automation is for',
				type: 'string',
				default: '',
				routing: { send: { type: 'body', property: 'funnel.description' } },
			},
		],
	},
	{
		displayName: 'Status',
		name: 'status',
		description: 'Published automations run; drafts do not',
		type: 'options',
		required: true,
		displayOptions: { show: show(['setStatus']) },
		options: [
			{ name: 'Draft', value: 'draft' },
			{ name: 'Published', value: 'published' },
		],
		default: 'published',
		routing: { send: { type: 'body', property: 'status' } },
	},
	{
		displayName: 'Status',
		name: 'contactStatus',
		description: "The new status of the contact's run through the automation",
		type: 'options',
		required: true,
		displayOptions: { show: show(['setContactStatus']) },
		options: [
			{ name: 'Active', value: 'active' },
			{ name: 'Cancelled', value: 'cancelled' },
			{ name: 'Paused', value: 'paused' },
		],
		default: 'cancelled',
		routing: { send: { type: 'body', property: 'status' } },
	},
	{
		displayName: 'Step ID',
		name: 'stepId',
		type: 'number',
		required: true,
		displayOptions: { show: show(['advanceContact']) },
		default: 0,
		description:
			'The ID of the step to move to. Get it from Get with Simplify off, or from Save Steps.',
	},
	{
		displayName: 'Contact IDs',
		name: 'contactIds',
		type: 'string',
		required: true,
		displayOptions: { show: show(['removeContacts']) },
		default: '',
		placeholder: 'e.g. 12, 15, 40',
		description: 'The IDs of the contacts to take out, separated by commas',
	},
	{
		displayName: 'Steps (JSON)',
		name: 'stepsJson',
		type: 'json',
		required: true,
		displayOptions: { show: show(['saveSteps']) },
		default:
			'{\n  "sequences": [\n    {\n      "action_name": "fluentcrm_wait_times",\n      "type": "action",\n      "title": "Wait 1 day",\n      "settings": { "wait_type": "unit_wait", "wait_time_amount": 1, "wait_time_unit": "days" }\n    }\n  ],\n  "funnel_settings": {},\n  "conditions": { "run_multiple": "no" },\n  "status": "draft"\n}',
		description:
			"The steps in order ('sequences'), the trigger's settings ('funnel_settings'), the entry conditions and the status. Replaces the current steps.",
	},
	{
		displayName: 'Automation (JSON)',
		name: 'automationJson',
		type: 'json',
		required: true,
		displayOptions: { show: show(['import']) },
		default: '{\n  "funnel": {},\n  "sequences": []\n}',
		description: "An automation exported from FluentCRM: its 'funnel' and 'sequences'",
	},
	...getManyFields(show(['getAll', 'getContacts', 'getContactAutomations'])),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: { show: show(['getAll']) },
		default: {},
		options: [
			{
				displayName: 'Label Names or IDs',
				name: 'labels',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getLabels' },
				default: [],
				description:
					'Only automations with one of these labels. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				routing: { send: { type: 'query', property: 'labels' } },
			},
			{
				displayName: 'List Names or IDs',
				name: 'lists',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getLists' },
				default: [],
				description:
					'Only automations whose trigger uses one of these lists. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				routing: { send: { type: 'query', property: 'lists' } },
			},
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Only automations whose title contains this text',
				routing: { send: { type: 'query', property: 'search' } },
			},

			{
				displayName: 'Sort By',
				name: 'sortBy',
				description: 'The field to sort the results by',
				type: 'options',
				options: [
					{ name: 'Created', value: 'id' },
					{ name: 'Title', value: 'title' },
					{ name: 'Updated', value: 'updated_at' },
				],
				default: 'id',
				routing: { send: { type: 'query', property: 'sort_by' } },
			},
			{
				displayName: 'Sort Order',
				name: 'sortType',
				description: 'Whether to sort from lowest to highest or highest to lowest',
				type: 'options',
				options: [
					{ name: 'Ascending', value: 'ASC' },
					{ name: 'Descending', value: 'DESC' },
				],
				default: 'DESC',
				routing: { send: { type: 'query', property: 'sort_type' } },
			},
			{
				displayName: 'Statuses',
				name: 'statuses',
				type: 'multiOptions',
				options: [
					{ name: 'Draft', value: 'draft' },
					{ name: 'Published', value: 'published' },
				],
				default: [],
				description: 'Only automations with one of these statuses',
				routing: { send: { type: 'query', property: 'statuses' } },
			},
			{
				displayName: 'Tag Names or IDs',
				name: 'tags',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getTags' },
				default: [],
				description:
					'Only automations whose trigger uses one of these tags. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				routing: { send: { type: 'query', property: 'tags' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'automationListOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: { show: show(['getAll']) },
		default: {},
		options: [
			{
				displayName: 'Include Triggers',
				name: 'triggers',
				type: 'boolean',
				default: false,
				description: 'Whether to add the trigger catalog as triggers to each item',
				routing: {
					send: { type: 'query', property: 'with', value: '={{ $value ? ["triggers"] : [] }}' },
				},
			},
		],
	},
	{
		displayName: 'Options',
		name: 'automationGetOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: { show: show(['get']) },
		default: {},
		options: [
			{
				displayName: 'Include',
				name: 'with',
				type: 'multiOptions',
				options: [
					{ name: 'Block Fields', value: 'block_fields', description: 'The settings fields of each block' },
					{ name: 'Blocks', value: 'blocks', description: 'The blocks the editor offers' },
					{ name: 'Steps', value: 'funnel_sequences', description: 'The automation steps' },
				],
				default: [],
				description: 'Extra data to add to the output',
				routing: { send: { type: 'query', property: 'with' } },
			},
		],
	},
	{
		displayName: 'Options',
		name: 'automationContactOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: { show: show(['getContacts']) },
		default: {},
		options: [
			{
				displayName: 'Include',
				name: 'with',
				type: 'multiOptions',
				options: [
					{ name: 'Automation', value: 'funnel', description: 'The automation record' },
					{ name: 'Steps', value: 'sequences', description: 'The automation steps' },
				],
				default: [],
				description: 'Extra data to add to each item',
				routing: { send: { type: 'query', property: 'with' } },
			},
		],
	},
	{
		displayName: 'Filters',
		name: 'contactFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		displayOptions: { show: show(['getContacts']) },
		default: {},
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				description: 'Only contacts whose name or email contains this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Step ID',
				name: 'sequenceId',
				type: 'number',
				default: 0,
				typeOptions: { minValue: 0 },
				description: "Only contacts that have reached this step. 'Get' with the Steps option lists the step IDs.",
				routing: { send: { type: 'query', property: 'sequence_id' } },
			},
			{
				displayName: 'Status',
				name: 'status',
				description: 'Published automations run; drafts do not',
				type: 'options',
				options: [
					{ name: 'Active', value: 'active' },
					{ name: 'All', value: 'all' },
					{ name: 'Cancelled', value: 'cancelled' },
					{ name: 'Completed', value: 'completed' },
					{ name: 'Pending', value: 'pending' },
					{ name: 'Waiting', value: 'waiting' },
				],
				default: 'all',
				routing: { send: { type: 'query', property: 'status' } },
			},
		],
	},
	...outputFields(
		show([
			'changeTrigger',
			'clone',
			'create',
			'get',
			'getAll',
			'import',
			'setStatus',
			'updateTitle',
		]),
		AUTOMATION_FIELDS,
	),
	...outputFields(show(['getContacts']), [...AUTOMATION_RUN_FIELDS, 'subscriber', 'metrics']),
	...outputFields(show(['getContactAutomations']), [...AUTOMATION_RUN_FIELDS, 'funnel']),

	{
		displayName: 'Label Names or IDs',
		name: 'labelIds',
		type: 'multiOptions',
		typeOptions: { loadOptionsMethod: 'getLabels' },
		required: true,
		default: [],
		description:
			'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: show(['addLabels', 'removeLabels']) },
	},
	{
		displayName: 'Automation IDs',
		name: 'automationIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 3, 4',
		description: 'IDs of the automations to delete, separated by commas',
		displayOptions: { show: show(['bulkDelete']) },
	},
	{
		displayName: 'Filters',
		name: 'activityFilters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getActivities']) },
		options: [
			{
				displayName: 'Search',
				name: 'search',
				type: 'string',
				default: '',
				placeholder: 'e.g. jane@example.com',
				description: 'Only return activities for contacts or automations matching this text',
				routing: { send: { type: 'query', property: 'search' } },
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Active', value: 'active' },
					{ name: 'Cancelled', value: 'cancelled' },
					{ name: 'Completed', value: 'completed' },
					{ name: 'Pending', value: 'pending' },
					{ name: 'Waiting', value: 'waiting' },
				],
				default: 'active',
				description: 'Only return activities with this status',
				routing: { send: { type: 'query', property: 'status' } },
			},
		],
	},
	...getManyFields(show(['getActivities'])),
	...moreAutomationFields,
];
