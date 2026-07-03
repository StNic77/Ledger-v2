/* ============================================================
   Ledger — debt.js
   ------------------------------------------------------------
   Debt tab: viewDebt(), debt CRUD (openDebt + wiring), and
   payments (openPay + wiring). NOTE: BUILD-SPEC-v2.md Phase 1
   describes this file as "new, empty stub for now — Phase 5 fills
   it in", written before the real app.js was available for
   reconciliation. In the real code this tab already exists and
   works today, so per the spec's own precedence rule ("the real
   code's behavior is truth"), that existing functionality moves
   here now rather than being left orphaned. Phase 5 will extend
   this file with per-debt payoff projections, not create it from
   scratch.
   ============================================================ */

function viewDebt(){
  let h=`<div class="section-label">Balances <span class="sub">tap to edit</span></div>`;
  if(!state.debts.length){h+=`<div class="empty"><span>◇</span>No debts.<br>Tap + to add one.</div>`;return h;}
  for(const d of state.debts){
    const bal=debtBalance(d);
    const rateLabel=d.rate?(d.isCard?d.rate+'% APR':d.rate+'%/day'):'no rate set';
    h+=`<div class="card tappable" data-editdebt="${d.id}"><div class="top">
      <div class="name">${esc(d.name)}${d.isCard?' <span class="tagpill">card</span>':''}</div>
      <div class="figs"><b>${money(bal)}</b></div></div>
      <div class="meta-line">${rateLabel} · <span style="color:var(--gold)" data-pay="${d.id}" data-payname="${esc(d.name)}">make a payment ›</span></div>`;
    h+=debtPayoffSummaryHTML(d);
    h+=`</div>`;
  }
  h+=debtAvalancheHTML();
  return h;
}

/* ---------- Payoff projections (Phase 5) ----------
   Forecasts only — clearly labeled estimates, exempt from the drift rule (same
   footing as Runway's own forecast). Both project forward from the debt's own
   plain user-set balance — never reconstructed, only projected.

   Cadence: BOTH card and LoC project per real pay-period (same day-count as
   periodBounds/Runway's blocks), so a period index here lines up directly with
   a Runway block index. This is what lets Runway call INTO this calc instead
   of reimplementing it.

   - LoC (isCard:false): true daily compounding within each period, using a
     user-entered DAILY rate (state.debts[].rate, interpreted as %/day here).
   - Card (isCard:true): simpler APR-based estimate — interest prorated evenly
     over the period's days, no compounding, no grace-period modeling
     (confirmed unnecessary given usage pattern). state.debts[].rate is APR%. */
const DEBT_MAX_PERIODS=600; // ~25yr safety cap so a too-small planned payment can't spin forever

