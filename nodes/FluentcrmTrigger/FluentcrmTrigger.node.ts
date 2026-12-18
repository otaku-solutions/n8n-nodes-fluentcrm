import {
	NodeConnectionTypes,
	type IDataObject,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	type IPollFunctions,
} from 'n8n-workflow';
import { fluentApiRequest, fluentApiRequestAllItems, getPath } from '../Fluentcrm/shared/transport';
import { movedIntoCollection, nodeVersion } from '../Fluentcrm/shared/versioning';
import { webhook, webhookMethods } from './webhook';

const isWebhookMode = '$parameter["mode"] === "webhook"';
const pollingOnly = { mode: ['polling'] };

/**
 * Polling trigger. Template for other Fluent plugins: each "new" event is a
 * list endpoint sorted by ID, newest first; the trigger remembers the highest
 * ID it has seen and emits only records above it. "Updated" events sort by
 * `updated_at` (FluentCRM breaks ties on ID) and remember the last timestamp
 * plus the IDs already emitted at it.
 */
interface PollEvent {
	endpoint: string;
	dataPath: string;
	qs: IDataObject;
	/** Query values taken from the node's 'Filters' (sent to FluentCRM). */
	filterQs?: (filters: IDataObject) => IDataObject;
	/** Filters FluentCRM can't apply itself; the cursor still moves past skipped records. */
	keep?: (record: IDataObject, filters: IDataObject) => boolean;
}

const numbers = (value: unknown) =>
	(Array.isArray(value) ? value : []).map((entry) => Number(entry)).filter((n) => n > 0);

const EVENTS: Record<string, PollEvent> = {
	newContact: {
		endpoint: '/subscribers',
		dataPath: 'subscribers.data',
		qs: { sort_by: 'id', sort_type: 'DESC' },
	},
	// `GET /funnels/all-activities`: one row per contact run of an automation, newest ID first.
	automationEntered: {
		endpoint: '/funnels/all-activities',
		dataPath: 'activities.data',
		qs: {},
		keep: (record, filters) => {
			const wanted = numbers(filters.automationIds);
			return wanted.length === 0 || wanted.includes(Number(record.funnel_id));
		},
	},
	// `GET /reports/emails` sorts by ID, newest first, while no status filter is sent.
	newEmail: {
		endpoint: '/reports/emails',
		dataPath: 'emails.data',
		qs: {},
		filterQs: (filters) => {
			const types = Array.isArray(filters.emailTypes) ? (filters.emailTypes as string[]) : [];
			return types.length > 0 ? { types } : {};
		},
	},
};

const EMAIL_TYPES: INodePropertyOptions[] = [
	{ name: 'Automation', value: 'funnel_email_campaign' },
	{ name: 'Campaign', value: 'campaign' },
	{ name: 'Custom Email', value: 'custom_email_campaign' },
	{ name: 'Email Sequence', value: 'sequence' },
	{ name: 'Recurring Campaign', value: 'recurring_campaign' },
];

const PAGE_SIZE = 50;
const MAX_PAGES = 20;

const UPDATED = {
	endpoint: '/subscribers',
	dataPath: 'subscribers.data',
	qs: { sort_by: 'updated_at', sort_type: 'DESC' },
};

/** Site-local `Y-m-d H:i:s` strings sort the same as the times they stand for. */
const stamp = (record: IDataObject) => String(record.updated_at ?? '');

/**
 * 'Include New Contacts': top level on version 1, in Options from version 2
 * (n8n's review asks for optional fields in a collection).
 */
function includeNewContacts(this: IPollFunctions): boolean {
	if (nodeVersion(this) < 2) return this.getNodeParameter('includeNew', false) as boolean;
	const options = (this.getNodeParameter('options', {}) ?? {}) as IDataObject;
	return options.includeNew === true;
}

const INCLUDE_NEW_DESCRIPTION =
	'Whether to also start the workflow for contacts that were just added';

/**
 * Updated Contact. State: `updatedContactAt` (the newest `updated_at` emitted)
 * and `updatedContactIds` (IDs emitted at exactly that time).
 */
