// Ce que la base et le Worker doivent déjà contenir avant une publication.
// Compléter cette liste avec chaque nouvelle migration ou nouveau secret.
export const requiredTables=['cert_dossiers','cert_dossier_history','cert_hidden','cert_trash','cert_partner_choices','cert_jems_accounts','cert_jems_accounts_euromed','billing_order_allocations'];
export const requiredBindings=['BUDGETS_DB','CET_KV','CET_FILES','STAMPING_QUEUE','MARKETS_AI','BUDGETS_SESSION_SECRET','CET_WORKSPACE_KEY','BILLING_PDF_SERVICE_KEY','BILLING_PDF_SERVICE_URL','BREVO_API_KEY','JEMS_CREDENTIALS_KEY'];
