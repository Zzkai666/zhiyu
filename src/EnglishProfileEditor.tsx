import { useEffect, useId, useRef, useState } from 'react';
import { PencilLine } from 'lucide-react';
import { api, APIError, message, type ProfileFieldReview, type Word, type WordProfile } from './api';
import { learningChoice, modelLabel, requestProfileItem } from './EnglishAISettings';

type Target = {field:string;index:number};
type Item = {target:Target;label:string;values:string[];labels:string[];required?:boolean};
const itemKey = ({field,index}:Target)=>`${field}:${index}`;
const equalValues=(left:string[],right:string[])=>left.length===right.length&&left.every((item,index)=>item===right[index]);

function profileItems(profile:WordProfile):Item[] {
  const items:Item[]=[];
  function add(field:string,index:number,label:string,values:string[],labels=[label],required=false) {
    items.push({target:{field,index},label,values,labels,required});
  }
  add('ukPhonetic',0,'英式音标',[profile.ukPhonetic]);
  add('usPhonetic',0,'美式音标',[profile.usPhonetic]);
  profile.senses.forEach((sense,index)=>{
    add('sense',index,`义项 ${index+1} · ${sense.chinese}`,[sense.chinese,sense.english,sense.partOfSpeech,sense.usage],
      ['中文释义','英文释义','义项词性','使用场景'],true);
    add('example',index,`例句 ${index+1} · ${sense.chinese}`,[sense.example,sense.exampleTranslation],['英文例句','例句译文'],true);
  });
  for(const [field,label] of [['collocations','搭配'],['phrases','固定短语'],['synonyms','近义词辨析']] as const){
    const list=profile[field]||[];
    list.forEach((item,index)=>add(field,index,`${label} · ${item.term}`,[item.term,item.note],['英文词或短语','中文说明'],true));
    if(list.length<6)add(field,list.length,`添加${label}`,['',''],['英文词或短语','中文说明'],true);
  }
  for(const [field,label] of [['antonyms','反义词'],['forms','词形'],['derivatives','派生词']] as const){
    const list=profile[field]||[];
    list.forEach((term,index)=>add(field,index,`${label} · ${term}`,[term],[label],true));
    if(list.length<6)add(field,list.length,`添加${label}`,[''],[label],true);
  }
  add('academicUsage',0,'学术用法',[profile.academicUsage]);
  add('wordFormation',0,'构词说明',[profile.wordFormation]);
  add('memoryTip',0,'记忆提示',[profile.memoryTip]);
  return items;
}

function ItemProvenance({item,profile}:{item:Item;profile:WordProfile}) {
  if(!item.values.some(value=>value.trim()))return <p className="quiet-text">待完善</p>;
  const recorded=profile.fieldReviews?.[itemKey(item.target)];
  const label=recorded?.origin==='manual'?'人工编辑':recorded?.confirmed?'已确认':'待核对';
  const model=recorded?.origin==='manual'?'':recorded?.model||profile.model;
  const generated=recorded?.origin==='manual'?'':recorded?.generatedAt||profile.generatedAt;
  const date=new Date(generated||'');
  return <p className="quiet-text">{label}{model&&` · ${model}`}{Number.isFinite(date.getTime())&&` · ${date.toLocaleString('zh-CN')}`}</p>;
}

