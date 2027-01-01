import type { ModelDefinition, ModelRoutingRequest } from "../core/types/index.js";
import { InvalidConfigurationError } from "../core/errors/index.js";
import { ModelSelectionPolicySchema, type ModelSelectionPolicyConfiguration } from "../config/schemas/orchestration.schema.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import type { DefaultModelRegistry } from "./model-registry.js";
import type { ModelScheduler } from "./model-scheduler.js";

export interface ModelRejection {
  readonly modelId: string;
  readonly providerId: string;
  readonly reasons: readonly ModelRejectionReason[];
}

export type ModelRejectionReason =
  | "excluded_by_request"
  | "model_unavailable"
  | "provider_unavailable"
  | "text_generation_unsupported"
  | "streaming_unsupported"
  | "required_capability_unverified"
  | "resource_requirements_unknown"
  | "resource_budget_exceeded"
  | "model_unloading"
  | "model_failed_unload";
// image eligibility is checked separately from advertised capability so a provider
// cannot receive image bytes without explicit image format/count configuration.

export interface EligibleModel {
  readonly modelId: string;
  readonly providerId: string;
  readonly score: number;
  readonly reason: string;
}

export interface RoutingDecision {
  readonly selectedModelId?: string;
  readonly providerId?: string;
  readonly selectionReason: string;
  readonly matchedCapabilities: readonly string[];
  readonly missingPreferredCapabilities: readonly string[];
  readonly eligibleAlternatives: readonly EligibleModel[];
  readonly rejections: readonly ModelRejection[];
}

interface RankedCandidate {
  readonly model: ModelDefinition;
  readonly modelPreference: number;
  readonly providerPreference: number;
  readonly configuredPriority: number;
  readonly capabilityScore: number;
  readonly matchedCapabilities: readonly string[];
  readonly missingPreferredCapabilities: readonly string[];
}

export class ModelRouter {
  readonly #policy: ModelSelectionPolicyConfiguration;

  constructor(
    private readonly models: DefaultModelRegistry,
    private readonly providers: ProviderRegistry,
    private readonly scheduler: ModelScheduler,
    policy: Partial<ModelSelectionPolicyConfiguration> = {},
  ) {
    const parsed = ModelSelectionPolicySchema.safeParse(policy);
    if (!parsed.success) throw new InvalidConfigurationError("model-router", parsed.error.issues.map(({ message }) => message).join("; "));
    this.#policy = parsed.data;
  }