async function pollUpdated(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
	const staticData = this.getWorkflowStaticData('node');
	const isManual = this.getMode() === 'manual';
	const includeNew = includeNewContacts.call(this);
	const lastAt = String(staticData.updatedContactAt ?? '');
	const seen = new Set((staticData.updatedContactIds as number[] | undefined) ?? []);

	if (isManual || !lastAt) {
		const response = await fluentApiRequest.call(this, 'GET', UPDATED.endpoint, {
			...UPDATED.qs,
			page: 1,
			per_page: 1,
		});
		const newest = (getPath(response, UPDATED.dataPath) as IDataObject[] | undefined)?.[0];
		if (isManual) return newest ? [this.helpers.returnJsonArray([newest])] : null;
		// First poll after activation: start from now (or from the beginning of an empty CRM).
		staticData.updatedContactAt = newest ? stamp(newest) : '0000-00-00 00:00:00';
		staticData.updatedContactIds = newest ? [Number(newest.id)] : [];
		return null;
	}

	const fresh: IDataObject[] = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		const response = await fluentApiRequest.call(this, 'GET', UPDATED.endpoint, {
			...UPDATED.qs,
			page,
			per_page: PAGE_SIZE,
		});
		const records = (getPath(response, UPDATED.dataPath) as IDataObject[] | undefined) ?? [];
		const newer = records.filter(
			(record) =>
				stamp(record) > lastAt || (stamp(record) === lastAt && !seen.has(Number(record.id))),
		);
		fresh.push(...newer);
		if (records.length < PAGE_SIZE || records.some((record) => stamp(record) < lastAt)) break;
	}
	if (fresh.length === 0) return null;

	fresh.sort((a, b) => stamp(a).localeCompare(stamp(b)) || Number(a.id) - Number(b.id));
	const newestAt = stamp(fresh[fresh.length - 1]);
	const atNewest = fresh.filter((record) => stamp(record) === newestAt).map((r) => Number(r.id));
	staticData.updatedContactIds = newestAt === lastAt ? [...seen, ...atNewest] : atNewest;
	staticData.updatedContactAt = newestAt;

	const out = includeNew
		? fresh
		: fresh.filter((record) => String(record.created_at ?? '') !== stamp(record));
	return out.length > 0 ? [this.helpers.returnJsonArray(out)] : null;
}

