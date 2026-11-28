import { useCallback, useRef, useState } from 'react';
import { api, message, type Word, type WordOccurrence } from './api';
import { completeSavedWord, learningChoice } from './EnglishAISettings';

export type WordEnrichmentStatus = {busy:boolean;error?:string;cancelled?:boolean;stopping?:boolean};
export type WordEnrichment = ReturnType<typeof useWordEnrichment>;
type Pending = {id:string; controller:AbortController; work:Promise<void>; running:boolean; stopWait?:Promise<unknown>};

function needsContext(occurrence?:WordOccurrence) {
  return Boolean(occurrence && !occurrence.explanation?.trim() && (occurrence.context || occurrence.quote).trim());
}

function key(word:Word,occurrence?:WordOccurrence) {
  return word.id+'/'+(occurrence?.id||'');
}

export function useWordEnrichment(saved:(word:Word)=>void) {
  const attempts=useRef(new Set<string>());
  const queue=useRef(new Map<string,Promise<void>>());
  const pending=useRef(new Map<string,Pending>());
  const [status,setStatus]=useState<Record<string,WordEnrichmentStatus>>({});

  const enrich=useCallback((word:Word,occurrence?:WordOccurrence,retry=false)=>{
    if (word.profile && !needsContext(occurrence)) return;
    const taskKey=key(word,occurrence);
    const choice=learningChoice(word.profile?'explanation':'meaning');
    if (!choice.model||pending.current.has(taskKey)) return;
    const attemptKey=taskKey+'/'+JSON.stringify([occurrence?.context||occurrence?.quote,occurrence?.before,occurrence?.after]);
    if (!retry&&attempts.current.has(attemptKey)) return;
    attempts.current.add(attemptKey);
    setStatus(previous=>({...previous,[taskKey]:{busy:true}}));
    const controller=new AbortController();
    const id=crypto.randomUUID().replace(/-/g,'');
    const previous=queue.current.get(word.id)||Promise.resolve();
    const work=previous.then(async()=>{
      if(controller.signal.aborted)return;
      ticket.running=true;
      try {
        const result=await completeSavedWord(word,occurrence?.id||'',choice,id,controller.signal);
        if(controller.signal.aborted)return;
        saved(result);
        const updatedOccurrence=result.occurrences?.find(item=>item.id===occurrence?.id);
        const error=updatedOccurrence && needsContext(updatedOccurrence) ? '语境尚未补全，可以补充原句后重试。' : undefined;
        setStatus(current=>({...current,[taskKey]:{busy:false,error}}));
      } catch (err) {
        if(!controller.signal.aborted)setStatus(current=>({...current,[taskKey]:{busy:false,error:message(err)}}));
      }
    }).finally(()=>ticket.stopWait);
    const ticket:Pending={id,controller,work,running:false};
    pending.current.set(taskKey,ticket);
    queue.current.set(word.id,work);
    void work.finally(()=>{
      if(queue.current.get(word.id)===work)queue.current.delete(word.id);
      if(!controller.signal.aborted&&pending.current.get(taskKey)===ticket)pending.current.delete(taskKey);
    });
  },[saved]);

  async function cancel(word:Word,occurrence?:WordOccurrence) {
    const taskKey=key(word,occurrence);
    const ticket=pending.current.get(taskKey);
    if(!ticket||ticket.controller.signal.aborted)return;
    setStatus(current=>({...current,[taskKey]:{busy:true,stopping:true}}));
    const acknowledgement=ticket.running
      ? api<{cancelled:boolean}>('/words/'+word.id+'/enrich/cancel','POST',{taskId:ticket.id}).catch(()=>undefined)
      : Promise.resolve(undefined);
    ticket.stopWait=acknowledgement;
    ticket.controller.abort();
    if(ticket.running)await Promise.all([ticket.work,acknowledgement]);
    const next=await api<Word>('/words/'+word.id).catch(()=>undefined);
    if(next)saved(next);
    const current=next||word;
    const source=current.occurrences?.find(item=>item.id===occurrence?.id);
    pending.current.delete(taskKey);
    setStatus(previous=>({...previous,[taskKey]:{busy:false,cancelled:!current.profile||needsContext(source)}}));
  }

  function state(word:Word,occurrence?:WordOccurrence) {
    return status[key(word,occurrence)];
  }

  return {enrich,state,cancel};
}
