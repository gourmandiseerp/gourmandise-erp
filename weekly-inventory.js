(() => {
  'use strict';

  const inventoryView = V.Inventory;
  const pendingIds = new Map();
  const quantityDrafts = new Map();
  let capture = null;
  let staged = [];
  let previewSource = 'manual';
  let selectedFile = null;
  let selectedSheet = '';
  let workbookSheets = [];
  let selectedWeek = '';
  let employeeName = '';
  let notice = '';
  let busy = false;

  const input = id => document.getElementById(id);
  const value = id => input(id)?.value?.trim() ?? '';
  const products = () => S.items.filter(item => !item.archived);
  const title = id => S.items[id]?.name ?? `Product ${id}`;
  const status = message => {
    notice = message;
    if (input('weeklyInventoryStatus')) input('weeklyInventoryStatus').textContent = notice;
  };

  function quantity(raw, allowZero = true) {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(raw)) throw Error('Enter a non-negative whole quantity.');
    const n = Number(raw.replaceAll(',', ''));
    if (!Number.isSafeInteger(n) || n > 1e9 || (!allowZero && n === 0)) throw Error('Enter a quantity within the allowed range.');
    return n;
  }

  function currentPeriod() {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone:'America/Denver', year:'numeric', month:'2-digit', day:'2-digit'
    }).formatToParts(new Date());
    const datePart = type => parts.find(part => part.type === type).value;
    const day = new Date(`${datePart('year')}-${datePart('month')}-${datePart('day')}T12:00:00Z`);
    day.setUTCDate(1+Math.floor((day.getUTCDate()-1)/7)*7);
    return day.toISOString().slice(0,10);
  }

  function dateLabel(key, days = 0) {
    const date = new Date(key + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    return new Intl.DateTimeFormat(undefined, {
      timeZone:'UTC', month:'short', day:'numeric', year:'numeric'
    }).format(date);
  }

  function periodLabel(start, end) {
    const date = new Date(start+'T12:00:00Z');
    const day = date.getUTCDate();
    const monthEnd = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    const label = ERPImports.inventoryPeriodLabel(start.slice(0,7),1+Math.floor((day-1)/7));
    const lastDay = end || start.slice(0,8)+String(Math.min(day+6,monthEnd)).padStart(2,'0');
    return label+' · '+dateLabel(start)+' – '+dateLabel(lastDay);
  }

  function timeLabel(timestamp) {
    return new Intl.DateTimeFormat(undefined, {
      timeZone:'America/Denver', month:'short', day:'numeric', hour:'numeric', minute:'2-digit'
    }).format(new Date(timestamp));
  }

  const manager = () => activeRole === 'management';
  const weekKey = () => capture?.week || currentPeriod();
  const weeklyRecords = () => S.inventoryWeeks || {};

  function weeklyView() {
    const week = weekKey();
    const record = weeklyRecords()[week];
    const approved = record?.status === 'approved';
    const worksheet = workbookSheets.length > 0 ? `<label for="weeklyWorksheet">Worksheet</label><select id="weeklyWorksheet" onchange="ERPInventory.sheet(this.value)">${workbookSheets.map(name=>`<option value="${esc(name)}" ${name===selectedSheet?'selected':''}>${esc(name)}</option>`).join('')}</select>` : '';
    const entry = capture ? `
      <p class="mu">Count window opened ${esc(timeLabel(capture.at))} Denver time. Recount products that move before you submit.</p>
      <label for="weeklyActor">Employee or manager name</label><input id="weeklyActor" maxlength="120" value="${esc(employeeName)}" oninput="ERPInventory.rememberName(this.value)">
      <div class="stackedInventoryForm"><div>${inventoryProductPicker('weekly')}</div><div><label for="weeklyQuantity">Physical count</label><input id="weeklyQuantity" type="number" min="0" max="1000000000" step="1"></div></div>
      <button type="button" class="s" onclick="ERPInventory.addCount()">Add to count preview</button>
      <label for="weeklyFile">Weekly count spreadsheet (XLSX or CSV)</label><input id="weeklyFile" type="file" accept=".xlsx,.csv" onchange="ERPInventory.readFile(this)">
      <p class="mu">Use Product ID or Product, and Quantity. Start the count before collecting your spreadsheet quantities.</p>
      ${worksheet}${previewView()}` : `
      <p>Start a count before collecting physical quantities. Entries stay in the weekly draft until a manager approves them.</p>
      <button type="button" class="p" onclick="ERPInventory.begin()">Start physical count</button>`;
    return `<section class="card" id="weeklyInventory"><h2>Weekly Inventory Count</h2>
      <p>${esc(periodLabel(week,record?.weekEnd))} · Denver time</p>
      ${approved ? '<p>This week’s count has been approved.</p>' : entry}
      <p id="weeklyInventoryStatus" role="status">${esc(notice)}</p></section>
      ${manager() ? historyView() : ''}`;
  }

  function previewView() {
    if (!staged.length) return '';
    const invalid = staged.some(row => row.error);
    const missing = products().length - new Set(staged.filter(row=>!row.error).map(row=>row.id)).size;
    const rows = staged.map((row,index) => `<tr><td>${esc(row.label)}</td><td>${row.expected??'—'}</td><td>${row.actual??'—'}</td>
      <td>${row.delta??'—'}</td><td>${esc(row.error||'Ready')}</td>
      ${previewSource==='manual'?`<td><button type="button" class="s" onclick="ERPInventory.dropCount(${index})">Remove</button></td>`:''}</tr>`).join('');
    return `<h3>Count preview</h3><p>${staged.length} rows · ${Math.max(0,missing)} active products omitted from this submission.</p>
      <div class="tw"><table><thead><tr><th>Product</th><th>Expected</th><th>Physical count</th><th>Difference</th><th>Validation</th>${previewSource==='manual'?'<th>Action</th>':''}</tr></thead><tbody>${rows}</tbody></table></div>
      <button type="button" id="submitWeeklyCounts" class="p" onclick="ERPInventory.submit()" ${invalid?'disabled':''}>Save counts for manager review</button>`;
  }

  function historyView() {
    const records = weeklyRecords();
    const keys = Object.keys(records).sort().reverse();
    const key = keys.includes(selectedWeek) ? selectedWeek : keys[0];
    const record = records[key];
    if (!record) return '<section class="card"><h2>Inventory History</h2><p>No weekly counts have been saved. Daily movements are available in Log.</p></section>';
    const counted = record.counts || {};
    const missing = products().filter(product=>!Object.hasOwn(counted,product.id)).length;
    const rows = Object.entries(counted).sort(([a],[b])=>title(a).localeCompare(title(b))).map(([id,row]) =>
      `<tr><td>${esc(title(id))}</td><td>${num(row.expected)}</td><td>${num(row.actual)}</td><td>${num(row.delta)}</td>
      <td>${esc(row.by)} · ${esc(timeLabel(row.countedAt))}</td></tr>`).join('');
    const outcome = record.status === 'approved'
      ? `<p>Approved by ${esc(record.approvedBy)} · ${esc(timeLabel(record.approvedAt))} · ${record.adjustments} adjustments. ${record.uncountedProducts||0} products left unchanged.</p>`
      : `<p>${missing} active products have no physical count for this week.</p>
        <label for="weeklyApprover">Approver name</label><input id="weeklyApprover" maxlength="120" value="${esc(S.user || '')}">
        ${missing?'<label><input type="checkbox" id="weeklyAllowPartial"> Approve only counted products. Leave uncounted products unchanged.</label>':''}
        <button type="button" class="p" onclick="ERPInventory.approve()">Approve weekly reconciliation</button>`;
    return `<section class="card"><h2>Inventory History</h2><p>Daily movements are available in Log.</p>
      <label for="weeklyHistory">Weekly count</label><select id="weeklyHistory" onchange="ERPInventory.chooseWeek(this.value)">
        ${keys.map(week=>`<option value="${esc(week)}" ${week===key?'selected':''}>${esc(periodLabel(week,records[week].weekEnd))}</option>`).join('')}</select>
      <p>${record.status==='approved'?'Approved':'Draft'} · ${Object.keys(counted).length} products counted</p>
      <div class="tw"><table><thead><tr><th>Product</th><th>Expected</th><th>Actual</th><th>Difference</th><th>Counted by</th></tr></thead><tbody>${rows}</tbody></table></div>${outcome}
      <p id="weeklyHistoryStatus" role="status"></p></section>`;
  }

  V.Inventory = () => inventoryView() + (manager() ? `
    <section class="card"><h2>Inventory Tools</h2>
      <button type="button" class="s" onclick="selectTab('Move')">Daily inventory movements</button>
      <a class="s" href="#weeklyInventory">Weekly Inventory Count and History</a>
      <button type="button" class="s" onclick="selectTab('Log')">Movement history</button>
    </section>
    <details class="card" id="correctionPanel"><summary>Correct current inventory</summary>
      <p>Save an adjustment to the ledger with the reason and approver.</p>
      ${inventoryProductPicker('correction')}
      <label for="correctionActual">Correct on-hand quantity</label><input id="correctionActual" type="number" min="0" max="1000000000" step="1">
      <label for="correctionBy">Approver name</label><input id="correctionBy" maxlength="120" value="${esc(S.user||'')}">
      <label for="correctionReason">Reason</label><input id="correctionReason" maxlength="250">
      <button type="button" class="p" onclick="ERPInventory.correct()">Save inventory correction</button>
      <p id="correctionStatus" role="status"></p></details>${weeklyView()}` : '');

  async function run(action, payload, refresh = true, idempotent = true) {
    if (busy) return null;
    busy = true;
    const storageKey = 'gourmandise.inventory.pending.' + action;
    try {
      let request = payload;
      if (idempotent) {
        const bytes = new TextEncoder().encode(JSON.stringify(payload));
        const signature = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
          byte=>byte.toString(16).padStart(2,'0')).join('');
        let current = pendingIds.get(action);
        try { current ??= JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
        if (current?.signature !== signature) current = { signature,id:crypto.randomUUID() };
        pendingIds.set(action,current);
        try { sessionStorage.setItem(storageKey,JSON.stringify(current)); } catch {}
        request = { ...payload,requestId:current.id };
      }
      const result = await window.ERPPreview.inventoryRequest(action,request,refresh);
      pendingIds.delete(action);
      try { sessionStorage.removeItem(storageKey); } catch {}
      return result;
    } finally { busy = false; }
  }

  async function move() {
    if (busy) return;
    try {
      const product = exactPickerProduct('move');
      const by = value('employeeName');
      if (!product || !by) throw Error('Choose a product and enter the employee name.');
      msg.move='';
      input('v').querySelector('.msg').textContent='Saving inventory movement…';
      const result = await run('inventory_move',{item:product.id,type:value('mt'),quantity:quantity(value('mq'),false),by});
      if (!result) return;
      msg.move = `<span class="ok">${result.duplicate?'This movement was already saved.':'Inventory movement saved.'}</span>`;
      if (!result.refreshFailed) render();
    } catch (error) {
      const message = input('v').querySelector('.msg');
      if (message) message.textContent = error.message;
    }
  }

  async function cycle() {
    if (busy) return;
    const message = () => input('v').querySelector('.msg');
    try {
      const product = exactPickerProduct('count');
      const by = value('countEmployeeName');
      if (!product || !by) throw Error('Choose a product and enter the employee name.');
      const actual = quantity(value('cq'));
      const expected = stock(product.id,'Main Fridge');
      msg.cc='';
      message().textContent='Saving cycle count…';
      const result = await run('inventory_cycle',{item:product.id,quantity:actual,expected,by});
      if (!result) return;
      S.user=by;
      const summary = result.duplicate ? 'This cycle count was already saved.' : result.unchanged
        ? 'Matches the system. No adjustment needed.' : 'Cycle count saved. On hand is now '+num(result.onHand)+'.';
      msg.cc='<span class="ok">'+esc(summary)+'</span>';
      if (!result.refreshFailed) render();
    } catch (error) {
      if (message()) message().textContent=error.message;
    }
  }

  async function begin() {
    if (busy) return;
    try {
      const result = await run('inventory_begin',{},false,false);
      if (!result) return;
      capture = result; staged = []; previewSource = 'manual';
      selectedFile = null; selectedSheet = ''; workbookSheets = [];
      notice = ''; render();
    } catch (error) { status(error.message); }
  }

  function addCount() {
    try {
      const item = exactPickerProduct('weekly');
      if (!capture || !item || !Object.hasOwn(capture.expected,item.id)) throw Error('Choose an available product from the list.');
      const actual = quantity(value('weeklyQuantity'));
      if (previewSource !== 'manual') staged = [];
      previewSource = 'manual'; selectedFile = null; workbookSheets = []; selectedSheet = '';
      const expected = capture.expected[item.id];
      staged = [...staged.filter(row=>row.id!==item.id),{id:item.id,label:item.name,expected,actual,delta:actual-expected}];
      notice = ''; render();
    } catch (error) { status(error.message); }
  }

  const headerKey = text => String(text??'').toLowerCase().replace(/[^a-z0-9]/g,'');
  function parseFile(rows) {
    const headings = rows.slice(0,30).map(row=>row.map(headerKey));
    const productHeaders = ['product','productname','item','itemname','name'];
    const countHeaders = ['physicalcount','count','inventorycount','inventory','quantity','qty','units','onhand'];
    const idHeaders = ['productid','itemid','id'];
    const first = headings.findIndex(row => row.some(value=>[...productHeaders,...idHeaders].includes(value)) && row.some(value=>countHeaders.includes(value)));
    if (first === -1) throw Error('Use Product ID or Product and a Quantity column.');
    const header = headings[first];
    const columns = matches => header.map((name,index)=>matches.includes(name)?index:-1).filter(index=>index>=0);
    const ids=columns(idHeaders), names=columns(productHeaders), counts=columns(countHeaders);
    if (ids.length>1 || names.length>1 || counts.length!==1) throw Error('Use a single column for each header.');
    const active = products();
    const seen = new Map();
    const result = [];
    for (const row of rows.slice(first+1)) {
      if (!row.some(cell => String(cell??'').trim())) continue;
      if (result.length >= 2000) throw Error('Upload no more than 2,000 count rows at once.');
      const name = String(row[names[0]]??'').trim();
      const rawId = String(row[ids[0]]??'').trim();
      const matches = rawId ? active.filter(item=>String(item.id)===rawId) : active.filter(item=>normalizeProduct(item.name)===normalizeProduct(name));
      const entry = { label:name || (rawId ? 'ID '+rawId : 'Missing product'), error:'' };
      try {
        if (matches.length!==1) throw Error(matches.length?'Product name is ambiguous. Supply its ID.':'Product not found.');
        const item = matches[0];
        if (name && normalizeProduct(name)!==normalizeProduct(item.name)) throw Error('The product ID and name disagree.');
        if (!Object.hasOwn(capture.expected,item.id)) throw Error('Start a fresh count for this product.');
        entry.id=item.id; entry.label=item.name; entry.expected=capture.expected[item.id];
        entry.actual=quantity(String(row[counts[0]]??'').trim());
        entry.delta=entry.actual-entry.expected;
        const earlier = seen.get(item.id);
        if (earlier) { earlier.error='Duplicate product'; throw Error('Duplicate product'); }
        seen.set(item.id,entry);
      } catch (error) { entry.error=error.message; }
      result.push(entry);
    }
    if (!result.length) throw Error('The spreadsheet has no physical counts.');
    return result;
  }

  async function readFile(element, sheetName) {
    if (busy) return;
    const file = element?.files?.[0] || selectedFile;
    if (!file || !capture) return;
    busy = true;
    try {
      if (file.size>10*1024*1024 || !/\.(xlsx|csv)$/i.test(file.name)) throw Error('Choose an XLSX or CSV under 10 MB.');
      selectedFile=file; previewSource='spreadsheet'; staged=[]; workbookSheets=[]; selectedSheet='';
      let rows;
      if (/\.csv$/i.test(file.name)) rows=csvRows(await file.text());
      else {
        workbookSheets=await xlsxRows(file,{listSheets:true});
        selectedSheet=sheetName || workbookSheets[0];
        if (!selectedSheet) throw Error('The Excel file has no worksheets.');
        rows=await xlsxRows(file,{sheetName:selectedSheet});
      }
      staged=parseFile(rows); notice=''; render();
    } catch (error) { staged=[]; notice=error.message; render(); }
    finally { busy=false; }
  }

  async function submit() {
    if (busy || !capture || !staged.length || staged.some(row=>row.error)) return;
    try {
      if (!employeeName.trim()) throw Error('Enter the name of the person responsible.');
      const {week, cutoff, at, proof}=capture;
      const result = await run('inventory_submit',{
        week,cutoff,at,proof,by:employeeName.trim(),source:previewSource,
        counts:Object.fromEntries(staged.map(row=>[row.id,row.actual])),
        file:selectedFile?.name || '',sheet:selectedSheet,
      });
      if (!result) return;
      capture=null; staged=[]; selectedFile=null; selectedSheet=''; workbookSheets=[];
      notice=result.duplicate?'These counts were already submitted. They were not applied again.':'Weekly physical counts saved for manager review.';
      if (!result.refreshFailed) render();
    } catch (error) {
      const recount=Array.isArray(error.recount)?error.recount.map(title).join(', '):'';
      status(error.message+(recount?' Products: '+recount+'.':''));
      if (recount && input('weeklyInventoryStatus')) {
        const restart = document.createElement('button');
        restart.type='button'; restart.className='s'; restart.textContent='Start a fresh count';
        restart.onclick=begin; input('weeklyInventoryStatus').append(' ',restart);
      }
    }
  }

  async function approve() {
    if (!manager() || busy) return;
    const key=value('weeklyHistory');
    const record=weeklyRecords()[key];
    const by=value('weeklyApprover');
    const confirmPartial=input('weeklyAllowPartial');
    const announce=text=>{if(input('weeklyHistoryStatus'))input('weeklyHistoryStatus').textContent=text;};
    if (!record || !by) return announce('Enter the approver’s name.');
    if (confirmPartial && !confirmPartial.checked) return announce('Confirm that uncounted products should stay unchanged.');
    if (!confirm('Approve this week and post the reconciliation adjustments to current inventory?')) return;
    try {
      const result=await run('inventory_approve',{week:key,revision:record.revision,by,allowPartial:!!confirmPartial?.checked});
      if (result && !result.refreshFailed) announce(result.duplicate?'This week was already approved.':`Weekly count approved. ${result.adjustments} adjustments were saved.`);
    } catch (error) { announce(error.message); }
  }

  const hasQuantityDrafts = () => quantityDrafts.size > 0;
  const inventoryValue = (id,onHand) => quantityDrafts.get(id)?.raw ?? onHand;

  function stageQuantity(id,raw) {
    if (!manager() || busy) return;
    const expected = quantityDrafts.get(id)?.expected ?? stock(id,'Main Fridge');
    if (raw.trim() !== '' && Number(raw) === expected) quantityDrafts.delete(id);
    else quantityDrafts.set(id,{raw,expected});
    input('saveInventoryQuantities').disabled = !hasQuantityDrafts();
    input('discardInventoryQuantities').disabled = !hasQuantityDrafts();
    input('inventoryInlineStatus').textContent = '';
  }

  function resetQuantities(search,message) {
    quantityDrafts.clear();
    if (tab !== 'Inventory') return;
    render();
    const searchBox = input('inventorySearch');
    if (searchBox) { searchBox.value=search;filterInventoryTable(search); }
    const status = input('inventoryInlineStatus');
    if (status) status.textContent=message;
  }

  function discardQuantities() {
    if (!manager() || busy) return;
    resetQuantities(input('inventorySearch')?.value || '', 'Inventory edits discarded.');
  }

  async function saveQuantities() {
    if (!manager() || busy || !hasQuantityDrafts()) return;
    const status = input('inventoryInlineStatus');
    const search = input('inventorySearch')?.value || '';
    try {
      const items = Array.from(quantityDrafts,([item,{raw,expected}]) => {
        try { return {item,expected,quantity:quantity(raw)}; }
        catch (error) { throw Error(title(item)+': '+error.message); }
      }).sort((a,b)=>a.item-b.item);
      const by = String(S.user || '').trim() || window.ERP_CONFIG.management.username;
      status.textContent = 'Saving inventory…';
      const result = await run('inventory_corrections',{items,by,reason:'Edited in Current Inventory'});
      if (!result) return;
      if (result.refreshFailed) { quantityDrafts.clear();return; }
      const message = result.duplicate ? 'These inventory edits were already saved.'
        : result.unchanged ? 'The quantities already match.' : 'Inventory saved for '+result.adjustments+' '+(result.adjustments===1?'product.':'products.');
      resetQuantities(search,message);
    } catch (error) { status.textContent = error.message; }
  }

  async function correct() {
    if (!manager() || busy) return;
    const announce = text => {
      if (input('correctionPanel')) input('correctionPanel').open=true;
      if (input('correctionStatus')) input('correctionStatus').textContent=text;
    };
    try {
      const product=exactPickerProduct('correction');
      const by=value('correctionBy'), reason=value('correctionReason');
      if (!product || !by || !reason) throw Error('Choose a product and enter the approver and reason.');
      const actual=quantity(value('correctionActual'));
      const expected=stock(product.id,'Main Fridge');
      if (!confirm(`Correct ${product.name} on hand from ${expected} to ${actual}?`)) return;
      const result=await run('inventory_correction',{item:product.id,quantity:actual,expected,by,reason});
      if (result && !result.refreshFailed) announce(result.unchanged?'The balance already matches.':'Inventory correction saved.');
    } catch (error) { announce(error.message); }
  }

  window.ERPInventory={
    move, cycle, begin, addCount, readFile, submit, approve, correct, inventoryValue, stageQuantity, hasQuantityDrafts, saveQuantities, discardQuantities,
    rememberName:name=>{employeeName=name;},
    dropCount:index=>{staged=staged.filter((_,i)=>i!==index);render();},
    sheet:name=>readFile(null,name),
    chooseWeek:key=>{selectedWeek=key;render();},
  };
})();
