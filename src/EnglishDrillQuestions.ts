import type { Word } from './api';

export const englishDrillKinds={listening:'听音辨词',chinese:'看中文拼词',english:'看英文释义猜词',cloze:'例句填空',
  collocation:'固定搭配填空',synonym:'近义词辨析'};
export type EnglishDrillKind=keyof typeof englishDrillKinds;
export type EnglishDrillQuestion={id:string;answer:string;prompt:string;example?:string;source?:string;
  hint?:string;options?:string[];explanation?:string};

export function normalizedAnswer(value:string) {
  return value.normalize('NFKC').replace(/[‘’]/g,"'").trim().replace(/\s+/g,' ').toLowerCase();
}

function termPattern(term:string) {
  const literal=term.trim().split(/\s+/).map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`,'giu');
}

function collocationQuestion(word:Word):EnglishDrillQuestion|undefined {
  for(const item of [...(word.profile?.collocations||[]),...(word.profile?.phrases||[])]){
    const phrase=item.term.trim();
    const match=[...phrase.matchAll(termPattern(word.term))];
    if(match.length!==1 || !item.note.trim() || phrase.length>160)continue;
    const index=match[0].index;
    const end=index+match[0][0].length;
    const before=phrase.slice(0,index).trim();
    const after=phrase.slice(end).trim();
    const answer=before||after;
    if(!/[a-z]/i.test(answer))continue;
    const hint=item.note.replace(termPattern(answer),'____');
    if(!/\p{L}/u.test(hint))continue;
    return {id:word.id,answer,prompt:before?`____ ${phrase.slice(index)}`:`${phrase.slice(0,end)} ____`,
      hint,example:phrase,source:'生词本中的固定搭配',explanation:item.note};
  }
}

function synonymQuestion(word:Word,ordinal:number):EnglishDrillQuestion|undefined {
  const choices=new Map([[normalizedAnswer(word.term),word.term.trim()]]);
  let expected:{term:string;note:string}|undefined;
  for(const item of word.profile?.synonyms||[]){
    const term=item.term.trim();
    const key=normalizedAnswer(term);
    if(!/[a-z]/i.test(term)||term.length>100||choices.has(key))continue;
    if(!expected&&item.note.trim()&&/\p{L}/u.test(item.note.replace(termPattern(term),'')))expected={term,note:item.note};
    choices.set(key,term);
    if(expected&&choices.size===3)break;
  }
  if(!expected||choices.size<2)return;
  const options=[...choices.values()].slice(0,3);
  if(!options.includes(expected.term))options[options.length-1]=expected.term;
  let hint=expected.note;
  for(const option of options)hint=hint.replace(termPattern(option),'____');
  if(!/\p{L}/u.test(hint))return;
  const shift=ordinal%options.length;
  return {id:word.id,answer:expected.term,prompt:hint,options:[...options.slice(shift),...options.slice(0,shift)],
    source:'生词本中的近义词辨析',explanation:hint!==expected.note?expected.note:
      word.meaning?`${word.term} 的词条释义　${word.meaning}`:undefined};
}

export function englishDrillQuestions(words:Word[],kind:EnglishDrillKind):EnglishDrillQuestion[] {
  const questions:EnglishDrillQuestion[]=[];
  const used=new Set<string>();
  for(const word of words){
    const answer=word.term.trim();
    const key=normalizedAnswer(answer);
    if(word.archived||!/[a-z]/i.test(answer)||used.has(key))continue;
    const base={id:word.id,answer,prompt:''};
    if(kind==='collocation'||kind==='synonym'){
      const question=kind==='collocation'?collocationQuestion(word):synonymQuestion(word,questions.length);
      if(!question)continue;
      questions.push(question);
    }else if(kind==='listening'){
      if(answer.length>160)continue;
      questions.push(base);
    }else if(kind==='cloze'){
      const materials=[...(word.occurrences||[]).map(item=>({quote:item.quote,source:`${item.paperTitle} · 第 ${item.page} 页`})),
        ...(word.profile?.senses||[]).map(sense=>({quote:sense.example,source:'词条中的 AI 例句'}))];
      const match=materials.find(item=>{
        const masked=item.quote.replace(termPattern(answer),'');
        return masked!==item.quote&&/[a-z]/i.test(masked);
      });
      if(!match)continue;
      questions.push({...base,prompt:match.quote.replace(termPattern(answer),'____'),example:match.quote,source:match.source});
    }else{
      const senses=word.profile?.senses||[];
      const hints=kind==='chinese'?[...senses.map(sense=>sense.chinese),word.meaning]:senses.map(sense=>sense.english);
      const prompt=hints.find(hint=>hint.trim()&&/\p{L}/u.test(hint.replace(termPattern(answer),'')));
      if(!prompt)continue;
      questions.push({...base,prompt:prompt.replace(termPattern(answer),'____')});
    }
    used.add(key);
  }
  return questions;
}
