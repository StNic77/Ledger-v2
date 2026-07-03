/* ============================================================
   Ledger — spend.js
   ------------------------------------------------------------
   Spend tab: viewSpend(), the number pad (openPad/openPayPad/
   padRender/wireQuickGrid + pad sheet wiring), income capture
   (openIncome + wiring), re-tagging (openTagPicker + wiring),
   and the QUICK/TAGS/TAG_RULES/autoTag tables used only here.
   ============================================================ */

/* ---------- Merchant auto-tag map (from real merchants) ---------- */
const TAG_RULES=[
  [/MILANO|COFFEE CABI|RISE AND GR|RHINO|LANEWAY|STARBUCKS|TIM HORTON|MUDSHARK|THE MILL|CEDAR STAND|SP CAFE|PRESOTEA|ARCHIBALD/i,'coffee'],
  [/QUALITY FOODS|THRIFTY|WALMART|COSTCO|REAL CDN|SUPERS|YIG|OLD FARM|BULK BARN|CO-OP|SUPERMARCHE|TASTY FOODS|HUGH|QUESADA/i,'groceries'],
  [/MCDONALD|SUBWAY|A W STORE|HARVEY|TST-|RESTAUR|SUSHI|DELI|PIZZA|TACO|WHITESPOT|SOUP|NUBO|KOYO|EUREST|SCHWARTZ|BISM|PHO|AHRA|BREAK CAFE|SHED|GELATO|BENINO/i,'dining'],
  [/CHEVRON|CHV|GAS|PETRO|ESSO|SHELL/i,'fuel'],
  [/LIQUOR|CASCADIA|LEEWARD|BCLC|BC LIQUOR|BEER|WINE/i,'alcohol'],
  [/CINEPLEX|AQUARI|CANDY JAR|MOVIE|THEATRE|ENTERT/i,'entertainment'],
];
function autoTag(desc){for(const[re,tag]of TAG_RULES)if(re.test(desc))return tag;return ''}

/* ---------- Quick-spend categories + default method ---------- */
const QUICK=[
  {label:'Coffee',tag:'coffee',method:'debit'},
  {label:'Dining out',tag:'dining',method:'debit'},
  {label:'Fuel',tag:'fuel',method:'credit'},
  {label:'Groceries',tag:'groceries',method:'credit'},
  {label:'Entertainment',tag:'entertainment',method:'debit'},
  {label:'Alcohol/bar',tag:'alcohol',method:'debit'},
  {label:'Kids/family',tag:'kids',method:'debit'},
  {label:'Vehicle maint.',tag:'vehicle',method:'debit'},
  {label:'Yard maint.',tag:'yard',method:'debit'},
  {label:'Household',tag:'household',method:'debit'},
];
// Canonical tag list for the re-tag picker (derived from QUICK so they stay in
// sync). 'untagged' clears a tag back to none.
const TAGS=QUICK.map(q=>({label:q.label,tag:q.tag}));

