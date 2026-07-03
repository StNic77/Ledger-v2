/* ============================================================
   Ledger — calendar.js
   ------------------------------------------------------------
   Payday calendar. Computes a rolling 5-year forward window of
   paydays from state.paySchedule, adjusting for weekends and
   state.holidays. Feeds periodBounds() in core.js, which now
   opens a period on each payday instead of the 1st/16th.

   Linked set-aside transfers are NOT paydays and are
   NOT banking-day-adjusted — they're a separate, literal-day
   concept handled entirely in state.setAsides. Nothing here
   touches them.
   ============================================================ */

/* ---------- Statutory holiday computation (seeds state.holidays) ----------
   Real BC/federal bank-closure days. Movable holidays computed by formula;
   fixed ones hardcoded. This is what migrate() uses to seed state.holidays —
   after seeding, state.holidays is the editable source of truth (this
   function is never consulted directly by paydays()/bcHolidays()). */
function easterSunday(year){
  // Anonymous Gregorian algorithm.
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,
    f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,
    i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),
    month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
  return new Date(year,month-1,day);
}
function nthWeekdayOfMonth(year,month,weekday,n){
  // weekday: 0=Sun..6=Sat. month: 0-indexed. n: 1st, 2nd, 3rd...
  const first=new Date(year,month,1);
  const offset=(weekday-first.getDay()+7)%7;
  return new Date(year,month,1+offset+7*(n-1));
}
function lastWeekdayOnOrBefore(year,month,day,weekday){
  const d=new Date(year,month,day);
  const diff=(d.getDay()-weekday+7)%7;
  d.setDate(d.getDate()-diff);
  return d;
}
function computeStatHolidays(year){
  const easter=easterSunday(year);
  const goodFriday=new Date(easter);goodFriday.setDate(easter.getDate()-2);
  const victoriaDay=lastWeekdayOnOrBefore(year,4,24,1); // Monday on/before May 24
  const civicHoliday=nthWeekdayOfMonth(year,7,1,1);     // 1st Monday of August
  const labourDay=nthWeekdayOfMonth(year,8,1,1);        // 1st Monday of September
  const thanksgiving=nthWeekdayOfMonth(year,9,1,2);     // 2nd Monday of October
  const fam=[
    ['New Year\u2019s Day',new Date(year,0,1)],
    ['Family Day',nthWeekdayOfMonth(year,1,1,3)],       // 3rd Monday of February
    ['Good Friday',goodFriday],
    ['Victoria Day',victoriaDay],
    ['Canada Day',new Date(year,6,1)],
    ['BC Day',civicHoliday],
    ['Labour Day',labourDay],
    ['National Day for Truth and Reconciliation',new Date(year,8,30)],
    ['Thanksgiving',thanksgiving],
    ['Remembrance Day',new Date(year,10,11)],
    ['Christmas Day',new Date(year,11,25)],
    ['Boxing Day',new Date(year,11,26)],
  ];
  return fam.map(([name,d])=>({date:isoOf(d.getFullYear(),d.getMonth(),d.getDate()),name}));
}

/* ---------- Reading state.holidays (the editable source of truth) ---------- */
function bcHolidays(year){
  return (state.holidays||[]).filter(h=>h.date.slice(0,4)===String(year));
}
function isWeekend(d){const wd=d.getDay();return wd===0||wd===6;}
function isHoliday(d){
  const iso=isoOf(d.getFullYear(),d.getMonth(),d.getDate());
  return (state.holidays||[]).some(h=>h.date===iso);
}
function isBankingDay(d){return !isWeekend(d)&&!isHoliday(d);}
function lastBankingDayOnOrBefore(y,m,day){
  let d=new Date(y,m,day);
  let guard=0;
  while(!isBankingDay(d)&&guard<40){d.setDate(d.getDate()-1);guard++}
  return d;
}
function lastBankingDayOfMonth(y,m){return lastBankingDayOnOrBefore(y,m,lastDOM(y,m))}

