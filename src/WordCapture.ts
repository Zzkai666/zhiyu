import type { Rect, Selection } from './api.ts';
import type { Located } from './ReadingRegions.ts';
import { sentenceBounds } from './SentenceText.ts';

const termPattern = /^[\p{Script=Latin}\p{M}0-9]+(?:['’\-‐‑][\p{Script=Latin}\p{M}0-9]+)*$/u;
const compact = (text: string) => text.replace(/\s+/gu,' ').trim();

export function selectedTerm(text: string) {
  const term=compact(text).replace(/^[“”‘’"'([{]+|[“”‘’"')\]},.!?;:]+$/gu,'');
  const words=term.split(' ');
  return term.length<=90 && words.length<=8 && /\p{Script=Latin}/u.test(term) &&
    words.every(word=>termPattern.test(word))?term:'';
}

export type CapturedExcerpt={quote:string;excerptKind:'sentence'|'selection';before:string;after:string};
export type WordCaptureRequest=CapturedExcerpt&{term:string;paperId:string;page:number};

function contains(rect:Rect,selection:Rect) {
  const x=selection.x+selection.w/2;
  const y=selection.y+selection.h/2;
  return x>=rect.x&&x<=rect.x+rect.w&&y>=rect.y&&y<=rect.y+rect.h;
}

function completeSentence(text:string) {
  return text.length<=1000 && /[.!?][”’"')\]}]*$/u.test(text);
}

export function captureExcerpt(selection: Selection, term: string, regions: Located[]):CapturedExcerpt {
  const fallback:CapturedExcerpt={quote:term,excerptKind:'selection',before:'',after:''};
  const firstRect=selection.rects[0];
  if(!firstRect)return fallback;
  const candidates=regions.filter(({region:{rect,text}})=>text&&contains(rect,firstRect));
  if(candidates.length!==1)return fallback;
  const {rect,text:raw}=candidates[0].region;
  if(!selection.rects.every(piece=>contains(rect,piece)))return fallback;

  const text=compact(raw);
  const start=text.indexOf(term);
  if(start<0||text.indexOf(term,start+term.length)>=0)return fallback;
  const end=start+term.length;
  if(/[\p{L}\p{N}]/u.test(text[start-1]||'')||/[\p{L}\p{N}]/u.test(text[end]||''))return fallback;
  const sentences=sentenceBounds(text);
  const current=sentences.findIndex(part=>part.start<=start&&part.end>=end);
  if(current<0)return fallback;
  function at(index:number) {
    const part=sentences[index];
    const sentence=part?text.slice(part.start,part.end).trim():'';
    return completeSentence(sentence)?sentence:'';
  }
  const quote=at(current);
  return quote?{quote,excerptKind:'sentence',before:at(current-1),after:at(current+1)}:fallback;
}
