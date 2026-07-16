/* ============================================================
   Ledger — core.js
   ------------------------------------------------------------
   IndexedDB load/save, state shape (BLANK/migrate), and every
   helper used by TWO OR MORE page files: money formatting, period
   math (periodBounds/inPeriod/etc.), balance math (bankBalance,
   bankBalanceAsOf, fenceTotal, availableBalance, cardBalance,
   debtBalance), periodKeyOf, sheet open/close, toast.
   Loaded FIRST — every other file depends on this one.
   ============================================================ */

/* ============================================================
   Ledger — available-balance budgeting for a half-month pay cycle
   ------------------------------------------------------------
   Core idea: ONE continuous bank balance running forward from a
   starting point. "Available" = bank balance (set-asides removed).
   ------------------------------------------------------------
   state.startBalance      number   (raw chequing at startDate)
   state.startDate         ISO
   state.income[]          {id,amt,desc,date,source}
   state.spend[]           {id,amt,desc,tag,method,date,source,matched}
   state.bills[]           {id,name,amt,cadence,every,days[],varies,match}
   state.applied[]         {id,billId,amt,name,date}
   state.debts[]           {id,name,balance,rate,isCard}
   state.payments[]        {id,debtId,amt,date}
   state.settings          {investReturn,lastReconcile}
   ============================================================ */

const DB='ledgerDB',STORE='kv';
// APP_BUILD lives in THIS file (core.js, post file-split) so the version shown on the
// Sync tab reflects the actual logic you're running — not sw.js's cache version, which
// can drift. If the stamp on screen doesn't match what you just deployed, something in
// the split (core.js through app.js) is stale.
const APP_BUILD='53-undo-reanchor';
let db;
const BLANK=()=>({startBalance:null,startDate:null,income:[],spend:[],bills:[],applied:[],debts:[],payments:[],setAsides:[],runway:{forecastLines:[],payOverrides:[],defOverrides:[]},paySchedule:{type:'semimonthly-last-banking-day'},holidays:[],paydays:[],settings:{investReturn:6,lastReconcile:null,lastModified:null}});
let state=BLANK();

function openDB(){return new Promise((res,rej)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=e=>e.target.result.createObjectStore(STORE);r.onsuccess=e=>{db=e.target.result;res()};r.onerror=()=>rej(r.error)})}
function dbGet(k){return new Promise(res=>{const t=db.transaction(STORE).objectStore(STORE).get(k);t.onsuccess=()=>res(t.result)})}
function dbSet(k,v){return new Promise(res=>{const t=db.transaction(STORE,'readwrite').objectStore(STORE).put(v,k);t.onsuccess=()=>res()})}
async function load(){const s=await dbGet('state');if(s)state=Object.assign(BLANK(),s);else{seed();await dbSet('state',state);}migrate();}
// One-time, idempotent clean-ups for data created before a feature existed.
function migrate(){
  let changed=false;
  // Runway forecast namespace: ensure the sealed-forecast layer's state exists on
  // any saved state created before it. Idempotent — only fills missing pieces, never
  // touches real definitions. This is the ONLY thing the runway forecast layer persists.
  if(!state.runway||typeof state.runway!=='object'){state.runway={forecastLines:[],payOverrides:[],defOverrides:[]};changed=true;}
  if(!Array.isArray(state.runway.forecastLines)){state.runway.forecastLines=[];changed=true;}
  else for(const fl of state.runway.forecastLines){if(!fl.exceptions||typeof fl.exceptions!=='object'){fl.exceptions={};changed=true;}}
  if(!Array.isArray(state.runway.payOverrides)){state.runway.payOverrides=[];changed=true;}
  if(!Array.isArray(state.runway.defOverrides)){state.runway.defOverrides=[];changed=true;}

  // Payday calendar (BUILD-SPEC-v2 Phase 2): pay schedule definition, the
  // editable holiday list that adjusts computed paydays, and the generated
  // paydays[] window itself. All idempotent — only fills missing pieces.
  if(!state.paySchedule||typeof state.paySchedule!=='object'){state.paySchedule={type:'semimonthly-last-banking-day'};changed=true;}
  if(!Array.isArray(state.holidays)){state.holidays=[];changed=true;}
  if(!state.holidays.length){
    const y0=new Date().getFullYear();
    let seeded=[];
    for(let y=y0-3;y<=y0+6;y++)seeded=seeded.concat(computeStatHolidays(y));
    state.holidays=seeded;changed=true;
  } else {
    // Defensive backfill: earlier seed lists this project used were missing
    // the National Day for Truth and Reconciliation (Sep 30) — a real
    // statutory bank-closure day that also happens to collide with a normal
    // payday. Make sure it's present for every year we have holidays for,
    // even on state seeded before this was corrected.
    const years=new Set(state.holidays.map(h=>h.date.slice(0,4)));
    for(const y of years){
      const iso=y+'-09-30';
      if(!state.holidays.some(h=>h.date===iso)){
        state.holidays.push({date:iso,name:'National Day for Truth and Reconciliation'});
        changed=true;
      }
    }
  }
  if(!Array.isArray(state.paydays)){state.paydays=[];changed=true;}
  if(!state.paydays.length){regeneratePaydays(state);changed=true;}

  // Debt payoff projections (BUILD-SPEC-v2 Phase 5): plannedPayment is a new,
  // optional per-debt field. Backfill to 0 (= "no plan set, no Runway line")
  // on any debt created before this existed. rate's MEANING now depends on
  // isCard (APR% for card, daily-rate% for LoC) but the field itself already
  // existed, so no migration needed there.
  for(const d of state.debts){
    if(typeof d.plannedPayment!=='number'){d.plannedPayment=0;changed=true;}
    if(typeof d.match!=='string'){d.match='';changed=true;}
  }

  if(!Array.isArray(state.setAsides)){if(changed)dbSet('state',state);return;}
  for(const f of state.setAsides){
    if(typeof f.match!=='string'){f.match='';changed=true;} // CSV pattern (data-driven detect)
    // Only cleanup left: drop a link that points at a bill which no longer exists,
    // so a set-aside never references a deleted bill. We do NOT auto-LINK anything by
    // name — set-aside↔bill links are explicit-only (you set them in the set-aside
    // sheet). The old name-matching auto-heal was removed: it invented links you
    // didn't ask for (e.g. "Rent set-aside" grabbing "Rental insurance") and fought
    // a deliberate unlink on every load. Your choice is authoritative now.
    if(f.billId && !state.bills.some(b=>b.id===f.billId)){f.billId=null;changed=true;}
  }
  if(changed)dbSet('state',state);
}
async function save(){state.settings.lastModified=new Date().toISOString();await dbSet('state',state);render()}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}

