/**
 * English dictionary (secondary language, and canonical key schema).
 *
 * Keys are flat and dotted. Technical contract values (event enums, UUIDs,
 * timestamps, JSON keys, ordering tokens) are never translated.
 */
export const en = {
  'brand.name': 'Admin Audit Logging',
  'document.title': 'Admin Audit Logging',

  'common.signOut': 'Sign out',
  'common.tryAgain': 'Try again',
  'common.clearFilters': 'Clear filters',
  'common.cancelRequest': 'Cancel request',
  'common.notRecorded': 'Not recorded',
  'common.explicitlyNull': 'Explicitly null',
  'common.unexpectedValue': 'Unexpected value',
  'common.notDetermined': 'Not determined',
  'common.masked': 'masked',
  'common.any': 'Any',
  'common.loading': 'Loading…',
  'common.copy': 'Copy {label}',
  'common.copied': '{label} copied',
  'common.readOnlyLedger': 'Read-only ledger',
  'common.readOnlyDetail': 'Immutable records · no edits or exports',
  'common.menuOpen': 'Open navigation menu',
  'common.menuClose': 'Close navigation menu',

  'nav.primary': 'Primary',
  'nav.events': 'Audit Events',
  'nav.batches': 'Batches',
  'nav.skipToContent': 'Skip to content',

  'header.subtitle': 'Read-only audit console',
  'header.devAuthDisabled': 'Dev auth disabled',
  'header.devAuthTitle':
    'Development mode: Keycloak authentication is disabled. Not for production use.',

  'theme.toLight': 'Switch to light theme',
  'theme.toDark': 'Switch to dark theme',

  'language.label': 'Language',
  'language.fa': 'فارسی',
  'language.en': 'English',

  'datePicker.open': 'Open calendar for {label}',
  'datePicker.dialogLabel': '{label} calendar',
  'datePicker.calendarJalali': 'Jalali',
  'datePicker.calendarGregorian': 'Gregorian',
  'datePicker.prevMonth': 'Previous month',
  'datePicker.nextMonth': 'Next month',
  'datePicker.month': 'Month',
  'datePicker.year': 'Year',
  'datePicker.today': 'Today',
  'datePicker.hour': 'Hour',
  'datePicker.minute': 'Minute',
  'datePicker.utcPreview': 'Resolved UTC:',
  'datePicker.dstNonexistent':
    'Local time falls in a daylight-saving gap.',
  'datePicker.clear': 'Clear',
  'datePicker.done': 'Done',
  'datePicker.placeholderFa': '۱۴۰۵/۰۹/۲۳ ۱۴:۳۰',
  'datePicker.placeholderEn': 'YYYY-MM-DDTHH:mm',

  'signIn.title': 'Sign in',
  'signIn.description':
    'Use your organization account to access the read-only audit console.',
  'signIn.devDescription':
    'Development mode: Keycloak authentication is disabled. Continue as a synthetic development user.',
  'signIn.bypassNote':
    'Development-only bypass. This is not production authentication and must not be used outside local development.',
  'signIn.submit': 'Sign in with Keycloak',
  'signIn.devSubmit': 'Continue as development user',
  'signIn.securityNote': 'OIDC PKCE S256 · Read-only access',
  'signIn.notice.callbackRejected':
    'Sign-in could not be verified: this sign-in request is missing, already used or expired. Start a new sign-in below.',
  'signIn.notice.callbackFailed':
    'Sign-in did not complete. Start a new sign-in below.',
  'signIn.notice.sessionExpired':
    'Your session has ended. Sign in again to continue.',
  'signIn.notice.silentCheckTimeout':
    'The identity provider did not answer the background sign-in check. Use the button below to sign in explicitly.',
  'signIn.notice.logoutStateRejected':
    'Sign-out completed, but the return could not be verified. Sign in again to continue.',
  'signIn.notice.storageUnavailable':
    'This browser cannot store the short-lived sign-in transaction. Allow site data for this origin and try again.',
  'signIn.notice.signedOut': 'You have been signed out.',
  'signIn.error.initialization':
    'Authentication could not be completed. Check the identity provider and try signing in again.',
  'signIn.error.timeout':
    'The identity provider did not respond in time. Try signing in again.',
  'signIn.error.callback':
    'Sign-in could not be completed. Start a new sign-in from this screen.',
  'signIn.error.session':
    'Your session has ended. Sign in again to continue.',
  'signIn.error.logout':
    'Sign-out could not be completed at the identity provider. Your local session has been cleared.',
  'signIn.error.storage':
    'This browser cannot store the short-lived sign-in transaction. Sign-in cannot continue.',

  'authGate.callback': 'Completing sign-in…',
  'authGate.connecting': 'Connecting to identity provider…',
  'authGate.errorTitle': 'Authentication unavailable',
  'authGate.errorFallback':
    'The identity provider could not be reached. Sign in again.',

  'state.errorTitle': 'Something went wrong',
  'state.unauthorizedTitle': 'Access denied',
  'state.unauthorizedDescription':
    'You are signed in, but your account does not have the audit-read permission required to view this resource. Contact an administrator if you believe you should have access.',
  'state.authDevTitle': 'Development bypass has no bearer token',
  'state.authDevDescription':
    'Keycloak authentication is disabled for this development build, so no access token can be sent to the audit API. The API remains authoritative; this is not production authentication. Disable the development bypass and sign in, or use a development API that accepts no bearer token.',
  'state.sessionTitle': 'Sign in again',
  'state.sessionMessage':
    'Your audit session has ended. Sign in again to continue.',

  'rateLimit.title': 'Too many audit requests',
  'rateLimit.waitUnknown':
    'The audit API is rate limiting this browser. Wait a moment, then retry.',
  'rateLimit.waitSeconds':
    'The audit API asked this browser to wait. You can retry in {seconds} seconds.',
  'rateLimit.elapsed':
    'The requested retry window has elapsed. You can retry now.',

  'events.title': 'Audit Events',
  'events.description':
    'Read-only audit event explorer. Filters and page size are shareable.',
  'events.invalidQueryTitle': 'Invalid audit query',
  'events.loading': 'Loading audit events…',
  'events.timeoutTitle': 'The audit request timed out',
  'events.timeoutMessage':
    'The audit API did not answer within 15 seconds. No data was displayed from a stale response.',
  'events.cancelledTitle': 'Audit request cancelled',
  'events.cancelledMessage':
    'The request was cancelled before the audit API answered.',
  'events.badRequestTitle': 'The audit query was rejected',
  'events.badRequestMessage':
    '{message} Restart from the first page to continue.',
  'events.errorTitle': 'Could not load audit events',
  'events.errorUnexpected':
    'Unexpected error while loading audit events.',
  'events.emptyFilteredTitle': 'No events matched',
  'events.emptyFilteredDescription':
    'No stored events match the active filters.',
  'events.emptyTitle': 'No audit events yet',
  'events.emptyDescription':
    'Once producers publish events and ingestion stores them, they will appear here.',
  'events.pagination': 'Audit event pagination',
  'events.firstPage': 'First page',
  'events.nextPage': 'Next page',

  'filters.formLabel': 'Audit event filters',
  'filters.open': 'Filters',
  'filters.panelLabel': 'Event filters panel',
  'filters.timeRanges': 'Time ranges',
  'filters.presetsLabel': 'Quick time range',
  'filters.preset.15m': 'Last 15m',
  'filters.preset.1h': 'Last 1h',
  'filters.preset.24h': 'Last 24h',
  'filters.preset.7d': 'Last 7d',
  'filters.preset.today': 'Today',
  'filters.advanced': 'Advanced filters',
  'filters.localTimeHint': 'Local time; sent as RFC 3339 UTC',
  'filters.ordering': 'Ordering',
  'filters.order.occurredDesc': 'Newest occurred (occurredAt.desc)',
  'filters.order.receivedAsc': 'Oldest received (receivedAt.asc)',
  'filters.pageSize': 'Page size',
  'filters.apply': 'Apply filters',
  'filters.clear': 'Clear filters',
  'filters.receivedAscNote':
    'Newest events appear after the ingestion visibility lag; this ordering is not real-time.',
  'filters.shareNote':
    'Filters and page size are shareable in the URL. The opaque pagination cursor stays in this browser history entry, never in the URL.',
  'filters.field.from': 'Occurred from',
  'filters.field.to': 'Occurred to',
  'filters.field.receivedFrom': 'Received from',
  'filters.field.receivedTo': 'Received to',
  'filters.field.category': 'Category',
  'filters.field.action': 'Action',
  'filters.field.outcome': 'Outcome',
  'filters.field.producerId': 'Producer',
  'filters.field.sourceProduct': 'Source product',
  'filters.field.sourceEnvironment': 'Source environment',
  'filters.field.actorType': 'Actor type',
  'filters.field.actorId': 'Actor ID',
  'filters.field.entityType': 'Entity type',
  'filters.field.entityId': 'Entity ID',
  'filters.field.batchId': 'Batch ID',
  'filters.field.requestId': 'Request ID',
  'filters.field.correlationId': 'Correlation ID',
  'filters.placeholder.producerId': 'admin-console-dev',
  'filters.placeholder.sourceProduct': 'admin-console',
  'filters.placeholder.actorId': 'Canonical actor ID',
  'filters.placeholder.entityType': 'user',
  'filters.placeholder.entityId': 'Entity identifier',
  'filters.placeholder.batchId': '00000000-0000-4000-8000-000000000000',
  'filters.placeholder.requestId': 'Request correlation reference',
  'filters.placeholder.correlationId': 'Correlation reference',
  'filters.error.dstNonexistent':
    'This local time does not exist because of the daylight-saving transition.',
  'filters.error.invalidLocalDateTime':
    'Enter a valid local date and time.',
  'filters.error.limit':
    'Page size must be an integer between 1 and 200.',

  'activeFilters.label': 'Active event query',
  'activeFilters.title': 'Active query',
  'activeFilters.none': 'No filters',
  'activeFilters.remove': 'Remove {label} filter',
  'activeFilters.clearAll': 'Clear all filters',
  'activeFilters.showingPrefix': 'Showing',
  'activeFilters.eventSingular': 'event',
  'activeFilters.eventPlural': 'events',
  'activeFilters.order': 'Order',
  'activeFilters.pageSize': 'Page size',
  'activeFilters.more': 'More results available',
  'activeFilters.last': 'Last page',

  'table.caption':
    'Stored audit events. Selecting an event opens its read-only detail. Actor identifiers are never displayed in this list.',
  'table.occurred': 'Occurred',
  'table.category': 'Category',
  'table.action': 'Action',
  'table.outcome': 'Outcome',
  'table.actorType': 'Actor type',
  'table.actorId': 'Actor ID',
  'table.entity': 'Entity',
  'table.source': 'Source',
  'table.eventId': 'Event ID',

  'detail.title': 'Event detail',
  'detail.description':
    'Stored event envelope and canonical payload. Read-only.',
  'detail.back': '← Back to events',
  'detail.invalidTitle': 'Invalid event identifier',
  'detail.invalidDescription':
    'The event identifier in this URL is not a canonical UUID, so no request was sent to the audit API.',
  'detail.loading': 'Loading event…',
  'detail.notFoundTitle': 'Event not found',
  'detail.notFoundDescription':
    'This event is not in hot storage, or the identifier is unknown.',
  'detail.malformedTitle': 'Unexpected event response',
  'detail.malformedMessage':
    'The audit API returned a response that is not a stored event. No event data was displayed.',
  'detail.errorTitle': 'Could not load the event',
  'detail.unexpectedError':
    'Unexpected error while loading the event.',
  'detail.summary.title': 'Event summary',
  'detail.field.occurredAt': 'Occurred at',
  'detail.envelope.title': 'Stored envelope',
  'detail.envelope.description':
    'Server envelope fields, separate from the event payload.',
  'detail.field.publicEventId': 'Public event ID',
  'detail.field.receivedAt': 'Received at',
  'detail.field.producer': 'Producer',
  'detail.field.redaction': 'Redaction',
  'detail.redaction.applied': 'Redaction applied',
  'detail.redaction.none': 'No redaction applied',
  'detail.redaction.appliedNote':
    'Sensitive payload values were masked before storage. Original values are not retained.',
  'detail.redaction.noneNote':
    'Payload values were not masked; this is service-processed data, not a claim of full secrecy.',
  'detail.redactedPaths': 'Redacted paths',
  'detail.redactedNoneApplied': 'No redacted paths were returned.',
  'detail.redactedNone': 'No values were masked in this event.',
  'detail.classification.title': 'Classification',
  'detail.classification.description':
    'Canonical event classification, before the structured payload.',
  'detail.field.schemaVersion': 'Schema version',
  'detail.field.sourceProduct': 'Source product',
  'detail.field.sourceEnvironment': 'Source environment',
  'detail.field.category': 'Category',
  'detail.field.action': 'Action',
  'detail.field.outcome': 'Outcome',
  'detail.actor.title': 'Actor',
  'detail.actor.absent': 'The actor was not recorded for this event.',
  'detail.actor.null': 'The actor is explicitly null for this event.',
  'detail.actor.unexpected': 'The actor has an unexpected shape.',
  'detail.field.actorType': 'Actor type',
  'detail.field.actorId': 'Actor ID',
  'detail.field.actorIdentifier': 'Actor identifier',
  'detail.field.displayName': 'Display name',
  'detail.entity.title': 'Entity',
  'detail.entity.absent': 'The entity was not recorded for this event.',
  'detail.entity.null': 'The entity is explicitly null for this event.',
  'detail.entity.unexpected': 'The entity has an unexpected shape.',
  'detail.field.entityType': 'Entity type',
  'detail.field.entityId': 'Entity ID',
  'detail.field.entityLabel': 'Entity label',
  'detail.change.title': 'Change',
  'detail.change.description':
    'Structured before/after/attempted snapshots. Nested values are read-only.',
  'detail.change.absent': 'No change was recorded for this event.',
  'detail.change.null': 'The change is explicitly null for this event.',
  'detail.change.unexpected': 'The change has an unexpected shape.',
  'detail.change.empty':
    'A change object was returned without before, after or attempted values.',
  'detail.change.before': 'Before',
  'detail.change.after': 'After',
  'detail.change.attempted': 'Attempted',
  'detail.error.title': 'Error',
  'detail.error.absent': 'The error was not recorded for this event.',
  'detail.error.null': 'The error is explicitly null for this event.',
  'detail.error.unexpected': 'The error has an unexpected shape.',
  'detail.error.code': 'Error code',
  'detail.error.message': 'Error message',
  'detail.error.noMessage': 'No message provided',
  'detail.context.title': 'Context',
  'detail.context.description':
    'Safe JSON view; values are escaped and never executed.',
  'detail.context.absent': 'The context was not recorded for this event.',
  'detail.context.null': 'The context is explicitly null for this event.',
  'detail.metadata.title': 'Metadata',
  'detail.metadata.description':
    'Safe JSON view; values are escaped and never executed.',
  'json.array': 'Array',
  'json.object': 'Object',
  'json.itemSingular': 'item',
  'json.itemPlural': 'items',
  'json.fieldSingular': 'field',
  'json.fieldPlural': 'fields',
  'json.unavailable': 'Value can no longer be displayed.',
  'json.expandAll': 'Expand all',
  'json.collapseAll': 'Collapse all',
  'json.copy': 'Copy JSON',
  'detail.metadata.absent': 'The metadata was not recorded for this event.',
  'detail.metadata.null': 'The metadata is explicitly null for this event.',
  'detail.batch.title': 'Batch',
  'detail.batch.none': 'This event is not part of a batch.',
  'detail.batch.unexpected':
    'The batch reference has an unexpected shape.',
  'detail.field.batchId': 'Batch ID',
  'detail.field.batchSequence': 'Batch sequence',
  'detail.field.batchTotal': 'Batch total',
  'detail.batch.open': 'Open the derived batch result',
  'detail.batch.noLink':
    'No usable batch reference was returned, so no batch link is offered.',

  'batches.title': 'Batch result',
  'batches.description':
    'Read-only derived batch outcome from stored events and attributed rejections.',
  'batches.formLabel': 'Batch lookup',
  'batches.producerLabel': 'Producer ID',
  'batches.batchLabel': 'Batch ID',
  'batches.producerRequired': 'Enter the producer identifier.',
  'batches.producerInvalid':
    'The producer identifier must be 1–64 lowercase letters, digits or dashes and start with a letter or digit.',
  'batches.batchRequired': 'Enter the batch UUID.',
  'batches.batchInvalid':
    'The batch identifier must be a canonical lowercase UUID.',
  'batches.submit': 'Look up batch',
  'batches.shareNote':
    'The lookup is shareable: both identifiers are encoded in the URL. Batch results are derived at request time; there is no batch list.',
  'batches.emptyTitle': 'Look up a batch',
  'batches.emptyDescription':
    'Enter the trusted producer identifier and the canonical batch UUID to see the derived result. There is no batch list.',
  'batches.invalidTitle': 'Invalid batch lookup',
  'batches.invalidMessage':
    'The producer or batch identifier in this URL is not canonical, so no request was sent to the audit API. Correct the values above and look up the batch again.',
  'batches.loading': 'Loading batch result…',
  'batches.notFoundTitle': 'Batch not found',
  'batches.notFoundDescription':
    'No stored items or attributed rejections were found for this producer and batch. Correct the identifiers above and try again.',
  'batches.malformedTitle': 'Unexpected batch response',
  'batches.malformedMessage':
    'The audit API returned a response that is not a batch result. No batch data was displayed.',
  'batches.errorTitle': 'Could not load the batch result',
  'batches.unexpectedError':
    'Unexpected error while loading the batch result.',

  'batch.identity.title': 'Batch identity',
  'batch.identity.description':
    'Derived from stored events and attributed ingestion rejections.',
  'batch.status.IN_PROGRESS.description':
    'Items are still being observed; this batch has not completed and no success is implied.',
  'batch.status.INCOMPLETE.description':
    'The staleness window elapsed with missing items; this batch is not complete or successful.',
  'batch.status.COMPLETE.description':
    'The declared items were observed; the overall outcome below is final.',
  'batch.status.INTEGRITY_ERROR.description':
    'A consistency issue prevents a normal result. The normal outcome is suppressed by integrity issues, not merely pending.',
  'batch.status.unknown':
    'This status is not recognized by this console version; no completion, success or failure is inferred.',
  'batch.outcome.title': 'Overall outcome',
  'batch.outcome.integritySuppressed':
    'The normal overall outcome is suppressed by the integrity issues below; it is not pending and must not be read as success.',
  'batch.outcome.notDefined':
    'An overall outcome is not defined for a batch that is still in progress or incomplete.',
  'batch.outcome.unrecognized':
    'An overall outcome is not shown for an unrecognized status.',
  'batch.outcome.missing':
    'The API did not return an overall outcome for this complete batch.',
  'batch.outcome.unexpected':
    'The returned overall outcome has an unexpected shape.',
  'batch.outcome.label': 'Overall outcome',
  'batch.counts.title': 'Counts',
  'batch.counts.description':
    'Only the declared total and missing count may be null. No total is invented.',
  'batch.partitionLabel': 'Batch item partition',
  'batch.count.declaredTotal': 'Declared total',
  'batch.count.observedCount': 'Observed count',
  'batch.count.succeededCount': 'Succeeded count',
  'batch.count.failedCount': 'Failed count',
  'batch.count.missingCount': 'Missing count',
  'batch.integrity.title': 'Integrity issues',
  'batch.integrity.description':
    'Every returned issue is shown in API order; rejection payloads and hashes are never displayed.',
  'batch.integrity.none': 'No integrity issue was reported.',
  'batch.integrity.unrecognized': 'Unrecognized integrity issue',
  'batch.integrity.unrecognizedCode': '{code} (unrecognized)',
  'batch.integrity.count': 'Count:',
  'batch.timestamps.title': 'Timestamps',
  'batch.timestamps.description':
    'First and last occurred/received bounds from the stored items.',
  'batch.timestamps.firstOccurredAt': 'First occurred at',
  'batch.timestamps.lastOccurredAt': 'Last occurred at',
  'batch.timestamps.firstReceivedAt': 'First received at',
  'batch.timestamps.lastReceivedAt': 'Last received at',
  'batch.warnings.title':
    'Returned data is inconsistent with the contract',
  'batch.warnings.note':
    'Values are displayed as returned; the console does not recompute them.',
  'batch.warning.countsShape':
    'Observed, succeeded and failed counts are not all non-null integers.',
  'batch.warning.countsSum':
    'The returned succeeded + failed counts do not equal the observed count.',
  'batch.warning.nonFinalDeclared':
    'A non-final batch must return a declared total.',
  'batch.warning.nonFinalMissing':
    'A non-final batch must return a missing count of at least one.',
  'batch.warning.nonFinalOutcome':
    'An overall outcome was returned before completion.',
  'batch.warning.issuesWithoutStatus':
    'Integrity issues were returned without an INTEGRITY_ERROR status.',
  'batch.warning.completeDeclared':
    'A complete batch must return a declared total.',
  'batch.warning.completeMissing':
    'A complete batch must return a missing count of zero.',
  'batch.warning.completeOutcome':
    'A complete batch must return an overall outcome.',
  'batch.warning.integrityOutcome':
    'An integrity-error batch must not return a normal overall outcome.',
  'batch.warning.integrityIssues':
    'An integrity-error batch must return at least one integrity issue.',

  'notFound.title': 'Not found',
  'notFound.description': 'The requested page does not exist.',
  'notFound.emptyTitle': 'Nothing here',
  'notFound.emptyDescription':
    'The page you were looking for is not part of the console.',
  'notFound.link': 'Go to audit events',
} as const;

export type Dictionary = typeof en;
export type TranslationKey = keyof Dictionary;
