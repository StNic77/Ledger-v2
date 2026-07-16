/* ============================================================
   Ledger — app.js (thin bootstrapper)
   ------------------------------------------------------------
   Just: tab state + render() dispatch, top-nav wiring (prevP/
   nextP/heroEyebrow/fab/tabs), the one big delegated #scroll
   click/change/input handler that resolves taps across every
   tab via data-* attributes, and the boot IIFE (openDB/load/
   render + service-worker registration). Loaded LAST — every
   function it calls lives in one of the other files.
   ============================================================ */

let tab='spend';
function render(){
  if(state.startBalance==null){openSheet('startSheet');return;}
  document.getElementById('pLabel').textContent=fmtPeriodLabel();
  const avail=availableBalance();
  const ha=document.getElementById('heroAmt');
  ha.className='amount'+(avail<0?' neg':'');
  const[d,c]=money(avail).replace('−','').slice(1).split('.');
  ha.innerHTML=(avail<0?'−$':'$')+d+'<span class="cents">.'+(c||'00')+'</span>';

  // The hero is your real chequing balance (set-asides are already moved out, so
  // nothing is subtracted here). Label it plainly and hide the old "Fenced" pill,
  // which implied a subtraction that no longer happens.
  const eb=document.getElementById('heroEyebrow');
  if(eb)eb.textContent='Available to spend';
  const fp=document.getElementById('fencedPill');
  if(fp)fp.style.display='none';

  const cb=cardBalance();
  document.getElementById('ccVal').textContent=money0(cb);

  maybeShowReconcile();

  // Analytics is a full-bleed backward-looking view reached from Runway (not a
  // bottom-bar tab). It hides the live hero/period chrome and may widen on desktop.
  const isAn=tab==='analytics';
  document.getElementById('app').classList.toggle('analytics-mode',isAn);

  const sc=document.getElementById('scroll');
  if(tab==='spend')sc.innerHTML=viewSpend();
  else if(tab==='period')sc.innerHTML=viewPeriod();
  else if(tab==='runway')sc.innerHTML=viewRunway();
  else if(tab==='analytics')sc.innerHTML=viewAnalytics();
  else if(tab==='debt')sc.innerHTML=viewDebt();
  else sc.innerHTML=viewData();
  if(tab==='spend')wireQuickGrid();
}

document.getElementById('prevP').onclick=()=>{shiftPeriod(-1);render()};
document.getElementById('nextP').onclick=()=>{shiftPeriod(1);render()};
document.getElementById('heroEyebrow').onclick=openIncome;

/* ---------- Activity log (undo panel) ----------
   Available from anywhere via the header button — a pooled, reversible record
   of in-app payments/bill-confirms/fence-ticks since your last reconcile. */
document.getElementById('activityBtn').onclick=()=>{
  document.getElementById('activityLogBody').innerHTML=viewActivityLog();
  openSheet('activityLogSheet');
};
document.getElementById('activityLogBody').addEventListener('click',async e=>{
  const b=e.target.closest('[data-undo-activity]');
  if(!b)return;
  const[kind,id]=b.dataset.undoActivity.split(':');
  if(kind==='payment'){
    const p=state.payments.find(x=>x.id===id);if(!p)return;
    const d=state.debts.find(x=>x.id===p.debtId);
    if(!confirm(`Reverse this ${money(p.amt)} payment${d?' to '+d.name:''}? Adds it back to the balance.`))return;
    if(d)d.balance=Math.round((d.balance+p.amt)*100)/100;
    state.payments=state.payments.filter(x=>x.id!==id);
  }else{
    const a=state.applied.find(x=>x.id===id);if(!a)return;
    const movesBalance=!a.fenceId&&!a.noDeduct&&a.amt>0;
    if(!confirm(`Reverse "${a.name}"?${movesBalance?' Adds '+money(a.amt)+' back to the balance.':''}`))return;
    state.applied=state.applied.filter(x=>x.id!==id);
  }
  await save();
  document.getElementById('activityLogBody').innerHTML=viewActivityLog();
  toast('Reversed');
});

