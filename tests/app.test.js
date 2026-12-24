'use strict';
// DOM（画面要素）と端末 API の代役を使い、保存・復元の失敗時も検査する。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const C = require('../core.js');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const opening = { id: 'o', date: '2024-02-01', type: '開始残高', account: '', memo: '', amount: 10000, createdAt: 1 };
const initial = () => ({ ...C.initialState(), records: [{ ...opening }] });
function launch(options = {}) {
  const ids = new Map(), radios = [], tabs = [], windowHandlers = {};
  let raw = options.raw ?? (options.state ? JSON.stringify(options.state) : null);
  let writeFailure = false, writes = 0, confirms = 0, downloads = 0, persistCalls = 0;
  class Element {
    constructor(tag = 'div') { this.tagName = tag; this.children = []; this.handlers = {}; this._value = ''; this.textContent = ''; this.hidden = false; this.dataset = {}; this.attributes = {}; this.files = []; this.classList = { toggle() {} }; }
    set innerHTML(value) { throw new Error('利用者データに innerHTML を使ってはいけません'); }
    get checked() { return Boolean(this._checked); }
    set checked(value) { if (value && radios.includes(this)) for (const radio of radios) radio._checked = false; this._checked = value; }
    get value() { return this._value; }
    set value(value) { this._value = String(value); }
    append(...children) { this.children.push(...children); if (this.tagName === 'select' && !this.value && children.length) this.value = children[0].value; }
    replaceChildren(...children) { this.children = []; if (this.tagName === 'select') this.value = ''; this.append(...children); }
    addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
    setAttribute(key, value) { this.attributes[key] = value; }
    removeAttribute(key) { delete this.attributes[key]; }
    scrollIntoView() {}
    remove() {}
    click() { if (this.tagName === 'a') downloads++; }
    reset() { if (this.id === 'entry-form') { for (const id of ['record-date', 'record-amount', 'record-memo']) ids.get(id).value = ''; for (const radio of radios) radio.checked = radio.value === '支出'; ids.get('adjustment-direction').value = '1'; } }
    async fire(type) { for (const handler of this.handlers[type] || []) await handler({ preventDefault() {}, target: this }); }
  }
  for (const match of html.matchAll(/<([\w-]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1]); element.id = match[2]; ids.set(element.id, element);
  }
  for (const type of ['支出', '補充', '残高合わせ']) { const radio = new Element('input'); radio.value = type; radio.checked = type === '支出'; radios.push(radio); }
  for (const name of ['entry', 'history', 'settings']) { const tab = new Element('button'); tab.dataset.tab = name; tabs.push(tab); }
  const get = id => { assert.ok(ids.has(id), '画面要素があること：' + id); return ids.get(id); };
  const document = {
    getElementById: get, createElement: tag => new Element(tag), body: new Element('body'),
    querySelectorAll: selector => selector === '.tab-panel' ? ['entry', 'history', 'settings'].map(get) : selector === '[data-tab]' ? tabs : selector === 'input[name="type"]' ? radios : [],
    querySelector: selector => selector.includes(':checked') ? radios.find(r => r.checked) : radios.find(r => selector.includes(`value="${r.value}"`))
  };
  const navigator = { storage: { persist: async () => { persistCalls++; return true; } }, ...options.navigator };
  const sandbox = {
    document, navigator, crypto: webcrypto, GenkinCore: C, location: { protocol: 'file:' },
    localStorage: { getItem: () => raw, setItem: (key, value) => { if (writeFailure) throw new Error('架空の容量不足'); raw = value; writes++; } },
    setTimeout: () => 1, clearTimeout() {}, Blob, File, TextDecoder,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    addEventListener: (type, fn) => windowHandlers[type] = fn,
    confirm: () => { confirms++; return options.confirm !== false; }, prompt: () => options.prompt ?? null
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return {
    get, get raw() { return raw; }, get state() { return JSON.parse(raw); }, get writes() { return writes; }, get confirms() { return confirms; }, get downloads() { return downloads; }, get persistCalls() { return persistCalls; },
    failWrites() { writeFailure = true; }, allowWrites() { writeFailure = false; },
    async type(type) { for (const radio of radios) radio.checked = radio.value === type; await radios.find(r => r.checked).fire('change'); },
    async save(amount = '800', memo = '架空の内容') { get('record-date').value = '2024-02-02'; get('record-amount').value = amount; get('record-memo').value = memo; await get('entry-form').fire('submit'); },
    async restore(text, id = 'restore-file') { get(id).files = [{ arrayBuffer: async () => new TextEncoder().encode(text).buffer }]; await get(id).fire('change'); },
    storageChanged() { windowHandlers.storage({ key: 'temochi-genkin-v1' }); }
  };
}
test('初回の開始残高保存と永続保存の依頼', async () => {
  const app = launch(); assert.equal(app.get('onboarding').hidden, false); assert.equal(app.persistCalls, 1);
  app.get('opening-date').value = '2024-02-01'; app.get('opening-amount').value = '0';
  await app.get('opening-form').fire('submit'); assert.equal(app.state.records[0].amount, 0); assert.equal(app.get('onboarding').hidden, true);
});
test('保存失敗時は残高・記録を維持し入力も残す。再試行で1件だけ追加', async () => {
  const app = launch({ state: initial() }); app.failWrites();
  await app.save('800'); assert.equal(app.state.records.length, 1); assert.equal(app.get('balance').textContent, '10,000'); assert.equal(app.get('record-amount').value, '800'); assert.match(app.get('status').textContent, /保存できません/);
  app.allowWrites(); await app.get('entry-form').fire('submit'); assert.equal(app.state.records.length, 2); assert.equal(app.get('record-amount').value, ''); assert.equal(app.get('record-memo').value, ''); assert.equal(app.get('balance').textContent, '9,200');
});
test('負残高を保存し、注意を表示', async () => {
  const app = launch({ state: initial() }); await app.save('11000'); assert.equal(app.state.records.length, 2); assert.match(app.get('status').textContent, /マイナス/); assert.match(app.get('balance-note').textContent, /マイナス/);
});
test('破損データは上書きせず、元データの退避と CSV 復元ができる', async () => {
  const app = launch({ raw: '{broken' }); assert.equal(app.raw, '{broken'); assert.equal(app.writes, 0); assert.equal(app.get('recovery').hidden, false);
  await app.get('download-broken').fire('click'); assert.equal(app.downloads, 1);
  await app.restore(C.exportCSV([opening]), 'recovery-file'); assert.equal(app.state.records.length, 1); assert.equal(app.get('recovery').hidden, true);
});
test('不正 CSV と復元取消は現在のデータを変更しない', async () => {
  const app = launch({ state: initial() }); const before = app.raw;
  await app.restore('bad'); assert.equal(app.raw, before); assert.equal(app.confirms, 0); assert.match(app.get('status').textContent, /1行目/);
  const canceled = launch({ state: initial(), confirm: false }); const original = canceled.raw;
  await canceled.restore(C.exportCSV([{ ...opening, amount: 20 }])); assert.equal(canceled.confirms, 1); assert.equal(canceled.raw, original);
});
test('復元の保存失敗でも旧データを維持', async () => {
  const app = launch({ state: initial() }); app.failWrites(); const before = app.raw;
  await app.restore(C.exportCSV([{ ...opening, amount: 3000 }])); assert.equal(app.raw, before); assert.equal(app.get('balance').textContent, '10,000');
});
test('CSV 復元は全件置換し、科目設定を維持', async () => {
  const app = launch({ state: { ...initial(), accounts: ['架空科目'], lastExportAt: '2024-02-01T00:00:00Z' } });
  await app.restore(C.exportCSV([{ ...opening, amount: 3000 }])); assert.equal(app.state.records[0].amount, 3000); assert.deepEqual(app.state.accounts, ['架空科目']); assert.equal(app.state.lastExportAt, null);
});
test('共有取消では書き出し日時・保存内容を変えない', async () => {
  const app = launch({ state: initial(), navigator: { canShare: () => true, share: async () => { const error = new Error('cancel'); error.name = 'AbortError'; throw error; } } });
  const before = app.raw; await app.get('export-csv').fire('click'); assert.equal(app.raw, before); assert.equal(app.writes, 0); assert.equal(app.get('status').textContent, '');
});
test('共有成功・ダウンロードで書き出し日時を更新', async () => {
  let shared;
  const app = launch({ state: initial(), navigator: { canShare: () => true, share: async data => { shared = data.files[0]; } } });
  await app.get('export-csv').fire('click'); assert.ok(app.state.lastExportAt); assert.match(shared.name, /^genkin_\d{8}_\d{6}\.csv$/); assert.equal(C.importCSV(await shared.text()).balance, 10000);
  const fallback = launch({ state: initial() }); await fallback.get('export-csv').fire('click'); assert.equal(fallback.downloads, 1); assert.ok(fallback.state.lastExportAt);
});
test('残高合わせ0円は追加せず、過去の支出変更でも保存差額は固定', async () => {
  const app = launch({ state: initial() }); await app.type('残高合わせ'); await app.save('10000'); assert.equal(app.state.records.length, 1);
  await app.save('9500'); assert.equal(app.state.records[1].amount, -500);
  await app.type('支出'); await app.save('800'); assert.equal(app.state.records[1].amount, -500); assert.equal(app.get('balance').textContent, '8,700');
});
test('残高合わせの修正で数字キーボードのまま負数を保存', async () => {
  const state = initial(); state.records.push({ ...opening, id: 'a', date: '2024-02-02', type: '残高合わせ', amount: -500, createdAt: 2 });
  const app = launch({ state }); app.get('history-month').value = '2024-02'; await app.get('history-month').fire('change');
  await app.get('record-list').children[1].children[0].fire('click');
  assert.equal(app.get('record-amount').value, '500'); assert.equal(app.get('adjustment-direction').value, '-1');
  await app.save('200'); assert.equal(app.state.records[1].amount, -200);
});
test('削除の確認・取消と開始残高の削除禁止', async () => {
  const state = initial(); state.records.push({ ...opening, id: 'a', date: '2024-02-02', type: '補充', amount: 500, createdAt: 2 });
  const app = launch({ state, confirm: false }); app.get('history-month').value = '2024-02'; await app.get('history-month').fire('change');
  await app.get('record-list').children[1].children[0].fire('click'); await app.get('delete-record').fire('click'); assert.equal(app.state.records.length, 2); assert.equal(app.confirms, 1);
  await app.get('record-list').children[0].children[0].fire('click'); assert.equal(app.get('delete-record').hidden, true);
  const confirmed = launch({ state }); confirmed.get('history-month').value = '2024-02'; await confirmed.get('history-month').fire('change');
  await confirmed.get('record-list').children[1].children[0].fire('click'); await confirmed.get('delete-record').fire('click'); assert.equal(confirmed.state.records.length, 1);
});
test('HTML風の利用者文字も textContent で表示', async () => {
  const app = launch({ state: initial() }); const memo = '<img src=x onerror=alert(1)>'; await app.save('800', memo);
  app.get('history-month').value = '2024-02'; await app.get('history-month').fire('change'); assert.equal(app.get('record-list').children[1].children[0].children[1].textContent, memo);
});
test('科目の名前変更・並べかえ・削除で過去の科目は変えない', async () => {
  const app = launch({ state: initial(), prompt: '架空の食費' }); await app.save('800');
  await app.get('account-list').children[0].children[0].fire('click'); assert.equal(app.state.accounts[0], '架空の食費'); assert.equal(app.state.records[1].account, '食費');
  await app.get('account-list').children[0].children[2].fire('click'); assert.equal(app.state.accounts[1], '架空の食費');
  await app.get('account-list').children[1].children[3].fire('click'); assert.ok(!app.state.accounts.includes('架空の食費')); assert.equal(app.state.records[1].account, '食費');
});
test('別画面の変更検出後は、再読み込みまで追加保存を停止', async () => {
  const app = launch({ state: initial() }); const before = app.raw; app.storageChanged(); await app.save('800'); assert.equal(app.raw, before); assert.equal(app.get('recovery').hidden, false);
});
