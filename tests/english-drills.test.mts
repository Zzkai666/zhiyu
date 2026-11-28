import assert from 'node:assert/strict';
import test from 'node:test';
import type { Word,WordOccurrence,WordProfile } from '../src/api.ts';
import { englishDrillQuestions,normalizedAnswer } from '../src/EnglishDrillQuestions.ts';

function occurrence(quote:string):WordOccurrence {
  return {id:'source',wordId:'word',paperId:'paper',paperTitle:'Test paper',available:true,page:2,
    quote,excerptKind:'sentence',context:'',explanation:'',model:'',revision:1};
}

function word(term:string,quote:string,fields:Partial<Word>={}):Word {
  return {id:term,term,meaning:'中文解释',paperId:'paper',page:2,quote,dueAt:'',interval:0,revision:1,
    occurrences:[occurrence(quote)],...fields};
}

test('cloze keeps surrounding text and masks every whole occurrence including phrases and punctuation',()=>{
  const rows=[word('constraint','Constraints matter. A constraint remains a CONSTRAINT.'),
    word('output constraint','An output constraint shapes the search.'),word('C++','C++ appears in the example.'),
    word('reader','A new e-reader arrived.',{archived:true}),word('read','Reading about readers.')];
  const result=englishDrillQuestions(rows,'cloze');
  assert.deepEqual(result.map(question=>question.prompt),[
    'Constraints matter. A ____ remains a ____.','An ____ shapes the search.','____ appears in the example.',
  ]);
  assert.equal(result[0].source,'Test paper · 第 2 页');
  assert.equal(result[0].example,rows[0].quote);
});

test('definition prompts avoid revealing the exact answer and historical variants appear only once',()=>{
  const rows=[word('Constraint','',{meaning:'constraint（限制）'}),word('constraint',''),word('other','',{meaning:'other'}),
    word('example','',{archived:true})];
  const result=englishDrillQuestions(rows,'chinese');
  assert.equal(result.length,1);
  assert.equal(result[0].prompt,'____（限制）');
  assert.equal(normalizedAnswer('  ＯＵＴＰＵＴ　Constraint ’S  '),"output constraint 's");
});

const profile:WordProfile={summary:'约束',ukPhonetic:'',usPhonetic:'',senses:[],collocations:[
  {term:'constraint',note:'单词本身'},
  {term:'output constraint',note:'输出约束（output constraint）'},
],phrases:[],synonyms:[{term:'Constraint',note:'重复原词'},{term:'restriction',note:'restriction 侧重明确施加的限制'},
  {term:'limitation',note:'能力或条件的局限'}],antonyms:[],forms:[],derivatives:[],academicUsage:'',wordFormation:'',memoryTip:'',model:'fixture',generatedAt:''};

test('collocation questions keep the saved headword and mask the cue and phrase',()=>{
  const result=englishDrillQuestions([word('constraint','',{profile})],'collocation');
  assert.equal(result[0].prompt,'____ constraint');
  assert.equal(result[0].hint,'输出约束（____ constraint）');
  assert.equal(result[0].answer,'output');
  assert.equal(result[0].example,'output constraint');
  assert.equal(englishDrillQuestions([word('constraint','',{profile:{...profile,collocations:[{term:'constraint satisfaction',note:'约束满足'}]}})],'collocation')[0].prompt,'constraint ____');
});

test('synonym questions retain distinct options and keep the original explanation for feedback',()=>{
  const result=englishDrillQuestions([word('constraint','',{profile})],'synonym');
  assert.deepEqual(result[0].options,['constraint','restriction','limitation']);
  assert.equal(result[0].answer,'restriction');
  assert.equal(result[0].prompt,'____ 侧重明确施加的限制');
  assert.equal(result[0].explanation,'restriction 侧重明确施加的限制');
  assert.equal(englishDrillQuestions([word('constraint','',{profile:{...profile,synonyms:[{term:'limitation',note:''}]}})],'synonym').length,0);
});