export class FluentcrmTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'FluentCRM Trigger',
		name: 'fluentcrmTrigger',
		icon: { light: 'file:../../icons/fluentcrm.svg', dark: 'file:../../icons/fluentcrm.dark.svg' },
		group: ['trigger'],
		version: [1, 2],
		defaultVersion: 2,
		subtitle: `={{${isWebhookMode} ? "Webhook" : $parameter["event"]}}`,
		description:
			'Starts the workflow when a contact is added or changed, enters an automation, or is sent an email in FluentCRM, or when an automation posts a contact (Pro)',
		defaults: {
			name: 'FluentCRM Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'fluentcrmApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: `={{${isWebhookMode} ? "POST" : ""}}`,
				responseMode: 'onReceived',
				path: 'webhook',
				ndvHideUrl: `={{!(${isWebhookMode})}}`,
				ndvHideMethod: true,
			},
		],
		properties: [
			{
				displayName: 'Mode',
				name: 'mode',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Polling',
						value: 'polling',
						description: "Checks FluentCRM for changes at the 'Poll Times'. Works on every site.",
					},
					{
						name: 'Webhook (FluentCRM Pro)',
						value: 'webhook',
						description:
							"An automation's 'Send Data to External Server' step posts the contact to this node's URL the moment it runs. Needs FluentCRM Pro; setup steps are in the README.",
					},
				],
				default: 'polling',
				description:
					"How the trigger learns about changes. 'Poll Times' applies to polling mode only.",
			},
			{
				displayName: 'Trigger On',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Contact Entered Automation',
						value: 'automationEntered',
						description: 'A contact starts an automation',
					},
					{
						name: 'New Contact',
						value: 'newContact',
						description: 'A contact is added, by any source',
					},
					{
						name: 'New Email',
						value: 'newEmail',
						description:
							'FluentCRM queues an email to a contact: a campaign, automation or sequence email, and others',
					},
					{
						name: 'Updated Contact',
						value: 'updatedContact',
						description: "A contact's details change",
					},
				],
				default: 'newContact',
				required: true,
				displayOptions: { show: pollingOnly },
			},
			...movedIntoCollection({
				collection: 'options',
				show: { ...pollingOnly, event: ['updatedContact'] },
				moved: [
					{
						displayName: 'Include New Contacts',
						name: 'includeNew',
						type: 'boolean',
						default: false,
						description: INCLUDE_NEW_DESCRIPTION,
						displayOptions: { show: { ...pollingOnly, event: ['updatedContact'] } },
					},
				],
			}),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { ...pollingOnly, event: ['automationEntered'] } },
				options: [
					{
						displayName: 'Automation Names or IDs',
						name: 'automationIds',
						type: 'multiOptions',
						typeOptions: { loadOptionsMethod: 'getAutomations' },
						default: [],
						description:
							'Only start for these automations. Leave empty for every automation. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { ...pollingOnly, event: ['newEmail'] } },
				options: [
					{
						displayName: 'Email Types',
						name: 'emailTypes',
						type: 'multiOptions',
						options: EMAIL_TYPES,
						default: [],
						description: 'Only start for these kinds of email. Leave empty for every kind.',
					},
				],
			},
		],
	};

	webhookMethods = webhookMethods;

	webhook = webhook;

	methods = {
		loadOptions: {
			async getAutomations(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const records = await fluentApiRequestAllItems.call(this, '/funnels', 'funnels.data', {});
				return records
					.map((record) => ({ name: String(record.title), value: Number(record.id) }))
					.sort((a, b) => a.name.localeCompare(b.name));
			},
		},
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		if (this.getNodeParameter('mode', 'polling') === 'webhook') return null;
		const eventName = this.getNodeParameter('event') as string;
		if (eventName === 'updatedContact') return await pollUpdated.call(this);
		const event = EVENTS[eventName];
		const filters = (this.getNodeParameter('filters', {}) ?? {}) as IDataObject;
		const qs = { ...event.qs, ...(event.filterQs?.(filters) ?? {}) };
		const keep = (record: IDataObject) => event.keep?.(record, filters) ?? true;
		const staticData = this.getWorkflowStaticData('node');
		const lastId = Number(staticData[`${eventName}LastId`] ?? 0);
		const isManual = this.getMode() === 'manual';

		// Manual test: show the newest matching record. First poll after activation: only
		// remember where to start.
		if (isManual || !lastId) {
			const response = await fluentApiRequest.call(this, 'GET', event.endpoint, {
				...qs,
				page: 1,
				per_page: isManual && event.keep ? PAGE_SIZE : 1,
			});
			const records = (getPath(response, event.dataPath) as IDataObject[] | undefined) ?? [];
			if (isManual) {
				const newest = records.find(keep);
				return newest ? [this.helpers.returnJsonArray([newest])] : null;
			}
			// Nothing existed yet: remember that (-1), so the next record counts as new.
			staticData[`${eventName}LastId`] = records[0] ? Number(records[0].id) : -1;
			return null;
		}

		const fresh: IDataObject[] = [];
		for (let page = 1; page <= MAX_PAGES; page++) {
			const response = await fluentApiRequest.call(this, 'GET', event.endpoint, {
				...qs,
				page,
				per_page: PAGE_SIZE,
			});
			const records = (getPath(response, event.dataPath) as IDataObject[] | undefined) ?? [];
			const newer = records.filter((record) => Number(record.id) > lastId);
			fresh.push(...newer);
			if (records.length < PAGE_SIZE || newer.length < records.length) break;
		}
		if (fresh.length === 0) return null;

		fresh.sort((a, b) => Number(a.id) - Number(b.id));
		staticData[`${eventName}LastId`] = Number(fresh[fresh.length - 1].id);
		const out = fresh.filter(keep);
		return out.length > 0 ? [this.helpers.returnJsonArray(out)] : null;
	}
}
