/* ============================================================
   Ledger — analytics.js
   ------------------------------------------------------------
   Analytics view (reached via a link from Runway, not a standalone
   tab): viewAnalytics(), anTrend(), and all the an-prefixed /
   AN_-prefixed state and compute helpers used only here (range
   presets, denominator/slice math, donut colour helpers).
   ============================================================ */

let anMode='disc';                 // 'disc' = discretionary | 'all'
let anSlice=null;                  // pinned pie slice tag, or null
let anRange=null;                  // {key,label,s,e} — resolved lazily to last full month

// Build the preset list relative to today. Each returns ISO [s,e] (inclusive).
function lastFullMonthRange(){
  const t=new Date();
  const y=t.getFullYear(),m=t.getMonth();        // this month
  const ps=new Date(y,m-1,1), pe=new Date(y,m,0); // first..last of previous month
  return{key:'lastmonth',label:pe.toLocaleDateString('en',{month:'long',year:'numeric'}),
    s:isoOf(ps.getFullYear(),ps.getMonth(),1),
    e:isoOf(pe.getFullYear(),pe.getMonth(),pe.getDate())};
}
function rangePresets(){
  const t=new Date(),y=t.getFullYear(),m=t.getMonth();
  const lm=lastFullMonthRange();
  const monEnd=(yr,mo)=>isoOf(yr,mo,lastDOM(yr,mo));
  const q=[[0,2],[3,5],[6,8],[9,11]];
  const out=[
    {key:'thismonth',label:'This month',s:isoOf(y,m,1),e:monEnd(y,m)},
    {key:'lastmonth',label:'Last month ('+lm.label+')',s:lm.s,e:lm.e},
  ];
  q.forEach((qq,i)=>out.push({key:'q'+(i+1),label:'Q'+(i+1)+' '+y,s:isoOf(y,qq[0],1),e:monEnd(y,qq[1])}));
  out.push({key:'ytd',label:'Year to date',s:isoOf(y,0,1),e:todayISO()});
  out.push({key:'year',label:y+' (full year)',s:isoOf(y,0,1),e:monEnd(y,11)});
  return out;
}
function curAnRange(){if(!anRange){const lm=lastFullMonthRange();anRange={key:'lastmonth',label:lm.label,s:lm.s,e:lm.e};}return anRange;}
function inAnRange(ds){const r=curAnRange();return ds>=r.s&&ds<=r.e;}

