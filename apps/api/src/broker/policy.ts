import type { PolicyOperatorConfig } from './policy-config.js';

export const DELAYED_RETRY_KEYS = [
  'delayed-retry-type',
  'delayed-retry-min',
  'delayed-retry-max',
] as const;

type DelayedRetryKey = (typeof DELAYED_RETRY_KEYS)[number];

/**
 * Policy keys that could change the queue's documented safety properties. If a
 * policy definition carries one, it must agree exactly with the queue's
 * declared arguments; otherwise planning or verification stops.
 */
const SAFETY_KEY_MAP: Readonly<Record<string, string>> = {
  'delivery-limit': 'x-delivery-limit',
  'max-length': 'x-max-length',
  'max-length-bytes': 'x-max-length-bytes',
  'dead-letter-exchange': 'x-dead-letter-exchange',
  'dead-letter-routing-key': 'x-dead-letter-routing-key',
  'dead-letter-strategy': 'x-dead-letter-strategy',
  overflow: 'x-overflow',
};

export class PolicyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
  }
}

export interface RegularPolicyView {
  readonly name: string;
  readonly pattern: string;
  readonly 'apply-to': string;
  readonly priority: number;
  readonly definition: Record<string, unknown>;
}

export type OperatorPolicyView = RegularPolicyView;

export interface QueuePolicyView {
  readonly name: string;
  readonly type?: string | null | undefined;
  readonly durable: boolean;
  readonly auto_delete: boolean;
  readonly arguments: Record<string, unknown>;
  readonly policy?: string | null | undefined;
  readonly effective_policy_definition?: Record<string, unknown> | undefined;
  readonly operator_policy?: string | null | undefined;
  readonly effective_operator_policy_definition?: Record<string, unknown> | undefined;
}

export interface PolicySnapshot {
  readonly regularPolicies: readonly RegularPolicyView[];
  readonly operatorPolicies: readonly OperatorPolicyView[];
  readonly queue: QueuePolicyView;
  readonly allQueueNames: readonly string[];
}

export type PolicyAction = 'create' | 'merge' | 'unchanged';

export interface PolicyPlan {
  readonly action: PolicyAction;
  readonly policyName: string;
  readonly pattern: string;
  readonly priority: number;
  readonly applyTo: string;
  readonly definition: Record<string, unknown>;
  readonly previousDefinition: Record<string, unknown> | null;
}

export interface PolicyVerificationExpectation {
  readonly policyName: string;
  readonly definition: Record<string, unknown>;
  readonly pattern?: string | undefined;
  readonly priority?: number | undefined;
  readonly applyTo?: string | undefined;
}

export interface PolicyVerificationResult {
  readonly policyName: string;
  readonly effectiveDefinition: Record<string, unknown>;
}

/**
 * Errors that can legitimately disappear after RabbitMQ applies a policy and
 * refreshes the management view. Every other PolicyError is deterministic and
 * must fail fast.
 */
export const RETRYABLE_POLICY_CODES = new Set([
  'policy_match_count_zero',
  'selected_policy_mismatch',
  'missing_effective_definition',
  'effective_definition_mismatch',
]);

const SUPPORTED_ESCAPES = new Set(['.', '\\', '-', '_', '/', ' ']);
const UNSUPPORTED_CHARACTERS = new Set([
  '*',
  '+',
  '?',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '|',
]);

/**
 * Conservative pattern evaluator. Only constructs whose RabbitMQ (Erlang) and
 * JavaScript semantics are provably equivalent are accepted: anchors, literal
 * characters, escaped literals, `.` and `.*`. Everything else is unsupported,
 * and callers stop rather than assume a non-match.
 */
export function isSupportedPattern(pattern: string): boolean {
  let index = 0;
  while (index < pattern.length) {
    const character = pattern[index] as string;
    if (character === '\\') {
      const escaped = pattern[index + 1];
      if (escaped === undefined || !SUPPORTED_ESCAPES.has(escaped)) {
        return false;
      }
      index += 2;
      continue;
    }
    if (character === '.' && pattern[index + 1] === '*') {
      index += 2;
      continue;
    }
    if (character === '^' || character === '$' || character === '.') {
      index += 1;
      continue;
    }
    if (UNSUPPORTED_CHARACTERS.has(character)) {
      return false;
    }
    index += 1;
  }
  return true;
}