document.getElementById('fab').onclick=()=>{
  if(tab==='runway')openBill();
  else if(tab==='debt')openDebt();
  else openPad(null);
};

/* ---------- Delegated scroll clicks ---------- */
document.getElementById('scroll').addEventListener('click',async e=>{
  // Resolve the tap to the nearest meaningful target. Without this, tapping
  // the TEXT inside a card/chip (a child element) misses the data-* attribute
  // that lives on the parent, so only the bare padding/border responded.
  const hit=e.target.closest('[data-confirmbill],[data-skipbill],[data-editincome],[data-editbill],[data-editdebt],[data-editaside],[data-tagspend],[data-editspend],[data-openinfo],[data-rwaddline],[data-rwpay],[data-rwline],[data-pay],[data-del-spend],[data-del-applied],[data-del-payment],[data-anopen],[data-anback],[data-anrange],[data-anmode],[data-slice],[data-confirmpayday],[data-editpayday],[data-delholiday],[data-tickfence],[data-skipfence],[data-fencemod],button,#addBillBtn,#addAsideBtn');
  const t=hit||e.target,dt=t.dataset;
  // --- Analytics: read-only view state, just re-render (no save) ---
  if(dt.anopen!==undefined){tab='analytics';anSlice=null;render();return}
  if(dt.anback!==undefined){tab='runway';render();return}
  if(dt.anrange!==undefined){
    const p=rangePresets().find(x=>x.key===dt.anrange);
    if(p){anRange={key:p.key,label:p.label,s:p.s,e:p.e};anSlice=null;render();}
    return;
  }
  if(dt.anmode!==undefined){anMode=dt.anmode;render();return}
  if(dt.slice!==undefined){anSlice=dt.slice===''?null:dt.slice;render();return}
  if(dt.confirmbill){openBillConfirm(dt.confirmbill,dt.date);return}
  if(dt.skipbill){state.applied.push({id:uid(),billId:dt.skipbill,amt:0,name:'(skipped)',date:dt.date});await save();toast('Skipped');return}
  if(dt.editincome){openIncome(dt.editincome);return}
  if(dt.editbill){const b=state.bills.find(x=>x.id===dt.editbill);if(b)openBill(b);return}
  if(t.id==='addBillBtn'){openBill();return}
  if(dt.editaside){const f=(state.setAsides||[]).find(x=>x.id===dt.editaside);if(f)openAside(f);return}
  if(t.id==='addAsideBtn'){openAside();return}
  if(dt.tagspend){openTagPicker(dt.tagspend);return}
  if(dt.editspend){openEditSpend(dt.editspend);return}
  if(dt.openinfo){openBalanceInfo();return}
  if(dt.rwaddline!==undefined){openRwLine(dt.rwaddline,null);return}
  if(dt.rwline!==undefined){openRwLine(dt.rwperiod||null,dt.rwline);return}
  if(dt.rwpay!==undefined){openRwPay(dt.rwpay);return}
  if(dt.editdebt){const d=state.debts.find(x=>x.id===dt.editdebt);if(d)openDebt(d);return}
  if(dt.pay){openPay(dt.pay,dt.payname);return}
  if(dt.confirmpayday){await confirmPayday(dt.confirmpayday);return}
  if(dt.editpayday){await editPaydayDate(dt.editpayday);return}
  if(dt.delholiday){await delHoliday(dt.delholiday);return}
  if(t.id==='addHolidayBtn'){await addHoliday();return}
  if(t.id==='regenPaydaysBtn'){await regenPaydaysNow();return}
  if(dt.tickfence){await tickFence(dt.tickfence);return}
  if(dt.skipfence){await skipFence(dt.skipfence);return}
  if(dt.fencemod){await tickFenceModified(dt.fencemod);return}
  if(t.id==='periodAddIncome'){openIncome();return}
  if(dt.delSpend){const sp=state.spend.find(x=>x.id===dt.delSpend);if(sp&&sp.method==='credit'){const card=state.debts.find(d=>d.isCard);if(card)card.balance=Math.round((card.balance-sp.amt)*100)/100;}state.spend=state.spend.filter(x=>x.id!==dt.delSpend);await save();toast('Removed');return}
  if(dt.delApplied){state.applied=state.applied.filter(x=>x.id!==dt.delApplied);await save();toast('Removed');return}
  if(dt.delPayment){
    const p=state.payments.find(x=>x.id===dt.delPayment);if(!p)return;
    const d=state.debts.find(dd=>dd.id===p.debtId);
    if(!confirm(`Reverse this ${money(p.amt)} payment${d?' to '+d.name:''}? Adds it back to the balance.`))return;
    if(d)d.balance=Math.round((d.balance+p.amt)*100)/100;
    state.payments=state.payments.filter(x=>x.id!==dt.delPayment);await save();toast('Removed');return
  }
  if(t.id==='exportBtn')exportData();
  else if(t.id==='importBtn')document.getElementById('importInput').click();
  else if(t.id==='csvBtn')document.getElementById('csvInput').click();
  else if(t.id==='detectBtn')document.getElementById('detectInput').click();
  else if(t.id==='resetCsvBtn')document.getElementById('resetCsvInput').click();
  else if(t.id==='reconBtn')openRecon();
  else if(t.id==='setStartBtn'){await reanchorOrigin(todayISO());}
  else if(t.id==='wipeBtn'){if(confirm('Erase ALL data including bills? Cannot be undone.')){state=BLANK();state.settings.lastModified=new Date().toISOString();await dbSet('state',state);render();toast('Erased — set up your bills on the Month tab')}}
  else if(t.id==='clearTxBtn'){if(confirm('Clear transactions but keep your bills & debts?')){state.income=[];state.spend=[];state.applied=[];state.payments=[];state.startBalance=null;state.startDate=null;await save();toast('Transactions cleared — bills kept')}}
});
document.getElementById('scroll').addEventListener('change',e=>{if(e.target.id==='importInput'&&e.target.files[0])importData(e.target.files[0]);if(e.target.id==='csvInput'&&e.target.files[0]){startCsvImport(e.target.files[0]);e.target.value=''}if(e.target.id==='detectInput'&&e.target.files[0]){startDetect(e.target.files[0]);e.target.value=''}if(e.target.id==='resetCsvInput'&&e.target.files[0]){resetAndRebuildFromCsv(e.target.files[0]);e.target.value=''}});
document.getElementById('scroll').addEventListener('input',async e=>{if(e.target.id==='investRate'){state.settings.investReturn=numv(e.target.value);await dbSet('state',state);clearTimeout(window._rt);window._rt=setTimeout(render,500)}});

/* ---------- Boot ---------- */
(async()=>{await openDB();await load();render();
  if('serviceWorker'in navigator){
    try{
      const reg=await navigator.serviceWorker.register('sw.js');
      // check for updates whenever the app regains focus
      reg.addEventListener('updatefound',()=>{
        const nw=reg.installing;
        if(!nw)return;
        nw.addEventListener('statechange',()=>{
          if(nw.state==='installed'&&navigator.serviceWorker.controller){
            // a new version is ready; activate it
            nw.postMessage&&nw.postMessage('skipWaiting');
            reg.waiting&&reg.waiting.postMessage('skipWaiting');
          }
        });
      });
      // when the new SW takes control, reload once to show fresh files
      let reloaded=false;
      navigator.serviceWorker.addEventListener('controllerchange',()=>{
        if(reloaded)return;reloaded=true;location.reload();
      });
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)reg.update().catch(()=>{})});
    }catch(e){}
  }
})();