// --- Pure data cuts over the active window ---
function anSpend(){return state.spend.filter(x=>inAnRange(x.date));}           // debit+credit, ALL tags incl. transfer
// Discretionary spend = everything logged on Spend minus CSV transfers-out
// (tag:'transfer' — money moved to your own savings, not spent). This is the
// raw pool; the main donut and its charts use the CASH-ONLY subset below, and
// the credit donut uses the credit subset. Keeping this pool lets the per-debt
// "charged to card" section still see all credit spend.
function anDiscSpend(){return anSpend().filter(x=>x.tag!=='transfer');}
// CASH discretionary spend — debit only. This is money that actually LEFT your
// chequing account. The main "Where it goes" donut is built from this, because
// mixing in credit charges (money owed, not yet gone) makes the total mean two
// different things at once. Credit gets its own donut.
function anCashSpend(){return anDiscSpend().filter(x=>x.method!=='credit');}
// CREDIT discretionary spend — credit-method only. Money charged to the card:
// a debt you're building, not cash out. Shown in its own dedicated donut.
function anCreditSpend(){return anDiscSpend().filter(x=>x.method==='credit');}
// confirmed bills (skip 0 "skipped"; skip fence-transfer ticks here — a fence
// tick is a separate real outflow, counted on its own in the All-spend
// denominator below rather than folded into "bills" so its label stays honest.)
function anBills(){return state.applied.filter(x=>inAnRange(x.date)&&x.amt>0&&!x.fenceId);}
// Fence/set-aside transfers (applied[] entries with fenceId, amt>0) — real
// chequing outflows, included in the All-spend denominator (Phase 6).
function anFenceOutflow(){return state.applied.filter(x=>inAnRange(x.date)&&x.amt>0&&x.fenceId).reduce((a,x)=>a+x.amt,0);}
function anPayments(){return state.payments.filter(x=>inAnRange(x.date));}
function anDenomTotal(){
  const cash=anCashSpend().reduce((a,x)=>a+x.amt,0);
  if(anMode==='disc')return Math.round(cash*100)/100;
  // All-spend: every real dollar SPENT — discretionary spend, bills, debt
  // payments, and fence/set-aside transfers. Each has its own drawn slice, so
  // the denominator and the donut agree exactly (no blank arc). CSV
  // transfers-out are DELIBERATELY excluded: that's money moved to your own
  // savings/accounts, not money spent, so it's neither a slice nor in the total
  // (matches how the donut is drawn and the Period tab's treatment).
  const bills=anBills().reduce((a,x)=>a+x.amt,0);
  const pays=anPayments().reduce((a,x)=>a+x.amt,0);
  const fences=anFenceOutflow();
  return Math.round((cash+bills+pays+fences)*100)/100;
}
// Category slices for the MAIN (cash) donut. In DISCRETIONARY mode: one slice
// per CASH spend tag (debit coffee, dining, …). In ALL-SPEND mode: those cash
// tags PLUS each committed outflow as its own slice — every bill by name, each
// debt's payments, and each set-aside/fence — every real dollar that LEFT the
// account. Credit charges are NOT here (they have their own donut); transfers-
// out are excluded (money to own savings). A slice carries a `kind` so the
// merchant drill-in only fires for real discretionary categories.
function anCategorySlices(){
  const by={};
  for(const x of anCashSpend()){const t=x.tag||'untagged';by[t]=(by[t]||{amt:0,kind:'spend'});by[t].amt+=x.amt;}
  if(anMode==='all'){
    // Bills — grouped by name so recurring rent across the window is one wedge.
    for(const x of anBills()){const t=x.name||'Bill';by[t]=(by[t]||{amt:0,kind:'bill'});by[t].amt+=x.amt;}
    // Debt payments — grouped by the debt's name.
    for(const x of anPayments()){
      const d=state.debts.find(dd=>dd.id===x.debtId);
      const t=d?d.name:'Debt payment';
      by[t]=(by[t]||{amt:0,kind:'debt'});by[t].amt+=x.amt;
    }
    // Fences / set-asides — grouped by name.
    for(const x of state.applied.filter(a=>inAnRange(a.date)&&a.amt>0&&a.fenceId)){
      const t=x.name||'Set-aside';by[t]=(by[t]||{amt:0,kind:'fence'});by[t].amt+=x.amt;
    }
  }
  return Object.entries(by).map(([tag,v])=>({tag,amt:Math.round(v.amt*100)/100,kind:v.kind}))
    .sort((a,b)=>b.amt-a.amt);
}
// Credit-donut slices: one slice per category of CREDIT-method spend. Always
// category-based (credit charges are discretionary by nature — you don't pay
// bills on the card in this model), independent of the disc/all toggle.
function anCreditSlices(){
  const by={};
  for(const x of anCreditSpend()){const t=x.tag||'untagged';by[t]=(by[t]||0)+x.amt;}
  return Object.entries(by).map(([tag,amt])=>({tag,amt:Math.round(amt*100)/100,kind:'spend'}))
    .sort((a,b)=>b.amt-a.amt);
}
// Only discretionary-spend slices support the merchant drill-in (bills/debt/
// fences have no per-merchant breakdown).
function anSliceIsDrillable(tag){
  const s=anCategorySlices().find(x=>x.tag===tag);
  return s?s.kind==='spend':false;
}
// Dated entries behind a committed slice (bill by name / debt by name / fence
// by name), for the drill-in list. Only meaningful in All-spend mode.
function anSliceItems(tag){
  const out=[];
  for(const x of anBills())if((x.name||'Bill')===tag)out.push({date:x.date,amt:x.amt});
  for(const x of anPayments()){
    const d=state.debts.find(dd=>dd.id===x.debtId);
    if((d?d.name:'Debt payment')===tag)out.push({date:x.date,amt:x.amt});
  }
  for(const x of state.applied.filter(a=>inAnRange(a.date)&&a.amt>0&&a.fenceId)){
    if((x.name||'Set-aside')===tag)out.push({date:x.date,amt:x.amt});
  }
  return out.sort((a,b)=>b.amt-a.amt);
}
// Stable colour per category so the donut + legend agree.
const AN_PALETTE=['--gold','--mint','--rose','--violet','--blue'];
const AN_EXTRA=['#d98c5f','#7ec6c0','#b8b35e','#9d8cd0','#6f9fd0','#cf7fa6'];
function anColor(i){return i<AN_PALETTE.length?`var(${AN_PALETTE[i]})`:AN_EXTRA[(i-AN_PALETTE.length)%AN_EXTRA.length];}