function projectPayoffLoC(d,nPeriods){
  const dailyRate=(d.rate||0)/100;
  let bal=Math.max(0,d.balance||0);
  const pay=d.plannedPayment||0;
  const periods=[];
  if(bal<=0)return{periods,periodsToPayoff:0,totalInterest:0,payoff:true};
  if(pay<=0)return{periods,periodsToPayoff:null,totalInterest:null,payoff:false};
  let cursor=new Date(),totalInterest=0;
  const cap=nPeriods||DEBT_MAX_PERIODS;
  const now=new Date();
  for(let i=0;i<cap;i++){
    const[s,e]=periodBounds(cursor);
    // Period 0 is the CURRENT pay period. The balance you entered is already
    // "as of now" — it already reflects this period's payday payment (which has
    // landed) — so NO payment applies again here; the next payment is the next
    // payday (period 1). Interest for period 0 accrues only from today forward,
    // since the balance is current as of today, not the period's start.
    const isCurrent=(i===0);
    const from=isCurrent?now:s;
    const days=Math.max(0,Math.round((e-from)/86400000)+ (isCurrent?0:1));
    const grown=bal*Math.pow(1+dailyRate,days);
    const interest=Math.round((grown-bal)*100)/100;
    const payment=isCurrent?0:Math.round(Math.min(pay,grown)*100)/100;
    const balanceAfter=Math.round((grown-payment)*100)/100;
    periods.push({index:i,balanceBefore:Math.round(bal*100)/100,interest,payment,balanceAfter,isFinal:!isCurrent&&balanceAfter<=0,s:new Date(s),e:new Date(e),current:isCurrent});
    totalInterest+=interest;bal=balanceAfter;
    const nx=new Date(e);nx.setDate(nx.getDate()+1);cursor=nx;
    if(!isCurrent&&bal<=0)return{periods,periodsToPayoff:i+1,totalInterest:Math.round(totalInterest*100)/100,payoff:true};
  }
  return{periods,periodsToPayoff:null,totalInterest:null,payoff:false};
}
function projectPayoffCC(d,nPeriods){
  const apr=(d.rate||0)/100;
  let bal=Math.max(0,d.balance||0);
  const pay=d.plannedPayment||0;
  const periods=[];
  if(bal<=0)return{periods,periodsToPayoff:0,totalInterest:0,payoff:true};
  if(pay<=0)return{periods,periodsToPayoff:null,totalInterest:null,payoff:false};
  let cursor=new Date(),totalInterest=0;
  const cap=nPeriods||DEBT_MAX_PERIODS;
  const now=new Date();
  for(let i=0;i<cap;i++){
    const[s,e]=periodBounds(cursor);
    // Same current-period rule as the LoC path — see comment there.
    const isCurrent=(i===0);
    const from=isCurrent?now:s;
    const days=Math.max(0,Math.round((e-from)/86400000)+ (isCurrent?0:1));
    const interest=Math.round(bal*apr/365*days*100)/100;
    const grown=bal+interest;
    const payment=isCurrent?0:Math.round(Math.min(pay,grown)*100)/100;
    const balanceAfter=Math.round((grown-payment)*100)/100;
    periods.push({index:i,balanceBefore:Math.round(bal*100)/100,interest,payment,balanceAfter,isFinal:!isCurrent&&balanceAfter<=0,s:new Date(s),e:new Date(e),current:isCurrent});
    totalInterest+=interest;bal=balanceAfter;
    const nx=new Date(e);nx.setDate(nx.getDate()+1);cursor=nx;
    if(!isCurrent&&bal<=0)return{periods,periodsToPayoff:i+1,totalInterest:Math.round(totalInterest*100)/100,payoff:true};
  }
  return{periods,periodsToPayoff:null,totalInterest:null,payoff:false};
}
// The single entry point Runway (or anything else) calls into — never
// reimplement the calc elsewhere.
function debtPayoffSchedule(d,nPeriods){
  return d.isCard?projectPayoffCC(d,nPeriods):projectPayoffLoC(d,nPeriods);
}

function debtPayoffSummaryHTML(d){
  if(!d.plannedPayment||!d.rate)return '';
  const sc=debtPayoffSchedule(d,null);
  if(!sc.payoff){
    return `<div class="meta-line" style="color:var(--rose)">At ${money(d.plannedPayment)}/period, this never pays off — interest outpaces the payment.</div>`;
  }
  if(sc.periodsToPayoff===0)return '';
  const yrs=sc.periodsToPayoff/24; // ~24 pay periods/year, semimonthly
  const yrsLabel=yrs>=1?yrs.toFixed(1)+' yr':Math.round(yrs*12)+' mo';
  return `<div class="meta-line">Est. payoff in <b>${sc.periodsToPayoff} periods</b> (~${yrsLabel}) · ~${money0(sc.totalInterest)} interest <em style="opacity:.6">(forecast, not tracked)</em></div>`;
}

