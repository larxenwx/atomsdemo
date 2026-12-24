import {useEffect,useRef,useState} from 'react';
import {Activity, Clock3, Coins, Lightbulb, Sparkles, LoaderCircle, ChevronDown, CircleAlert, RotateCw, Crown, LockKeyhole, LogOut} from 'lucide-react';
import {useAuth} from '@/contexts/AuthContext';
import Preview from '@/components/Preview';
import {api,explain,example,initial,type Studio,type Turn} from '@/lib/studio';
import type {Access,Task} from '@/lib/studio';

import AppLibrary from '@/components/AppLibrary';
import TracePanel from '@/components/TracePanel';
import './governance.css';
import './studio.css';
import './generator.css';
import './membership.css';

type Action='load'|'generate'|'chat'|'draft';
type Loaded=Studio & {access:Access};
const dateCN=(seconds:number)=>new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export default function Index(){
  const {user,loading}=useAuth();
  return <Workspace key={user?.id||'visitor'} loading={loading}/>;
}

function Workspace({loading}:{loading:boolean}){
  const {user,login,logout}=useAuth();
  const [state,set]=useState(initial);
  const [access,grant]=useState<Access>();
  const [busy,setBusy]=useState(user?'load':'');
  const [failure,fail]=useState<{action:Action; message:string}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const [dirty,mark]=useState(false);
  const [paying,pay]=useState(false);
  const [notice,inform]=useState('');
  const [confirm,ask]=useState(false);
  const order=useRef('');
  const request=useRef({key:'',uid:''});
  const [tracking,track]=useState('');
  const [live,show]=useState<Task>();
  const [tuning,tune]=useState(false);
  const [instruction,describe]=useState('');
  const pending=useRef(Promise.resolve());
  const started=useRef(false);
  const {scenario,faq,metrics,turns,revision}=state;
  const retryLabel=failure?{load:'重新连接',chat:'重试发送',generate:'重试生成',draft:'重试保存'}[failure.action]:'';
  const member=!!access?.member;
  const [boundary,showBoundary]=useState('');
  const used=!!access&&!member&&!access.remaining&&!request.current.uid;
  const generating=busy==='generate';
  const disabled=loading||!!busy||!!state.active||paying||!!user&&!revision;
  const canGenerate=!disabled&&(!user||!!scenario.trim())&&(!tuning||!!instruction.trim());

  async function refreshAccess(){
    if(!user||!revision)return;
    try{
      const current=await api<Access>('status');
      grant(current);
      if(!current.member)tune(false);

    }catch{inform('未能刷新会员状态，请稍后重试。')}
  }
  function restore(data:Loaded){
    request.current={key:'',uid:''};mark(false);tune(false);describe('');showBoundary('');fail(null);
    set(data);grant(data.access);show(undefined);track(data.active||'');
    if(!data.active&&data.generated&&data.turns.length&&!data.turns.at(-1)?.answer)fail({action:'chat',message:'上次回复未完成'});
    else if(data.metrics?.error&&data.task?.stats.code==='UNSUPPORTED_SCOPE')showBoundary(data.metrics.error);
    else if(data.metrics?.error)fail({action:'generate',message:data.metrics.error});
  }
  async function load(){
    if(!user)return;
    setBusy('load');fail(null);
    try{
      const data=await api<Loaded>('load');
      if(!data.revision||!data.access)throw new Error();
      restore(data);
    }catch(e){fail({action:'load',message:explain(e,'工作区连接失败，请检查登录状态或网络')})}
    finally{setBusy('')}
  }
  useEffect(()=>{if(user&&!started.current){started.current=true;void load()}},[user]);
  useEffect(()=>{
    if(!tracking||!revision)return;
    let stopped=false, timer:number;
    async function poll(){
      try{
        const task=await api<Task>('task',{uid:tracking,revision,scope:state.scope});
        if(stopped)return;
        show(task);
        if(['done','failed'].includes(task.phase)){
          if(state.active)void load();
          return;
        }
      }catch{if(state.active&&!stopped){void load();return}}
      if(!stopped)timer=window.setTimeout(poll,1800);
    }
    timer=window.setTimeout(poll,1200);
    return()=>{stopped=true;clearTimeout(timer)};
  },[tracking,revision,state.scope,state.active]);
  useEffect(()=>{
    if(!user||!revision)return;
    const refresh=()=>{if(!busy&&!paying)void refreshAccess()};
    const timer=setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    return()=>{clearInterval(timer);window.removeEventListener('focus',refresh)};
  },[user,revision,busy,paying]);
  useEffect(()=>{
    if(!generating)return;
    const start=Date.now();setElapsed(0);
    const timer=setInterval(()=>setElapsed((Date.now()-start)/1000),100);
    return()=>clearInterval(timer);
  },[generating]);
  useEffect(()=>{
    if(!dirty||busy||!revision)return;
    const timer=setTimeout(()=>{
      pending.current=pending.current.then(async()=>{
        try{await api('draft',{scenario,faq,revision,scope:state.scope});fail(old=>old?.action==='draft'?null:old)}
        catch(e){fail(old=>old??{action:'draft',message:explain(e,'草稿未保存，请检查网络')})}
      });mark(false);
    },400);
    return()=>clearTimeout(timer);
  },[dirty,busy,revision,scenario,faq,state.scope]);
  function edit(changes:Partial<Studio>){showBoundary('');set(s=>({...s,...changes}));mark(true)}
  async function signIn(){
    try{await login()}catch{inform('登录未完成，请重试。')}
  }
  async function purchase(){
    if(!user)return signIn();
    ask(true);inform('');
  }
  async function simulate(){
    pay(true);order.current ||= crypto.randomUUID();
    try{
      grant(await api<Access>('simulate',{uid:order.current}));
      order.current='';ask(false);inform('模拟 VIP 已生效，未产生真实扣款。');
    }catch(e){inform(explain(e,'模拟开通结果未知，请使用原请求重试。'))}
    finally{pay(false)}
  }
  async function review(approved:boolean){
    setBusy('review');
    try{
      const result=await api<{review:string}>('review',{scope:state.scope,revision,trace:state.trace_id,approved});
      set(s=>({...s,review:result.review}));inform('');
    }catch(e){inform(explain(e,'复核未完成，请重试。'))}finally{track('');show(undefined);setBusy('')}
  }
  async function generate(){
    if(!canGenerate)return;
    showBoundary('');
    if(!user){await signIn();return}
    if(used||tuning&&!member){await purchase();return}
    const start=Date.now();setBusy('generate');fail(null);mark(false);
    await pending.current;
    try{
      const fields={scenario,faq,revision,scope:state.scope,tuning,instruction:tuning?instruction:''};
      const key=JSON.stringify(fields);
      if(request.current.key!==key)request.current={key,uid:crypto.randomUUID()};
      const {uid}=request.current;track(uid);show(undefined);
      const result=await api<Loaded>('generate',{...fields,uid});
      if(!result.metrics||!result.access)throw new Error();
      grant(result.access);
      set(s=>({...s,...result,turns:result.metrics?.error||tuning?s.turns:[]}));
      if((result as Loaded & {code?:string}).code==='UNSUPPORTED_SCOPE'){showBoundary(result.metrics.error);request.current={key:'',uid:''};return}
      if(result.metrics.error)fail({action:'generate',message:result.metrics.error});
      else {request.current={key:'',uid:''};describe('')}
    }catch(e){
      const message=explain(e,'生成失败，请检查网络或云服务');
      if(message.includes('UNSUPPORTED_SCOPE')){showBoundary(message.split(' · ')[0]);request.current={key:'',uid:''};return}
      set(s=>({...s,metrics:{seconds:(Date.now()-start)/1000,tokens:Math.ceil((scenario.length+faq.length)/2),error:message}}));fail({action:'generate',message});void refreshAccess();
    }finally{track('');show(undefined);setBusy('')}
  }
  async function send(question:string,retry?:Turn){
    if(disabled||state.review==='已退回'||!question.trim()||!revision)return;
    const item=retry??{uid:crypto.randomUUID(),question,answer:''};
    if(!retry)set(s=>({...s,turns:[...s.turns,item]}));
    setBusy('chat');fail(null);await pending.current;
    try{
      track(item.uid);show(undefined);
      const result=await api<Pick<Loaded,'task'|'report'|'access'> & {answer:string;error:string}>('chat',{revision,scope:state.scope,question,uid:item.uid});
      grant(result.access);set(s=>({...s,task:result.task,report:result.report}));
      if(!result.answer)fail({action:'chat',message:result.error||'未收到客服回复'});
      else set(s=>({...s,turns:s.turns.map(t=>t.uid===item.uid?{...t,answer:result.answer}:t)}));
    }catch(e){fail({action:'chat',message:explain(e,'发送失败，请检查网络')})}finally{track('');show(undefined);setBusy('')}
  }
  function retry(){
    const last=turns.at(-1);
    if(failure?.action==='chat'&&last)void send(last.question,last);
    if(failure?.action==='load')void load();
    if(failure?.action==='generate')void generate();
    if(failure?.action==='draft'){fail(null);mark(true)}
  }
  const status=boundary?'不支持此需求':generating?'生成中':metrics?metrics.error?'生成失败':'生成成功':'待生成';
  const error=failure?.message||(!boundary&&metrics?.error);
  const showChat=state.generated&&!generating;
  const failed=failure?.action==='load'||failure?.action==='generate';
  return <div className="studio">
    <header className="top"><div className="bar">
      <h1><span className="brand"><Sparkles size={24}/></span>智能客服应用生成器</h1>
      <div className="metrics" role="status">
        <span className={'badge '+(boundary?'bad':generating?'':metrics?.error?'bad':member||state.generated?'ok':'')}><Activity/>{status}</span>
        <span><Clock3/>生成耗时 <b>{generating?elapsed.toFixed(1)+' s':metrics?metrics.seconds.toFixed(2)+' s':'—'}</b></span>
        <span><Coins/>Token 粗估 <b>{!generating&&metrics?'≈ '+metrics.tokens:'—'}</b></span>
        {user?<button title={user.email} disabled={!!busy||paying} onClick={()=>logout().catch(()=>inform('退出失败，请重试'))}><LogOut/>退出登录</button>:<button disabled={loading} className="sample" onClick={signIn}>{loading?'正在检查登录…':'登录'}</button>}
      </div>
    </div>
    {!generating&&error&&<div className="notice" role="alert"><CircleAlert size={17}/>最近错误：{error}{failure&&<button onClick={retry} disabled={!!busy}>{retryLabel}</button>}</div>}
    </header>
    <main className="workspace">
      <section className="panel setup">
        {user&&revision&&<AppLibrary studio={state} disabled={disabled} restore={restore} pending={pending.current} setBusy={setBusy}/>}
        <h2><strong>1</strong>描述客服需求</h2>
        <div className="fields">
          <div className="field">
            <div className="label"><label htmlFor="scenario">客服需求 <em>*</em></label><button className="sample" disabled={disabled||!user} onClick={()=>edit({scenario:example})}><Lightbulb size={16}/>示例需求</button></div>
            <div className="box"><textarea id="scenario" disabled={disabled||!user} placeholder={example} value={scenario} maxLength={1000} onChange={e=>edit({scenario:e.target.value})}/><small>{scenario.length} / 1000</small></div>
          </div>
          <div className="scope-note" role="status">{boundary||'仅支持生成客服配置、预览和 FAQ 问答。不能开发游戏、网站或其他软件，也不交付源码。'}</div>
          <details><summary>FAQ / 知识库 <span>{faq?'已填写':'选填'}</span><ChevronDown size={17}/></summary>
            <div className="box"><textarea id="faq" aria-label="FAQ / 知识库" disabled={disabled||!user} placeholder="填写常见问答，新生成或调优后生效。" value={faq} maxLength={6000} onChange={e=>edit({faq:e.target.value})}/><small>{faq.length} / 6000</small></div>
          </details>
          {state.generated&&<div className="modes"><button disabled={disabled} aria-pressed={!tuning} onClick={()=>tune(false)}>新建应用</button><button disabled={disabled} aria-pressed={tuning} onClick={()=>member?tune(true):inform('调优仅限会员，开通后可保留对话并修改当前应用。')}>{!member&&<LockKeyhole size={14}/>}调优当前应用</button></div>}
          {tuning&&<div className="box"><textarea aria-label="调优要求" maxLength={600} disabled={disabled} placeholder="例如：保留业务范围，改用简短、亲切的语气回答。" value={instruction} onChange={e=>{showBoundary('');describe(e.target.value)}}/></div>}
          <div className="action-area"><button className="generate" disabled={used?disabled:!canGenerate} onClick={used?purchase:generate}>{generating?<LoaderCircle className="animate-spin"/>:<Sparkles/>}{generating?'正在生成…':used?'模拟开通 VIP 继续生成':!user?'登录后生成客服应用':failure?.action==='generate'?'重试生成':tuning?'应用调优':'生成客服应用'}</button>
          <small>{member?'VIP 不限生成和调优次数 · 仍受资源预算限制':access?`今日免费生成剩余 ${access.remaining} / 1 次 · 北京时间零点恢复`:'登录后填写需求 · 每天免费生成 1 次'}</small></div>
          <section className="member-box"><div><b><Crown size={18}/>{member?'VIP 已开通':'升级 VIP'}</b><strong>模拟支付</strong></div>
            <p>{member&&access?`有效期至 ${dateCN(access.expires)}（北京时间）`:'不限生成次数 · 支持持续调优'}</p>
            <div><span>不产生真实扣款</span>{confirm?<><button disabled={disabled} onClick={()=>ask(false)}>取消</button><button disabled={disabled} onClick={simulate}>{paying?'处理中…':'确认模拟 1 个月'}</button></>:<button disabled={disabled} onClick={purchase}>{!user?'登录后体验':member?'模拟续期':'模拟开通'}</button>}</div>
            {notice&&<p role="status">{notice}</p>}
          </section>
          {state.active&&<p role="status">正在恢复任务，完成后自动更新…</p>}
          {user&&<TracePanel task={live||state.task} report={state.report}/>}
        </div>
      </section>
      <section className="panel preview"><h2><strong>2</strong>客服预览{showChat&&<span className="tag">{state.review==='已退回'?'已暂停对话':boundary||metrics?.error?'上次生成的应用':'可直接对话'}</span>}</h2>
        {showChat&&<div className="review"><span>AI 生成 · {state.review||'待复核'}</span><button disabled={disabled||state.review==='已复核'} onClick={()=>review(true)}>复核通过</button><button disabled={disabled||state.review==='已退回'} onClick={()=>review(false)}>退回修改</button></div>}
        {showChat?<Preview key={state.scope.session_id} state={state} busy={busy||(state.active?'running':'')} send={send} error={failure?.message??''} retryLabel={retryLabel} retry={retry}/>:
          <div className="canvas" role="status">
            {failed?<CircleAlert size={48} color="#b42318"/>:<img src="/assistant.svg" alt=""/>}
            <h3>{generating?'正在生成客服应用':failed?failure.action==='load'?'工作区连接失败':'生成失败':boundary?'未生成新客服':'等待生成客服应用'}</h3>
            <p>{generating?'正在配置客服角色、欢迎语和快捷问题…':failed?failure.message:boundary||'描述客服要回答的问题，生成后即可在这里试聊。'}</p>
            {failed&&<button className="sample" onClick={retry} disabled={failure.action==='generate'&&!canGenerate}><RotateCw size={16}/>{retryLabel}</button>}
          </div>}
      </section>
    </main>
  </div>;
}
