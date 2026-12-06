export interface BusinessCodeOption {
  id:string;
  code:string;
  label:string;
  revision:string;
}

export interface BusinessCodeAssignmentPage {
  invoice:{
    key:string;
    revision:string;
    canAttach:boolean;
    businessCode?:string;
  };
  codes:BusinessCodeOption[];
  total:number;
  limit:number;
  offset:number;
}

interface Assignment {
  id:string;
  codeRevision:string;
  invoices:{key:string;revision:string}[];
}

export interface BusinessCodeAssignmentAPI {
  search(key:string,query:string,offset:number,signal:AbortSignal):Promise<BusinessCodeAssignmentPage>;
  assign(codeId:string,input:Assignment,signal:AbortSignal):Promise<{
    id:string;
    code:{id:string;code:string};
    attached:{key:string;version?:number}[];
  }>;
}

/** Both invoice editors use the portal's authenticated same-origin request. */
export function createBusinessCodeAssignmentAPI(portalFetch:(path:string,init:RequestInit)=>Promise<Response>):BusinessCodeAssignmentAPI {
  async function request<T>(path:string,signal:AbortSignal,options:RequestInit={}):Promise<T> {
    const timeout=AbortSignal.timeout(30000);
    try {
      const response=await portalFetch('/api/v1/billing/'+path,{
        ...options,
        signal:AbortSignal.any([signal,timeout])
      });
      return await response.json();
    } catch (error) {
      if(timeout.aborted&&!signal.aborted)throw new Error('Le service des codes affaires met du temps à répondre. Réessayez dans un instant.');
      throw error;
    }
  }
  return {
    search(key,query,offset,signal){
      const params=new URLSearchParams({key,q:query,limit:'20',offset:String(offset)});
      return request('business-code-assignment?'+params,signal);
    },
    assign(codeId,input,signal){
      return request('business-codes/'+encodeURIComponent(codeId)+'/invoices',signal,{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(input)
      });
    }
  };
}