// Advisory-only avalanche comparison — informational text, never auto-applied
// to anything. Ranks debts by effective annual rate (LoC's daily rate is
// annualized for a fair comparison against a card's APR).
function debtAvalancheHTML(){
  const withRate=state.debts.filter(d=>d.rate>0);
  if(withRate.length<2)return '';
  const eff=d=>d.isCard?d.rate:((Math.pow(1+d.rate/100,365)-1)*100);
  const ranked=[...withRate].sort((a,b)=>eff(b)-eff(a));
  const top=ranked[0];
  return `<div class="section-label" style="margin-top:18px">Avalanche suggestion <span class="sub">informational only</span></div>
    <div class="hint">Extra payments go furthest against <b>${esc(top.name)}</b> first (~${eff(top).toFixed(1)}% effective annual rate) — highest rate first is the mathematically fastest payoff order. This is advisory only; nothing here moves money.</div>`;
}

/* ---------- Debts ---------- */
let editDebtId=null;
function openDebt(d){
  editDebtId=d?d.id:null;
  document.getElementById('debtTitle').textContent=d?'Edit debt':'New debt';
  document.getElementById('dbName').value=d?d.name:'';
  document.getElementById('dbBal').value=d?d.balance:'';
  document.getElementById('dbRate').value=d?d.rate:'';
  document.getElementById('dbPlanned').value=d&&d.plannedPayment?d.plannedPayment:'';
  document.getElementById('dbMatch').value=d&&d.match?d.match:'';
  document.getElementById('dbIsCard').checked=d?!!d.isCard:false;
  document.getElementById('dbDelete').style.display=d?'block':'none';
  updateDbRateLabel();
  openSheet('debtSheet');
}
function updateDbRateLabel(){
  const isCard=document.getElementById('dbIsCard').checked;
  const lab=document.getElementById('dbRateLabel');
  if(lab)lab.textContent=isCard?'Interest rate % (APR)':'Interest rate % (per DAY — check your LoC agreement)';
}
document.getElementById('dbIsCard').addEventListener('change',updateDbRateLabel);
document.getElementById('dbSave').onclick=async()=>{
  const name=document.getElementById('dbName').value.trim();
  if(!name)return toast('Name the debt');
  const balance=Math.round(numv(document.getElementById('dbBal').value)*100)/100;
  const rate=numv(document.getElementById('dbRate').value);
  const plannedPayment=Math.round(numv(document.getElementById('dbPlanned').value)*100)/100;
  const match=document.getElementById('dbMatch').value.trim();
  const isCard=document.getElementById('dbIsCard').checked;
  if(isCard)state.debts.forEach(d=>{if(d.id!==editDebtId)d.isCard=false});
  if(editDebtId)Object.assign(state.debts.find(d=>d.id===editDebtId),{name,balance,rate,plannedPayment,match,isCard,balanceAsOf:todayISO()});
  else state.debts.push({id:uid(),name,balance,rate,plannedPayment,match,isCard,balanceAsOf:todayISO()});
  closeSheets();await save();toast('Debt saved');
};
document.getElementById('dbDelete').onclick=async()=>{if(editDebtId&&confirm('Delete this debt and its payments?')){state.debts=state.debts.filter(d=>d.id!==editDebtId);state.payments=state.payments.filter(p=>p.debtId!==editDebtId);closeSheets();await save();toast('Deleted')}};

/* ---------- Payments ---------- */
let payDebtId=null;
function openPay(id,name){payDebtId=id;document.getElementById('payHint').textContent=`Pays down ${name}. Comes off your bank balance.`;document.getElementById('payAmt').value='';document.getElementById('payDate').value=todayISO();openSheet('paySheet');setTimeout(()=>document.getElementById('payAmt').focus(),300)}
document.getElementById('paySave').onclick=async()=>{
  const amt=numv(document.getElementById('payAmt').value);
  if(amt<=0)return toast('Enter an amount');
  const d=state.debts.find(x=>x.id===payDebtId);
  // Balance is a plain number now, so a payment simply reduces it.
  if(d)d.balance=Math.round((d.balance-amt)*100)/100;
  state.payments.push({id:uid(),debtId:payDebtId,amt:Math.round(amt*100)/100,date:document.getElementById('payDate').value||todayISO()});
  closeSheets();await save();toast('Payment recorded');
};

