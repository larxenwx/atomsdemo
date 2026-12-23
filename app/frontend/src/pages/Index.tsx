import {useEffect,useState,useRef} from 'react';
import {Activity,Clock3,Coins,Lightbulb,Sparkles,LoaderCircle,ChevronDown,CircleAlert,RotateCw} from 'lucide-react';
import Preview from '@/components/Preview';
import {api,example,initial,type Studio,type Turn} from '@/lib/studio';
import './studio.css';
import './generator.css';

type Action='load'|'generate'|'chat'|'draft';
export default function Index(){
  const [state,set]=useState(initial);
  const [busy,setBusy]=useState('load');
  const [failure,fail]=useState<{action:Action; message:string}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const [dirty,mark]=useState(false);
  const pending=useRef(Promise.resolve());
  const {scenario,faq,metrics,turns,revision}=state;
  const retryLabel=failure?{load:'重新连接',chat:'重试发送',generate:'重试生成',draft:'重试保存'}[failure.action]:'';
  async function load(){
    setBusy('load');fail(null);
    try{
      const data=await api<Studio>('load');
      if(!data.revision||!data.config)throw new Error();
      set(data);
      if(data.generated&&data.turns.length&&!data.turns.at(-1)?.answer)fail({action:'chat',message:'上次回复未完成'});
      else if(data.metrics?.error)fail({action:'generate',message:data.metrics.error});
    }catch{fail({action:'load',message:'云端工作区连接失败，请检查网络和浏览器存储权限'})}
    finally{setBusy('')}
  }
  useEffect(()=>{void load()},[]);
  useEffect(()=>{
    if(busy!=='generate')return;
    const started=Date.now();
    setElapsed(0);
    const timer=setInterval(()=>setElapsed((Date.now()-started)/1000),100);
    return()=>clearInterval(timer);
  },[busy]);
  useEffect(()=>{
    if(!dirty||busy||!revision)return;
    const timer=setTimeout(()=>{
      pending.current=pending.current.then(async()=>{
        try{await api('draft',{scenario,faq});fail(old=>old?.action==='draft'?null:old)}
        catch{fail(old=>old??{action:'draft',message:'草稿未保存，请检查网络'})}
      });mark(false);
    },400);
    return()=>clearTimeout(timer);
  },[dirty,busy,revision,scenario,faq]);
  function edit(changes:Partial<Studio>){set(s=>({...s,...changes}));mark(true)}
  async function generate(){
    if(busy||!scenario.trim()||!revision)return;
    const start=Date.now();setBusy('generate');fail(null);mark(false);
    await pending.current;
    try{
      const result=await api<Studio>('generate',{scenario,faq});
      if(!result.metrics)throw new Error();
      set(s=>({...s,...result,turns:result.metrics?.error?s.turns:[]}));
      if(result.metrics.error)fail({action:'generate',message:result.metrics.error});
    }catch{
      const message='生成失败，请检查网络或云服务';
      set(s=>({...s,metrics:{seconds:(Date.now()-start)/1000,tokens:Math.ceil((scenario.length+faq.length)/2),error:message}}));fail({action:'generate',message});
    }finally{setBusy('')}
  }
  async function send(question:string,retry?:Turn){
    if(busy||!question.trim()||!revision)return;
    const item=retry??{uid:crypto.randomUUID(),question,answer:''};
    if(!retry)set(s=>({...s,turns:[...s.turns,item]}));
    setBusy('chat');fail(null);await pending.current;
    try{
      const result=await api<{answer:string;error:string}>('chat',{revision,faq,question,uid:item.uid});
      if(!result.answer)fail({action:'chat',message:result.error||'未收到客服回复'});
      else set(s=>({...s,turns:s.turns.map(t=>t.uid===item.uid?{...t,answer:result.answer}:t)}));
    }catch{fail({action:'chat',message:'发送失败，请检查网络'})}finally{setBusy('')}
  }
  function retry(){
    const last=turns.at(-1);
    if(failure?.action==='chat'&&last)void send(last.question,last);
    if(failure?.action==='load')void load();
    if(failure?.action==='generate')void generate();
    if(failure?.action==='draft'){fail(null);mark(true)}
  }
  const status=busy==='generate'?'生成中':metrics?metrics.error?'生成失败':'生成成功':'待生成';
  const disabled=!!busy||!revision;
  const generating=busy==='generate';
  const error=failure?.message||metrics?.error;
  const showChat=state.generated&&!generating;
  const failed=failure?.action==='load'||failure?.action==='generate';
  const canGenerate=!disabled&&!!scenario.trim();
  return <div className="studio">
    <header className="top"><div className="bar">
      <h1><span className="brand"><Sparkles size={24}/></span>智能客服应用生成器</h1>
      <div className="metrics" role="status">
        <span className={'badge '+(generating?'':metrics?.error?'bad':state.generated?'ok':'')}><Activity/>{status}</span>
        <span><Clock3/>生成耗时 <b>{generating?elapsed.toFixed(1)+' s':metrics?metrics.seconds.toFixed(2)+' s':'—'}</b></span>
        <span title="最近一次生成的输入与输出字符数除以二"><Coins/>Token 粗估 <b>{!generating&&metrics?'≈ '+metrics.tokens:'—'}</b></span>
      </div>
    </div>
    {!generating&&error&&<div className="notice" role="alert"><CircleAlert size={17}/>最近错误：{error}{failure&&<button onClick={retry} disabled={!!busy}>{retryLabel}</button>}</div>}
    </header>
    <main className="workspace">
      <section className="panel setup">
        <h2><strong>1</strong>描述客服场景</h2>
        <div className="fields">
          <div className="field">
            <div className="label"><label htmlFor="scenario">客服需求 <em>*</em></label><button className="sample" disabled={disabled} onClick={()=>edit({scenario:example})}><Lightbulb size={16}/>示例需求</button></div>
            <div className="box"><textarea id="scenario" disabled={disabled} placeholder={example} value={scenario} maxLength={1000} onChange={e=>edit({scenario:e.target.value})}/><small>{scenario.length} / 1000</small></div>
          </div>
          <button className="generate" disabled={!canGenerate} onClick={generate}>{generating?<LoaderCircle className="animate-spin"/>:<Sparkles/>}{generating?'正在生成…':failure?.action==='generate'?'重试生成':'生成客服应用'}</button>
          <details><summary>FAQ / 知识库 <span>{faq?'已填写':'选填'}</span><ChevronDown size={17}/></summary>
            <div className="box"><textarea id="faq" aria-label="FAQ / 知识库" disabled={disabled} placeholder="粘贴常见问答，客服将优先依据这些内容回复。" value={faq} maxLength={6000} onChange={e=>edit({faq:e.target.value})}/><small>{faq.length} / 6000</small></div>
          </details>
        </div>
      </section>
      <section className="panel preview"><h2><strong>2</strong>应用预览{showChat&&<span className="tag">{metrics?.error?'上次生成的应用':'可直接对话'}</span>}</h2>
        {showChat?<Preview key={revision} state={state} busy={busy} send={send} error={failure?.message??''} retryLabel={retryLabel} retry={retry}/>:
          <div className="canvas" role="status">
            {failed?<CircleAlert size={48} color="#b42318"/>:<img src="/assistant.svg" alt=""/>}
            <h3>{generating?'正在生成客服应用':failed?failure.action==='load'?'工作区连接失败':'生成失败':'等待生成客服应用'}</h3>
            <p>{generating?'正在配置客服角色、欢迎语和快捷问题…':failed?failure.message:'输入一句客服需求，点击「生成客服应用」后即可在这里试聊。'}</p>
            {failed&&<button className="sample" onClick={retry} disabled={failure.action==='generate'&&!canGenerate}><RotateCw size={16}/>{retryLabel}</button>}
          </div>}
      </section>
    </main>
  </div>;
}
