/**
 * Official venue HTTP DataSources: SSE/SZSE ETF shares and CFETS repo fixings. The ETF fetching lives
 * in `official-etf-shares.ts` (a zero-plugin-dependency leaf that a host bundle imports directly);
 * schemas, parameter normalization and output guards stay here.
 */
import type { DataSource } from '../data-collector/hub.js';
export declare function createOfficialSources(): DataSource[];
