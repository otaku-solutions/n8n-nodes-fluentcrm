import type {
	DeclarativeRestApiSettings,
	IDataObject,
	IExecutePaginationFunctions,
	IExecuteSingleFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INodeExecutionData,
	IDisplayOptions,
	INodeProperties,
	JsonObject,
	INodePropertyOptions,
	PostReceiveAction,
	PreSendAction,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { pathSegment } from './connection';
import { failureInSuccess, fluentApiError } from './errors';
import { fluentApiRequest, getPath, recordsAt } from './transport';
import { nodeVersion } from './versioning';

/**
 * Declarative routing helpers. Every operation's routing is built with
 * `operationRouting()`, so every request gets the same path handling,
 * error mapping and response unwrapping. Template: copy as-is to other
 * Fluent plugin packages.
 */

export const PAGE_SIZE = 100;

export interface OperationSpec {
	method: IHttpRequestMethods;
	/** Endpoint path with `{parameterName}` tokens, e.g. `/subscribers/{contactId}/notes`. */
	path: string;
	/** The route comes from the Pro add-on. */
	pro?: boolean;
	/**
	 * The route belongs to an optional FluentCRM module (e.g. 'Companies'). A
	 * 403 then may mean the module is off.
	 */
	module?: string;
	/**
	 * Locator parameter (and its display name) whose extra modes (other than list and id) look the
	 * record up by that field: the token becomes `0` and the query gets
	 * `find_by=<mode>&find_by_value=<value>`.
	 */
	findBy?: { parameter: string; label: string };
	/** Where the record (or list of records) sits in the response, e.g. `subscriber` or `subscribers.data`. */
	rootProperty?: string;
	/** Replace the response with `{ deleted: true }`. */
	deleted?: boolean;
	/**
	 * Parameter (path) whose value 'returnNothing' turns a not-found answer
	 * (404 or 422, not a missing route) into no output items instead of an error.
	 */
	notFoundParameter?: string;
	/** Extra advice added to the description of a 400 or 422 answer, e.g. a setting the route needs. */
	hint?: string;
	/** Fields kept when 'Output' is Simplified. */
	simplifyFields?: string[];
	/** Extra preSend steps, run after path parameters are resolved. */
	preSend?: PreSendAction[];
	/** Extra postReceive steps, run after unwrapping and simplifying. */
	postReceive?: PostReceiveAction[];
	/** Pages the route itself for 'Return All' and 'Limit' (see `pagedBy`). */
	pager?: PagerSpec;
}

function itemIndexOf(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

interface ResourceLocatorValue {
	__rl?: boolean;
	mode?: string;
	value?: unknown;
}

/** Looks up a contact's ID from its email. */
export async function contactIdFromEmail(
	this: IExecuteSingleFunctions,
	email: string,
): Promise<string> {
	const itemIndex = itemIndexOf(this);
	const trimmed = email.trim();
	if (!/^[^\s@]+@[^\s@]+$/.test(trimmed)) {
		throw new NodeOperationError(this.getNode(), `'${email}' in 'Contact' isn't an email address`, {
			description: "Enter the contact's email address, or switch 'Contact' to By ID.",
			itemIndex,
		});
	}
	try {
		const response = await fluentApiRequest.call(
			this,
			'GET',
			'/subscribers/0',
			{ get_by_email: trimmed },
			undefined,
			{ expectKey: 'subscriber', itemIndex },
		);
		const id = getPath(response, 'subscriber.id');
		if (id !== undefined && id !== null) return String(id);
	} catch (error) {
		if (!(error instanceof NodeApiError)) {
			throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
		}
		// 404 and 422 mean "no such contact"; anything else is passed on as it is.
		if (error.httpCode !== '404' && error.httpCode !== '422') {
			throw new NodeApiError(this.getNode(), (error.cause ?? {}) as JsonObject, {
				message: error.message,
				description: error.description ?? undefined,
				httpCode: error.httpCode ?? undefined,
				itemIndex,
			});
		}
	}
	throw new NodeOperationError(
		this.getNode(),
		`No contact has the email '${trimmed}' in 'Contact'`,
		{
			description: 'Check the email address, or create the contact first.',
			itemIndex,
		},
	);
}

/**
 * Resolves one ID parameter to a path segment. A Contact resource locator in
 * "By Email" mode is looked up and turned into the contact's ID.
 */
export async function resolveIdParameter(
	this: IExecuteSingleFunctions,
	name: string,
): Promise<string> {
	const raw = this.getNodeParameter(name, undefined, { extractValue: false }) as
		| ResourceLocatorValue
		| string
		| number
		| undefined;
	const isLocator = typeof raw === 'object' && raw !== null;
	let value: unknown = isLocator
		? this.getNodeParameter(name, undefined, { extractValue: true })
		: raw;
	if (isLocator && (raw as ResourceLocatorValue).mode === 'email') {
		value = await contactIdFromEmail.call(this, String(value ?? ''));
	}
	return toSegment(this, name, value);
}

function toSegment(context: IExecuteSingleFunctions, name: string, value: unknown): string {
	try {
		return pathSegment(value);
	} catch {
		throw new NodeOperationError(context.getNode(), `'${String(value ?? '')}' isn't a valid ID`, {
			description: `Choose a record from the list or enter its ID in the '${name}' parameter.`,
			itemIndex: itemIndexOf(context),
		});
	}
}

/**
 * Replaces `{parameterName}` tokens in `template` with resolved IDs. On
 * `GET /subscribers/{contactId}` with a contact chosen by email, the email
 * lookup is done by the same request (`get_by_email`) instead of a second one.
 */
export async function resolvePath(
	this: IExecuteSingleFunctions,
	template: string,
	method: IHttpRequestMethods = 'GET',
): Promise<{ url: string; qs: IDataObject }> {
	const tokens = Array.from(template.matchAll(/\{(\w+)\}/g)).map((match) => match[1]);
	let url = template;
	const qs: IDataObject = {};
	for (const name of tokens) {
		const raw = this.getNodeParameter(name, undefined, { extractValue: false }) as
			| ResourceLocatorValue
			| undefined;
		let segment: string;
		if (
			typeof raw === 'object' &&
			raw !== null &&
			raw.mode === 'email' &&
			template === `/subscribers/{${name}}` &&
			method === 'GET'
		) {
			const email = String(this.getNodeParameter(name, undefined, { extractValue: true }) ?? '');
			qs.get_by_email = email.trim();
			segment = '0';
		} else {
			segment = await resolveIdParameter.call(this, name);
		}
		url = url.replace(`{${name}}`, segment);
	}
	return { url, qs };
}

/** preSend: resolves the `{parameterName}` tokens in the request URL. */
export const resolvePathParameters: PreSendAction = async function (
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const template = String(requestOptions.url ?? '');
	if (!/\{\w+\}/.test(template)) return requestOptions;
	const { url, qs } = await resolvePath.call(this, template, requestOptions.method ?? 'GET');
	return { ...requestOptions, url, qs: { ...((requestOptions.qs as IDataObject) ?? {}), ...qs } };
};

/**
 * preSend factory: some FluentCRM updates overwrite fields the request leaves
 * out (a tag's description is cleared, its slug rebuilt from the title), and
 * some require a field (a company's name). Each of `keys` the user didn't set
 * is read from the current record first, so the update only changes what the
 * user set. One GET covers all keys.
 */
export function keepCurrentValue(
	getPathTemplate: string,
	rootProperty: string,
	bodyPath: string,
	keys: string | string[],
): PreSendAction {
	const wanted = Array.isArray(keys) ? keys : [keys];
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const body = { ...((requestOptions.body as IDataObject) ?? {}) };
		const target = (bodyPath ? ((body[bodyPath] as IDataObject) ?? {}) : body) as IDataObject;
		const missing = wanted.filter((key) => target[key] === undefined || target[key] === '');
		if (missing.length === 0) return requestOptions;
		const { url, qs } = await resolvePath.call(this, getPathTemplate);
		const response = await fluentApiRequest.call(this, 'GET', url, qs, undefined, {
			itemIndex: itemIndexOf(this),
		});
		const record = (getPath(response, rootProperty) as IDataObject | undefined) ?? {};
		const next = { ...target };
		for (const key of missing) {
			if (record[key] !== undefined && record[key] !== null) next[key] = record[key];
		}
		return { ...requestOptions, body: bodyPath ? { ...body, [bodyPath]: next } : next };
	};
}

/**
 * postReceive factory: for endpoints whose response doesn't hold the record
 * (tag and list updates), reads the record again and returns it.
 */
export function refetch(getPathTemplate: string, rootProperty = ''): PostReceiveAction {
	return async function (this: IExecuteSingleFunctions): Promise<INodeExecutionData[]> {
		const { url, qs } = await resolvePath.call(this, getPathTemplate);
		const response = await fluentApiRequest.call(this, 'GET', url, qs, undefined, {
			itemIndex: itemIndexOf(this),
		});
		const record = getPath(response, rootProperty);
		return record && typeof record === 'object' ? [{ json: record as IDataObject }] : [];
	};
}

/** postReceive factory: maps any non-2xx response, or a failure inside a 200, to a clear error. */
export function checkResponse(
	spec: Pick<OperationSpec, 'pro' | 'module' | 'rootProperty' | 'notFoundParameter' | 'hint'>,
): PostReceiveAction {
	const expectKey = spec.rootProperty ? spec.rootProperty.split('.')[0] : undefined;
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
		response: IN8nHttpFullResponse,
	): Promise<INodeExecutionData[]> {
		const itemIndex = itemIndexOf(this);
		if (
			spec.notFoundParameter &&
			(response.statusCode === 404 || response.statusCode === 422) &&
			(response.body as IDataObject | undefined)?.code !== 'rest_no_route' &&
			this.getNodeParameter(spec.notFoundParameter, 'error') === 'returnNothing'
		) {
			return [];
		}
		if (response.statusCode >= 300) {
			throw fluentApiError(this.getNode(), response.statusCode, response.body, {
				pro: spec.pro,
				module: spec.module,
				itemIndex,
				hint: spec.hint,
			});
		}
		const failure = failureInSuccess(response.body, expectKey);
		if (failure) {
			throw new NodeApiError(this.getNode(), (response.body ?? {}) as JsonObject, {
				message: `${failure} [item ${itemIndex}]`,
				description: 'Check the node parameters and run the node again.',
				itemIndex,
			});
		}
		return items;
	};
}

