import { useRef, useState } from 'react';

type Activity =
  | {kind:'drill';correct:boolean}
  | {kind:'reading'|'writing'|'context'};
type Entry = Activity & {id:string};

async function saveEntry(entry:Entry) {
  const response = await fetch('/api/words/progress', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(entry),
    signal:AbortSignal.timeout(5000),
  });
  if(!response.ok)throw Error('学习记录保存失败');
  window.dispatchEvent(new Event('english-learning-progress-changed'));
}

export function useEnglishProgressRecorder() {
  const [failed,setFailed]=useState<Entry[]>([]);
  const [retrying,setRetrying]=useState(false);
  const retryActive=useRef(false);

  function record(activity:Activity) {
    const entry={...activity,id:crypto.randomUUID()};
    void saveEntry(entry).catch(()=>setFailed(entries=>[...entries,entry]));
  }

  async function retry() {
    if(retryActive.current||!failed.length)return;
    retryActive.current=true;
    setRetrying(true);
    try{
      const saved=await Promise.allSettled(failed.map(saveEntry));
      const savedIds=new Set(failed.filter((_,index)=>saved[index].status==='fulfilled').map(entry=>entry.id));
      setFailed(entries=>entries.filter(entry=>!savedIds.has(entry.id)));
    }finally{
      retryActive.current=false;
      setRetrying(false);
    }
  }

  return {record,failed:failed.length,retrying,retry};
}

export function EnglishProgressSaveNotice({progress}: {progress:ReturnType<typeof useEnglishProgressRecorder>}) {
  if(!progress.failed)return null;
  return <div className="study-actions">
    <p className="quiet-text" role="status">有 {progress.failed} 条学习记录待保存。</p>
    <button type="button" className="quiet" disabled={progress.retrying} onClick={()=>void progress.retry()}>
      {progress.retrying?'正在重试…':'重试记录'}
    </button>
  </div>;
}
