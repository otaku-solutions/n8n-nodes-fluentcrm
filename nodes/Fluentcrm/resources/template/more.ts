import type {
	IDataObject,
	IExecuteSingleFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	addToBody,
	operationRouting,
	selectAllBody,
	selectAllFields,
} from '../../shared/routing';

/**
 * Template routes for the editor: every published template at once and the
 * global email style, and publishing templates in bulk. Routes: GET /templates/all,
 * POST /templates/set-global-style, POST /templates/do-bulk-action (change_template_status).
 */

const show = (operation: string[]) => ({ resource: ['template'], operation });

/** postReceive for Get All Published: one item per template (WP posts use `ID`). */
export async function publishedTemplateItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const templates = (items[0]?.json.templates as IDataObject[] | undefined) ?? [];
	return templates.map((t) => ({
		json: { id: t.ID, title: t.post_title, status: t.post_status, created_at: t.post_date },
	}));
}

/** preSend for Set Global Style: `{config: {...}}`; FluentCRM stores the object as given. */
export async function globalStyleBody(
	this: IExecuteSingleFunctions,
	requestOptions: IHttpRequestOptions,
): Promise<IHttpRequestOptions> {
	const raw = this.getNodeParameter('styleConfig', '{}');
	let config: unknown = raw;
	if (typeof raw === 'string') {
		try {
			config = JSON.parse(raw || '{}');
		} catch {
			throw new NodeOperationError(this.getNode(), "'Style' isn't valid JSON", {
				description: 'Give a JSON object, e.g. {"content_width": "700"}.',
			});
		}
	}
	return { ...requestOptions, body: { config } };
}

export const moreTemplateOperations: INodePropertyOptions[] = [
	{
		name: 'Get All Published',
		value: 'getAllPublished',
		action: 'Get all published templates',
		description: 'List every published email template at once, newest first',
		routing: operationRouting({
			method: 'GET',
			path: '/templates/all',
			postReceive: [publishedTemplateItems],
		}),
	},
	{
		name: 'Set Status',
		value: 'setStatus',
		action: 'Set template status',
		description: 'Publish several email templates or turn them back into drafts',
		routing: operationRouting({
			method: 'POST',
			path: '/templates/do-bulk-action',
			preSend: [
				addToBody({ action_name: 'change_template_status' }),
				selectAllBody({
					selection: 'statusTemplateSelection',
					ids: 'statusTemplateIds',
					label: 'Template IDs',
					key: 'template_ids',
					search: 'statusTemplateSearch',
					selectAll: 'true',
				}),
			],
		}),
	},
	{
		name: 'Set Global Style',
		value: 'setGlobalStyle',
		action: 'Set global email style',
		description:
			'Replace the email style settings that every template design starts from, such as content width and fonts',
		routing: operationRouting({
			method: 'POST',
			path: '/templates/set-global-style',
			preSend: [globalStyleBody],
		}),
	},
];

export const moreTemplateFields: INodeProperties[] = [
	...selectAllFields(show(['setStatus']), {
		selection: 'statusTemplateSelection',
		search: 'statusTemplateSearch',
		noun: 'templates',
		idsLabel: 'Template IDs',
	}),
	{
		displayName: 'Template IDs',
		name: 'statusTemplateIds',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 39, 40',
		description: 'IDs of the templates to change, separated by commas',
		displayOptions: { show: { ...show(['setStatus']), statusTemplateSelection: ['ids'] } },
	},
	{
		displayName: 'Status',
		name: 'templateStatus',
		type: 'options',
		required: true,
		default: 'publish',
		description: 'The status the templates get',
		options: [
			{ name: 'Draft', value: 'draft' },
			{ name: 'Published', value: 'publish' },
		],
		displayOptions: { show: show(['setStatus']) },
		routing: { send: { type: 'body', property: 'status' } },
	},
	{
		displayName: 'Style',
		name: 'styleConfig',
		type: 'json',
		required: true,
		default: '{\n  "content_width": "700"\n}',
		description:
			"Style settings as JSON, using the keys of a template's 'template_config' (e.g. content_width, headings_font_family, body_bg_color). This replaces the saved global style.",
		displayOptions: { show: show(['setGlobalStyle']) },
	},
];
