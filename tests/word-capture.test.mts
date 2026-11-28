import assert from 'node:assert/strict';
import test from 'node:test';
import { captureExcerpt,selectedTerm } from '../src/WordCapture.ts';
import type { Located,Region } from '../src/ReadingRegions.ts';

const selection={text:'output constraint',rects:[{x:.1,y:.2,w:.2,h:.02}]};
function located(text:string,id='text'):Located {
  const region:Region={id,text,page:2,kind:'text',rect:{x:.05,y:.08,w:.9,h:.25},translate:true};
  return {region,group:{id,text,regions:[region],translate:true},part:0};
}

test('capture returns complete adjacent sentences from the same PDF block',()=>{
  const input='We chose nine samples. An output constraint limits the search. A second test followed.';
  assert.deepEqual(captureExcerpt(selection,selectedTerm(selection.text),[located(input)]),{
    quote:'An output constraint limits the search.',excerptKind:'sentence',before:'We chose nine samples.',after:'A second test followed.',
  });
  assert.equal(captureExcerpt(selection,selection.text,[located('An output constraint limits the search. The next sentence is cut')]).after,'');
});

test('capture avoids guessing across blocks or repeated terms and labels fragments',()=>{
  const fragment={quote:selection.text,excerptKind:'selection',before:'',after:''};
  assert.deepEqual(captureExcerpt(selection,selection.text,[located('An output constraint is one type of output constraint.')]),fragment);
  assert.deepEqual(captureExcerpt(selection,selection.text,[located('The output constraint')]),fragment);
  assert.deepEqual(captureExcerpt({...selection,rects:[...selection.rects,{x:.99,y:.8,w:.01,h:.01}]},selection.text,[located('An output constraint limits the search.')]),fragment);
  assert.deepEqual(captureExcerpt(selection,selection.text,[located('An output constraint limits the search.'),located('Overlapping diagram.','figure')]),fragment);
});
