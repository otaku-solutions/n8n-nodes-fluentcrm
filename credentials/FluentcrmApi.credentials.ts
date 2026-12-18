import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { resolveRequest } from '../nodes/Fluentcrm/shared/connection';

export class FluentcrmApi implements ICredentialType {
	name = 'fluentcrmApi';

	displayName = 'FluentCRM API';

	icon: Icon = { light: 'file:../icons/fluentcrm.svg', dark: 'file:../icons/fluentcrm.dark.svg' };

	documentationUrl = 'https://github.com/otaku-solutions/n8n-nodes-fluentcrm#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				'Create an application password in WordPress under Users, Profile, Application Passwords. The site must use HTTPS.',
			name: 'setupNotice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'WordPress URL',
			name: 'url',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. https://example.com',
			description: 'The address of the WordPress site where FluentCRM is installed',
		},
		{
			displayName: 'Username',
			name: 'username',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. nathan',
			description: 'The WordPress username (the login name, not the email address)',
		},
		{
			displayName: 'Application Password',
			name: 'password',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'An application password for that user. On free FluentCRM the user must be an Administrator.',
		},
		{
			displayName: 'URL Style',
			name: 'urlStyle',
			type: 'options',
			options: [
				{
					name: 'Pretty Permalinks (/wp-json/)',
					value: 'pretty',
					description: 'Use for most sites',
				},
				{
					name: 'Plain Permalinks (?rest_route=)',
					value: 'plain',
					description: "Use when the site's permalinks are set to Plain, or /wp-json/ returns 404",
				},
			],
			default: 'pretty',
		},
		{
			displayName: 'Send PUT, PATCH and DELETE as POST',
			name: 'methodOverride',
			type: 'boolean',
			default: false,
			description:
				'Whether to send updates and deletes as POST with an X-HTTP-Method-Override header. Turn on if the host or a firewall blocks PUT or DELETE requests.',
		},
		{
			displayName: 'REST Namespace',
			name: 'namespace',
			type: 'string',
			default: 'fluent-crm',
			description:
				'Change only if the site defines FLUENTCRM_REST_NAMESPACE. Most sites keep the default.',
		},
		{
			displayName: 'Webhook Secret',
			name: 'webhookSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				"Only for the FluentCRM Trigger in webhook mode (FluentCRM Pro). When set, the trigger accepts a post only if it carries this value in an X-N8n-Webhook-Secret header. Add the same header in the automation's 'Send Data to External Server' step.",
		},
		{
			displayName:
				'If the test returns 401 with the right password, the server may be dropping the Authorization header. Add this line to the site\'s .htaccess: SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1',
			name: 'authorizationHeaderNotice',
			type: 'notice',
			default: '',
		},
	];

	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		return {
			...resolveRequest(credentials, requestOptions),
			auth: {
				username: String(credentials.username ?? ''),
				password: String(credentials.password ?? ''),
			},
		};
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.url}}',
			url: '/reports/ping',
			method: 'GET',
		},
	};
}