function viewSpend(){
  let h='';
  // quick-spend grid
  h+=`<div class="section-label">Quick log <span class="sub">tap, type, done</span></div>`;
  h+=`<div class="quickgrid">`;
  QUICK.forEach((q,i)=>{h+=`<button data-quick="${i}">${esc(q.label)}<span class="qmethod ${q.method}">${q.method}</span></button>`});
  h+=`</div>`;

  // debt payment shortcuts — pay card / LoC straight from here
  const payable=state.debts.filter(d=>d);
  if(payable.length){
    h+=`<div class="section-label">Pay a debt <span class="sub">comes off your bank</span></div>`;
    h+=`<div class="paygrid">`;
    for(const d of payable){
      h+=`<button class="paybtn" data-paypad="${d.id}" data-paylabel="${esc('Pay '+d.name)}">Pay ${esc(d.name)}<span class="pbal">${money0(debtBalance(d))}</span></button>`;
    }
    h+=`</div>`;
  }

  // this period's spend leak
  const spend=state.spend.filter(x=>inPeriod(x.date));
  const byTag={};spend.forEach(x=>{const t=x.tag||'untagged';byTag[t]=(byTag[t]||0)+x.amt});
  const te=Object.entries(byTag).sort((a,b)=>b[1]-a[1]);
  const spentTotal=spend.reduce((a,x)=>a+x.amt,0);
  if(te.length){
    const max=te[0][1];
    h+=`<div class="section-label">Where it's going <span class="sub">${money0(spentTotal)} this period</span></div>`;
    h+=`<div class="card" style="cursor:default"><div class="leak">`;
    for(const[t,amt]of te)h+=`<div class="lrow"><div class="lname">${esc(t)}</div><div class="lbar"><i style="width:${max?Math.max(amt/max*100,3):0}%"></i></div><div class="lamt">${money0(amt)}</div></div>`;
    h+=`</div></div>`;
  }

  // recent spend entries
  const recent=[...spend].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)).slice(0,40);
  h+=`<div class="section-label">Recent</div>`;
  if(!recent.length){h+=`<div class="empty"><span>◇</span>Nothing logged this period.<br>Tap a button above to start.</div>`;return h;}
  for(const x of recent){
    const tagPill=x.tag?`<span class="tagpill tag-set">${esc(x.tag)}</span>`:`<span class="tagpill tag-add">+ tag</span>`;
    const m=x.method==='credit'?'credit':'debit';
    h+=`<div class="tx"><div class="dot" style="background:${x.method==='credit'?'var(--gold)':'var(--ink-dim)'}"></div>
      <div class="meta" data-tagspend="${x.id}"><div class="t1">${esc(x.desc||x.tag||'Spending')}${tagPill}</div><div class="t2">${m} · ${x.date.slice(5).replace('-','/')}</div></div>
      <div class="amt tappable-amt" data-editspend="${x.id}">−${money(x.amt).replace('−','').replace('$','$')}</div>
      <button class="x" data-del-spend="${x.id}">×</button></div>`;
  }
  return h;
}

/* ---------- Number pad ---------- */
let padCents=0,padMethod='debit',padTag='',padLabel='Spending',padDate=todayISO(),padPayDebtId=null;
const WARN_THRESHOLD=500;
function openPad(quickIdx){
  padCents=0;padDate=todayISO();padPayDebtId=null;
  if(quickIdx!=null){const q=QUICK[quickIdx];padTag=q.tag;padLabel=q.label;padMethod=q.method;}
  else{padTag='';padLabel='Spending';padMethod='debit';}
  document.getElementById('padCat').textContent=padLabel;
  document.getElementById('padDebit').classList.toggle('on',padMethod==='debit');
  document.getElementById('padCredit').classList.toggle('on',padMethod==='credit');
  // show the debit/credit toggle for normal spends
  const tog=document.getElementById('padMethod');if(tog)tog.style.display='';
  document.getElementById('padDateBtn').textContent='Today';
  document.getElementById('padDate').value=padDate;
  padRender();openSheet('padSheet');
}
function openPayPad(debtId,label){
  padCents=0;padDate=todayISO();padPayDebtId=debtId;
  padTag='';padLabel=label;padMethod='debit';
  document.getElementById('padCat').textContent=label;
  // hide debit/credit toggle — a debt payment always comes off the bank
  const tog=document.getElementById('padMethod');if(tog)tog.style.display='none';
  document.getElementById('padDateBtn').textContent='Today';
  document.getElementById('padDate').value=padDate;
  padRender();openSheet('padSheet');
}
function padRender(){
  const v=padCents/100;
  document.getElementById('padAmt').textContent=money(v).replace('−','');
  const w=document.getElementById('padWarn');
  if(v>WARN_THRESHOLD)w.textContent=`${money(v)} is high for a quick log — sure?`;
  else w.textContent='';
}
function wireQuickGrid(){
  document.querySelectorAll('[data-quick]').forEach(b=>b.onclick=()=>openPad(+b.dataset.quick));
  document.querySelectorAll('[data-paypad]').forEach(b=>b.onclick=()=>openPayPad(b.dataset.paypad,b.dataset.paylabel));
}
document.querySelectorAll('.keypad button').forEach(b=>b.onclick=()=>{
  const k=b.dataset.k;
  if(k==='back')padCents=Math.floor(padCents/10);
  else if(k==='00')padCents=Math.min(padCents*100,99999999);
  else padCents=Math.min(padCents*10+(+k),99999999);
  padRender();
});
document.getElementById('padDebit').onclick=()=>{padMethod='debit';document.getElementById('padDebit').classList.add('on');document.getElementById('padCredit').classList.remove('on')};
document.getElementById('padCredit').onclick=()=>{padMethod='credit';document.getElementById('padCredit').classList.add('on');document.getElementById('padDebit').classList.remove('on')};
document.getElementById('padDateBtn').onclick=()=>document.getElementById('padDate').showPicker?document.getElementById('padDate').showPicker():document.getElementById('padDate').click();
document.getElementById('padDate').onchange=e=>{padDate=e.target.value||todayISO();const t=padDate===todayISO()?'Today':padDate.slice(5).replace('-','/');document.getElementById('padDateBtn').textContent=t};
document.getElementById('padSave').onclick=async()=>{
  const amt=padCents/100;
  if(amt<=0)return toast('Type an amount');
  if(padPayDebtId){
    // Debt payment: lower the debt balance and record a payment (which also
    // lowers the bank balance via bankBalance()'s payments subtraction).
    const d=state.debts.find(x=>x.id===padPayDebtId);
    if(d)d.balance=Math.round((d.balance-amt)*100)/100;
    state.payments.push({id:uid(),debtId:padPayDebtId,amt:Math.round(amt*100)/100,date:padDate});
    closeSheets();await save();toast(`Paid ${money(amt)} · ${padLabel}`);
    return;
  }
  state.spend.push({id:uid(),amt,desc:padLabel==='Spending'?'':padLabel,tag:padTag,method:padMethod,date:padDate,source:'manual'});
  // A credit-card spend raises the card balance (you owe more). It does NOT touch
  // the bank — that only moves when you pay the card. Debit spend leaves the card alone.
  if(padMethod==='credit'){const card=state.debts.find(d=>d.isCard);if(card)card.balance=Math.round((card.balance+amt)*100)/100;}
  closeSheets();await save();toast(`Logged ${money(amt)} · ${padLabel}`);
};

