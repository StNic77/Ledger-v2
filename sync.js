/* ============================================================
   Ledger — sync.js
   ------------------------------------------------------------
   Sync tab: viewData(), export/import JSON, the reconcile
   (weekly check-in) flow, first-run starting-balance sheet, and
   all BMO CSV machinery (parseBMOcsv/csvSuggest/csvMerchant's
   CSV_TAG_RULES, recurring-bill detection, CSV review sheet).
   ============================================================ */

function viewData(){
  const n=state.spend.length+state.income.length+state.applied.length+state.payments.length;
  return `<div class="section-label">Sync &amp; backup</div>
  <div class="card" style="cursor:default"><div class="top"><div class="name">Your data</div>
    <div class="figs"><b>${n}</b> entries · <b>${state.bills.length}</b> bills</div></div>
    <div class="meta-line" style="margin-top:8px">Bank balance ${money(bankBalance())}</div>
    <div class="meta-line">Stored on this device only. Export to move it to another device.</div>
    <div class="meta-line">This device last changed: ${state.settings.lastModified?fmtStamp(state.settings.lastModified):'—'}</div></div>
  <div class="data-actions"><button class="btn-ghost" id="exportBtn">⬇ Export</button><button class="btn-ghost" id="importBtn">⬆ Import</button></div>
  <input type="file" id="importInput" accept=".json,application/json" style="display:none">
  <div class="section-label" style="margin-top:8px">BMO statement</div>
  <button class="btn-ghost" id="csvBtn" style="margin-top:0">📄 Import BMO .csv (chequing or card) → review &amp; categorize</button>
  <input type="file" id="csvInput" accept=".csv,text/csv" style="display:none">
  <button class="btn-ghost" id="detectBtn" style="margin-top:8px">🔍 Detect recurring bills from .csv</button>
  <input type="file" id="detectInput" accept=".csv,text/csv" style="display:none">
  <button class="btn-ghost" id="resetCsvBtn" style="margin-top:8px;border-color:var(--gold);color:var(--gold)">♻ Reset &amp; rebuild from .csv</button>
  <input type="file" id="resetCsvInput" accept=".csv,text/csv" style="display:none">
  <button class="btn-ghost" id="reconBtn" style="margin-top:14px">Reconcile against BMO now</button>
  <button class="btn-ghost" id="setStartBtn" style="margin-top:10px">Reanchor to my real balance now</button>
  <button class="btn-ghost" id="clearTxBtn" style="margin-top:18px">Clear transactions (keep bills)</button>
  <button class="btn-ghost" id="wipeBtn" style="margin-top:10px;color:var(--rose);border-color:#3a2420">Erase everything (bills too)</button>
  ${paydayCalendarHTML()}
  <div class="hint" style="text-align:center;margin-top:18px;opacity:.6;font-family:var(--mono);font-size:11px">Ledger · build ${APP_BUILD}</div>`;
}

/* ============================================================
   INTERACTIONS
   ============================================================ */
/* ---------- Reconcile ---------- */
function maybeShowReconcile(){
  const last=state.settings.lastReconcile;
  const banner=document.getElementById('reconcileBanner');
  if(!last){banner.style.display='flex';document.getElementById('reconcileText').textContent='Set your first weekly check-in';return;}
  const days=(Date.now()-new Date(last).getTime())/86400000;
  if(days>=7){banner.style.display='flex';document.getElementById('reconcileText').textContent=`${Math.floor(days)} days since last check-in`}
  else banner.style.display='none';
}
document.getElementById('reconcileGo').onclick=openRecon;
function openRecon(){
  document.getElementById('rcBank').value='';
  document.getElementById('rcCard').value='';
  document.getElementById('rcResult').style.display='none';
  document.getElementById('rcAccept').style.display='none';
  openSheet('reconSheet');
}
document.getElementById('rcCheck').onclick=()=>{
  const actualBank=numv(document.getElementById('rcBank').value);
  const cardRaw=document.getElementById('rcCard').value.trim();
  const expectBank=bankBalance();
  const gap=Math.round((actualBank-expectBank)*100)/100;
  const res=document.getElementById('rcResult');res.style.display='block';
  let msg;
  if(Math.abs(gap)<1)msg=`<span class="big ok">Matched</span>Your chequing records line up with the bank. Nice.`;
  else if(gap<0)msg=`<span class="big over">${money(gap)}</span>Bank is lower than expected — likely unlogged spending of ${money(-gap)}. Find the leak, or log it below.`;
  else msg=`<span class="big under">+${money(gap)}</span>Bank is higher than expected — maybe missed income or an over-counted expense.`;
  // Card side (was collected by this form but never actually checked before —
  // finishing that: the card balance is just a plain user-set number, so
  // fixing it is a direct set, no back-solve involved).
  let hasCard=false,cardGap=0;
  const card=state.debts.find(d=>d.isCard);
  if(cardRaw!==''&&card){
    hasCard=true;
    cardGap=Math.round((numv(cardRaw)-card.balance)*100)/100;
    if(Math.abs(cardGap)<1)msg+=`<div style="margin-top:10px">Card matches your tracked balance.</div>`;
    else msg+=`<div style="margin-top:10px">Card: tracked ${money(card.balance)}, you entered ${money(numv(cardRaw))} — off by ${money(Math.abs(cardGap))}.</div>`;
  }
  res.innerHTML=msg;
  const needsAccept=Math.abs(gap)>=1||(hasCard&&Math.abs(cardGap)>=1);
  document.getElementById('rcAccept').style.display=needsAccept?'block':'none';
  document.getElementById('rcAccept').dataset.gap=gap;
  document.getElementById('rcAccept').dataset.cardGap=hasCard?cardGap:'';
  // Nothing to accept — everything already matches, so this check-in itself
  // counts as a reconcile (clears the activity log going forward).
  if(!needsAccept){state.settings.lastReconcile=new Date().toISOString();save();}
};
document.getElementById('rcAccept').onclick=async()=>{
  const gap=numv(document.getElementById('rcAccept').dataset.gap);
  if(Math.abs(gap)>=1){
    // log the gap as an adjustment so bank matches reality
    if(gap<0)state.spend.push({id:uid(),amt:Math.round(-gap*100)/100,desc:'Unaccounted (reconcile)',tag:'untagged',method:'debit',date:todayISO(),source:'reconcile'});
    else state.income.push({id:uid(),amt:Math.round(gap*100)/100,desc:'Unaccounted (reconcile)',date:todayISO(),source:'reconcile'});
  }
  const cgRaw=document.getElementById('rcAccept').dataset.cardGap;
  if(cgRaw!==''){
    const card=state.debts.find(d=>d.isCard);
    if(card)card.balance=Math.round(numv(document.getElementById('rcCard').value)*100)/100;
  }
  state.settings.lastReconcile=new Date().toISOString();
  closeSheets();await save();toast('Reconciled — balance matched to bank');
};

