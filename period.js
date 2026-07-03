/* ============================================================
   Ledger — period.js
   ------------------------------------------------------------
   Period tab, rebuilt (BUILD-SPEC-v2 Phase 3) as a single
   continuous running chain:

     Opening balance    (= previous period's Closing; real money)
     + Pay              (income landing on payday dates)
     + Other income     (ad-hoc mid-period income, e.g. TD pay)
     − Bills & transfers paid   (bills AND fence/set-aside moves —
                                 one display bucket, distinct records)
     − Spent so far     (debit only — credit never moves the bank)
     = Closing balance  (live; equals the anchored real balance)

   Opening is computed via bankBalanceAsOf(period start), which IS
   the previous period's closing once every real movement is
   logged — the chain falls out of correct bookkeeping rather than
   being independently forced (HANDOFF-period-running-chain §6/Q2).

   Fence/transfer instances are recorded in state.applied[] with a
   `fenceId` field (vs `billId` for bills) — distinct record type,
   same array, so they flow through bankBalance()/export/import
   without a state-shape change.
   ============================================================ */

/* ---------- Pending bills this period ---------- */
function billDueDatesInPeriod(bill){
  const[s,e]=curBounds();let out=[];
  const months=new Set([s.getMonth(),e.getMonth()]);
  for(const mo of months){
    const yr=s.getMonth()===e.getMonth()?s.getFullYear():(mo===s.getMonth()?s.getFullYear():e.getFullYear());
    if(bill.cadence==='everyN'){
      if(mo%(bill.every||2)!==0)continue;
    }
    for(const day of(bill.days||[])){
      const dd=Math.min(day,lastDOM(yr,mo));
      const due=new Date(yr,mo,dd);
      if(due>=s&&due<=e)out.push(isoOf(yr,mo,dd));
    }
  }
  out=[...new Set(out)];
  // A semimonthly bill should appear at most ONCE per pay period.
  // If multiple of its due-days land in this period, keep only the earliest.
  if(bill.cadence==='semimonthly' && out.length>1){
    out=[out.sort()[0]];
  }
  return out;
}
function pendingBills(){
  const out=[];
  const[s,e]=curBounds();
  for(const b of state.bills){
    for(const ds of billDueDatesInPeriod(b)){
      // A bill counts as handled if ANY applied record for it falls in THIS period —
      // not only one dated exactly on the scheduled due day. This is what lets a CSV
      // import auto-confirm bills: the imported debit carries its real posting date
      // (a rent posting, a support transfer, etc.), which rarely
      // equals the bill's nominal due day. Matching by period means importing the
      // statement clears the bill off the "due" list with no manual tap — while a
      // hand-tapped "paid" on the exact day still matches too.
      const already=state.applied.some(a=>a.billId===b.id&&a.date>=isoOf(s.getFullYear(),s.getMonth(),s.getDate())&&a.date<=isoOf(e.getFullYear(),e.getMonth(),e.getDate()));
      if(!already)out.push({bill:b,date:ds});
    }
  }
  return out.sort((a,b)=>a.date.localeCompare(b.date));
}
/* ---------- Pending fence/transfer moves this period ----------
   One expected instance per set-aside per pay period (every period IS a pay).
   Ticked instances live in applied[] with fenceId. Scheduled fences (kids)
   fire on their literal day; manual ones (rent) whenever the user moves the
   money — either way, the tick is the user's explicit record of the transfer
   actually happening. Never a computed running total. */
function pendingFences(){
  const out=[];
  for(const f of(state.setAsides||[])){
    const already=state.applied.some(a=>a.fenceId===f.id&&inPeriod(a.date));
    if(!already)out.push(f);
  }
  return out;
}
function fenceLogDate(){
  // Log within the period being viewed: today if it's inside, else period start.
  const t=todayISO();
  if(inPeriod(t))return t;
  const[s]=curBounds();
  return isoOf(s.getFullYear(),s.getMonth(),s.getDate());
}