/** postReceive factory: returns the record, or one item per record, found at `path`. */
export function unwrap(path: string): PostReceiveAction {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
	): Promise<INodeExecutionData[]> {
		const value = getPath(items[0]?.json, path);
		if (Array.isArray(value)) {
			// A list of plain values (strings, numbers) becomes one item per value.
			return value.map((entry) => ({
				json:
					entry && typeof entry === 'object' && !Array.isArray(entry)
						? (entry as IDataObject)
						: { value: entry as IDataObject[keyof IDataObject] },
			}));
		}
		// A paginator object: its records are in `data`.
		if (value && typeof value === 'object' && Array.isArray((value as IDataObject).data)) {
			return recordsAt(items[0]?.json, path).map((json) => ({ json }));
		}
		if (value && typeof value === 'object') return [{ json: value as IDataObject }];
		return [];
	};
}

/** Keys that identify a record; 'Selected Fields' always keeps them. */
const ID_KEYS = ['id', 'ID'];

function pick(json: IDataObject, keys: string[]): IDataObject {
	const out: IDataObject = {};
	for (const key of keys) {
		if (json[key] !== undefined) out[key] = json[key];
	}
	return out;
}

/**
 * postReceive factory for the 'Output' parameter (n8n UX guidelines, AI tool nodes):
 * 'simplified' keeps `fields`, 'selected' keeps the IDs plus the chosen 'Fields',
 * 'raw' keeps everything. `keep` lists keys the node adds itself (e.g. `action`),
 * which every mode keeps.
 */