function assertSupportedPattern(pattern: string, source: string): void {
  if (!isSupportedPattern(pattern)) {
    throw new PolicyError(
      'unsupported_pattern',
      `Policy ${source} uses a pattern whose broker/JavaScript semantics cannot be proven equivalent`,
    );
  }
}

type ApplyToClass = 'applies' | 'not-applicable' | 'unknown';

function classifyApplyTo(applyTo: string): ApplyToClass {
  if (applyTo === 'quorum_queues' || applyTo === 'queues') {
    return 'applies';
  }
  if (applyTo === 'classic_queues' || applyTo === 'streams' || applyTo === 'exchanges') {
    return 'not-applicable';
  }
  return 'unknown';
}

/** Whether a regular or operator policy targets the given queue. */
export function policyTargetsQueue(
  policy: Pick<RegularPolicyView, 'name' | 'pattern' | 'apply-to'>,
  queue: string,
): boolean {
  const applyTo = classifyApplyTo(policy['apply-to']);
  if (applyTo === 'not-applicable') {
    return false;
  }
  assertSupportedPattern(policy.pattern, policy.name);
  const matches = new RegExp(policy.pattern).test(queue);
  if (!matches) {
    return false;
  }
  if (applyTo === 'unknown') {
    throw new PolicyError(
      'unknown_apply_to',
      `Policy ${policy.name} has an unknown apply-to value and matches ${queue}`,
    );
  }
  return true;
}

function queueNamesFor(snapshot: PolicySnapshot, queue: string): string[] {
  return snapshot.allQueueNames.includes(queue)
    ? [...snapshot.allQueueNames]
    : [queue, ...snapshot.allQueueNames];
}

function matchingRegularPolicies(
  snapshot: PolicySnapshot,
  queue: string,
): RegularPolicyView[] {
  return snapshot.regularPolicies.filter((policy) => policyTargetsQueue(policy, queue));
}

function matchingOperatorPolicies(
  snapshot: PolicySnapshot,
  queue: string,
): OperatorPolicyView[] {
  return snapshot.operatorPolicies.filter((policy) => policyTargetsQueue(policy, queue));
}

function approvedDelayedRetry(config: PolicyOperatorConfig): Record<DelayedRetryKey, unknown> {
  return {
    'delayed-retry-type': config.delayedRetryType,
    'delayed-retry-min': config.delayedRetryMinMs,
    'delayed-retry-max': config.delayedRetryMaxMs,
  };
}

function assertPositiveIntegerDeliveryLimit(
  value: unknown,
  source: string,
  expected: number,
): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new PolicyError(
      'invalid_delivery_limit',
      `${source} must be a positive integer delivery limit; -1, zero and negative values are prohibited`,
    );
  }
  if (value !== expected) {
    throw new PolicyError(
      'incompatible_delivery_limit',
      `${source} declares delivery limit ${value}; the approved value is ${expected}`,
    );
  }
}

/**
 * Reject a definition that would change delivery-limit, bounds, dead-lettering
 * or overflow away from the queue's declared arguments.
 */
function assertSafeDefinition(
  definition: Record<string, unknown>,
  queueArguments: Record<string, unknown>,
  source: string,
  expectedDeliveryLimit: number,
): void {
  const deliveryLimit = definition['delivery-limit'];
  if (deliveryLimit !== undefined) {
    assertPositiveIntegerDeliveryLimit(deliveryLimit, `${source} delivery-limit`, expectedDeliveryLimit);
  }
  for (const [policyKey, queueKey] of Object.entries(SAFETY_KEY_MAP)) {
    if (policyKey === 'delivery-limit') {
      continue;
    }
    const value = definition[policyKey];
    if (value !== undefined && value !== queueArguments[queueKey]) {
      throw new PolicyError(
        'incompatible_override',
        `${source} declares ${policyKey} inconsistent with the queue arguments`,
      );
    }
  }
}

function assertOperatorPoliciesSafe(
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
): void {
  const approved = approvedDelayedRetry(config);
  for (const policy of matchingOperatorPolicies(snapshot, config.queue)) {
    for (const key of DELAYED_RETRY_KEYS) {
      if (key in policy.definition && policy.definition[key] !== approved[key]) {
        throw new PolicyError(
          'operator_precedence_conflict',
          `Operator policy ${policy.name} overrides ${key}`,
        );
      }
    }
    assertSafeDefinition(
      policy.definition,
      snapshot.queue.arguments,
      `Operator policy ${policy.name}`,
      config.deliveryLimit,
    );
  }
}