  route(request: ModelRoutingRequest): RoutingDecision {
    const requiredCapabilities = new Set(request.requiredCapabilities);
    if (request.streaming) requiredCapabilities.add("streaming");
    const preferredCapabilities = unique([
      ...(request.preferredCapabilities ?? []),
      ...(request.streaming ? ["streaming" as const] : []),
    ]);
    const preferredModelIds = unique([...(request.preferredModelIds ?? []), ...this.#policy.preferredModelIds]);
    const preferredProviderIds = unique([...(request.preferredProviderIds ?? []), ...this.#policy.preferredProviderIds]);
    const excludedModelIds = new Set(request.excludedModelIds ?? []);
    const ranked: RankedCandidate[] = [];
    const rejections: ModelRejection[] = [];

    for (const model of this.models.list()) {
      const reasons: ModelRejectionReason[] = [];
      if (excludedModelIds.has(model.id)) reasons.push("excluded_by_request");
      const provider = this.providers.get(model.providerId);
      if (model.availability !== "available") reasons.push("model_unavailable");
      if (!provider) reasons.push("provider_unavailable");
      else {
        if (!provider.capabilities.includes("text_generation")) reasons.push("text_generation_unsupported");
        if (request.streaming && !provider.capabilities.includes("streaming_generation")) reasons.push("streaming_unsupported");
      }

      const verified = new Set(model.verifiedCapabilities ?? []);
      for (const capability of requiredCapabilities) {
        if (!verified.has(capability)) reasons.push("required_capability_unverified");
      }
      if (request.imageCount !== undefined) {
        if (model.imageInput !== true || !model.supportedImageFormats?.length) reasons.push("required_capability_unverified");
        if (request.imageCount > 1 && model.multipleImageInput !== true) reasons.push("required_capability_unverified");
        if (request.imageCount > (model.maxImages ?? (model.multipleImageInput ? 4 : 1))) reasons.push("required_capability_unverified");
        if ((request.imageFormats ?? []).some((format) => !model.supportedImageFormats?.includes(format))) reasons.push("required_capability_unverified");
      }

      const admission = this.scheduler.assessLoad(model.id);
      if (!admission.admissible) {
        if (admission.reason === "resource_requirements_unknown") reasons.push("resource_requirements_unknown");
        else if (admission.reason === "resource_budget_exceeded") reasons.push("resource_budget_exceeded");
        else if (admission.reason === "model_unloading") reasons.push("model_unloading");
        else if (admission.reason === "model_failed_unload") reasons.push("model_failed_unload");
        else if (admission.reason === "scheduler_shutdown") reasons.push("model_unavailable");
        else if (admission.reason === "model_unavailable") reasons.push("model_unavailable");
        else if (admission.reason === "provider_unavailable") reasons.push("provider_unavailable");
        else reasons.push("model_unavailable");
      }

      const dedupedReasons = unique(reasons);
      if (dedupedReasons.length > 0) {
        rejections.push({ modelId: model.id, providerId: model.providerId, reasons: dedupedReasons });
        continue;
      }

      const knownCapabilities = new Set([...model.capabilities, ...(model.verifiedCapabilities ?? [])]);
      const matchedCapabilities = preferredCapabilities.filter((capability) => knownCapabilities.has(capability));
      const missingPreferredCapabilities = preferredCapabilities.filter((capability) => !knownCapabilities.has(capability));
      const modelPreference = preferenceRank(preferredModelIds, model.id);
      const providerPreference = preferenceRank(preferredProviderIds, model.providerId);
      const configuredPriority = (this.#policy.modelPriorities[model.id] ?? 0)
        + (this.#policy.providerPriorities[model.providerId] ?? 0);
      const capabilityScore = matchedCapabilities.reduce((score, capability) => score + (this.#policy.capabilityPriorities[capability] ?? 1), 0);
      ranked.push({ model, modelPreference, providerPreference, configuredPriority, capabilityScore, matchedCapabilities, missingPreferredCapabilities });
    }

    ranked.sort((left, right) => compareCandidates(left, right, this.#policy.selectionPolicy));
    const selected = ranked[0];
    if (!selected) {
      return {
        selectionReason: "No model satisfied all verified capability, provider, availability, and resource requirements.",
        matchedCapabilities: [],
        missingPreferredCapabilities: preferredCapabilities,
        eligibleAlternatives: [],
        rejections: rejections.sort((left, right) => left.modelId.localeCompare(right.modelId)),
      };
    }

    const reasonParts = [`policy=${this.#policy.selectionPolicy}`];
    if (selected.modelPreference !== Number.MAX_SAFE_INTEGER) reasonParts.push("model preference matched");
    if (selected.providerPreference !== Number.MAX_SAFE_INTEGER) reasonParts.push("provider preference matched");
    if (selected.capabilityScore > 0) reasonParts.push(`preferred capability score=${selected.capabilityScore}`);
    reasonParts.push(`configured priority=${selected.configuredPriority}`);
    const eligibleAlternatives = ranked.slice(1).map((candidate) => ({
      modelId: candidate.model.id,
      providerId: candidate.model.providerId,
      score: candidate.capabilityScore + candidate.configuredPriority,
      reason: `Eligible under ${this.#policy.selectionPolicy}; ranked after selected candidate.`,
    }));
    return {
      selectedModelId: selected.model.id,
      providerId: selected.model.providerId,
      selectionReason: reasonParts.join("; "),
      matchedCapabilities: selected.matchedCapabilities,
      missingPreferredCapabilities: selected.missingPreferredCapabilities,
      eligibleAlternatives,
      rejections: rejections.sort((left, right) => left.modelId.localeCompare(right.modelId)),
    };
  }
}

function compareCandidates(left: RankedCandidate, right: RankedCandidate, policy: ModelSelectionPolicyConfiguration["selectionPolicy"]): number {
  const preferenceOrder = (): number => left.modelPreference - right.modelPreference
    || left.providerPreference - right.providerPreference;
  const priorityOrder = (): number => right.configuredPriority - left.configuredPriority;
  const capabilityOrder = (): number => right.capabilityScore - left.capabilityScore;
  const order = policy === "capabilities-first"
    ? capabilityOrder() || preferenceOrder() || priorityOrder()
    : policy === "priority-first"
      ? priorityOrder() || preferenceOrder() || capabilityOrder()
      : preferenceOrder() || priorityOrder() || capabilityOrder();
  return order || left.model.id.localeCompare(right.model.id);
}

function preferenceRank(preferences: readonly string[], value: string): number {
  const index = preferences.indexOf(value);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