export function simplify(fields: string[], keep: string[] = []): PostReceiveAction {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
	): Promise<INodeExecutionData[]> {
		const output = this.getNodeParameter('output', 'simplified') as string;
		if (output === 'raw') return items;
		const keys =
			output === 'selected'
				? [...ID_KEYS, ...keep, ...(this.getNodeParameter('fields', []) as string[])]
				: [...keep, ...fields];
		return items.map((item) => ({ ...item, json: pick(item.json, keys) }));
	};
}

/** postReceive: replaces the response with `{ deleted: true }` (n8n UX guidelines). */
export const markDeleted: PostReceiveAction = async function (): Promise<INodeExecutionData[]> {
	return [{ json: { deleted: true } }];
};

/**
 * Pagination for 'Return All': requests `page` 1, 2, … with `per_page` in the
 * query string until a page comes back short.
 */
export async function paginateAll(
	this: IExecutePaginationFunctions,
	requestData: DeclarativeRestApiSettings.ResultOptions,
): Promise<INodeExecutionData[]> {
	const results: INodeExecutionData[] = [];
	for (let page = 1; page <= 10_000; page++) {
		const pageItems = await this.makeRoutingRequest({
			...requestData,
			options: {
				...requestData.options,
				qs: { ...(requestData.options.qs ?? {}), page, per_page: PAGE_SIZE },
			},
		});
		results.push(...pageItems);
		if (pageItems.length < PAGE_SIZE) break;
	}
	return results;
}

