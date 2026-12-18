import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INode,
	IPollFunctions,
	IWebhookFunctions,
} from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { FluentcrmTrigger } from '../nodes/FluentcrmTrigger/FluentcrmTrigger.node';

const node: INode = {
	id: 'node-1',
	name: 'FluentCRM Trigger',
	type: 'n8n-nodes-fluentcrm.fluentcrmTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function poller(
	mode: 'manual' | 'trigger',
	staticData: IDataObject,
	pages: IDataObject[][],
	parameters: IDataObject = { event: 'newContact' },
	typeVersion = 1,
) {
	const request = vi.fn();
	for (const data of pages) {
		request.mockResolvedValueOnce({ statusCode: 200, body: { subscribers: { data } } });
	}
	const partial: Partial<IPollFunctions> = {
		getNode: () => ({ ...node, typeVersion }),
		getMode: () => mode,
		getNodeParameter: ((name: string, fallback?: unknown) =>
			name in parameters
				? parameters[name]
				: fallback) as unknown as IPollFunctions['getNodeParameter'],
		getWorkflowStaticData: () => staticData,
		helpers: {
			httpRequestWithAuthentication: request,
			returnJsonArray: (data: IDataObject[]) => data.map((json) => ({ json })),
		} as unknown as IPollFunctions['helpers'],
	};
	return { ctx: partial as IPollFunctions, request };
}

const trigger = new FluentcrmTrigger();

