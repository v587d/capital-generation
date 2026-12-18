/**
 * `tools/ips` row: investment policy statement tools. Root preset only; the host-plane
 * `capitalIps` service is resolved per call so a late-arriving row still works.
 */
import type { Context } from '@deepseek-ai/cordis';
export declare const name = "capital-ips-tools";
export declare const inject: string[];
export declare function apply(ctx: Context): void;
