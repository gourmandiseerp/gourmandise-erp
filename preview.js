/* Versioned bakery records loaded through the device access service. */
(() => {
  'use strict';
  const copy=value=>JSON.parse(JSON.stringify(value));
  const fingerprint=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const status=document.getElementById('previewStatus');
  let ready=false, pending=false, saving=false, blocked=false, refreshing=false, inventoryRunning=false;
  let version=0, baseline='', cache=null, timer, employeeBaseline=0;
  const data=()=>{const value=copy(S);delete value.cur;delete value.user;return value;};
  function editing(enabled) {
    document.getElementById('v').inert=!enabled;
    document.getElementById('nav').inert=!enabled;
    document.getElementById('user').disabled=!enabled;
  }
  function announce(message,recover=false) {
    if(window.ERP_CONFIG?.accessMode==='shared')message=message.replace('Shared testing ·','Shared bakery ·').replace('No sign-in required.','Changes are shared across devices.');
    if(window.ERP_CONFIG?.accessMode==='demo')message=message.replace('Shared testing ·','Demo ·').replace('No sign-in required.','Presentation login only; shared data remains public.');
    status.replaceChildren(document.createTextNode(message));
    if(recover) {
      const download=document.createElement('button');download.textContent='Download unsaved copy';download.onclick=backup;
      const reload=document.createElement('button');reload.textContent='Reload shared data';reload.onclick=()=>{if(confirm('Download your unsaved copy first if needed. Discard unsaved changes and reload?'))location.reload();};
      status.append(download,reload);
    }
  }
  function backup() {
    const url=URL.createObjectURL(new Blob([JSON.stringify({exported_at:new Date().toISOString(),version,data:data()},null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='gourmandise-testing-backup.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function loadRecord() {
    return window.ERPAccess.request(activeRole === 'employee' ? 'guest_load' : 'load');
  }
  function saveRecord(snapshot) {
    const payload = activeRole === 'employee'
      ? { version, entries: snapshot.tx.slice(employeeBaseline) }
      : { version, data: snapshot };
    return window.ERPAccess.request(activeRole === 'employee' ? 'guest_save' : 'save', { payload });
  }
  function applyRecord(row) {
    const cur=S.cur,user=S.user;
    S=copy(row.data);S.cur=S.items[cur]&&!S.items[cur].archived?cur:(S.items.find(i=>!i.archived)?.id||0);S.user=user||'';
    salesMonth=S.salesEntryMonth||salesMonth;
    for(let i=PRODUCTION_SCHEDULE.length-1;i>=0;i--)if(PRODUCTION_SCHEDULE[i].custom)PRODUCTION_SCHEDULE.splice(i,1);
    restoreCustomProductionSchedule();
    version=Number(row.version);employeeBaseline=S.tx.length;baseline=fingerprint(data());cache=JSON.stringify(S);
  }
  function failed(error) {
    blocked=true;editing(false);document.querySelectorAll('dialog[open]').forEach(d=>d.close());
    announce('Changes have NOT been saved online. '+error.message,true);
  }
  function save() {
    cache=JSON.stringify(S);
    if(!ready||blocked||fingerprint(data())===baseline&&!saving)return;
    pending=true;announce('Saving shared changes… Keep this tab open.');
    clearTimeout(timer);timer=setTimeout(flush,250);
  }
  async function flush() {
    if(!pending||saving||blocked||!ready)return;
    pending=false;saving=true;
    const employee=activeRole==='employee';
    if(employee)editing(false);
    const snapshot=data(),sent=fingerprint(snapshot);
    try {
      const row=await saveRecord(snapshot);
      if(employee){applyRecord(row);render();}
      else {
        version=Number(row.version);baseline=fingerprint(row.data);
        pending=fingerprint(data())!==sent;
      }
      announce(pending?'Saving more shared changes…':'Shared bakery · All changes saved online.');
    } catch(error) {pending=true;failed(error);}
    finally {saving=false;if(employee&&!blocked&&!inventoryRunning)editing(true);if(pending&&!blocked)void flush();}
  }
  // Atomic management edits are applied to the UI only after database acknowledgement.
  async function commit(mutator) {
    if(!ready||blocked||inventoryRunning)throw Error('Shared storage is not ready. Reload before editing.');
    editing(false);clearTimeout(timer);
    try {
      while(saving)await new Promise(resolve=>setTimeout(resolve,30));
      if(pending)await flush();
      while(saving)await new Promise(resolve=>setTimeout(resolve,30));
      if(blocked)throw Error('Earlier changes could not be saved. Reload first.');
      const next=copy(S);mutator(next);delete next.cur;delete next.user;
      saving=true;announce('Saving the complete change online…');
      const row=await saveRecord(next);
      applyRecord(row);pending=false;render();
      announce('Shared bakery · All changes saved online.');
      return row;
    } catch(error) {
      if(saving)failed(error);
      throw error;
    } finally {saving=false;if(!blocked)editing(true);}
  }
  async function inventoryRequest(action,payload,refresh=true) {
    if(!ready||blocked||inventoryRunning)throw Error('Wait for shared storage before editing inventory.');
    inventoryRunning=true;editing(false);clearTimeout(timer);
    try {
      while(saving)await new Promise(resolve=>setTimeout(resolve,30));
      if(pending)await flush();
      while(saving)await new Promise(resolve=>setTimeout(resolve,30));
      if(blocked)throw Error('Earlier changes could not be saved. Reload first.');
      const result=await window.ERPAccess.request(action,{payload});
      if(refresh){
        try{
          const row=await loadRecord();
          applyRecord(row);render();
        }catch{
          ready=false;
          announce('Inventory was saved, but the latest balance could not be loaded. Refresh this page.');
          result.refreshFailed=true;
        }
      }
      return result;
    } finally {inventoryRunning=false;if(ready&&!blocked)editing(true);}
  }
  async function start() {
    editing(false);
    try {
      const row=await loadRecord();
      if(!row.data||row.role!==activeRole)throw Error('This access session cannot load the requested view.');
      applyRecord(row);ready=true;render();editing(true);
      announce('Shared bakery · All changes saved online.');
    } catch(error) {
      if(error.status===401){window.ERPAccess.expiredBeforeLoad();return;}
      document.getElementById('nav').innerHTML='';
      document.getElementById('v').textContent='Could not load shared bakery records. '+error.message+' Refresh to try again.';
      announce('Shared bakery is unavailable. '+error.message);
    }
  }
  setInterval(async()=>{
    if(!ready||pending||saving||blocked||inventoryRunning||refreshing||document.hidden||document.querySelector('dialog[open]')||/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName))return;
    refreshing=true;
    try {
      const row=await loadRecord();
      if(row.data&&Number(row.version)>version&&!pending&&!saving&&!blocked&&!inventoryRunning) {
        applyRecord(row);render();announce('Shared bakery · Updated with the latest changes from another device.');
      }
    } catch(error){announce('Could not refresh shared data. '+error.message);}
    finally{refreshing=false;}
  },10000);
  window.addEventListener('beforeunload',event=>{if(pending||saving||blocked){event.preventDefault();event.returnValue='';}});
  window.ERPPreview={save,commit,backup,inventoryRequest,canSignOut:()=>!pending&&!saving&&!blocked&&!inventoryRunning,cacheGet:()=>cache,cacheSet:value=>{cache=value;}};
  void start();
})();
