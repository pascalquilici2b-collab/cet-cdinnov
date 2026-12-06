import type {Database} from './contracts';
import {clientDirectoryChoices} from './client-directory-projection.ts';

/** Resolve only an explicit ID; names never reassign a contract to a homonym. */
export async function canonicalMarketClient(db:Database,market:{clientId:string;clientName:string},previousClientId=''){
 if(!market.clientId)return;
 const available=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='billing_directory'").first();
 const [budget,directory]=await Promise.all([
  db.prepare("SELECT data_json FROM budget_clients WHERE json_extract(data_json,'$.id')=? LIMIT 1").bind(market.clientId).first<{data_json:string}>(),
  available?db.prepare("SELECT id,data_json FROM billing_directory WHERE kind='clients' AND id=?").bind(market.clientId).first<{id:string;data_json:string}>():null
 ]);
 if(directory&&JSON.parse(directory.data_json).archived&&market.clientId!==previousClientId)throw new Error('Ce client est archivé. Choisissez un client actif de l’annuaire.');
 // Unknown legacy IDs retain their existing free-form identity for compatibility.
 const canonical=clientDirectoryChoices(budget?[budget]:[],directory?[directory]:[],true)[0];
 if(canonical)market.clientName=canonical.name;
}
