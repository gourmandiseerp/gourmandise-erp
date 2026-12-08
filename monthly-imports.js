/* Monthly worksheet selection and reviewed sales imports. No blank-to-zero conversion. */
(()=>{
 'use strict';
 const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
 const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const clone=v=>JSON.parse(JSON.stringify(v));
 let viewMonth=null,salesFile=null,salesSheets=[],salesSheet='',salesRows=[],salesSaving=false;
 const manager=()=>{if(activeRole!=='management')throw Error('Management access is required.');};
 function periodFor(name,fallback=salesMonth||previousMonth()){
  const iso=String(name).match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])(?:\b|[-/])/);if(iso)return `${iso[1]}-${iso[2].padStart(2,'0')}`;
  const words=String(name).toLowerCase().split(/[^a-z]+/),index=months.findIndex(m=>words.some(w=>w===m||w===m.slice(0,3)));
  return index<0?null:`${String(name).match(/\b20\d{2}\b/)?.[0]||fallback.slice(0,4)}-${String(index+1).padStart(2,'0')}`;
 }
 function pick(names,period){const real=names.filter(n=>!/^example\b/i.test(n));return real.find(n=>periodFor(n,period)===period)||real[0]||names[0];}
 function inventoryWeekCount(month){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return 0;
  const [year,number]=month.split('-').map(Number);
  return Math.ceil(new Date(Date.UTC(year,number,0)).getUTCDate()/7);
 }
 function inventoryPeriodLabel(month,week){
  const fullMonth=new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
  return week ? 'Week '+week+' '+fullMonth : fullMonth;
 }
 function updateInventoryWeeks(selectCurrent=false){
  const month=document.getElementById('inventoryImportMonth').value,control=document.getElementById('inventoryImportWeek');
  const previous=control.value,parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Denver',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).split('-');
  const currentMonth=parts.slice(0,2).join('-');
  control.replaceChildren(...Array.from({length:inventoryWeekCount(month)},(_,i)=>new Option(inventoryPeriodLabel(month,i+1),String(i+1))),
    new Option('Whole month (forecast snapshot)','month'));
  control.value=selectCurrent?(month===currentMonth?String(Math.ceil(Number(parts[2])/7)):'1'):
    ([...control.options].some(option=>option.value===previous)?previous:'1');
 }
 async function inventoryRows(file,sheet){
  if(file.name.toLowerCase().endsWith('.csv')){document.getElementById('inventorySheetControls').innerHTML='';return {rows:csvRows(await file.text()),sheet:'CSV'};}
  const names=await xlsxRows(file,{listSheets:true}),month=document.getElementById('inventoryImportMonth').value;
  const chosenWeek=document.getElementById('inventoryImportWeek').value;
  const weekFor=name=>String(name).match(/\b(?:week|wk)\s*[-_ ]?([1-5])\b/i)?.[1];
  const selected=sheet||names.find(name=>!/^example\b/i.test(name)&&weekFor(name)===chosenWeek&&
    (!periodFor(name,month)||periodFor(name,month)===month))||pick(names,month);
  document.getElementById('inventorySheetControls').innerHTML=`<label for="inventoryWorksheet">Worksheet</label><select id="inventoryWorksheet" onchange="ERPFeatures.inventorySheet(this.value)">${names.map(n=>`<option ${n===selected?'selected':''} value="${esc(n)}">${esc(n)}</option>`).join('')}</select><p class="mu">Only the selected worksheet is imported. Example tabs are never selected automatically when a regular tab is available.</p>`;
  const monthInput=document.getElementById('inventoryImportMonth'),period=periodFor(selected,monthInput.value);
  if(period&&period!==monthInput.value){monthInput.value=period;updateInventoryWeeks(true);}
  const namedWeek=weekFor(selected);
  if(namedWeek&&Number(namedWeek)<=inventoryWeekCount(monthInput.value))document.getElementById('inventoryImportWeek').value=namedWeek;
  return {rows:await xlsxRows(file,{sheetName:selected}),sheet:selected};
 }
 function inventoryView(original){
  const period=viewMonth??'',records={};
  for(const [month,record] of Object.entries(S.inventoryMonths||{})){
    records[month]={...record,label:inventoryPeriodLabel(month,0)+' (monthly)'};
  }
  for(const [key,record] of Object.entries(S.inventoryWeeklySnapshots||{})){
    records[key]={...record,label:inventoryPeriodLabel(record.month,record.week)};
  }
  for(const [key,record] of Object.entries(S.inventoryWeeks||{})){
    if(record.status!=='approved')continue;
    const number=1+Math.floor((Number(key.slice(-2))-1)/7);
    records[key]={counts:Object.fromEntries(Object.entries(record.counts).map(([id,row])=>[id,row.actual])),
      label:inventoryPeriodLabel(key.slice(0,7),number)+' (reconciled)', filename:'weekly reconciliation'};
  }
  const available=Object.keys(records).sort().reverse(),record=records[period];
  const picker=`<div class="card"><label for="inventoryMonthView">Inventory period</label><select id="inventoryMonthView" onchange="ERPImports.inventoryMonth(this.value)"><option value="">Current on-hand inventory</option>${available.map(p=>`<option value="${esc(p)}" ${p===period?'selected':''}>${esc(records[p].label)}</option>`).join('')}</select><p class="mu">Choose a saved weekly or monthly count, or current on-hand inventory.</p></div>`;
  if(!record)return picker+original();
  const rows=S.items.filter(i=>Object.hasOwn(record.counts,i.id)).sort((a,b)=>a.name.localeCompare(b.name)),total=rows.reduce((n,i)=>n+Number(record.counts[i.id]),0);
  return picker+`<div class="card"><h2>Inventory · ${esc(record.label)}</h2><p class="mu">Saved counts from ${esc(record.filename||'spreadsheet')} · ${esc(record.sheet||'')}. These are historical counts; later movements are shown under current on-hand inventory.</p><label for="inventorySearch">Search products</label><input id="inventorySearch" type="search" oninput="filterInventoryTable(this.value)"><div class="tw"><table><thead><tr><th>Product</th><th>${esc(record.label)} inventory</th></tr></thead><tbody>${rows.map(i=>`<tr class="inventoryProductRow" data-search="${esc((i.name+' '+i.cat).toLowerCase())}"><td>${esc(i.name)}</td><td>${ERPProductionUI.fmt(record.counts[i.id])}</td></tr>`).join('')}</tbody><tfoot><tr><th>Total entered quantities</th><th>${ERPProductionUI.fmt(total)}</th></tr></tfoot></table></div></div>`;
 }
 const dialog=document.createElement('dialog');dialog.id='monthlySalesDialog';dialog.className='productManagerDialog';document.body.append(dialog);
 function options(){return S.items.filter(i=>!i.archived).sort((a,b)=>a.name.localeCompare(b.name)).map(i=>`<option value="${i.id}">${esc(i.name)}</option>`).join('');}
 function parseSales(rows){
  let start=-1,product=-1,quantity=-1;
  for(let n=0;n<Math.min(rows.length,30);n++){const h=(rows[n]||[]).map(norm),p=h.findIndex(x=>['product','productname','item','itemname','name','description'].includes(x)),q=h.findIndex(x=>['quantitysold','quantity','qty','unitssold','salesquantity','salesquantityunits','qtysold','units','totalquantity','totalsales'].includes(x));if(p>=0&&q>=0){start=n;product=p;quantity=q;break;}}
  if(start<0)throw Error('Could not find the Product and Quantity Sold headings. Put product names in column A and quantities in column B.');
  const catalog=new Map();for(const i of S.items.filter(i=>!i.archived)){const k=norm(i.name);catalog.set(k,[...(catalog.get(k)||[]),i]);}
  const out=[];for(let n=start+1;n<rows.length;n++){
   const name=String(rows[n]?.[product]??'').trim(),raw=String(rows[n]?.[quantity]??'').trim();if(!name||/^(grand\s*)?total$/i.test(name))continue;
   const key=norm(name),alias=S.salesImportAliases?.[key],matches=catalog.get(key)||[],item=alias!==undefined?S.items.find(i=>i.id===alias&&!i.archived):matches.length===1?matches[0]:null;
   const value=raw===''?null:Number(raw.replaceAll(',',''));
   out.push({row:n+1,name,key,itemId:item?.id??null,value,error:raw!==''&&(!Number.isFinite(value)||value<0||value>1e9)?'Invalid quantity':''});
  }
  if(!out.length)throw Error('No product rows were found.');return out;
 }
 function problems(){const rows=salesRows.filter(r=>r.value!==null),seen=new Set(),errors=[];for(const r of rows){if(r.error)errors.push(r.error);if(r.itemId===null)errors.push('Choose an ERP product for each filled unmatched row.');else{if(seen.has(r.itemId))errors.push('Two filled rows map to the same ERP product. Resolve the duplicate before importing.');seen.add(r.itemId);}}return {rows,errors};}
 function drawSales(){const {rows,errors}=problems(),blank=salesRows.filter(r=>r.value===null).length;document.getElementById('monthlySalesPreview').innerHTML=`<p>${rows.length} filled quantities · ${blank} blank rows skipped. Blanks preserve existing sales. Enter 0 explicitly to replace sales with zero.</p>${errors.length?`<p class="bad">${esc([...new Set(errors)].join(' '))}</p>`:''}${!rows.length?'<p class="bad">This worksheet has no filled sales quantities. No sales will be changed.</p>':''}<div class="tw" style="max-height:50vh;overflow:auto"><table><thead><tr><th>Row</th><th>Spreadsheet product</th><th>Column B quantity</th><th>ERP product</th><th>Status</th></tr></thead><tbody>${salesRows.map((r,index)=>`<tr><td>${r.row}</td><td>${esc(r.name)}</td><td>${r.value===null?'Blank':esc(r.value)}</td><td>${r.itemId!==null?esc(S.items[r.itemId].name):r.value===null?'—':`<select aria-label="ERP product for row ${r.row}" onchange="ERPImports.mapSales(${index},this.value)"><option value="">Choose matching product</option>${options()}</select>`}</td><td>${r.value===null?'Skipped':r.error?esc(r.error):r.itemId===null?'Match required':'Ready'}</td></tr>`).join('')}</tbody></table></div><button id="confirmMonthlySales" class="p" ${!rows.length||errors.length||salesSaving?'disabled':''} onclick="ERPImports.confirmSales()">Save selected month’s sales</button>`;}
 async function chooseSalesSheet(name){try{salesRows=[];document.getElementById('monthlySalesPreview').textContent='Reading…';salesSheet=name;const period=periodFor(name,document.getElementById('monthlySalesPeriod').value);if(period)document.getElementById('monthlySalesPeriod').value=period;salesRows=parseSales(await xlsxRows(salesFile,{sheetName:name}));drawSales();}catch(e){salesRows=[];document.getElementById('monthlySalesPreview').textContent=e.message;}}
 const legacySalesImport=importMonthlySales;
 importMonthlySales=async input=>{
  manager();const file=input.files?.[0];if(!file)return;
  if(file.name.toLowerCase().endsWith('.csv'))return legacySalesImport(input);
  try{if(!file.name.toLowerCase().endsWith('.xlsx')||file.size>10*1024*1024)throw Error('Upload an XLSX file smaller than 10 MB.');salesFile=file;salesSheets=await xlsxRows(file,{listSheets:true});salesSheet=pick(salesSheets,salesMonth);dialog.innerHTML=`<div class="productDialogHead"><h2>Import monthly sales</h2><button class="s" onclick="ERPImports.closeSales()">Close</button></div><label for="monthlySalesSheet">Worksheet</label><select id="monthlySalesSheet" onchange="ERPImports.chooseSalesSheet(this.value)">${salesSheets.map(n=>`<option ${n===salesSheet?'selected':''} value="${esc(n)}">${esc(n)}</option>`).join('')}</select><label for="monthlySalesPeriod">Sales month</label><input id="monthlySalesPeriod" type="month" value="${salesMonth}"><p class="mu">Column A identifies products. Column B fills the sales-quantity column in Sales &amp; Forecast. Only this sheet and month will change. Review any unmatched names before saving.</p><div id="monthlySalesPreview">Reading…</div><p id="monthlySalesError" role="status"></p>`;dialog.showModal();await chooseSalesSheet(salesSheet);}catch(e){msg.sales='<span class="bad">'+esc(e.message)+'</span>';render();}finally{input.value='';}
 };
 async function confirmSales(){manager();if(salesSaving)return;try{
  const period=document.getElementById('monthlySalesPeriod').value,{rows,errors}=problems();if(!/^\d{4}-\d{2}$/.test(period)||!rows.length||errors.length)throw Error(errors[0]||'Choose a month and fill sales quantities.');
  const snapshot=clone(rows),at=new Date().toISOString(),id=crypto.randomUUID();salesSaving=true;drawSales();
  await (window.ERPPreview||window.ERPCloud).commit(state=>{for(const r of snapshot){if(!state.items.some(i=>i.id===r.itemId&&!i.archived))throw Error('The catalog changed. Review the upload again.');state.sales=state.sales.filter(x=>!(x.item===r.itemId&&x.mode==='month'&&x.period===period));state.sales.push({id:id+'-'+r.itemId,item:r.itemId,mode:'month',period,store:'All locations',units:r.value,at,filename:salesFile.name,sheet:salesSheet});state.salesImportAliases||={};state.salesImportAliases[r.key]=r.itemId;}state.salesEntryMonth=period;state.forecastMonth=monthAfter(period);state.auditLog||=[];state.auditLog.push({id,at,actor:S.user||'Management',action:'sales.import',period,sheet:salesSheet,filename:salesFile.name,products:snapshot.length});});
  salesMonth=period;salesDraft={};salesSearch='';msg.sales=`<span class="ok">Saved ${esc(formatMonth(period))} sales for ${snapshot.length} products. Blank rows preserved existing sales.</span>`;dialog.close();render();
 }catch(e){document.getElementById('monthlySalesError').textContent='Not saved: '+e.message;}finally{salesSaving=false;if(dialog.open)drawSales();}}
 window.ERPImports={inventoryRows,inventoryView,periodFor,inventoryWeekCount,inventoryPeriodLabel,updateInventoryWeeks,inventoryMonth:month=>{viewMonth=month;render();},chooseSalesSheet,mapSales:(index,id)=>{manager();salesRows[index].itemId=id===''?null:Number(id);drawSales();},confirmSales,closeSales:()=>{if(!salesSaving)dialog.close();}};
})();
