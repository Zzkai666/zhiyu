import { useEffect, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import type { EnglishVoice } from './api';

const speechPreferences='rdnext.english.speech';
const rates=[{value:-4,label:'慢速'},{value:0,label:'常速'},{value:3,label:'快速'}];
let voiceRequest:Promise<EnglishVoice[]>|undefined;
let activeSound:(()=>void)|undefined;

export function useEnglishVoices() {
  const [voices,setVoices]=useState<EnglishVoice[]>();
  useEffect(()=>{
    let mounted=true;
    const request=voiceRequest??=window.desktop.englishVoices().catch(()=>[]);
    void request.then(list=>{if(mounted)setVoices(list)});
    return ()=>{mounted=false};
  },[]);
  return voices;
}

function initialPreferences():{voice:string;rate:number} {
  try{
    const data=JSON.parse(localStorage.getItem(speechPreferences)||'null');
    if(typeof data?.voice==='string'&&rates.some(rate=>rate.value===data.rate))return data;
  }catch{}
  return {voice:'',rate:0};
}

function voiceLabel(voice:EnglishVoice) {
  const label=voice.locale==='en-GB'?'英式英语':voice.locale==='en-US'?'美式英语':voice.locale;
  return `${label} · ${voice.name}`;
}

export function WordSpeech({text,label='播放发音',passage=false}:{text:string;label?:string;passage?:boolean}) {
  const voices=useEnglishVoices();
  const [preferences,setPreferences]=useState(initialPreferences);
  const [state,setState]=useState<'idle'|'loading'|'playing'>('idle');
  const [error,setError]=useState('');
  const player=useRef<HTMLAudioElement>(null);
  const current=useRef<(()=>void)|undefined>(undefined);
  const voice=voices?.find(item=>item.name===preferences.voice)||voices?.find(item=>item.locale==='en-US')||voices?.[0];
  useEffect(()=>()=>current.current?.(),[text]);

  function save(next:typeof preferences) {
    setPreferences(next);
    try{localStorage.setItem(speechPreferences,JSON.stringify(next))}catch{}
  }

  async function play() {
    const audio=player.current;
    if(!audio||!voice)return;
    activeSound?.();
    setError('');setState('loading');
    let url='';
    let generating=true;
    const stop=()=>{
      if(current.current!==stop)return;
      current.current=undefined;
      if(activeSound===stop)activeSound=undefined;
      if(generating)void window.desktop.stopEnglishSpeech().catch(()=>{});
      audio.pause();audio.removeAttribute('src');audio.load();
      if(url)URL.revokeObjectURL(url);
      setState('idle');
    };
    activeSound=stop;current.current=stop;
    try{
      const speech=await window.desktop.englishSpeech({text,voice:voice.name,rate:preferences.rate});
      generating=false;
      if(current.current!==stop)return;
      const wav=Uint8Array.from(atob(speech),character=>character.charCodeAt(0));
      url=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
      audio.src=url;
      await audio.play();
      if(current.current===stop)setState('playing');
    }catch{
      generating=false;
      if(current.current===stop){stop();setError('暂时无法播放这个发音，请重试。')}
    }
  }

  if(!voice||!/\p{Script=Latin}/u.test(text)||text.length>(passage?1200:160))return null;
  return <div className="english-speech" role="group" aria-label="英语发音">
    <button className="secondary" type="button" onClick={()=>state==='idle'?void play():current.current?.()}>
      {state==='idle'?<Volume2 size={16}/>:<Square size={13}/>} {state==='idle'?label:state==='loading'?'取消发音':'停止发音'}
    </button>
    <label>口音<select value={voice.name} onChange={e=>save({...preferences,voice:e.target.value})}>
      {voices?.map(item=><option key={item.name} value={item.name}>{voiceLabel(item)}</option>)}
    </select></label>
    <label>语速<select value={preferences.rate} onChange={e=>save({...preferences,rate:Number(e.target.value)})}>
      {rates.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
    </select></label>
    <audio ref={player} hidden onEnded={()=>current.current?.()}/>
    {error&&<p role="alert" className="error">{error}</p>}
  </div>;
}