/* ---------- paydays(): pure function, the payday-generation engine ----------
   type:'semimonthly-last-banking-day' — last banking day on/before the 15th,
   and the last banking day of the month, adjusted for weekends + holidays.
   Reads state.holidays (global) for the adjustment; everything else about
   this function is pure given that. */
function noteForAdjustment(naiveDate,computedDate){
  if(naiveDate.getTime()===computedDate.getTime())return null;
  const iso=isoOf(naiveDate.getFullYear(),naiveDate.getMonth(),naiveDate.getDate());
  const hol=(state.holidays||[]).find(h=>h.date===iso);
  const from=naiveDate.toLocaleDateString('en',{month:'short',day:'numeric'});
  if(hol)return `moved off ${from} (${hol.name})`;
  if(isWeekend(naiveDate))return `moved off ${from} (weekend)`;
  return `moved off ${from}`;
}
function paydays(scheduleDef,startDate,years){
  const out=[];
  const startY=startDate.getFullYear(),startM=startDate.getMonth();
  const type=scheduleDef&&scheduleDef.type||'semimonthly-last-banking-day';
  for(let i=0;i<years*12;i++){
    const y=startY+Math.floor((startM+i)/12),m=(startM+i)%12;
    if(type==='semimonthly-last-banking-day'){
      const pairs=[[15,lastBankingDayOnOrBefore(y,m,15)],[lastDOM(y,m),lastBankingDayOfMonth(y,m)]];
      for(const[naiveDay,computed]of pairs){
        const naiveDate=new Date(y,m,naiveDay);
        const note=noteForAdjustment(naiveDate,computed);
        const iso=isoOf(computed.getFullYear(),computed.getMonth(),computed.getDate());
        out.push({date:iso,computedDate:iso,needsConfirm:!!note,confirmed:false,note});
      }
    }
    // (no other schedule types built yet — see BUILD-SPEC-v2.md §3, out of scope)
  }
  return out;
}

/* regeneratePaydays(state): regenerates the paydays window, preserving any
   existing confirmed/note overrides for paydays that still exist in the new
   computation (matched by computedDate — the raw algorithm output, which is
   stable across regenerations unless the holiday list itself changed).
   Never silently discards a user's manual correction (an edited `date` that
   diverges from `computedDate`) on regenerate.

   NOTE on window range — deviates from BUILD-SPEC-v2.md's literal "5-year
   forward window from today": a forward-only window breaks anything that
   touches PAST dates once "today" advances past the window's start — prevP
   navigation on the Period tab, CSV imports of historical transactions, and
   Analytics' past-month ranges would all fall outside state.paydays and
   collapse into periodBounds()'s single-period fallback (clamped to the
   earliest generated payday), which is wrong. Per BUILD-SPEC-v2.md's own
   precedence rule ("the real code's behavior is truth"), this generates
   2 years back + 5 years forward (7-year window) instead, so historical
   data and forward planning both stay correctly bounded. Flagging this
   explicitly rather than silently diverging. */
function regeneratePaydays(st){
  const sched=st.paySchedule||{type:'semimonthly-last-banking-day'};
  const today=new Date();
  const start=new Date(today.getFullYear()-2,today.getMonth(),1);
  const fresh=paydays(sched,start,7);
  const oldByComputed={};
  for(const p of(st.paydays||[]))oldByComputed[p.computedDate]=p;
  for(const np of fresh){
    const old=oldByComputed[np.computedDate];
    if(old){
      np.confirmed=old.confirmed;
      if(old.date!==old.computedDate)np.date=old.date; // keep a manual date override
      if(old.note&&!np.note)np.note=old.note;
    }
  }
  st.paydays=fresh;
}

