import { useEffect, useRef, useState } from 'react';
import { BookOpen, FileText } from 'lucide-react';
import { api, APIError, message, type Word, type WordOccurrence } from './api';
import { learningChoice, modelLabel, requestEnglishDraft } from './EnglishAISettings';
import { EnglishProgressSaveNotice, useEnglishProgressRecorder } from './EnglishProgressRecorder';

export type WordField = 'meaning' | 'partOfSpeech' | 'collocations' | 'context' | 'explanation';
export const wordFieldLabels: Record<WordField,string> = {
  meaning:'通用释义', partOfSpeech:'词性', collocations:'常见搭配', context:'补充语境', explanation:'语境释义',
};

export function DraftButton({term, excerpt='', field, disabled, generated}: {
  term: string; excerpt?: string; field: string; disabled?: boolean; generated: (text:string,model:string)=>void;
}) {
  const controller = useRef<AbortController|undefined>(undefined);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const choice = learningChoice(field);
  useEffect(()=>()=>controller.current?.abort(),[]);

  async function run() {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError('');
    try {
      const draft = await requestEnglishDraft(term,excerpt,field,choice,request.signal);
      if (!request.signal.aborted) generated(draft.text,draft.model);
    } catch (err) {
      if (!request.signal.aborted) setError(message(err));
    } finally {
      controller.current = undefined;
      setBusy(false);
    }
  }

  return <div className="english-ai-action">
    <div className="study-actions">
      <button className={field==='reading'?'primary':'secondary'} type="button" disabled={busy||disabled||!choice.model||(field==='reading'?!excerpt.trim():!term.trim())} onClick={()=>void run()}>
        {busy?'正在生成…':field==='reading'?'分析句子':'生成 AI 草稿'}
      </button>
      {busy && <button className="quiet" type="button" onClick={()=>controller.current?.abort()}>取消生成</button>}
    </div>
    <p className="quiet-text">{choice.model ? modelLabel(choice) + (field==='reading'?' · 发送所示英文原句':excerpt?' · 发送当前词和所示语境':' · 发送当前词条') : '请先在「设置 → AI 服务」选择模型。'}</p>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

export function wordFieldValue(word:Word,field:WordField, occurrence?:WordOccurrence) {
  switch(field) {
    case 'meaning': return word.meaning;
    case 'partOfSpeech': return word.partOfSpeech||'';
    case 'collocations': return word.collocations||'';
    case 'context': return occurrence?.context||'';
    case 'explanation': return occurrence?.explanation||'';
  }
}

export function WordFieldEditor({word,field,occurrence,onSave,close}: {
  word:Word; field:WordField; occurrence?:WordOccurrence; onSave:(word:Word)=>void; close:()=>void;
}) {
  const [original,setOriginal] = useState(()=>wordFieldValue(word,field,occurrence));
  const [value,setValue] = useState(original);
  const [model,setModel] = useState('');
  const [suggestion,setSuggestion] = useState<{text:string;model:string}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [conflict,setConflict] = useState<string>();
  const excerpt = occurrence?.context || occurrence?.quote || '';
  const path = '/words/'+word.id+(occurrence?'/occurrences/'+occurrence.id:'/fields');
  const draftInput=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{draftInput.current?.focus()},[]);

  async function save() {
    setBusy(true); setError('');
    try {
      const updated = await api<Word>(path,'PATCH',{field,value,original,model});
      onSave(updated);
      close();
    } catch (err) {
      setError(message(err));
      if (err instanceof APIError && err.status===409) {
        try {
          const rows = await api<Word[]>('/words');
          const current = rows.find(row=>row.id===word.id);
          const origin = current?.occurrences?.find(row=>row.id===occurrence?.id);
          if (current && (!occurrence || origin)) setConflict(wordFieldValue(current,field,origin));
          else setError('该词条或出处已变更，你可以复制下方草稿。');
        } catch { setError('记录已更新，暂时无法读取已保存内容。'); }
      }
    } finally { setBusy(false); }
  }

  return <section className="english-surface english-inline-editor" aria-label={'编辑'+wordFieldLabels[field]}>
    <h3>编辑{wordFieldLabels[field]} · {word.term}</h3>
    <form className="form english-field" onSubmit={e=>{e.preventDefault();void save()}}>
      {occurrence && <div className="english-quote"><small>{occurrence.paperTitle} · 第 {occurrence.page} 页</small>
        <p>{field==='context'?occurrence.quote:excerpt}</p></div>}
      <label>{wordFieldLabels[field]}草稿<textarea ref={draftInput} rows={5} maxLength={occurrence?1800:4800} value={value} onChange={e=>setValue(e.target.value)}/></label>
      {field!=='context' && <DraftButton term={word.term} excerpt={field==='explanation'?excerpt:''} field={field} disabled={busy}
        generated={(text,usedModel)=>setSuggestion({text,model:usedModel})}/>}
      {suggestion && <div className="english-quote">
        <strong>AI 建议</strong><p>{suggestion.text}</p>
        <button className="secondary" type="button" onClick={()=>{setValue(suggestion.text);setModel(suggestion.model);setSuggestion(undefined)}}>采用建议</button>
      </div>}
      {model && <p className="quiet-text">AI 草稿 · {model}</p>}
      {conflict!==undefined && <div className="english-quote">
        <strong>当前保存的内容</strong><p>{conflict||'空白'}</p>
        <button className="secondary" type="button" onClick={()=>{setOriginal(conflict);setConflict(undefined);setError('')}}>与上方草稿核对后继续编辑</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="secondary" type="button" disabled={busy} onClick={()=>{
          if(value===original||window.confirm('放弃本次尚未保存的编辑？'))close();
        }}>取消编辑</button>
        <button className="primary" type="submit" disabled={busy||conflict!==undefined||value.trim()===original.trim()&&!model}>确认保存</button>
      </div>
    </form>
  </section>;
}

export function EnglishReading({initial='',paperLabel,workspace,settings}: {
  initial?:string;paperLabel?:string;workspace?:boolean;settings?:()=>void;
}) {
  const [excerpt,setExcerpt] = useState(initial);
  const [answer,setAnswer] = useState<{input:string;text:string;model:string}>();
  const progress = useEnglishProgressRecorder();
  return <section className={workspace?'english-exercise-grid english-editor-workspace':'english-sheet'}>
    <div className={workspace?'english-surface english-input-panel':undefined}>
      {paperLabel && <p className="quiet-text">{paperLabel}</p>}
      <div className="form"><label>英文原句<textarea lang="en" rows={workspace?7:5} maxLength={1800} value={excerpt}
        placeholder="粘贴要分析的英文句子" onChange={e=>setExcerpt(e.target.value)}/></label></div>
      <div className="english-input-meta"><span>{excerpt.length} / 1800</span>
        {settings&&!learningChoice('reading').model&&<button type="button" className="quiet" onClick={settings}>配置精读模型</button>}
      </div>
      <DraftButton key={excerpt} term="" excerpt={excerpt} field="reading" generated={(text,model)=>{
        setAnswer({input:excerpt,text,model});
        progress.record({kind:'reading'});
      }}/>
      <EnglishProgressSaveNotice progress={progress}/>
    </div>
    <div className={workspace?'english-surface english-output-panel':undefined} aria-live="polite">
      {workspace&&<h3><BookOpen size={18}/>句子分析</h3>}
      {answer && (workspace || answer.input===excerpt) ? <>
        {answer.input!==excerpt&&<p className="english-result-note">以下分析对应上次提交的原句。</p>}
        <p className="english-response">{answer.text}</p><small className="quiet-text">AI 生成 · {answer.model}</small>
      </>:workspace&&<div className="english-output-empty"><FileText size={29}/><p>分析完成后，这里会显示句子主干、修饰关系和释义。</p></div>}
    </div>
  </section>;
}
