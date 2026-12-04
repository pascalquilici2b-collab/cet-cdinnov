import type {BillingEngagementDetails,BillingTransport} from '../billing-contracts';

export interface CommitmentReading {
 text:string;complete:boolean;warnings:string[];method?:string;pages?:number;
}
export interface CommitmentAnalysisOptions {
 onProgress?:(message:string)=>void;
 onWarnings?:(warnings:string[])=>void;
 cancelled?:()=>boolean;
 allowPartial?:boolean;
}
export interface CommitmentAnalysis {
 fields:Partial<BillingEngagementDetails>;
 reading:CommitmentReading;
}
type AnalysisTransport=Pick<BillingTransport,'analyzeEngagement'|'ocrPage'>;
type DocumentReader={readDocument:(file:File,progress:(message:string)=>void,cancelled:()=>boolean,ocrOptions?:{ocrPage:NonNullable<BillingTransport['ocrPage']>})=>Promise<CommitmentReading>};

/** Use the same native PDF/office/OCR reader as market attachments.
 * Partial readings are opt-in and use only explicit source labels on the server.
 */
export async function analyzeCommitmentFile(file:File,transport:AnalysisTransport,options:CommitmentAnalysisOptions={}):Promise<CommitmentAnalysis>{
 const cancelled=options.cancelled||(()=>false);
 const check=()=>{if(cancelled())throw new DOMException('Lecture interrompue. Vous pouvez reprendre sans perdre les pièces importées.','AbortError');};
 const progress=(message:string)=>{check();options.onProgress?.(message);};
 check();options.onWarnings?.([]);progress('Lecture…');
 const readerURL='/marches/reader.mjs',reader=await import(/* @vite-ignore */ readerURL) as DocumentReader;
 check();
 const raw=await reader.readDocument(file,progress,cancelled,transport.ocrPage?{ocrPage:input=>transport.ocrPage!(input)}:undefined);
 check();
 const reading={...raw,warnings:raw.warnings||[]};options.onWarnings?.([...reading.warnings]);
 const partial=reading.complete!==true;
 if(partial&&(!options.allowPartial||!reading.text.replace(/\[Page \d+\]/g,'').trim()))throw new Error('Lecture incomplète : les références n’ont pas été préremplies. Vérifiez le document ou saisissez-les manuellement.');
 progress('Analyse…');
 const {fields}=await transport.analyzeEngagement(reading.text,partial);
 check();return {fields,reading};
}