/**
 * preSend factory: when locator `name` is in a lookup mode (anything but list
 * and id), sends `find_by` + `find_by_value` and puts `0` in the path.
 */
export function findByLocator(name: string, label: string): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const raw = this.getNodeParameter(name, undefined, { extractValue: false }) as
			| ResourceLocatorValue
			| undefined;
		const mode = typeof raw === 'object' && raw !== null ? raw.mode : undefined;
		if (!mode || mode === 'list' || mode === 'id') return requestOptions;
		const value = String(this.getNodeParameter(name, '', { extractValue: true }) ?? '').trim();
		if (value === '') {
			throw new NodeOperationError(this.getNode(), `'${label}' is empty`, {
				description: 'Enter the value to look the record up by.',
				itemIndex: itemIndexOf(this),
			});
		}
		return {
			...requestOptions,
			url: String(requestOptions.url ?? '').replace(`{${name}}`, '0'),
			qs: { ...((requestOptions.qs as IDataObject) ?? {}), find_by: mode, find_by_value: value },
		};
	};
}

/** How a route pages, for routes that don't take `page` + `per_page` like most. */
export interface PagerSpec {
	/** The query key for the page size, e.g. `per_page` or `limit`. */
	sizeKey: string;
	/** The largest page size the route allows. */
	pageSize: number;
	/** `offset`: skip a count. `page`: a page number from 1. `cursor`: a value taken from the last page. */
	mode: 'offset' | 'page' | 'cursor';
	/** The query key for the offset, page number or cursor. */
	stepKey: string;
	/** For `cursor`: the next cursor, read from a page's items. Undefined stops. */
	cursorOf?: (items: INodeExecutionData[]) => unknown;
	/**
	 * Page only from node version 2. Version 1 nodes keep the single request
	 * they made before, with their own paging options.
	 */
	fromV2?: boolean;
}

/**
 * Pagination that follows 'Return All' and 'Limit' itself: it asks for pages
 * of the route's size until it has enough items or a page comes back short.
 */
export function pagedBy(spec: PagerSpec) {
	return async function (
		this: IExecutePaginationFunctions,
		requestData: DeclarativeRestApiSettings.ResultOptions,
	): Promise<INodeExecutionData[]> {
		if (spec.fromV2 && nodeVersion(this) < 2) return await this.makeRoutingRequest(requestData);
		const returnAll = this.getNodeParameter('returnAll', false) as boolean;
		const limit = returnAll
			? Number.POSITIVE_INFINITY
			: Math.max(1, Number(this.getNodeParameter('limit', 50)));
		const results: INodeExecutionData[] = [];
		let offset = 0;
		let page = 1;
		let cursor: unknown;
		for (let round = 0; round < 10_000 && results.length < limit; round++) {
			const size =
				spec.mode === 'page' ? spec.pageSize : Math.min(spec.pageSize, limit - results.length);
			const qs: IDataObject = { ...(requestData.options.qs ?? {}), [spec.sizeKey]: size };
			if (spec.mode === 'offset') qs[spec.stepKey] = offset;
			if (spec.mode === 'page') qs[spec.stepKey] = page;
			if (spec.mode === 'cursor' && cursor !== undefined) qs[spec.stepKey] = cursor as string;
			const items = await this.makeRoutingRequest({
				...requestData,
				options: { ...requestData.options, qs },
			});
			results.push(...items);
			if (items.length < size) break;
			offset += items.length;
			page++;
			if (spec.mode === 'cursor') {
				cursor = spec.cursorOf?.(items);
				if (cursor === undefined || cursor === null || cursor === '') break;
			}
		}
		return Number.isFinite(limit) ? results.slice(0, limit) : results;
	};
}

