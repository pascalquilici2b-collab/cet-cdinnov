/** Migration additive explicite ; les requêtes HTTP ne créent jamais de table. */
export const certificationsSchema=[
 // seen_* : dernier relevé sur JEMS. Tenu hors de data_json et de version, il ne crée pas de ligne d'historique et ne gêne pas une saisie ouverte.
 `CREATE TABLE IF NOT EXISTS cert_dossiers(id TEXT PRIMARY KEY,version INTEGER NOT NULL CHECK(version>=1),data_json TEXT NOT NULL CHECK(json_valid(data_json)),updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,seen_at TEXT NOT NULL DEFAULT '',seen_by TEXT NOT NULL DEFAULT '',seen_account TEXT NOT NULL DEFAULT '')`,
 `CREATE TABLE IF NOT EXISTS cert_dossier_history(dossier_id TEXT NOT NULL,version INTEGER NOT NULL,action TEXT NOT NULL,data_json TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL)`,
 `CREATE INDEX IF NOT EXISTS cert_dossier_history_id ON cert_dossier_history(dossier_id,version)`,
 ...[['insert','INSERT'],['update','UPDATE OF version']].map(([name,event])=>`CREATE TRIGGER IF NOT EXISTS cert_dossier_${name} AFTER ${event} ON cert_dossiers BEGIN INSERT INTO cert_dossier_history VALUES(NEW.id,NEW.version,'${name}',NEW.data_json,NEW.updated_at,NEW.updated_by); END`),
 // Le serveur inscrit l'auteur de la suppression dans updated_by juste avant de supprimer.
 `CREATE TRIGGER IF NOT EXISTS cert_dossier_delete AFTER DELETE ON cert_dossiers BEGIN INSERT INTO cert_dossier_history VALUES(OLD.id,OLD.version,'delete',OLD.data_json,strftime('%Y-%m-%dT%H:%M:%fZ','now'),OLD.updated_by); END`,
 `CREATE UNIQUE INDEX IF NOT EXISTS cert_dossier_jems ON cert_dossiers(json_extract(data_json,'$.jemsRef')) WHERE json_extract(data_json,'$.jemsRef')<>''`,
 // Rapports attendus supprimés à la main : un contrôle ne les remet pas dans le suivi.
 `CREATE TABLE IF NOT EXISTS cert_dismissed(jems_ref TEXT PRIMARY KEY,dismissed_at TEXT NOT NULL,dismissed_by TEXT NOT NULL)`,
 // Partenaires JEMS que l'équipe a choisi de suivre (1) ou de masquer (0). Sans ligne, la base clients et les affaires décident.
 `CREATE TABLE IF NOT EXISTS cert_partners(owner TEXT PRIMARY KEY,followed INTEGER NOT NULL CHECK(followed IN (0,1)),decided_at TEXT NOT NULL,decided_by TEXT NOT NULL)`,
 // Corbeille des réinitialisations : lignes retirées, recopiées telles quelles. version 0 : référence de cert_dismissed.
 `CREATE TABLE IF NOT EXISTS cert_trash(reset_id TEXT NOT NULL,reset_at TEXT NOT NULL,reset_by TEXT NOT NULL,label TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,data_json TEXT NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,seen_at TEXT NOT NULL,seen_by TEXT NOT NULL,seen_account TEXT NOT NULL,PRIMARY KEY(reset_id,id))`,
 // Une ligne par personne. Identifiant, mot de passe et session JEMS sont chiffrés ensemble.
 // Une table par site JEMS : Maritime (la première), puis Euro-MED.
 ...['cert_jems_accounts','cert_jems_accounts_euromed'].map(name=>`CREATE TABLE IF NOT EXISTS ${name}(email TEXT PRIMARY KEY,sealed TEXT NOT NULL,session_sealed TEXT,session_expires INTEGER,connected_at TEXT NOT NULL,last_check_at TEXT)`)
];
export async function migrateCertifications(db){await db.batch(certificationsSchema.map(sql=>db.prepare(sql)));}
