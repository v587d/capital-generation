/**
 * Official exchange ETF share fetchers, importable from a host bundle: this leaf may only import
 * `../net/throttle.js` (zero-dependency), never the plugin tree. One throttle chain per upstream;
 * 万份 is converted to 份 here so every caller gets one implementation of the unit and paging rules.
 */
export interface SseEtfSharesRow {
    trade_date: string;
    fund_code: string;
    fund_name: string;
    shares: number;
    etf_type: string | null;
}
export interface SzseEtfSharesRow {
    trade_date: string;
    fund_code: string;
    fund_name: string;
    shares: number;
    fund_category: string | null;
    manager: string | null;
    listing_date: string | null;
}
export interface SzseFundScaleHistory {
    code: string;
    name: string | null;
    rows: Array<{
        trade_date: string;
        shares: number;
    }>;
}
export declare function fetchSseEtfShares(options: {
    tradeDate?: string;
}, signal: AbortSignal): Promise<SseEtfSharesRow[]>;
export declare function fetchSzseEtfShares(signal: AbortSignal): Promise<SzseEtfSharesRow[]>;
export declare function fetchSzseFundScaleHistory(input: {
    code: string;
    start: string;
    end: string;
}, signal: AbortSignal): Promise<SzseFundScaleHistory>;
