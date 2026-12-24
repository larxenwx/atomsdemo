import {useState} from 'react';
import {api,explain,type Turn} from '@/lib/studio';

type History={title:string;welcome:string;questions:string[];scenario:string;faq:string;turns:Turn[]};

export default function Archive(){
  const [history,setHistory]=useState<History>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  async function read(){
    setLoading(true);setError('');
    try{setHistory(await api<History>('archive'))}
    catch(e){setError(explain(e,'旧工作区暂时无法读取，请稍后重试。'))}
    finally{setLoading(false)}
  }
  return <details className="trace" onToggle={e=>{if(!e.currentTarget.open)setHistory(undefined)}}>
    <summary>历史工作区 · 只读</summary>
    <p>使用原密钥查看旧应用和对话，不覆盖当前工作区。</p>
    {!history&&<p><button className="sample" disabled={loading} onClick={read}>{loading?'读取中…':'读取历史记录'}</button></p>}
    {error&&<p role="alert">{error}</p>}
    {history&&<div style={{maxHeight:360,overflow:'auto',whiteSpace:'pre-wrap'}}>
      <p><b>{history.title||'旧工作区'}</b></p><p>需求：{history.scenario||'未填写'}</p><p>FAQ：{history.faq||'未填写'}</p>
      {history.welcome&&<p>AI 生成 · {history.welcome}</p>}
      {history.questions?.map((q,i)=><p key={i}>{q}</p>)}
      {history.turns.map((t,i)=><div key={i}><p>提问：{t.question}</p><p>AI 回复：{t.answer||'未完成'}</p></div>)}
      {!history.turns.length&&<p>暂无历史对话</p>}
    </div>}
  </details>;
}
