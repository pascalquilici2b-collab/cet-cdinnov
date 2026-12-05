// Public SPA identifiers; no client secret and no application-level mailbox access.
export const outlookConfig={clientId:'57d5820b-fc30-4be3-8ca8-07ed6b274ce3',tenantId:'9feb51cf-31ec-4696-af55-cc7f7939e624',redirectUri:'https://app.cdinnov.eu/platform/outlook-callback.html'};
export const outlookScopes=['User.Read','Mail.ReadWrite'];
// Requested only after the user chooses to enable direct sending in the pilot.
export const outlookSendScopes=[...outlookScopes,'Mail.Send'];
// Separate delegated request for the intervention assistant. Organization
// consent policies can require administrator approval; never fall back to write scopes.
export const outlookReportScopes=['User.Read','Mail.Read'];
