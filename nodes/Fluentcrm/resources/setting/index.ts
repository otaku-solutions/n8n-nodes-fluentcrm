import type {
	IDataObject,
	IExecuteSingleFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { attachResponseKeys, markSuccess, operationRouting } from '../../shared/routing';
import { moreSettingFields, moreSettingOperations } from './more';
import { proSettingFields, proSettingOperations } from './pro';

/**
 * Read-mostly site settings. Routes: GET /setting/double-optin,
 * GET /setting/compliance, GET /setting/cron_status, POST /setting/run_cron.
 */

const show = (operation: string[]) => ({ resource: ['setting'], operation });

/** postReceive for Get Cron Status: one item per scheduled job, plus the server facts on each. */
export async function cronItems(
	this: IExecuteSingleFunctions,
	items: INodeExecutionData[],
): Promise<INodeExecutionData[]> {
	const json = items[0]?.json ?? {};
	const events = Array.isArray(json.cron_events) ? (json.cron_events as IDataObject[]) : [];
	const server = (json.server as IDataObject | undefined) ?? {};
	return events.map((event) => ({
		json: { ...event, has_server_cron: server.has_server_cron ?? null },
	}));
}

export const settingOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['setting'] } },
	options: [
		{
			name: 'Get Compliance Settings',
			value: 'getCompliance',
			action: 'Get compliance settings',
			description: 'Read the privacy and tracking settings, such as open and click tracking',
			routing: operationRouting({
				method: 'GET',
				path: '/setting/compliance',
				rootProperty: 'settings',
			}),
		},
		{
			name: 'Get Cron Status',
			value: 'getCronStatus',
			action: 'Get cron status',
			description:
				"Check that FluentCRM's scheduled jobs (sending, automations) are running on time",
			routing: operationRouting({
				method: 'GET',
				path: '/setting/cron_status',
				postReceive: [cronItems],
			}),
		},
		{
			name: 'Get Double Opt-In Settings',
			value: 'getDoubleOptin',
			action: 'Get double opt in settings',
			description: 'Read the confirmation email and what happens after a contact confirms',
			routing: operationRouting({
				method: 'GET',
				path: '/setting/double-optin',
				rootProperty: 'settings',
				postReceive: [attachResponseKeys(['global_double_optin', 'settings_fields'])],
			}),
		},
		{
			name: 'Run Cron Job',
			value: 'runCron',
			action: 'Run cron job',
			description: "Run one of FluentCRM's scheduled jobs now",
			routing: operationRouting({
				method: 'POST',
				path: '/setting/run_cron',
				postReceive: [markSuccess],
			}),
		},
		...moreSettingOperations,
		...proSettingOperations,
	].sort((a, b) => a.name.localeCompare(b.name)),
	default: 'getCronStatus',
};

export const settingFields: INodeProperties[] = [
	{
		displayName: 'Options',
		name: 'doubleOptinOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['getDoubleOptin']) },
		options: [
			{
				displayName: 'Include Form Fields',
				name: 'settingsFields',
				type: 'boolean',
				default: false,
				description: 'Whether to add the settings form field definitions as settings_fields',
				routing: {
					send: { type: 'query', property: 'with', value: '={{ $value ? ["settings_fields"] : [] }}' },
				},
			},
			{
				displayName: 'List ID',
				name: 'listId',
				type: 'string',
				default: '',
				placeholder: 'e.g. 7',
				description:
					"Read this list's own double opt-in settings. FluentCRM falls back to the global settings when the list has none.",
				routing: { send: { type: 'query', property: 'list_id' } },
			},
		],
	},
	{
		displayName: 'Job',
		name: 'hook',
		type: 'options',
		options: [
			{
				name: 'Scheduled Automation Tasks (Hourly)',
				value: 'fluentcrm_scheduled_hourly_tasks',
			},
			{
				name: 'Scheduled Email Processing (Every 5 Minutes)',
				value: 'fluentcrm_scheduled_five_minute_tasks',
			},
			{
				name: 'Scheduled Email Sending Tasks (Every Minute)',
				value: 'fluentcrm_scheduled_every_minute_tasks',
			},
		],
		default: 'fluentcrm_scheduled_every_minute_tasks',
		description: "The job to run. 'Get Cron Status' lists the site's jobs.",
		displayOptions: { show: show(['runCron']) },
		routing: { send: { type: 'body', property: 'hook' } },
	},
	...moreSettingFields,
	...proSettingFields,
];
