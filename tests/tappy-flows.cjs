// Run: node tests/tappy-flows.cjs (requires Playwright in the runtime).
// All API responses are fixtures. This suite never touches live financial data.
const {chromium,webkit}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const mock=String.raw`
window.fixture={connections:[],inserts:[],reads:[],statuses:[],fail:false,delay:0,session:true,rows:[
{id:'1',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-20',description:'Cà phê',expense:50000,income:0,source:'app'},
{id:'2',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-21',description:'Tennis',expense:250000,income:0,source:'app'},
{id:'3',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-21',description:'Lương',expense:0,income:24000000,source:'app'},
{id:'4',user_id:'fixture',year:2026,month:9,txn_date:'2026-09-20',description:'Ăn trưa',expense:70000,income:0,source:'app'}]};
const fixtureUser={id:'fixture',user_metadata:{happy_money_categories:{}}};
window.supabase={createClient:()=>({auth:{
 getSession:async()=>({data:{session:fixture.session?{user:fixtureUser}:null}}),
 updateUser:async({data})=>{Object.assign(fixtureUser.user_metadata,data);return {data:{user:fixtureUser}}},
 signInWithPassword:async()=>({data:{user:fixtureUser,session:{user:fixtureUser}}}),
 signOut:async()=>({error:null})
},async rpc(name,p){
 if(fixture.failBalance)return {data:null,error:{message:'Fixture balance failure'}};
 let row=fixture.statuses.find(s=>s.year===p.p_year&&s.month===p.p_month);
 if(name==='initialize_balance_checkpoint'){
  const expected=row?{bank_balance:Number(row.bank_balance||0),savings_balance:Number(row.savings_balance||0),bank_balance_date:row.bank_balance_date||null,savings_balance_date:row.savings_balance_date||null,balance_checkpoint:row.balance_checkpoint||null}:null;
  const match=JSON.stringify(expected)===JSON.stringify(p.p_expected);if(match)row.balance_checkpoint=structuredClone(p.p_checkpoint);return {data:match,error:null};
 }
 if(name==='reconcile_month_balance'){
  if(!row){row={id:'status-'+p.p_year+'-'+p.p_month,user_id:'fixture',year:p.p_year,month:p.p_month,bank_balance:0,savings_balance:0,start_balance:0};fixture.statuses.push(row)}
  row[p.p_kind]=p.p_amount;if(p.p_kind!=='start_balance')row[p.p_kind+'_date']=p.p_date;
  const key={bank_balance:'bank',savings_balance:'savings',start_balance:'start'}[p.p_kind];if(key)row.balance_checkpoint={...(row.balance_checkpoint||{}),[key]:{date:p.p_date,amount:p.p_amount,basis:p.p_basis}};return {data:null,error:null};
 }
 return {data:null,error:{message:'Unknown fixture RPC'}};
},from(table){
 const state={table,filters:[],start:0,end:Infinity,op:'select',one:false};
 const query={select(){return query},eq(k,v){state.filters.push(r=>r[k]===v);return query},gte(k,v){state.filters.push(r=>r[k]>=v);return query},lt(k,v){state.filters.push(r=>r[k]<v);return query},order(){return query},range(a,b){state.start=a;state.end=b;return query},maybeSingle(){state.one=true;return query},single(){state.one=true;return query},
 upsert(payload){state.op='upsert';state.payload=payload;return query},delete(){state.op='delete';return query},insert(payload){state.op='insert';state.payload=payload;return query},update(payload){state.op='update';state.payload=payload;return query},
 then(resolve,reject){return (async()=>{
 if(table==='shortcut_connections'&&state.op==='upsert'){if(fixture.fail)return {error:{message:'Fixture network error'}};fixture.connections=[structuredClone(state.payload)];return {data:null,error:null}}
 if(table==='shortcut_connections'&&state.op==='delete'){fixture.connections=fixture.connections.filter(row=>!state.filters.every(fn=>fn(row)));return {data:null,error:null}}
 if(state.op==='insert'){
  fixture.inserts.push(state.payload);await new Promise(r=>setTimeout(r,fixture.delay));
  if(fixture.fail)return {data:null,error:{message:'Fixture network error'}};
  const row={created_at:new Date().toISOString(),...state.payload,id:String(100+fixture.inserts.length)};fixture.rows.push(row);return {data:row,error:null};
 }
 if(state.op==='update'){if(fixture.fail)return {data:null,error:{message:'Fixture update error'}};const matched=(table==='shortcut_connections'?fixture.connections:fixture.rows).filter(row=>state.filters.every(fn=>fn(row)));matched.forEach(row=>Object.assign(row,state.payload));return {data:state.one?(matched[0]||null):matched,error:null}}
 if(fixture.failRead&&table==='transactions')return {data:null,error:{message:'Fixture read error'}};
 fixture.reads.push({table,start:state.start,end:state.end});
 let rows=table==='transactions'?fixture.rows:table==='monthly_status'?fixture.statuses:table==='shortcut_connections'?fixture.connections:[];rows=rows.filter(r=>state.filters.every(fn=>fn(r))).slice(state.start,state.end===Infinity?undefined:state.end+1);
 return {data:state.one?(rows[0]||null):rows,error:null};
 })().then(resolve,reject)}
 };return query;
}})};
`;
async function boot(browser,{width=390,height=844,date='2026-10-28T10:00:00+07:00',session=true,url='https://happy.test/'}={}){
 const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,timezoneId:'Asia/Ho_Chi_Minh',acceptDownloads:true});
 await page.clock.setFixedTime(new Date(date));
 // WebKit exposes Touch but forbids constructing it. Use equivalent synthetic
 // event objects for gesture-handler tests; real touch input remains browser-owned.
 await page.addInitScript(()=>{
  try{new Touch({identifier:0,target:document})}catch{
   window.Touch=class Touch{constructor(init){Object.assign(this,init)}};
   window.TouchEvent=class TouchEvent extends Event{
    constructor(type,init={}){super(type,init);for(const name of ['touches','changedTouches','targetTouches'])Object.defineProperty(this,name,{value:init[name]||[]})}
   };
  }
 });

 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
 await page.route('**/*',async route=>{
  if(route.request().url().includes('cdn.jsdelivr.net'))return route.fulfill({contentType:'text/javascript',body:mock.replace('session:true','session:'+session)});
  const scriptName=new URL(route.request().url()).pathname.slice(1);if(['balance-engine.js','annual-stats.js','i18n.js'].includes(scriptName))return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(require('node:path').join(__dirname,'../'+scriptName),'utf8')});
  if(route.request().url().startsWith('https://happy.test/'))return route.fulfill({contentType:'text/html',body:html});
  await route.abort();
 });
 await page.goto(url);await page.locator(session?'#app':'#auth').waitFor({state:'visible'});
 return {page,errors};
}
(async()=>{
 for(const engine of [chromium,webkit]){
  let browser;try{browser=await engine.launch({headless:true,...(engine===chromium&&process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}: {})})}catch(e){if(engine===webkit&&!process.env.REQUIRE_WEBKIT){console.log('WebKit unavailable:',e.message.split('\n')[0]);continue}throw e}
  {
   const {page,errors}=await boot(browser);
   await page.locator('#statsTab').click();
   const monthTab=page.locator('#overviewMonthTab');
   const monthMenu=page.locator('#overviewMonthMenu');
   const yearTab=page.locator('[data-overview-mode="year"]');
   const [monthBox,yearBox]=await Promise.all([monthTab.boundingBox(),yearTab.boundingBox()]);
   assert.ok(Math.abs(monthBox.y-yearBox.y)<1);
   assert.equal(await monthTab.getAttribute('data-period'),'2026-10');
   await monthTab.tap();
   assert.equal(await monthMenu.isVisible(),false);
   await monthTab.hover();
   await page.mouse.down();
   await page.mouse.move(monthBox.x-5,monthBox.y+10);
   await page.waitForTimeout(550);
   await page.mouse.up();
   assert.equal(await monthMenu.isVisible(),false);
   await monthTab.hover();
   await page.mouse.down();
   await monthMenu.waitFor({state:'visible'});
   await page.mouse.up();
   assert.equal(await monthTab.getAttribute('aria-expanded'),'true');
   assert.match(await monthMenu.locator('button').first().innerText(),/10 · 2026/);
   assert.match(await monthMenu.locator('button').last().innerText(),/1 · 2025/);
   await monthMenu.getByRole('button',{name:'Tháng 9 · 2026',exact:true}).tap();
   assert.equal(await monthMenu.isVisible(),false);
   const septemberCategory=page.locator('#categoryChart [data-chart-category]');
   await septemberCategory.waitFor({state:'visible'});
   assert.match(await septemberCategory.innerText(),/70\.000/);
   await septemberCategory.click();
   assert.match(await page.locator('#categoryResult .categoryTxName').innerText(),/Ăn trưa/);
   await page.locator('#categoryBack').click();
   await yearTab.tap();
   await page.locator('.annualBar').first().waitFor({state:'visible'});
   await monthTab.tap();
   assert.equal(await monthTab.getAttribute('aria-pressed'),'true');
   assert.equal(await monthTab.getAttribute('data-period'),'2026-09');
   assert.equal(await monthMenu.isVisible(),false);
   await monthTab.press('ArrowDown');
   assert.equal(await monthMenu.isVisible(),true);
   await monthMenu.locator('.active').press('Escape');
   assert.equal(await monthMenu.isVisible(),false);
   assert.equal(await monthTab.evaluate(el=>el===document.activeElement),true);
   const touchPoint={x:monthBox.x+monthBox.width/2,y:monthBox.y+monthBox.height/2};
   if(engine===chromium){
    const session=await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touchPoint]});
    await monthMenu.waitFor({state:'visible'});
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await monthMenu.isVisible(),true);
    await page.locator('#overviewMonthMenu .active').tap();
    assert.equal(await monthMenu.isVisible(),false);
   }
   await page.locator('#historyTab').click();
   assert.match(await page.locator('#periodLabel').innerText(),/10 · 2026/);
   assert.deepEqual(errors,[]);
   await page.close();
   console.log('Statistics month picker: PASS');
  }
  const {page,errors}=await boot(browser);
  await page.locator('#addBtn').click();assert.equal(await page.locator('#amount').evaluate(e=>e===document.activeElement),false);
  assert.equal(await page.locator('#saveTx').isVisible(),true);assert.equal(await page.locator('#saveTx').isEnabled(),false);
  for(const key of ['5','0','0','0','0'])await page.locator(`#keypad [data-key="${key}"]`).click();await page.locator('#keypad [data-key="backspace"]').click();await page.locator('#keypad [data-key="0"]').click();assert.equal(await page.locator('#amount').inputValue(),'50.000');
  await page.locator('#quickExpense [data-category="Ăn uống"]').click();await page.locator('#yesterdayBtn').click();
  assert.equal(await page.locator('#date').inputValue(),'2026-10-27');assert.equal(await page.locator('#yesterdayBtn').getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>fixture.delay=200);
  await page.evaluate(()=>{document.getElementById('saveTx').click();document.getElementById('saveTx').click()});
  await page.locator('#addOverlay').waitFor({state:'hidden'});
  const inserts=await page.evaluate(()=>fixture.inserts);assert.equal(inserts.length,1);assert.equal(inserts[0].description,'Ăn uống');assert.equal(inserts[0].expense,50000);assert.equal(inserts[0].income,0);assert.equal(inserts[0].payment_method,'bank');
  await page.locator('.tx').first().press('Enter');await page.locator('#editTxOverlay').waitFor({state:'visible'});await page.locator('#closeEditTx').click();
  await page.locator('#statsTab').click();assert.equal(await page.locator('#statsTab').getAttribute('aria-current'),'page');await page.locator('[data-chart-category="Tennis"]').click();assert.equal(await page.locator('#categoryPageTitle').innerText(),'Tennis');assert.match(await page.locator('.categoryResultAmount').innerText(),/250\.000/);assert.equal(await page.locator('#categoryOverlay').isVisible(),true);await page.locator('#categoryBack').click();assert.equal(await page.locator('#categoryOverlay').isVisible(),false);
  assert.match(await page.locator('#overviewStats').innerText(),/Dự tính cuối tháng/);
  await page.locator('#historyTab').click();await page.locator('#summaryOverlay').waitFor({state:'hidden'});await page.locator('#addBtn').click();assert.equal(await page.locator('#addBtn').getAttribute('aria-current'),'page');await page.locator('#incomeType').click();assert.equal(await page.locator('#quickExpense').isVisible(),false);assert.equal(await page.locator('#quickIncome').isVisible(),true);
  await page.locator('#quickIncome [data-name="Lương"]').click();await page.locator('#amount').fill('24000000');await page.locator('#saveTx').click();await page.locator('#addOverlay').waitFor({state:'hidden'});
  const income=await page.evaluate(()=>fixture.inserts.at(-1));assert.equal(income.income,24000000);assert.equal(income.expense,0);assert.equal(income.payment_method,null);
  // Deposit aliases update the savings card without counting as monthly spending.
  await page.locator('#addBtn').click();await page.locator('#desc').fill('Bỏ vào tiết kiệm');
  assert.equal(await page.locator('#category').inputValue(),'Gửi tiết kiệm');
  await page.locator('#amount').fill('500000');await page.locator('#saveTx').click();await page.locator('#addOverlay').waitFor({state:'hidden'});
  const deposit=await page.evaluate(()=>fixture.inserts.at(-1));assert.equal(deposit.category_name,'Gửi tiết kiệm');assert.equal(deposit.expense,500000);assert.equal(deposit.payment_method,'bank');
  assert.match(await page.locator('#savingsBalance').innerText(),/500\.000/);
  assert.match(await page.locator('#historyTotal').innerText(),/350\.000/);
  // Failure retains entered data and makes retry possible.
  await page.locator('#addBtn').click();await page.locator('#amount').fill('100000');await page.locator('#quickExpense [data-category="Dịch vụ số"]').click();await page.evaluate(()=>fixture.fail=true);await page.locator('#saveTx').click();await page.waitForFunction(()=>document.getElementById('entryError').textContent.includes('Fixture network error'));
  assert.equal(await page.locator('#amount').inputValue(),'100.000');assert.equal(await page.locator('#saveTx').isEnabled(),true);await page.locator('#historyTab').click();
  // Export >500 entries and exclude another month plus tombstones.
  await page.evaluate(()=>{fixture.rows=Array.from({length:650},(_,i)=>({id:'csv-'+i,user_id:'fixture',year:2026,month:10,txn_date:'2026-10-01',description:i===0?'=HYPERLINK("bad")':'Fixture '+i,income:0,expense:1,source:'app'}));fixture.rows.push({id:'other',user_id:'fixture',year:2026,month:9,txn_date:'2026-09-01',description:'OUTSIDE',expense:1,source:'app'},{id:'deleted',user_id:'fixture',year:2026,month:10,description:'',expense:0,income:0,source:'app_edited'})});
  await page.locator('#statsTab').click();await page.locator('#summaryOverlay .settingsOpen').click();await page.locator('#exportRange').selectOption('selected');
  const downloadPromise=page.waitForEvent('download');await page.locator('#exportBtn').click();const download=await downloadPromise;const stream=await download.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);const csv=Buffer.concat(chunks).toString('utf8');
  assert.equal(csv.trim().split('\r\n').length,651);assert.equal(csv.includes('OUTSIDE'),false);assert.equal(csv.includes("\"'=HYPERLINK"),true);
  assert.match(download.suggestedFilename(),/2026-10/);assert.deepEqual(errors,[]);
  await page.close();
  // Deep links work with existing sessions and after login. Date rollover uses local calendar.
  for(const session of [true,false]){
   const {page:p,errors:e}=await boot(browser,{date:'2026-03-01T00:30:00+07:00',session,url:'https://happy.test/?action=add'});
   if(!session){await p.locator('#email').fill('fixture@example.test');await p.locator('#password').fill('fixture-password');await p.locator('#loginBtn').click()}
   await p.locator('#addOverlay').waitFor({state:'visible'});await p.locator('#yesterdayBtn').click();assert.equal(await p.locator('#date').inputValue(),'2026-02-28');assert.equal(new URL(p.url()).searchParams.has('action'),false);assert.deepEqual(e,[]);await p.close();
  }
  // Keypad respects the caret/selection instead of always modifying the last digit.
  {
   const {page:p}=await boot(browser);await p.locator('#addBtn').click();await p.locator('#amount').fill('12345');
   await p.locator('#amount').evaluate(e=>{e.focus();e.setSelectionRange(2,2)});await p.locator('#keypad [data-key="9"]').click();assert.equal(await p.locator('#amount').inputValue(),'129.345');
   await p.locator('#amount').evaluate(e=>e.setSelectionRange(0,3));await p.locator('#keypad [data-key="7"]').click();assert.equal(await p.locator('#amount').inputValue(),'7.345');
   await p.locator('#amount').evaluate(e=>e.setSelectionRange(2,2));await p.locator('#keypad [data-key="backspace"]').click();assert.equal(await p.locator('#amount').inputValue(),'345');
   await p.locator('#amount').evaluate(e=>e.setSelectionRange(0,0));await p.locator('#keypad [data-key="backspace"]').click();assert.equal(await p.locator('#amount').inputValue(),'345');
   await p.locator('#amount').evaluate(e=>{e.value='12345';e.setSelectionRange(2,2);e.dispatchEvent(new Event('input'))});assert.equal(await p.locator('#amount').inputValue(),'12.345');assert.equal(await p.locator('#amount').evaluate(e=>e.selectionStart),2);
   // Native horizontal swipes must not trigger the panel's pull-to-close gesture.
   await p.locator('#quickExpense').evaluate(e=>{e.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[new Touch({identifier:1,target:e,clientX:280,clientY:250})]}));e.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target:e,clientX:50,clientY:275})]}));e.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[]}))});
   assert.equal(await p.locator('#addOverlay .formPanel').evaluate(e=>e.style.transform),'');
   const edgeResult=await p.locator('#addOverlay').evaluate(el=>{const send=(type,x,y)=>{const e=new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'||type==='touchcancel'?[]:[new Touch({identifier:1,target:el,clientX:x,clientY:y})]});el.dispatchEvent(e);return e.defaultPrevented};const start=send('touchstart',innerWidth-2,350),move=send('touchmove',innerWidth-160,355);send('touchend',0,0);return {start,move}});assert.deepEqual(edgeResult,{start:true,move:true});assert.equal(await p.locator('#addOverlay').isVisible(),true);assert.equal(await p.locator('#addOverlay .formPanel').evaluate(el=>el.style.transform),'');assert.equal(await p.locator('#amount').inputValue(),'12.345');

   const chip=await p.locator('#quickExpense button').first().boundingBox();assert.ok(chip.height>=44);
   if(engine===chromium){const cdp=await p.context().newCDPSession(p);const box=await p.locator('#quickExpense').boundingBox();const y=box.y+box.height/2;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:300,y}]});for(const x of [260,210,160,110,60])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForFunction(()=>document.getElementById('quickExpense').scrollLeft>30);assert.equal(await p.locator('#addOverlay').isVisible(),true)}
   await p.locator('#historyTab').click();await p.locator('#app .settingsOpen').click();await p.locator('#themeManual').click();await p.locator('#settingsBack').click();await p.locator('#addBtn').click();assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');
   await p.screenshot({path:'/tmp/happy-light-entry.png'});await p.locator('#statsTab').click();await p.waitForFunction(()=>document.querySelector('.comparisonTable'));assert.equal(await p.locator('.comparisonTable').isVisible(),true);assert.match(await p.locator('#overviewDetails').innerText(),/cùng kỳ/);await p.screenshot({path:'/tmp/happy-light-stats.png'});
   // Capture the requested detail area in both themes and phone widths for visual review.
   for(const theme of ['dark','light'])for(const width of [320,390]){
    await p.setViewportSize({width,height:844});await p.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    await p.locator('#overviewDetails').evaluate(el=>{const panel=el.closest('.summaryPanel');panel.scrollTop+=el.getBoundingClientRect().top-panel.getBoundingClientRect().top-16});await p.screenshot({path:`/tmp/happy-stats-details-${theme}-${width}.png`});
    await p.locator('#topSpending').evaluate(el=>{const panel=el.closest('.summaryPanel');panel.scrollTop+=el.getBoundingClientRect().top-panel.getBoundingClientRect().top-16});await p.screenshot({path:`/tmp/happy-stats-top-${theme}-${width}.png`});
   }
   await p.setViewportSize({width:390,height:844});await p.evaluate(()=>document.documentElement.dataset.theme='light');

   await p.reload();await p.locator('#app').waitFor({state:'visible'});assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');assert.equal(await p.locator('meta[name="theme-color"]').getAttribute('content'),'#f7f7f3');await p.locator('#app .settingsOpen').click();await p.locator('#themeManual').click();assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');await p.close();
  }
  // Revised capture: dedicated dates, pay-later toggle, note keyboard mode, haptics and category pages.
  {
   const {page:p,errors:e}=await boot(browser);
   assert.match(await p.locator('#historyTotal').innerText(),/300\.000/);
   await p.locator('#addBtn').click();assert.equal(await p.locator('#closeAdd').isVisible(),false);assert.equal(await p.getByText('Ghi giao dịch',{exact:true}).isVisible(),false);
   assert.equal(await p.locator('#todayBtn').isVisible(),true);assert.equal(await p.locator('#yesterdayBtn').isVisible(),true);assert.equal(await p.locator('#datePickText').innerText(),'Chọn ngày');assert.equal(await p.locator('#amount').evaluate(e=>getComputedStyle(e).caretColor),'rgba(0, 0, 0, 0)');
   assert.ok(await p.locator('#keypad [data-key="1"]').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=28);
   await p.evaluate(()=>{window.vibrationCalls=[];Object.defineProperty(navigator,'vibrate',{configurable:true,value:n=>{vibrationCalls.push(n);return true}})});
   await p.locator('#keypad [data-key="5"]').click();await p.locator('#keypad [data-key="000"]').click();assert.equal(await p.evaluate(()=>vibrationCalls.length),2);
   await p.evaluate(()=>{Object.defineProperty(navigator,'vibrate',{configurable:true,value:undefined});Object.defineProperty(document.getElementById('hapticSwitch'),'switch',{configurable:true,value:true})});
   const before=await p.locator('#hapticSwitch').isChecked();await p.locator('#keypad [data-key="0"]').click();assert.equal(await p.locator('#hapticSwitch').isChecked(),!before);
   await p.locator('#quickExpense [data-category="Ăn uống"]').click();await p.locator('#payLaterToggle').click();assert.equal(await p.locator('#payLaterToggle').getAttribute('aria-pressed'),'true');
   await p.locator('#desc').focus();await p.locator('#desc').fill('Cà phê ghi chú dài kiểm tra bố cục');assert.equal(await p.locator('#keypad').isVisible(),false);assert.ok(await p.locator('#desc').evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=16);
   await p.setViewportSize({width:390,height:430});await p.locator('#saveTx').scrollIntoViewIfNeeded();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await p.locator('#addOverlay .formPanel').evaluate(e=>e.scrollWidth<=e.clientWidth),true);await p.screenshot({path:'/tmp/happy-note-keyboard.png'});
   await p.locator('#amount').focus();await p.setViewportSize({width:390,height:844});await p.locator('#keypad').waitFor({state:'visible'});assert.equal(await p.locator('#desc').inputValue(),'Cà phê ghi chú dài kiểm tra bố cục');
   await p.locator('#desc').focus();await p.locator('#saveTx').click();await p.locator('#addOverlay').waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>fixture.inserts.at(-1).payment_method),'pay_later');assert.equal(await p.evaluate(()=>fixture.inserts.at(-1).description),'Cà phê ghi chú dài kiểm tra bố cục');
   await p.locator('#statsTab').click();assert.equal(await p.locator('#categoryToggle').count(),0);await p.locator('[data-chart-category="Tennis"]').click();await p.locator('#categoryOverlay').waitFor({state:'visible'});await p.screenshot({path:'/tmp/happy-category-page.png'});
   await p.locator('#categoryResult [data-category-tx-id]').first().click();await p.locator('#editTxOverlay').waitFor({state:'visible'});assert.ok(await p.locator('#editTxOverlay').evaluate(e=>Number(getComputedStyle(e).zIndex))>await p.locator('#categoryOverlay').evaluate(e=>Number(getComputedStyle(e).zIndex)));await p.locator('#closeEditTx').click();await p.locator('#categoryBack').click();assert.equal(await p.locator('.comparisonTable').isVisible(),true);assert.deepEqual(e,[]);await p.close();
  }
  // Screenshot alignment: settings consolidation, inline notes, edge navigation and total placement.
  {
   const {page:p,errors:e}=await boot(browser);
   assert.equal(await p.locator('#refreshBtn').isVisible(),false);assert.equal(await p.locator('#app .themeToggle').count(),0);
   assert.equal(await p.evaluate(()=>Boolean(document.getElementById('list').compareDocumentPosition(document.querySelector('.historySummary'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
   await p.locator('#app .settingsOpen').click();await p.locator('#settingsOverlay').waitFor({state:'visible'});assert.equal(await p.locator('#exportBtn').isVisible(),true);assert.equal(await p.locator('#enablePasskeyBtn').isVisible(),true);assert.equal(await p.locator('#privacyBtn').isVisible(),true);assert.equal(await p.locator('#themeManual').isVisible(),true);await p.screenshot({path:'/tmp/happy-settings.png'});await p.locator('#settingsBack').click();
   await p.locator('#addBtn').click();await p.locator('#amount').fill('100000');await p.locator('#quickExpense [data-category="Ăn uống"]').click();await p.locator('#desc').fill('Gửi Ba');assert.equal(await p.locator('#keypad').isVisible(),false);assert.equal(await p.locator('#amount').isVisible(),true);assert.equal(await p.locator('#quickExpense').isVisible(),true);assert.equal(await p.locator('#todayBtn').isVisible(),true);assert.equal(await p.locator('#desc').evaluate(e=>getComputedStyle(e).borderRadius),'0px');assert.equal(await p.locator('#desc').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');await p.setViewportSize({width:390,height:430});await p.screenshot({path:'/tmp/happy-inline-note.png'});await p.locator('#amount').focus();await p.setViewportSize({width:390,height:844});await p.locator('#statsTab').click();
   await p.waitForFunction(()=>document.querySelector('.comparisonTable'));assert.equal(await p.locator('#closeSummary').isVisible(),false);assert.equal(await p.locator('#summaryOverlay #exportBtn').count(),0);assert.ok(await p.locator('.paceSummary').evaluate(e=>e.getBoundingClientRect().height)<70);await p.locator('#summaryOverlay .settingsOpen').click();await p.locator('#settingsBack').click();
   await p.locator('[data-chart-category="Tennis"]').click();assert.equal(await p.locator('#categoryPageTitle').innerText(),'Tennis');assert.equal((await p.locator('#categoryResult').innerText()).includes('so sánh'),false);assert.equal(await p.locator('#bottom').isVisible(),false);
   const gesture=async(startX,dx,dy)=>p.locator('.categoryPanel').evaluate((target,{startX,dx,dy})=>{target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[new Touch({identifier:1,target,clientX:startX,clientY:300})]}));target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target,clientX:startX+dx,clientY:300+dy})]}));target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[]}))},{startX,dx,dy});
   await gesture(100,140,2);assert.equal(await p.locator('#categoryOverlay').isVisible(),true);await gesture(6,15,110);assert.equal(await p.locator('#categoryOverlay').isVisible(),true);await gesture(6,140,8);await p.locator('#categoryOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>!history.state?.hmCategory);assert.equal(await p.locator('#summaryOverlay').isVisible(),true);
   await p.locator('[data-chart-category="Tennis"]').click();await p.goBack();await p.locator('#categoryOverlay').waitFor({state:'hidden'});assert.equal(await p.locator('#summaryOverlay').isVisible(),true);await p.goForward();await p.locator('#categoryOverlay').waitFor({state:'visible'});assert.equal(await p.locator('#categoryPageTitle').innerText(),'Tennis');assert.deepEqual(e,[]);await p.close();
  }
  // Category preferences: add, emoji, ordering, persistence, and use in real edit payloads.
  {
   const {page:p,errors:e}=await boot(browser);
   assert.equal(await p.locator('#historyTab span').innerText(),'Chi tiêu');assert.match(await p.locator('.tx[data-tx-id="2"] .txAmt').innerText(),/^₫ /);assert.equal((await p.locator('.tx[data-tx-id="2"] .txAmt').innerText()).startsWith('-'),false);
   await p.locator('#app .settingsOpen').click();await p.locator('#catalogList .catalogRow').first().waitFor({state:'visible'});const initial=await p.locator('#catalogList .catalogName').allTextContents();assert.equal(initial.length,11);
   await p.locator('#addCategoryBtn').click();assert.equal(await p.locator('#saveCatalogCategory').isEnabled(),false);await p.locator('#newCategoryName').fill('Cà phê');await p.locator('#categoryEmojiButton').fill('☕');await p.locator('#categoryColorChoices [data-color="#48c6bc"]').click();await p.screenshot({path:'/tmp/happy-add-category.png'});await p.locator('#saveCatalogCategory').click();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');
   let record=await p.evaluate(()=>JSON.parse(localStorage.getItem('happy_money_category_catalog_fixture')));const custom=record.items.find(x=>x.name==='Cà phê');assert.ok(custom?.id);assert.equal(record.items.length,12);
   await p.locator(`[data-edit-id="${custom.id}"]`).click();for(const emoji of ['👨‍👩‍👧‍👦','👩🏽‍💻','🇻🇳','1️⃣','🦦']){await p.locator('#categoryEmojiButton').fill(emoji);assert.equal(await p.locator('#newCategoryEmoji').inputValue(),emoji);assert.equal(await p.locator('#saveCatalogCategory').isEnabled(),true)}await p.locator('#categoryEmojiButton').fill('🦦🌈');assert.equal(await p.locator('#categoryEmojiButton').inputValue(),'🌈');await p.locator('#categoryEmojiButton').focus();assert.equal(await p.locator('#categoryEmojiButton').evaluate(el=>el.selectionEnd-el.selectionStart),0);await p.screenshot({path:'/tmp/happy-edit-category.png'});await p.locator('#saveCatalogCategory').click();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');
   await p.locator(`[data-drag-id="${custom.id}"]`).press('ArrowUp');await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');record=await p.evaluate(()=>JSON.parse(localStorage.getItem('happy_money_category_catalog_fixture')));assert.equal(record.items.at(-2).name,'Cà phê');assert.equal(record.items.at(-2).emoji,'🌈');
   await p.locator('.settingsPanel').evaluate(el=>el.scrollTop=0);const firstName=record.items[0].name;const handle=await p.locator('[data-drag-id="default-0"]').boundingBox(),third=await p.locator('#catalogList .catalogRow').nth(2).boundingBox();await p.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await p.mouse.down();await p.mouse.move(handle.x+handle.width/2,third.y+third.height-3,{steps:6});await p.mouse.up();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');record=await p.evaluate(()=>JSON.parse(localStorage.getItem('happy_money_category_catalog_fixture')));assert.equal(record.items[2].name,firstName);
   const order=record.items.map(x=>x.name);await p.screenshot({path:'/tmp/happy-category-manager.png'});await p.locator('#settingsBack').click();await p.reload();await p.locator('#app').waitFor({state:'visible'});
   await p.locator('#addBtn').click();assert.deepEqual(await p.locator('#quickExpense .categoryText').allTextContents(),order);assert.match(await p.locator('#quickExpense [data-category="Cà phê"]').innerText(),/🌈/);assert.equal(await p.locator('#cashToggle').count(),0);assert.equal(await p.locator('#desc').getAttribute('placeholder'),'Ghi chú');assert.equal(await p.locator('#addOverlay .currencyMark').innerText(),'₫');await p.locator('#historyTab').click();
   await p.locator('.tx[data-tx-id="2"]').press('Enter');await p.locator('#editTxOverlay').waitFor({state:'visible'});assert.equal(await p.locator('#editTxAmount').getAttribute('inputmode'),'numeric');await p.locator('#editTxAmount').fill('300000');assert.equal(await p.locator('#editTxAmount').inputValue(),'300000');await p.locator('#editCategoryChips [data-edit-category="Cà phê"]').click();await p.locator('#editTxDate').fill('2026-10-27');await p.locator('#editTxDate').dispatchEvent('change');await p.locator('#editPayLaterToggle').click();await p.screenshot({path:'/tmp/happy-edit-tappy.png'});
   await p.locator('#editTxName').fill('Cà phê sửa thử');assert.equal(await p.locator('#editKeypad').isVisible(),false);await p.locator('#saveEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});const changed=await p.evaluate(()=>fixture.rows.find(x=>x.id==='2'));assert.equal(changed.expense,300000);assert.equal(changed.income,0);assert.equal(changed.description,'Cà phê sửa thử');assert.equal(changed.payment_method,'pay_later');assert.equal(changed.txn_date,'2026-10-27');assert.match(await p.locator('.tx[data-tx-id="2"]').innerText(),/Cà phê/);
   await p.locator('#statsTab').click();await p.waitForFunction(()=>document.querySelector('.comparisonTable'));assert.match(await p.locator('#overviewStats').innerText(),/Chi trung bình/);assert.equal((await p.locator('#overviewStats').innerText()).includes('CÒN LẠI THEO SỔ'),false);assert.equal(await p.locator('.payLaterOverview').evaluate(el=>el.classList.contains('wide')),false);
   const swipe=async(selector)=>{await p.locator(selector).evaluate(target=>{target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target,clientX:5,clientY:280})]}));target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target,clientX:145,clientY:285})]}));target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[]}))})};
   await p.locator('#summaryOverlay .settingsOpen').click();assert.equal(await p.locator('#catalogList').isVisible(),true);await swipe('.settingsPanel');await p.locator('#settingsOverlay').waitFor({state:'hidden'});assert.equal(await p.locator('#summaryOverlay').isVisible(),true);assert.equal(await p.locator('#app').evaluate(el=>getComputedStyle(el).visibility),'hidden');assert.deepEqual(e,[]);await p.close();
  }
  // Ledger taps never edit; income categories are shared by entry, edit and settings.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.locator('.tx[data-tx-id="3"]').click();assert.equal(await p.locator('#editTxOverlay').isVisible(),false);
   await p.locator('.tx[data-tx-id="3"]').press('Enter');
   assert.deepEqual(await p.locator('#editCategoryChips [data-edit-category]').evaluateAll(els=>els.map(el=>el.dataset.editCategory)),['Lương','Rút tiết kiệm','Khác']);
   assert.equal(await p.locator('#editTxCategory').inputValue(),'Lương');await p.locator('#closeEditTx').click();
   await p.locator('#app .settingsOpen').click();
   await p.locator('#incomeCatalogList [data-edit-id="income-salary"]').click();await p.locator('#newCategoryName').fill('Lương chính');await p.locator('#saveCatalogCategory').click();
   await p.waitForFunction(()=>document.getElementById('incomeCatalogStatus').textContent==='Đã lưu danh mục.');
   await p.locator('#addIncomeCategoryBtn').click();await p.locator('#newCategoryName').fill('Thưởng');await p.locator('#saveCatalogCategory').click();
   await p.waitForFunction(()=>incomeCatalogRecord.items.some(item=>item.name==='Thưởng'));
   await p.locator('#incomeCatalogList [data-edit-id="income-savings"]').click();await p.locator('#newCategoryName').fill('Tiền từ tiết kiệm');await p.locator('#saveCatalogCategory').click();
   await p.waitForFunction(()=>document.getElementById('incomeCatalogStatus').textContent==='Đã lưu danh mục.');
   await p.screenshot({path:'/tmp/happy-income-settings.png'});
   await p.locator('#settingsBack').click();assert.equal(await p.locator('.tx[data-tx-id="3"] .txCategory').innerText(),'Lương chính');
   await p.locator('#addBtn').click();await p.locator('#incomeType').click();
   assert.deepEqual(await p.locator('#quickIncome .categoryText').allTextContents(),['Lương chính','Tiền từ tiết kiệm','Khác','Thưởng']);
   await p.locator('#quickIncome [data-name="Thưởng"]').click();await p.locator('#amount').fill('100000');await p.locator('#saveTx').click();await p.locator('#addOverlay').waitFor({state:'hidden'});
   assert.equal(await p.evaluate(()=>fixture.inserts.at(-1).category_name),'Thưởng');
   const before=await p.evaluate(()=>({earned:monthTotals(fixture.rows.filter(row=>row.year===currentYear&&row.month===current)).income,savings:activeBalanceLedger.get(currentYear,current).at(28).savings,bank:activeBalanceLedger.get(currentYear,current).at(28).bank}));
   await p.locator('#addBtn').click();await p.locator('#incomeType').click();await p.locator('#quickIncome [data-name="Tiền từ tiết kiệm"]').click();await p.locator('#amount').fill('100000');await p.locator('#saveTx').click();await p.locator('#addOverlay').waitFor({state:'hidden'});
   const after=await p.evaluate(()=>({earned:monthTotals(fixture.rows.filter(row=>row.year===currentYear&&row.month===current)).income,savings:activeBalanceLedger.get(currentYear,current).at(28).savings,bank:activeBalanceLedger.get(currentYear,current).at(28).bank}));
   assert.equal(after.earned,before.earned);assert.equal(after.savings,before.savings-100000);assert.equal(after.bank,before.bank+100000);
   await p.locator('.tx[data-tx-id="3"]').press('Enter');assert.equal(await p.locator('#editTxCategory').inputValue(),'Lương chính');
   await p.screenshot({path:'/tmp/happy-income-edit.png'});assert.deepEqual(e,[]);await p.close();
  }

  // Pausing preserves the connection; reopening and failed updates show the saved state.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.evaluate(()=>fixture.connections=[{user_id:'fixture',token_hash:'a'.repeat(64),expires_at:'2027-10-28T00:00:00Z',enabled:true}]);
   await p.locator('#app .settingsOpen').click();await p.waitForFunction(()=>document.getElementById('shortcutToggle').getAttribute('aria-checked')==='true');
   await p.locator('#shortcutToggle').click();await p.waitForFunction(()=>fixture.connections[0].enabled===false);
   assert.equal(await p.locator('#shortcutToggle').getAttribute('aria-checked'),'false');
   assert.equal(await p.evaluate(()=>fixture.connections[0].token_hash),'a'.repeat(64));
   await p.locator('#settingsBack').click();await p.locator('#app .settingsOpen').click();await p.locator('#shortcutToggle').waitFor({state:'visible'});
   await p.waitForFunction(()=>!document.getElementById('shortcutToggle').disabled);
   assert.equal(await p.locator('#shortcutToggle').getAttribute('aria-checked'),'false');
   await p.evaluate(()=>fixture.fail=true);await p.locator('#shortcutToggle').click();await p.waitForFunction(()=>document.getElementById('shortcutStatus').textContent.includes('Chưa đổi'));
   assert.equal(await p.locator('#shortcutToggle').getAttribute('aria-checked'),'false');
   await p.evaluate(()=>fixture.fail=false);await p.locator('#shortcutToggle').click();await p.waitForFunction(()=>fixture.connections[0].enabled===true);assert.equal(await p.locator('#shortcutToggle').getAttribute('aria-checked'),'true');
   await p.locator('#shortcutToggle').scrollIntoViewIfNeeded();await p.screenshot({path:'/tmp/happy-back-tap-setup.png'});
   await p.locator('#settingsBack').click();await p.evaluate(async()=>{fixture.rows.push({id:'shortcut-entry',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-20',description:'Shortcuts note',category_name:'Tennis',expense:220000,income:0,source:'app'});await refresh()});
   assert.equal(await p.locator('[data-tx-id="shortcut-entry"] .txCategory').innerText(),'Tennis');
   await p.locator('#statsTab').click();assert.match(await p.locator('#overviewStats').innerText(),/520.000/);
   assert.deepEqual(e,[]);await p.close();
  }
  // Every entry to Statistics starts at the selected ledger month, even after viewing another year's month.
  {
   const {page:p,errors:e}=await boot(browser);await p.waitForFunction(()=>document.getElementById('historyTotal').textContent.includes('300.000'));
   await p.locator('#statsTab').click();await p.locator('[data-overview-mode="year"]').click();await p.locator('#historyTab').click();await p.locator('#statsTab').click();
   assert.equal(await p.locator('#overviewMonthTab').isVisible(),true);assert.equal(await p.locator('#overviewMonthTab').getAttribute('data-period'),'2026-10');
   await p.locator('[data-overview-mode="year"]').click();await p.locator('.annualMonthList [data-month-detail="9"]').click();assert.equal(await p.locator('#overviewMonthTab').getAttribute('data-period'),'2026-09');
   await p.locator('#addBtn').click();await p.locator('#statsTab').click();assert.equal(await p.locator('#overviewMonthTab').getAttribute('data-period'),'2026-10');
   assert.equal(await p.locator('#annualMonthBack').isVisible(),false);assert.equal(await p.locator('.summaryPanel').evaluate(el=>el.scrollTop),0);
   assert.deepEqual(e,[]);await p.close();
  }
  // Switching tabs uses the loaded ledger without another network read or loading placeholders.
  {
   const {page:p,errors:e}=await boot(browser);await p.waitForFunction(()=>document.getElementById('historyTotal').textContent.includes('300.000'));
   const reads=await p.evaluate(()=>fixture.reads.length);await p.evaluate(()=>fixture.fail=true);
   for(let i=0;i<3;i++){
    await p.locator('#statsTab').click();assert.match(await p.locator('#overviewStats').innerText(),/300.000/);
    assert.equal(await p.locator('#overviewStats .overviewLoading').count(),0);
    await p.locator('[data-overview-mode="year"]').click();assert.match(await p.locator('.annualTotal strong').innerText(),/370.000/);
    await p.locator('[data-overview-mode="month"]').click();
    await p.locator('#addBtn').click();
    assert.equal(await p.locator('#summaryOverlay').isVisible(),false);
    assert.equal(await p.locator('#addOverlay').isVisible(),true);
    const before=await p.locator('#saveTx').boundingBox();await p.waitForTimeout(220);const after=await p.locator('#saveTx').boundingBox();
    assert.equal(Math.round(before.y),Math.round(after.y));assert.equal(await p.locator('#addOverlay .formPanel').evaluate(el=>el.scrollTop),0);
    await p.locator('#historyTab').click();
   }
   assert.equal(await p.evaluate(()=>fixture.reads.length),reads);
   await p.evaluate(async()=>{fixture.fail=false;fixture.rows.push({id:'cache-new',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-20',description:'New expense',expense:12000,income:0,source:'app'});await refresh()});
   await p.locator('#statsTab').click();assert.match(await p.locator('#overviewStats').innerText(),/312.000/);
   await p.clock.setFixedTime(new Date('2026-10-29T10:00:00+07:00'));const oldReads=await p.evaluate(()=>fixture.reads.length);await p.evaluate(()=>renderMonthlyOverview());assert.ok(await p.evaluate(()=>fixture.reads.length)>oldReads);
   assert.deepEqual(e,[]);await p.close();
  }
  // Follow device appearance live and after reload; explicit modes stay fixed.
  {
   const {page:p,errors:e}=await boot(browser);await p.emulateMedia({colorScheme:'light'});
   await p.locator('#app .settingsOpen').click();await p.locator('#themeSystem').click();
   assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');
   await p.emulateMedia({colorScheme:'dark'});await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
   assert.equal(await p.evaluate(()=>localStorage.getItem('happy_money_theme')),'system');
   await p.reload();await p.locator('#app').waitFor({state:'visible'});assert.equal(await p.evaluate(()=>document.documentElement.dataset.themePreference),'system');
   await p.emulateMedia({colorScheme:'light'});await p.waitForFunction(()=>document.documentElement.dataset.theme==='light');
   await p.locator('#app .settingsOpen').click();assert.equal(await p.locator('#themeSystem').getAttribute('aria-pressed'),'true');
   await p.locator('#themeManual').click();await p.emulateMedia({colorScheme:'dark'});await p.emulateMedia({colorScheme:'light'});
   assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');
   await p.locator('.settingsPanel').evaluate(el=>el.scrollTop=600);assert.ok(await p.locator('.settingsPanel').evaluate(el=>el.scrollTop)>0);
   await p.locator('#settingsBack').click();await p.locator('#app .settingsOpen').click();assert.equal(await p.locator('.settingsPanel').evaluate(el=>el.scrollTop),0);
   await p.locator('#settingsBack').click();await p.locator('#statsTab').click();await p.locator('#summaryOverlay .settingsOpen').click();assert.equal(await p.locator('.settingsPanel').evaluate(el=>el.scrollTop),0);
   await p.locator('#themeSystem').click();await p.screenshot({path:'/tmp/happy-system-theme.png'});await p.locator('#settingsBack').click();await p.locator('#historyTab').click();
   for(const theme of ['light','dark']){
    await p.evaluate(theme=>applyTheme(theme),theme);
    assert.equal(await p.locator('.txAmt.inc').first().evaluate(el=>getComputedStyle(el).color),await p.locator('#historyTotal').evaluate(el=>getComputedStyle(el).color));
    await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('Lương');await p.locator('.searchResultAmount.inc').waitFor();
    assert.equal(await p.locator('.searchResultAmount.inc').evaluate(el=>getComputedStyle(el).color),await p.locator('#historyTotal').evaluate(el=>getComputedStyle(el).color));
    await p.locator('#searchBack').click();
   }
   assert.deepEqual(e,[]);await p.close();
  }
  // Category editing preserves historical classifications, colors, totals and archived defaults.
  {
   const {page:p,errors:e}=await boot(browser);
   const stored=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('happy_money_category_catalog_fixture')));
   const saved=()=>p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');
   const openSettings=async()=>p.locator('#app .settingsOpen').click();
   const edit=async(id)=>{await p.locator(`[data-edit-id="${id}"]`).click();await p.locator('#catalogEditorOverlay').waitFor({state:'visible'})};
   await openSettings();await edit('default-4');
   await p.locator('#newCategoryName').fill('Thể thao');await p.locator('#categoryColorChoices [data-color="#40d879"]').click();await p.locator('#saveCatalogCategory').click();await saved();
   let record=await stored();let tennis=record.items.find(x=>x.id==='default-4');assert.equal(tennis.name,'Thể thao');assert.ok(tennis.aliases.includes('Tennis'));assert.equal(tennis.color,'#40d879');
   await p.locator('#settingsBack').click();assert.equal(await p.locator('.tx[data-tx-id="2"] .txCategory').innerText(),'Thể thao');assert.equal(await p.evaluate(()=>fixture.rows.find(x=>x.id==='2').expense),250000);
   await p.locator('#statsTab').click();await p.locator('[data-chart-category="Thể thao"]').click();assert.equal(await p.locator('#categoryResult').evaluate(el=>el.style.getPropertyValue('--cat-color')),'#40d879');assert.match(await p.locator('#categoryResult').innerText(),/250.000/);await p.locator('#categoryBack').click();await p.locator('#historyTab').click();
   await openSettings();await edit('default-4');await p.locator('#newCategoryName').fill('Tên chưa lưu');await p.locator('#closeCatalogEditor').click();assert.equal((await stored()).items.find(x=>x.id==='default-4').name,'Thể thao');
   await edit('default-4');await p.locator('#newCategoryName').fill('Ăn uống');await p.locator('#saveCatalogCategory').click();assert.match(await p.locator('#catalogEditorError').innerText(),/đã có/);await p.keyboard.press('Escape');await p.locator('#catalogEditorOverlay').waitFor({state:'hidden'});
   // Confirm removal, not a transaction delete. The archived category survives reload.
   p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());await p.locator('[data-delete-category="default-4"]').click();await saved();assert.equal(await p.locator('[data-edit-id="default-4"]').count(),0);assert.equal((await stored()).items.find(x=>x.id==='default-4').archived,true);await p.locator('#settingsBack').click();
   assert.equal(await p.locator('.tx[data-tx-id="2"] .txCategory').innerText(),'Thể thao');await p.reload();await p.locator('#app').waitFor({state:'visible'});await openSettings();assert.equal(await p.locator('[data-edit-id="default-4"]').count(),0);await p.locator('#settingsBack').click();
   await p.locator('#addBtn').click();assert.equal(await p.locator('#quickExpense [data-category="Thể thao"]').count(),0);await p.locator('#desc').fill('Tennis');assert.equal(await p.locator('#category').inputValue(),'Chưa phân loại');await p.locator('#desc').blur();await p.locator('#historyTab').click();
   await p.locator('.tx[data-tx-id="2"]').press('Enter');assert.equal(await p.locator('#editTxCategory').inputValue(),'Thể thao');assert.equal(await p.locator('#editCategoryChips [data-edit-category="Thể thao"]').count(),1);await p.locator('#closeEditTx').click();
   // Native-keyboard-sized viewport and both themes keep the sheet inside the screen.
   await openSettings();await p.locator('#addCategoryBtn').click();await p.locator('#newCategoryName').fill('Thử bố cục');await p.locator('#categoryEmojiButton').fill('abc');assert.equal(await p.locator('#saveCatalogCategory').isEnabled(),false);assert.match(await p.locator('#catalogEditorError').innerText(),/emoji/);await p.locator('#categoryEmojiButton').fill('🍔');await p.locator('#newCategoryName').focus();await p.setViewportSize({width:320,height:430});await p.locator('#saveCatalogCategory').scrollIntoViewIfNeeded();assert.equal(await p.locator('.catalogEditorPanel').evaluate(el=>el.scrollWidth<=el.clientWidth),true);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.screenshot({path:'/tmp/happy-category-keyboard.png'});await p.keyboard.press('Escape');
   await p.setViewportSize({width:390,height:844});await p.locator('#themeManual').click();await p.locator('#addCategoryBtn').click();await p.screenshot({path:'/tmp/happy-category-light.png'});await p.keyboard.press('Escape');assert.deepEqual(e,[]);await p.close();
  }
  // Long-distance drag scrolls the Settings list; fallback edits/removals remain usable.
  {
   const {page:p,errors:e}=await boot(browser,{height:667});await p.locator('#app .settingsOpen').click();
   const handle=p.locator('[data-drag-id="default-0"]'),box=await handle.boundingBox();await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();await p.mouse.move(box.x+box.width/2,650,{steps:8});await p.waitForFunction(()=>document.querySelector('.settingsPanel').scrollTop>120);await p.mouse.up();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');assert.equal(await p.locator('#catalogEditorOverlay').isVisible(),false);assert.equal(await p.locator('#catalogList .catalogRow').count(),11);await p.clock.setFixedTime(new Date('2026-10-28T10:00:01+07:00'));
   await p.locator('[data-edit-id="default-10"]').click();await p.locator('#newCategoryName').fill('Khác');await p.locator('#saveCatalogCategory').click();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());await p.locator('[data-delete-category="default-10"]').click();await p.locator('#settingsBack').click();await p.locator('#addBtn').click();assert.equal(await p.locator('#category').inputValue(),'Khác');assert.equal(await p.locator('#quickExpense [data-category="Khác"]').count(),0);await p.locator('#historyTab').click();
   await p.locator('#app .settingsOpen').click();await p.locator('#addCategoryBtn').click();await p.locator('#newCategoryName').fill('Khác');await p.locator('#saveCatalogCategory').click();await p.waitForFunction(()=>document.getElementById('catalogStatus').textContent==='Đã lưu danh mục.');assert.equal(await p.locator('[data-edit-id="default-10"]').count(),1);const record=await p.evaluate(()=>JSON.parse(localStorage.getItem('happy_money_category_catalog_fixture')));assert.equal(record.items.length,11);assert.equal(record.items.find(x=>x.id==='default-10').archived,false);assert.deepEqual(e,[]);await p.close();
  }
  // Sheet edits/deletions use actual rows, never seed + edited row twice.
  {
   const {page:p,errors:e}=await boot(browser);const totals=await p.evaluate(()=>{
    const old={id:'seed',year:2026,month:10,txn_date:'2026-10-20',description:'Ăn uống',income:0,expense:100000,source:'sheet'},app={...old,id:'app',source:'app',expense:50000},status={total_expense:100000};
    return [monthTotals([old,app],status).expense,monthTotals([{...old,source:'app_edited',expense:80000},app],status).expense,monthTotals([{...old,source:'app_edited',description:'',expense:0},app],status).expense];
   });assert.deepEqual(totals,[150000,130000,50000]);assert.deepEqual(e,[]);await p.close();
  }
  // Automatic balances, reconciliation and historical edit/delete through the real UI.
  {
   const {page:p,errors:e}=await boot(browser,{date:'2026-11-03T10:00:00+07:00'});
   await p.evaluate(async()=>{fixture.rows=[];fixture.statuses=[{id:'oct',user_id:'fixture',year:2026,month:10,bank_balance:5000000,bank_balance_date:'2026-10-31',savings_balance:20000000,savings_balance_date:'2026-10-31'}];await refresh()});
   const money=async(id)=>Number((await p.locator('#'+id).innerText()).replace(/[^0-9-]/g,''));
   const add=async(amount,category,{income=false,date='2026-11-03'}={})=>{await p.locator('#addBtn').click();if(income)await p.locator('#incomeType').click();await p.locator('#amount').fill(String(amount));if(income)await p.locator(`#quickIncome [data-name="${category}"]`).click();else await p.locator(`#quickExpense [data-category="${category}"]`).click();await p.locator('#date').fill(date);await p.locator('#saveTx').click();await p.locator('#addOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.querySelectorAll('.tx').length===fixture.rows.filter(x=>x.month===current&&x.year===currentYear&&!isDeletedTransaction(x)&&!isOpeningBalance(x)).length)};
   const reconcile=async(kind,amount)=>{await p.locator(`[data-status-key="${kind}"]`).press('Enter');await p.locator('#statusOverlay').waitFor({state:'visible'});await p.locator('#statusAmount').fill(String(amount));await p.locator('#saveStatus').click();await p.locator('#statusOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>!savingStatus)};
   assert.equal(await money('startBalance'),5000000);assert.equal(await money('bankHero'),5000000);assert.equal(await money('savingsBalance'),20000000);
   await add(100000,'Ăn uống');assert.equal(await money('bankHero'),4900000);await add(1000000,'Rút tiết kiệm',{income:true});assert.equal(await money('bankHero'),5900000);assert.equal(await money('savingsBalance'),19000000);await add(200000,'Lương',{income:true});assert.equal(await money('bankHero'),6100000);
   await reconcile('bank_balance',6000000);assert.equal(await money('bankHero'),6000000);await add(50000,'Ăn uống',{date:'2026-11-02'});assert.equal(await money('bankHero'),5950000);
   assert.equal(await p.locator('.txDate[data-date="2026-11-03"]').count(),3);assert.match(await p.locator('.txDate[data-date="2026-11-02"]').innerText(),/02\/11/);assert.equal(await p.locator('.historyDayHeading,.txTime,.historyDayTotal').count(),0);
   await p.locator('.tx[data-tx-id="101"]').press('Enter');await p.locator('#editTxAmount').fill('150000');await p.locator('#saveEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.getElementById('bankHero').textContent.includes('5.900.000'));assert.equal(await money('bankHero'),5900000);
   p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());await p.locator('.tx[data-tx-id="104"]').press('Enter');await p.locator('#deleteEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.getElementById('bankHero').textContent.includes('5.950.000'));assert.equal(await money('bankHero'),5950000);
   await p.locator('.tx[data-tx-id="102"]').press('Enter');await p.locator('#deleteEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.getElementById('bankHero').textContent.includes('4.950.000'));assert.equal(await money('savingsBalance'),20000000);
   await reconcile('savings_balance',18000000);await add(500000,'Rút tiết kiệm',{income:true});assert.equal(await money('savingsBalance'),17500000);assert.equal(await money('bankHero'),5450000);await p.screenshot({path:'/tmp/happy-automatic-balances.png'});
   await p.evaluate(async()=>{currentYear=2026;current=12;renderMonths();await refresh()});assert.equal(await money('startBalance'),5450000);assert.equal(await money('savingsBalance'),17500000);await reconcile('start_balance',0);assert.equal(await money('startBalance'),0);assert.equal(await money('bankHero'),0);await p.evaluate(async()=>{currentYear=2027;current=1;renderMonths();await refresh()});assert.equal(await money('startBalance'),0);assert.equal(await money('savingsBalance'),17500000);assert.deepEqual(e,[]);await p.close();
  }
  // A failed checkpoint write must not save an expense with an unfrozen baseline.
  {
   const {page:p,errors:e}=await boot(browser,{date:'2026-11-03T10:00:00+07:00'});await p.evaluate(async()=>{fixture.statuses=[{id:'oct',user_id:'fixture',year:2026,month:10,bank_balance:5000000,bank_balance_date:'2026-10-31'}];await refresh();fixture.statuses[0].balance_checkpoint=null;fixture.failBalance=true});
   await p.locator('#addBtn').click();await p.locator('#amount').fill('100000');await p.locator('#quickExpense [data-category="Ăn uống"]').click();await p.locator('#saveTx').click();await p.waitForFunction(()=>document.getElementById('entryError').textContent.includes('Fixture balance failure'));assert.equal(await p.evaluate(()=>fixture.inserts.length),0);assert.equal(await p.locator('#saveTx').isEnabled(),true);assert.equal(await p.locator('#amount').inputValue(),'100.000');assert.deepEqual(e,[]);await p.close();
  }

  // Note-first compact history, configured selection colors and yearly analytics.
  {
   const {page:p,errors:e}=await boot(browser);
   assert.equal(await p.locator('#periodMenu [data-year="2025"]').count(),12);assert.equal(await p.locator('.appBrand').innerText(),'Happy Money');assert.ok(await p.locator('.appBrand').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=14);assert.ok((await p.locator('.tx[data-tx-id="1"]').boundingBox()).height<78);assert.ok(await p.locator('.txCategory').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=14);assert.ok(await p.locator('.card .k').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=12);
   assert.equal(await p.locator('.tx[data-tx-id="1"] .txName').innerText(),'Cà phê');
   for(const width of [320,390]){await p.setViewportSize({width,height:844});assert.ok(await p.locator('.card.gold .k').evaluate(el=>el.scrollWidth<=el.clientWidth),'Food difference title must fit in full on one line');}await p.setViewportSize({width:390,height:844});
   assert.equal(await p.locator('.historyDayHeading,.historyDayTotal,.txTime').count(),0);
   assert.ok((await p.locator('.tx[data-tx-id="2"]').boundingBox()).height<70);
   assert.equal(await p.locator('.tx[data-tx-id="2"] .txDate').textContent(),'21/10');
   for(const width of [320,390]){await p.setViewportSize({width,height:844});const meta=p.locator('.tx[data-tx-id="2"] .txMeta');assert.equal(await meta.locator('.txCategory').innerText(),'Tennis');const category=await meta.locator('.txCategory').boundingBox(),date=await meta.locator('.txDate').boundingBox();assert.ok(Math.abs(category.y+category.height/2-date.y-date.height/2)<2,'Category and date must share one line');assert.ok(category.x>=date.x+date.width);assert.ok((await p.locator('.tx[data-tx-id="2"]').boundingBox()).height>=56);assert.ok((await p.locator('.tx[data-tx-id="2"]').boundingBox()).height<70);}await p.setViewportSize({width:390,height:844});
   await p.locator('#addBtn').click();
   for(const theme of ['dark','light']){
    await p.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    for(const [name,color] of [['Ăn uống','rgb(255, 98, 107)'],['Di chuyển & xe','rgb(72, 198, 188)']]){
     const chip=p.locator('#quickExpense [data-category="'+name+'"]');await chip.click();assert.equal(await chip.getAttribute('aria-pressed'),'true');assert.ok(await chip.evaluate(el=>{const width=parseFloat(getComputedStyle(el).borderTopWidth);return width===2}),'Selected category borders must match the 2px Tappy reference in both themes');assert.equal(await chip.evaluate(el=>getComputedStyle(el).borderTopColor),color);
    }
   }
   await p.locator('#historyTab').click();
   await p.evaluate(async()=>{fixture.rows.push({id:'year-old',user_id:'fixture',year:2025,month:3,txn_date:'2025-03-02',description:'Old expense',expense:123000,income:0,source:'app'});fixture.rows.push({id:'year-future',user_id:'fixture',year:2026,month:12,txn_date:'2026-12-02',description:'December expense',expense:80000,income:0,source:'app'});fixture.rows.push({id:'year-deleted',user_id:'fixture',year:2026,month:1,txn_date:null,description:'',expense:0,income:0,source:'app_edited'});await refresh()});
   await p.locator('#statsTab').click();await p.locator('[data-overview-mode="year"]').click();await p.locator('.annualBar').first().waitFor({state:'visible'});
   assert.equal(await p.locator('.annualBar').count(),12);assert.equal(await p.locator('.annualMonthList [data-month-detail]').count(),10);assert.deepEqual(await p.locator('.annualMonthList [data-month-detail]').evaluateAll(els=>els.map(el=>Number(el.dataset.monthDetail))),[10,9,8,7,6,5,4,3,2,1]);assert.equal(await p.locator('.annualMonthList [data-month-detail="12"]').count(),0);assert.deepEqual(await p.locator('.annualBar').evaluateAll(els=>els.map(el=>Number(el.dataset.annualMonth))),[1,2,3,4,5,6,7,8,9,10,11,12]);assert.match(await p.locator('.annualTotal strong').innerText(),/450.000/);
   assert.equal(await p.locator('#overviewStats').isVisible(),false);assert.match(await p.locator('.annualMonthList [data-month-detail="10"]').innerText(),/300.000/);await p.screenshot({path:'/tmp/happy-year-overview.png'});
   assert.equal(await p.locator('.annualBar').first().evaluate(el=>getComputedStyle(el).webkitTapHighlightColor),'rgba(0, 0, 0, 0)');assert.ok(await p.locator('.annualBarFill').evaluateAll(els=>els.every(el=>el.getBoundingClientRect().height<=165)));await p.locator('#annualPreviousYear').click();assert.equal(await p.locator('#annualYearSelect').inputValue(),'2025');assert.equal(await p.locator('.annualMonthList [data-month-detail]').count(),12);assert.match(await p.locator('.annualTotal strong').innerText(),/123.000/);await p.locator('#annualNextYear').click();
   const before=await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length}));
   await p.locator('.annualBar[data-annual-month="9"]').click();assert.equal(await p.locator('[data-overview-mode="year"]').getAttribute('aria-pressed'),'true');assert.match(await p.locator('#annualBreakdown h3').innerText(),/9/);assert.match(await p.locator('#annualBreakdown .statValue').first().innerText(),/70.000/);assert.match(await p.locator('.annualChartHint').innerText(),/Chạm lại/);assert.equal(await p.locator('.annualBar[data-annual-month="9"]').getAttribute('aria-pressed'),'true');
   assert.deepEqual(await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length})),before,'annual selection must not navigate or mutate transactions');assert.equal(await p.locator('#categoryOverlay').isVisible(),false);assert.equal(await p.locator('.annualChart').isVisible(),true);
   await p.locator('#annualCategoryChart [data-chart-category]').first().click();assert.equal(await p.locator('#categoryOverlay').isVisible(),true);assert.match(await p.locator('#categoryResult').innerText(),/Ăn trưa/);await p.locator('#categoryBack').click();await p.waitForTimeout(150);
   await p.locator('.annualBar[data-annual-month="9"]').click();assert.match(await p.locator('#annualBreakdown .statValue').first().innerText(),/450.000/);assert.match(await p.locator('.annualChartHint').innerText(),/Chạm một tháng/);assert.equal(await p.locator('.annualBar[aria-pressed="true"]').count(),0);
   await p.locator('.annualBar[data-annual-month="2"]').click();assert.match(await p.locator('#annualCategoryChart').innerText(),/Chưa có khoản chi/);await p.locator('.annualBar[data-annual-month="2"]').click();
   await p.locator('.annualMonthList [data-month-detail="9"]').click();await p.waitForFunction(()=>document.querySelector('#overviewStats .statValue')?.textContent.includes('70.000'));assert.equal(await p.locator('#overviewMonthTab').isVisible(),true);assert.equal(await p.locator('#overviewMonthTab').getAttribute('data-period'),'2026-09');await p.locator('#categoryChart [data-chart-category]').first().click();assert.equal(await p.locator('#categoryOverlay').isVisible(),true);await p.locator('#categoryBack').click();await p.waitForTimeout(150);await p.locator('#annualMonthBack').click();await p.locator('.annualBar').first().waitFor({state:'visible'});assert.equal(await p.locator('[data-overview-mode="year"]').getAttribute('aria-pressed'),'true');assert.deepEqual(await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length})),before);await p.screenshot({path:'/tmp/happy-year-inline.png'});
   await p.locator('.annualMonthList [data-month-detail="9"]').click();await p.locator('#annualMonthBack').waitFor({state:'visible'});await p.waitForFunction(()=>document.querySelector('#overviewStats .statValue')?.textContent.includes('70.000'));
   const edge=async(dx,{cancel=false,dy=0,startX=3}={})=>p.locator('#summaryOverlay .summaryPanel').evaluate((el,{dx,cancel,dy,startX})=>{el.scrollTop=0;const send=(type,x,y)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:['touchend','touchcancel'].includes(type)?[]:[new Touch({identifier:2,target:el,clientX:x,clientY:y})]}));send('touchstart',startX,180);send('touchmove',startX+dx,180+dy);send(cancel?'touchcancel':'touchend',startX+dx,180+dy)},{dx,cancel,dy,startX});
   await edge(40);await p.waitForTimeout(220);assert.equal(await p.locator('#annualMonthBack').isVisible(),true);assert.equal(await p.locator('#overviewMonthTab').getAttribute('data-period'),'2026-09');
   await edge(150,{cancel:true});await p.waitForTimeout(220);assert.equal(await p.locator('#annualMonthBack').isVisible(),true);
   await edge(5,{dy:100});await p.waitForTimeout(220);assert.equal(await p.locator('#annualMonthBack').isVisible(),true);
   await edge(150);await p.waitForFunction(()=>document.querySelector('[data-overview-mode="year"]').getAttribute('aria-pressed')==='true');await p.locator('.annualBar').first().waitFor({state:'visible'});assert.equal(await p.locator('#summaryOverlay .summaryPanel').evaluate(el=>el.style.transform),'');assert.equal(await p.locator('#summaryOverlay').isVisible(),true);assert.deepEqual(await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length})),before);
   await p.screenshot({path:'/tmp/happy-year-swipe-return.png'});
   await p.locator('#annualPreviousYear').click();assert.match(await p.locator('#annualBreakdown .statValue').first().innerText(),/123.000/);assert.equal(await p.locator('.annualBar[aria-pressed="true"]').count(),0);await p.locator('#annualNextYear').click();
   await p.locator('[data-overview-mode="year"]').click();await p.locator('.annualBar').first().waitFor({state:'visible'});await p.setViewportSize({width:320,height:568});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.screenshot({path:'/tmp/happy-year-320.png'});await p.clock.setFixedTime(new Date('2026-11-04T12:00:00+07:00'));await p.evaluate(()=>drawAnnualOverview());assert.deepEqual(await p.locator('.annualMonthList [data-month-detail]').evaluateAll(els=>els.map(el=>Number(el.dataset.monthDetail))),[11,10,9,8,7,6,5,4,3,2,1]);await p.evaluate(()=>{annualYear=2027;drawAnnualOverview()});assert.equal(await p.locator('.annualMonthList [data-month-detail]').count(),0);assert.equal(await p.locator('.annualMonthList').isVisible(),false);assert.deepEqual(e,[]);await p.close();
  }
  // Language is remembered on this device and does not translate or edit user content.
  {
   const {page:p,errors:e}=await boot(browser);await p.locator('#app .settingsOpen').click();await p.locator('#languageSelect').selectOption('en');
   await p.waitForFunction(()=>document.documentElement.lang==='en');assert.equal(await p.locator('#settingsOverlay h2').innerText(),'Settings');assert.equal(await p.locator('#languageSelect').inputValue(),'en');assert.equal(await p.locator('#catalogList .catalogName').first().innerText(),'Food');assert.equal(await p.evaluate(()=>catalogRecord.items[0].name),'Ăn uống');
   await p.locator('#settingsBack').click();assert.equal(await p.locator('#historyTab span').innerText(),'Expenses');assert.equal(await p.locator('.tx[data-tx-id="1"] .txName').innerText(),'Cà phê');
   for(const width of [320,390]){await p.setViewportSize({width,height:844});assert.ok(await p.locator('.card.gold .k').evaluate(el=>el.scrollWidth<=el.clientWidth),'Food difference title must fit in full on one line');}await p.setViewportSize({width:390,height:844});
   await p.locator('#addBtn').click();assert.equal(await p.locator('#desc').getAttribute('placeholder'),'Note');assert.equal(await p.locator('#saveTx').innerText(),'Save transaction');assert.equal(await p.locator('#quickExpense [data-category="Ăn uống"] .categoryText').innerText(),'Food');assert.equal(await p.locator('#category option[value="Ăn uống"]').innerText(),'Food');await p.locator('#desc').fill('Gửi Ba nguyên văn');await p.locator('#desc').blur();await p.locator('#historyTab').click();
   await p.locator('#statsTab').click();await p.locator('[data-overview-mode="year"]').click();await p.locator('.annualBar').first().waitFor({state:'visible'});await p.waitForFunction(()=>document.querySelector('.annualChartCard h3').textContent==='By month');assert.equal(await p.locator('.annualMonthLabel').first().innerText(),'Jan');assert.equal(await p.locator('.annualChartHint').innerText(),'Tap a month to see its breakdown');await p.locator('.annualBar[data-annual-month="10"]').click();assert.equal(await p.locator('.annualChartHint').innerText(),'Tap it again to see the whole year');assert.match(await p.locator('#annualCategoryChart').innerText(),/Uncategorized/);await p.locator('.annualBar[data-annual-month="10"]').click();await p.screenshot({path:'/tmp/happy-year-english.png'});
   await p.locator('#historyTab').click();await p.reload();await p.locator('#app').waitFor({state:'visible'});assert.equal(await p.evaluate(()=>document.documentElement.lang),'en');assert.equal(await p.locator('#historyTab span').innerText(),'Expenses');
   await p.locator('#app .settingsOpen').click();await p.locator('#languageSelect').selectOption('vi');await p.waitForFunction(()=>document.documentElement.lang==='vi');assert.equal(await p.locator('#settingsOverlay h2').innerText(),'Cài đặt');assert.equal(await p.locator('#catalogList .catalogName').first().innerText(),'Ăn uống');assert.deepEqual(e,[]);await p.close();
  }
  // Centered note/caret, compact keyboard controls, safe-area space and settings order.
  {
   const {page:p,errors:e}=await boot(browser);await p.locator('#app .settingsOpen').click();
   const order=await p.locator('.settingsPanel').evaluate(el=>[el.querySelector('#themeManual').closest('.settingsRow'),el.querySelector('#privacyBtn').closest('.settingsRow'),el.querySelector('.settingsCatalog')].map(el=>el.getBoundingClientRect().top));assert.ok(order[0]<order[1]&&order[1]<order[2]);await p.screenshot({path:'/tmp/happy-settings-preferences-first.png'});await p.locator('#settingsBack').click();
   await p.locator('#addBtn').click();const toggle=await p.locator('#addOverlay .toggle').boundingBox(),panel=await p.locator('#addOverlay .formPanel').boundingBox();assert.ok(Math.abs(toggle.x+toggle.width/2-panel.x-panel.width/2)<=1);
   const payment=await p.locator('#paymentField').boundingBox(),keypad=await p.locator('#keypad').boundingBox(),note=await p.locator('.noteField').boundingBox();assert.ok(payment.y+payment.height<=keypad.y);assert.ok(Math.abs(payment.x+payment.width-keypad.x-keypad.width)<=1);assert.ok(keypad.y-note.y-note.height<=45);
   await p.locator('#desc').focus();const centered=async()=>{const input=await p.locator('#desc').boundingBox(),field=await p.locator('.noteField').boundingBox();assert.ok(Math.abs(input.x+input.width/2-field.x-field.width/2)<=1)};await centered();assert.equal(await p.locator('#desc').evaluate(el=>el.selectionStart),0);assert.equal(await p.locator('#desc').evaluate(el=>el.tagName),'INPUT');assert.equal(await p.locator('#desc').inputValue(),'');await p.screenshot({path:'/tmp/happy-note-centered-empty.png'});
   await p.locator('#desc').fill('Gửi Ba');await centered();await p.setViewportSize({width:390,height:430});await centered();assert.equal(await p.locator('#addOverlay .formPanel').evaluate(el=>el.scrollHeight<=el.clientHeight+1),true);await p.screenshot({path:'/tmp/happy-note-centered-keyboard.png'});await p.locator('#desc').blur();await p.setViewportSize({width:320,height:568});
   // Simulate extra top/bottom insets to catch the mismatch missed by bare viewport tests.
   await p.addStyleTag({content:'#addOverlay .formPanel{padding-top:26px;padding-bottom:10px}.bottom{padding-bottom:44px}'});await p.evaluate(()=>updateEntryViewport());assert.equal(await p.locator('#addOverlay .formPanel').evaluate(el=>el.scrollHeight<=el.clientHeight+1),true);assert.equal(await p.locator('#addOverlay .formPanel').evaluate(el=>getComputedStyle(el).overflowY),'hidden');assert.equal(await p.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');assert.deepEqual(e,[]);await p.close();
  }
  // A 12px gutter separates each revealed action; reversing a swipe closes it.
  {
   const {page:p,errors:e}=await boot(browser);const row=p.locator('.tx[data-tx-id="2"]');
   const swipe=async(dx,dy=0)=>row.evaluate((target,{dx,dy})=>{target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[new Touch({identifier:1,target,clientX:180,clientY:280})]}));target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target,clientX:180+dx,clientY:280+dy})]}));target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[new Touch({identifier:1,target,clientX:180+dx,clientY:280+dy})]}))},{dx,dy});
   const settled=async(x)=>p.waitForFunction(x=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.tx[data-tx-id="2"]')).transform).m41-x)<1,x);
   await swipe(110);await settled(100);let action=await row.locator('..').locator('.txSwipeEdit').boundingBox(),content=await row.boundingBox();assert.ok(content.x-action.x-action.width>=11);
   await swipe(-100);await settled(0);assert.equal(await p.locator('#editTxOverlay').isVisible(),false);await swipe(5);await settled(0);await swipe(-110);await settled(-100);action=await row.locator('..').locator('.txSwipeDelete').boundingBox();content=await row.boundingBox();assert.ok(action.x-content.x-content.width>=11);assert.deepEqual(e,[]);await p.close();
  }
  // The month total stays fixed directly above navigation as history scrolls.
  {
   const {page:p,errors:e}=await boot(browser);await p.evaluate(async()=>{for(let i=0;i<40;i++)fixture.rows.push({...fixture.rows[0],id:'scroll-'+i});await refresh()});
   assert.equal(await p.locator('#historyTab').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');const total=p.locator('.historySummary'),tabs=p.locator('.tabbar'),before=await total.boundingBox(),nav=await tabs.boundingBox();assert.ok(Math.abs(nav.y-(before.y+before.height))<=9);await p.evaluate(()=>scrollTo(0,600));await p.waitForFunction(()=>scrollY>200);const after=await total.boundingBox();assert.ok(Math.abs(after.y-before.y)<1);await p.screenshot({path:'/tmp/happy-history-fixed-total.png'});
   await p.locator('#addBtn').click();assert.equal(await total.isVisible(),false);await p.locator('#desc').focus();assert.equal(await p.locator('#desc').inputValue(),'');assert.equal(await p.locator('#desc').evaluate(el=>el.selectionStart),0);assert.equal(await p.locator('#desc').evaluate(el=>getComputedStyle(el).textAlign),'left');assert.equal(await p.locator('#desc').getAttribute('placeholder'),'Ghi chú');await p.locator('#desc').blur();await p.locator('#statsTab').click();assert.equal(await total.isVisible(),false);await p.locator('#historyTab').click();assert.equal(await total.isVisible(),true);assert.deepEqual(e,[]);await p.close();
  }
  // Swipe directions reveal independent actions; deleting still requires confirmation.
  {
   const {page:p,errors:e}=await boot(browser);
   const row=p.locator('.tx[data-tx-id="2"]');
   const swipe=async(dx)=>row.evaluate((target,dx)=>{target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[new Touch({identifier:1,target,clientX:180,clientY:280})]}));target.dispatchEvent(new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target,clientX:180+dx,clientY:282})]}));target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[new Touch({identifier:1,target,clientX:180+dx,clientY:282})]}))},dx);
   if(engine===chromium){const cdp=await p.context().newCDPSession(p),box=await row.boundingBox(),y=box.y+box.height/2;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:160,y}]});for(const x of [180,210,240,270])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}else await swipe(100);const wrapper=row.locator('..');assert.equal(await wrapper.getAttribute('data-action'),'edit');assert.equal(await wrapper.locator('.txSwipeEdit').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(48, 85, 128)');assert.ok(Math.abs((await wrapper.locator('.txSwipeEdit').boundingBox()).height-(await row.boundingBox()).height)<=1);await p.waitForFunction(()=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.tx[data-tx-id="2"]')).transform).m41-100)<1);await p.screenshot({path:'/tmp/happy-swipe-edit.png'});assert.equal(await p.locator('#editTxOverlay').isVisible(),false);await wrapper.locator('.txSwipeEdit').click();assert.equal(await p.locator('#editTxAmount').evaluate(el=>el===document.activeElement),true);await p.locator('#closeEditTx').click();
   await swipe(-100);assert.equal(await wrapper.getAttribute('data-action'),'delete');assert.equal(await wrapper.locator('.txSwipeDelete').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 69, 58)');await p.waitForFunction(()=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.tx[data-tx-id="2"]')).transform).m41+100)<1);await p.screenshot({path:'/tmp/happy-swipe-delete.png'});await wrapper.locator('.txSwipeDelete').click();assert.equal(await row.count(),1);
   await p.locator('#addBtn').click();assert.equal(await p.locator('#saveTx').isEnabled(),false);await p.locator('#keypad [data-key="1"]').click();assert.equal(await p.locator('#saveTx').isEnabled(),true);await p.locator('#keypad [data-key="backspace"]').click();assert.equal(await p.locator('#saveTx').isEnabled(),false);await p.locator('#amount').fill('0');assert.equal(await p.locator('#saveTx').isEnabled(),false);assert.deepEqual(e,[]);await p.close();
  }

  // Search spans years, accents, localized categories and every owner-filtered page.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.evaluate(()=>fixture.rows.push(
    {id:'shoe-old',user_id:'fixture',year:2025,month:3,txn_date:'2025-03-10',description:'Giày dép Onitsuka',expense:1200000,income:0,source:'sheet'},
    {id:'shoe-now',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-10',description:'Giày dép Nike',expense:800000,income:0,source:'app'},
    {id:'shoe-undated',user_id:'fixture',year:2025,month:4,txn_date:null,description:'Giày dép <img src=x onerror=alert(1)>',expense:300000,income:0,source:'sheet'},
    {id:'shoe-foreign',user_id:'other',year:2025,month:3,txn_date:'2025-03-10',description:'Giày dép other',expense:9999999,income:0,source:'sheet'},
    {id:'opening-search',user_id:'fixture',year:2025,month:3,txn_date:'2025-03-01',description:'Đầu tháng',income:9000000,expense:0,source:'sheet'}
   ));
   const initial=await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length}));
   await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('  GIAY  ');await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='3');assert.match(await p.locator('#searchTotal').innerText(),/2.300.000/);assert.equal(await p.locator('#searchPeriod').inputValue(),'all');assert.equal(await p.locator('#searchResults img').count(),0);assert.match(await p.locator('#searchResults').innerText(),/Chưa rõ ngày/);assert.equal(await p.locator('[data-search-id="shoe-foreign"]').count(),0);assert.deepEqual(await p.evaluate(()=>({year:currentYear,month:current,inserts:fixture.inserts.length})),initial);
   for(const width of [320,390]){await p.setViewportSize({width,height:844});assert.equal(await p.locator('.searchPanel').evaluate(el=>el.scrollWidth<=el.clientWidth),true);}await p.setViewportSize({width:390,height:844});await p.screenshot({path:'/tmp/happy-search-all.png'});
   await p.locator('#searchPeriod').selectOption('year:2025');assert.equal(await p.locator('#searchCount').innerText(),'2');assert.match(await p.locator('#searchTotal').innerText(),/1.500.000/);
   await p.locator('#searchPeriod').selectOption('month');assert.equal(await p.locator('#searchCount').innerText(),'1');assert.match(await p.locator('#searchTotal').innerText(),/800.000/);
   await p.locator('#searchPeriod').selectOption('custom');await p.locator('#searchFrom').fill('2025-01-01');await p.locator('#searchTo').fill('2025-12-31');assert.equal(await p.locator('#searchCount').innerText(),'1');assert.match(await p.locator('#searchTotal').innerText(),/1.200.000/);await p.locator('#searchFrom').fill('2026-01-01');assert.match(await p.locator('#searchResults').innerText(),/Ngày bắt đầu/);assert.equal(await p.locator('#searchSummary').isVisible(),false);
   await p.locator('#searchPeriod').selectOption('all');await p.locator('#transactionSearch').fill('onitsuka giay');assert.equal(await p.locator('#searchCount').innerText(),'1');await p.locator('#transactionSearch').fill('mua sam');assert.equal(await p.locator('#searchCount').innerText(),'3');await p.locator('#transactionSearch').fill('shopping');assert.equal(await p.locator('#searchCount').innerText(),'3');await p.locator('#transactionSearch').fill('so du dau thang');assert.equal(await p.locator('#searchCount').innerText(),'0');await p.locator('#transactionSearch').fill('zz_no_match');assert.match(await p.locator('#searchResults').innerText(),/Không có giao dịch phù hợp/);
   await p.locator('#transactionSearch').fill('giay');await p.locator('[data-search-id="shoe-undated"]').click();assert.equal(await p.locator('#editTxDate').inputValue(),'');await p.locator('#editTxAmount').fill('350000');await p.locator('#saveEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.getElementById('searchTotal').textContent.includes('2.350.000'));assert.deepEqual(await p.evaluate(()=>{const row=fixture.rows.find(row=>row.id==='shoe-undated');return {year:row.year,month:row.month,date:row.txn_date}}),{year:2025,month:4,date:null});
   p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());await p.locator('[data-search-id="shoe-now"]').click();await p.locator('#deleteEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='2');assert.match(await p.locator('#searchTotal').innerText(),/1.550.000/);
   await p.locator('#searchClear').click();assert.equal(await p.locator('#transactionSearch').inputValue(),'');assert.equal(await p.locator('#searchSummary').isVisible(),false);await p.locator('#searchBack').click();await p.locator('#app .settingsOpen').click();await p.locator('#languageSelect').selectOption('en');await p.locator('#settingsBack').click();await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('shopping');await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='2');assert.equal(await p.locator('#searchTitle').innerText(),'Search');assert.match(await p.locator('#searchResults').innerText(),/Shopping/);assert.match(await p.locator('#searchResults').innerText(),/Giày dép Onitsuka/);await p.screenshot({path:'/tmp/happy-search-english.png'});
   await p.locator('#searchBack').click();await p.locator('#app .settingsOpen').click();await p.locator('#privacyBtn').click();await p.locator('#settingsBack').click();await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('giay');await p.waitForFunction(()=>document.getElementById('searchTotal').textContent.includes('1.550.000'));assert.ok((await p.locator('.searchResultAmount').allTextContents()).every(x=>x!=='••••••'));await p.locator('#transactionSearch').fill('luong');assert.equal(await p.locator('.searchResultAmount').innerText(),'••••••');assert.deepEqual(e,[]);await p.close();
  }
  {
   const {page:p,errors:e}=await boot(browser);await p.evaluate(()=>{fixture.rows=Array.from({length:650},(_,i)=>({id:'search-page-'+i,user_id:'fixture',year:2025,month:3,txn_date:'2025-03-10',description:i===649?'Giày cuối danh sách':'Other entry '+i,expense:1000,income:0,source:'sheet'}))});await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('giay');await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='1');assert.equal(await p.locator('[data-search-id="search-page-649"]').count(),1);assert.ok(await p.evaluate(()=>fixture.reads.some(r=>r.table==='transactions'&&r.start===500)));await p.locator('#searchBack').click();
   await p.evaluate(()=>fixture.failRead=true);await p.locator('#searchOpen').click();await p.locator('#searchRetry').waitFor({state:'visible'});assert.equal(await p.locator('#searchSummary').isVisible(),false);await p.evaluate(()=>fixture.failRead=false);await p.locator('#searchRetry').click();await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='1');assert.deepEqual(e,[]);await p.close();
  }


  // Search must not scroll or rubber-band the ledger behind short results.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.evaluate(()=>fixture.rows.push({id:'scroll-shoe',user_id:'fixture',year:2025,month:3,txn_date:'2025-03-10',description:'Giày dép',expense:1200000,income:0,source:'sheet'}));
   const previousY=await p.evaluate(()=>{window.scrollTo(0,160);const y=window.scrollY;document.getElementById('searchOpen').click();return y});
   await p.locator('#transactionSearch').fill('giay');await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='1');
   for(const [width,height] of [[320,568],[390,430],[390,844]]){
    await p.setViewportSize({width,height});assert.equal(await p.locator('#searchResults').evaluate(el=>el.scrollHeight<=el.clientHeight+1),true,'Short results must fit without a scrollbar');assert.equal(await p.locator('.searchPanel').evaluate(el=>el.scrollHeight<=el.clientHeight+1),true);
    const prevented=await p.locator('#searchResults').evaluate(el=>{el.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target:el,clientX:160,clientY:350})]}));const move=new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[new Touch({identifier:1,target:el,clientX:162,clientY:440})]});el.dispatchEvent(move);el.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[]}));return move.defaultPrevented});assert.equal(prevented,true,'A vertical pull over short results must not expose the ledger');assert.equal(await p.evaluate(()=>window.scrollY),0);assert.equal(await p.locator('.searchPanel').evaluate(el=>el.style.transform),'');
   }
   await p.setViewportSize({width:390,height:844});await p.screenshot({path:'/tmp/happy-search-scroll-locked.png'});
   await p.locator('.searchPanel').evaluate(el=>{const send=(type,x,y)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'?[]:[new Touch({identifier:2,target:el,clientX:x,clientY:y})]}));send('touchstart',3,180);send('touchmove',150,182);send('touchend',150,182)});await p.locator('#searchOverlay').waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>window.scrollY),previousY);assert.equal(await p.locator('#searchOpen').evaluate(el=>el===document.activeElement),false);await p.screenshot({path:'/tmp/happy-search-back-no-halo.png'});
   await p.locator('#searchOpen').click();await p.locator('#transactionSearch').press('Escape');assert.equal(await p.locator('#searchOpen').evaluate(el=>el===document.activeElement),true);assert.equal(await p.locator('#searchOpen').evaluate(el=>getComputedStyle(el).outlineWidth),'2px');
   await p.evaluate(()=>fixture.rows=Array.from({length:80},(_,i)=>({id:'scroll-'+i,user_id:'fixture',year:2025,month:3,txn_date:'2025-03-10',description:'Giày dép '+i,expense:1000,income:0,source:'sheet'})));await p.locator('#searchOpen').click();await p.locator('#transactionSearch').fill('giay');await p.waitForFunction(()=>document.getElementById('searchCount').textContent==='80');assert.equal(await p.locator('#searchResults').evaluate(el=>el.scrollHeight>el.clientHeight),true);const resultBox=await p.locator('#searchResults').boundingBox();await p.mouse.move(resultBox.x+resultBox.width/2,resultBox.y+Math.min(80,resultBox.height/2));if(engine===webkit)await p.locator('#searchResults').evaluate(el=>el.scrollBy(0,350));else await p.mouse.wheel(0,350);await p.waitForFunction(()=>document.getElementById('searchResults').scrollTop>0);assert.equal(await p.evaluate(()=>window.scrollY),0);assert.deepEqual(e,[]);await p.close();
  }


  // Imported rows without a day belong in full-month totals, but cannot establish same-day spending.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.evaluate(async()=>{
    fixture.rows.push({id:'archive-undated',user_id:'fixture',year:2025,month:3,txn_date:null,description:'Giày dép cũ',expense:1000000,income:0,source:'sheet'});
    fixture.rows.push({id:'archive-dated',user_id:'fixture',year:2025,month:3,txn_date:'2025-03-03',description:'Giày dép mới',expense:200000,income:0,source:'sheet'});
    currentYear=2025;current=3;await refresh();
   });
   assert.match(await p.locator('#historyTotal').innerText(),/1.200.000/);
   assert.match(await p.locator('#dailyExpense').innerText(),/38.710/);
   await p.locator('#statsTab').click();await p.waitForFunction(()=>document.getElementById('overviewStats').textContent.includes('1.200.000'));
   assert.match(await p.locator('#categoryChart').innerText(),/1.200.000/);
   await p.locator('#categoryChart [data-chart-category="Mua sắm"]').click();
   assert.equal(await p.locator('.categoryTxRow').count(),2);assert.match(await p.locator('.categoryTxList').innerText(),/Chưa rõ ngày/);
   await p.locator('#categoryBack').click();
   const partial=await p.evaluate(()=>expenseThroughDay(fixture.rows.filter(r=>r.month===3&&r.year===2025),4));
   assert.equal(partial,null);
   await p.screenshot({path:'/tmp/happy-archive-full-month.png'});
   assert.deepEqual(e,[]);await p.close();
  }


  // Comparison uses the latest available earlier balance without date labels.
  {
   const {page:p,errors:e}=await boot(browser,{date:'2026-11-12T14:00:00+07:00'});
   await p.evaluate(async()=>{
    fixture.rows=[
     {id:'prior-early',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-02',description:'Expense',expense:100000,income:0,source:'app'},
     {id:'prior-late',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-20',description:'Expense',expense:200000,income:0,source:'app'},
     {id:'current-early',user_id:'fixture',year:2026,month:11,txn_date:'2026-11-03',description:'Expense',expense:50000,income:0,source:'app'},
     {id:'current-late',user_id:'fixture',year:2026,month:11,txn_date:'2026-11-09',description:'Expense',expense:30000,income:0,source:'app'}];
    fixture.statuses=[
     {user_id:'fixture',year:2026,month:9,start_balance:2000000,bank_balance:1500000,bank_balance_date:'2026-09-30'},
     {user_id:'fixture',year:2026,month:10,start_balance:2000000,bank_balance:1200000,bank_balance_date:'2026-10-29',balance_checkpoint:{version:1,bank:{date:'2026-10-29',amount:1200000,basis:-300000}}},
     {user_id:'fixture',year:2026,month:11,start_balance:1200000,bank_balance:900000,bank_balance_date:'2026-11-07',balance_checkpoint:{version:1,bank:{date:'2026-11-07',amount:900000,basis:-50000}}}];
    currentYear=2026;current=11;await refresh();
   });
   await p.locator('#statsTab').click();await p.locator('.comparisonTable').waitFor();
   assert.equal(await p.locator('.comparisonBalanceDates,.comparisonBalanceNote').count(),0);
   const bank=p.locator('.comparisonRow').filter({hasText:'Trong ngân hàng'}),food=p.locator('.comparisonRow').filter({hasText:'Chênh lệch ăn uống'});
   assert.match(await bank.innerText(),/870.000[\s\S]*1.500.000/);
   assert.match(await food.innerText(),/250.000[\s\S]*500.000/);
   assert.equal(await bank.locator('.trendBad').count(),1);
   assert.equal(await food.locator('.trendGood').count(),1);
   assert.equal((await bank.locator('.comparisonArrow').allTextContents()).join('').trim(),'↓');

   assert.equal(await p.locator('#overviewDetails').innerText().then(s=>s.includes('chưa đủ dữ liệu')),false);
   const book=p.locator('.comparisonRow').filter({hasText:'Còn lại theo sổ'});
   assert.match(await book.innerText(),/1.120.000[\s\S]*1.900.000/,'book remains a strict same-day comparison');
   for(const width of [320,390]){
    await p.setViewportSize({width,height:844});
    await p.locator('#overviewDetails').evaluate(el=>{const panel=el.closest('.summaryPanel');panel.scrollTop+=el.getBoundingClientRect().top-panel.getBoundingClientRect().top-16});
    assert.equal(await p.locator('#summaryOverlay .summaryPanel').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await p.screenshot({path:'/tmp/happy-recorded-balances-'+engine.name()+'-'+width+'.png'});
   }
   await p.locator('#summaryOverlay .settingsOpen').click();await p.locator('#privacyBtn').click();await p.locator('#settingsBack').click();
   assert.ok((await bank.locator('.comparisonAmount').allTextContents()).every(s=>s.includes('••••••')));
   assert.ok((await food.locator('.comparisonAmount').allTextContents()).every(s=>!s.includes('••••••')));
   await p.clock.setFixedTime(new Date('2026-11-30T14:00:00+07:00'));await p.evaluate(async()=>{await refresh();await renderMonthlyOverview()});
   assert.equal(await p.locator('.comparisonBalanceDates').count(),0,'comparison keeps the same clean table when both dates have a basis');
   assert.deepEqual(e,[]);await p.close();
  }

  // Privacy masks income and balances, while spending and pay-later remain readable.
  {
   const {page:p,errors:e}=await boot(browser);
   await p.evaluate(async()=>{fixture.rows.push({id:'private-later',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-12',description:'Mua giày trả sau',expense:600000,income:0,source:'app_pay_later',payment_method:'pay_later'});await refresh()});
   await p.locator('#app .settingsOpen').click();await p.locator('#privacyBtn').click();await p.locator('#settingsBack').click();
   for(const id of ['bankHero','remain','savingsBalance','sendWife','startBalance'])assert.equal(await p.locator('#'+id).innerText(),'••••••');
   for(const id of ['foodDifference','payLaterTotal','historyTotal','dailyExpense'])assert.notEqual(await p.locator('#'+id).innerText(),'••••••');assert.match(await p.locator('#historyTotal').innerText(),/900.000/);assert.match(await p.locator('#payLaterTotal').innerText(),/600.000/);assert.equal(await p.locator('.payLaterCard .asOf').count(),0);assert.equal(await p.locator('.tx[data-tx-id="3"] .txAmt').innerText(),'••••••');assert.match(await p.locator('.tx[data-tx-id="2"] .txAmt').innerText(),/250.000/);
   await p.locator('#statsTab').click();await p.waitForFunction(()=>document.querySelector('.comparisonTable'));assert.equal(await p.locator('#overviewDetails .statBox').filter({hasText:'Thu nhập thực'}).locator('.statValue').innerText(),'••••••');assert.match(await p.locator('#overviewStats').innerText(),/900.000/);assert.equal(await p.locator('.payLaterOverview .statNote').count(),0);assert.match(await p.locator('.payLaterOverview .statValue').innerText(),/600.000/);
   for(const name of ['Còn lại theo sổ','Trong ngân hàng'])assert.ok((await p.locator('.comparisonRow').filter({hasText:name}).locator('.comparisonAmount').allTextContents()).every(x=>x.includes('••••••')));
   for(const name of ['Đã chi','Chi trung bình/ngày','Chênh lệch ăn uống'])assert.ok((await p.locator('.comparisonRow').filter({hasText:name}).locator('.comparisonAmount').allTextContents()).every(x=>!x.includes('••••••')));
   for(const theme of ['dark','light']){
    await p.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);const accent=await p.locator('.paceSummary strong').evaluate(el=>getComputedStyle(el).color);assert.equal(await p.locator('.comparisonAmount.trendGood').first().evaluate(el=>getComputedStyle(el).color),accent);const bad=await p.locator('.comparisonAmount.trendBad').first().evaluate(el=>getComputedStyle(el).color);assert.notEqual(bad,accent);await p.locator('#overviewDetails').evaluate(el=>{const panel=el.closest('.summaryPanel');panel.scrollTop+=el.getBoundingClientRect().top-panel.getBoundingClientRect().top-16});await p.screenshot({path:`/tmp/happy-privacy-comparison-${theme}.png`});
   }
   await p.evaluate(async()=>{fixture.rows=[{id:'equal-now',user_id:'fixture',year:2026,month:10,txn_date:'2026-10-10',description:'Expense',expense:100000,income:0,source:'app'},{id:'equal-before',user_id:'fixture',year:2026,month:9,txn_date:'2026-09-10',description:'Expense',expense:100000,income:0,source:'app'}];await refresh();await renderMonthlyOverview()});assert.equal(await p.locator('.comparisonTrend').innerText(),'Chi không đổi');assert.equal(await p.locator('.comparisonTrend').evaluate(el=>el.classList.contains('trendGood')||el.classList.contains('trendBad')),false);assert.deepEqual(e,[]);await p.close();
  }

  // Editing selects the amount immediately, and delegates native keyboards to OS inputs.
  {
   const {page:p,errors:e}=await boot(browser);await p.locator('.tx[data-tx-id="2"]').press('Enter');
   const sheet=p.locator('#editTxOverlay .formPanel');await sheet.waitFor({state:'visible'});assert.equal(await p.locator('#editTxOverlay').getAttribute('data-input-mode'),'amount');assert.equal(await p.locator('#editKeypad').count(),0);assert.equal(await p.locator('#editTxAmount').evaluate(el=>el===document.activeElement),true);assert.equal(await p.locator('#editTxName').evaluate(el=>el===document.activeElement),false);
   assert.deepEqual(await p.locator('#editTxAmount').evaluate(el=>[el.selectionStart,el.selectionEnd]),[0,6]);const box=await sheet.boundingBox();assert.ok(box.y>200,'idle sheet should leave the previous screen visible');assert.equal(await p.locator('#closeEditTx').innerText(),'Hủy');assert.equal(await p.locator('#saveEditTx').innerText(),'Lưu');await p.screenshot({path:'/tmp/happy-edit-idle.png'});
   await p.locator('#editTxName').click();await p.locator('#editTxName').fill('Ghi chú đang sửa');assert.equal(await p.locator('#editTxOverlay').getAttribute('data-input-mode'),'note');assert.equal(await p.locator('#editTxName').getAttribute('inputmode'),'text');assert.ok(await p.locator('#editTxName').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=16);
   await p.setViewportSize({width:390,height:430});await p.locator('#saveEditTx').scrollIntoViewIfNeeded();assert.equal(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth),true);await p.screenshot({path:'/tmp/happy-edit-note.png'});
   await p.locator('#editTxAmount').click();assert.equal(await p.locator('#editTxOverlay').getAttribute('data-input-mode'),'amount');assert.equal(await p.locator('#editTxAmount').getAttribute('inputmode'),'numeric');await p.locator('#editTxAmount').fill('350000');assert.equal(await p.locator('#editTxAmount').inputValue(),'350000');await p.screenshot({path:'/tmp/happy-edit-number.png'});
   await p.locator('#closeEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>fixture.rows.find(x=>x.id==='2').expense),250000);assert.equal(await p.evaluate(()=>fixture.rows.find(x=>x.id==='2').description),'Tennis');
   await p.setViewportSize({width:390,height:844});await p.locator('.tx[data-tx-id="2"]').press('Enter');assert.equal(await p.locator('#editTxName').inputValue(),'Tennis');assert.equal(await p.locator('#editTxAmount').inputValue(),'250000');assert.equal(await p.locator('#editTxOverlay').getAttribute('data-input-mode'),'amount');await p.locator('#editTxName').fill('Đã sửa ghi chú');await p.locator('#editTxAmount').fill('350000');await p.locator('#saveEditTx').click();await p.locator('#editTxOverlay').waitFor({state:'hidden'});assert.equal(await p.evaluate(()=>fixture.rows.find(x=>x.id==='2').expense),350000);assert.equal(await p.evaluate(()=>fixture.rows.find(x=>x.id==='2').description),'Đã sửa ghi chú');assert.deepEqual(e,[]);await p.close();
  }
  for(const [width,height] of [[320,568],[390,667],[390,844],[430,932]]){
   const {page:p}=await boot(browser,{width,height});await p.screenshot({path:'/tmp/happy-history-'+width+'-'+height+'.png'});await p.locator('#addBtn').click();await p.locator('#amount').evaluate(e=>e.blur());
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(await p.locator('#addOverlay .formPanel').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
   assert.equal(await p.locator('#addOverlay .formPanel').evaluate(e=>e.scrollHeight<=e.clientHeight+1),true,'entry should fit without vertical scroll at '+width+'×'+height);assert.equal(await p.locator('#addOverlay .formPanel').evaluate(e=>e.scrollTop),0);
   const save=await p.locator('#saveTx').boundingBox(),nav=await p.locator('#bottom').boundingBox();assert.ok(save.y+save.height<=nav.y+1,'save button must stay above navigation');
   await p.screenshot({path:'/tmp/happy-entry-'+width+'.png'});
   await p.locator('#statsTab').click();await p.waitForFunction(()=>document.querySelector('[data-chart-category]'));await p.locator('#summaryOverlay .summaryPanel').evaluate(e=>e.scrollTop=0);await p.screenshot({path:'/tmp/happy-stats-'+width+'-'+height+'.png'});await p.close();
  }
  console.log(engine.name()+': PASS — entry, double-save, income, errors, edit, drilldown, projection, paginated CSV, deep link/login, rollover, 320–430px layouts');await browser.close();
 }
})().catch(e=>{console.error(e);process.exit(1)});








