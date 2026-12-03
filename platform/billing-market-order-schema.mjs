/** Disposable transaction assertions; no document or market data is stored here. */
export const billingMarketOrderSchema=[
 `CREATE TABLE IF NOT EXISTS billing_market_order_writes(id TEXT PRIMARY KEY,valid INTEGER NOT NULL CONSTRAINT BILLING_MARKET_ORDER_CONFLICT CHECK(valid=1),capacity INTEGER NOT NULL CONSTRAINT BILLING_MARKET_ORDER_CAPACITY CHECK(capacity=1))`
];
