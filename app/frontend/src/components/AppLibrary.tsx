import {useEffect,useState} from 'react';
import {Layers,ChevronDown} from 'lucide-react';
import {api,explain,type Studio,type Turn,type Access} from '@/lib/studio';
import './library.css';

type Item={id:string;title:string;readonly:boolean};
type Snapshot={readonly:true;config:{title:string;welcome:string;questions:string[]};turns:Turn[]};
type Loaded=Studio & {access:Access;readonly?:false};
type Props={studio:Studio;disabled:boolean;restore:(data:Loaded)=>void;pending:Promise<void>;setBusy:(v:string)=>void};

export default function AppLibrary({studio,disabled,restore,pending,setBusy}:Props){
  const [expanded,expand]=useState(false);
  const [items,list]=useState<Item[]>();
  const [error,report]=useState('');
  const [snapshot,view]=useState<Snapshot>();
  const {scope,revision,trace_id}=studio;
  useEffect(()=>{
    if(!expanded)return;
    let active=true;
    list(undefined);report('');view(undefined);
    api<{items:Item[]}>('apps',{scope,revision}).then(({items})=>{if(active)list(items)})
      .catch(e=>{if(active)report(explain(e,'列表加载失败，请收起后重试。'))});
    return()=>{active=false};
  },[expanded,scope,revision,trace_id]);
  async function open(app_id:string){
    if(disabled)return;
    setBusy('switch');report('');
    try{
      await pending;
      const data=await api<Snapshot|Loaded>('open',{scope,revision,app_id});
      if(data.readonly===true)view(data);
      else {restore(data);expand(false)}
    }catch(e){report(explain(e,'未能打开应用，请刷新后重试。'))}
    finally{setBusy('')}
  }
  return <section className="app-library">
    <button className="library-toggle" aria-expanded={expanded} onClick={()=>expand(!expanded)}><Layers size={18}/>我创建的应用<span>{studio.generated?studio.config.title:'查看历史'}</span><ChevronDown size={16}/></button>
    {expanded&&<div className="library-body">
      {error&&<p role="alert">{error}</p>}
      {snapshot?<><button className="sample" onClick={()=>view(undefined)}>← 返回列表</button><p>仅保留预览和对话，缺少完整配置，无法继续试聊。</p><b>{snapshot.config.title}</b><p>{snapshot.config.welcome}</p>{snapshot.config.questions.map((q,i)=><p key={i}>{q}</p>)}{snapshot.turns.map(t=><div key={t.uid}><p>问：{t.question}</p><p>答：{t.answer||'未完成'}</p></div>)}</>:<>
        {!items&&!error&&<p>正在读取应用…</p>}
        {items?.length===0&&<p>尚未创建应用，生成成功后会保存在这里。</p>}
        {items?.map(app=><button className="library-item" key={app.id} disabled={disabled||app.id===revision} onClick={()=>open(app.id)}><span>{app.title}<small>#{app.id.slice(0,8)}</small></span><b>{app.id===revision?'当前应用':app.readonly?'只读查看':'打开'}</b></button>)}
        {!!items?.length&&<p>打开应用会切换到它的配置和对话，并替换输入区草稿。</p>}
      </>}
    </div>}
  </section>;
}