/** Builds the `routing` for one operation option. */
export function operationRouting(spec: OperationSpec): INodePropertyOptions['routing'] {
	const postReceive: PostReceiveAction[] = [checkResponse(spec)];
	if (spec.deleted) {
		postReceive.push(markDeleted);
	} else if (spec.rootProperty) {
		postReceive.push(unwrap(spec.rootProperty));
	}
	if (spec.simplifyFields) postReceive.push(simplify(spec.simplifyFields));
	postReceive.push(...(spec.postReceive ?? []));

	return {
		request: { method: spec.method, url: spec.path },
		...(spec.pager ? { operations: { pagination: pagedBy(spec.pager) } } : {}),
		send: {
			...(spec.pager ? { paginate: true } : {}),
			preSend: [
				...(spec.findBy ? [findByLocator(spec.findBy.parameter, spec.findBy.label)] : []),
				resolvePathParameters,
				...(spec.preSend ?? []),
			],
		},
		output: { postReceive },
	};
}

/** 'Return All' + 'Limit' for a Get Many operation. */
export function getManyFields(show: NonNullable<IDisplayOptions['show']>): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			displayOptions: { show },
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			routing: {
				send: { paginate: '={{ $value }}' },
				operations: { pagination: paginateAll },
			},
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			displayOptions: { show: { ...show, returnAll: [false] } },
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
			routing: {
				send: { type: 'query', property: 'per_page' },
				output: { maxResults: '={{ $value }}' },
			},
		},
	];
}

/** `first_name` → `First Name`, `ID` stays `ID`. */
function fieldLabel(key: string): string {
	if (key === key.toUpperCase()) return key;
	return key
		.split('_')
		.map((word) => (word === 'id' ? 'ID' : word.charAt(0).toUpperCase() + word.slice(1)))
		.join(' ');
}

/**
 * The 'Output' option (n8n UX guidelines for AI tool nodes) and, for 'Selected Fields',
 * the 'Fields' to return. `allFields` are the record's keys, offered as choices.
 */
export function outputFields(
	show: NonNullable<IDisplayOptions['show']>,
	allFields: string[],
): INodeProperties[] {
	return [
		{
			displayName: 'Output',
			name: 'output',
			type: 'options',
			displayOptions: { show },
			options: [
				{
					name: 'Simplified',
					value: 'simplified',
					description: 'Return the 10 or fewer most useful fields',
				},
				{ name: 'Raw', value: 'raw', description: 'Return every field FluentCRM sends' },
				{
					name: 'Selected Fields',
					value: 'selected',
					description: 'Return only the fields you choose, plus the ID',
				},
			],
			default: 'simplified',
			description: 'How much of each record to return. Simplified keeps AI agent context small.',
		},
		{
			displayName: 'Fields',
			name: 'fields',
			type: 'multiOptions',
			displayOptions: { show: { ...show, output: ['selected'] } },
			options: allFields
				.filter((key) => !ID_KEYS.includes(key))
				.map((key) => ({ name: fieldLabel(key), value: key }))
				.sort((a, b) => a.name.localeCompare(b.name)),
			default: [],
			description: 'The fields to return. The ID is always included.',
		},
	];
}

/** preSend factory: merges fixed values into the request body. */
export function addToBody(values: IDataObject): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return {
			...requestOptions,
			body: { ...((requestOptions.body as IDataObject) ?? {}), ...values },
		};
	};
}

/** Reads an ID-list parameter: a comma-separated string or an array from an expression. */
export function idList(this: IExecuteSingleFunctions, name: string, label: string): number[] {
	const raw = this.getNodeParameter(name, '') as string | Array<string | number>;
	const parts = Array.isArray(raw) ? raw.map(String) : String(raw).split(',');
	const ids = parts.map((part) => part.trim()).filter((part) => part !== '');
	const bad = ids.find((id) => !/^[0-9]+$/.test(id));
	if (ids.length === 0 || bad !== undefined) {
		throw new NodeOperationError(
			this.getNode(),
			bad === undefined ? `'${label}' is empty` : `'${bad}' in '${label}' isn't an ID`,
			{
				description: 'Enter IDs separated by commas, e.g. 12, 15, 40.',
				itemIndex: itemIndexOf(this),
			},
		);
	}
	return ids.map(Number);
}

