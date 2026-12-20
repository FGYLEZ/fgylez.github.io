/* 临时测试：最小 DOM 模拟，验证 app.js 关键流程 */
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this._listeners = {};
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this.innerHTML = '';
    this.open = false;
    this.style = { setProperty: (k, v) => { this.style[k] = v; } };
    this.classList = {
      _s: new Set(),
      add: (c) => this.classList._s.add(c),
      remove: (c) => this.classList._s.delete(c),
      contains: (c) => this.classList._s.has(c),
      toggle: (c, on) => { if (on === undefined) on = !this.classList._s.has(c); on ? this.classList._s.add(c) : this.classList._s.delete(c); }
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k.indexOf('data-') === 0) this.dataset[k.slice(5)] = v; }
  getAttribute(k) { return this.attrs[k]; }
  appendChild(c) {
    if (c.tagName === 'FRAGMENT') { c.children.forEach(child => this.children.push(child)); c.children = []; return c; }
    this.children.push(c); return c;
  }
  addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); }
  dispatch(t, e) { (this._listeners[t] || []).forEach(fn => fn(e || { target: this, preventDefault() {} })); }
  querySelectorAll(sel) {
    if (sel === '[role="tab"]') return this.children.filter(c => c.attrs.role === 'tab');
    return [];
  }
  focus() {}
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

const ids = {};
['ptable', 'searchInput', 'statusChip', 'legend', 'themeToggle', 'filterTabs', 'detailDialog',
 'dialogBody', 'dialogVeil', 'themeLabel', 'themeLabelDark', 'resetBtn', 'closeDialog', 'dSymbol',
 'dSymbolGlyph', 'dialogTitle', 'dMeta'].forEach(id => { ids[id] = new El('div'); });

const filterTabs = ids.filterTabs;
['all', 'metal', 'nonmetal', 'metalloid', 'noble', 'radioactive'].forEach(key => {
  const tab = new El('button');
  tab.setAttribute('role', 'tab');
  tab.setAttribute('data-filter', key);
  tab.setAttribute('aria-selected', String(key === 'all'));
  filterTabs.appendChild(tab);
});

global.document = {
  readyState: 'complete',
  documentElement: { dataset: { theme: 'light' } },
  activeElement: { tagName: 'BODY' },
  getElementById: id => ids[id],
  createElement: tag => new El(tag),
  createDocumentFragment: () => new El('fragment'),
  addEventListener() {},
  querySelector: () => null
};

const calls = [];
global.window = {
  ELEMENT_DATA: undefined,
  QyinGlass: {
    version: '2.0.0',
    configure(o) { calls.push(['configure', o]); },
    get() { return { sync() {} }; },
    tabs(sel, opts) { calls.push(['tabs', sel, opts]); global.__tabsOpts = opts; return {}; },
    switch(sel) { calls.push(['switch', sel]); return {}; },
    button(sel) { calls.push(['button', sel]); return {}; }
  }
};
global.localStorage = { getItem: () => null, setItem() {} };
// 主题切换的 configure 被延迟到 rAF，这里同步执行以便断言
global.requestAnimationFrame = fn => { fn(0); return 1; };
global.cancelAnimationFrame = () => {};

require('./data/elements.js');
window.ELEMENT_DATA = window.ELEMENT_DATA;
require('./data/oxidation.js');
require('./app.js');

const cards = ids.ptable.children.filter(c => c.className && c.className.indexOf('element') >= 0);
const radioCards = cards.filter(c => c.className.indexOf('radioactive') >= 0);
const e119 = cards.find(c => c.dataset.number === '119');
console.log('cards:', cards.length, 'radioactive:', radioCards.length, 'table children:', ids.ptable.children.length);
console.log('119 grid row:', e119.style.gridRow, '(expect 9 = period 8 row)');
console.log('glass calls:', calls.map(c => c[0]).join(','));
console.log('tabs keyboard:', global.__tabsOpts.keyboard, 'onSelect:', typeof global.__tabsOpts.onSelect);

const fe = cards.find(c => c.dataset.number === '26');
fe.dispatch('click');
console.log('dialog open:', ids.detailDialog.open,
  'has required fields:', ['原子序数', '相对原子质量', '密度', '熔点', '沸点', '化学性质', '同位素与半衰期', '半衰期']
    .every(k => ids.dialogBody.innerHTML.indexOf(k) >= 0));
