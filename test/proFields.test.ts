import type { IDataObject, IExecuteSingleFunctions, INode, INodeProperties } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { recipientsBody } from '../nodes/Fluentcrm/resources/campaign';
import { dynamicSegmentFields } from '../nodes/Fluentcrm/resources/dynamicSegment';
import { updateCampaignBody } from '../nodes/Fluentcrm/resources/messageCampaign';
import { emailDataBody } from '../nodes/Fluentcrm/resources/recurringCampaign';
import {
	addContactsBody,
	removeContactsBody,
	removedContacts,
	updateSequenceBody,
} from '../nodes/Fluentcrm/resources/sequence';
import { applyEmailFields } from '../nodes/Fluentcrm/resources/sequenceEmail';
import { saveEmailBody } from '../nodes/Fluentcrm/resources/sequenceEmail/pro';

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

describe('campaign recipients', () => {
	it('targets a dynamic segment', () => {
		expect(
			recipientsBody({ sendTo: 'dynamicSegment', segmentSlug: 'custom_segment', segmentId: '3' }),
		).toEqual({ sending_filter: 'dynamic_segment', dynamic_segment: { slug: 'custom_segment', id: 3 } });
	});

	it('targets advanced filters and needs at least one group', () => {
		const groups = [[{ source: ['subscriber', 'email'], operator: 'contains', value: 'lab' }]];
		expect(recipientsBody({ sendTo: 'advancedFilters', advancedFilters: groups })).toEqual({
			sending_filter: 'advanced_filters',
			advanced_filters: groups,
		});
		expect(() => recipientsBody({ sendTo: 'advancedFilters', advancedFilters: [] })).toThrow(
			'Advanced Filters',
		);
	});
});

describe('dynamic segment Get Contacts', () => {
	it('has the documented filters', () => {
		const options = dynamicSegmentFields.find((f) => f.name === 'getContactsOptions')
			?.options as INodeProperties[];
		const names = options.map((o) => o.name);
		for (const name of ['tags', 'lists', 'statuses', 'has_commerce']) expect(names).toContain(name);
	});
});

describe('sequence fields', () => {
	it('adds contacts from a dynamic segment', async () => {
		const { ctx } = context({
			addFrom: 'dynamicSegment',
			addSegmentSlug: 'wp_users',
			addSegmentId: 0,
		});
		const out = await addContactsBody.call(ctx, { url: '' });
		expect(out.body).toEqual({
			sending_filter: 'dynamic_segment',
			dynamic_segment: { slug: 'wp_users', id: 0 },
			page: 1,
		});
	});

	it('adds contacts from advanced filters', async () => {
		const { ctx } = context({ addFrom: 'advancedFilters', addFilters: '[[{"a":1}]]' });
		const out = await addContactsBody.call(ctx, { url: '' });
		expect(out.body).toEqual({
			sending_filter: 'advanced_filters',
			advanced_filters: [[{ a: 1 }]],
			page: 1,
		});
	});

	it('removes by tracker ID', async () => {
		const { ctx } = context({ removeBy: 'tracker', trackerIds: '3, 4' });
		const out = await removeContactsBody.call(ctx, { url: '' });
		expect(out.body).toEqual({ tracker_ids: [3, 4] });
		const result = await removedContacts.call(ctx, [], {
			statusCode: 200,
			headers: {},
			body: {},
		});
		expect(result[0].json).toEqual({ removed: true, count: 2 });
	});

	it('merges sender fields into mailer_settings', async () => {
		const { ctx, request } = context(
			{ sequenceId: 5, updateFields: { fromName: 'Lab', replyToEmail: 'r@example.com' } },
			[
				{
					sequence: {
						title: 'Onboarding',
						settings: {
							other: 1,
							mailer_settings: { from_name: '', from_email: 'a@example.com', is_custom: 'no' },
						},
					},
				},
			],
		);
		const out = await updateSequenceBody.call(ctx, { url: '' });
		expect(request).toHaveBeenCalledTimes(1);
		expect(out.body).toEqual({
			title: 'Onboarding',
			settings: {
				other: 1,
				mailer_settings: {
					from_name: 'Lab',
					from_email: 'a@example.com',
					reply_to_name: '',
					reply_to_email: 'r@example.com',
					is_custom: 'yes',
				},
			},
		});
	});

	it('renames without a read', async () => {
		const { ctx, request } = context({ sequenceId: 5, updateFields: { title: 'New' } });
		const out = await updateSequenceBody.call(ctx, { url: '' });
		expect(request).not.toHaveBeenCalled();
		expect(out.body).toEqual({ title: 'New' });
	});
});

describe('sequence email fields', () => {
	it('sets the sending window, days, design, template and UTM values', () => {
		const out = applyEmailFields(
			{ settings: { timings: { delay: '1', delay_unit: 'days', is_anytime: 'yes' } } },
			{
				sendFrom: '9:00',
				sendUntil: '17:30',
				allowedDays: ['Mon', 'Fri'],
				design: 'plain',
				templateId: 7,
				utmStatus: true,
				utmSource: 'crm',
			},
		);
		expect(out.settings).toEqual({
			timings: {
				delay: '1',
				delay_unit: 'days',
				is_anytime: 'no',
				sending_time: ['09:00', '17:30'],
				selected_days_only: 'yes',
				allowed_days: ['Mon', 'Fri'],
			},
		});
		expect(out).toMatchObject({
			design_template: 'plain',
			template_id: 7,
			utm_status: 1,
			utm_source: 'crm',
		});
	});

	it('rejects a bad time or day', () => {
		expect(() => applyEmailFields({}, { sendFrom: '25:00' })).toThrow('Send From');
		expect(() => applyEmailFields({}, { allowedDays: 'Mon,Funday' })).toThrow('Funday');
	});

	it('Create or Update takes the new fields', async () => {
		const { ctx } = context(
			{
				sequenceId: 5,
				saveEmailId: 9,
				saveOptions: { allowedDays: 'Tue', visualDesign: '{"rows":[]}', design: 'visual_builder' },
			},
			[{ email: { id: 9, email_subject: 'Hi', settings: { timings: {} } } }],
		);
		const out = await saveEmailBody.call(ctx, { url: '' });
		const body = out.body as IDataObject;
		const email = body.email as IDataObject;
		expect(body.route_method).toBe('update');
		expect(email.design_template).toBe('visual_builder');
		expect(email._visual_builder_design).toEqual({ rows: [] });
		expect((email.settings as IDataObject).timings).toEqual({
			selected_days_only: 'yes',
			allowed_days: ['Tue'],
		});
		expect(email.id).toBeUndefined();
	});
});

describe('SMS and recurring campaign fields', () => {
	it('SMS campaign update sends next_step', async () => {
		const { ctx } = context(
			{ messageCampaignId: 2, messageCampaignUpdateFields: { nextStep: 3 } },
			[{ campaign: { title: 'T', message_content: 'M' } }],
		);
		const out = await updateCampaignBody.call(ctx, { url: '' });
		expect(out.body).toEqual({ title: 'T', message_content: 'M', next_step: 3 });
	});

	it('recurring email content sends UTM values', async () => {
		const { ctx } = context(
			{
				recurringCampaignId: 4,
				updateEmailContentOptions: { utmStatus: false, utmMedium: 'email' },
			},
			[{ campaign: { title: 'R', email_subject: 'S', email_body: 'B', settings: {} } }],
		);
		const out = await emailDataBody.call(ctx, { url: '' });
		const campaign = (out.body as IDataObject).campaign as IDataObject;
		expect(campaign).toMatchObject({ utm_status: 0, utm_medium: 'email', email_subject: 'S' });
	});
});