/** preSend factory: sends the IDs in parameter `name` as `{ [bodyKey]: [ids] }`. */
export function idListBody(name: string, label: string, bodyKey: string): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const ids = idList.call(this, name, label);
		return {
			...requestOptions,
			body: { ...((requestOptions.body as IDataObject) ?? {}), [bodyKey]: ids },
		};
	};
}

/** postReceive factory for bulk deletes: `{ deleted: true, count }`. */
export function deletedCount(name: string): PostReceiveAction {
	return async function (this: IExecuteSingleFunctions): Promise<INodeExecutionData[]> {
		const raw = this.getNodeParameter(name, '') as string | unknown[];
		const count = Array.isArray(raw)
			? raw.length
			: String(raw)
					.split(',')
					.filter((part) => part.trim() !== '').length;
		return [{ json: { deleted: true, count } }];
	};
}

/**
 * 'Return All' + 'Limit' for a Get Many whose endpoint returns every record in
 * one answer (no pagination). Pair it with the `applyLimit` postReceive.
 */
export function localLimitFields(show: NonNullable<IDisplayOptions['show']>): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			displayOptions: { show },
			default: false,
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			displayOptions: { show: { ...show, returnAll: [false] } },
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
		},
	];
}

/** postReceive: cuts the items to 'Limit' unless 'Return All' is on. */
export const applyLimit: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	if (this.getNodeParameter('returnAll', false) as boolean) return items;
	return items.slice(0, Number(this.getNodeParameter('limit', 50)));
};

/** `applyLimit` for operations that have Return All and Limit only from node version 2. */
export const applyLimitFromV2: PostReceiveAction = async function (
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	if (nodeVersion(this) < 2) return items;
	return await applyLimit.call(this, items, {} as IN8nHttpFullResponse);
};

/** preSend factory: merges fixed values into the query string. */
export function addToQuery(values: IDataObject): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return { ...requestOptions, qs: { ...((requestOptions.qs as IDataObject) ?? {}), ...values } };
	};
}

/** preSend factory: sends the chosen 'Label Names or IDs' as `{ [bodyKey]: [ids] }` plus `extra`. */
export function labelIdsBody(bodyKey: string, extra: IDataObject = {}): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const raw = this.getNodeParameter('labelIds', []) as Array<string | number> | string;
		const ids = (Array.isArray(raw) ? raw : String(raw).split(','))
			.map((id) => Number(String(id).trim()))
			.filter((id) => Number.isInteger(id) && id > 0);
		if (ids.length === 0) {
			throw new NodeOperationError(this.getNode(), "'Label Names or IDs' is empty", {
				description: 'Choose at least one label.',
				itemIndex: itemIndexOf(this),
			});
		}
		return {
			...requestOptions,
			body: { ...((requestOptions.body as IDataObject) ?? {}), ...extra, [bodyKey]: ids },
		};
	};
}

/** postReceive: replaces the response with `{ success: true }` for actions that return only a message. */
export const markSuccess: PostReceiveAction = async function (): Promise<INodeExecutionData[]> {
	return [{ json: { success: true } }];
};

/**
 * postReceive factory: copies top-level response keys (e.g. `status_counts`)
 * that sit outside the record list onto every returned item. Runs last, so
 * every 'Output' mode keeps them.
 */
export function attachResponseKeys(keys: string[]): PostReceiveAction {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
		response: IN8nHttpFullResponse,
	): Promise<INodeExecutionData[]> {
		const body = (response?.body ?? {}) as IDataObject;
		const extra: IDataObject = {};
		for (const key of keys) {
			if (body && typeof body === 'object' && body[key] !== undefined) extra[key] = body[key];
		}
		if (Object.keys(extra).length === 0) return items;
		return items.map((item) => ({ ...item, json: { ...item.json, ...extra } }));
	};
}