// Inline-SVG donut. slices:[{tag,amt}], total=denominator. Returns SVG string.
function anDonut(slices,total){
  const R=80,r=48,cx=100,cy=100,C=2*Math.PI*R;
  if(!slices.length||total<=0){
    return `<svg viewBox="0 0 200 200" class="donut"><circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="var(--line)" stroke-width="${R-r}"/>
      <text x="100" y="104" text-anchor="middle" class="donut-mid">no spend</text></svg>`;
  }
  let off=0,arcs='';
  slices.forEach((s,i)=>{
    const frac=s.amt/total;
    const len=frac*C;
    const dash=`${len} ${C-len}`;
    const sel=anSlice===s.tag, dim=anSlice&&!sel;
    arcs+=`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none"
      stroke="${anColor(i)}" stroke-width="${sel?(R-r)+6:(R-r)}"
      stroke-dasharray="${dash}" stroke-dashoffset="${-off}"
      opacity="${dim?0.32:1}" class="donut-arc" data-slice="${esc(s.tag)}"
      transform="rotate(-90 ${cx} ${cy})"/>`;
    off+=len;
  });
  // Centre label: pinned slice, or the whole-shape total.
  let mid,sub;
  if(anSlice){
    const s=slices.find(x=>x.tag===anSlice);
    if(s){mid=money0(s.amt);sub=Math.round(s.amt/total*100)+'% · '+s.tag;}
    else{mid=money0(total);sub=anMode==='disc'?'discretionary':'all spend';}
  }else{mid=money0(total);sub=anMode==='disc'?'discretionary':'all spend';}
  return `<svg viewBox="0 0 200 200" class="donut">${arcs}
    <text x="100" y="96" text-anchor="middle" class="donut-mid">${mid}</text>
    <text x="100" y="116" text-anchor="middle" class="donut-sub">${esc(sub)}</text></svg>`;
}

