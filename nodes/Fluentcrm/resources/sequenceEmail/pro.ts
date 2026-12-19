import type { IDataObject, IExecuteSingleFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { applyOrFail } from './fields';
import { buildResource, type BuiltOperation } from '../../shared/builder';
import { resolveIdParameter } from '../../shared/routing';
import { fluentApiRequest, getPath } from '../../shared/transport';

/**
 * Sequence email routes beyond the basics. Routes:
 * PATCH /sequences/{id}/email/{email_id}/delay,
 * POST /sequences/sequence-email-update-create (FluentCRM's POST route for
 * saving an email where PUT is blocked).
 */

const DELAY_UNITS = [
	{ name: 'Days', value: 'days' },
	{ name: 'Hours', value: 'hours' },
	{ name: 'Minutes', value: 'minutes' },
	{ name: 'Months', value: 'Months' },
	{ name: 'Weeks', value: 'weeks' },
];

/**
 * preSend for Create or Update: starts from the current email (or FluentCRM's
 * blank email when no ID is set), changes what the user set and saves it
 * through the POST route.
 */
export async function saveEmailBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const sequenceId = await resolveIdParameter.call(this, 'sequenceId');
	const mailId = Number(this.getNodeParameter('saveEmailId', 0) ?? 0);
	const response = await fluentApiRequest.call(
		this,
		'GET',
		`/sequences/${encodeURIComponent(sequenceId)}/email/${mailId > 0 ? mailId : 0}`,
		{ 'with[]': 'sequence' },
	);
	const found = getPath(response, 'email');
	const email: IDataObject = {
		...(found && typeof found === 'object' ? (found as IDataObject) : {}),
	};
	const subject = String(this.getNodeParameter('saveSubject', '') ?? '');
	const body = String(this.getNodeParameter('saveBody', '') ?? '');
	const options = this.getNodeParameter('saveOptions', {}) as IDataObject;
	const next = applyOrFail(this, email, {
		...options,
		subject,
		body,
	});
	delete next.id;
	const result: IDataObject = {
		route_method: mailId > 0 ? 'update' : 'create',
		sequence_id: Number(sequenceId),
		email: next,
	};
	if (mailId > 0) result.mail_id = mailId;
	return { ...requestOptions, body: result };
}

const ops: BuiltOperation[] = [
	{
		value: 'updateDelay',
		name: 'Update Wait Time',
		action: 'Update sequence email wait time',
		description:
			'Change how long after the previous email this one is sent. Emails already queued keep their time.',
		method: 'PATCH',
		path: '/sequences/{sequenceId}/email/{sequenceEmailId}/delay',
		pro: true,
		rootProperty: 'email',
		fields: [
			{
				displayName: 'Wait',
				name: 'waitDelay',
				type: 'number',
				key: 'delay',
				default: 1,
				description: 'How many units to wait',
			},
			{
				displayName: 'Unit',
				name: 'waitDelayUnit',
				type: 'options',
				key: 'delay_unit',
				default: 'days',
				options: DELAY_UNITS,
				description: 'The unit of the wait',
			},
		],
	},
	{
		value: 'save',
		name: 'Create or Update',
		action: 'Create or update sequence email',
		description:
			"Add an email to a sequence, or change one when 'Email ID' is set, through FluentCRM's POST route. Fields left empty keep their value.",
		method: 'POST',
		path: '/sequences/sequence-email-update-create',
		pro: true,
		rootProperty: 'email',
		preSend: [saveEmailBody],
		fields: [
			{
				displayName: 'Email ID',
				name: 'saveEmailId',
				type: 'number',
				in: 'none',
				default: 0,
				description: 'The sequence email to change. 0 adds a new email.',
			},
			{
				displayName: 'Subject',
				name: 'saveSubject',
				type: 'string',
				in: 'none',
				default: '',
				description: 'The email subject line. Needed for a new email. Smart codes work.',
			},
			{
				displayName: 'Body',
				name: 'saveBody',
				type: 'string',
				in: 'none',
				rows: 6,
				default: '',
				description: 'The email body as HTML. Needed for a new email.',
			},
		],
		options: [
			{
				displayName: 'Allowed Days',
				name: 'allowedDays',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. Mon,Wed,Fri',
				description:
					'Send only on these days, comma-separated: Mon, Tue, Wed, Thu, Fri, Sat, Sun. Empty sends on any day.',
			},
			{
				displayName: 'Design',
				name: 'design',
				type: 'options',
				in: 'none',
				default: 'simple',
				options: [
					{ name: 'Classic', value: 'classic' },
					{ name: 'Plain', value: 'plain' },
					{ name: 'Raw HTML', value: 'raw_html' },
					{ name: 'Simple', value: 'simple' },
					{ name: 'Visual Builder', value: 'visual_builder' },
				],
				description: 'The email layout FluentCRM wraps the body in',
			},
			{
				displayName: 'Preheader',
				name: 'preheader',
				type: 'string',
				in: 'none',
				default: '',
				description: 'The preview text shown after the subject',
			},
			{
				displayName: 'Wait',
				name: 'delay',
				type: 'number',
				in: 'none',
				default: 1,
				description: 'How many units after the previous email to send it',
			},
			{
				displayName: 'Wait Unit',
				name: 'delayUnit',
				type: 'options',
				in: 'none',
				default: 'days',
				options: DELAY_UNITS,
				description: 'The unit of the wait',
			},
			{
				displayName: 'Send From',
				name: 'sendFrom',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. 09:00',
				description:
					"Start of the time window to send in, HH:MM in the site's time zone. Empty both to send at any time.",
			},
			{
				displayName: 'Send Until',
				name: 'sendUntil',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. 17:00',
				description: "End of the time window to send in, HH:MM in the site's time zone",
			},
			{
				displayName: 'Template ID',
				name: 'templateId',
				type: 'number',
				in: 'none',
				default: 0,
				description: 'ID of the email template the email is based on',
			},
			{
				displayName: 'UTM Campaign',
				name: 'utmCampaign',
				type: 'string',
				in: 'none',
				default: '',
				placeholder: 'e.g. onboarding',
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
				placeholder: 'e.g. welcome',
				description: 'The utm_term value added to links',
			},
			{
				displayName: 'Visual Builder Design',
				name: 'visualDesign',
				type: 'json',
				in: 'none',
				default: '{}',
				description: "The visual builder's design JSON, used when 'Design' is Visual Builder",
			},
		],
	},
];

const built = buildResource('sequenceEmail', ops);
export const proSequenceEmailOperations = built.operations;
export const proSequenceEmailFields = built.fields;
/** Operations that take the shared 'Email Sequence' picker. */
export const proSequenceEmailSequenceOperations = ['updateDelay', 'save'];
/** Operations that take the shared 'Sequence Email' picker. */
export const proSequenceEmailEmailOperations = ['updateDelay'];