/* ---------- Income ---------- */
let editIncomeId=null;
function openIncome(incId){
  // incId is an income id when editing; null/undefined (or an Event from the hero
  // eyebrow click) means add-new.
  const existing=(typeof incId==='string')?state.income.find(x=>x.id===incId):null;
  editIncomeId=existing?existing.id:null;
  document.getElementById('incTitle').textContent=existing?'Edit income':'Add income';
  document.getElementById('incAmt').value=existing?existing.amt:'';
  document.getElementById('incDesc').value=existing?existing.desc:'Paycheck';
  document.getElementById('incDate').value=existing?existing.date:todayISO();
  document.getElementById('incDelete').style.display=existing?'block':'none';
  document.getElementById('incSave').textContent=existing?'Save changes':'Add income';
  openSheet('incSheet');
  setTimeout(()=>document.getElementById('incAmt').focus(),300);
}
document.getElementById('incSave').onclick=async()=>{
  const amt=numv(document.getElementById('incAmt').value);
  if(amt<=0)return toast('Enter an amount');
  const date=document.getElementById('incDate').value||todayISO();
  const desc=document.getElementById('incDesc').value.trim()||'Income';
  if(editIncomeId){
    // Edit the EXACT entry by id — so renaming, re-dating, or changing the amount
    // all update the same record instead of spawning a duplicate.
    const e=state.income.find(x=>x.id===editIncomeId);
    if(e)Object.assign(e,{amt,desc,date});
  }else{
    state.income.push({id:uid(),amt,desc,date,source:'manual'});
  }
  closeSheets();await save();toast('Income saved');
};
document.getElementById('incDelete').onclick=async()=>{
  if(editIncomeId&&confirm('Delete this income entry? This lowers your bank balance.')){
    state.income=state.income.filter(x=>x.id!==editIncomeId);
    closeSheets();await save();toast('Income deleted');
  }
};

