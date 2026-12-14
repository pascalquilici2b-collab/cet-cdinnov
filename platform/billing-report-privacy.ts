// Use the same small, idempotent replacement before excerpting documents,
// sending a batch and preparing model input. It never expands a bounded field.
// Keep dates, project codes and monetary amounts available for validation.
const hidden='[…]';
const links=/\b(?:https?:\/\/|ftp:\/\/|file:\/\/|www\.)[^\s<>"«»“”]+/gi;
const email=/(?<![\p{L}\p{M}\p{N}_.+%-])[\p{L}\p{M}\p{N}_.+%-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{N}-]{2,}/gu;
const phone=/(?<![\p{L}\p{N}])(?:(?:\+|00)33[ .\u00a0\u202f-]?(?:\(0\)[ .\u00a0\u202f-]?)?|0(?!\d[.\-]\d{2}[.\-](?:19|20|21)\d{2}\b))[1-9](?:[ .\u00a0\u202f-]?\d{2}){4}(?![\p{L}\p{N}])/gu;
const international=/(?<![\p{L}\p{N}])(?:\+|00)(?:39|32|41|44|49|34)(?:[ .\u00a0\u202f-]?\d){8,11}(?![\p{L}\p{N}])/gu;
const iban=/(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?:[ \u00a0\u202f-][A-Z0-9]{4}){2,7}[ \u00a0\u202f-][A-Z0-9]{1,4})(?![\p{L}\p{N}])/giu;
const socialId=/(?<![\p{L}\p{N}])[12][ \u00a0\u202f.-]?\d{2}[ \u00a0\u202f.-]?\d{2}[ \u00a0\u202f.-]?(?:\d{2}|2[AB])(?:[ \u00a0\u202f.-]?\d{3}){2}(?:[ \u00a0\u202f.-]?\d{2})?(?![\p{L}\p{N}])/giu;
const credentials=/\b(?:mot de passe|password|code d['’]accès|clé (?:d['’])?api|api[_ -]?key|access[_ -]?token|token|jeton|secret|bic)[ \t]*[:=][^\r\n]*|\b(?:bearer|mot de passe|password|clé (?:d['’])?api|api[_ -]?key)[ \t]+\S+/gi;

export function maskReportText(value:string){
 return value.replace(links,hidden).replace(email,hidden).replace(credentials,hidden)
  // A label like "RP12 avec deux mots" is not a bank account.
  .replace(iban,match=>match.replace(/\D/g,'').length>=7?hidden:match)
  .replace(socialId,hidden).replace(phone,hidden).replace(international,hidden);
}

export function hasMaskedReportText(value:string){
 return value.includes(hidden)||value.includes('[adresse masquée]')||value.includes('[lien masqué]');
}
