import type { SessionLike } from '../data-collector/store.js';
import { type AnalysisFileWriter } from './storage.js';
import { type AnalysisArtifact, type ArtifactChange, type ArtifactV2, type Claim, type LoadedArtifact, type TemporalMode } from './types.js';
/** Hash of a persisted artifact; `artifact_hash` itself is excluded so the field can be verified. */
export declare function artifactHashOf(record: Readonly<Record<string, unknown>>): string;
/** V1 claim types are read-only vocabulary: map them for display, never write them back. */
export declare function claimTypeForDisplay(type: unknown): Claim['type'];
/**
 * Read the latest artifact. A V1 file is returned as a mapped display view (`legacy: true`,
 * revision 0) so callers never diff against inherited numbering; a V2 file is hash-verified, and a
 * mismatch is a real tamper signal rather than a warning.
 */
export declare function loadArtifact(writer: AnalysisFileWriter, session: SessionLike, analysisId: string, signal?: AbortSignal): Promise<LoadedArtifact | undefined>;
/**
 * What changed between two accepted revisions (plan §5.7 / M4-4). The categories are fixed:
 * `data_update` (inputs/runs), `method_change` (modules/metrics/methodology), `assumption_change`
 * (assumption sources, scenarios, limitations), `conclusion_change` (headline/thesis/claims/status).
 */
export declare function diffArtifacts(previous: AnalysisArtifact, next: AnalysisArtifact): ArtifactChange[];
/** Build the immutable record written to `artifacts/rev-<n>.json`; the hash is computed last. */
export declare function buildArtifactRecord(input: {
    analysisId: string;
    revision: number;
    supersedes?: string;
    artifact: AnalysisArtifact;
    changes: readonly ArtifactChange[];
    createdAt: number;
}): ArtifactV2;
/** The receipt credential (plan §5.8). Every field is host-derived from the persisted revision. */
export declare function artifactCredential(input: {
    artifactRef: string;
    record: Pick<ArtifactV2, 'artifact_hash' | 'revision' | 'status' | 'validation' | 'methods_used' | 'unresolved_gaps' | 'limitations' | 'simulation' | 'event_study'>;
    temporalMode: TemporalMode;
    dataCutoff?: string;
}): Record<string, unknown>;
