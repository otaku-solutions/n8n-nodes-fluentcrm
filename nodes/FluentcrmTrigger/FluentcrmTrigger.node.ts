import {
	NodeConnectionTypes,
	type IDataObject,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type IPollFunctions,
} from 'n8n-workflow';
import { fluentApiRequest, getPath } from '../Fluentcrm/shared/transport';
import { movedIntoCollection, nodeVersion } from '../Fluentcrm/shared/versioning';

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
}

const EVENTS: Record<string, PollEvent> = {
	newContact: {
		endpoint: '/subscribers',
		dataPath: 'subscribers.data',
		qs: { sort_by: 'id', sort_type: 'DESC' },
	},
};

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
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when a contact is added or changed in FluentCRM',
		defaults: {
			name: 'FluentCRM Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'fluentcrmApi', required: true }],
		properties: [
			{
				displayName: 'Trigger On',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'New Contact',
						value: 'newContact',
						description: 'A contact is added, by any source',
					},
					{
						name: 'Updated Contact',
						value: 'updatedContact',
						description: "A contact's details change",
					},
				],
				default: 'newContact',
				required: true,
			},
			...movedIntoCollection({
				collection: 'options',
				show: { event: ['updatedContact'] },
				moved: [
					{
						displayName: 'Include New Contacts',
						name: 'includeNew',
						type: 'boolean',
						default: false,
						description: INCLUDE_NEW_DESCRIPTION,
						displayOptions: { show: { event: ['updatedContact'] } },
					},
				],
			}),
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const eventName = this.getNodeParameter('event') as string;
		if (eventName === 'updatedContact') return await pollUpdated.call(this);
		const event = EVENTS[eventName];
		const staticData = this.getWorkflowStaticData('node');
		const lastId = Number(staticData[`${eventName}LastId`] ?? 0);
		const isManual = this.getMode() === 'manual';

		// Manual test, or the first poll after activation: look at the newest record only.
		if (isManual || !lastId) {
			const response = await fluentApiRequest.call(this, 'GET', event.endpoint, {
				...event.qs,
				page: 1,
				per_page: 1,
			});
			const newest = (getPath(response, event.dataPath) as IDataObject[] | undefined)?.[0];
			if (!isManual) {
				staticData[`${eventName}LastId`] = newest ? Number(newest.id) : 0;
				// Nothing existed yet: remember that, so the next record counts as new.
				if (!newest) staticData[`${eventName}LastId`] = -1;
				return null;
			}
			return newest ? [this.helpers.returnJsonArray([newest])] : null;
		}

		const fresh: IDataObject[] = [];
		for (let page = 1; page <= MAX_PAGES; page++) {
			const response = await fluentApiRequest.call(this, 'GET', event.endpoint, {
				...event.qs,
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
		return [this.helpers.returnJsonArray(fresh)];
	}
}
