/* ============================================================
   Ledger — runway.js
   ------------------------------------------------------------
   Runway tab: viewRunway(), runwayBlocks() and its forecast-line/
   pay-override plumbing, PLUS bill & set-aside (fence) master-data
   CRUD (openBill/openAside + their sheets) since both are edited
   from the Runway tab's "+" affordances, and the balance
   diagnostic sheet (openBalanceInfo) since its entry point renders
   inside viewRunway(). See RUNWAY-SPEC.md for the sealed-forecast
   model this file implements.
   ============================================================ */

function billDueDatesInWindow(bill,s,e){
  const out=[];
  const months=new Set();
  const cur=new Date(s.getFullYear(),s.getMonth(),1);
  const end=new Date(e.getFullYear(),e.getMonth(),1);
  while(cur<=end){months.add(cur.getFullYear()+'-'+cur.getMonth());cur.setMonth(cur.getMonth()+1);}
  for(const key of months){
    const[yr,mo]=key.split('-').map(Number);
    if(bill.cadence==='everyN'&&mo%(bill.every||2)!==0)continue;
    for(const day of(bill.days||[])){
      const dd=Math.min(day,lastDOM(yr,mo));
      const due=new Date(yr,mo,dd);
      if(due>=s&&due<=e)out.push(isoOf(yr,mo,dd));
    }
  }
  let u=[...new Set(out)];
  if(bill.cadence==='semimonthly'&&u.length>1){
    // one half-month window holds at most one occurrence — keep the earliest
    const byPeriod={};
    for(const ds of u){const d=new Date(ds+'T12:00:00');const k=d.getFullYear()+'-'+d.getMonth()+'-'+(d.getDate()<=15?'A':'B');(byPeriod[k]=byPeriod[k]||[]).push(ds);}
    u=Object.values(byPeriod).map(a=>a.sort()[0]);
  }
  return u.sort();
}
/* fundingPayDate() and the bill.fundedBy override were RETIRED here (BUILD-SPEC-v2
   Phase 3.5). Under payday-opened periods, the paycheck that funds a bill opens the
   very period the bill's due date falls in, so "which paycheck funds this" and the
   period containing the due date are the same thing — a bill is simply assigned to
   the block whose [s,e] contains its due date (see runwayBlocks below). */

/* ------------------------------------------------------------
   runwayBlocks(n) — SEALED FORECAST computation (RUNWAY-SPEC §7)
   ------------------------------------------------------------
   Pure function of (state, today). NO side effects, NO writes.
   Each block is a uniform list of signed LineItems:
     {label, amount(signed), kind:'pay'|'bill'|'fence'|'forecast', source:'auto'|'user', ...}
   Available = signed sum of the block's lines.

   Two structural rules (the landmines):
   • CURRENT block opens from bankBalance() — pay is ALREADY inside it, so NO
     separate pay line (would double-count, the past bug). Its opening is shown
     as a balance line that contributes to the sum.
   • FUTURE blocks have no real balance: they open with an Estimated Pay line and
     stand alone (no carry-forward of any prior block's leftover).

   Credit filter: bankBalance()/bankBalanceAsOf() already exclude credit spend
   internally; this function never re-derives a bank figure from spend[] directly.
   ------------------------------------------------------------ */