/* ---------- Seed: generic first-run starter data ----------
   Runs ONLY on a device with a completely empty IndexedDB (a fresh install).
   Deliberately generic — no real names, amounts, or bank match-strings — since
   this file is public. Real setup lives in each device's IndexedDB and never
   touches this code, so genericizing here doesn't affect any existing install.
   A fresh install starts from these neutral examples and the user edits them on
   the Runway/Debt tabs. amt:0 keeps every starter bill obviously a placeholder. */
function seed(){
  state.bills=[
    {id:uid(),name:'Rent',amt:0,cadence:'monthly',days:[1],varies:true,match:''},
    {id:uid(),name:'Phone',amt:0,cadence:'monthly',days:[15],varies:false,match:''},
    {id:uid(),name:'Internet',amt:0,cadence:'monthly',days:[15],varies:false,match:''},
    {id:uid(),name:'Utilities',amt:0,cadence:'everyN',every:2,days:[13],varies:true,match:''},
  ];
  state.debts=[
    {id:uid(),name:'Credit card',balance:0,rate:0,plannedPayment:0,isCard:true,match:''},
    {id:uid(),name:'Line of credit',balance:0,rate:0,plannedPayment:0,isCard:false,match:''},
  ];
  // Set-asides: a fixed amount fenced out of spendable each pay (money moved to
  // savings every paycheck). User-set fixed subtractions, NOT computed from
  // history, so they can't drift. billId links a set-aside to the bill it funds
  // so the runway doesn't subtract that bill twice. Starter list is empty — the
  // user adds their own on the Runway tab.
  state.setAsides=[];
}

/* ---------- Period math (payday-bounded, since BUILD-SPEC-v2 Phase 2) ----------
   A period now opens on each payday and runs through the day before the next
   payday. periodBounds() keeps its original contract — date → [start,end]
   Date objects for the period containing that date — so every existing
   caller (bankBalanceAsOf, Runway's block-building, Analytics range presets,
   periodKeyOf, inPeriod) needs zero changes; only this function's internal
   definition changed. Reads state.paydays (generated by calendar.js). */
