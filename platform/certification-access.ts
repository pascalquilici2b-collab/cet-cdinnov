/** Le suivi des certifications est tenu en binôme. Les droits d'administration
 * n'ouvrent pas cette rubrique : seuls ces deux comptes y accèdent. */
export const certificationTeam=['quilici.pascal@cdinnov.com','vincenti.paulmichel@cdinnov.com'] as const;
export const inCertificationTeam=(email:unknown):boolean=>typeof email==='string'&&(certificationTeam as readonly string[]).includes(email.trim().toLowerCase());
