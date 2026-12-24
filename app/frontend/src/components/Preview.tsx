import {useEffect,useRef,useState} from 'react';
import type {Studio} from '@/lib/studio';
import styles from './chat.css?raw';
import bot from '../assets/assistant.svg?raw';

type Props={state:Studio;busy:string;error:string;retryLabel:string;retry:()=>void;send:(q:string)=>void};
const frame=`<!doctype html><html lang="zh-CN"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-studio'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><style>${styles}header small{display:block;color:#473593}.avatar{font-size:13px}.suggestions button{max-width:100%}.alert:empty{display:none}</style></head>
<body><main><header><div><h1></h1><small id="label"></small></div><img alt="" src="data:image/svg+xml,${encodeURIComponent(bot)}"></header>
<div class="log" role="log"></div><div class="alert" role="alert"></div><footer><div class="input"><input maxlength="1200" aria-label="咨询问题" placeholder="请输入您的问题…"><button id="submit">发送</button></div></footer></main>
<script nonce="studio">
const $=s=>document.querySelector(s),input=$('input'),submit=$('#submit');let scope,trace,locked=true;
function send(type,text){parent.postMessage({scope,trace,type,text},'*')}
function node(tag,cls,text){const el=document.createElement(tag);el.className=cls;el.textContent=text;return el}
function check(){submit.disabled=locked||!input.value.trim()}
function ask(q){if(!locked&&q.trim()){send('ask',q.trim());input.value='';locked=true;check()}}
input.oninput=check;submit.onclick=()=>ask(input.value);input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)ask(input.value)};
addEventListener('message',e=>{
 if(e.source!==parent||e.data.type!=='render')return;
 const d=e.data,c=d.config;if(scope&&scope!==d.scope)return;scope=d.scope;trace=d.trace;
 $('main').style.setProperty('--accent',c.color);$('h1').textContent=c.title;$('#label').textContent=c.label+' · '+d.review;
 locked=d.locked;input.disabled=locked;check();const log=$('.log');log.replaceChildren();
 function reply(text){const row=node('div','row','');row.append(node('span','avatar','AI'),node('div','bubble',text));log.append(row)}
 reply(c.welcome);const list=node('div','suggestions','');list.append(node('small','','您可以这样问'));
 for(const q of c.questions){const b=node('button','',q+' ↗');b.disabled=locked;b.onclick=()=>ask(q);list.append(b)}log.append(list);
 for(const t of d.turns){log.append(node('div','question',t.question));if(t.answer)reply(t.answer)}
 if(d.busy)log.append(node('p','','正在处理，请稍候…'));log.scrollTop=log.scrollHeight;
 const alert=$('.alert');alert.replaceChildren();if(d.error){const b=node('button','',d.retryLabel);b.onclick=()=>send('retry');alert.append(document.createTextNode(d.error),b)}
 send('rendered');
});</script></body></html>`;

export default function Preview({state,busy,error,retryLabel,retry,send}:Props){
  const ref=useRef<HTMLIFrameElement>(null);
  const [ready,setReady]=useState(false);
  const scope=JSON.stringify(state.scope);
  const trace=state.task?.scope.session_id===state.scope.session_id?state.task.trace_id:state.trace_id;
  const rendered=useRef('');
  useEffect(()=>{
    if(!ready)return;
    const start=performance.now();
    function receive(e:MessageEvent){
      if(e.source!==ref.current?.contentWindow||e.origin!=='null'||e.data?.scope!==scope||e.data.trace!==trace)return;
      if(e.data.type==='rendered'&&rendered.current!==trace){
        rendered.current=trace;
        console.info(JSON.stringify({trace_id:trace,step:'sandbox',latency_ms:Math.round(performance.now()-start),tokens_in:0,tokens_out:0,status:'ok'}));
      }
      if(busy)return;
      if(e.data.type==='ask'&&typeof e.data.text==='string'&&e.data.text.length<=1200)send(e.data.text);
      if(e.data.type==='retry'&&error)retry();
    }
    window.addEventListener('message',receive);
    ref.current?.contentWindow?.postMessage({type:'render',scope,trace,config:state.config,turns:state.turns,review:state.review||'待复核',busy,error,retryLabel,locked:state.review==='已退回'||!!busy||retryLabel==='重试发送'},'*');
    return()=>window.removeEventListener('message',receive);
  },[state,busy,error,retryLabel,scope,trace,ready,send,retry]);
  return <iframe ref={ref} sandbox="allow-scripts" referrerPolicy="no-referrer" title="客服应用隔离预览" onLoad={()=>setReady(true)} srcDoc={frame}/>;
}