describe('FluentCRM Trigger', () => {
	it('is not usable as a tool', () => {
		expect(trigger.description.usableAsTool).toBeUndefined();
		expect(trigger.description.polling).toBe(true);
	});

	it('only sets the cursor on the first poll', async () => {
		const state: IDataObject = {};
		const { ctx } = poller('trigger', state, [[{ id: 50 }]]);
		expect(await trigger.poll.call(ctx)).toBeNull();
		expect(state.newContactLastId).toBe(50);
	});

	it('returns the newest record in a manual test without moving the cursor', async () => {
		const state: IDataObject = { newContactLastId: 10 };
		const { ctx } = poller('manual', state, [[{ id: 50 }]]);
		const out = await trigger.poll.call(ctx);
		expect(out?.[0]).toHaveLength(1);
		expect(state.newContactLastId).toBe(10);
	});

	it('emits only new records, oldest first, and moves the cursor', async () => {
		const state: IDataObject = { newContactLastId: 48 };
		const { ctx, request } = poller('trigger', state, [
			[{ id: 51 }, { id: 50 }, { id: 49 }, { id: 48 }],
		]);
		const out = await trigger.poll.call(ctx);
		expect(out?.[0].map((item) => item.json.id)).toEqual([49, 50, 51]);
		expect(state.newContactLastId).toBe(51);
		expect(request).toHaveBeenCalledOnce();
	});

	it('returns null when nothing is new', async () => {
		const state: IDataObject = { newContactLastId: 51 };
		const { ctx } = poller('trigger', state, [[{ id: 51 }]]);
		expect(await trigger.poll.call(ctx)).toBeNull();
	});

	it('counts the first record of an empty CRM as new', async () => {
		const state: IDataObject = {};
		const first = poller('trigger', state, [[]]);
		await trigger.poll.call(first.ctx);
		const second = poller('trigger', state, [[{ id: 1 }]]);
		expect((await trigger.poll.call(second.ctx))?.[0]).toHaveLength(1);
	});

	describe('Updated Contact', () => {
		const updated = { event: 'updatedContact' };
		const c = (id: number, updatedAt: string, createdAt = '2026-01-01 00:00:00') => ({
			id,
			updated_at: updatedAt,
			created_at: createdAt,
		});

		it('sorts by updated_at and only sets the cursor on the first poll', async () => {
			const state: IDataObject = {};
			const { ctx, request } = poller('trigger', state, [[c(7, '2026-12-02 10:00:00')]], updated);
			expect(await trigger.poll.call(ctx)).toBeNull();
			expect(request.mock.calls[0][1].qs).toMatchObject({
				sort_by: 'updated_at',
				sort_type: 'DESC',
			});
			expect(state).toEqual({ updatedContactAt: '2026-12-02 10:00:00', updatedContactIds: [7] });
		});

		it('emits later changes and same-second changes not seen yet, oldest first', async () => {
			const state: IDataObject = {
				updatedContactAt: '2026-12-02 10:00:00',
				updatedContactIds: [7],
			};
			const { ctx } = poller(
				'trigger',
				state,
				[
					[
						c(3, '2026-12-02 10:05:00'),
						c(9, '2026-12-02 10:00:00'),
						c(7, '2026-12-02 10:00:00'),
						c(2, '2026-12-02 09:00:00'),
					],
				],
				updated,
			);
			const out = await trigger.poll.call(ctx);
			expect(out?.[0].map((item) => item.json.id)).toEqual([9, 3]);
			expect(state).toEqual({ updatedContactAt: '2026-12-02 10:05:00', updatedContactIds: [3] });
		});

		it('keeps the IDs already emitted when the newest time has not moved', async () => {
			const state: IDataObject = {
				updatedContactAt: '2026-12-02 10:00:00',
				updatedContactIds: [7],
			};
			const { ctx } = poller(
				'trigger',
				state,
				[[c(9, '2026-12-02 10:00:00'), c(7, '2026-12-02 10:00:00')]],
				updated,
			);
			await trigger.poll.call(ctx);
			expect(state.updatedContactIds).toEqual([7, 9]);
		});

		it('leaves out contacts that were just added unless asked to include them', async () => {
			const state: IDataObject = { updatedContactAt: '2026-12-02 10:00:00', updatedContactIds: [] };
			const fresh = c(11, '2026-12-02 10:01:00', '2026-12-02 10:01:00');
			const { ctx } = poller('trigger', state, [[fresh]], updated);
			expect(await trigger.poll.call(ctx)).toBeNull();
			expect(state.updatedContactAt).toBe('2026-12-02 10:01:00');

			const again: IDataObject = { updatedContactAt: '2026-12-02 10:00:00', updatedContactIds: [] };
			const withNew = poller('trigger', again, [[fresh]], { ...updated, includeNew: true });
			expect((await trigger.poll.call(withNew.ctx))?.[0]).toHaveLength(1);
		});

		it('reads Include New Contacts from Options on version 2', async () => {
			const fresh = c(11, '2026-12-02 10:01:00', '2026-12-02 10:01:00');
			const start = () => ({ updatedContactAt: '2026-12-02 10:00:00', updatedContactIds: [] });
			const off = poller('trigger', start(), [[fresh]], { ...updated, includeNew: true }, 2);
			expect(await trigger.poll.call(off.ctx)).toBeNull();
			const on = poller(
				'trigger',
				start(),
				[[fresh]],
				{ ...updated, options: { includeNew: true } },
				2,
			);
			expect((await trigger.poll.call(on.ctx))?.[0]).toHaveLength(1);
		});
	});

	describe('versions', () => {
		const properties = trigger.description.properties;
		it('defaults to version 2', () => {
			expect(trigger.description.version).toEqual([1, 2]);
			expect(trigger.description.defaultVersion).toBe(2);
		});
		it('has no optional field at the top level on version 2', () => {
			const topLevel = properties.filter(
				(property) =>
					property.name === 'includeNew' &&
					JSON.stringify(property.displayOptions?.show?.['@version']) === JSON.stringify([1]),
			);
			expect(topLevel).toHaveLength(1);
			const options = properties.find((property) => property.name === 'options');
			expect(options?.type).toBe('collection');
			expect(options?.displayOptions?.show?.event).toEqual(['updatedContact']);
			expect((options?.options as Array<{ name: string }>).map((o) => o.name)).toEqual([
				'includeNew',
			]);
		});
	});

	describe('automation and email events', () => {
		function rawPoller(
			mode: 'manual' | 'trigger',
			staticData: IDataObject,
			bodies: IDataObject[],
			parameters: IDataObject,
		) {
			const request = vi.fn();
			for (const body of bodies) request.mockResolvedValueOnce({ statusCode: 200, body });
			const partial: Partial<IPollFunctions> = {
				getNode: () => ({ ...node, typeVersion: 2 }),
				getMode: () => mode,
				getNodeParameter: ((name: string, fallback?: unknown) =>
					name in parameters
						? parameters[name]
						: fallback) as unknown as IPollFunctions['getNodeParameter'],
				getWorkflowStaticData: () => staticData,
				helpers: {
					httpRequestWithAuthentication: request,
					returnJsonArray: (data: IDataObject[]) => data.map((json) => ({ json })),
				} as unknown as IPollFunctions['helpers'],
			};
			return { ctx: partial as IPollFunctions, request };
		}
		const activities = (data: IDataObject[]) => ({ activities: { data } });
		const emails = (data: IDataObject[]) => ({ emails: { data } });
		const urlOf = (request: ReturnType<typeof vi.fn>, call = 0) =>
			(request.mock.calls[call][1] as IDataObject).url as string;
		const qsOf = (request: ReturnType<typeof vi.fn>, call = 0) =>
			(request.mock.calls[call][1] as IDataObject).qs as IDataObject;

		it('polls automation runs from /funnels/all-activities and keeps only chosen automations', async () => {
			const state: IDataObject = { automationEnteredLastId: 10 };
			const { ctx, request } = rawPoller(
				'trigger',
				state,
				[
					activities([
						{ id: 13, funnel_id: '4' },
						{ id: 12, funnel_id: '7' },
						{ id: 11, funnel_id: '4' },
						{ id: 10, funnel_id: '4' },
					]),
				],
				{ event: 'automationEntered', filters: { automationIds: [4] } },
			);
			const out = await trigger.poll.call(ctx);
			expect(urlOf(request)).toContain('/funnels/all-activities');
			expect(out?.[0].map((item) => item.json.id)).toEqual([11, 13]);
			// The cursor moves past the skipped run too, so it is never emitted later.
			expect(state.automationEnteredLastId).toBe(13);
		});

		it('moves the cursor but emits nothing when only other automations ran', async () => {
			const state: IDataObject = { automationEnteredLastId: 10 };
			const { ctx } = rawPoller('trigger', state, [activities([{ id: 11, funnel_id: '7' }])], {
				event: 'automationEntered',
				filters: { automationIds: [4] },
			});
			expect(await trigger.poll.call(ctx)).toBeNull();
			expect(state.automationEnteredLastId).toBe(11);
		});

		it('shows the newest matching run in a manual test', async () => {
			const state: IDataObject = {};
			const { ctx, request } = rawPoller(
				'manual',
				state,
				[
					activities([
						{ id: 9, funnel_id: '7' },
						{ id: 8, funnel_id: '4' },
					]),
				],
				{ event: 'automationEntered', filters: { automationIds: [4] } },
			);
			const out = await trigger.poll.call(ctx);
			expect(out?.[0].map((item) => item.json.id)).toEqual([8]);
			expect(qsOf(request).per_page).toBe(50);
			expect(state).toEqual({});
		});

		it('polls emails from /reports/emails and sends the chosen types to FluentCRM', async () => {
			const state: IDataObject = { newEmailLastId: 5 };
			const { ctx, request } = rawPoller(
				'trigger',
				state,
				[emails([{ id: 7 }, { id: 6 }, { id: 5 }])],
				{ event: 'newEmail', filters: { emailTypes: ['campaign', 'sequence'] } },
			);
			const out = await trigger.poll.call(ctx);
			expect(urlOf(request)).toContain('/reports/emails');
			expect(qsOf(request).types).toEqual(['campaign', 'sequence']);
			expect(qsOf(request).status).toBeUndefined();
			expect(out?.[0].map((item) => item.json.id)).toEqual([6, 7]);
			expect(state.newEmailLastId).toBe(7);
		});

		it('only records the starting point on the first email poll', async () => {
			const state: IDataObject = {};
			const { ctx, request } = rawPoller('trigger', state, [emails([{ id: 40 }])], {
				event: 'newEmail',
			});
			expect(await trigger.poll.call(ctx)).toBeNull();
			expect(qsOf(request).per_page).toBe(1);
			expect(qsOf(request).types).toBeUndefined();
			expect(state.newEmailLastId).toBe(40);
		});

		it('offers the automation list for the filter', async () => {
			const request = vi.fn().mockResolvedValueOnce({
				statusCode: 200,
				body: {
					funnels: {
						data: [
							{ id: 2, title: 'Welcome' },
							{ id: 1, title: 'Abandoned' },
						],
						last_page: 1,
					},
				},
			});
			const ctx = {
				getNode: () => ({ ...node, typeVersion: 2 }),
				getNodeParameter: () => undefined,
				helpers: { httpRequestWithAuthentication: request },
			} as unknown as ILoadOptionsFunctions;
			const options = await trigger.methods.loadOptions.getAutomations.call(ctx);
			expect(options).toEqual([
				{ name: 'Abandoned', value: 1 },
				{ name: 'Welcome', value: 2 },
			]);
		});

		it('keeps every optional setting in a collection', () => {
			const filters = trigger.description.properties.filter((p) => p.name === 'filters');
			expect(filters.map((f) => f.type)).toEqual(['collection', 'collection']);
		});
	});
});