function viewAnalytics(){
  const r=curAnRange();
  const slices=anCategorySlices();
  const total=anDenomTotal();
  const spendTotal=anCashSpend().reduce((a,x)=>a+x.amt,0);

  let h='';
  // --- Header: back to Runway + title ---
  h+=`<div class="an-top"><button class="an-back" data-anback="1">‹ Runway</button>
    <div class="an-title">Analytics</div></div>`;

  // --- Range selector (the one mechanism feeding every chart) ---
  const presets=rangePresets();
  h+=`<div class="an-ranges">`;
  for(const p of presets){
    h+=`<button class="an-chip ${r.key===p.key?'on':''}" data-anrange="${p.key}">${esc(p.label)}</button>`;
  }
  h+=`</div>`;
  h+=`<div class="an-window">${r.s.slice(5).replace('-','/')} – ${r.e.slice(5).replace('-','/')} · ${r.s.slice(0,4)}</div>`;

  if(!anSpend().length && !anBills().length && !anPayments().length){
    h+=`<div class="empty"><span>◇</span>Nothing in this window yet.<br>Pick another range above.</div>`;
    return `<div class="analytics">${h}</div>`;
  }

  // ============ THE DASHBOARD GRID ============
  h+=`<div class="an-grid">`;

  // --- 1. Leak pie (centerpiece) — CASH ONLY (money that left your account) ---
  h+=`<div class="an-card an-pie-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Where cash goes</span>
    <div class="an-toggle">
      <button class="${anMode==='disc'?'on':''}" data-anmode="disc">Discretionary</button>
      <button class="${anMode==='all'?'on':''}" data-anmode="all">All spend</button>
    </div></div>`;
  h+=`<div class="an-pie-wrap">${anDonut(slices,total)}</div>`;
  // legend (also the ranked list — secondary to the shape)
  h+=`<div class="an-legend">`;
  slices.forEach((s,i)=>{
    const pct=total>0?Math.round(s.amt/total*100):0;
    const sel=anSlice===s.tag;
    h+=`<button class="an-leg ${sel?'on':''}" data-slice="${esc(s.tag)}">
      <span class="an-swatch" style="background:${anColor(i)}"></span>
      <span class="an-leg-name">${esc(s.tag)}</span>
      <span class="an-leg-amt">${money0(s.amt)}</span>
      <span class="an-leg-pct">${pct}%</span></button>`;
  });
  h+=`</div>`;
  if(anMode==='all'){
    h+=`<div class="an-note">Cash only — every real dollar that <b>left your account</b>: debit spending, bills, debt payments, and set-asides. Credit charges are shown separately below; transfers to your own savings aren't counted.</div>`;
  }else{
    h+=`<div class="an-note">Cash only — discretionary <b>debit</b> spending, the money you actually steer. Credit charges have their own chart below.</div>`;
  }
  // --- drill-in: itemization within the pinned slice ---
  if(anSlice){
    if(anSliceIsDrillable(anSlice)){
      // Discretionary category → merchant breakdown.
      const within=anCashSpend().filter(x=>(x.tag||'untagged')===anSlice);
      const byM={};
      for(const x of within){const m=csvMerchant(x.desc)||x.desc||'(no name)';byM[m]=byM[m]||{amt:0,n:0,cr:0};byM[m].amt+=x.amt;byM[m].n++;if(x.method==='credit')byM[m].cr++;}
      const ms=Object.entries(byM).map(([m,v])=>({m,...v})).sort((a,b)=>b.amt-a.amt);
      h+=`<div class="an-drill">`;
      h+=`<div class="an-drill-head">Inside <b>${esc(anSlice)}</b> · ${money(within.reduce((a,x)=>a+x.amt,0))} <button class="an-clear" data-slice="">clear ×</button></div>`;
      if(ms.length){
        const mx=ms[0].amt;
        for(const x of ms){
          h+=`<div class="lrow"><div class="lname" title="${esc(x.m)}">${esc(x.m)}${x.cr?' <em class="an-cr">cr</em>':''}</div>
            <div class="lbar"><i style="width:${mx?Math.max(x.amt/mx*100,3):0}%"></i></div>
            <div class="lamt">${money0(x.amt)}</div></div>`;
        }
      }else h+=`<div class="an-note">No itemised merchants in this category.</div>`;
      h+=`</div>`;
    }else{
      // Committed slice (bill/debt/fence) → list each dated payment that makes it up.
      const items=anSliceItems(anSlice);
      h+=`<div class="an-drill">`;
      h+=`<div class="an-drill-head">Inside <b>${esc(anSlice)}</b> · ${money(items.reduce((a,x)=>a+x.amt,0))} <button class="an-clear" data-slice="">clear ×</button></div>`;
      if(items.length){
        const mx=items[0].amt;
        for(const x of items){
          h+=`<div class="lrow"><div class="lname">${x.date.slice(5).replace('-','/')}</div>
            <div class="lbar"><i style="width:${mx?Math.max(x.amt/mx*100,3):0}%"></i></div>
            <div class="lamt">${money0(x.amt)}</div></div>`;
        }
      }else h+=`<div class="an-note">No entries in this window.</div>`;
      h+=`</div>`;
    }
  }
  h+=`</div>`; // /an-pie-card

  // --- 1.5 Credit spend donut (separate from cash — money OWED, not gone) ---
  h+=anCreditDonutCard();

  // --- 2. Bills vs discretionary (stacked bar) ---
  const billsTot=anBills().reduce((a,x)=>a+x.amt,0);
  const paysTot=anPayments().reduce((a,x)=>a+x.amt,0);
  const committed=Math.round((billsTot+paysTot)*100)/100;
  const disc=Math.round(spendTotal*100)/100;
  const grand=committed+disc;
  h+=`<div class="an-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Committed vs discretionary</span></div>`;
  if(grand>0){
    const cp=Math.round(committed/grand*100), dp=100-cp;
    h+=`<div class="an-stack">
      <div class="an-stack-seg committed" style="width:${cp}%"></div>
      <div class="an-stack-seg disc" style="width:${dp}%"></div></div>`;
    h+=`<div class="an-stack-key">
      <div><span class="an-swatch" style="background:var(--violet)"></span>Committed <b>${money0(committed)}</b> · ${cp}%</div>
      <div><span class="an-swatch" style="background:var(--gold)"></span>Discretionary <b>${money0(disc)}</b> · ${dp}%</div></div>`;
    h+=`<div class="an-note">Committed = bills + debt payments that landed in this window. Discretionary = everything you logged on Spend.</div>`;
  }else h+=`<div class="an-note">No outflow in this window.</div>`;
  h+=`</div>`;

  // --- 3. Spend over time (bars by sub-bucket) ---
  h+=`<div class="an-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Spend over time</span></div>`;
  h+=anTrend();
  h+=`</div>`;

  // --- 4. Top merchants ---
  h+=`<div class="an-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Top merchants</span></div>`;
  const byMer={};
  for(const x of anCashSpend()){const m=csvMerchant(x.desc)||x.desc||'(no name)';byMer[m]=byMer[m]||{amt:0,n:0,cr:0};byMer[m].amt+=x.amt;byMer[m].n++;if(x.method==='credit')byMer[m].cr++;}
  const mers=Object.entries(byMer).map(([m,v])=>({m,...v})).sort((a,b)=>b.amt-a.amt).slice(0,10);
  if(mers.length){
    const mx=mers[0].amt;
    h+=`<div class="leak">`;
    for(const x of mers){
      h+=`<div class="lrow"><div class="lname" title="${esc(x.m)}">${esc(x.m)}${x.cr?' <em class="an-cr">cr</em>':''}</div>
        <div class="lbar"><i style="width:${mx?Math.max(x.amt/mx*100,3):0}%"></i></div>
        <div class="lamt">${money0(x.amt)}</div></div>`;
    }
    h+=`</div>`;
  }else h+=`<div class="an-note">No spending logged in this window.</div>`;
  h+=`</div>`;

  // --- 5. Biggest single expenses ---
  h+=`<div class="an-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Biggest single expenses</span></div>`;
  const big=[...anCashSpend()].sort((a,b)=>b.amt-a.amt).slice(0,8);
  if(big.length){
    h+=`<div class="an-note" style="margin:-2px 0 8px">Tap any expense to set or change its category.</div>`;
    for(const x of big){
      const tagPill=x.tag?`<span class="tagpill tag-set">${esc(x.tag)}</span>`:`<span class="tagpill tag-add">+ tag</span>`;
      h+=`<div class="tx"><div class="dot" style="background:${x.method==='credit'?'var(--gold)':'var(--ink-dim)'}"></div>
        <div class="meta tappable-tag" data-tagspend="${x.id}"><div class="t1">${esc(csvMerchant(x.desc)||x.desc||x.tag||'Spending')} ${tagPill}</div>
          <div class="t2">${x.method} · ${x.date.slice(5).replace('-','/')}</div></div>
        <div class="amt tappable-amt" data-editspend="${x.id}">−${money(x.amt).replace('−','').replace('$','$')}</div></div>`;
    }
  }else h+=`<div class="an-note">No spending logged in this window.</div>`;
  h+=`</div>`;

  // --- 6. Credit card & Line of Credit ---
  h+=anDebtSection();

  h+=`</div>`; // /an-grid
  return `<div class="analytics">${h}</div>`;
}

