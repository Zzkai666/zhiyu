import { useEffect, useState } from 'react';
import { api } from './api';

export function EnglishLemmaHint({ term, useLemma }: { term: string; useLemma: (value:string)=>void }) {
  const [suggestion, setSuggestion] = useState<{term:string;lemma:string}>();
  const query = term.trim();
  useEffect(()=>{
    if(!/^[A-Za-z][A-Za-z'-]{1,139}$/.test(query))return;
    const request = new AbortController();
    const timer = window.setTimeout(()=>{
      void api<{lemma:string}>('/words/lemma?'+new URLSearchParams({term:query}),'GET',undefined,request.signal)
        .then(({lemma})=>{if(!request.signal.aborted)setSuggestion({term:query,lemma})}).catch(()=>{});
    },160);
    return ()=>{window.clearTimeout(timer);request.abort()};
  },[query]);
  if(suggestion?.term!==query||!suggestion.lemma)return null;
  return <div className="english-lemma-hint">
    <span>可能的词形原型 <strong lang="en">{suggestion.lemma}</strong></span>
    <button className="quiet" type="button" onClick={()=>useLemma(suggestion.lemma)}>使用原型 {suggestion.lemma}</button>
  </div>;
}
