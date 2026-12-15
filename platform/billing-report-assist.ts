export interface ReportSearchScope {
 project:string;
 terms:string[];
 otherTerms?:string[];
 start:string;
 end:string;
 intervention:string;
}

export interface ReportProjectEvidence {
 kind:'folder'|'attachment'|'conversation'|'correspondents';
 reference:string;
}

export interface ReportSource {
 id:string;
 kind:'mail'|'file';
 title:string;
 text:string;
 date:string;
 direction?:'received'|'sent';
 projectEvidence?:ReportProjectEvidence;
 sender?:string;
 sentAt?:string;
 /** Names for looking up files within the linked folder; never sent to the model. */
 fileHints?:string[];
}

export interface ReportSuggestion {
 text:string;
 sourceIds:string[];
 confirmed:boolean;
}

export interface ReportDraftLead {
 text:string;
 sourceIds:string[];
}

export interface ReportSuggestionDiagnostics {
 mode:'model'|'evidence'|'leads'|'empty';
 reason?:'model_empty'|'model_rejected'|'invalid_output'|'unavailable'|'quota'|'no_eligible_sources';
 sources:number;
 modelAccepted:number;
 evidenceAccepted:number;
 leadsAccepted?:number;
}

export interface ReportSuggestionResult {
 suggestions:ReportSuggestion[];
 leads?:ReportDraftLead[];
 diagnostics?:ReportSuggestionDiagnostics;
}

export interface ReportSuggestionInput {
 scope:ReportSearchScope;
 /** Shared budget for this set of interventions, never a minimum. */
 activityLimit?:number;
 sources:Pick<ReportSource,'id'|'kind'|'title'|'text'|'date'|'direction'|'projectEvidence'>[];
}

export function reportRowLimit(days?:string){
 const duration=Number(days?.trim().replace(',','.'));
 if(!Number.isFinite(duration)||duration<=0)return 6;
 return duration<=0.5?1:duration<=1?2:duration<=2?3:duration<=3?4:duration<=5?5:6;
}

export function reportActivityLimit(rows:{days?:string}[]){
 return Math.min(24,rows.reduce((total,row)=>total+reportRowLimit(row.days),0));
}