/* ---------- Credit spend donut (top-level, separate from cash) ----------
   Credit charges are money OWED (a growing card balance), not cash that left —
   so they get their own donut, deliberately kept apart from the cash "Where
   cash goes" chart. Category slices only (credit spend is discretionary by
   nature in this model). Non-interactive (no pin/drill) to keep it decoupled
   from the cash donut's shared anSlice selection. */
function anCreditDonutCard(){
  const slices=anCreditSlices();
  const total=Math.round(slices.reduce((a,s)=>a+s.amt,0)*100)/100;
  let h=`<div class="an-card an-pie-card">`;
  h+=`<div class="an-card-head"><span class="an-h">Credit spend</span>
    <span class="tagpill">on the card</span></div>`;
  if(!slices.length){
    h+=`<div class="an-note">Nothing charged to credit in this window. Credit purchases you log show up here, kept separate from your cash spending.</div>`;
    h+=`</div>`;
    return h;
  }
  h+=`<div class="an-pie-wrap">${anCreditDonut(slices,total)}</div>`;
  h+=`<div class="an-legend">`;
  slices.forEach((s,i)=>{
    const pct=total>0?Math.round(s.amt/total*100):0;
    h+=`<div class="an-leg" style="cursor:default">
      <span class="an-swatch" style="background:${anColor(i)}"></span>
      <span class="an-leg-name">${esc(s.tag)}</span>
      <span class="an-leg-amt">${money0(s.amt)}</span>
      <span class="an-leg-pct">${pct}%</span></div>`;
  });
  h+=`</div>`;
  h+=`<div class="an-note">Money charged to the card this window — a debt you're building, not cash that's left. It hits your bank only when you pay the card. Total credit spend: <b>${money(total)}</b>.</div>`;
  h+=`</div>`;
  return h;
}
// A simplified, non-interactive donut for credit (no slice pinning).
function anCreditDonut(slices,total){
  const R=80,r=48,cx=100,cy=100,C=2*Math.PI*R;
  if(!slices.length||total<=0){
    return `<svg viewBox="0 0 200 200" class="donut"><circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="var(--line)" stroke-width="${R-r}"/>
      <text x="100" y="104" text-anchor="middle" class="donut-mid">no credit</text></svg>`;
  }
  let off=0,arcs='';
  slices.forEach((s,i)=>{
    const len=(s.amt/total)*C;
    arcs+=`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none"
      stroke="${anColor(i)}" stroke-width="${R-r}"
      stroke-dasharray="${len} ${C-len}" stroke-dashoffset="${-off}"
      transform="rotate(-90 ${cx} ${cy})"/>`;
    off+=len;
  });
  return `<svg viewBox="0 0 200 200" class="donut">${arcs}
    <text x="100" y="96" text-anchor="middle" class="donut-mid">${money0(total)}</text>
    <text x="100" y="116" text-anchor="middle" class="donut-sub">on credit</text></svg>`;
}