/** IDs from a comma-separated string or an array; blanks dropped, kept as numbers. */
export function idsOf(raw: unknown): number[] {
	const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(',');
	return parts
		.map((part) => Number(part.trim()))
		.filter((id) => Number.isInteger(id) && id > 0);
}

/**
 * Reads a JSON parameter value (an object/array, or text from the editor).
 * Empty text gives `undefined`. Invalid JSON names the parameter in the message.
 */
export function jsonValue(
	context: IExecuteSingleFunctions,
	raw: unknown,
	label: string,
): unknown {
	if (raw === undefined || raw === null) return undefined;
	if (typeof raw !== 'string') return raw;
	if (raw.trim() === '') return undefined;
	try {
		return JSON.parse(raw);
	} catch {
		throw new NodeOperationError(context.getNode(), `'${label}' isn't valid JSON`, {
			description: 'Check the brackets and quotes in the value.',
			itemIndex: itemIndexOf(context),
		});
	}
}

/** `true` → `['a']`-style `with[]` values: the keys of `options` whose value is true. */
export function withValues(options: IDataObject, map: Record<string, string>): string[] {
	return Object.entries(map)
		.filter(([name]) => options[name] === true)
		.map(([, value]) => value);
}

/**
 * preSend factory for bulk routes with a documented select-all mode
 * (`select_all` + `search`): sends the IDs, or, when the `selection`
 * parameter is 'all', `select_all` and the 'Search' text instead.
 */
export function selectAllBody(spec: {
	selection: string;
	ids: string;
	label: string;
	key: string;
	search: string;
	selectAll: string | boolean;
}): PreSendAction {
	return async function (
		this: IExecuteSingleFunctions,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const body: IDataObject = { ...((requestOptions.body as IDataObject) ?? {}) };
		if (this.getNodeParameter(spec.selection, 'ids') === 'all') {
			body.select_all = spec.selectAll;
			body.search = String(this.getNodeParameter(spec.search, '') ?? '');
		} else {
			body[spec.key] = idList.call(this, spec.ids, spec.label);
		}
		return { ...requestOptions, body };
	};
}

/**
 * postReceive factory: with select-all, outputs FluentCRM's answer plus
 * `extra` (e.g. `{ deleted: true }`); with IDs, runs the usual postReceive.
 */
export function selectAllResult(
	selection: string,
	byIds: PostReceiveAction,
	extra: IDataObject,
): PostReceiveAction {
	return async function (
		this: IExecuteSingleFunctions,
		items: INodeExecutionData[],
		response: IN8nHttpFullResponse,
	): Promise<INodeExecutionData[]> {
		if (this.getNodeParameter(selection, 'ids') !== 'all') {
			return await (
				byIds as (
					this: IExecuteSingleFunctions,
					items: INodeExecutionData[],
					response: IN8nHttpFullResponse,
				) => Promise<INodeExecutionData[]>
			).call(this, items, response);
		}
		return [{ json: { ...extra, ...(items[0]?.json ?? {}) } }];
	};
}

/** 'Apply To' (IDs or every match) and the select-all 'Search' for a bulk route. */
export function selectAllFields(
	show: NonNullable<IDisplayOptions['show']>,
	spec: { selection: string; search: string; noun: string; idsLabel: string },
): INodeProperties[] {
	return [
		{
			displayName: 'Apply To',
			name: spec.selection,
			type: 'options',
			options: [
				{ name: spec.idsLabel, value: 'ids', description: `The ${spec.noun} listed by ID` },
				{
					name: `All Matching ${spec.noun.charAt(0).toUpperCase()}${spec.noun.slice(1)}`,
					value: 'all',
					description: `Every ${spec.noun.replace(/s$/, '')} that matches 'Search'. An empty search matches all of them.`,
				},
			],
			default: 'ids',
			description: `Which ${spec.noun} the bulk operation changes`,
			displayOptions: { show },
		},
		{
			displayName: 'Search',
			name: spec.search,
			type: 'string',
			default: '',
			placeholder: 'e.g. newsletter',
			description: `Only ${spec.noun} that match this text. Empty matches every one.`,
			displayOptions: { show: { ...show, [spec.selection]: ['all'] } },
		},
	];
}
