const { execFile } = require('node:child_process');
const { join } = require('node:path');

const engine = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$speech = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  if ($request.list) {
    $items = @($speech.GetInstalledVoices() | Where-Object {
      $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en'
    } | ForEach-Object { @{ name = $_.VoiceInfo.Name; locale = $_.VoiceInfo.Culture.Name } })
    ConvertTo-Json -InputObject $items -Compress
  } else {
    $wave = [IO.MemoryStream]::new()
    try {
      $speech.SelectVoice([string]$request.voice)
      $speech.Rate = [int]$request.rate
      $speech.SetOutputToWaveStream($wave)
      $speech.Speak([string]$request.text)
      $speech.SetOutputToNull()
      [Convert]::ToBase64String($wave.ToArray())
    } finally { $wave.Dispose() }
  }
} finally { $speech.Dispose() }
`;
const command = Buffer.from(engine, 'utf16le').toString('base64');
let cachedVoices;
let synthesizer;

function run(request, timeout) {
  const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  let child;
  const result = new Promise((resolve, reject) => {
    child = execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command],
      { windowsHide:true, timeout, maxBuffer:12 * 1024 * 1024, encoding:'utf8' }, (error, output) => {
        if(error)reject(new Error('Windows 语音服务暂时不可用'));
        else resolve(output.trim());
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request), 'utf8');
  });
  return { child, result };
}

async function englishVoices() {
  if(process.platform !== 'win32')return [];
  if(!cachedVoices){
    cachedVoices = run({list:true}, 8_000).result.then(raw => {
      const voices = JSON.parse(raw);
      if(!Array.isArray(voices))throw Error('Windows 语音列表无效');
      return voices.filter(voice => typeof voice?.name === 'string' && typeof voice.locale === 'string');
    }).catch(() => []);
  }
  return cachedVoices;
}

async function synthesizeEnglish(input) {
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if(!text || text.length > 1200 || !/[a-z]/i.test(text) || ![-4,0,3].includes(input.rate)) {
    throw Error('发音文本或语速无效');
  }
  const voices = await englishVoices();
  if(!voices.some(voice => voice.name === input.voice))throw Error('此英语语音当前不可用');
  stopEnglishSpeech();
  const current = run({text,voice:input.voice,rate:input.rate},text.length>160?30_000:15_000);
  synthesizer = current;
  try {
    const wave = await current.result;
    if(wave.length < 64 || !wave.startsWith('UklGR'))throw Error('Windows 未生成有效的语音');
    return wave;
  } finally {
    if(synthesizer === current)synthesizer = undefined;
  }
}

function stopEnglishSpeech() {
  synthesizer?.child.kill();
  synthesizer = undefined;
}

module.exports = { englishVoices, synthesizeEnglish, stopEnglishSpeech };