function assertSelectedPolicyCrossCheck(
  snapshot: PolicySnapshot,
  matches: readonly RegularPolicyView[],
): void {
  const selected = snapshot.queue.policy;
  if (
    selected !== undefined &&
    selected !== null &&
    selected !== '' &&
    !matches.some((match) => match.name === selected)
  ) {
    throw new PolicyError(
      'selected_policy_mismatch',
      `The broker selected policy ${selected} but it is not among the enumerated matches`,
    );
  }
}

function assertNoManagedNameCollision(
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
  matches: readonly RegularPolicyView[],
): void {
  for (const policy of snapshot.regularPolicies) {
    if (policy.name === config.managedPolicyName && !matches.some((match) => match.name === policy.name)) {
      throw new PolicyError(
        'managed_name_collision',
        `A non-matching policy already uses the managed policy name ${config.managedPolicyName}`,
      );
    }
  }
}

function assertBlastRadiusApproved(
  policy: Pick<RegularPolicyView, 'name' | 'pattern' | 'apply-to'>,
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
): void {
  const queueNames = queueNamesFor(snapshot, config.queue);
  const additional = queueNames.filter(
    (queue) => queue !== config.queue && policyTargetsQueue(policy, queue),
  );
  if (additional.length === 0) {
    return;
  }
  if (config.approvalReference === undefined) {
    throw new PolicyError(
      'unapproved_blast_radius',
      `Policy ${policy.name} also matches ${additional.join(', ')} and requires an existing-broker approval reference`,
    );
  }
  const unapproved = additional.filter((queue) => !config.approvedQueues.includes(queue));
  if (unapproved.length > 0) {
    throw new PolicyError(
      'unapproved_blast_radius',
      `Policy ${policy.name} also matches queues not covered by the approval reference: ${unapproved.join(', ')}`,
    );
  }
}

export const assertPolicyBlastRadiusApproved = assertBlastRadiusApproved;

function assertManagedPatternNarrow(
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
): void {
  const managed = {
    name: config.managedPolicyName,
    pattern: config.managedPattern,
    'apply-to': config.applyTo,
  };
  const additional = queueNamesFor(snapshot, config.queue).filter(
    (queue) => queue !== config.queue && policyTargetsQueue(managed, queue),
  );
  if (additional.length === 0) {
    return;
  }
  if (config.mode === 'init') {
    throw new PolicyError(
      'broad_managed_pattern',
      `The managed policy pattern also matches ${additional.join(', ')}; narrow it or use apply existing with approval`,
    );
  }
  const unapproved = additional.filter((queue) => !config.approvedQueues.includes(queue));
  if (unapproved.length > 0) {
    throw new PolicyError(
      'unapproved_blast_radius',
      `The managed policy pattern also matches queues not covered by the approval reference: ${unapproved.join(', ')}`,
    );
  }
}

/**
 * Build the single pre-mutation plan. Every ambiguity or ownership/precedence
 * conflict stops before any broker write; the caller must not PUT on error.
 */
