// Smoke-тест WANTED HEAT без браузера: выполняет НАСТОЯЩИЙ game.js в Node
// с подменёнными только DOM/WebGLRenderer (вся игровая логика и Three.js —
// настоящие). Ловит падения при старте/генерации города/кадрах игры,
// которые `node --check` не видит (например, ReferenceError в рантайме).
//
// Запуск из папки racer/:  node tools/smoke.mjs
// Код выхода 0 = игра стартует и едет; 1 = найдена ошибка (стек в stderr).
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const racerDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const threeUrl = pathToFileURL(join(racerDir, 'vendor', 'three.module.min.js')).href;
const tmp = mkdtempSync(join(tmpdir(), 'wanted-heat-smoke-'));

writeFileSync(join(tmp, 'stub.mjs'), `
import * as REAL from ${JSON.stringify(threeUrl)};
class FakeRenderer {
  constructor(){ this.domElement = document.createElement('canvas'); this.shadowMap = {}; }
  setPixelRatio(){}
  setSize(){}
  render(){ globalThis.__frames = (globalThis.__frames || 0) + 1; }
}
export const THREE = { ...REAL, WebGLRenderer: FakeRenderer };
`);
const gameSrc = readFileSync(join(racerDir, 'game.js'), 'utf8')
  .replace("import * as THREE from './vendor/three.module.min.js';", "import { THREE } from './stub.mjs';");
writeFileSync(join(tmp, 'game.mjs'), gameSrc);

// ---- DOM/canvas/audio stubs -------------------------------------------------
function gradStub(){ return { addColorStop(){} }; }
const ctxStub = new Proxy({}, {
  get(t, prop){
    if (prop in t) return t[prop];
    return (...a) => (/Gradient$/.test(String(prop)) ? gradStub() : undefined);
  },
  set(t, prop, v){ t[prop] = v; return true; }
});
class ClassList {
  constructor(){ this.s = new Set(); }
  add(c){ this.s.add(c); } remove(c){ this.s.delete(c); }
  toggle(c, force){ if (force === undefined) { this.s.has(c) ? this.s.delete(c) : this.s.add(c); } else force ? this.s.add(c) : this.s.delete(c); }
  contains(c){ return this.s.has(c); }
}
class El {
  constructor(tag = 'div'){ this.tagName = tag; this.children = []; this.classList = new ClassList(); this.style = {}; this.dataset = {}; this.listeners = {}; this.parent = null; this.textContent = ''; this.innerHTML = ''; this.width = 0; this.height = 0; }
  appendChild(c){ c.parent = this; this.children.push(c); return c; }
  remove(){ if (this.parent){ const i = this.parent.children.indexOf(this); if (i >= 0) this.parent.children.splice(i, 1); } }
  get firstChild(){ return this.children[0] || null; }
  getContext(){ return ctxStub; }
  addEventListener(t, f){ (this.listeners[t] ??= []).push(f); }
  click(){ (this.listeners.click || []).forEach(f => f({})); }
}
const byId = new Map();
globalThis.document = {
  getElementById(id){ if (!byId.has(id)) byId.set(id, new El('div')); return byId.get(id); },
  createElement(tag){ return new El(tag); },
  querySelectorAll(){ return []; }
};
function audioNode(){
  const param = { value: 0, setTargetAtTime(){}, setValueAtTime(){}, exponentialRampToValueAtTime(){} };
  return { gain: param, frequency: param, Q: param, type: '', buffer: null, loop: false, connect(){}, start(){}, stop(){} };
}
class FakeAudioContext {
  constructor(){ this.currentTime = 0; this.destination = {}; this.sampleRate = 8000; }
  createGain(){ return audioNode(); } createOscillator(){ return audioNode(); } createBiquadFilter(){ return audioNode(); }
  createBuffer(ch, len){ return { getChannelData: () => new Float32Array(len) }; }
  createBufferSource(){ return audioNode(); } resume(){}
}
const winListeners = {};
globalThis.window = {
  innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, AudioContext: FakeAudioContext,
  addEventListener(t, f){ (winListeners[t] ??= []).push(f); }
};
globalThis.localStorage = { getItem: () => null, setItem(){} };
let nowMs = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => nowMs } });
globalThis.requestAnimationFrame = (cb) => { globalThis.__raf = cb; return 1; };

function key(code, down = true){
  const ev = { code, preventDefault(){} };
  (winListeners[down ? 'keydown' : 'keyup'] || []).forEach(f => f(ev));
}
function step(frames){
  for (let i = 0; i < frames; i++){
    nowMs += 16.7;
    const cb = globalThis.__raf; globalThis.__raf = null;
    if (!cb) throw new Error('RAF chain stopped at frame ' + i);
    cb();
  }
}

try {
  await import(join(tmp, 'game.mjs'));
  console.log('OK импорт и меню-кадр, рендеров:', globalThis.__frames);
  byId.get('start-btn').click();
  console.log('OK клик START');
  key('KeyW', true);
  step(240);
  console.log('OK 4 секунды езды, рендеров:', globalThis.__frames);
  key('KeyA', true); step(90); key('KeyA', false);
  key('Space', true); key('KeyD', true); step(120);
  key('Space', false); key('KeyD', false);
  key('ShiftLeft', true); step(240);
  console.log('OK дрифт/нитро, рендеров:', globalThis.__frames);
  key('KeyC', true); key('KeyP', true); step(10); key('KeyP', true); step(240);
  console.log('SMOKE OK: игра стартует, едет и не падает. Всего рендеров:', globalThis.__frames);
} catch (e) {
  console.error('SMOKE FAIL:', (e && e.stack) || e);
  process.exit(1);
}
