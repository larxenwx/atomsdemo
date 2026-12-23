import {useEffect,useState,useRef} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUpRight, Bot, Send, RotateCw} from 'lucide-react';
import type {Studio,Turn} from '@/lib/studio';
import styles from './chat.css?raw';

type Props={state:Studio; busy:string; error:string; retryLabel:string; retry:()=>void; send:(question:string)=>void};
const documentSource=`<!DOCTYPE html><html lang="zh-CN"><head><style>${styles}</style></head><body></body></html>`;
export default function Preview(props:Props){
  const [body,setBody]=useState<HTMLElement|null>(null);
  return <><iframe title="客服应用预览" sandbox="allow-same-origin" srcDoc={documentSource} onLoad={event=>setBody(event.currentTarget.contentDocument?.body??null)}/>{body&&createPortal(<Chat {...props}/>,body)}</>;
}
function Exchange({turn}:{turn:Turn}){
  return <><div className="question">{turn.question}</div>{turn.answer&&<div className="row"><span className="avatar"><Bot/></span><div className="bubble">{turn.answer}</div></div>}</>;
}
function Chat({state,busy,error,retryLabel,retry,send}:Props){
  const [text,setText]=useState('');
  const log=useRef<HTMLDivElement>(null);
  const {config,turns}=state;
  const locked=Boolean(busy)||!state.revision||retryLabel==='重试发送';
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[turns,busy,error]);
  function submit(){if(!locked&&text.trim()){send(text.trim());setText('')}}
  return <main style={{'--accent':config.color} as React.CSSProperties}>
    <header><div><h1>{config.title}</h1><span><i/>{state.revision?'在线':'连接中'}</span></div><img src="/assistant.svg" alt=""/></header>
    <div className="log" ref={log} role="log">
      <div className="row"><span className="avatar"><Bot size={23}/></span><div className="bubble">{config.welcome}</div></div>
      <div className="suggestions"><small>您可以这样问</small>{config.questions.map(q=><button key={q} disabled={locked} onClick={()=>send(q)}>{q}<ArrowUpRight size={16}/></button>)}</div>
      {turns.map(turn=><Exchange key={turn.uid} turn={turn}/>)}
      {busy&&<p role="status">{busy==='chat'?'客服正在回复…':busy==='generate'?'正在生成客服应用…':'正在恢复工作区…'}</p>}
    </div>
    {error&&<div className="alert" role="alert">{error}<button disabled={!!busy} onClick={retry}><RotateCw size={14}/>{retryLabel}</button></div>}
    <footer><div className="input"><input aria-label="咨询问题" maxLength={1200} value={text} disabled={locked} placeholder="请输入您的问题…" onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)submit()}}/><button aria-label="发送" disabled={locked||!text.trim()} onClick={submit}><Send size={19}/>发送</button></div></footer>
  </main>;
}