export function planPolicyInstall(
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
): PolicyPlan {
  const matches = matchingRegularPolicies(snapshot, config.queue);
  assertNoManagedNameCollision(snapshot, config, matches);
  assertSelectedPolicyCrossCheck(snapshot, matches);
  assertOperatorPoliciesSafe(snapshot, config);

  if (config.mode === 'existing' && config.approvalReference === undefined) {
    throw new PolicyError(
      'missing_approval_reference',
      'Applying to an existing broker requires an owner approval reference',
    );
  }

  if (matches.length > 1) {
    throw new PolicyError(
      'multiple_matches',
      `Multiple regular policies match ${config.queue}: ${matches.map((match) => match.name).join(', ')}`,
    );
  }

  const match = matches[0];
  if (match === undefined) {
    assertManagedPatternNarrow(snapshot, config);
    return {
      action: 'create',
      policyName: config.managedPolicyName,
      pattern: config.managedPattern,
      priority: config.managedPriority,
      applyTo: config.applyTo,
      definition: { ...approvedDelayedRetry(config) },
      previousDefinition: null,
    };
  }

  if (config.mode === 'init') {
    throw new PolicyError(
      'existing_policy_requires_existing_mode',
      `Policy ${match.name} already matches ${config.queue}; use apply existing with an owner approval reference`,
    );
  }
  const owned =
    match.name === config.managedPolicyName || config.ownershipAllowlist.includes(match.name);
  if (!owned) {
    throw new PolicyError(
      'unapproved_ownership',
      `Policy ${match.name} is not in the operator-approved ownership allowlist`,
    );
  }

  assertSafeDefinition(
    match.definition,
    snapshot.queue.arguments,
    `Policy ${match.name}`,
    config.deliveryLimit,
  );
  assertBlastRadiusApproved(match, snapshot, config);

  const approved = approvedDelayedRetry(config);
  const present = DELAYED_RETRY_KEYS.filter((key) => key in match.definition);
  if (present.length === 0) {
    return {
      action: 'merge',
      policyName: match.name,
      pattern: match.pattern,
      priority: match.priority,
      applyTo: match['apply-to'],
      definition: { ...match.definition, ...approved },
      previousDefinition: { ...match.definition },
    };
  }
  if (present.length !== DELAYED_RETRY_KEYS.length) {
    throw new PolicyError(
      'partial_delayed_retry_keys',
      `Policy ${match.name} has an incomplete delayed-retry key set; refusing to replace it`,
    );
  }
  for (const key of DELAYED_RETRY_KEYS) {
    if (match.definition[key] !== approved[key]) {
      throw new PolicyError(
        'different_delayed_retry_values',
        `Policy ${match.name} has a different ${key} value; refusing to replace it`,
      );
    }
  }
  return {
    action: 'unchanged',
    policyName: match.name,
    pattern: match.pattern,
    priority: match.priority,
    applyTo: match['apply-to'],
    definition: { ...match.definition },
    previousDefinition: { ...match.definition },
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function definitionsEqual(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean {
  return canonical(left) === canonical(right);
}

function mismatchedKeys(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): string[] {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].filter((key) => canonical(left[key]) !== canonical(right[key])).sort();
}

/**
 * Read-only verification of the broker's selected policy, exact effective
 * definition, operator precedence and the positive delivery limit.
 */
export function verifyPolicySnapshot(
  snapshot: PolicySnapshot,
  config: PolicyOperatorConfig,
  expected?: PolicyVerificationExpectation,
): PolicyVerificationResult {
  if (snapshot.queue.durable !== true || snapshot.queue.auto_delete !== false) {
    throw new PolicyError(
      'queue_durability',
      `Queue ${config.queue} is not durable with auto_delete=false`,
    );
  }
  const queueType = snapshot.queue.type ?? snapshot.queue.arguments['x-queue-type'];
  if (queueType !== 'quorum') {
    throw new PolicyError(
      'queue_type',
      `Queue ${config.queue} is not a quorum queue`,
    );
  }
  const queueLimit = snapshot.queue.arguments['x-delivery-limit'];
  assertPositiveIntegerDeliveryLimit(
    queueLimit,
    `Queue ${config.queue} x-delivery-limit`,
    config.deliveryLimit,
  );

  const safetyArguments: readonly (readonly [string, unknown])[] = [
    ['x-dead-letter-exchange', config.dlx],
    ['x-dead-letter-routing-key', config.dlqRoutingKey],
    ['x-dead-letter-strategy', 'at-least-once'],
    ['x-overflow', 'reject-publish'],
    ['x-max-length', config.maxLength],
    ['x-max-length-bytes', config.maxLengthBytes],
  ];
  for (const [key, expected] of safetyArguments) {
    if (snapshot.queue.arguments[key] !== expected) {
      throw new PolicyError(
        'queue_safety_mismatch',
        `Queue ${config.queue} argument ${key} is ${String(snapshot.queue.arguments[key])}, expected ${String(expected)}`,
      );
    }
  }

  const matches = matchingRegularPolicies(snapshot, config.queue);
  if (matches.length === 0) {
    const candidateExists = snapshot.regularPolicies.some(
      (policy) =>
        policy.name === config.managedPolicyName ||
        config.ownershipAllowlist.includes(policy.name),
    );
    throw new PolicyError(
      candidateExists ? 'policy_match_count_zero' : 'missing_policy',
      `Expected exactly one regular policy to match ${config.queue}; observed 0`,
    );
  }
  if (matches.length > 1) {
    throw new PolicyError(
      'multiple_policies',
      `Expected exactly one regular policy to match ${config.queue}; observed ${matches.length}`,
    );
  }
  const match = matches[0] as RegularPolicyView;
  const owned =
    match.name === config.managedPolicyName || config.ownershipAllowlist.includes(match.name);
  if (!owned) {
    throw new PolicyError(
      'unowned_selected_policy',
      `Selected policy ${match.name} is neither the managed policy nor in the ownership allowlist`,
    );
  }
  if (
    snapshot.queue.policy === undefined ||
    snapshot.queue.policy === null ||
    snapshot.queue.policy !== match.name
  ) {
    throw new PolicyError(
      'selected_policy_mismatch',
      `The broker selected policy ${snapshot.queue.policy ?? '<none>'} but ${match.name} matches ${config.queue}`,
    );
  }
  if (expected !== undefined) {
    if (expected.policyName !== match.name) {
      throw new PolicyError(
        'expected_policy_mismatch',
        `Expected policy ${expected.policyName} but the broker selected ${match.name}`,
      );
    }
    if (expected.pattern !== undefined && match.pattern !== expected.pattern) {
      throw new PolicyError(
        'policy_metadata_mismatch',
        `Policy ${match.name} pattern ${match.pattern} does not match the expected ${expected.pattern}`,
      );
    }
    if (expected.priority !== undefined && match.priority !== expected.priority) {
      throw new PolicyError(
        'policy_metadata_mismatch',
        `Policy ${match.name} priority ${match.priority} does not match the expected ${expected.priority}`,
      );
    }
    if (expected.applyTo !== undefined && match['apply-to'] !== expected.applyTo) {
      throw new PolicyError(
        'policy_metadata_mismatch',
        `Policy ${match.name} apply-to ${match['apply-to']} does not match the expected ${expected.applyTo}`,
      );
    }
  }

  const effective = snapshot.queue.effective_policy_definition;
  if (effective === undefined) {
    throw new PolicyError(
      'missing_effective_definition',
      `Queue ${config.queue} has no effective regular policy definition`,
    );
  }
  const expectedDefinition = expected?.definition ?? match.definition;
  if (!definitionsEqual(effective, expectedDefinition)) {
    throw new PolicyError(
      'effective_definition_mismatch',
      `Effective policy definition for ${match.name} differs on: ${mismatchedKeys(effective, expectedDefinition).join(', ')}`,
    );
  }

  assertSafeDefinition(
    effective,
    snapshot.queue.arguments,
    `Effective policy ${match.name}`,
    config.deliveryLimit,
  );

  const approved = approvedDelayedRetry(config);
  for (const key of DELAYED_RETRY_KEYS) {
    if (effective[key] !== approved[key]) {
      throw new PolicyError(
        'delayed_retry_mismatch',
        `Effective policy ${match.name} has ${key}=${String(effective[key])}; expected ${String(approved[key])}`,
      );
    }
  }

  for (const policy of matchingOperatorPolicies(snapshot, config.queue)) {
    assertSafeDefinition(
      policy.definition,
      snapshot.queue.arguments,
      `Operator policy ${policy.name}`,
      config.deliveryLimit,
    );
    for (const key of DELAYED_RETRY_KEYS) {
      if (key in policy.definition && policy.definition[key] !== approved[key]) {
        throw new PolicyError(
          'operator_precedence_conflict',
          `Operator policy ${policy.name} overrides ${key}`,
        );
      }
    }
  }

  const effectiveOperator = snapshot.queue.effective_operator_policy_definition;
  if (effectiveOperator !== undefined) {
    assertSafeDefinition(
      effectiveOperator,
      snapshot.queue.arguments,
      'Effective operator policy',
      config.deliveryLimit,
    );
    for (const key of DELAYED_RETRY_KEYS) {
      if (key in effectiveOperator && effectiveOperator[key] !== approved[key]) {
        throw new PolicyError(
          'operator_precedence_conflict',
          `Effective operator policy overrides ${key}`,
        );
      }
    }
  }

  return { policyName: match.name, effectiveDefinition: effective };
}
