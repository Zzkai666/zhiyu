import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { api, APIError, message, type Word } from './api';
import { learningChoice, modelLabel, requestProfilePreview, type ProfilePreview } from './EnglishAISettings';

export function EnglishProfileRefresh({word,update,settings}: {
  word:Word;update:(word:Word)=>void;settings:()=>void;
}) {
  const [preview,setPreview]=useState<ProfilePreview>();
  const [selected,setSelected]=useState<string[]>([]);
  const [replaceProtected,setReplaceProtected]=useState(false);
  const [busy,setBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const request=useRef<AbortController|undefined>(undefined);
  const submitted=useRef(false);
  const resultHeading=useRef<HTMLHeadingElement>(null);
  const choice=learningChoice('meaning');
  const outdated=Boolean(preview&&preview.revision!==word.revision);
  const hasProtected=preview?.changes.some(item=>item.protected&&selected.includes(item.key))||false;

  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(preview)resultHeading.current?.focus()},[preview]);

  async function refreshConflict(err:unknown) {
    if(err instanceof APIError&&err.status===409){
      const fresh=await api<Word>('/words/'+word.id).catch(()=>undefined);
      if(fresh)update(fresh);
    }
  }

  async function generate() {
    if(request.current||submitted.current)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);setError('');setStatus('');setPreview(undefined);
    setSelected([]);setReplaceProtected(false);
    try{
      const result=await requestProfilePreview(word,controller.signal);
      if(!controller.signal.aborted)setPreview(result);
    }catch(err){
      if(!controller.signal.aborted){setError(message(err));await refreshConflict(err)}
    }finally{request.current=undefined;setBusy(false)}
  }

  async function apply() {
    if(!preview||outdated||!selected.length||(hasProtected&&!replaceProtected)||submitted.current)return;
    submitted.current=true;setSaving(true);setError('');
    try{
      const next=await api<Word>('/words/'+word.id+'/profile-preview','PATCH',{
        revision:preview.revision,draft:preview.draft,selected,replaceProtected,
      });
      update(next);setStatus(`已保存 ${selected.length} 项词典更新`);setPreview(undefined);setSelected([]);
    }catch(err){setError(message(err));await refreshConflict(err)}
    finally{submitted.current=false;setSaving(false)}
  }

  return <section className="english-profile-refresh" aria-label="词典更新">
    <div className="study-actions">
      <button className="secondary" type="button" disabled={busy||saving} onClick={()=>choice.model?void generate():settings()}>
        <RotateCcw size={15}/>{busy?'正在生成词典…':preview?'重新生成对照':'重新生成整条词典'}
      </button>
      {busy&&<button className="quiet" onClick={()=>{request.current?.abort();setStatus('已取消词典生成')}}>取消生成</button>}
    </div>
    {busy&&<p className="quiet-text" role="status">{modelLabel(choice)} · 仅发送词条</p>}
    {status&&<p role="status">{status}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {preview&&<section className="english-surface english-profile-comparison" aria-labelledby="profile-updates-title">
      <header><h3 id="profile-updates-title" tabIndex={-1} ref={resultHeading}>词典更新对照</h3>
        <p className="quiet-text">{preview.draft.model} · {preview.changes.length} 项变化</p></header>
      {outdated&&<p role="alert" className="error">词条在生成后更新了，请重新生成对照。</p>}
      {preview.changes.length===0?<p>这次生成未发现要更新的内容。</p>:<div className="english-profile-changes">
        {preview.changes.map((item,index)=><section key={item.key} className="english-profile-change">
          <div className="english-profile-change-title">
            <label><input type="checkbox" disabled={saving||outdated} checked={selected.includes(item.key)}
              onChange={event=>{
                const checked=event.target.checked;
                setSelected(rows=>checked?[...rows,item.key]:rows.filter(key=>key!==item.key));
                if(item.protected)setReplaceProtected(false);
              }}/><span>{item.label}</span><span className="sr-only"> 第 {index+1} 项</span></label>
            {item.protected&&<small>已校订或确认</small>}
          </div>
          <dl className="english-profile-columns">
            <div><dt>当前内容</dt><dd>{item.before.filter(Boolean).join('\n')||'空白'}</dd></div>
            <div><dt>AI 建议</dt><dd>{item.after.filter(Boolean).join('\n')||'空白'}</dd></div>
          </dl>
        </section>)}
      </div>}
      <footer className="english-profile-footer">
        {hasProtected&&<label className="english-profile-ack"><input type="checkbox" disabled={outdated||saving}
          checked={replaceProtected} onChange={event=>setReplaceProtected(event.target.checked)}/>确认替换已勾选的校订或确认项</label>}
        <div className="study-actions">
          <button className="quiet" disabled={saving} onClick={()=>setPreview(undefined)}>关闭对照</button>
          {preview.changes.length>0&&<button className="primary" disabled={saving||outdated||!selected.length||(hasProtected&&!replaceProtected)}
            onClick={()=>void apply()}>保存所选更新（{selected.length}）</button>}
        </div>
      </footer>
    </section>}
  </section>;
}
