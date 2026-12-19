import type { IDataObject, IExecuteSingleFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { jsonValue } from '../../shared/routing';

function itemIndexOf(context: IExecuteSingleFunctions): number {
	try {
		return context.getItemIndex();
	} catch {
		return 0;
	}
}

/** n8n field → FluentCRM UTM key. */
export const UTM_KEYS: Record<string, string> = {
	utmSource: 'utm_source',
	utmMedium: 'utm_medium',
	utmCampaign: 'utm_campaign',
	utmTerm: 'utm_term',
	utmContent: 'utm_content',
};

/** UTM fields, shared by sequence and recurring campaign emails. */
export const utmFieldOptions: INodeProperties[] = [
	{
		displayName: 'UTM Campaign',
		name: 'utmCampaign',
		type: 'string',
		default: '',
		placeholder: 'e.g. onboarding',
		description: 'The utm_campaign value added to links',
	},
	{
		displayName: 'UTM Content',
		name: 'utmContent',
		type: 'string',
		default: '',
		placeholder: 'e.g. header-link',
		description: 'The utm_content value added to links',
	},
	{
		displayName: 'UTM Medium',
		name: 'utmMedium',
		type: 'string',
		default: '',
		placeholder: 'e.g. email',
		description: 'The utm_medium value added to links',
	},
	{
		displayName: 'UTM Source',
		name: 'utmSource',
		type: 'string',
		default: '',
		placeholder: 'e.g. fluentcrm',
		description: 'The utm_source value added to links',
	},
	{
		displayName: 'UTM Tags On',
		name: 'utmStatus',
		type: 'boolean',
		default: true,
		description: 'Whether FluentCRM adds the UTM values to the links in the email',
	},
	{
		displayName: 'UTM Term',
		name: 'utmTerm',
		type: 'string',
		default: '',
		placeholder: 'e.g. welcome',
		description: 'The utm_term value added to links',
	},
];

/** Puts the UTM fields onto a record: `utm_status` 1/0 and the `utm_*` values. */
export function applyUtmFields(record: IDataObject, fields: IDataObject): IDataObject {
	const next: IDataObject = { ...record };
	if (fields.utmStatus !== undefined) next.utm_status = fields.utmStatus ? 1 : 0;
	for (const [field, key] of Object.entries(UTM_KEYS)) {
		if (fields[field] !== undefined) next[key] = fields[field];
	}
	return next;
}

export const DAYS = [
	{ name: 'Monday', value: 'Mon' },
	{ name: 'Tuesday', value: 'Tue' },
	{ name: 'Wednesday', value: 'Wed' },
	{ name: 'Thursday', value: 'Thu' },
	{ name: 'Friday', value: 'Fri' },
	{ name: 'Saturday', value: 'Sat' },
	{ name: 'Sunday', value: 'Sun' },
];

const timeOfDay = (value: unknown, label: string): string => {
	const text = String(value ?? '').trim();
	if (text === '') return '';
	const match = text.match(/^(\d{1,2}):(\d{2})$/);
	if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
		throw new Error(`'${label}' is not a time of day, e.g. 09:30`);
	}
	return `${match[1].padStart(2, '0')}:${match[2]}`;
};

/** Puts the user's fields onto an email record, the shape FluentCRM's editor saves. */
export function applyEmailFields(email: IDataObject, fields: IDataObject): IDataObject {
	let next: IDataObject = { ...email };
	if (fields.subject !== undefined && fields.subject !== '') {
		next.email_subject = fields.subject;
		next.title = fields.subject;
	}
	if (fields.body !== undefined && fields.body !== '') next.email_body = fields.body;
	if (fields.preheader !== undefined) next.email_pre_header = fields.preheader;
	if (fields.delay !== undefined || fields.delayUnit !== undefined) {
		const settings = { ...((next.settings as IDataObject) ?? {}) };
		const timings = { ...((settings.timings as IDataObject) ?? {}) };
		if (fields.delay !== undefined) timings.delay = String(fields.delay);
		if (fields.delayUnit !== undefined) timings.delay_unit = fields.delayUnit;
		settings.timings = timings;
		next.settings = settings;
	}
	const windowSet = fields.sendFrom !== undefined || fields.sendUntil !== undefined;
	if (windowSet || fields.allowedDays !== undefined) {
		const settings = { ...((next.settings as IDataObject) ?? {}) };
		const timings = { ...((settings.timings as IDataObject) ?? {}) };
		if (windowSet) {
			const from = timeOfDay(fields.sendFrom, 'Send From');
			const until = timeOfDay(fields.sendUntil, 'Send Until');
			timings.sending_time = from || until ? [from, until] : ['', ''];
			timings.is_anytime = from || until ? 'no' : 'yes';
		}
		if (fields.allowedDays !== undefined) {
			const days = (
				Array.isArray(fields.allowedDays)
					? fields.allowedDays.map(String)
					: String(fields.allowedDays ?? '').split(',')
			)
				.map((day) => day.trim())
				.filter((day) => day !== '');
			const bad = days.find((day) => !DAYS.some((option) => option.value === day));
			if (bad !== undefined) {
				throw new Error(`'Allowed Days' has '${bad}'. Use Mon, Tue, Wed, Thu, Fri, Sat or Sun.`);
			}
			timings.selected_days_only = days.length > 0 ? 'yes' : 'no';
			timings.allowed_days = days;
		}
		settings.timings = timings;
		next.settings = settings;
	}
	if (fields.design !== undefined && fields.design !== '') next.design_template = fields.design;
	if (fields.templateId !== undefined) next.template_id = Number(fields.templateId) || 0;
	if (fields.visualDesign !== undefined) {
		next._visual_builder_design = fields.visualDesign as IDataObject;
	}
	next = applyUtmFields(next, fields);
	if (!next.design_template) next.design_template = 'simple';
	return next;
}

/** Parses the JSON fields of the email field collections; throws a NodeOperationError. */
function emailFieldValues(context: IExecuteSingleFunctions, fields: IDataObject): IDataObject {
	if (fields.visualDesign === undefined) return fields;
	return {
		...fields,
		visualDesign: jsonValue(context, fields.visualDesign, 'Visual Builder Design') as IDataObject,
	};
}

export function applyOrFail(
	context: IExecuteSingleFunctions,
	email: IDataObject,
	fields: IDataObject,
): IDataObject {
	const values = emailFieldValues(context, fields);
	try {
		return applyEmailFields(email, values);
	} catch (error) {
		throw new NodeOperationError(context.getNode(), (error as Error).message, {
			itemIndex: itemIndexOf(context),
		});
	}
}