/* ---------- Starting balance ---------- */
document.getElementById('stSave').onclick=async()=>{
  const v=numv(document.getElementById('stBank').value);
  state.startBalance=Math.round(v*100)/100;
  state.startDate=todayISO();
  state.settings.lastReconcile=new Date().toISOString();
  closeSheets();await save();toast('Tracking started');
};

/* ---------- BMO CSV import ---------- */
const CSV_TAG_RULES=[
  [/MILANO|COFFEE CABI|RISE AND GR|RHINO|LANEWAY|STARBUCK|TIM HORTON|MUDSHARK|THE MILL|CEDAR STAND|CAFE|PRESOTEA/i,'coffee'],
  [/QUALITY FOODS|THRIFTY|WALMART|COSTCO|REAL CDN|SUPERS|YIG|OLD FARM|BULK BARN|CO-OP|SAVE.ON|SAFEWAY/i,'groceries'],
  [/MCDONALD|SUBWAY|A&W|A W STORE|HARVEY|TST-|RESTAUR|SUSHI|PIZZA|WHITESPOT|UMAI|DELI|TACO|PHO|GELATO/i,'dining'],
  [/CHEVRON|PETRO|ESSO|SHELL|GAS /i,'fuel'],
  [/LIQUOR|CASCADIA|LEEWARD|BCLC|BEER|WINE/i,'alcohol'],
  [/CINEPLEX|AQUARI|MOVIE|THEATRE/i,'entertainment'],
  [/DOLLARAMA|SHOPPERS|CANADIAN TIRE|RONA|HOME HARDWARE/i,'household'],
];
function csvMerchant(desc){let d=desc.replace(/^\[\w+\]/,'').trim();d=d.replace(/\s{2,}.*/,'').trim();return d.slice(0,28)}
/* csvSuggest — categorize one imported row.
   Bill and debt matching is DATA-DRIVEN: it tests each of the user's own bills
   against that bill's editable `match` pattern (state.bills[].match), and each
   debt against its editable `match` pattern (state.debts[].match). Nothing
   bank-, person-, or account-specific is hardcoded here — the patterns live in
   state and travel with export/import. This keeps the public code free of any
   real names, account numbers, or personal bill details ("anything editable
   lives in state"). A user sets a bill's match string when they create/edit it;
   an unmatched row falls through to a generic spend/income suggestion, which the
   user can re-categorize in the review sheet. */