/* ---------- Credit card / LoC analytics (per-debt) ----------
   For each debt: (a) spending charged to the card in this window, broken down
   by category (credit-method spend[] entries; LoC has no charged-spend concept
   here so it shows payments instead), and (b) a forward balance/interest trend
   projected from the Debt tab's own payoff schedule — labeled a forecast, since
   historical balance isn't stored (drift rule). Calls INTO debt.js's
   debtPayoffSchedule() rather than reimplementing the interest math. */
function anDebtSection(){
  if(!state.debts.length)return '';
  let h='';
  for(const d of state.debts){
    h+=`<div class="an-card">`;
    h+=`<div class="an-card-head"><span class="an-h">${esc(d.name)}${d.isCard?' <span class="tagpill">card</span>':''}</span>
      <span class="an-h" style="font-family:var(--mono);font-size:13px">${money(debtBalance(d))}</span></div>`;

    // (a) A one-line summary. The category breakdown for the card now lives in
    // the top-level "Credit spend" donut (avoids showing the same slices twice);
    // here we keep just this card's total charged, so the section stays focused
    // on THIS card's balance + interest story.
    if(d.isCard){
      const charged=anSpend().filter(x=>x.method==='credit');
      const chargedTot=charged.reduce((a,x)=>a+x.amt,0);
      if(chargedTot>0){
        h+=`<div class="an-note" style="margin:-2px 0 8px">Charged to this card this window · <b>${money(chargedTot)}</b> <span style="opacity:.6">(see the Credit spend chart above for the category breakdown)</span></div>`;
      }else{
        h+=`<div class="an-note">Nothing charged to this card in this window.</div>`;
      }
    }else{
      // LoC: no "charged spend" concept — show payments made against it this window.
      const pays=anPayments().filter(x=>x.debtId===d.id);
      const paysTot=pays.reduce((a,x)=>a+x.amt,0);
      if(pays.length){
        h+=`<div class="an-note" style="margin:-2px 0 8px">Payments made this window · ${money(paysTot)} across ${pays.length}</div>`;
      }else{
        h+=`<div class="an-note">No payments logged against this in this window.</div>`;
      }
    }

    // (b) Forward balance + interest projection (forecast). Needs rate + plan.
    if(d.rate>0 && d.plannedPayment>0 && debtBalance(d)>0){
      const sched=debtPayoffSchedule(d,12); // next ~6 months of pay periods
      h+=anDebtTrend(sched);
      if(sched.payoff){
        const full=debtPayoffSchedule(d,null);
        if(full.payoff){
          const yrs=full.periodsToPayoff/24;
          const yrsLabel=yrs>=1?yrs.toFixed(1)+' yr':Math.round(yrs*12)+' mo';
          h+=`<div class="an-note">At ${money(d.plannedPayment)}/period: paid off in ~${yrsLabel}, ~${money0(full.totalInterest)} total interest. <em style="opacity:.6">Forecast — not tracked history.</em></div>`;
        }
      }else{
        h+=`<div class="an-note" style="color:var(--rose)">At ${money(d.plannedPayment)}/period this balance grows — interest outpaces the payment.</div>`;
      }
    }else if(debtBalance(d)>0){
      h+=`<div class="an-note">Set an interest rate and a planned payment on the Debt tab to see a payoff/interest forecast here.</div>`;
    }

    h+=`</div>`; // /an-card
  }
  return h;
}