function runwayBlocks(n){
  const blocks=[];
  let cursor=new Date(); // live period anchor
  for(let i=0;i<n;i++){
    const[s,e]=periodBounds(cursor);
    blocks.push({s:new Date(s),e:new Date(e),key:periodKeyOf(s),live:i===0,lines:[]});
    const nx=new Date(e);nx.setDate(nx.getDate()+1);cursor=nx;
  }
  const spanStart=blocks[0].s, spanEnd=blocks[blocks.length-1].e;

  // --- Estimated pay value for future blocks (global, may be overridden per block) ---
  const userExpected=(state.settings&&typeof state.settings.expectedPay==='number')?state.settings.expectedPay:null;
  const paid=state.income.filter(x=>x.amt>0).map(x=>x.amt).sort((a,b)=>a-b);
  const median=paid.length?paid[Math.floor(paid.length/2)]:0;
  const globalPay=userExpected!=null?userExpected:median;
  const globalPayIsEst=userExpected==null;

  // Forecast namespace (defensive — migrate() guarantees these, but stay pure-safe).
  const rw=state.runway||{};
  const forecastLines=Array.isArray(rw.forecastLines)?rw.forecastLines:[];
  const payOverrides=Array.isArray(rw.payOverrides)?rw.payOverrides:[];
  const defOverrides=Array.isArray(rw.defOverrides)?rw.defOverrides:[];

  // periodKeys in render order, so "recur applies to this period and all LATER ones"
  // becomes an index comparison.
  const keyOrder=blocks.map(b=>b.key);
  const idxOf=k=>keyOrder.indexOf(k);

  // A forecast/override entry applies to a block if: same period, OR it recurs and
  // its start period is EARLIER in the rendered window (forward-only in time).
  const appliesTo=(entry,blkIdx)=>{
    const ei=idxOf(entry.periodKey);
    if(ei===-1)return entry.recur&&blkIdx>=0&&earlierThanWindow(entry.periodKey,blocks[0].key)?true:false;
    return entry.recur?(blkIdx>=ei):(blkIdx===ei);
  };

  const fencedBillIds=new Set((state.setAsides||[]).filter(f=>f.billId).map(f=>f.billId));

  // Debt payments (Phase 5) — Runway calls INTO Debt's own payoff calc rather
  // than reimplementing it, computed once per debt so every block's line reads
  // the same schedule at its own index (schedules are period-indexed 1:1 with
  // these blocks — see debtPayoffSchedule's cadence note in debt.js).
  const debtSchedules={};
  for(const d of state.debts){
    if(d.plannedPayment>0)debtSchedules[d.id]=debtPayoffSchedule(d,blocks.length);
  }

  blocks.forEach((blk,bi)=>{
    const lines=blk.lines;

    // 1) OPENING + PAY -------------------------------------------------------
    // THREE tiers:
    //  • CURRENT (bi 0): available IS the anchored real balance. You keep it true by
    //    downloading a CSV or amending the balance on the Spend page. Commitments are
    //    shown muted for context but do NOT change the number — reality already
    //    reflects them. Nothing here is a forecast.
    //  • NEXT (bi 1): the one carry-forward hop. Opens with the current block's
    //    leftover (your real balance) carried in, + expected pay, − that period's
    //    commitments = probable spend money.
    //  • LATER (bi ≥ 2): stand alone. Expected pay − commitments only, no carry-in.
    if(bi===0){
      // Anchored real balance — the authoritative number.
      lines.push({label:'Balance now',amount:bankBalance(),kind:'open',source:'auto',anchor:true});
      // Show this period's pay (logged) for context, but it's already inside the balance.
      const inc=state.income.filter(x=>{const d=new Date(x.date+'T12:00:00');return d>=blk.s&&d<=blk.e;});
      const payAmt=Math.round(inc.reduce((a,x)=>a+x.amt,0)*100)/100;
      if(payAmt!==0)lines.push({label:inc.length===1&&inc[0].desc?inc[0].desc:'Pay',amount:0,dispAmt:payAmt,kind:'pay',source:'auto',context:true});
    }else if(bi===1){
      // Carry the current block's leftover (its available) into this block.
      const carry=blocks[0].available;
      lines.push({label:'Carried from now',amount:carry,kind:'open',source:'auto'});
      const ov=resolveOverride(payOverrides,bi,appliesTo);
      const payAmt=ov?ov.amount:globalPay, isEst=ov?false:globalPayIsEst;
      lines.push({label:'Expected pay',amount:payAmt,kind:'pay',source:ov?'user':'auto',est:isEst,periodKey:blk.key});
    }else{
      // Stand-alone future block: just this paycheck vs its commitments.
      const ov=resolveOverride(payOverrides,bi,appliesTo);
      const payAmt=ov?ov.amount:globalPay, isEst=ov?false:globalPayIsEst;
      lines.push({label:'Estimated pay',amount:payAmt,kind:'pay',source:ov?'user':'auto',est:isEst,periodKey:blk.key});
    }

    const isContextOnly=(bi===0); // current block: commitments are informational only

    // 2) BILLS due in this block ----------------------------------------------
    // A bill belongs to the block whose window contains its due date — under
    // payday-opened periods this IS "the paycheck that funds it" (that paycheck
    // opened the block). Direct date containment also avoids a key-mismatch that
    // periodKeyOf(dueDate) would hit now that periods span month boundaries.
    // A bill covered by a set-aside is shown muted and not subtracted (the fence
    // accounts for it). On the CURRENT block, ALL commitments are context-only.
    const billLines=[];
    for(const b of state.bills){
      const dues=billDueDatesInWindow(b,spanStart,spanEnd);
      for(const ds of dues){
        const dd=new Date(ds+'T12:00:00');
        if(dd<blk.s||dd>blk.e)continue;
        const covered=fencedBillIds.has(b.id);
        const due=ds.slice(5).replace('-','/');
        const sub=(covered||isContextOnly)?0:-b.amt;
        billLines.push({
          label:b.name, due, amount:sub, fullAmt:b.amt,
          kind:'bill', source:'auto', covered, context:isContextOnly&&!covered, billId:b.id
        });
      }
    }
    billLines.sort((a,b)=>a.due.localeCompare(b.due));
    for(const bl of billLines)lines.push(bl);

    // 3) FENCES (set-asides) — subtract on forecast blocks; context-only on current
    for(const f of(state.setAsides||[])){
      lines.push({label:f.name,amount:isContextOnly?0:-(f.amount||0),fullAmt:f.amount||0,kind:'fence',source:'auto',context:isContextOnly});
    }

    // 3.5) DEBT planned payments (Phase 5) — muted per-period line. On the
    // final payoff period the schedule itself already shrinks the payment to
    // the actual remaining balance (see debt.js), so Runway just displays
    // whatever the schedule says for this index — it never recomputes.
    for(const d of state.debts){
      const sched=debtSchedules[d.id];
      if(!sched)continue;
      const p=sched.periods[bi];
      if(!p)continue; // already paid off in an earlier block — no line
      lines.push({label:d.name,amount:isContextOnly?0:-p.payment,kind:'debt',source:'auto',context:isContextOnly,debtId:d.id,isFinalPayment:p.isFinal,fullAmt:p.payment});
    }

    // 4) USER FORECAST LINES (one-off or recurring) -------------------------
    // A forecast line is genuinely hypothetical even in the current period, so it
    // DOES apply on the current block (unlike auto commitments, which are context).
    // A recurring line may carry PER-PERIOD EXCEPTIONS: editing one instance writes
    // an exception for that periodKey so the other periods keep the original value.
    for(const fl of forecastLines){
      if(!appliesTo(fl,bi))continue;
      const ex=fl.exceptions&&fl.exceptions[blk.key];
      if(ex&&ex.deleted)continue; // this one instance was removed
      const amount=Math.round(((ex&&typeof ex.amount==='number')?ex.amount:(fl.amount||0))*100)/100;
      const label=(ex&&ex.label)?ex.label:(fl.label||'Forecast');
      lines.push({label,amount,kind:'forecast',source:'user',lineId:fl.id,periodKey:blk.key,recur:!!fl.recur,exception:!!ex});
    }

    // 5) AVAILABLE = signed sum of contributing lines -----------------------
    blk.available=Math.round(lines.reduce((a,l)=>a+l.amount,0)*100)/100;
  });
  return blocks;
}
// True if periodKey k is strictly before the window's first block key. Used so a
// recurring entry whose start period scrolled off the top still applies forward.
function earlierThanWindow(k,firstKey){return periodOrdinal(k)<periodOrdinal(firstKey);}
// The override that applies to block index bi: among all applicable entries, the
// one whose own start period is LATEST (so a newer recurring override supersedes an
// older one). Returns the entry or null.
function periodOrdinal(k){const p=k.split('|');return (+p[0])*24+(+p[1])*2+(p[2]==='A'?0:1);}
function resolveOverride(list,bi,appliesTo){
  let best=null,bestOrd=-Infinity;
  for(const e of list){
    if(appliesTo(e,bi)){
      const ord=periodOrdinal(e.periodKey||'0|0|A');
      if(ord>=bestOrd){best=e;bestOrd=ord;}
    }
  }
  return best;
}
function viewRunway(){
  const blocks=runwayBlocks(6);
  let h=`<div class="section-label">Runway <span class="sub">a forecast through the quarter</span></div>`;
  h+=`<div class="hint" style="padding:0 8px 6px;line-height:1.5">A planning view — nothing here is a confirmed balance. The current block starts from your real balance; each future block starts from an estimated paycheck. Bills group under the paycheck that <em>funds</em> them, not the calendar month. The colour of each <b>Available</b> shows how tight that period gets.</div>`;
  // Past feeds future: a way through to the backward-looking leak picture.
  h+=`<button class="an-link" data-anopen="1">📊 Analytics — where the money's been going ›</button>`;

  blocks.forEach((blk)=>{
    const lbl=`${blk.s.toLocaleDateString('en',{month:'short'})} ${blk.s.getDate()} – ${blk.e.toLocaleDateString('en',{month:'short'})} ${blk.e.getDate()}`;
    h+=`<div class="rwblock${blk.live?' live':''}">`;
    // Current-block header shows where today sits in the period (orientation only).
    if(blk.live){
      const today=new Date();
      const span=(blk.e-blk.s)||1;
      const pct=Math.max(0,Math.min(100,Math.round(((today-blk.s)/span)*100)));
      h+=`<div class="rw-head"><span class="rw-range">${lbl} · today ${today.getDate()}${ordinal(today.getDate())}</span><span class="rw-here">you are here</span></div>`;
      h+=`<div class="rw-prog"><i style="width:${pct}%"></i></div>`;
    }else{
      h+=`<div class="rw-head"><span class="rw-range">${lbl}</span></div>`;
    }

    // Line list. On the current block, auto commitments are context-only (muted,
    // no subtraction); on forecast blocks they subtract normally.
    for(const ln of blk.lines){
      if(ln.kind==='open'){
        if(ln.anchor){
          // Current block: the authoritative real balance. Tap for breakdown / re-anchor.
          h+=`<div class="rw-line rw-opening" data-openinfo="1"><span class="rw-k">${esc(ln.label)} <em class="rw-info">ⓘ</em></span><span class="rw-v">${money0(ln.amount)}</span></div>`;
        }else{
          // Next block: carried-in leftover from the current block.
          h+=`<div class="rw-line"><span class="rw-k">${esc(ln.label)}</span><span class="rw-v">${money0(ln.amount)}</span></div>`;
        }
      }else if(ln.kind==='pay'){
        if(ln.context){
          // Current block: pay already inside the balance — show the real
          // amount, just muted, so it's still readable at a glance.
          h+=`<div class="rw-line context"><span class="rw-k">${esc(ln.label)} <span class="rw-cov">in balance</span></span><span class="rw-v">+${money0(ln.dispAmt||0)}</span></div>`;
        }else{
          const tag=ln.est?' <em class="rw-est">est. · tap to set</em>':' <em class="rw-info">✎</em>';
          h+=`<div class="rw-line rw-editpay" data-rwpay="${blk.key}"><span class="rw-k">${esc(ln.label)}${tag}</span><span class="rw-v pos">+${money0(ln.amount)}</span></div>`;
        }
      }else if(ln.kind==='bill'){
        if(ln.covered){
          h+=`<div class="rw-line bill covered"><span class="rw-k">${esc(ln.label)} <em class="rw-due">${ln.due}</em> <span class="rw-cov">covered by set-aside</span></span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }else if(ln.context){
          h+=`<div class="rw-line bill context"><span class="rw-k">${esc(ln.label)} <em class="rw-due">${ln.due}</em> <span class="rw-cov">in balance</span></span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }else{
          h+=`<div class="rw-line bill pending"><span class="rw-k">− ${esc(ln.label)} <em class="rw-due">${ln.due}</em></span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }
      }else if(ln.kind==='fence'){
        if(ln.context){
          h+=`<div class="rw-line fence context"><span class="rw-k">⊟ ${esc(ln.label)} <span class="rw-cov">in balance</span></span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }else{
          h+=`<div class="rw-line fence"><span class="rw-k">⊟ ${esc(ln.label)}</span><span class="rw-v">−${money0(-ln.amount)}</span></div>`;
        }
      }else if(ln.kind==='debt'){
        if(ln.context){
          h+=`<div class="rw-line debt context"><span class="rw-k">◧ ${esc(ln.label)} <span class="rw-cov">in balance</span></span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }else{
          h+=`<div class="rw-line debt"><span class="rw-k">◧ ${esc(ln.label)}${ln.isFinalPayment?' <span class="rw-cov">final payment</span>':''}</span><span class="rw-v">−${money0(ln.fullAmt)}</span></div>`;
        }
      }else if(ln.kind==='forecast'){
        const pos=ln.amount>=0;
        h+=`<div class="rw-line forecast" data-rwline="${ln.lineId}" data-rwperiod="${ln.periodKey}"><span class="rw-k">${pos?'+':'−'} ${esc(ln.label)}${ln.exception?' <span class="rw-cov">edited</span>':''} <em class="rw-info">✎</em></span><span class="rw-v ${pos?'pos':''}">${pos?'+':'−'}${money0(Math.abs(ln.amount))}</span></div>`;
      }
    }
    // + add line affordance, bottom of the list
    h+=`<button class="rw-addline" data-rwaddline="${blk.key}">+ add a forecast line</button>`;

    // Hero Available — colour-coded for tightness (hardcoded thresholds).
    const cls=availColour(blk.available);
    const av=blk.available<0?'−$'+Math.abs(blk.available).toLocaleString('en',{maximumFractionDigits:0}):money0(blk.available);
    const heroLabel=blk.live?'Available to spend':'Probable spendable';
    h+=`<div class="rw-avail ${cls}"><span class="rw-k">${heroLabel}</span><span class="rw-v">${av}</span></div>`;
    h+=`</div>`;
  });

  // --- Bill management folded in from the old Month tab (so it isn't orphaned) ---
  h+=`<div class="section-label" style="margin-top:6px">Recurring bills <span class="sub">tap to edit</span></div>`;
  if(!state.bills.length)h+=`<div class="card" style="cursor:default"><div class="meta-line">No bills yet. Tap + to add one.</div></div>`;
  for(const b of state.bills){
    const cadLabel=b.cadence==='semimonthly'?'twice monthly':b.cadence==='everyN'?`every ${b.every||2} months`:'monthly';
    const days=(b.days||[]).join(', ');
    h+=`<div class="card tappable" data-editbill="${b.id}"><div class="top">
      <div class="name">${esc(b.name)}${b.varies?' <span class="tagpill">varies</span>':''}</div><div class="figs"><b>${money(b.amt)}</b></div></div>
      <div class="meta-line">${cadLabel} · day ${days||'—'}</div></div>`;
  }
  h+=`<button class="btn-ghost" id="addBillBtn" style="margin-top:4px">+ New bill</button>`;

  // --- Set-asides editor (item 6) ---
  h+=`<div class="section-label" style="margin-top:10px">Set-asides <span class="sub">fenced out of spendable</span></div>`;
  h+=`<div class="hint" style="padding:0 8px 6px;line-height:1.5">Fixed amounts you move to savings each pay. They come off your available balance so committed money never looks spendable.</div>`;
  if(!(state.setAsides||[]).length)h+=`<div class="card" style="cursor:default"><div class="meta-line">No set-asides. Tap + to fence money each pay.</div></div>`;
  for(const f of(state.setAsides||[])){
    const linked=f.billId?(state.bills.find(b=>b.id===f.billId)||{}).name:null;
    const linkLine=linked
      ? `<div class="meta-line" style="color:var(--mint)">✓ covers ${esc(linked)} — not double-counted on runway</div>`
      : `<div class="meta-line" style="color:var(--gold)">⚠ not linked to a bill — tap to link if this funds one</div>`;
    h+=`<div class="card tappable" data-editaside="${f.id}"><div class="top">
      <div class="name">${esc(f.name)}</div><div class="figs"><b>${money(f.amount)}</b> / pay</div></div>${linkLine}</div>`;
  }
  h+=`<button class="btn-ghost" id="addAsideBtn" style="margin-top:4px">+ New set-aside</button>`;
  return h;
}

/* ============================================================
   ANALYTICS — backward-looking leak-spotting (read-only)
   ------------------------------------------------------------
   Reached via a link on the Runway tab (past feeds future). Reads state,
   anchors nothing, logs nothing → entirely outside the drift rule. Every
   chart is a pure function of (state, [startISO,endISO]); the range
   selector is the single mechanism that feeds them all.

   Denominators (settled in the requirements interview):
     • All spend    = spend[] (debit+credit) + applied[] bills + payments[]
                      debt payments. NO fences (a fence is money staged in
                      your own savings, not a real outflow — the real outflow
                      is the bill it funds, already counted in applied[]).
     • Discretionary = spend[] only (debit+credit).
   Credit spend IS counted (a $6 coffee is a leak whether debit or credit);
   the later card payment in payments[] is a separate event (servicing debt),
   not the purchase, so counting both is not double-counting.
   ============================================================ */
// In-memory only (read-only view — nothing here persists to state).
/* ---------- Bills ---------- */
let editBillId=null;
function openBill(b){
  editBillId=b?b.id:null;
  document.getElementById('billTitle').textContent=b?'Edit bill':'New bill';
  document.getElementById('blName').value=b?b.name:'';
  document.getElementById('blAmt').value=b?b.amt:'';
  document.getElementById('blCadence').value=b?b.cadence:'monthly';
  document.getElementById('blEvery').value=b&&b.every?b.every:'';
  document.getElementById('blDays').value=b?(b.days||[]).join(', '):'';
  document.getElementById('blVaries').checked=b?!!b.varies:false;
  document.getElementById('blEveryWrap').style.display=(b&&b.cadence==='everyN')?'block':'none';
  document.getElementById('blDelete').style.display=b?'block':'none';
  openSheet('billSheet');
}
document.getElementById('blCadence').onchange=e=>{document.getElementById('blEveryWrap').style.display=e.target.value==='everyN'?'block':'none'};
document.getElementById('blSave').onclick=async()=>{
  const name=document.getElementById('blName').value.trim();
  if(!name)return toast('Name the bill');
  const amt=Math.round(numv(document.getElementById('blAmt').value)*100)/100;
  const cadence=document.getElementById('blCadence').value;
  const every=parseInt(document.getElementById('blEvery').value)||2;
  let days=document.getElementById('blDays').value.split(',').map(s=>parseInt(s.trim())).filter(n=>n>=1&&n<=31);
  if(!days.length)days=cadence==='semimonthly'?[15,30]:[1];
  const varies=document.getElementById('blVaries').checked;
  if(editBillId){Object.assign(state.bills.find(b=>b.id===editBillId),{name,amt,cadence,every,days,varies})}
  else state.bills.push({id:uid(),name,amt,cadence,every,days,varies,match:''});
  closeSheets();await save();toast('Bill saved');
};
document.getElementById('blDelete').onclick=async()=>{if(editBillId&&confirm('Delete this bill?')){state.bills=state.bills.filter(b=>b.id!==editBillId);closeSheets();await save();toast('Deleted')}};

/* ---------- Set-asides (fences) ---------- */
let editAsideId=null;
function openAside(f){
  editAsideId=f?f.id:null;
  document.getElementById('asTitle').textContent=f?'Edit set-aside':'New set-aside';
  document.getElementById('asName').value=f?f.name:'';
  document.getElementById('asAmt').value=f?f.amount:'';
  // Populate the bill-link dropdown so a set-aside can be tied to the bill it funds.
  const sel=document.getElementById('asBill');
  if(sel){
    let opts=`<option value="">Not linked — just fence the money</option>`;
    for(const b of state.bills)opts+=`<option value="${b.id}">${esc(b.name)} (${money0(b.amt)})</option>`;
    sel.innerHTML=opts;
    sel.value=(f&&f.billId)?f.billId:'';
  }
  document.getElementById('asDelete').style.display=f?'block':'none';
  openSheet('asideSheet');
}
document.getElementById('asSave').onclick=async()=>{
  const name=document.getElementById('asName').value.trim();
  if(!name)return toast('Name the set-aside');
  const amount=Math.round(numv(document.getElementById('asAmt').value)*100)/100;
  if(amount<=0)return toast('Enter an amount');
  const billId=document.getElementById('asBill').value||null;
  if(!Array.isArray(state.setAsides))state.setAsides=[];
  if(editAsideId)Object.assign(state.setAsides.find(f=>f.id===editAsideId),{name,amount,billId});
  else state.setAsides.push({id:uid(),name,amount,billId});
  closeSheets();await save();toast('Set-aside saved');
};
document.getElementById('asDelete').onclick=async()=>{if(editAsideId&&confirm('Delete this set-aside?')){state.setAsides=(state.setAsides||[]).filter(f=>f.id!==editAsideId);closeSheets();await save();toast('Deleted')}};

/* ---------- Runway forecast lines (sealed forecast — writes only state.runway) ----------
   A forecast line is a planned future amount that shapes ONLY the projection. It never
   touches real bills/fences/balances. recur=true ⇒ applies to its start period and every
   later period in the window; recur=false ⇒ that one period only. Strictly forward in time. */
let rwLineCtx={tappedPeriod:null,lineId:null};
function ensureRunway(){if(!state.runway||typeof state.runway!=='object')state.runway={forecastLines:[],payOverrides:[],defOverrides:[]};
  if(!Array.isArray(state.runway.forecastLines))state.runway.forecastLines=[];
  if(!Array.isArray(state.runway.payOverrides))state.runway.payOverrides=[];
  if(!Array.isArray(state.runway.defOverrides))state.runway.defOverrides=[];}
function openRwLine(tappedPeriod,lineId){
  ensureRunway();
  rwLineCtx={tappedPeriod:tappedPeriod||null,lineId:lineId||null};
  const existing=lineId?state.runway.forecastLines.find(l=>l.id===lineId):null;
  const isRecurring=existing&&existing.recur;
  // For a recurring line, an edit defaults to THIS period only (per your decision).
  // Pre-fill from this period's exception if one exists, else the base line.
  const ex=(existing&&existing.exceptions&&tappedPeriod)?existing.exceptions[tappedPeriod]:null;
  const dispAmount=ex&&typeof ex.amount==='number'?ex.amount:(existing?existing.amount:0);
  const dispLabel=ex&&ex.label?ex.label:(existing?existing.label:'');
  document.getElementById('rwLineTitle').textContent=existing?'Edit forecast line':'Add a forecast line';
  document.getElementById('rwLineLabel').value=existing?dispLabel:'';
  document.getElementById('rwLineSign').value=existing?(dispAmount>=0?'1':'-1'):'-1';
  document.getElementById('rwLineAmt').value=existing?Math.abs(dispAmount):'';
  document.getElementById('rwLineRecur').checked=existing?!!existing.recur:false;
  // Scope selector only matters when editing an existing RECURRING line.
  const scopeWrap=document.getElementById('rwLineScopeWrap');
  const scopeSel=document.getElementById('rwLineScope');
  if(scopeWrap){
    scopeWrap.style.display=isRecurring?'':'none';
    if(scopeSel)scopeSel.value='one'; // default to just-this-period
  }
  document.getElementById('rwLineDelete').style.display=existing?'block':'none';
  document.getElementById('rwLineDelete').textContent=isRecurring?'Delete…':'Delete this line';
  openSheet('rwLineSheet');
}
document.getElementById('rwLineSave').onclick=async()=>{
  ensureRunway();
  const label=document.getElementById('rwLineLabel').value.trim();
  if(!label)return toast('Give the line a label');
  const sign=document.getElementById('rwLineSign').value==='1'?1:-1;
  const mag=Math.round(numv(document.getElementById('rwLineAmt').value)*100)/100;
  if(mag<=0)return toast('Enter an amount');
  const recur=document.getElementById('rwLineRecur').checked;
  const amount=sign*mag;
  if(rwLineCtx.lineId){
    const l=state.runway.forecastLines.find(x=>x.id===rwLineCtx.lineId);
    if(l){
      const scope=document.getElementById('rwLineScope').value;
      if(l.recur && scope==='one' && rwLineCtx.tappedPeriod){
        // Edit just THIS instance: write a per-period exception; the series is unchanged.
        if(!l.exceptions)l.exceptions={};
        l.exceptions[rwLineCtx.tappedPeriod]={amount,label};
        closeSheets();await save();toast('This period updated — series unchanged');
        return;
      }
      // Edit the whole series (or it was a one-off). If the user also flipped recur,
      // honor that. Clear this period's exception so the base value shows consistently.
      Object.assign(l,{label,amount,recur});
      if(l.exceptions&&rwLineCtx.tappedPeriod&&scope==='all')delete l.exceptions[rwLineCtx.tappedPeriod];
      closeSheets();await save();toast('Forecast updated');
    }
  }else{
    // New line. Its start period is the block it was added from.
    state.runway.forecastLines.push({id:uid(),periodKey:rwLineCtx.tappedPeriod,label,amount,recur,exceptions:{}});
    closeSheets();await save();toast('Forecast added');
  }
};
document.getElementById('rwLineDelete').onclick=async()=>{
  ensureRunway();
  const l=rwLineCtx.lineId?state.runway.forecastLines.find(x=>x.id===rwLineCtx.lineId):null;
  if(!l)return;
  if(l.recur && rwLineCtx.tappedPeriod){
    // Recurring: offer to remove just this instance OR the whole series.
    const justOne=confirm(
      'Delete this recurring line.\n\n'+
      'OK  → remove it from JUST this period (the rest of the series stays).\n'+
      'Cancel → choose whether to delete the whole series next.');
    if(justOne){
      if(!l.exceptions)l.exceptions={};
      l.exceptions[rwLineCtx.tappedPeriod]={deleted:true};
      closeSheets();await save();toast('Removed from this period only');
      return;
    }
    if(confirm('Delete the ENTIRE series (every period)?')){
      state.runway.forecastLines=state.runway.forecastLines.filter(x=>x.id!==rwLineCtx.lineId);
      closeSheets();await save();toast('Whole series deleted');
    }
    return;
  }
  // One-off line: simple delete.
  if(confirm('Delete this forecast line?')){
    state.runway.forecastLines=state.runway.forecastLines.filter(x=>x.id!==rwLineCtx.lineId);
    closeSheets();await save();toast('Deleted');
  }
};

/* ---------- Runway per-block pay override (forecast-only) ----------
   Distinct from settings.expectedPay (the global persisting figure). A per-block
   override lives in state.runway.payOverrides and shapes only the projection. */
let rwPayCtx={periodKey:null};
function openRwPay(periodKey){
  ensureRunway();
  rwPayCtx={periodKey};
  const ov=state.runway.payOverrides.find(o=>o.periodKey===periodKey);
  document.getElementById('rwPayAmt').value=ov?ov.amount:'';
  document.getElementById('rwPayRecur').checked=ov?!!ov.recur:false;
  openSheet('rwPaySheet');
}
document.getElementById('rwPaySave').onclick=async()=>{
  ensureRunway();
  const raw=document.getElementById('rwPayAmt').value.trim();
  const recur=document.getElementById('rwPayRecur').checked;
  // Remove any existing override for this exact period first (one per period).
  state.runway.payOverrides=state.runway.payOverrides.filter(o=>o.periodKey!==rwPayCtx.periodKey);
  if(raw===''){
    closeSheets();await save();toast('Pay reset to estimate');return;
  }
  const amount=Math.round(numv(raw)*100)/100;
  state.runway.payOverrides.push({id:uid(),periodKey:rwPayCtx.periodKey,amount,recur});
  closeSheets();await save();toast('Expected pay set to '+money(amount));
};


/* ---------- Opening / balance diagnostic ---------- */
function openBalanceInfo(){
  // Break bankBalance() into its parts so a wrong opening explains itself.
  const incTotal=state.income.reduce((a,x)=>a+x.amt,0);
  const debitSpend=state.spend.filter(x=>x.method!=='credit').reduce((a,x)=>a+x.amt,0);
  const billsTotal=state.applied.filter(x=>!x.noDeduct).reduce((a,x)=>a+x.amt,0);
  const payTotal=state.payments.reduce((a,x)=>a+x.amt,0);
  const bank=bankBalance();
  let rows='';
  const row=(k,v,cls)=>`<div class="mrow"><span class="mk">${k}</span><span class="mv"${cls?` style="color:${cls}"`:''}>${v}</span></div>`;
  rows+=row('Starting balance (anchor)',money(state.startBalance||0));
  rows+=row('+ All income logged',(incTotal?'+':'')+money(incTotal),'var(--mint)');
  rows+=row('− Debit spending',debitSpend?'−'+money(debitSpend):'—');
  rows+=row('− Bills paid',billsTotal?'−'+money(billsTotal):'—');
  rows+=row('− Debt payments',payTotal?'−'+money(payTotal):'—');
  rows+=row('= Bank balance now',money(bank));

  // FULL income audit, newest first — every deposit, not a top-5 by size. The
  // old top-5-by-amount cutoff hid whole categories: with mid-month pay a penny
  // above end-month pay, five mid-month cheques pushed every end-month cheque off
  // the list. An audit for drift must show ALL income so nothing hides.
  const allInc=[...state.income].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
  let incList='';
  if(allInc.length){
    incList=`<div class="section-label" style="padding:14px 0 6px">All income <span class="sub">${allInc.length} entries · ${money0(incTotal)}</span></div>`;
    incList+=`<div class="hint" style="padding:0 0 8px;line-height:1.5">Every deposit, newest first. If one isn't a real paycheck — a transfer, e-transfer, or refund read as income — it inflates your balance. Delete it here.</div>`;
    for(const x of allInc){
      incList+=`<div class="tx"><div class="dot" style="background:var(--mint)"></div>
        <div class="meta"><div class="t1">${esc(x.desc||'Income')}</div><div class="t2">${x.date.slice(5).replace('-','/')} · ${esc(x.source||'manual')}</div></div>
        <div class="amt" style="color:var(--mint)">+${money(x.amt)}</div>
        <button class="x" data-del-income="${x.id}">×</button></div>`;
    }
  }
  document.getElementById('balInfoBody').innerHTML=`<div class="mathbox">${rows}</div>${originTrace()}${dupeTrace()}${incList}`;
  openSheet('balInfoSheet');
}

/* Period-by-period ledger from the anchor forward — makes drift VISIBLE by
   showing the actual flows INSIDE each period, not just carried balances. Each
   period lists its opening, the income/spend/bills that hit it, and its closing.
   A paycheck now appears on the row for the period it lands in (the old version
   only showed carried balances, so a deposit was invisible at the row you'd
   look for it). A period whose flows don't match reality localizes the drift. */
function originTrace(){
  if(state.startBalance==null)return '';
  const start=state.startDate||todayISO();
  const marks=(state.paydays||[]).map(p=>p.date).filter(d=>d>=start&&d<=todayISO()).sort();
  const bounds=[...new Set([start,...marks])].sort();
  let out='';
  for(let i=0;i<bounds.length;i++){
    const pStart=bounds[i];
    const pEndExcl=(i+1<bounds.length)?bounds[i+1]:null; // next period start, exclusive
    const inRange=x=>x.date>=pStart&&(pEndExcl==null||x.date<pEndExcl);
    const opening=bankBalanceAsOf(pStart);
    const inc=state.income.filter(inRange);
    const spd=state.spend.filter(x=>inRange(x)&&x.method!=='credit');
    const bil=state.applied.filter(x=>inRange(x)&&!x.noDeduct);
    const pay=state.payments.filter(inRange);
    const incT=inc.reduce((a,x)=>a+x.amt,0);
    const spdT=spd.reduce((a,x)=>a+x.amt,0);
    const bilT=bil.reduce((a,x)=>a+x.amt,0);
    const payT=pay.reduce((a,x)=>a+x.amt,0);
    const closing=Math.round((opening+incT-spdT-bilT-payT)*100)/100;
    const label=pEndExcl?`${pStart} → ${pEndExcl}`:`${pStart} → now`;
    let lines=`<div class="mrow"><span class="mk">Opening</span><span class="mv">${money(opening)}</span></div>`;
    for(const x of inc)lines+=`<div class="mrow"><span class="mk" style="padding-left:8px">+ ${esc(x.desc||'Income')} <em style="font-style:normal;opacity:.5">${esc(x.source||'')}</em></span><span class="mv" style="color:var(--mint)">+${money(x.amt)}</span></div>`;
    if(spdT)lines+=`<div class="mrow"><span class="mk" style="padding-left:8px">− Debit spend <em style="font-style:normal;opacity:.5">${spd.length}×</em></span><span class="mv">−${money(spdT)}</span></div>`;
    if(bilT)lines+=`<div class="mrow"><span class="mk" style="padding-left:8px">− Bills/transfers <em style="font-style:normal;opacity:.5">${bil.length}×</em></span><span class="mv">−${money(bilT)}</span></div>`;
    if(payT)lines+=`<div class="mrow"><span class="mk" style="padding-left:8px">− Debt pay</span><span class="mv">−${money(payT)}</span></div>`;
    lines+=`<div class="mrow"><span class="mk">Closing</span><span class="mv">${money(closing)}</span></div>`;
    out+=`<div class="section-label" style="padding:12px 0 4px;opacity:.75">${label}</div><div class="mathbox">${lines}</div>`;
  }
  return `<div class="section-label" style="padding:14px 0 6px">Period-by-period trace <span class="sub">since anchor</span></div>`
    +`<div class="hint" style="padding:0 0 8px;line-height:1.5">Walk each period from the anchor. A period missing a paycheck, or showing one twice, or with a spend total that looks wrong, is where the drift lives.</div>`
    +out;
}

/* Same-date, same-amount income entries — the classic "available too high" cause:
   a paycheck hand-entered AND re-imported from CSV, or a transfer counted as pay. */
function dupeTrace(){
  const seen={},dupes=[];
  for(const x of state.income){
    const k=`${x.date}|${Math.abs(x.amt).toFixed(2)}`;
    if(seen[k])dupes.push({a:seen[k],b:x});else seen[k]=x;
  }
  if(!dupes.length)return '';
  let h=`<div class="section-label" style="padding:14px 0 6px">Possible duplicate income</div>`
    +`<div class="hint" style="padding:0 0 8px;line-height:1.5">Same date and amount logged twice — if one is a re-import, delete it to fix an inflated balance.</div>`;
  for(const {a,b} of dupes){
    for(const x of [a,b]){
      h+=`<div class="tx"><div class="dot" style="background:var(--rose)"></div>`
        +`<div class="meta"><div class="t1">${esc(x.desc||'Income')}</div><div class="t2">${x.date.slice(5).replace('-','/')} · ${esc(x.source||'manual')}</div></div>`
        +`<div class="amt" style="color:var(--mint)">+${money(x.amt)}</div>`
        +`<button class="x" data-del-income="${x.id}">×</button></div>`;
    }
  }
  return h;
}
/* ---------- Shared, safe reanchor (THE single entry point for both buttons) ----------
   ROOT-CAUSE FIX: bankBalance() sums your ENTIRE history unconditionally —
   startDate is never used to bound that math. The old balReanchor back-solved
   startBalance to match reality TODAY but left the old startDate untouched,
   which made startBalance a number only valid as-of today while
   bankBalanceAsOf() (Opening, on the Period tab) kept combining it with
   history back at the old startDate — silently wrong Opening balances after
   every "quick" reanchor. The fix: reanchoring ALWAYS plants a real balance at
   a real date AND clears every entry before that date, so nothing stale is
   left around to be misread against a fudged number. No more back-solving —
   ever — for either button. This function is what both buttons below call. */
async function reanchorOrigin(dateHint){
  const dateAns=prompt(
    'Reanchor date (YYYY-MM-DD).\n\n'+
    'Enter your real BMO chequing balance AS OF THE START of this day (before '+
    'that day\u2019s transactions). Everything dated before this gets cleared, so '+
    'nothing stale can pull the number around afterward.',
    dateHint||todayISO());
  if(dateAns===null||!/^\d{4}-\d{2}-\d{2}$/.test(dateAns.trim())){toast('Cancelled \u2014 need a YYYY-MM-DD date');return;}
  const originDate=dateAns.trim();
  const balAns=prompt(`Real chequing balance at the START of ${originDate} (from BMO)?`,'');
  if(balAns===null||balAns.trim()===''){toast('Cancelled');return;}
  const originBal=Math.round(numv(balAns)*100)/100;

  const before=x=>x.date<originDate;
  const dropInc=state.income.filter(before).length;
  const dropSpend=state.spend.filter(before).length;
  const dropApplied=state.applied.filter(before).length;
  const dropPay=state.payments.filter(before).length;
  const totalDrop=dropInc+dropSpend+dropApplied+dropPay;

  if(!confirm(
    `Reanchor: ${money(originBal)} on ${originDate}.\n\n`+
    `This clears ${totalDrop} entr${totalDrop===1?'y':'ies'} dated before ${originDate}:\n`+
    `  • ${dropInc} income\n  • ${dropSpend} spend\n  • ${dropApplied} bills/transfers\n  • ${dropPay} debt payments\n\n`+
    `The balance is set directly to your number \u2014 no back-solving. Continue?`
  )){toast('Cancelled');return;}

  state.income=state.income.filter(x=>!before(x));
  state.spend=state.spend.filter(x=>!before(x));
  state.applied=state.applied.filter(x=>!before(x));
  state.payments=state.payments.filter(x=>!before(x));
  state.startBalance=originBal;
  state.startDate=originDate;
  // A real, confirmed anchor against your actual bank balance — this counts as
  // a reconcile (clears the activity log going forward).
  state.settings.lastReconcile=new Date().toISOString();
  closeSheets();await save();
  toast(`Reanchored \u2014 ${money(originBal)} on ${originDate}`);
}
// "Set a new origin": defaults to your existing origin date (adjusting a past anchor).
document.getElementById('balSetOrigin').onclick=()=>reanchorOrigin(state.startDate||todayISO());
// "Re-anchor to my real balance": defaults to today (a fresh start-from-now).
document.getElementById('balReanchor').onclick=()=>reanchorOrigin(todayISO());
document.getElementById('balInfoBody').addEventListener('click',async e=>{
  const del=e.target.closest('[data-del-income]');
  if(!del)return;
  const id=del.dataset.delIncome;
  const inc=state.income.find(x=>x.id===id);
  if(!inc)return;
  if(!confirm(`Delete "${inc.desc||'Income'}" (+${money(inc.amt)})?\n\nIf this wasn't a real paycheck, removing it corrects your records. You'll be asked to re-anchor to your real balance afterward so everything stays consistent.`))return;
  state.income=state.income.filter(x=>x.id!==id);
  state.settings.lastModified=new Date().toISOString();
  await dbSet('state',state);
  toast('Income removed — now re-anchor');
  // Force a re-anchor so bankBalance() matches reality again, rather than leaving
  // the balance silently shifted (which would just be a different wrong number).
  openBalanceInfo();
});


