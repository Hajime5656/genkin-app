/* 端末内だけで動く画面処理。保存が成功するまで表示用データを変更しない。 */
(function () {
  'use strict';
  const C = window.GenkinCore;
  const KEY = 'temochi-genkin-v1';
  const $ = id => document.getElementById(id);
  const yen = amount => amount.toLocaleString('ja-JP') + ' 円';
  let state = C.initialState(), damaged = false, damagedRaw = null, editingId = null;
  let activeTab = 'entry', noticeTimer, busy = false;
  const clone = value => JSON.parse(JSON.stringify(value));
  function notify(message, error = false) {
    clearTimeout(noticeTimer);
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
    if (!error) noticeTimer = setTimeout(() => { $('status').textContent = ''; }, 6500);
  }
  function commit(next, restoring = false) {
    if (damaged && !restoring) { notify('保存データを保護しています。CSV から復元してください。', true); return false; }
    try {
      C.validateState(next);
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch (e) {
      notify('保存できませんでした。保存前の記録・設定を維持しています。入力は残っています。空き容量や Safari の設定を確認してください。\n' + e.message, true);
      return false;
    }
    state = next;
    damaged = false;
    return true;
  }
  function showTab(name) {
    activeTab = name;
    for (const panel of document.querySelectorAll('.tab-panel')) panel.hidden = panel.id !== name;
    for (const button of document.querySelectorAll('[data-tab]')) {
      if (button.dataset.tab === name) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  }
  function currentType() {
    const record = state.records.find(r => r.id === editingId);
    return record?.type === '開始残高' ? '開始残高' : document.querySelector('input[name="type"]:checked').value;
  }
  function updateFields() {
    const type = currentType(), deltaEdit = type === '残高合わせ' && Boolean(editingId);
    $('type-options').hidden = type === '開始残高';
    $('opening-edit-note').hidden = type !== '開始残高';
    $('amount-label').textContent = type === '残高合わせ' ? deltaEdit ? '保存する差額の金額（円）' : '実際に財布にある金額（円）' : '金額（円）';
    $('adjustment-direction-field').hidden = !deltaEdit;
    $('adjustment-hint').hidden = type !== '残高合わせ' || deltaEdit;
    $('edit-adjustment-hint').hidden = !deltaEdit;
    $('account-field').hidden = type !== '支出';
    $('record-account').required = type === '支出';
    $('record-date').min = type === '開始残高' ? '' : state.records.find(r => r.type === '開始残高')?.date || '';
    $('delete-record').hidden = !editingId || type === '開始残高';
  }
  function fillAccounts(selected) {
    const select = $('record-account');
    const previous = selected === undefined ? select.value : selected;
    select.replaceChildren();
    const accounts = [...state.accounts];
    if (previous && !accounts.includes(previous)) accounts.push(previous);
    if (!accounts.length) {
      const option = document.createElement('option');
      option.value = ''; option.textContent = '設定で科目を追加してください'; select.append(option);
    }
    for (const account of accounts) {
      const option = document.createElement('option'); option.value = account; option.textContent = account; select.append(option);
    }
    if (previous && accounts.includes(previous)) select.value = previous;
  }
  function resetEntry() {
    editingId = null;
    $('entry-form').reset();
    $('record-date').value = C.localDate();
    $('entry-title').textContent = '現金を記録';
    $('save-record').textContent = '記録を保存';
    $('cancel-edit').hidden = true;
    fillAccounts(); updateFields();
  }
  function renderHistory() {
    const month = $('history-month').value;
    const rows = C.ledger(state.records).filter(r => r.date.slice(0, 7) === month);
    const total = rows.filter(r => r.type === '支出').reduce((sum, r) => sum + BigInt(r.amount), 0n);
    $('month-total').textContent = yen(total);
    $('record-list').replaceChildren();
    $('empty-month').hidden = rows.length !== 0;
    for (const r of rows) {
      const li = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'record-button';
      const top = document.createElement('div'); top.className = 'record-top';
      const name = document.createElement('strong'); name.textContent = r.type === '支出' ? r.account : r.type;
      const money = document.createElement('span'); money.className = 'record-money';
      money.textContent = (r.type === '支出' ? '−' : r.amount > 0 ? '+' : '') + yen(r.amount);
      top.append(name, money); button.append(top);
      if (r.memo) { const memo = document.createElement('p'); memo.className = 'record-memo'; memo.textContent = r.memo; button.append(memo); }
      const bottom = document.createElement('div'); bottom.className = 'record-bottom';
      const date = document.createElement('span'); date.textContent = r.date.replace(/-/g, '/');
      const balance = document.createElement('span'); balance.textContent = '記録後 ' + yen(r.balance); if (r.balance < 0) balance.className = 'negative';
      bottom.append(date, balance); button.append(bottom);
      button.addEventListener('click', () => editRecord(r.id));
      li.append(button); $('record-list').append(li);
    }
  }
  function renderAccounts() {
    $('account-list').replaceChildren();
    state.accounts.forEach((account, index) => {
      const li = document.createElement('li');
      function accountButton(text, className, label, handler, disabled = false) {
        const button = document.createElement('button'); button.type = 'button'; button.className = className; button.textContent = text;
        button.setAttribute('aria-label', label); button.disabled = disabled; button.addEventListener('click', handler); li.append(button);
      }
      accountButton(account, 'account-name', account + 'の名前を変更', () => {
        const value = window.prompt('新しい科目名（過去の記録は変わりません）', account);
        if (value === null) return;
        const name = value.trim();
        if (!name || name.length > 60 || state.accounts.some((a, i) => i !== index && a === name)) { notify('科目名は重複しない1〜60文字で入力してください。', true); return; }
        const next = clone(state); next.accounts[index] = name;
        if (commit(next)) { render(); notify('科目名を変更しました。過去の記録はそのままです。'); }
      });
      const move = direction => {
        const next = clone(state);
        [next.accounts[index], next.accounts[index + direction]] = [next.accounts[index + direction], next.accounts[index]];
        if (commit(next)) render();
      };
      accountButton('↑', 'order-button', account + 'を上へ', () => move(-1), index === 0);
      accountButton('↓', 'order-button', account + 'を下へ', () => move(1), index === state.accounts.length - 1);
      accountButton('削除', 'order-button remove-button', account + 'を削除', () => {
        if (!window.confirm(`科目「${account}」を削除しますか？過去の記録は変わりません。`)) return;
        const next = clone(state); next.accounts.splice(index, 1);
        if (commit(next)) { fillAccounts(''); render(); notify('科目を削除しました。'); }
      });
      $('account-list').append(li);
    });
  }
  function render() {
    $('recovery').hidden = !damaged;
    $('onboarding').hidden = damaged || state.records.length > 0;
    $('workspace').hidden = damaged || state.records.length === 0;
    const rows = C.ledger(state.records), balance = rows.length ? rows[rows.length - 1].balance : 0;
    $('balance').textContent = balance.toLocaleString('ja-JP');
    $('balance-note').textContent = balance < 0 ? '残高がマイナスです。記録や財布の金額を確認してください。' : '全期間の記録から計算';
    $('last-export').textContent = state.lastExportAt ? '前回の書き出し：' + new Date(state.lastExportAt).toLocaleString('ja-JP') : 'まだ書き出していません';
    fillAccounts(); renderHistory(); renderAccounts(); updateFields(); showTab(activeTab);
  }
  function newId() {
    if (window.crypto?.randomUUID) return crypto.randomUUID();
    const bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
    return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  }
  function createdAt() { return state.records.reduce((latest, r) => Math.max(latest, r.createdAt + 1), Date.now()); }
  function editRecord(id) {
    const r = state.records.find(record => record.id === id);
    if (!r) return;
    editingId = id;
    $('entry-title').textContent = '記録を修正'; $('save-record').textContent = '修正を保存'; $('cancel-edit').hidden = false;
    if (r.type !== '開始残高') document.querySelector(`input[name="type"][value="${r.type}"]`).checked = true;
    $('record-date').value = r.date; $('record-amount').value = Math.abs(r.amount); $('record-memo').value = r.memo;
    $('adjustment-direction').value = r.amount < 0 ? '-1' : '1';
    fillAccounts(r.account); updateFields(); showTab('entry'); $('entry-title').scrollIntoView({ block: 'start' });
  }
  $('opening-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const next = clone(state);
      next.records = [{ id: newId(), date: $('opening-date').value, type: '開始残高', account: '', memo: '', amount: C.integer($('opening-amount').value), createdAt: createdAt() }];
      C.validateRecords(next.records);
      if (commit(next)) { resetEntry(); render(); notify('開始残高を保存しました。'); }
    } catch (e) { notify(e.message, true); }
  });
  $('entry-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const type = currentType(), date = $('record-date').value;
      let amount = C.integer($('record-amount').value);
      if (amount < 0) throw new Error('金額は0円以上で入力してください。');
      if (type === '残高合わせ' && editingId) amount *= Number($('adjustment-direction').value);
      if (type === '残高合わせ' && !editingId) {
        amount = C.adjustment(state.records, date, amount);
        if (!amount) { notify('差額は0円です。記録は追加しませんでした。'); return; }
      }
      const old = state.records.find(r => r.id === editingId);
      const record = { id: old?.id || newId(), date, type, account: type === '支出' ? $('record-account').value : '', memo: $('record-memo').value, amount, createdAt: old?.createdAt ?? createdAt() };
      const next = clone(state);
      if (old) next.records = next.records.map(r => r.id === old.id ? record : r);
      else next.records.push(record);
      C.validateRecords(next.records);
      if (!commit(next)) return;
      const negative = C.ledger(state.records).some(r => r.balance < 0);
      // 連続入力では種類・日付・科目を維持し、金額と内容だけを空にする。
      if (old) resetEntry();
      else { $('record-amount').value = ''; $('record-memo').value = ''; }
      render();
      notify((old ? '修正を保存しました。' : '保存しました。') + (negative ? ' 残高がマイナスになる記録があります。一覧で確認してください。' : ''), negative);
    } catch (e) { notify(e.message, true); }
  });
  $('cancel-edit').addEventListener('click', resetEntry);
  $('delete-record').addEventListener('click', () => {
    const record = state.records.find(r => r.id === editingId);
    if (!record || record.type === '開始残高') return;
    if (!window.confirm(`${record.date} の「${record.type}」${yen(record.amount)} を削除しますか？`)) return;
    const next = clone(state); next.records = next.records.filter(r => r.id !== editingId);
    if (commit(next)) { resetEntry(); render(); notify('記録を削除しました。'); }
  });
  for (const input of document.querySelectorAll('input[name="type"]')) input.addEventListener('change', updateFields);
  for (const button of document.querySelectorAll('[data-tab]')) button.addEventListener('click', () => showTab(button.dataset.tab));
  $('history-month').addEventListener('change', renderHistory);
  function moveMonth(delta) {
    const [year, month] = $('history-month').value.split('-').map(Number);
    if (!year || !month) return;
    let value = year * 12 + month - 1 + delta;
    if (value < 12 || value >= 120000) return;
    $('history-month').value = `${String(Math.floor(value / 12)).padStart(4, '0')}-${String(value % 12 + 1).padStart(2, '0')}`;
    renderHistory();
  }
  $('prev-month').addEventListener('click', () => moveMonth(-1));
  $('next-month').addEventListener('click', () => moveMonth(1));
  $('account-form').addEventListener('submit', event => {
    event.preventDefault(); const name = $('new-account').value.trim();
    if (!name || name.length > 60 || state.accounts.includes(name)) { notify('科目名は重複しない1〜60文字で入力してください。', true); return; }
    const next = clone(state); next.accounts.push(name);
    if (commit(next)) { $('new-account').value = ''; render(); notify('科目を追加しました。'); }
  });
  function download(blob, name) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  $('export-csv').addEventListener('click', async () => {
    if (busy) return;
    busy = true; $('export-csv').disabled = true;
    try {
      const file = new File([C.exportCSV(state.records)], C.filename(), { type: 'text/csv;charset=utf-8' });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) await navigator.share({ files: [file], title: 'おこづかい帳' });
      else download(file, file.name);
      const next = clone(state); next.lastExportAt = new Date().toISOString();
      if (commit(next)) { render(); notify('CSV を書き出しました。保存先でファイルを確認してください。'); }
    } catch (e) {
      if (e.name !== 'AbortError') notify('CSV を書き出せませんでした。' + e.message, true);
    } finally { busy = false; $('export-csv').disabled = false; }
  });
  async function restore(event) {
    const input = event.target, file = input.files[0];
    if (!file || busy) { input.value = ''; return; }
    busy = true;
    try {
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch (e) { throw new Error('UTF-8 の CSV を読み込めませんでした。ファイルを確認してください。'); }
      const imported = C.importCSV(text);
      if (!window.confirm(`${imported.count}件、最終残高 ${yen(imported.balance)} を確認しました。\n現在の記録をすべて置きかえます。復元しますか？`)) return;
      const next = clone(state); next.records = imported.records; next.lastExportAt = null;
      if (commit(next, true)) { damagedRaw = null; resetEntry(); $('history-month').value = C.sortRecords(next.records).at(-1).date.slice(0, 7); render(); notify('CSV から復元しました。'); }
    } catch (e) { notify('復元しませんでした。' + e.message, true); }
    finally { input.value = ''; busy = false; }
  }
  for (const id of ['restore-file', 'opening-file', 'recovery-file']) $(id).addEventListener('change', restore);
  $('download-broken').addEventListener('click', () => {
    if (damagedRaw !== null) download(new Blob([damagedRaw], { type: 'application/json;charset=utf-8' }), 'genkin_unreadable_backup.json');
  });
  // 他のタブでの上書きを検出したら再読込まで編集を止める。
  window.addEventListener('storage', event => {
    if (event.key === KEY || event.key === null) {
      damaged = true;
      $('recovery-message').textContent = '別の画面で保存データが変更されました。まずこの画面を再読み込みしてください。';
      $('download-broken').hidden = true;
      render(); notify('別の画面での変更を検出しました。再読み込みしてください。', true);
    }
  });
  $('opening-date').value = C.localDate(); $('history-month').value = C.localDate().slice(0, 7);
  try {
    damagedRaw = localStorage.getItem(KEY);
    if (damagedRaw !== null) state = C.validateState(JSON.parse(damagedRaw));
    damagedRaw = null;
  } catch (e) {
    state = C.initialState(); damaged = true;
    $('recovery-message').textContent = e.message;
    $('download-broken').hidden = damagedRaw === null;
  }
  resetEntry(); render();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && ['https:', 'http:'].includes(location.protocol)) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(async registration => {
      const ready = await navigator.serviceWorker.ready;
      $('offline-status').textContent = ready.active ? 'オフライン用の準備ができました。' : 'オフライン用の準備中です。';
    }).catch(() => { $('offline-status').textContent = 'オフライン用の準備ができませんでした。オンライン時に再読み込みしてください。'; });
  } else $('offline-status').textContent = 'オフライン機能とホーム画面への追加には HTTPS または localhost で開いてください。';
})();