let anchor=new Date();
function lastDOM(y,m){return new Date(y,m+1,0).getDate()}
function periodBounds(d){
  const list=(state.paydays||[]).map(p=>p.date).sort();
  if(!list.length){
    // Fallback for the brief window before calendar.js has ever generated a
    // payday list (shouldn't happen post-migrate(), but guards against a
    // stray call before boot finishes). Old 1st/16th math, same as pre-v2.
    const y=d.getFullYear(),m=d.getMonth(),day=d.getDate();
    if(day<=15)return[new Date(y,m,1),new Date(y,m,15,23,59,59,999)];
    return[new Date(y,m,16),new Date(y,m,lastDOM(y,m),23,59,59,999)];
  }
  const dISO=isoOf(d.getFullYear(),d.getMonth(),d.getDate());
  let startISO=list[0],idx=0;
  for(let i=0;i<list.length;i++){
    if(list[i]<=dISO){startISO=list[i];idx=i;} else break;
  }
  const start=new Date(startISO+'T00:00:00');
  let end;
  if(idx+1<list.length){
    const nd=new Date(list[idx+1]+'T00:00:00');
    nd.setDate(nd.getDate()-1);
    end=new Date(nd.getFullYear(),nd.getMonth(),nd.getDate(),23,59,59,999);
  } else {
    // Date falls at/after the edge of the generated 5-year window — fall
    // back to end-of-month rather than leaving the period unbounded.
    end=new Date(start.getFullYear(),start.getMonth()+1,0,23,59,59,999);
  }
  return[start,end];
}
function curBounds(){return periodBounds(anchor)}
function shiftPeriod(dir){const[s,e]=curBounds();if(dir<0){const p=new Date(s);p.setDate(p.getDate()-1);anchor=p}else{const n=new Date(e);n.setDate(n.getDate()+1);anchor=n}}
function inPeriod(ds){const[s,e]=curBounds();const d=new Date(ds+'T12:00:00');return d>=s&&d<=e}
function fmtPeriodLabel(){const[s,e]=curBounds();
  const sm=s.toLocaleDateString('en',{month:'short'}),em=e.toLocaleDateString('en',{month:'short'});
  // Periods can now span a month boundary (payday-opened) — show both months when they differ.
  return sm===em?`${sm} ${s.getDate()}–${e.getDate()}`:`${sm} ${s.getDate()} – ${em} ${e.getDate()}`}
function todayISO(){return new Date().toISOString().slice(0,10)}
function isoOf(y,m,d){return new Date(y,m,d).toISOString().slice(0,10)}

/* ---------- Money ---------- */
const money=n=>(n<0?'−$':'$')+Math.abs(n).toLocaleString('en',{minimumFractionDigits:2,maximumFractionDigits:2});
const money0=n=>(n<0?'−$':'$')+Math.abs(n).toLocaleString('en',{maximumFractionDigits:0});
const numv=v=>{const n=parseFloat(String(v).replace(/[^0-9.\-]/g,''));return isNaN(n)?0:n};
const esc=s=>(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ordinal=n=>{const s=['th','st','nd','rd'],v=n%100;return s[(v-20)%10]||s[v]||s[0]};
// Runway "Estimated available" colour (RUNWAY-SPEC §8, hardcoded thresholds):
// > $250 → green · ≤ $250 → amber (at exactly 250) · ≤ $100 → red (at exactly 100, incl. negative)
function availColour(a){if(a<=100)return 'red';if(a<=250)return 'amber';return 'green';}

/* ---------- Balance math (continuous, all-time) ---------- */
function bankBalance(){
  // raw chequing: start + all income − debit spend − bills − debt payments
  // (set-asides do NOT change raw bank — money's still in the account)
  if(state.startBalance==null)return 0;
  let b=state.startBalance;
  for(const x of state.income)b+=x.amt;
  for(const x of state.spend)if(x.method!=='credit')b-=x.amt;
  // applied bills subtract — EXCEPT those flagged noDeduct ("already paid": the money
  // already left the account before this record existed, e.g. a bill funded by the
  // prior paycheck. Its real debit comes via the CSV, which is authoritative. Counting
  // it here too would double-subtract.)
  for(const x of state.applied)if(!x.noDeduct)b-=x.amt;
  for(const x of state.payments)b-=x.amt;
  return Math.round(b*100)/100;
}
function fenceTotal(){
  // Sum of set-aside amounts currently fenced out of spendable. A fixed user-set
  // figure per pay — NOT reconstructed from history, so it cannot drift (the v14
  // funds[] lesson). One period's worth is fenced at a time on the live balance.
  return Math.round((state.setAsides||[]).reduce((a,f)=>a+(f.amount||0),0)*100)/100;
}
function availableBalance(){
  // Your anchored real chequing balance IS your available. Set-asides are money you
  // physically move OUT of chequing, so the real balance already excludes them —
  // subtracting fenceTotal() here would double-count money that's already gone. The
  // fence definitions still drive the FORECAST (runway) blocks; they just don't come
  // off the top hero, which mirrors your actual account.
  return bankBalance();
}
function bankBalanceAsOf(cutoffISO){
  // Bank balance counting only entries dated STRICTLY BEFORE cutoffISO.
  // Used to open a pay period with the money carried into it. This is a
  // reconstructed figure (sum of history) — fine as an informational opening
  // line, but it inherits any gaps in prior logging, same as bankBalance().
  if(state.startBalance==null)return 0;
  let b=state.startBalance;
  for(const x of state.income)if(x.date<cutoffISO)b+=x.amt;
  for(const x of state.spend)if(x.date<cutoffISO&&x.method!=='credit')b-=x.amt;
  // Skip noDeduct ("already paid") bills — same rule as bankBalance(). The money
  // left the account before the record existed (funded by a prior paycheck; its
  // real debit arrives via the authoritative CSV), so it must NOT come off the
  // opening balance either. Without this, an "already paid" bill dated in a past
  // period silently subtracts from every later period's opening and propagates
  // down the whole forward stack.
  for(const x of state.applied)if(x.date<cutoffISO&&!x.noDeduct)b-=x.amt;
  for(const x of state.payments)if(x.date<cutoffISO)b-=x.amt;
  return Math.round(b*100)/100;
}
function cardBalance(){
  const card=state.debts.find(d=>d.isCard);if(!card)return 0;
  // Card balance is simply the number you set — read it off BMO and type it in.
  // No auto-tracking from spending/payments (that drifted and went negative).
  return Math.round(card.balance*100)/100;
}
function debtBalance(d){
  // Every debt balance is just the number you set. Update it when you pay.
  return Math.round(d.balance*100)/100;
}

function periodKeyOf(d){
  return d.getFullYear()+'|'+d.getMonth()+'|'+(d.getDate()<=15?'A':'B');
}
const scrim=document.getElementById('scrim');
function openSheet(id){scrim.classList.add('show');document.getElementById(id).classList.add('show')}
function closeSheets(){scrim.classList.remove('show');document.querySelectorAll('.sheet').forEach(s=>s.classList.remove('show'))}
scrim.onclick=closeSheets;

document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;document.querySelectorAll('.tabs button').forEach(x=>x.classList.remove('on'));b.classList.add('on');render()});
let tT;function toast(m){const t=document.getElementById('toast');t.textContent=m;t.classList.add('show');clearTimeout(tT);tT=setTimeout(()=>t.classList.remove('show'),1900)}

