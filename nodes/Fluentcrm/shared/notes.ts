import type { INodeProperties } from 'n8n-workflow';
import {
	deletedCount,
	getManyFields,
	idListBody,
	operationRouting,
	outputFields,
} from './routing';

/** Fields kept by 'Simplify' on Get Many (company notes share the contact notes table). */
export const NOTE_SIMPLE_FIELDS = [
	'id',
	'subscriber_id',
	'type',
	'title',
	'description',
	'created_by',
	'created_at',
	'updated_at',
];

/** Every note field. */
export const NOTE_FIELDS = [
	'id',
	'subscriber_id',
	'parent_id',
	'created_by',
	'status',
	'type',
	'is_private',
	'title',
	'description',
	'created_at',
	'updated_at',
	'added_by',
];

/**
 * Builds a notes resource. Contacts and companies keep notes with the same
 * shape, under `/subscribers/{contactId}/notes` and `/companies/{companyId}/notes`.
 * Template: other Fluent plugins with notes can reuse this as-is.
 */
export interface NoteResourceSpec {
	/** Resource value, e.g. `contactNote`. */
	resource: string;
	/** Owner in lower case, e.g. `contact`. */
	owner: string;
	/** Owner's collection path, e.g. `/subscribers`. */
	basePath: string;
	/** The owner's resource locator; its `name` is the path token. */
	locator: INodeProperties;
	/** Passed to OperationSpec.module for the owner's routes. */
	module?: string;
}

const noteTypeOptions = [
	{ name: 'Activity', value: 'activity' },
	{ name: 'Call', value: 'call' },
	{ name: 'Email', value: 'email' },
	{ name: 'Meeting', value: 'meeting' },
	{ name: 'Note', value: 'note' },
];

export function noteResource(spec: NoteResourceSpec): {
	operations: INodeProperties;
	fields: INodeProperties[];
} {
	const { owner, module: moduleName } = spec;
	const show = (operation: string[]) => ({ resource: [spec.resource], operation });
	const base = `${spec.basePath}/{${spec.locator.name}}/notes`;

	const operations: INodeProperties = {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [spec.resource] } },
		options: [
			{
				name: 'Bulk Delete',
				value: 'bulkDelete',
				action: `Bulk delete ${owner} notes`,
				description: `Permanently remove several of a ${owner}'s notes by ID`,
				routing: operationRouting({
					method: 'POST',
					path: `${base}/bulk-delete`,
					module: moduleName,
					preSend: [idListBody('noteIds', 'Note IDs', 'note_ids')],
					postReceive: [deletedCount('noteIds')],
				}),
			},
			{
				name: 'Create',
				value: 'create',
				action: `Create ${owner} note`,
				description: `Add a note to a ${owner}`,
				routing: operationRouting({ method: 'POST', path: base, module: moduleName, rootProperty: 'note' }),
			},
			{
				name: 'Delete',
				value: 'delete',
				action: `Delete ${owner} note`,
				description: `Permanently remove a note from a ${owner}`,
				routing: operationRouting({
					method: 'DELETE',
					path: `${base}/{noteId}`,
					module: moduleName,
					deleted: true,
				}),
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: `Get many ${owner} notes`,
				description: `List a ${owner}'s notes`,
				routing: operationRouting({
					method: 'GET',
					path: base,
					module: moduleName,
					rootProperty: 'notes.data',
					simplifyFields: NOTE_SIMPLE_FIELDS,
				}),
			},
			{
				name: 'Update',
				value: 'update',
				action: `Update ${owner} note`,
				description: `Change a ${owner}'s note`,
				routing: operationRouting({
					method: 'PUT',
					path: `${base}/{noteId}`,
					module: moduleName,
					rootProperty: 'note',
				}),
			},
		],
		default: 'create',
	};

	const fields: INodeProperties[] = [
		{
			...spec.locator,
			displayOptions: { show: show(['bulkDelete', 'create', 'delete', 'getAll', 'update']) },
		},
		{
			displayName: 'Note ID',
			name: 'noteId',
			type: 'string',
			required: true,
			default: '',
			placeholder: 'e.g. 12',
			description: "The note's ID, from the output of 'Create' or 'Get Many'",
			displayOptions: { show: show(['delete', 'update']) },
		},
		{
			displayName: 'Note IDs',
			name: 'noteIds',
			type: 'string',
			required: true,
			default: '',
			placeholder: 'e.g. 12, 15',
			description: 'IDs of the notes to delete, separated by commas',
			displayOptions: { show: show(['bulkDelete']) },
		},
		{
			displayName: 'Title',
			name: 'title',
			description: 'A short heading for the note',
			type: 'string',
			required: true,
			default: '',
			placeholder: 'e.g. Discovery call',
			displayOptions: { show: show(['create', 'update']) },
			routing: { send: { type: 'body', property: 'note.title' } },
		},
		{
			displayName: 'Description',
			name: 'description',
			description: 'The text of the note',
			type: 'string',
			typeOptions: { rows: 4 },
			required: true,
			default: '',
			placeholder: 'e.g. Wants a quote for the spring campaign',
			displayOptions: { show: show(['create', 'update']) },
			routing: { send: { type: 'body', property: 'note.description' } },
		},
		{
			displayName: 'Type',
			name: 'type',
			description: 'The kind of note, for example a call or a meeting',
			type: 'options',
			options: noteTypeOptions,
			required: true,
			default: 'note',
			displayOptions: { show: show(['create', 'update']) },
			routing: { send: { type: 'body', property: 'note.type' } },
		},
		{
			displayName: 'Additional Fields',
			name: 'additionalFields',
			type: 'collection',
			placeholder: 'Add Field',
			default: {},
			displayOptions: { show: show(['create', 'update']) },
			options: [
				{
					displayName: 'Created At',
					name: 'createdAt',
					type: 'dateTime',
					default: '',
					description: 'When the note happened. Defaults to now.',
					routing: {
						send: {
							type: 'body',
							property: 'note.created_at',
							value:
								'={{ $value ? DateTime.fromISO(String($value)).toFormat("yyyy-MM-dd HH:mm:ss") : "" }}',
						},
					},
				},
			],
		},
		...getManyFields(show(['getAll'])),
		{
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add Filter',
			default: {},
			displayOptions: { show: show(['getAll']) },
			options: [
				{
					displayName: 'Search',
					name: 'search',
					type: 'string',
					default: '',
					placeholder: 'e.g. call',
					description: 'Matches the note title',
					routing: { send: { type: 'query', property: 'search' } },
				},
			],
		},
		{
			displayName: 'Options',
			name: 'noteListOptions',
			type: 'collection',
			placeholder: 'Add Option',
			default: {},
			displayOptions: { show: show(['getAll']) },
			options: [
				{
					displayName: 'Always Include Note ID',
					name: 'includeId',
					type: 'number',
					default: 0,
					typeOptions: { minValue: 0 },
					description:
						'A note to return even when it is not on the current page or does not match the search',
					routing: { send: { type: 'query', property: 'include_id' } },
				},
			],
		},
		...outputFields(show(['getAll']), NOTE_FIELDS),
	];

	return { operations, fields };
}
