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
const expense = { id: 'e', date: '2024-02-01', type: '支出', account: '食費', memo: '', amount: 1000, createdAt: 1 };
const opening = { ...expense, id: 'o', type: '開始残高', account: '', amount: 10000 };
const KEY = 'temochi-genkin-v2', V1 = 'temochi-genkin-v1';
const initial = () => ({ ...C.initialState(), records: [{ ...expense }] });
function launch(options = {}) {
  const ids = new Map(), tabs = [], windowHandlers = {};
  const stored = new Map(Object.entries(options.storage || {}));
  if (options.raw !== undefined || options.state) stored.set(KEY, options.raw ?? JSON.stringify(options.state));
  const reads = [], documentHandlers = {}; let today = options.today || '2024-02-02', confirmText = '';
  let writeFailure = Boolean(options.writeFailure), writes = 0, confirms = 0, downloads = 0, persistCalls = 0;
  class Element {
    constructor(tag = 'div') { this.tagName = tag; this.children = []; this.handlers = {}; this._value = ''; this.textContent = ''; this.hidden = false; this.dataset = {}; this.attributes = {}; this.files = []; this.classList = { toggle() {} }; }
    set innerHTML(value) { throw new Error('利用者データに innerHTML を使ってはいけません'); }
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
    reset() { if (this.id === 'entry-form') { for (const id of ['record-date', 'record-amount', 'record-memo']) ids.get(id).value = ''; } }
    async fire(type) { for (const handler of this.handlers[type] || []) await handler({ preventDefault() {}, target: this }); }
  }
  for (const match of html.matchAll(/<([\w-]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1]); element.id = match[2]; ids.set(element.id, element);
  }
  for (const name of ['entry', 'history', 'settings']) { const tab = new Element('button'); tab.dataset.tab = name; tabs.push(tab); }
  const get = id => { assert.ok(ids.has(id), '画面要素があること：' + id); return ids.get(id); };
  const document = {
    hidden: false, addEventListener: (type, fn) => documentHandlers[type] = fn,
    getElementById: get, createElement: tag => new Element(tag), body: new Element('body'),
    querySelectorAll: selector => selector === '.tab-panel' ? ['entry', 'history', 'settings'].map(get) : selector === '[data-tab]' ? tabs : [],
  };
  const navigator = { storage: { persist: async () => { persistCalls++; return true; } }, ...options.navigator };
  const sandbox = {
    document, navigator, crypto: webcrypto, GenkinCore: { ...C, localDate: () => today }, location: { protocol: 'file:' },
    localStorage: { getItem: key => { reads.push(key); return stored.get(key) ?? null; }, setItem: (key, value) => { assert.equal(key, KEY); if (writeFailure) throw new Error('架空の容量不足'); stored.set(key, value); writes++; } },
    setTimeout: () => 1, clearTimeout() {}, Blob, File, TextDecoder,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    addEventListener: (type, fn) => windowHandlers[type] = fn,
    confirm: text => { confirmText = text; confirms++; return options.confirm !== false; }, prompt: () => options.prompt ?? null
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return {
    get, stored, reads, get confirmText() { return confirmText; }, get raw() { return stored.get(KEY) ?? null; }, get state() { return JSON.parse(stored.get(KEY)); },
    resume(date) { today = date; documentHandlers.visibilitychange(); }, get writes() { return writes; }, get confirms() { return confirms; }, get downloads() { return downloads; }, get persistCalls() { return persistCalls; },
    failWrites() { writeFailure = true; }, allowWrites() { writeFailure = false; },
    async save(amount = '800', memo = '架空の内容') { get('record-date').value = '2024-02-02'; get('record-amount').value = amount; get('record-memo').value = memo; await get('entry-form').fire('submit'); },
    async restore(text, id = 'restore-file') { get(id).files = [{ arrayBuffer: async () => new TextEncoder().encode(text).buffer }]; await get(id).fire('change'); },
    storageChanged() { windowHandlers.storage({ key: KEY }); }
  };
}
test('0件で起動してすぐ入力でき永続保存を依頼する', async () => {
  const app = launch(); assert.equal(app.get('workspace').hidden, false); assert.equal(app.get('entry').hidden, false); assert.equal(app.persistCalls, 1);
  await app.save(); assert.equal(app.state.records.length, 1); assert.equal(app.state.records[0].type, '支出');
  assert.doesNotMatch(html, /onboarding|opening-form|type-options|adjustment-/);
});
test('保存失敗時は合計・記録を維持し入力も残す。再試行で1件だけ追加', async () => {
  const app = launch({ state: initial() }); app.failWrites();
  await app.save('800'); assert.equal(app.state.records.length, 1); assert.equal(app.get('current-total').textContent, '1,000'); assert.equal(app.get('record-amount').value, '800'); assert.match(app.get('status').textContent, /保存できません/);
  app.allowWrites(); await app.get('entry-form').fire('submit'); assert.equal(app.state.records.length, 2); assert.equal(app.get('record-amount').value, ''); assert.equal(app.get('record-memo').value, ''); assert.equal(app.get('current-total').textContent, '1,800');
});
test('破損データは上書きせず、元データの退避と CSV 復元ができる', async () => {
  const app = launch({ raw: '{broken' }); assert.equal(app.raw, '{broken'); assert.equal(app.writes, 0); assert.equal(app.get('recovery').hidden, false);
  await app.get('download-broken').fire('click'); assert.equal(app.downloads, 1);
  await app.restore(C.exportCSV([expense]), 'recovery-file'); assert.equal(app.state.records.length, 1); assert.equal(app.get('recovery').hidden, true);
});
test('不正 CSV と復元取消は現在のデータを変更しない', async () => {
  const app = launch({ state: initial() }); const before = app.raw;
  await app.restore('bad'); assert.equal(app.raw, before); assert.equal(app.confirms, 0); assert.match(app.get('status').textContent, /1行目/);
  const canceled = launch({ state: initial(), confirm: false }); const original = canceled.raw;
  await canceled.restore(C.exportCSV([{ ...expense, amount: 20 }])); assert.equal(canceled.confirms, 1); assert.equal(canceled.raw, original);
});
test('復元の保存失敗でも旧データを維持', async () => {
  const app = launch({ state: initial() }); app.failWrites(); const before = app.raw;
  await app.restore(C.exportCSV([{ ...expense, amount: 3000 }])); assert.equal(app.raw, before); assert.equal(app.get('current-total').textContent, '1,000');
});
test('CSV 復元は全件置換し、科目設定を維持', async () => {
  const app = launch({ state: { ...initial(), accounts: ['架空科目'], lastExportAt: '2024-02-01T00:00:00Z' } });
  await app.restore(C.exportCSV([{ ...expense, amount: 3000 }])); assert.equal(app.state.records[0].amount, 3000); assert.deepEqual(app.state.accounts, ['架空科目']); assert.equal(app.state.lastExportAt, null);
});
test('共有取消では書き出し日時・保存内容を変えない', async () => {
  const app = launch({ state: initial(), navigator: { canShare: () => true, share: async () => { const error = new Error('cancel'); error.name = 'AbortError'; throw error; } } });
  const before = app.raw; await app.get('export-csv').fire('click'); assert.equal(app.raw, before); assert.equal(app.writes, 0); assert.equal(app.get('status').textContent, '');
});
test('共有成功・ダウンロードで書き出し日時を更新', async () => {
  let shared;
  const app = launch({ state: initial(), navigator: { canShare: () => true, share: async data => { shared = data.files[0]; } } });
  await app.get('export-csv').fire('click'); assert.ok(app.state.lastExportAt); assert.match(shared.name, /^genkin_\d{8}_\d{6}\.csv$/); assert.equal(C.importCSV(await shared.text()).total, 1000n);
  const fallback = launch({ state: initial() }); await fallback.get('export-csv').fire('click'); assert.equal(fallback.downloads, 1); assert.ok(fallback.state.lastExportAt);
});
test('記録の修正はID・作成順を保持し、取消・削除もできる', async () => {
  const state = initial();
  const app = launch({ state }); await app.get('record-list').children[0].children[0].fire('click');
  assert.equal(app.get('delete-record').hidden, false); await app.save('200');
  assert.equal(app.state.records[0].amount, 200); assert.equal(app.state.records[0].id, expense.id); assert.equal(app.state.records[0].createdAt, expense.createdAt);
  await app.get('record-list').children[0].children[0].fire('click'); await app.get('cancel-edit').fire('click'); assert.equal(app.get('delete-record').hidden, true);
  const canceled = launch({ state, confirm: false }); await canceled.get('record-list').children[0].children[0].fire('click'); await canceled.get('delete-record').fire('click'); assert.equal(canceled.state.records.length, 1); assert.equal(canceled.confirms, 1);
  await app.get('record-list').children[0].children[0].fire('click'); await app.get('delete-record').fire('click'); assert.equal(app.state.records.length, 0); assert.equal(app.get('workspace').hidden, false);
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

test('v1は支出だけ引きつぎ元データは一文字も変えず、再起動で再取込しない', () => {
  const old = JSON.stringify({ ...initial(), version: 1, records: [opening, expense, { ...opening, id: 'r', type: '補充' }], lastExportAt: '2024-01-01T00:00:00Z' });
  const app = launch({ storage: { [V1]: old } });
  assert.deepEqual(app.state.records, [expense]); assert.equal(app.stored.get(V1), old); assert.equal(app.state.lastExportAt, null);
  assert.match(app.get('status').textContent, /開始残高・補充・残高合わせ 2件は引きついでいません。元の保存データは残しています/);
  const next = launch({ storage: Object.fromEntries(app.stored) }); assert.deepEqual(next.reads, [KEY]); assert.equal(next.writes, 0); assert.equal(next.get('status').textContent, '');
  const empty = launch({ state: C.initialState(), storage: { [V1]: old } }); assert.deepEqual(empty.reads, [KEY]); assert.equal(empty.state.records.length, 0);
});
test('v2破損時もv1を参照しない', () => {
  const app = launch({ raw: '{broken', storage: { [V1]: 'ignored' } }); assert.deepEqual(app.reads, [KEY]); assert.equal(app.raw, '{broken');
});
test('壊れたv1は上書きせず退避でき、CSV復元後も残る', async () => {
  for (const raw of ['{broken', JSON.stringify({ ...initial(), version: 1 }), JSON.stringify({ ...initial(), version: 1, records: [opening], accounts: [''] })]) {
    const app = launch({ storage: { [V1]: raw } }); assert.equal(app.get('recovery').hidden, false); assert.equal(app.writes, 0); assert.equal(app.stored.get(V1), raw);
    await app.get('download-broken').fire('click'); assert.equal(app.downloads, 1);
    await app.restore(C.exportCSV([expense]), 'recovery-file'); assert.equal(app.get('recovery').hidden, true); assert.equal(app.stored.get(V1), raw);
  }
});
test('引きつぎ保存失敗は画面に表示してv1を保持する', async () => {
  const raw = JSON.stringify({ ...initial(), version: 1, records: [opening, expense] });
  const app = launch({ storage: { [V1]: raw }, writeFailure: true }); assert.equal(app.get('recovery').hidden, false); assert.equal(app.raw, null); assert.equal(app.stored.get(V1), raw); assert.match(app.get('status').textContent, /v2へ保存できません/);
  await app.get('download-broken').fire('click'); assert.equal(app.downloads, 1);
});
test('支出なしのv1も移行完了し再取込しない', () => {
  const raw = JSON.stringify({ ...initial(), version: 1, records: [opening] }); const app = launch({ storage: { [V1]: raw } });
  assert.equal(app.state.records.length, 0); const next = launch({ storage: Object.fromEntries(app.stored) }); assert.deepEqual(next.reads, [KEY]); assert.equal(next.writes, 0);
});
test('今月の合計は一覧の選択から独立し、月・年をまたいで復帰時に更新', async () => {
  const state = { ...initial(), records: [expense, { ...expense, id: 'm', date: '2024-03-01', amount: 300 }, { ...expense, id: 'd', date: '2024-12-31', amount: 400 }, { ...expense, id: 'j', date: '2025-01-01', amount: 500 }] };
  const app = launch({ state }); assert.equal(app.get('current-total').textContent, '1,000');
  app.get('history-month').value = '2024-03'; await app.get('history-month').fire('change'); assert.equal(app.get('month-total').textContent, '300 円'); assert.equal(app.get('current-total').textContent, '1,000');
  app.resume('2024-03-01'); assert.equal(app.get('current-total').textContent, '300'); assert.equal(app.get('current-month').textContent, '2024年03月');
  app.resume('2024-12-31'); assert.equal(app.get('current-total').textContent, '400'); app.resume('2025-01-01'); assert.equal(app.get('current-total').textContent, '500');
});
test('0件の書き出しはファイルを作らず日時も変えない', async () => {
  const app = launch({ state: C.initialState() }); const before = app.raw; await app.get('export-csv').fire('click'); assert.equal(app.downloads, 0); assert.equal(app.writes, 0); assert.equal(app.raw, before); assert.match(app.get('status').textContent, /0件/);
});
const oldCSV = '\uFEFFID,日付,種類,科目,内容,金額,残高\r\no,2024/02/01,開始残高,,,10000,10000\r\ne,2024/02/02,支出,食費,,800,9200\r\nr,2024/02/03,補充,,,100,9300\r\n';
test('旧CSVの確認には件数・合計・省いた件数を表示する', async () => {
  const app = launch({ state: initial() }); await app.restore(oldCSV); assert.match(app.confirmText, /支出 1件/); assert.match(app.confirmText, /800 円/); assert.match(app.confirmText, /2件は省きます/); assert.equal(app.state.records.length, 1);
  await app.restore(C.exportCSV([expense])); assert.doesNotMatch(app.confirmText, /省きます/);
});
test('残高不一致・空欄混在・支出0件のCSVは確認前に拒否し現在の記録を保つ', async () => {
  for (const csv of [oldCSV.replace('9300', '9999'), oldCSV.replace('800,9200', '800,'), oldCSV.split('e,2024')[0]]) {
    const app = launch({ state: initial() }), before = app.raw; await app.restore(csv); assert.equal(app.raw, before); assert.equal(app.confirms, 0); assert.match(app.get('status').textContent, /行目/);
  }
});
