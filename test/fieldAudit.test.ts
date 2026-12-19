import type {
	IDataObject,
	IExecuteSingleFunctions,
	IN8nHttpFullResponse,
	INode,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import {
	advancedFiltersQuery,
	contactFieldsDescription,
	searchValuesQuery,
} from '../nodes/Fluentcrm/resources/contact';
import { bulkActionBody, bulkActionLoop } from '../nodes/Fluentcrm/resources/contact/more';
import { bulkUpdateBody, companySearchValues } from '../nodes/Fluentcrm/resources/company';
import { createTemplateBody } from '../nodes/Fluentcrm/resources/template';
import { webhookFields } from '../nodes/Fluentcrm/resources/webhook';
import { wpUserFields } from '../nodes/Fluentcrm/resources/wpUser';
import { settingFields } from '../nodes/Fluentcrm/resources/setting';
import {
	attachResponseKeys,
	idsOf,
	jsonValue,
	selectAllBody,
	selectAllResult,
	withValues,
} from '../nodes/Fluentcrm/shared/routing';

const node: INode = {
	id: 'node-1',
	name: 'FluentCRM',
	type: 'n8n-nodes-fluentcrm.fluentcrm',
	typeVersion: 2,
	position: [0, 0],
	parameters: {},
};

function context(
	parameters: IDataObject,
	responses: unknown[] = [],
): { ctx: IExecuteSingleFunctions; request: ReturnType<typeof vi.fn> } {
	const request = vi.fn();
	for (const body of responses) request.mockResolvedValueOnce({ statusCode: 200, headers: {}, body });
	const getNodeParameter = (name: string, fallback?: unknown) =>
		name in parameters ? parameters[name] : fallback;
	const partial: Partial<IExecuteSingleFunctions> = {
		getNode: () => node,
		getItemIndex: () => 0,
		getNodeParameter: getNodeParameter as IExecuteSingleFunctions['getNodeParameter'],
		helpers: {
			httpRequestWithAuthentication: request,
		} as unknown as IExecuteSingleFunctions['helpers'],
	};
	return { ctx: partial as IExecuteSingleFunctions, request };
}

const ok = (body: unknown): IN8nHttpFullResponse => ({ statusCode: 200, headers: {}, body });

type PostReceive = (
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
	response: IN8nHttpFullResponse,
) => Promise<INodeExecutionData[]>;

function optionsOf(fields: INodeProperties[], name: string): INodeProperties[] {
	const field = fields.find((f) => f.name === name);
	return (field?.options ?? []) as INodeProperties[];
}

describe('shared helpers', () => {
	it('idsOf keeps positive integers', () => {
		expect(idsOf('1, 2,,x, 3')).toEqual([1, 2, 3]);
		expect(idsOf(['4', 5])).toEqual([4, 5]);
		expect(idsOf(undefined)).toEqual([]);
	});

	it('jsonValue parses text and names the parameter when invalid', () => {
		const { ctx } = context({});
		expect(jsonValue(ctx, '{"a":1}', 'Settings')).toEqual({ a: 1 });
		expect(jsonValue(ctx, '  ', 'Settings')).toBeUndefined();
		expect(jsonValue(ctx, { b: 2 }, 'Settings')).toEqual({ b: 2 });
		expect(() => jsonValue(ctx, '{bad', 'Settings')).toThrow("'Settings' isn't valid JSON");
	});

	it('withValues maps true options', () => {
		expect(withValues({ a: true, b: false }, { a: 'x', b: 'y' })).toEqual(['x']);
	});

	it('attachResponseKeys copies top-level keys onto each item', async () => {
		const fn = attachResponseKeys(['status_counts']) as PostReceive;
		const { ctx } = context({});
		const out = await fn.call(ctx, [{ json: { id: 1 } }, { json: { id: 2 } }], ok({ status_counts: { a: 1 } }));
		expect(out.map((i) => i.json.status_counts)).toEqual([{ a: 1 }, { a: 1 }]);
		const same = await fn.call(ctx, [{ json: { id: 1 } }], ok({}));
		expect(same).toEqual([{ json: { id: 1 } }]);
	});

	it('selectAllBody sends select_all + search or the IDs', async () => {
		const spec = {
			selection: 'sel',
			ids: 'ids',
			label: 'Template IDs',
			key: 'template_ids',
			search: 'q',
			selectAll: 'true',
		};
		const all = context({ sel: 'all', q: 'promo' });
		const a = await selectAllBody(spec).call(all.ctx, { url: '/x', body: { action_name: 'delete_templates' } });
		expect(a.body).toEqual({ action_name: 'delete_templates', select_all: 'true', search: 'promo' });
		const byIds = context({ sel: 'ids', ids: '3,4' });
		const b = await selectAllBody(spec).call(byIds.ctx, { url: '/x' });
		expect(b.body).toEqual({ template_ids: [3, 4] });
	});

	it('selectAllResult adds the extra keys for select-all', async () => {
		const byIds = vi.fn(async () => [{ json: { deleted: true, count: 2 } }]);
		const fn = selectAllResult('sel', byIds, { deleted: true }) as PostReceive;
		const all = context({ sel: 'all' });
		expect(await fn.call(all.ctx, [{ json: { message: 'done' } }], ok({}))).toEqual([
			{ json: { deleted: true, message: 'done' } },
		]);
		const ids = context({ sel: 'ids' });
		await fn.call(ids.ctx, [{ json: {} }], ok({}));
		expect(byIds).toHaveBeenCalledOnce();
	});
});

describe('contact fields', () => {
	it('advanced filters go to the query as a JSON string', async () => {
		const { ctx } = context({ filters: { advancedFilters: '[[{"source":["subscriber","email"]}]]' } });
		const out = await advancedFiltersQuery.call(ctx, { url: '/subscribers', qs: { per_page: 10 } });
		expect(out.qs).toEqual({
			per_page: 10,
			filter_type: 'advanced',
			advanced_filters: '[[{"source":["subscriber","email"]}]]',
		});
		const none = context({ filters: {} });
		expect(await advancedFiltersQuery.call(none.ctx, { url: '/s' })).toEqual({ url: '/s' });
	});

	it('search values go to values[]', async () => {
		const { ctx } = context({ searchOptions: { values: '7, 9' } });
		const out = await searchValuesQuery.call(ctx, { url: '/subscribers/search-contacts' });
		expect(out.qs).toEqual({ values: [7, 9] });
	});

	it('bulk action on all matching contacts sends is_all and contact_query', async () => {
		const { ctx } = context({
			bulkAction: 'delete_contacts',
			bulkSelection: 'all',
			bulkContactFilters: { search: 'lab', statuses: ['pending'], tags: '2,3' },
			expectedTotal: 12,
		});
		const out = await bulkActionBody.call(ctx, { url: '/subscribers/do-bulk-action' });
		expect(out.body).toEqual({
			action_name: 'delete_contacts',
			is_all: 'yes',
			contact_query: { filter_type: 'simple', search: 'lab', statuses: ['pending'], tags: [2, 3] },
			last_id: 0,
			expected_total: 12,
		});
	});

	it('bulk action loops on last_contact_id until completed', async () => {
		const { ctx, request } = context(
			{ bulkAction: 'add_to_tags', bulkSelection: 'all', bulkTags: ['5'], bulkContactFilters: {} },
			[{ message: 'done', completed_contacts: 3, is_completed: true }],
		);
		const out = await bulkActionLoop.call(ctx, [
			{ json: { completed_contacts: 100, last_contact_id: 140, is_completed: false } },
		]);
		expect(request).toHaveBeenCalledOnce();
		const sent = request.mock.calls[0][1] as { body: IDataObject };
		expect(sent.body).toMatchObject({ action_name: 'add_to_tags', is_all: 'yes', last_id: 140, action_options: [5] });
		expect(out).toEqual([
			{ json: { message: 'done', completed_contacts: 103, is_completed: true, batches: 2 } },
		]);
	});

	it('Get Many has the documented filters and options', () => {
		const filters = optionsOf(contactFieldsDescription, 'filters').map((o) => o.name);
		expect(filters).toEqual(expect.arrayContaining(['advancedFilters', 'searchCustomFields', 'smsStatuses']));
		const update = contactFieldsDescription.filter((f) => f.name === 'updateFields');
		const names = update.flatMap((f) => ((f.options ?? []) as INodeProperties[]).map((o) => o.name));
		expect(names).toEqual(expect.arrayContaining(['detachLists', 'detachTags']));
	});
});

describe('company fields', () => {
	it('bulk update sends the type action', async () => {
		const { ctx } = context({ bulkProperty: 'type', newType: 'customer' });
		const out = await bulkUpdateBody.call(ctx, { url: '/companies/do-bulk-action', body: { company_ids: [3] } });
		expect(out.body).toEqual({ company_ids: [3], action_name: 'change_company_type', new_status: 'customer' });
	});

	it('search values go to values[]', async () => {
		const { ctx } = context({ searchOptions: { values: '1,2' } });
		expect((await companySearchValues.call(ctx, { url: '/companies/search' })).qs).toEqual({ values: [1, 2] });
	});
});

describe('template settings', () => {
	it('parses the Settings JSON on create', async () => {
		const { ctx } = context({
			name: 'T',
			subject: 'S',
			body: '<p>x</p>',
			additionalFields: { settings: '{"template_config":{}}', editType: 'visual_builder' },
		});
		const out = await createTemplateBody.call(ctx, { url: '/templates' });
		expect((out.body as IDataObject).template).toMatchObject({
			edit_type: 'visual_builder',
			settings: { template_config: {} },
		});
	});
});

describe('field routing', () => {
	it('webhook Get Many sends search', () => {
		const search = optionsOf(webhookFields, 'filters').find((o) => o.name === 'search');
		expect(search?.routing?.send).toEqual({ type: 'query', property: 'search' });
	});

	it('WordPress user Get Many sends roles and fields', () => {
		const options = optionsOf(wpUserFields, 'listOptions');
		expect(options.find((o) => o.name === 'role')?.routing?.send?.property).toBe('roles');
		expect(options.find((o) => o.name === 'fields')?.routing?.send?.property).toBe('fields');
	});

	it('double opt-in sends list_id and with', () => {
		const options = optionsOf(settingFields, 'doubleOptinOptions');
		expect(options.find((o) => o.name === 'listId')?.routing?.send?.property).toBe('list_id');
		expect(options.find((o) => o.name === 'settingsFields')?.routing?.send?.property).toBe('with');
	});

	it('MCP snippet, auto subscribe and integrations options are present', () => {
		expect(optionsOf(settingFields, 'mcpSnippetOptions')[0].routing?.send?.property).toBe('local_dev');
		expect(optionsOf(settingFields, 'fieldDefinitionOptions')[0].routing?.send?.property).toBe('with');
		const archive = settingFields.filter((f) => f.name === 'getArchiveCampaignsFilters');
		const names = archive.flatMap((f) => ((f.options ?? []) as INodeProperties[]).map((o) => o.name));
		expect(names).toContain('includeIds');
	});
});

describe('report and automation fields', () => {
	it('growth sends a custom comparison range', async () => {
		const { dateRangeQuery } = await import('../nodes/Fluentcrm/resources/report');
		const { ctx } = context({
			reportOptions: {
				from: '2026-11-01T00:00:00',
				to: '2026-11-30T00:00:00',
				compare_type: 'custom',
				compareFrom: '2026-10-01T00:00:00',
				compareTo: '2026-10-31T00:00:00',
			},
		});
		const out = await dateRangeQuery.call(ctx, { url: '/reports/subscribers' });
		expect(out.qs).toEqual({
			'date_range[0]': '2026-11-01',
			'date_range[1]': '2026-11-30',
			'compare_range[0]': '2026-10-01',
			'compare_range[1]': '2026-10-31',
		});
	});

	it('Bulk Add Labels sends apply_labels with funnel_ids and labels', async () => {
		const { moreAutomationOperations } = await import('../nodes/Fluentcrm/resources/automation/more');
		const op = moreAutomationOperations.find((o) => o.value === 'bulkAddLabels');
		const preSend = (op?.routing?.send?.preSend ?? []) as Array<
			(this: IExecuteSingleFunctions, r: { url: string; body?: IDataObject }) => Promise<{ body?: unknown }>
		>;
		const { ctx } = context({ labelAutomationIds: '3, 4', bulkLabelIds: ['1', '2'] });
		let request: { url: string; body?: IDataObject } = { url: '/funnels/do-bulk-action' };
		for (const fn of preSend.slice(-3)) request = (await fn.call(ctx, request)) as typeof request;
		expect(request.body).toEqual({ action_name: 'apply_labels', funnel_ids: [3, 4], labels: [1, 2] });
	});
});
