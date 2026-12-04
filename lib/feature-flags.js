// Prompt 131: UI feature flags. Plain constants only — no env lookup, no fetch,
// no side effects.
//
// SHOW_CASH_OUTLOOK hides the company cash outlook UI: the dashboard
// "Cash outlook — all jobs" card and the Owner-only expected-payment-date
// inputs (jobdetail Billing "Planned pay date", jobdetail Cash Flow
// "Expected pay:", residential "Expected funding"). The APIs, helpers and any
// saved expected_payment_date values stay in place. Flip this to true to bring
// the hidden UI back (the existing Owner / status gates still apply).
export const SHOW_CASH_OUTLOOK = false