/* ---------- Current pay period (running-chain digest) ---------- */
function viewPeriod(){
  const[s,e]=curBounds();
  // Everything scoped to the current pay-period window via inPeriod().
  const income=state.income.filter(x=>inPeriod(x.date));
  const paydaySet=new Set((state.paydays||[]).map(p=>p.date));
  const payIncome=income.filter(x=>paydaySet.has(x.date));
  const otherIncome=income.filter(x=>!paydaySet.has(x.date));
  const payTotal=payIncome.reduce((a,x)=>a+x.amt,0);
  const otherTotal=otherIncome.reduce((a,x)=>a+x.amt,0);
  const allSpend=state.spend.filter(x=>inPeriod(x.date));
  // Transfers (money moved to your own savings / accounts, imported from CSV as a
  // debit tagged 'transfer') are REAL outflows — they must stay in the balance math
  // — but they are NOT discretionary spending, so they don't belong in "Spent so
  // far". Split them out and show them in the Bills & transfers bucket instead, so
  // "Spent so far" reflects only real coffee/dining/etc. spend.
  const transfers=allSpend.filter(x=>x.tag==='transfer');
  const spend=allSpend.filter(x=>x.tag!=='transfer');
  const spentTotal=spend.reduce((a,x)=>a+x.amt,0);
  // Only DEBIT spend leaves the bank this period. Credit spend raises the card
  // balance instead (money leaves when the card is paid), so it must NOT reduce
  // the closing bank balance — otherwise closing won't reconcile to bankBalance().
  const spentBank=spend.filter(x=>x.method!=='credit').reduce((a,x)=>a+x.amt,0);
  const transfersBank=transfers.filter(x=>x.method!=='credit').reduce((a,x)=>a+x.amt,0);
  const applied=state.applied.filter(x=>inPeriod(x.date));
  const appliedPaidAll=applied.reduce((a,x)=>a+x.amt,0);
  const appliedPaidBank=applied.filter(x=>!x.noDeduct).reduce((a,x)=>a+x.amt,0);
  const paidAll=appliedPaidAll+transfersBank;                    // display: bills + transfers
  const paidBank=appliedPaidBank+transfersBank;                  // both hit the bank
  const periodPayments=state.payments.filter(x=>inPeriod(x.date));
  const paymentsTotal=periodPayments.reduce((a,x)=>a+x.amt,0);
  const pend=pendingBills(); // bills due, not yet confirmed, this period
  const pendF=pendingFences(); // set-aside moves not yet ticked this period
  const pendTotal=pend.reduce((a,p)=>a+p.bill.amt,0)+pendF.reduce((a,f)=>a+(f.amount||0),0);

  // Opening = the bank as it stood the moment this period began — which IS the
  // previous period's closing (same continuous chain, one balance).
  const openISO=isoOf(s.getFullYear(),s.getMonth(),s.getDate());
  const opening=bankBalanceAsOf(openISO);
  // Closing = opening + everything that hits the bank this period.
  // For the live period this equals bankBalance() (your anchored real balance).
  const closing=Math.round((opening+payTotal+otherTotal-paidBank-spentBank-paymentsTotal)*100)/100;

  let h='';

  // --- Opening → flows → Closing waterfall (the running chain) ---
  h+=`<div class="section-label">This period <span class="sub">${fmtPeriodLabel()}</span></div>`;
  h+=`<div class="mathbox">
    <div class="mrow"><span class="mk">Opening balance <em style="font-style:normal;opacity:.55">(last period's closing)</em></span><span class="mv">${money(opening)}</span></div>
    <div class="mrow"><span class="mk">Pay</span><span class="mv" style="color:var(--mint)">${payTotal?'+'+money(payTotal):'—'}</span></div>
    ${otherTotal?`<div class="mrow"><span class="mk">Other income</span><span class="mv" style="color:var(--mint)">+${money(otherTotal)}</span></div>`:''}
    <div class="mrow"><span class="mk">Bills &amp; transfers</span><span class="mv">${paidBank?'−'+money(paidBank):'—'}</span></div>
    ${paidAll>paidBank?`<div class="mrow"><span class="mk" style="opacity:.7">Already paid <em style="font-style:normal;opacity:.7">(no balance change)</em></span><span class="mv" style="opacity:.7">${money(paidAll-paidBank)}</span></div>`:''}
    <div class="mrow"><span class="mk">Spent so far${spentTotal>spentBank?' <em style="font-style:normal;opacity:.6">(debit)</em>':''}</span><span class="mv">${spentBank?'−'+money(spentBank):'—'}</span></div>
    ${spentTotal>spentBank?`<div class="mrow"><span class="mk" style="opacity:.7">On credit card <em style="font-style:normal;opacity:.7">(not off bank)</em></span><span class="mv" style="color:var(--gold)">${money(spentTotal-spentBank)}</span></div>`:''}
    ${paymentsTotal?`<div class="mrow"><span class="mk">Debt payments</span><span class="mv">−${money(paymentsTotal)}</span></div>`:''}
    <div class="mrow"><span class="mk">Closing balance <em style="font-style:normal;opacity:.55">(carries to next period)</em></span><span class="mv" style="color:${closing<0?'var(--rose)':'var(--ink)'}">${money(closing)}</span></div>
    <div class="verdict">${pendTotal?`<b>${money(pendTotal)}</b> in bills &amp; transfers still to clear this period.`:'All bills &amp; transfers covered this period.'}</div>
  </div>`;

  // --- Pay + other income, with a real add affordance ---
  h+=`<div class="section-label">Income <span class="sub">tap to edit</span></div>`;
  if(!income.length){
    h+=`<div class="card" style="cursor:default"><div class="meta-line">No income logged in this period yet.</div></div>`;
  }else{
    for(const x of income){
      const isPay=paydaySet.has(x.date);
      h+=`<div class="card tappable" data-editincome="${x.id}"><div class="top">
        <div class="name">${esc(x.desc||'Income')}${isPay?' <span class="tagpill">payday</span>':''}</div><div class="figs"><b style="color:var(--mint)">+${money(x.amt)}</b></div></div>
        <div class="meta-line">${x.date.slice(5).replace('-','/')}</div></div>`;
    }
  }
  h+=`<button class="btn-ghost" id="periodAddIncome" style="margin-top:4px">+ Add income</button>`;

  // --- Set-aside transfers: due to move (tick) then handled with bills below ---
  if(pendF.length){
    h+=`<div class="section-label">Transfers to make <span class="sub">set-asides this period</span></div>`;
    for(const f of pendF)h+=`<div class="due"><button class="d-skip" data-skipfence="${f.id}">–</button>
      <div class="d-info"><div class="d-name">${esc(f.name)}</div><div class="d-sub">move to savings</div></div>
      <div class="d-amt" data-fencemod="${f.id}">${money(f.amount||0)}</div>
      <button class="d-ok" data-tickfence="${f.id}">✓</button></div>`;
  }

  // --- Bills: due now (confirm) then everything paid this period ---
  if(pend.length){
    h+=`<div class="section-label">Bills due <span class="sub">confirm to apply</span></div>`;
    for(const p of pend)h+=`<div class="due"><button class="d-skip" data-skipbill="${p.bill.id}" data-date="${p.date}">–</button>
      <div class="d-info"><div class="d-name">${esc(p.bill.name)}${p.bill.varies?' <span class="tagpill">varies</span>':''}</div><div class="d-sub">due ${p.date.slice(5).replace('-','/')}</div></div>
      <div class="d-amt">${money(p.bill.amt)}</div>
      <button class="d-ok" data-confirmbill="${p.bill.id}" data-date="${p.date}">✓</button></div>`;
  }
  if(applied.length||transfers.length){
    h+=`<div class="section-label">Bills &amp; transfers paid <span class="sub">${money0(paidAll)} this period</span></div>`;
    for(const a of applied){
      const isFence=!!a.fenceId;
      h+=`<div class="pb-row"><div class="r-dot" style="background:${isFence?'var(--mint)':'var(--violet)'}"></div>
        <div class="r-meta"><div class="r-name">${esc(a.name)}${a.noDeduct?' <span class="tagpill">already paid</span>':''}${isFence?' <span class="tagpill">transfer</span>':''}</div><div class="r-sub">${a.date.slice(5).replace('-','/')}</div></div>
        <div class="r-amt">−${money(a.amt).replace('−','')}</div>
        <button class="x" data-del-applied="${a.id}">×</button></div>`;
    }
    // CSV-imported transfers (money moved to your own savings/accounts) — real
    // outflows, shown here rather than in discretionary "Spends". Deletable via the
    // spend delete path since they live in spend[].
    for(const x of transfers){
      h+=`<div class="pb-row"><div class="r-dot" style="background:var(--mint)"></div>
        <div class="r-meta"><div class="r-name">${esc(x.desc||'Transfer out')} <span class="tagpill">transfer</span></div><div class="r-sub">${x.date.slice(5).replace('-','/')}</div></div>
        <div class="r-amt">−${money(x.amt).replace('−','')}</div>
        <button class="x" data-del-spend="${x.id}">×</button></div>`;
    }
  }

  // --- Spends this period: total + breakdown + full recent list ---
  const byTag={};spend.forEach(x=>{const t=x.tag||'untagged';byTag[t]=(byTag[t]||0)+x.amt});
  const te=Object.entries(byTag).sort((a,b)=>b[1]-a[1]);
  if(te.length){
    const max=te[0][1];
    h+=`<div class="section-label">Where it's going <span class="sub">${money0(spentTotal)} this period</span></div>`;
    h+=`<div class="card" style="cursor:default"><div class="leak">`;
    for(const[t,amt]of te)h+=`<div class="lrow"><div class="lname">${esc(t)}</div><div class="lbar"><i style="width:${max?Math.max(amt/max*100,3):0}%"></i></div><div class="lamt">${money0(amt)}</div></div>`;
    h+=`</div></div>`;
  }

  h+=`<div class="section-label">Spends <span class="sub">${spend.length} this period</span></div>`;
  if(!spend.length){
    h+=`<div class="empty"><span>◇</span>Nothing logged this period.</div>`;
  }else{
    const recent=[...spend].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
    for(const x of recent){
      const tagPill=x.tag?`<span class="tagpill tag-set">${esc(x.tag)}</span>`:`<span class="tagpill tag-add">+ tag</span>`;
      const csvPill=x.matched?`<span class="tagpill">✓ csv</span>`:'';
      const m=x.method==='credit'?'credit':'debit';
      h+=`<div class="tx"><div class="dot" style="background:${x.method==='credit'?'var(--gold)':'var(--ink-dim)'}"></div>
        <div class="meta" data-tagspend="${x.id}"><div class="t1">${esc(x.desc||x.tag||'Spending')}${tagPill}${csvPill}</div><div class="t2">${m} · ${x.date.slice(5).replace('-','/')}</div></div>
        <div class="amt tappable-amt" data-editspend="${x.id}">−${money(x.amt).replace('−','')}</div>
        <button class="x" data-del-spend="${x.id}">×</button></div>`;
    }
  }

  return h;
}

