export interface ReportSearchScope {
 project:string;
 terms:string[];
 start:string;
 end:string;
 intervention:string;
}

export interface ReportSource {
 id:string;
 kind:'mail'|'file';
 title:string;
 text:string;
 date:string;
 direction?:'received'|'sent';
 sender?:string;
 sentAt?:string;
}

export interface ReportSuggestion {
 text:string;
 sourceIds:string[];
 confirmed:boolean;
}

export interface ReportSuggestionInput {
 scope:ReportSearchScope;
 sources:Pick<ReportSource,'id'|'kind'|'title'|'text'|'date'|'direction'>[];
}
