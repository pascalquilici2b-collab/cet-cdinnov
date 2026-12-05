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
}

export interface ReportSuggestion {
 text:string;
 sourceIds:string[];
 confirmed:boolean;
}

export interface ReportSuggestionDiagnostics {
 mode:'model'|'evidence'|'empty';
 reason?:'model_empty'|'model_rejected'|'invalid_output'|'unavailable'|'quota'|'no_eligible_sources';
 sources:number;
 modelAccepted:number;
 evidenceAccepted:number;
}

export interface ReportSuggestionResult {
 suggestions:ReportSuggestion[];
 diagnostics?:ReportSuggestionDiagnostics;
}

export interface ReportSuggestionInput {
 scope:ReportSearchScope;
 sources:Pick<ReportSource,'id'|'kind'|'title'|'text'|'date'|'direction'|'projectEvidence'>[];
}