// Small twin-bar trend: projected remaining balance (bars) with per-period
// interest cost annotated. Purely a forecast from the payoff schedule.
function anDebtTrend(sched){
  const ps=sched.periods.slice(0,12);
  if(!ps.length)return '';
  const mx=Math.max(...ps.map(p=>p.balanceBefore));
  let h=`<div class="an-note" style="margin:10px 0 6px">Projected balance &amp; interest per pay period <em style="opacity:.6">(forecast)</em></div>`;
  h+=`<div class="an-bars">`;
  for(const p of ps){
    const lab=p.s.toLocaleDateString('en',{month:'short'})+' '+p.s.getDate();
    h+=`<div class="an-bar"><div class="an-bar-track"><i style="height:${mx?Math.max(p.balanceAfter/mx*100,3):0}%"></i></div>
      <div class="an-bar-amt">${money0(p.balanceAfter)}</div>
      <div class="an-bar-lab">${esc(lab)}<br><span style="color:var(--rose)">−${money0(p.interest)}</span></div></div>`;
  }
  h+=`</div>`;
  return h;
}

// Spend-over-time: choose a sensible bucket from the window length.
function anTrend(){
  const r=curAnRange();
  const start=new Date(r.s+'T12:00:00'), end=new Date(r.e+'T12:00:00');
  const days=Math.round((end-start)/86400000)+1;
  const sp=anCashSpend();
  if(!sp.length)return `<div class="an-note">No spending logged in this window.</div>`;
  let buckets=[]; // {label, amt}
  if(days<=31){
    // daily-ish: group by day but only show bars for days with spend, label sparse
    const by={};
    for(const x of sp){by[x.date]=(by[x.date]||0)+x.amt;}
    const keys=Object.keys(by).sort();
    buckets=keys.map(k=>({label:k.slice(5).replace('-','/'),amt:by[k]}));
  }else if(days<=120){
    // by half-month period
    const by={};
    for(const x of sp){const d=new Date(x.date+'T12:00:00');const k=isoOf(d.getFullYear(),d.getMonth(),d.getDate()<=15?1:16);by[k]=(by[k]||0)+x.amt;}
    const keys=Object.keys(by).sort();
    buckets=keys.map(k=>{const d=new Date(k+'T12:00:00');return{label:d.toLocaleDateString('en',{month:'short'})+' '+(d.getDate()<=15?'1st':'16th'),amt:by[k]};});
  }else{
    // by month
    const by={};
    for(const x of sp){const k=x.date.slice(0,7);by[k]=(by[k]||0)+x.amt;}
    const keys=Object.keys(by).sort();
    buckets=keys.map(k=>{const d=new Date(k+'-01T12:00:00');return{label:d.toLocaleDateString('en',{month:'short'}),amt:by[k]};});
  }
  const mx=Math.max(...buckets.map(b=>b.amt));
  let h=`<div class="an-bars">`;
  for(const b of buckets){
    h+=`<div class="an-bar"><div class="an-bar-track"><i style="height:${mx?Math.max(b.amt/mx*100,4):0}%"></i></div>
      <div class="an-bar-amt">${money0(b.amt)}</div>
      <div class="an-bar-lab">${esc(b.label)}</div></div>`;
  }
  h+=`</div>`;
  return h;
}

/* ============================================================
   RENDER
   ============================================================ */