/* ---------- Fence/transfer tick actions (called from app.js's handler) ---------- */
async function tickFence(fenceId){
  const f=(state.setAsides||[]).find(x=>x.id===fenceId);if(!f)return;
  state.applied.push({id:uid(),fenceId:f.id,amt:f.amount||0,name:f.name,date:fenceLogDate()});
  await save();toast(f.name+' — transfer logged');
}
async function skipFence(fenceId){
  const f=(state.setAsides||[]).find(x=>x.id===fenceId);if(!f)return;
  state.applied.push({id:uid(),fenceId:f.id,amt:0,name:'(skipped) '+f.name,date:fenceLogDate()});
  await save();toast('Skipped this period');
}
async function tickFenceModified(fenceId){
  const f=(state.setAsides||[]).find(x=>x.id===fenceId);if(!f)return;
  const v=prompt(`Amount moved for ${f.name} this period?`,f.amount);
  if(v===null)return;
  const amt=Math.round(numv(v)*100)/100;
  state.applied.push({id:uid(),fenceId:f.id,amt,name:f.name,date:fenceLogDate()});
  await save();toast(f.name+' — '+money(amt)+' logged');
}

/* ---------- Bill confirm: 3-way (already paid / pay now / skip) ----------
   "Already paid" records the bill for history/analytics but flags it noDeduct so it
   does NOT move the balance. "Pay now" is the real deduction for money still in the
   account. "Skip" records nothing.

   PHASE 3.5 NOTE (BUILD-SPEC-v2 items 6/7): the payday-opens-period boundary shift
   DID eliminate the original reason for this 3-way — a bill's funding paycheck now
   opens the very period the bill falls in, so "funded by last period's pay" can no
   longer strand a bill in the wrong block (fundingPayDate/fundedBy are retired on
   that basis — see runway.js). BUT the "already paid" leg has a second, still-live
   use the spec's verification surfaced: FENCE-COVERED bills (e.g. Rent). The real
   cash flow there is two-hop — money left chequing earlier via the fence transfers,
   comes back from savings, and goes out to the landlord, netting ≈ zero at due
   time. Confirming such a bill with a full "pay now" deduction would double-count
   money the fence ticks already subtracted. Until that flow has its own answer,
   "already paid" remains the correct confirm for fence-covered bills, so the 3-way
   is KEPT (spec acceptance path (b): written note + concrete example). */
