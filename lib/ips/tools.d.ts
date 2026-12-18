/**
 * Model tool family for the investment policy statement (`@v587d/capital-generation/tools/ips`).
 * Four tools only: read policy/theses/pending, draft an unconfirmed thesis, append observations,
 * and submit a user-confirmed proposal. There is no confirm/accept/reject/delete tool.
 */
import type { Context } from '@deepseek-ai/cordis';
import { type AgentExecutionLike } from '../tool-exec.js';
type ToolExecLike = AgentExecutionLike;
type IpsServiceLike = Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>;
declare function render(_args: unknown, value: unknown): Array<{
    type: 'text';
    text: string;
}>;
export declare function getInvestmentPolicyToolDefinition(source: () => IpsServiceLike | undefined): {
    name: string;
    description: string;
    parameters: object;
    output: {
        schema: object;
        render: typeof render;
    };
    execute(args: Record<string, unknown>, exec?: ToolExecLike): Promise<Record<string, unknown>>;
};
export declare function draftInvestmentThesisToolDefinition(source: () => IpsServiceLike | undefined): {
    name: string;
    description: string;
    parameters: object;
    output: {
        schema: object;
        render: typeof render;
    };
    execute(args: Record<string, unknown>, exec?: ToolExecLike): Promise<Record<string, unknown>>;
};
export declare function recordInvestmentObservationToolDefinition(source: () => IpsServiceLike | undefined): {
    name: string;
    description: string;
    parameters: object;
    output: {
        schema: object;
        render: typeof render;
    };
    execute(args: Record<string, unknown>, exec?: ToolExecLike): Promise<Record<string, unknown>>;
};
export declare function proposePolicyChangeToolDefinition(source: () => IpsServiceLike | undefined): {
    name: string;
    description: string;
    parameters: object;
    output: {
        schema: object;
        render: typeof render;
    };
    execute(args: Record<string, unknown>, exec?: ToolExecLike): Promise<Record<string, unknown>>;
};
export declare function registerIpsTools(ctx: Context): void;
export {};
