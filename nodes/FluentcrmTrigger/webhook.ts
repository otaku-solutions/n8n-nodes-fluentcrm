import { timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';

/**
 * Webhook mode (FluentCRM Pro). FluentCRM has no API to subscribe to events, so
 * the user adds a 'Send Data to External Server' step (`http_send_data`) to an
 * automation and points it at this node's URL. There is nothing to register.
 */
export const DELIVERY_HEADER = 'X-N8n-Webhook-Secret';

export function sameSecret(received: unknown, expected: string): boolean {
	if (!expected || typeof received !== 'string') return false;
	const a = Buffer.from(received);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

export const webhookMethods = {
	default: {
		// The step lives in the user's own automation: nothing to check, add or remove.
		async checkExists(this: IHookFunctions): Promise<boolean> {
			return true;
		},
		async create(this: IHookFunctions): Promise<boolean> {
			return true;
		},
		async delete(this: IHookFunctions): Promise<boolean> {
			return true;
		},
	},
};

export async function webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
	const credentials = await this.getCredentials('fluentcrmApi');
	const expected = String(credentials.webhookSecret ?? '');
	if (expected) {
		const received = this.getHeaderData()[DELIVERY_HEADER.toLowerCase()];
		if (!sameSecret(received, expected)) {
			this.getResponseObject().status(401).json({ message: 'Missing or wrong webhook secret' });
			return { noWebhookResponse: true };
		}
	}

	// The step posts the contact as JSON or form data; n8n parses both into the body.
	const body = (this.getBodyData() ?? {}) as IDataObject;
	// Answer ourselves: FluentCRM saves the reply in the automation's step log, and n8n's
	// default reply for this response mode is the bare text 'firstEntryJson'.
	this.getResponseObject().status(200).json({ message: 'Workflow was started' });
	return { noWebhookResponse: true, workflowData: [this.helpers.returnJsonArray([body])] };
}