/* ---------- Re-tag a spend entry ---------- */
let tagSpendId=null;
function openTagPicker(spendId){
  tagSpendId=spendId;
  const sp=state.spend.find(x=>x.id===spendId);
  if(!sp)return;
  document.getElementById('tagPickerDesc').textContent=sp.desc||csvMerchant(sp.desc||'')||'Spending';
  // The fixed quick-grid tags, plus any CUSTOM tags already in use elsewhere (so a
  // custom category like "Italy trip" is one tap the second time, not retyped). A
  // tag is "custom" if it isn't one of the fixed set.
  const fixedTags=new Set(TAGS.map(t=>t.tag));
  const customTags=[...new Set(state.spend.map(x=>x.tag).filter(t=>t&&!fixedTags.has(t)))].sort();
  let h='';
  for(const t of TAGS){
    h+=`<button class="tagopt ${sp.tag===t.tag?'on':''}" data-settag="${esc(t.tag)}">${esc(t.label)}</button>`;
  }
  for(const t of customTags){
    h+=`<button class="tagopt custom ${sp.tag===t?'on':''}" data-settag="${esc(t)}">${esc(t)}</button>`;
  }
  h+=`<button class="tagopt customnew" data-customtag="1">＋ Custom…</button>`;
  h+=`<button class="tagopt clear ${!sp.tag?'on':''}" data-settag="">Untagged</button>`;
  document.getElementById('tagPickerGrid').innerHTML=h;
  openSheet('tagSheet');
}
document.getElementById('tagPickerGrid').addEventListener('click',async e=>{
  const custom=e.target.closest('[data-customtag]');
  if(custom){
    const sp0=state.spend.find(x=>x.id===tagSpendId);
    const ans=prompt('Name this expense category\n\n(e.g. "Italy trip", "Parking", "Gift") — it becomes its own category in Analytics.',
      (sp0&&sp0.tag)||'');
    if(ans!==null){
      const name=ans.trim();
      const sp=state.spend.find(x=>x.id===tagSpendId);
      if(sp){sp.tag=name;closeSheets();await save();toast(name?('Tagged '+name):'Tag cleared');}
    }
    return;
  }
  const b=e.target.closest('[data-settag]');
  if(!b)return;
  const sp=state.spend.find(x=>x.id===tagSpendId);
  if(sp){sp.tag=b.dataset.settag;closeSheets();await save();toast(sp.tag?('Tagged '+sp.tag):'Tag cleared');}
});

/* ---------- Edit a spend entry's amount/date/description/method (Phase 4) ----------
   Everything downstream (bankBalance, Period, Analytics) reads state.spend live —
   no denormalized totals to update — EXCEPT the credit card's balance, which is a
   plain user-set number bumped at entry time. So a method or amount change here
   must reverse the OLD effect on the card and apply the NEW one, or the card
   balance silently drifts out of sync with the edit. Tag is untouched — that stays
   the tag picker's job. */
let editSpendId=null;
function openEditSpend(spendId){
  const sp=state.spend.find(x=>x.id===spendId);
  if(!sp)return;
  editSpendId=spendId;
  document.getElementById('esAmt').value=sp.amt;
  document.getElementById('esDesc').value=sp.desc||'';
  document.getElementById('esDate').value=sp.date;
  document.getElementById('esDebit').classList.toggle('on',sp.method!=='credit');
  document.getElementById('esCredit').classList.toggle('on',sp.method==='credit');
  openSheet('editSpendSheet');
  setTimeout(()=>document.getElementById('esAmt').focus(),300);
}
document.getElementById('esDebit').onclick=()=>{document.getElementById('esDebit').classList.add('on');document.getElementById('esCredit').classList.remove('on')};
document.getElementById('esCredit').onclick=()=>{document.getElementById('esCredit').classList.add('on');document.getElementById('esDebit').classList.remove('on')};
document.getElementById('esSave').onclick=async()=>{
  const sp=state.spend.find(x=>x.id===editSpendId);
  if(!sp)return;
  const amt=numv(document.getElementById('esAmt').value);
  if(amt<=0)return toast('Enter an amount');
  const date=document.getElementById('esDate').value||sp.date;
  const desc=document.getElementById('esDesc').value.trim();
  const method=document.getElementById('esCredit').classList.contains('on')?'credit':'debit';
  // Reverse old card effect, apply new one, only if either side is credit.
  if(sp.method==='credit'||method==='credit'){
    const card=state.debts.find(d=>d.isCard);
    if(card){
      if(sp.method==='credit')card.balance=Math.round((card.balance-sp.amt)*100)/100;
      if(method==='credit')card.balance=Math.round((card.balance+amt)*100)/100;
    }
  }
  Object.assign(sp,{amt:Math.round(amt*100)/100,desc,date,method});
  closeSheets();await save();toast('Spend updated');
};
document.getElementById('esDelete').onclick=async()=>{
  const sp=state.spend.find(x=>x.id===editSpendId);
  if(!sp)return;
  if(!confirm('Delete this spend entry?'))return;
  if(sp.method==='credit'){const card=state.debts.find(d=>d.isCard);if(card)card.balance=Math.round((card.balance-sp.amt)*100)/100;}
  state.spend=state.spend.filter(x=>x.id!==editSpendId);
  closeSheets();await save();toast('Deleted');
};

