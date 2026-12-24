import type {Report,Task} from '@/lib/studio';
const names:Record<string,string>={queued:'排队中',running:'模型处理中',done:'已完成',failed:'已降级'};
export default function TracePanel({task,report}:{task?:Task;report?:Report}){
  const s=task?.stats;
  return <details className="trace"><summary>运行追踪 · {task?names[task.phase]:'会话概览'}<span>{report?`估算 ¥${(report.session_cost/1e6).toFixed(5)}`:'展开'}</span></summary>
    {task&&s&&<><p>任务：{task.task_id}</p><p>Trace：{task.trace_id}</p>
    <p>入队深度 {s.depth} · 等待 {s.wait_ms} ms · 模型 {s.model_ms} ms · 重试 {s.retries} 次</p>
    <p>输入 {s.tokens_in} / 输出 {s.tokens_out} Token · {s.tier||'未调用'} · ¥{(s.cost/1e6).toFixed(5)}（模拟单价{s.estimated?'，含估算':''}）</p>
    {s.truncated&&<p>会话成本达到阈值，已缩短上下文。</p>}{s.code&&<p>{s.code} · {s.error}</p>}</>}
    {report&&<p>会话最近 {report.count} 次 · 失败率 {Math.round(100*report.failed/Math.max(1,report.count))}% · 平均 {report.average} ms · 重试 0/1/2 次分布 {report.retries.join('/')} · 不确定回答 {report.uncertain} 次{report.short?' · 回答长度骤降':''}</p>}
    {!report&&!task&&<p>生成后显示排队、调用、重试、失败率与会话成本。</p>}
  </details>;
}
