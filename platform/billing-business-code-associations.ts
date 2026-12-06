import type {Database} from './contracts';
export {businessCodeAssociationJSON,effectiveBusinessCodeSQL} from './billing-business-code-sql.mjs';
export interface BusinessCodeAssociation {codeId:string;code:string;assignedAt:string;}
/** Classification only: callers must keep issued snapshots and original imports intact. */
export async function readBusinessCodeAssociations(db:Database,kind?:'native'|'imported'){
 const rows=await db.prepare('SELECT source_kind,source_id,code_id,code,assigned_at FROM billing_business_code_associations WHERE (? IS NULL OR source_kind=?)').bind(kind||null,kind||null).all<{source_kind:'native'|'imported';source_id:string;code_id:string;code:string;assigned_at:string}>();
 const result={native:new Map<string,BusinessCodeAssociation>(),imported:new Map<string,BusinessCodeAssociation>()};
 for(const row of rows.results)result[row.source_kind].set(row.source_id,{codeId:row.code_id,code:row.code,assignedAt:row.assigned_at});
 return result;
}