function matchBillByPattern(d){
  for(const b of state.bills){
    const pat=(b.match||'').trim();
    if(!pat)continue;
    try{if(new RegExp(pat,'i').test(d))return b;}catch(_){/* bad user regex — skip */}
  }
  return null;
}
function matchDebtByPattern(d){
  for(const dl of state.debts){
    const pat=(dl.match||'').trim();
    if(!pat)continue;
    try{if(new RegExp(pat,'i').test(d))return dl;}catch(_){}
  }
  return null;
}
function csvSuggest(t){
  const d=t.desc;
  // GOVERNING RULE (learned the hard way): every row in a bank statement is a REAL
  // chequing movement. Count them all — never 'skip'. The old skip logic assumed
  // TF transfers net to zero within the import window (out to savings, back to pay a
  // bill), but they don't always balance inside one statement — leftover in savings
  // is a real net movement, and skipping both sides dropped it, drifting the balance.
  // So TF credits are income (money INTO chequing), TF debits are transfers OUT.
  if(t.type==='CREDIT'){
    if(/PAY\/PAY|FED\/FED|RIT\/RIF/.test(d))return{kind:'income',name:csvMerchant(d)||'Deposit'};
    if(/ETRNSFR AD RECVD/.test(d))return{kind:'income',name:'e-transfer in'};
    if(/TF /.test(d))return{kind:'income',name:'Transfer in'};
    return{kind:'income',name:csvMerchant(d)||'Deposit'};
  }
  // A debt payment (matched by the debt's own editable pattern) — check before
  // bills so a card/LoC payment isn't mis-caught by a broad bill pattern.
  const debtHit=matchDebtByPattern(d);
  if(debtHit)return{kind:'payment',debtId:debtHit.id,debtCard:!!debtHit.isCard};
  // A bill (matched by the bill's own editable pattern).
  const billHit=matchBillByPattern(d);
  if(billHit)return{kind:'bill',billId:billHit.id,billMatch:billHit.name};
  // An outgoing e-transfer that matched no bill pattern — a real outflow.
  if(/ETRNSFR SENT/.test(d)){
    return{kind:'spend',tag:'',name:csvMerchant(d.replace('INTERAC ETRNSFR SENT',''))||'Transfer out'};
  }
  // TF debit (money out of chequing to a savings/other account) — a real outflow,
  // categorized as a transfer-out spend so it's counted, not dropped.
  if(/TF /.test(d))return{kind:'spend',tag:'transfer',name:csvMerchant(d)||'Transfer out'};
  for(const[rx,tag]of CSV_TAG_RULES)if(rx.test(d))return{kind:'spend',tag,name:csvMerchant(d)};
  return{kind:'spend',tag:'',name:csvMerchant(d)};
}
function parseBMOcsv(text){
  const rows=[];
  for(let line of text.split(/\r?\n/)){
    line=line.replace(/\r$/,'');
    if(!line.trim()||line.startsWith('Following data')||line.startsWith('First Bank Card'))continue;
    const m=line.match(/^'?([^',]*)'?,(DEBIT|CREDIT),(\d{8}),(-?[\d.]+),(.*)$/);
    if(!m)continue;
    const[,card,type,d,amt,desc]=m;
    rows.push({type,date:`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`,amt:parseFloat(amt),desc:desc.trim()});
  }
  return rows;
}

/* autoTag — the category a row would receive from CSV_TAG_RULES alone, with no
   bill/debt/user-tag context. Extracted so resetAndRebuildFromCsv can ask "would
   the auto-tagger reproduce this tag on its own?" before snapshotting a hand-set
   tag (it only saves genuine hand-work, never a tag the rules already re-derive).
   Returns '' when no rule matches. */
function autoTag(desc){
  for(const[rx,tag]of CSV_TAG_RULES)if(rx.test(desc))return tag;
  return '';
}

/* ---------- BMO Mastercard CSV ----------
   The credit-card export is a DIFFERENT shape from the chequing export:
     Item #, Card #, Transaction Date, Posting Date, Transaction Amount, Description
   Key differences the chequing parser can't handle:
     - 6 columns, no DEBIT/CREDIT word — the sign of the amount carries it.
     - SIGN IS INVERTED vs chequing: a POSITIVE amount is a PURCHASE (money you
       owe), a NEGATIVE amount is a PAYMENT/credit onto the card.
     - Two dates; we use Transaction Date (when you actually spent), not Posting.
     - Card # wrapped in single quotes; YYYYMMDD integer dates.
   Card rows feed ANALYTICS ONLY (method:'credit' → the credit donut). They never
   touch the bank balance, and they never back-solve the card balance — that stays
   your hand-set anchor, per the governing rule. */