function ProfileItemForm({word,item,update,settings,dirty}: {
  word:Word;item:Item;update:(word:Word)=>void;settings:()=>void;dirty:(state:boolean)=>void;
}) {
  const [revision,setRevision]=useState(word.revision);
  const [values,setValues]=useState(item.values);
  const [suggestion,setSuggestion]=useState<{values:string[];review:ProfileFieldReview}>();
  const [adopted,setAdopted]=useState<ProfileFieldReview>();
  const [busy,setBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const controlID=useId();
  const request=useRef<AbortController|undefined>(undefined);
  const choice=learningChoice('meaning');
  const outOfDate=revision!==word.revision;
  const changed=!equalValues(values,item.values);
  const confirmed=word.profile?.fieldReviews?.[itemKey(item.target)]?.confirmed;
  useEffect(()=>()=>{request.current?.abort();dirty(false)},[dirty]);

  async function refreshAfterConflict(err:unknown) {
    if(err instanceof APIError&&err.status===409){
      const current=await api<Word>('/words/'+word.id).catch(()=>undefined);
      if(current)update(current);
    }
  }

  async function generate() {
    if(request.current||saving||outOfDate)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);setError('');setStatus('');setSuggestion(undefined);
    try{
      const draft=await requestProfileItem(word.id,revision,item.target,controller.signal);
      if(!controller.signal.aborted)setSuggestion(draft);
    }catch(err){
      if(!controller.signal.aborted){setError(message(err));await refreshAfterConflict(err)}
    }finally{request.current=undefined;setBusy(false)}
  }

  async function save(action:'manual'|'ai'|'confirm') {
    if(saving||busy||outOfDate)return;
    setSaving(true);setError('');setStatus('');
    try{
      const saved=await api<Word>('/words/'+word.id+'/profile-item','PATCH',{
        target:item.target,revision,action,values:action==='confirm'?undefined:values,review:adopted,
      });
      update(saved);setRevision(saved.revision);setAdopted(undefined);setSuggestion(undefined);
      const next=saved.profile&&profileItems(saved.profile).find(row=>itemKey(row.target)===itemKey(item.target));
      if(next)setValues(next.values);
      dirty(false);setStatus(action==='confirm'?'已标为已确认':'已保存此项校订');
    }catch(err){setError(message(err));await refreshAfterConflict(err)}
    finally{setSaving(false)}
  }

  const review=()=>{
    setRevision(word.revision);setAdopted(undefined);setSuggestion(undefined);setError('');
    dirty(changed);
  };

  return <section className="english-item-form" aria-label="当前校订项">
    <ItemProvenance item={item} profile={word.profile!}/>
    {outOfDate&&<div className="english-quote">
      <strong>这条词典记录已更新</strong>
      {item.values.some(Boolean)&&<p>当前保存内容　{item.values.filter(Boolean).join(' · ')}</p>}
      <button className="secondary" type="button" onClick={review}>保留当前草稿并按最新版本继续</button>
      <button className="quiet" type="button" onClick={()=>{setValues(item.values);review();dirty(false)}}>载入已保存内容</button>
    </div>}
    <form className="form" onSubmit={e=>{e.preventDefault();void save(adopted?'ai':'manual')}}>
      {item.labels.map((label,index)=><div className="english-item-control" key={label}>
        <label htmlFor={`${controlID}-${index}`}>{label}</label><textarea id={`${controlID}-${index}`} rows={index===0&&item.labels.length===1?2:3} maxLength={3000}
        value={values[index]} disabled={saving} onChange={e=>{
          const next=values.map((value,i)=>i===index?e.target.value:value);
          setValues(next);setAdopted(undefined);setStatus('');dirty(!equalValues(next,item.values));
        }}/></div>)}
      <div className="study-actions">
        {choice.model?<button className="secondary" type="button" disabled={busy||saving||outOfDate} onClick={()=>void generate()}>
          {busy?'正在生成…':'生成此项 AI 建议'}</button>:<button className="quiet" type="button" onClick={settings}>选择生成模型</button>}
        {busy&&<button className="quiet" type="button" onClick={()=>request.current?.abort()}>取消生成</button>}
      </div>
      {choice.model&&<p className="quiet-text">{modelLabel(choice)} · {item.target.field==='example'?'发送词条、对应义项和已保存的例句':'发送词条和此项已保存内容'}</p>}
      {suggestion&&<div className="english-quote english-item-suggestion">
        <strong>AI 建议</strong>
        <dl>{item.labels.map((label,index)=><div key={label}><dt>{label}</dt><dd>{suggestion.values[index]||'空白'}</dd></div>)}</dl>
        <button className="secondary" type="button" disabled={saving||outOfDate} onClick={()=>{
          setValues(suggestion.values);setAdopted(suggestion.review);setSuggestion(undefined);dirty(true);
        }}>采用建议到草稿</button>
      </div>}
      {error&&<p role="alert" className="error">{error}</p>}
      {status&&<p role="status">{status}</p>}
      <div className="study-actions">
        <button className="primary" disabled={saving||busy||outOfDate||(!changed&&!adopted)||(item.required&&!values[0].trim())}>保存此项</button>
        {!confirmed&&!changed&&!adopted&&item.values.some(value=>value.trim())&&
          <button className="quiet" type="button" disabled={saving||busy||outOfDate} onClick={()=>void save('confirm')}>标为已确认</button>}
      </div>
    </form>
  </section>;
}

export function EnglishProfileEditor({word,update,settings}:{word:Word;update:(word:Word)=>void;settings:()=>void}) {
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState('ukPhonetic:0');
  const picker=useRef<HTMLSelectElement>(null);
  const changed=useRef(false);
  const dirty=useRef((state:boolean)=>{changed.current=state}).current;
  const items=word.profile?profileItems(word.profile):[];
  const item=items.find(candidate=>itemKey(candidate.target)===selected)||items[0];
  const allowed=()=>!changed.current||window.confirm('放弃此项尚未保存的草稿？');
  useEffect(()=>{if(open)picker.current?.focus()},[open]);
  if(!item)return null;
  return <section className="english-profile-editor" aria-label="词典内容校订">
    <button className="secondary" type="button" aria-expanded={open} onClick={()=>{
      if(!open||allowed())setOpen(!open);
    }}><PencilLine size={16}/>{open?'收起校订区':'校订词典内容'}</button>
    {open&&<div className="english-surface english-item-panel">
      <label>选择校订项<select ref={picker} value={itemKey(item.target)} onChange={e=>{
        if(allowed()){setSelected(e.target.value);dirty(false)}
      }}>{items.map(candidate=><option value={itemKey(candidate.target)} key={itemKey(candidate.target)}>{candidate.label}</option>)}</select></label>
      <ProfileItemForm key={itemKey(item.target)} word={word} item={item} update={update} settings={settings} dirty={dirty}/>
    </div>}
  </section>;
}