/* ---------- Small review UI, rendered inline in the Sync tab ----------
   Lists paydays needing confirmation (weekend/holiday adjusted) and the
   editable holiday list. Wired from app.js's delegated click handler via
   data-confirmpayday / data-editpayday / data-addholiday / data-delholiday /
   data-regenpaydays. */
function paydayCalendarHTML(){
  const upcoming=(state.paydays||[]).filter(p=>p.date>=todayISO()).slice(0,12);
  const needsConfirm=upcoming.filter(p=>p.needsConfirm&&!p.confirmed);
  let h=`<div class="section-label" style="margin-top:18px">Payday calendar</div>`;
  if(needsConfirm.length){
    h+=`<div class="hint">${needsConfirm.length} upcoming payday${needsConfirm.length!==1?'s':''} shifted for a weekend/holiday — please confirm.</div>`;
    for(const p of needsConfirm){
      h+=`<div class="card tappable" data-editpayday="${p.computedDate}"><div class="top">
        <div class="name">${p.date} <span class="tagpill">needs confirm</span></div></div>
        <div class="meta-line">${esc(p.note||'')}</div></div>
        <button class="btn-ghost" data-confirmpayday="${p.computedDate}" style="margin-top:4px">Looks right \u2014 confirm</button>`;
    }
  } else {
    h+=`<div class="hint">All upcoming paydays confirmed.</div>`;
  }
  h+=`<div class="hint" style="margin-top:10px">Next few: ${upcoming.slice(0,4).map(p=>p.date).join(', ')||'\u2014'}</div>`;
  h+=`<button class="btn-ghost" id="regenPaydaysBtn" style="margin-top:8px">Regenerate payday calendar</button>`;

  h+=`<div class="section-label" style="margin-top:18px">Holidays <span class="sub">used to adjust paydays</span></div>`;
  const hols=(state.holidays||[]).filter(x=>x.date>=todayISO()).sort((a,b)=>a.date<b.date?-1:1).slice(0,14);
  for(const hd of hols){
    h+=`<div class="card tappable" style="cursor:default"><div class="top">
      <div class="name">${esc(hd.name)}</div><div class="figs" style="font-size:13px">${hd.date}</div></div></div>
      <button class="x" data-delholiday="${hd.date}" style="float:right;margin-top:-38px">\u00d7</button>`;
  }
  h+=`<button class="btn-ghost" id="addHolidayBtn" style="margin-top:8px">+ Add holiday</button>`;
  return h;
}

/* Payday/holiday editing actions — called from app.js's delegated handler. */
async function confirmPayday(computedDate){
  const p=(state.paydays||[]).find(x=>x.computedDate===computedDate);
  if(p){p.confirmed=true;await save();toast('Confirmed');}
}
async function editPaydayDate(computedDate){
  const p=(state.paydays||[]).find(x=>x.computedDate===computedDate);
  if(!p)return;
  const v=prompt(`Correct date for this payday (currently ${p.date}). ${p.note||''}`,p.date);
  if(v===null||v.trim()==='')return;
  p.date=v.trim();p.confirmed=true;
  await save();toast('Payday updated');
}
async function addHoliday(){
  const name=prompt('Holiday name?','');
  if(name===null||name.trim()==='')return;
  const date=prompt('Date (YYYY-MM-DD)?','');
  if(date===null||!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())){toast('Not added \u2014 needs YYYY-MM-DD');return;}
  state.holidays=state.holidays||[];
  state.holidays.push({date:date.trim(),name:name.trim()});
  regeneratePaydays(state);
  await save();toast('Holiday added');
}
async function delHoliday(dateISO){
  if(!confirm('Remove this holiday? Paydays will be regenerated.'))return;
  state.holidays=(state.holidays||[]).filter(h=>h.date!==dateISO);
  regeneratePaydays(state);
  await save();toast('Holiday removed');
}
async function regenPaydaysNow(){
  regeneratePaydays(state);
  await save();toast('Payday calendar regenerated');
}
