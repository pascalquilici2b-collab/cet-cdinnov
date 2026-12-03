import {Buffer} from 'node:buffer';

export const MAX_FILE=5*1024*1024;
export const MAX_MARKET=50*1024*1024;
export async function bytes(request,max){
 let n=0;const parts=[];
 for await(const part of request.body||[]){n+=part.length;if(n>max)throw Object.assign(new Error('Pièce trop volumineuse : maximum 5 Mo par fichier.'),{status:413});parts.push(Buffer.from(part));}
 return Buffer.concat(parts);
}
export function fileType(name,b){
 const ext=name.split('.').pop().toLowerCase();
 if(ext==='pdf'&&b.subarray(0,5).toString()==='%PDF-')return 'application/pdf';
 if(['docx','xlsx'].includes(ext)&&b[0]===80&&b[1]===75&&b[2]===3&&b[3]===4)return ext==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 if(ext==='png'&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(['jpg','jpeg'].includes(ext)&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(['txt','csv'].includes(ext)&&!b.includes(0))return 'text/plain';
 throw Object.assign(new Error('Format non reconnu. Utilisez PDF, DOCX, XLSX, PNG, JPG, TXT ou CSV.'),{status:415});
}