describe('webhook mode (FluentCRM Pro)', () => {
	function receiver(secret: string, headers: IDataObject, body: IDataObject = { id: 7 }) {
		const json = vi.fn();
		const status = vi.fn(() => ({ json }));
		const partial: Partial<IWebhookFunctions> = {
			getCredentials: (async () => ({
				webhookSecret: secret,
			})) as unknown as IWebhookFunctions['getCredentials'],
			getHeaderData: () => headers as ReturnType<IWebhookFunctions['getHeaderData']>,
			getBodyData: () => body,
			getResponseObject: () =>
				({ status }) as unknown as ReturnType<IWebhookFunctions['getResponseObject']>,
			helpers: {
				returnJsonArray: (data: IDataObject[]) => data.map((entry) => ({ json: entry })),
			} as unknown as IWebhookFunctions['helpers'],
		};
		return { ctx: partial as IWebhookFunctions, status, json };
	}

	it('has a Mode option that defaults to polling and a hidden-method webhook', () => {
		const mode = trigger.description.properties.find((p) => p.name === 'mode');
		expect(mode?.default).toBe('polling');
		expect(trigger.description.webhooks?.[0].httpMethod).toContain('"POST"');
		const event = trigger.description.properties.find((p) => p.name === 'event');
		expect(event?.displayOptions?.show?.mode).toEqual(['polling']);
	});

	it('does not poll in webhook mode', async () => {
		const { ctx, request } = poller('trigger', {}, [], { mode: 'webhook', event: 'newContact' });
		expect(await trigger.poll.call(ctx)).toBeNull();
		expect(request).not.toHaveBeenCalled();
	});

	it('emits the posted contact when the secret matches', async () => {
		const { ctx, status, json } = receiver('test-key-000', {
			'x-n8n-webhook-secret': 'test-key-000',
		});
		const out = await trigger.webhook.call(ctx);
		expect(out.workflowData?.[0]).toEqual([{ json: { id: 7 } }]);
		// FluentCRM logs the reply in the step's notes: answer with a readable message.
		expect(status).toHaveBeenCalledWith(200);
		expect(json).toHaveBeenCalledWith({ message: 'Workflow was started' });
		expect(out.noWebhookResponse).toBe(true);
	});

	it('answers 401 and emits nothing when the secret is missing or wrong', async () => {
		for (const headers of [{}, { 'x-n8n-webhook-secret': 'test-key-001' }]) {
			const { ctx, status, json } = receiver('test-key-000', headers);
			const out = await trigger.webhook.call(ctx);
			expect(out).toEqual({ noWebhookResponse: true });
			expect(status).toHaveBeenCalledWith(401);
			expect(json).toHaveBeenCalled();
		}
	});

	it('accepts posts when no secret is set in the credential', async () => {
		const { ctx } = receiver('', {});
		const out = await trigger.webhook.call(ctx);
		expect(out.workflowData?.[0]).toHaveLength(1);
	});

	it('registers nothing: the lifecycle methods return true', async () => {
		const hooks = trigger.webhookMethods.default;
		const ctx = {} as IHookFunctions;
		expect(await hooks.checkExists.call(ctx)).toBe(true);
		expect(await hooks.create.call(ctx)).toBe(true);
		expect(await hooks.delete.call(ctx)).toBe(true);
	});
});
