import type { IDataObject, IExecuteSingleFunctions, ILoadOptionsFunctions, INode } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { listSearch } from '../nodes/Fluentcrm/listSearch';
import {
	applyEmailFields,
	createEmailBody,
	duplicateEmailBody,
	limitEmails,
	updateEmailBody,
	withSequence,
	withSequenceEmails,
} from '../nodes/Fluentcrm/resources/sequenceEmail';

const node: INode = {
	id: 'node-1',
	name: 'FluentCRM',
	type: 'n8n-nodes-fluentcrm.fluentcrm',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function context(
	parameters: IDataObject,
	responses: Array<{ statusCode: number; body: unknown }> = [],
): { ctx: IExecuteSingleFunctions; request: ReturnType<typeof vi.fn> } {
	const request = vi.fn();
	for (const response of responses) request.mockResolvedValueOnce(response);
	const getNodeParameter = (name: string, fallback?: unknown, options?: IDataObject) => {
		const value = name in parameters ? parameters[name] : fallback;
		if (
			options?.extractValue &&
			value !== null &&
			typeof value === 'object' &&
			'__rl' in (value as IDataObject)
		) {
			return (value as IDataObject).value;
		}
		return value;
	};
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

const rl = (mode: string, value: string) => ({ __rl: true, mode, value });
const urlOf = (call: unknown[]) => String((call[1] as IDataObject).url);
const qsOf = (call: unknown[]) => (call[1] as IDataObject).qs;

describe('applyEmailFields', () => {
	it('sets subject as title and puts the delay in settings.timings', () => {
		const out = applyEmailFields(
			{ settings: { timings: { delay: '0', delay_unit: 'days', is_anytime: 'yes' } } },
			{ subject: 'Hi', body: '<p>x</p>', delay: 2, delayUnit: 'weeks' },
		);
		expect(out).toMatchObject({
			email_subject: 'Hi',
			title: 'Hi',
			email_body: '<p>x</p>',
			design_template: 'simple',
			settings: { timings: { delay: '2', delay_unit: 'weeks', is_anytime: 'yes' } },
		});
	});

	it('leaves fields the user did not set alone', () => {
		const out = applyEmailFields(
			{ email_subject: 'Old', email_body: 'b', design_template: 'raw_html' },
			{},
		);
		expect(out).toEqual({ email_subject: 'Old', email_body: 'b', design_template: 'raw_html' });
	});
});

describe('createEmailBody', () => {
	it('starts from the blank email and sends it under email', async () => {
		const { ctx, request } = context(
			{
				sequenceId: rl('id', '3'),
				subject: 'Welcome',
				body: '<p>Hi</p>',
				additionalFields: { delay: 1, delayUnit: 'days' },
			},
			[
				{
					statusCode: 200,
					body: { email: { id: 0, design_template: 'simple', settings: { timings: {} } } },
				},
			],
		);
		const out = await createEmailBody.call(ctx, { url: '/sequences/3/email' });
		expect(urlOf(request.mock.calls[0])).toBe('/sequences/3/email/0');
		expect(qsOf(request.mock.calls[0])).toEqual({ with: ['sequence'] });
		expect(out.body).toEqual({
			email: {
				design_template: 'simple',
				email_subject: 'Welcome',
				title: 'Welcome',
				email_body: '<p>Hi</p>',
				settings: { timings: { delay: '1', delay_unit: 'days' } },
			},
		});
	});
});

describe('updateEmailBody', () => {
	it('reads the current email and changes only what was set', async () => {
		const { ctx, request } = context(
			{
				sequenceId: rl('id', '3'),
				sequenceEmailId: rl('list', '9'),
				updateFields: { subject: 'New' },
			},
			[{ statusCode: 200, body: { email: { id: 9, email_subject: 'Old', email_body: 'b' } } }],
		);
		const out = await updateEmailBody.call(ctx, { url: '/sequences/3/email/9' });
		expect(urlOf(request.mock.calls[0])).toBe('/sequences/3/email/9');
		expect(qsOf(request.mock.calls[0])).toEqual({ with: ['sequence'] });
		expect(out.body).toEqual({
			email: {
				id: 9,
				email_subject: 'New',
				title: 'New',
				email_body: 'b',
				design_template: 'simple',
			},
		});
	});
});

describe('Duplicate, Get Many and the email list', () => {
	it('sends the email ID in the body', async () => {
		const { ctx } = context({ sequenceEmailId: rl('id', '9') });
		const out = await duplicateEmailBody.call(ctx, { url: '/sequences/3/email/duplicate' });
		expect(out.body).toEqual({ email_id: 9 });
	});

	it('sends with[] on Get, which FluentCRM needs (500 without it)', async () => {
		const { ctx } = context({});
		const out = await withSequence.call(ctx, { url: '/sequences/3/email/9', qs: { a: 1 } });
		expect(out.qs).toEqual({ a: 1, with: ['sequence'] });
	});

	it('asks for the sequence emails', async () => {
		const { ctx } = context({});
		const out = await withSequenceEmails.call(ctx, { url: '/sequences/3' });
		expect(out.qs).toEqual({ with: ['sequence_emails'] });
	});

	it('applies the limit unless Return All is on', async () => {
		const items = [1, 2, 3].map((id) => ({ json: { id } }));
		const limited = context({ returnAll: false, limit: 2 }).ctx;
		const all = context({ returnAll: true, limit: 2 }).ctx;
		const response = { statusCode: 200, headers: {}, body: {} };
		expect(await limitEmails.call(limited, items, response)).toHaveLength(2);
		expect(await limitEmails.call(all, items, response)).toHaveLength(3);
	});

	it('lists the emails of the chosen sequence, filtered by subject', async () => {
		const request = vi.fn().mockResolvedValueOnce({
			statusCode: 200,
			body: {
				sequence: { id: 3 },
				sequence_emails: [
					{ id: 9, email_subject: 'Welcome' },
					{ id: 10, email_subject: 'Day two' },
				],
			},
		});
		const partial: Partial<ILoadOptionsFunctions> = {
			getNode: () => node,
			getCurrentNodeParameter: (() => '3') as ILoadOptionsFunctions['getCurrentNodeParameter'],
			helpers: {
				httpRequestWithAuthentication: request,
			} as unknown as ILoadOptionsFunctions['helpers'],
		};
		const out = await listSearch.searchSequenceEmails.call(
			partial as ILoadOptionsFunctions,
			'wel',
		);
		expect(out.results).toEqual([{ name: 'Welcome', value: '9' }]);
		expect(urlOf(request.mock.calls[0])).toBe('/sequences/3');
	});

	it('lists nothing until a sequence is chosen', async () => {
		const partial: Partial<ILoadOptionsFunctions> = {
			getNode: () => node,
			getCurrentNodeParameter: (() => '') as ILoadOptionsFunctions['getCurrentNodeParameter'],
		};
		const out = await listSearch.searchSequenceEmails.call(partial as ILoadOptionsFunctions);
		expect(out.results).toEqual([]);
	});
});
