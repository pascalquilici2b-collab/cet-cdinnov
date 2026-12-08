export interface ReportDirectoryProfile {id:string;mail?:string|null;userPrincipalName?:string;proxyAddresses?:string[];}
export function profileAliases(profile:ReportDirectoryProfile){
 const values=[profile.mail,profile.userPrincipalName,...(Array.isArray(profile.proxyAddresses)?profile.proxyAddresses.filter(value=>typeof value==='string'&&/^smtp:/i.test(value)).map(value=>value.slice(5)):[])];
 return new Set(values.filter((value):value is string=>typeof value==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())).map(value=>value.trim().toLowerCase()));
}