/* ---------- Activity log (undo panel) ----------
   Pools every manual, in-app action you might want to reverse: debt payments,
   bill confirms (pay-now / already-paid / skip), and set-aside fence
   ticks/skips. Deliberately excludes anything CSV-imported (source 'csv' /
   'csv-card') — those are anchored to your real bank statement and aren't
   second-guessed here.

   Scoped to "since your last reconcile": a real reconcile (CSV import, or an
   accepted quick check-in) means everything before it is settled against the
   real statement — no longer provisional, so it drops off this list. Uses the
   entry's own date field as the cutoff test, since entries don't carry a
   separate logged-at timestamp; good enough for "did this happen before or
   after I last reconciled." */
function activityCutoffISO(){
  return (state.settings.lastReconcile||'').slice(0,10)||'0000-00-00';
}
function activityEntries(){
  const cutoff=activityCutoffISO();
  const out=[];
  for(const p of state.payments){
    if(p.date<cutoff)continue;
    const d=state.debts.find(x=>x.id===p.debtId);
    out.push({kind:'payment',id:p.id,date:p.date,amt:p.amt,label:(d?d.name:'Debt')+' — payment',movesBalance:true});
  }
  for(const a of state.applied){
    if(a.date<cutoff)continue;
    if(a.fenceId){
      out.push({kind:'fence',id:a.id,date:a.date,amt:a.amt,label:(a.name||'Set-aside')+(a.amt?' — transfer':' — skipped'),movesBalance:false});
    }else{
      const already=!!a.noDeduct,skipped=!a.noDeduct&&a.amt===0;
      const tag=already?' — already paid':(skipped?' — skipped':' — pay now');
      out.push({kind:'applied',id:a.id,date:a.date,amt:a.amt,label:(a.name||'Bill')+tag,movesBalance:!already&&a.amt>0});
    }
  }
  return out.sort((x,y)=>y.date.localeCompare(x.date)||y.id.localeCompare(x.id));
}
function viewActivityLog(){
  const items=activityEntries();
  if(!items.length)return `<div class="empty"><span>◇</span>Nothing to show since your last reconcile.</div>`;
  let h=`<div class="hint" style="padding:0 0 10px;line-height:1.5">In-app actions since your last reconcile. Reversing one undoes its effect on your balance where it applies. This list clears automatically the next time you reconcile against a real statement.</div>`;
  for(const x of items){
    const dot=x.kind==='payment'?'var(--gold)':x.kind==='fence'?'var(--mint)':'var(--violet)';
    h+=`<div class="tx"><div class="dot" style="background:${dot}"></div>
      <div class="meta"><div class="t1">${esc(x.label)}</div><div class="t2">${x.date.slice(5).replace('-','/')}</div></div>
      <div class="amt">${x.amt?money(x.amt):'—'}</div>
      <button class="x" data-undo-activity="${x.kind}:${x.id}">↺</button></div>`;
  }
  return h;
}