console.log('no English fluff:', ids.dialogBody.innerHTML.indexOf('hypothetical chemical element') < 0);
// 铁应有化合价卡片：+2 与 +3，且 +3 为最常见（main）
console.log('oxidation card (Fe):', ids.dialogBody.innerHTML.indexOf('化合价') >= 0,
  '| +2 chip:', ids.dialogBody.innerHTML.indexOf('>+2<') >= 0,
  '| +3 main:', /ox-chip main"[^>]*>\+3</.test(ids.dialogBody.innerHTML),
  '| no prediction note:', ids.dialogBody.innerHTML.indexOf('理论预测') < 0);
console.log('detail glyph written:', ids.dSymbolGlyph.textContent, '| dSymbol no direct text:', ids.dSymbol.textContent === '');
console.log('card has glass-bg:', cards[0].innerHTML.indexOf('glass-bg') >= 0,
  '| no .cat span:', cards[0].innerHTML.indexOf('class="cat"') < 0);
console.log('veil shown on open:', ids.dialogVeil.classList.contains('show'));
// 氢为气态，检验常温状态中文翻译
const h = cards.find(c => c.dataset.number === '1');
h.dispatch('click');
console.log('phase CN 气态:', ids.dialogBody.innerHTML.indexOf('气态') >= 0);
// 氢应有 +1/-1 化合价
console.log('oxidation card (H):', /ox-chip main"[^>]*>\+1</.test(ids.dialogBody.innerHTML),
  '| -1 chip:', ids.dialogBody.innerHTML.indexOf('>-1<') >= 0);
// 118 号为预测氧化态，应显示预测标注
const og = cards.find(c => c.dataset.number === '118');
og.dispatch('click');
console.log('oxidation predicted (Og):', ids.dialogBody.innerHTML.indexOf('理论预测') >= 0,
  '| +4 main:', /ox-chip main"[^>]*>\+4</.test(ids.dialogBody.innerHTML));

const metalTab = filterTabs.children[1];
global.__tabsOpts.onSelect(1, metalTab);
const visible = () => cards.filter(c => !c.classList.contains('dim')).length;
console.log('metal filter dimmed, visible:', visible(), 'status:', ids.statusChip.textContent);

ids.searchInput.value = '铁';
ids.searchInput.dispatch('input');
console.log('search 铁 visible:', visible(), 'status:', ids.statusChip.textContent);

ids.searchInput.value = '';
global.__tabsOpts.onSelect(0, filterTabs.children[0]);
ids.themeToggle.checked = true;
ids.themeToggle.dispatch('change');
console.log('theme:', document.documentElement.dataset.theme,
  'configure themes:', calls.filter(c => c[0] === 'configure').map(c => c[1].theme).join(','),
  '(expect light,dark — no duplicate at startup)');
console.log('thickness:', calls[0][1].thickness, 'reflection:', calls[0][1].reflection,
  'appearance:', calls[0][1].appearance);
const configures = calls.filter(c => c[0] === 'configure');
console.log('darkInk init/switch:', configures[0][1].darkInk, '/', configures[configures.length - 1][1].darkInk,
  '(expect 1 / 0)');
console.log('perf quality/refraction:', configures[0][1].quality, '/', configures[0][1].refraction,
  '(expect standard / 0)');
console.log('backdrop neutral:', typeof calls[0][1].backdrop === 'function');

// 数据修正断言：超重元素半衰期 + 化合价最常见标注
const d = window.ELEMENT_DATA.elements;
const find = n => d.find(x => x.n === n);
const sg = find(106).iso[0], mt = find(109).iso[0], mc = find(115).iso[0];
console.log('data fix Sg:', sg.m === 271 && sg.hl.indexOf('1.9') >= 0,
  '| Mt:', mt.m === 278 && mt.hl.indexOf('7.6') >= 0,
  '| Mc:', mc.m === 289 && mc.hl.indexOf('220') >= 0);
const oxd = window.OXIDATION_DATA;
const mainOf = n => (oxd[String(n)] || []).filter(p => p[1]).map(p => p[0]);
console.log('valence fix Ru/Ir/Po/At/Np/Pu/Am:',
  [44,77,84,85,93,94,95].map(n => mainOf(n)[0]).join(',') === '3,3,4,-1,5,4,3');
// 性能：搜索索引预计算 + 无重复的 ._q
console.log('perf search index:', typeof find(26)._q === 'string' && find(26)._q.indexOf('铁') >= 0);

ids.closeDialog.dispatch('click');
console.log('closing class applied:', ids.detailDialog.classList.contains('closing'),
  'veil hidden on close:', !ids.dialogVeil.classList.contains('show'));
setTimeout(() => {
  console.log('dialog closed after animation:', !ids.detailDialog.open,
    'closing class cleared:', !ids.detailDialog.classList.contains('closing'));
}, 260);
