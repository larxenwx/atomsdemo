import {client} from './api';
export type Access={member:boolean; expires:number; day:string; remaining:number};
export type Scope={tenant_id:string;app_id:string;session_id:string};
export type Config={title:string;welcome:string;color:string;questions:string[];label:string};
export type Turn={uid:string;question:string;answer:string};
export type Metrics={seconds:number;tokens:number;error:string};
export type Task={task_id:string;trace_id:string;phase:string;scope:Scope;stats:{code:string;error:string;depth:number;wait_ms:number;model_ms:number;tokens_in:number;tokens_out:number;cost:number;retries:number;tier?:string;estimated?:boolean;truncated?:boolean;latency_ms?:number}};
export type Report={session_cost:number;average:number;count:number;failed:number;uncertain:number;short:boolean;retries:number[]};
export type Studio={config:Config;generated?:boolean;metrics:Metrics|null;revision:string;scope:Scope;turns:Turn[];faq:string;scenario:string;trace_id:string;review?:string;task?:Task;active?:string;report?:Report;access?:Access};
export const example='帮我做一个资产管理智能客服，能回答资产登记流程、折旧计算规则和盘点差异处理的问题';
export const initial:Studio={revision:'',scope:{tenant_id:'',app_id:'',session_id:''},trace_id:'',scenario:'',faq:'',metrics:null,turns:[],config:{title:'',welcome:'',questions:[],color:'#5146e5',label:''}};
export class StudioProblem extends Error{}
export function explain(error:unknown,fallback:string){return error instanceof StudioProblem?error.message:fallback}
export async function api<T>(action:string,fields:object={}){
  const route=['simulate','status'].includes(action)?'membership':'studio';
  const response=await client.apiCall.invoke({url:`/api/v1/${route}/${action}`,method:'POST',data:{...fields},options:{timeout:['generate','chat'].includes(action)?600_000:15000}});
  const payload=response.data as {problem?:string;code?:string};
  if(!payload)throw new Error();
  if(payload.problem)throw new StudioProblem(`${payload.problem}${payload.code?' · '+payload.code:''}`);
  return response.data as T;
}