function looksLikeCardCsv(text){
  // The header line is the reliable discriminator; the preamble is a secondary hint.
  return /(^|\n)\s*Item\s*#\s*,\s*Card\s*#/i.test(text);
}
function parseCardCsv(text){
  const rows=[];
  for(let line of text.split(/\r?\n/)){
    line=line.replace(/\r$/,'').trim();
    if(!line)continue;
    if(/^Following data/i.test(line))continue;         // preamble
    if(/^Item\s*#\s*,\s*Card\s*#/i.test(line))continue; // header
    // Item#, 'Card#', TransDate(YYYYMMDD), PostDate(YYYYMMDD), Amount, Description
    const m=line.match(/^\s*\d+\s*,\s*'?[^',]*'?\s*,\s*(\d{8})\s*,\s*\d{8}\s*,\s*(-?[\d.]+)\s*,\s*(.*)$/);
    if(!m)continue;
    const[,d,amt,desc]=m;
    const val=parseFloat(amt);
    // Normalize to Ledger's internal convention (positive amt, type carries the
    // direction) so the shared review sheet renders sensibly: a purchase is a
    // 'DEBIT' (money going out on the card), a payment is a 'CREDIT' (onto the card).
    rows.push({
      type: val<0?'CREDIT':'DEBIT',
      date: `${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`,
      amt: Math.abs(val),
      desc: desc.trim(),
      card: true            // flag: this row came from the card statement
    });
  }
  return rows;
}
/* cardSuggest — classify one card row. Distinct from csvSuggest because the card's
   money model is different: there's no "income" here, and a negative (CREDIT) row
   is a PAYMENT onto the card, not a deposit into chequing.
     - CREDIT (was negative): payment or refund → 'skip'. Card payments are how the
       hand-set card balance goes down; they're not spend and would double-count
       against the chequing side, which already records the outgoing payment. Refunds
       are rare enough to skip in v1 rather than net (revisit if a category skews).
     - DEBIT (purchase): credit-method spend. Still run bill/debt matchers so a
       card-charged bill (e.g. a subscription) can carry its label, and CSV_TAG_RULES
       for a category. method:'credit' forces it into the credit donut. */
function cardSuggest(t){
  const d=t.desc;
  if(t.type==='CREDIT')return{kind:'skip',name:csvMerchant(d)||'Card payment'};
  const billHit=matchBillByPattern(d);
  if(billHit)return{kind:'spend',tag:autoTag(d),method:'credit',name:billHit.name};
  return{kind:'spend',tag:autoTag(d),method:'credit',name:csvMerchant(d)};
}
// Raw earliest date in the CSV file itself, captured BEFORE dedup filtering —
// this is what the post-import anchor prompt must use. Using the post-dedup
// `fresh` set instead (the old bug) silently reports a too-recent "earliest"
// whenever most of the statement overlaps stuff already logged, which then
// quietly discards the true anchor date.
let csvRawEarliest=null;

// Windowed duplicate check against your own MANUAL entries (never against csv-
// sourced ones — a CSV can't duplicate itself). Hierarchy per BUILD-SPEC intent:
// date proximity first (bank posting drifts from when you tapped it — debit
// drifts ~1-2 days over a weekend, card posting drifts up to ~5 days), THEN
// amount within a few cents (covers a varies-bill estimate vs actual). This
// does NOT block the import — the CSV always wins — it just flags the row so
// you can go delete the old manual entry if it really is the same transaction.
function nearbyManualMatch(t,isCardRow){
  const win=isCardRow?5:2;
  const amt=Math.abs(t.amt);
  const pools=[
    ...state.spend.filter(x=>x.source==='manual'&&!x.matched),
    ...state.applied.filter(x=>!x.noDeduct),
    ...state.payments
  ];
  let best=null,bestDays=Infinity;
  for(const x of pools){
    const days=Math.abs((new Date(t.date)-new Date(x.date))/86400000);
    if(days>win)continue;
    if(Math.abs(Math.abs(x.amt)-amt)>0.05)continue;
    if(days<bestDays){bestDays=days;best={date:x.date,amt:x.amt};}
  }
  return best;
}
function existingFingerprints(){
  // build a set of date|amt|source-ish keys already in state to skip re-imports
  const fps=new Set();
  const add=(date,amt,tag)=>fps.add(`${date}|${Math.abs(amt).toFixed(2)}|${tag}`);
  for(const x of state.spend)add(x.date,x.amt,'s');
  for(const x of state.income)add(x.date,x.amt,'i');
  for(const x of state.applied)add(x.date,x.amt,'b');
  for(const x of state.payments)add(x.date,x.amt,'p');
  return fps;
}
let csvReview=[]; // pending rows being reviewed
/* ---------- Recurring-bill detection ---------- */
function detectMerchantKey(desc){
  if(/ETRNSFR SENT/.test(desc)){const m=desc.match(/ETRNSFR SENT\s+([A-Z][A-Z .'-]+?)\s{2,}/);if(m)return'ETRANSFER:'+m[1].trim();}
  // Data-driven skips/labels: a row that matches a debt's or set-aside's own
  // editable pattern is a known internal movement (a debt payment, a set-aside
  // transfer) — grouped/skipped so it isn't proposed as a "new recurring bill".
  // No account numbers hardcoded here; the patterns live in state.
  for(const dl of state.debts){
    const pat=(dl.match||'').trim();if(!pat)continue;
    try{if(new RegExp(pat,'i').test(desc))return'DEBT-PAYMENT:'+dl.id;}catch(_){}
  }
  for(const f of(state.setAsides||[])){
    const pat=(f.match||'').trim();if(!pat)continue;
    try{if(new RegExp(pat,'i').test(desc))return'SKIP-SETASIDE';}catch(_){}
  }
  if(/TF /.test(desc))return'SKIP-TRANSFER';
  let d=desc.replace(/^\[\w+\]/,'').trim().replace(/\s{2,}.*/,'').trim();
  return d.replace(/[0-9#].*$/,'').trim().toUpperCase().slice(0,22);
}
function detectBills(rows){
  const debits=rows.filter(r=>r.type==='DEBIT');
  const groups={};
  for(const r of debits){const k=detectMerchantKey(r.desc);if(k.startsWith('SKIP'))continue;(groups[k]=groups[k]||[]).push(r);}
  const proposals=[];
  for(const[k,txns]of Object.entries(groups)){
    const n=txns.length;if(n<2)continue;
    const amts=txns.map(t=>Math.abs(t.amt));
    const avg=amts.reduce((a,b)=>a+b,0)/n;
    const spread=Math.max(...amts)-Math.min(...amts);
    const amtStable=spread/avg<0.15;
    const days=[...new Set(txns.map(t=>t.date))].sort();
    const gaps=[];for(let i=1;i<days.length;i++)gaps.push((new Date(days[i])-new Date(days[i-1]))/86400000);
    const avgGap=gaps.length?gaps.reduce((a,b)=>a+b,0)/gaps.length:0;
    const looksMonthly=avgGap>=24&&avgGap<=35;
    const looksSemi=avgGap>=12&&avgGap<=18;
    if(n>=2&&n<=8&&(looksMonthly||looksSemi)&&(amtStable||avg>200)){
      const isCardPay=k==='CARD-PAYMENT',isLocPay=k==='LOC-PAYMENT';
      // Debt payments are recurring but they're NOT bills — skip them so they
      // don't double-count against the card/LoC balances you track directly.
      if(isCardPay||isLocPay)continue;
      let name=k.startsWith('ETRANSFER:')?k.slice(10):k.replace(/\b\w/g,c=>c.toUpperCase());
      // typical day(s) of month
      const doms=[...new Set(txns.map(t=>+t.date.slice(8,10)))].sort((a,b)=>a-b);
      const cadence=looksSemi?'semimonthly':'monthly';
      const days_=looksSemi?[doms[0]||15,doms[doms.length-1]||30]:[doms[0]||1];
      proposals.push({name,amt:Math.round(avg*100)/100,cadence,days:days_,n,varies:!amtStable,key:k});
    }
  }
  return proposals.sort((a,b)=>b.amt-a.amt);
}
let detectProposals=[];
function startDetect(file){
  const r=new FileReader();
  r.onload=()=>{
    const rows=parseBMOcsv(r.result);
    if(!rows.length){toast('No transactions found');return;}
    const props=detectBills(rows);
    if(!props.length){toast('No recurring bills detected');return;}
    // mark which already exist in state.bills (by fuzzy name match)
    detectProposals=props.map(p=>{
      const exists=state.bills.some(b=>b.name.toUpperCase().includes(p.name.toUpperCase())||p.name.toUpperCase().includes(b.name.toUpperCase()));
      return{...p,accept:!exists,exists};
    });
    renderDetect();
    openSheet('detectSheet');
  };
  r.readAsText(file);
}
function renderDetect(){
  const body=document.getElementById('detectBody');
  const accepting=detectProposals.filter(p=>p.accept&&!p.exists).length;
  document.getElementById('detectCount').textContent=`${accepting} bill${accepting!==1?'s':''} to add`;
  let h='';
  detectProposals.forEach((p,i)=>{
    const cad=p.cadence==='semimonthly'?'twice monthly':'monthly';
    h+=`<div class="csv-row ${p.accept&&!p.exists?'':'off'}" data-drow="${i}">
      <button class="csv-tick" data-dtoggle="${i}">${p.exists?'•':(p.accept?'✓':'○')}</button>
      <div class="csv-main">
        <div class="csv-desc">${esc(p.name)}${p.varies?' <span class="tagpill">varies</span>':''}</div>
        <div class="csv-sub">${cad} · seen ${p.n}× · day ${p.days.join(', ')}${p.exists?' · <span style="color:var(--gold)">already a bill</span>':''}</div>
      </div>
      <div class="csv-amt">${money(p.amt)}</div>
    </div>`;
  });
  body.innerHTML=h;
}
async function applyDetect(){
  let added=0;
  for(const p of detectProposals){
    if(!p.accept||p.exists)continue;
    state.bills.push({id:uid(),name:p.name,amt:p.amt,cadence:p.cadence,days:p.days,varies:p.varies,match:p.key.replace(/^ETRANSFER:/,'')});
    added++;
  }
  detectProposals=[];closeSheets();await save();toast(`Added ${added} bill${added!==1?'s':''}`);
}

/* ---------- Reset & rebuild from CSV ----------
   The clean-slate path that resolves the double-count class of bug for good: the
   CSV is the single source of truth. Your BMO download already contains EVERY
   real movement — bills, set-aside transfers, paycheques, spend. Hand-entered
   bill confirmations and set-aside ticks duplicate those, so this wipes the whole
   transaction LAYER (income/spend/applied/payments) — but KEEPS the definitions
   (bills, set-asides, debts, pay schedule, holidays) that drive the forecast —
   then runs a fresh import so the ledger is rebuilt from the statement alone.
   Because it clears applied[] first, there's nothing left to double-count. */
function resetAndRebuildFromCsv(file){
  const r=new FileReader();
  r.onload=async()=>{
    const rows=parseBMOcsv(r.result);
    if(!rows.length){toast('No transactions found in that file');return;}
    csvRawEarliest=rows.map(r=>r.date).sort()[0];
    const n=state.income.length+state.spend.length+state.applied.length+state.payments.length;
    if(!confirm(
      'Reset & rebuild from this statement.\n\n'+
      `This CLEARS all ${n} logged transactions (income, spend, bills, payments) and `+
      'rebuilds them from the CSV alone — the statement becomes your single source of '+
      'truth, so nothing gets counted twice.\n\n'+
      'KEPT: your bills, set-asides, debts, pay schedule, holidays, AND the category '+
      'tags you\u2019ve set on your spends (re-applied to matching transactions).\n\n'+
      'You\u2019ll be asked for your real starting balance next. Continue?'
    )){toast('Cancelled');return;}
    // SNAPSHOT manual tags before the wipe, so a rebuild doesn't erase the
    // categorizing you did by hand. Key on date|amount|merchant — stable across
    // imports (same coffee shop, same amount, same day → same tag). Only snapshot
    // tags the auto-tagger would NOT itself reproduce, so we never override a fresh
    // auto-tag with a stale identical one, and we only carry genuine hand-work.
    const savedTags={};
    for(const x of state.spend){
      if(!x.tag)continue;
      const merch=(csvMerchant(x.desc||'')||'').toUpperCase();
      const auto=autoTag(x.desc||'');
      if(x.tag===auto)continue; // auto-tagger will re-derive this; no need to save
      const key=`${x.date}|${Math.abs(x.amt).toFixed(2)}|${merch}`;
      savedTags[key]=x.tag;
    }
    // Wipe the transaction layer + the anchor (a fresh anchor comes from the import).
    state.income=[];state.spend=[];state.applied=[];state.payments=[];
    state.startBalance=null;state.startDate=null;
    // Stash the tag snapshot so applyCsvImport can re-apply it after building rows.
    window.__resetTagSnapshot=savedTags;
    await save();
    // Hand off to the normal review/import flow (dedupe is a no-op now — nothing to
    // match — and the import's own anchor + BMO reality-check finishes the job).
    csvReview=rows.map(t=>({t,sug:csvSuggest(t),include:true}));
    renderCsvReview();
    openSheet('csvSheet');
  };
  r.readAsText(file);
}

function startCsvImport(file){
  const r=new FileReader();
  r.onload=()=>{
    // Auto-detect which BMO export this is. The chequing and Mastercard exports
    // have different column shapes and OPPOSITE sign conventions, so they need
    // different parsers + classifiers. The card header is an unambiguous tell.
    const isCard=looksLikeCardCsv(r.result);
    const rows=isCard?parseCardCsv(r.result):parseBMOcsv(r.result);
    const suggest=isCard?cardSuggest:csvSuggest;
    if(!rows.length){toast('No transactions found in that file');return;}
    // Raw earliest date in THIS file, before any dedup filtering — see comment
    // on csvRawEarliest above.
    csvRawEarliest=rows.map(r=>r.date).sort()[0];
    // dedupe: skip rows already represented. Use a multiset so genuine same-day
    // repeats (two identical coffees) are kept — only skip as many as already exist.
    // RECONCILIATION (BUILD-SPEC-v2 item 9): when a CSV row is consumed by a
    // hand-logged manual spend entry, that entry is marked matched=true —
    // "confirmed by CSV" — rather than silently skipped. No amounts change
    // (double-counting was already prevented by the skip); this adds the
    // visibility: you can see which provisional entries the statement vouched for.
    const have={};
    const manualByKey={};
    const bump=(k)=>{have[k]=(have[k]||0)+1};
    for(const x of state.spend){
      const k=`${x.date}|${Math.abs(x.amt).toFixed(2)}`;bump(k);
      if(x.source==='manual'&&!x.matched)(manualByKey[k]=manualByKey[k]||[]).push(x);
    }
    for(const x of state.income)bump(`${x.date}|${Math.abs(x.amt).toFixed(2)}`);
    for(const x of state.applied)bump(`${x.date}|${Math.abs(x.amt).toFixed(2)}`);
    for(const x of state.payments)bump(`${x.date}|${Math.abs(x.amt).toFixed(2)}`);
    const fresh=[];
    let confirmed=0;
    for(const t of rows){
      const k=`${t.date}|${Math.abs(t.amt).toFixed(2)}`;
      if(have[k]>0){
        have[k]--;
        // Prefer attributing the consumed slot to an unmatched manual entry.
        if(manualByKey[k]&&manualByKey[k].length){manualByKey[k].shift().matched=true;confirmed++;}
        continue; // already imported/logged, skip one
      }
      // Not an exact dedup match — check for a near-match (date window + close
      // amount) against your manual entries, and flag it rather than silently
      // importing. The CSV row still wins/imports either way; this just tells
      // you there may be a stale manual entry to go delete.
      const near=nearbyManualMatch(t,isCard);
      if(near)t.possibleDup=near;
      fresh.push(t);
    }
    if(confirmed)dbSet('state',state); // metadata-only mark; no balance change
    if(!fresh.length){toast(confirmed?`Nothing new — ${confirmed} hand-logged entr${confirmed===1?'y':'ies'} confirmed by CSV`:'Nothing new — all already imported');if(confirmed)render();return;}
    csvReview=fresh.map(t=>({t,sug:suggest(t),include:true}));
    renderCsvReview();
    openSheet('csvSheet');
  };
  r.readAsText(file);
}
function renderCsvReview(){
  const body=document.getElementById('csvBody');
  const newCount=csvReview.filter(r=>r.include).length;
  document.getElementById('csvCount').textContent=`${newCount} new transaction${newCount!==1?'s':''} to import`;
  let h='';
  csvReview.forEach((row,i)=>{
    const t=row.t,s=row.sug;
    const spendLabel=(s.method==='credit'?'Credit spend':'Spend')+(s.tag?` · ${s.tag}`:'');
    const kindLabel={income:'Income',spend:spendLabel,bill:'Bill'+(s.billMatch?` · ${s.billMatch}`:''),payment:'Debt payment'+(s.debtCard?' · card':' · LoC'),skip:'Skip (internal)'}[s.kind];
    h+=`<div class="csv-row ${row.include?'':'off'}" data-row="${i}">
      <button class="csv-tick" data-toggle="${i}">${row.include?'✓':'○'}</button>
      <div class="csv-main">
        <div class="csv-desc">${esc(csvMerchant(t.desc)||t.desc.slice(0,30))}</div>
        <div class="csv-sub">${t.date.slice(5).replace('-','/')} · <span class="csv-kind">${kindLabel}</span></div>
        ${t.possibleDup?`<div class="csv-sub" style="color:var(--gold)">⚠ possible duplicate of a manual entry ${t.possibleDup.date.slice(5).replace('-','/')} for ${money(Math.abs(t.possibleDup.amt))} — this imports anyway; delete the old one if it's the same</div>`:''}
      </div>
      <div class="csv-amt ${t.amt>0?'in':''}">${t.amt>0?'+':'−'}${money(Math.abs(t.amt)).replace('$','$')}</div>
    </div>`;
  });
  body.innerHTML=h;
}
async function applyCsvImport(){
  let added=0;
  const importedDates=[];
  for(const row of csvReview){
    if(!row.include)continue;
    const t=row.t,s=row.sug,a=Math.abs(t.amt);
    if(s.kind==='income')state.income.push({id:uid(),amt:a,desc:s.name||'Income',date:t.date,source:'csv'});
    else if(s.kind==='spend')state.spend.push({id:uid(),amt:a,desc:s.name||'',tag:s.tag||'',method:s.method==='credit'?'credit':'debit',date:t.date,source:s.method==='credit'?'csv-card':'csv'});
    else if(s.kind==='bill'){
      // Prefer the id resolved by the data-driven matcher; fall back to a
      // name-regex only if a suggestion carried just a name (e.g. hand-edited).
      let b=s.billId?state.bills.find(x=>x.id===s.billId):null;
      if(!b&&s.billMatch){try{b=state.bills.find(x=>new RegExp(s.billMatch,'i').test(x.name));}catch(_){}}
      state.applied.push({id:uid(),billId:b?b.id:null,amt:a,name:b?b.name:(s.billMatch||'Bill'),date:t.date});
    }
    else if(s.kind==='payment'){
      let dl=s.debtId?state.debts.find(x=>x.id===s.debtId):null;
      if(!dl)dl=state.debts.find(x=>x.isCard===s.debtCard);
      state.payments.push({id:uid(),debtId:dl?dl.id:null,amt:a,date:t.date});
    }
    // skip kind: do nothing
    if(s.kind!=='skip')importedDates.push(t.date);
    added++;
  }
  // Re-apply any manual tags snapshotted by a reset-and-rebuild, so hand-set
  // categories survive the wipe. Match on date|amount|merchant; only fills where a
  // snapshot exists — the snapshot itself already excluded auto-derivable tags, so
  // this never clobbers a fresh auto-tag with a stale one.
  const snap=window.__resetTagSnapshot;
  if(snap){
    for(const x of state.spend){
      const merch=(csvMerchant(x.desc||'')||'').toUpperCase();
      const key=`${x.date}|${Math.abs(x.amt).toFixed(2)}|${merch}`;
      if(snap[key])x.tag=snap[key];
    }
    window.__resetTagSnapshot=null;
  }
  csvReview=[];closeSheets();await save();

  // ANCHOR the running balance. The CSV is a flow, not a balance. The robust anchor
  // is a KNOWN PAST balance at the start of the statement: enter your real chequing
  // balance as of the earliest statement date, and everything runs forward from that
  // truth (no back-solving that could silently hide a miscategorized row). We then
  // compute today from that anchor + the flow and, if you tell us your real balance
  // now, WARN when they don't match — that gap means a transaction is mis-tagged.
  // Use the RAW earliest date from the file itself, not the post-dedup
  // `importedDates` set — see csvRawEarliest's comment. Using the dedup'd set
  // silently reports a too-recent date whenever most of the statement overlaps
  // stuff you'd already logged, which then corrupts the anchor.
  const earliest=csvRawEarliest||(importedDates.length?importedDates.slice().sort()[0]:todayISO());
  setTimeout(async()=>{
    const ans=prompt(
      `Imported ${added} transaction${added!==1?'s':''}.\n\n`+
      `Anchor it to reality. The earliest transaction in the statement you uploaded is ${earliest}.\n\n`+
      `What was your ACTUAL chequing balance at the START of that day, `+
      `BEFORE that day's transactions (from BMO)? Everything runs forward from here.`,
      '');
    if(ans===null||ans.trim()===''){
      toast(`Imported ${added} — set your starting balance in Sync when ready`);
      return;
    }
    // Set the anchor DIRECTLY at the statement start — no back-solve.
    state.startBalance=Math.round(numv(ans)*100)/100;
    state.startDate=earliest;
    // Importing a statement and anchoring to it IS a real reconcile — this is
    // the "most effective" one (BUILD-SPEC intent): it clears the activity log.
    state.settings.lastReconcile=new Date().toISOString();
    await save();

    // Now compute today from that anchor and offer a reality check.
    const computed=bankBalance();
    setTimeout(()=>{
      const real=prompt(
        `Anchored: ${money(state.startBalance)} on ${earliest}.\n\n`+
        `From that plus the imported transactions, the app computes your balance today as:\n\n`+
        `   ${money(computed)}\n\n`+
        `What does BMO actually show right now? (Leave blank to skip this check.)`,
        '');
      if(real===null||real.trim()==='')  {toast('Anchored to '+money(state.startBalance)+' on '+earliest);return;}
      const realBank=Math.round(numv(real)*100)/100;
      const gap=Math.round((realBank-computed)*100)/100;
      if(Math.abs(gap)<0.01){
        toast('✓ Matches BMO exactly — anchor is clean');
      }else{
        // Divergence: something's mis-tagged, or a deposit/charge is missing. Offer
        // to make the real balance authoritative (override) OR keep the clean anchor.
        const msg=
          `⚠ Mismatch of ${money(Math.abs(gap))}.\n\n`+
          `App computes ${money(computed)} but BMO shows ${money(realBank)}.\n\n`+
          `This usually means a transaction is mis-categorized (a transfer read as `+
          `income, a missed deposit, etc.). You can:\n\n`+
          `• OK  → override: make ${money(realBank)} authoritative for today `+
          `(back-solves the anchor so today matches BMO now).\n`+
          `• Cancel → keep the ${earliest} anchor as-is and fix the stray entry `+
          `yourself on the Spend tab.`;
        if(confirm(msg)){
          // Authoritative override: back-solve startBalance so today == realBank.
          // NOTE: same limitation class as the old blind reanchor — this fudges
          // startBalance to match TODAY without moving startDate or clearing
          // older entries, so it can still leave Opening-balance drift on past
          // periods. If Opening looks off after this, use Sync → "Reanchor to
          // my real balance" afterward, which does this properly (clears
          // stale entries instead of just fudging a number).
          let flow=0;
          for(const x of state.income)flow+=x.amt;
          for(const x of state.spend)if(x.method!=='credit')flow-=x.amt;
          for(const x of state.applied)flow-=x.amt;
          for(const x of state.payments)flow-=x.amt;
          flow=Math.round(flow*100)/100;
          state.startBalance=Math.round((realBank-flow)*100)/100;
          state.startDate=state.startDate||todayISO();
          save();
          toast('Overridden — today set to '+money(realBank));
        }else{
          toast('Kept '+earliest+' anchor — mismatch '+money(gap));
        }
      }
    },300);
  },300);
}


function exportData(){const blob=new Blob([JSON.stringify({app:'ledger',v:3,exported:new Date().toISOString(),state},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='ledger-'+todayISO()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('Exported')}
function fmtStamp(iso){if(!iso)return'unknown';const d=new Date(iso);return d.toLocaleDateString('en',{month:'short',day:'numeric'})+' '+d.toLocaleTimeString('en',{hour:'numeric',minute:'2-digit'})}
function importData(file){
  const r=new FileReader();
  r.onload=async()=>{
    try{
      const d=JSON.parse(r.result);
      if(!d.state||!Array.isArray(d.state.spend))throw 0;
      const incoming=d.state.settings&&d.state.settings.lastModified;
      const current=state.settings&&state.settings.lastModified;
      // Divergence guard: warn if the file is OLDER than what's on this device.
      if(current&&incoming&&new Date(incoming)<new Date(current)){
        const ok=confirm(
          '⚠ This file is OLDER than the data already on this device.\n\n'+
          'On this device, last change: '+fmtStamp(current)+'\n'+
          'In the file you are importing: '+fmtStamp(incoming)+'\n\n'+
          'Importing will REPLACE the newer data here and you may lose recent '+
          'logging. Only continue if you are sure this file is the one you want.\n\n'+
          'Import anyway?'
        );
        if(!ok){toast('Import cancelled');return;}
      } else {
        if(!confirm('Replace all data on this device with this file?'))return;
      }
      state=Object.assign(BLANK(),d.state);
      await save();
      toast('Imported');
    }catch{toast('Could not read that file')}
  };
  r.readAsText(file);
}

/* CSV review sheet interactions */
document.getElementById('csvBody').addEventListener('click',e=>{
  const toggle=e.target.closest('[data-toggle]');
  if(toggle){const i=+toggle.dataset.toggle;csvReview[i].include=!csvReview[i].include;renderCsvReview();return}
  const row=e.target.closest('[data-row]');
  if(row){
    const i=+row.dataset.row;const r=csvReview[i];
    // cycle through kinds so you can re-categorize a mis-guessed row
    const cycle=['spend','income','bill','payment','skip'];
    const cur=cycle.indexOf(r.sug.kind);
    const next=cycle[(cur+1)%cycle.length];
    r.sug={kind:next, tag:r.sug.tag||'', name:r.sug.name||csvMerchant(r.t.desc),
      billMatch:r.sug.billMatch, debtCard:r.sug.debtCard!==undefined?r.sug.debtCard:true};
    renderCsvReview();
  }
});
document.getElementById('csvApply').onclick=applyCsvImport;
document.getElementById('csvCancel').onclick=()=>{csvReview=[];closeSheets()};

/* Detect-bills sheet interactions */
document.getElementById('detectBody').addEventListener('click',e=>{
  const toggle=e.target.closest('[data-dtoggle]');
  if(toggle){const i=+toggle.dataset.dtoggle;if(!detectProposals[i].exists){detectProposals[i].accept=!detectProposals[i].accept;renderDetect();}return;}
});
document.getElementById('detectApply').onclick=applyDetect;
document.getElementById('detectCancel').onclick=()=>{detectProposals=[];closeSheets()};


