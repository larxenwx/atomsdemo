import { createClient } from '@metagptx/web-sdk';

const client = createClient();
export type Config = {title:string; welcome:string; color:string; questions:string[]};
export type Turn = {uid:string; question:string; answer:string};
export type Metrics = {seconds:number; tokens:number; error:string};
export type Studio = {config:Config; generated?:boolean; metrics:Metrics|null; revision:string; turns:Turn[]; faq:string; scenario:string};
export const example='帮我做一个资产管理智能客服，能回答资产登记流程、折旧计算规则和盘点差异处理的问题';
export const initial:Studio={revision:'',scenario:'',faq:'',metrics:null,turns:[],config:{title:'资产管理智能客服',welcome:'您好！我是资产管理智能客服，很高兴为您服务。\n您可以咨询资产登记、折旧计算和盘点差异处理等问题。',questions:['如何进行资产登记？','资产折旧是如何计算的？','盘点出现差异该怎么处理？'],color:'#5146e5'}};

export async function api<T>(action:string, fields:object={}) {
  let key=localStorage.getItem('support-space');
  if(!key){key=crypto.randomUUID();localStorage.setItem('support-space',key)}
  const response=await client.apiCall.invoke({url:`/api/v1/studio/${action}`,method:'POST',data:{key,...fields},options:{timeout:action==='load'||action==='draft'?15000:600_000}});
  if(!response.data) throw new Error();
  return response.data as T;
}