let billConfirmCtx={billId:null,date:null};
function openBillConfirm(billId,date){
  const b=state.bills.find(x=>x.id===billId);
  if(!b)return;
  billConfirmCtx={billId,date};
  document.getElementById('bcTitle').textContent=b.name;
  document.getElementById('bcHint').textContent=`Due ${(date||'').slice(5).replace('-','/')} · ${money(b.amt)}`;
  openSheet('billConfirmSheet');
}
function bcAmountFor(b){
  if(b.varies){const v=prompt(`Amount for ${b.name}?`,b.amt);if(v===null)return null;b.lastAmt=numv(v);return numv(v);}
  return b.amt;
}
document.getElementById('bcAlreadyPaid').onclick=async()=>{
  const b=state.bills.find(x=>x.id===billConfirmCtx.billId);if(!b)return;
  const amt=bcAmountFor(b);if(amt===null)return;
  // Recorded for analytics/history, but noDeduct → balance unchanged.
  state.applied.push({id:uid(),billId:b.id,amt,name:b.name,date:billConfirmCtx.date,noDeduct:true});
  closeSheets();await save();toast(b.name+' — marked paid (no balance change)');
};
document.getElementById('bcPayNow').onclick=async()=>{
  const b=state.bills.find(x=>x.id===billConfirmCtx.billId);if(!b)return;
  const amt=bcAmountFor(b);if(amt===null)return;
  // Real payment — subtracts from the bank via bankBalance()'s applied loop.
  state.applied.push({id:uid(),billId:b.id,amt,name:b.name,date:billConfirmCtx.date});
  closeSheets();await save();toast(b.name+' paid — came off balance');
};
document.getElementById('bcSkip').onclick=async()=>{
  state.applied.push({id:uid(),billId:billConfirmCtx.billId,amt:0,name:'(skipped)',date:billConfirmCtx.date});
  closeSheets();await save();toast('Skipped');
};
