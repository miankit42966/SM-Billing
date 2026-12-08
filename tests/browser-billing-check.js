'use strict';

// Run with `node tests/browser-billing-check.js` on a Windows PC with Chrome.
// Fixtures exercise the frontend without writing shop records.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const express=require('express');
const {setTimeout:delay}=require('node:timers/promises');

const root=path.join(__dirname,'..');
const app=express();
app.use(express.json());
const settings={
  shop_name:'SM ENTERPRISES',owner_name:'Test owner',shop_gstin:'TEST',default_gst:18,
  phones:'12345',address:'Example locality',services:[],
  terms:['Example terms'],bank_name:'City Bank'
};
const items=Array.from({length:30},(_,index)=>({
  description:`Fixture item ${index+1}`,
  qty:1,rate:10,amount:10,unit:'Nos'
}));
let saved;
let savedSettings;
let shutdownRequests=0;
app.get('/api/session',(_,res)=>res.json({csrf:'fixture'}));
app.get('/api/settings',(_,res)=>res.json(settings));
app.put('/api/settings',(req,res)=>{
  savedSettings=req.body;
  Object.assign(settings,savedSettings);
  res.json({ok:true});
});
app.post('/api/settings/shutdown',(_,res)=>{shutdownRequests++;res.status(202).json({ok:true});});
const itemFixtures=[
  {id:10,name:'Catalog Item',active:1,default_rate:0.15,unit:'Nos'},
  {id:11,name:'Retired Item',active:0,default_rate:10,unit:'Nos'}
];
app.get('/api/items',(req,res)=>res.json(itemFixtures.filter(item=>Boolean(item.active)===(req.query.status!=='deactive'))));
const customerFixture={id:20,name:'Old Customer',active:1,phone:'555',address:'Old address',state:'Maharashtra'};
let slowCustomerSearchStarted=false;
let slowCustomerSearchFinished=false;
app.get('/api/customers',async(req,res)=>{
  const query=String(req.query.q||'').toLowerCase();
  const rows=[customerFixture,{id:21,name:'Disabled Customer',active:0,phone:'111'}]
    .filter(row=>Boolean(row.active)===(req.query.status!=='deactive')&&row.name.toLowerCase().includes(query));
  if(query==='old'){
    slowCustomerSearchStarted=true;
    await delay(600);
    slowCustomerSearchFinished=true;
  }
  res.json(rows);
});
app.put('/api/customers/20',(req,res)=>{Object.assign(customerFixture,req.body);res.json({ok:true});});
app.get('/api/dashboard',(_,res)=>res.json({stats:{total_bills:0},recent:[]}));
app.get('/api/bills',(_,res)=>res.json([]));
app.get('/api/quotations',(_,res)=>res.json([]));
app.get('/api/reports',(_,res)=>res.json({daily:[],totals:{sales:0,gst:0,payments:0,pending:0}}));
app.get('/api/bills/:id',(req,res)=>res.json({
  bill_no:'FIX-001',bill_date:'2026-12-07',customer_name:'Example Customer',
  customer_address:'Virar City, India',grand_total:300,subtotal:300,amount_words:'Fifty rupees only',
  items:req.params.id==='31'?[...items.slice(0,9),{...items[9],description:'Long item description '.repeat(20)}]:items.slice(0,Number(req.params.id)),
  payments:[]
}));
app.post('/api/bills',(req,res)=>{saved=req.body;res.status(201).json({id:1,bill_no:'FIX-001'});});
app.get('/invoice-reference.jpg',(_,res)=>res.sendFile(path.join(root,'reference','bill.jpeg')));
app.use(express.static(path.join(root,'public')));

async function until(check){
  for(let attempt=0;attempt<100;attempt++){
    const result=await check().catch(()=>null);
    if(result)return result;
    await delay(100);
  }
  throw new Error('Browser check timed out.');
}

(async()=>{
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'sm-browser-test-'));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const chromePath=process.env.SM_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const chrome=spawn(chromePath,['--headless=new','--no-first-run','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore',windowsHide:true});
  let socket;
  try{
    const portFile=await until(()=>fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8'));
    const targets=await fetch(`http://127.0.0.1:${portFile.split('\n')[0]}/json/list`).then(r=>r.json());
    socket=new WebSocket(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
    let next=0;
    const pending=new Map();
    socket.onmessage=event=>{
      const response=JSON.parse(event.data);
      const request=pending.get(response.id);
      if(!request)return;
      pending.delete(response.id);
      if(response.error)request.reject(new Error(response.error.message));
      else request.resolve(response.result);
    };
    const send=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++next;
      pending.set(id,{resolve,reject});
      socket.send(JSON.stringify({id,method,params}));
    });
    const evaluate=async expression=>{
      const response=await send('Runtime.evaluate',{expression,returnByValue:true});
      if(response.exceptionDetails)throw new Error(response.exceptionDetails.exception?.description||'Browser script failed');
      return response.result.value;
    };
    const open=url=>send('Page.navigate',{url:base+url});
    const pdfPages=async()=>{
      const pdf=await send('Page.printToPDF',{preferCSSPageSize:true,printBackground:true});
      return (Buffer.from(pdf.data,'base64').toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length;
    };

    await open('/print.html?blank=1');
    await until(()=>evaluate("document.querySelector('.reference-page img')?.naturalWidth > 0 && !document.querySelector('#printBill').disabled"));
    const blankArtwork=await evaluate("document.querySelector('.reference-page img').src");
    assert.equal(await pdfPages(),1);
    for(const [id,count,pages] of [[1,1,1],[10,10,1],[11,11,1],[12,12,2],[25,25,2],[26,26,2],[30,30,2],[31,10,2]]){
      await open('/print.html?id='+id);
      await until(()=>evaluate(`!document.querySelector('#printBill')?.disabled && document.querySelector('[data-field=grand-total]')!==null && location.search==='?id=${id}'`));
      const artworkByPage=await evaluate("Array.from(document.querySelectorAll('.reference-page'),page=>Array.from(page.querySelectorAll('img'),img=>img.src))");
      assert.equal(artworkByPage.length,pages);
      assert.ok(artworkByPage.every(images=>images.length&&images.every(source=>source===blankArtwork)));
      assert.equal(await evaluate("document.querySelectorAll('[data-field=grand-total]').length"),1);
      assert.equal(await evaluate("document.querySelectorAll('[data-field=line-number]').length"),count);
      assert.equal(await evaluate("document.querySelector('[data-field=customer-name]').textContent"),'Example Customer');
      const printedPages=await evaluate(`Array.from(document.querySelectorAll('.reference-page'),page=>({
        bill:page.querySelector('[data-field=bill-number]').textContent,
        customer:page.querySelector('[data-field=customer-name]').textContent,
        lines:Array.from(page.querySelectorAll('[data-field=line-number]'),field=>Number(field.textContent)),
        descriptionRows:page.querySelectorAll('[data-field=description]').length,
        hasSettlement:Boolean(page.querySelector('[data-field=grand-total]'))
      }))`);
      assert.deepEqual(printedPages.flatMap(page=>page.lines),Array.from({length:count},(_,index)=>index+1));
      assert.ok(printedPages.every(page=>page.bill==='FIX-001'&&page.customer==='Example Customer'&&page.descriptionRows<=25));
      assert.deepEqual(printedPages.map(page=>page.hasSettlement),Array.from({length:pages},(_,index)=>index===pages-1));
      if(id===11)assert.equal(printedPages[0].lines.at(-1),11);
      if(id===12){
        assert.equal(printedPages[0].lines.at(-1),12);
        assert.equal(printedPages[1].descriptionRows,0);
      }
      if(id===25)assert.equal(printedPages[0].lines.length,25);
      if(id===26)assert.deepEqual(printedPages[1].lines,[26]);
      if(id===31)assert.ok(printedPages[0].descriptionRows>10,'Wrapped description must consume extra rows on the same page');
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.reference-page .field')).every(field=>{
        const letters=[...field.querySelectorAll('.dotted-letter')];
        return letters.length===(field.textContent.match(/i/g)||[]).length&&letters.every(letter=>{
          const stem=getComputedStyle(letter,'::before');
          const dot=getComputedStyle(letter,'::after');
          return letter.textContent==='i'&&stem.webkitTextStrokeWidth===getComputedStyle(field).webkitTextStrokeWidth&&
            parseFloat(dot.borderTopWidth)>0&&dot.top!=='auto'&&dot.clipPath==='none';
        });
      })`));
      assert.equal(await pdfPages(),pages);
      if(id===Number(process.env.SM_BILL_SCREENSHOT_ID||1)&&process.env.SM_BILL_SCREENSHOT){
        await send('Emulation.setDeviceMetricsOverride',{width:1000,height:1230,deviceScaleFactor:1,mobile:false});
        const shot=await send('Page.captureScreenshot');
        await fs.writeFile(process.env.SM_BILL_SCREENSHOT,Buffer.from(shot.data,'base64'));
      }
    }

    await open('/');
    await until(()=>evaluate("document.querySelector('#content')?.textContent.includes('Quick Actions')"));
    for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
      await send('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1,mobile:false});
      for(const page of ['bills','quotations','customers','items','reports']){
        await evaluate(`navigate('${page}')`);
        const layout=await evaluate(`(() => {
          const toolbar=document.querySelector('#content .toolbar');
          const controls=[...toolbar.querySelectorAll('input,select,button,a')].map(node=>node.getBoundingClientRect());
          const centers=controls.map(box=>box.top+box.height/2);
          return {aligned:Math.max(...centers)-Math.min(...centers)<2,
            fits:toolbar.scrollWidth<=toolbar.clientWidth+1,
            contained:toolbar.getBoundingClientRect().right<=innerWidth+1};
        })()`);
        assert.ok(layout.aligned&&layout.contained,`${page} toolbar at ${viewport.width}px: ${JSON.stringify(layout)}`);
        if(viewport.width===1440)assert.ok(layout.fits,`${page} toolbar must fit on desktop`);
      }
    }
    await send('Emulation.clearDeviceMetricsOverride');
    const assertFieldHints=async selector=>{
      const missing=await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
        .filter(field=>{
          const hint=document.getElementById(field.getAttribute('aria-describedby'));
          return !/likhein|daalein|dhoondein|chunein|karein/i.test(field.placeholder||hint?.textContent||field.title);
        }).map(field=>field.id||field.name||field.className)`);
      assert.deepEqual(missing,[]);
    };
    await assertFieldHints('#loginPassword');
    await evaluate("document.querySelector('[data-page=bill]').click()");
    await until(()=>evaluate("Boolean(document.querySelector('#customerName'))"));
    assert.equal(await evaluate("document.querySelector('#customerList option[value=\"Disabled Customer\"]')"),null);
    assert.equal(await evaluate("document.querySelector('#itemList option[value=\"Retired Item\"]')"),null);
    await assertFieldHints('#content input, #content select, #content textarea');
    await evaluate(`(() => {
      const change=(selector,value)=>{
        const input=document.querySelector(selector);
        input.value=value;
        input.dispatchEvent(new Event('change',{bubbles:true}));
      };
      change('#customerName','Old Customer');
      change('#customerName','New Customer');
      change('.desc','Catalog Item');
      change('.qty','0.1');
      document.querySelector('#addRow').click();
    })()`);
    assert.equal(await evaluate("document.querySelector('#subtotal').textContent"),'₹0.02');
    await evaluate(`window.open=()=>({closed:false,location:{replace:value=>window.printPreviewURL=value}});
      document.querySelector('#savePrint').click()`);
    await until(async()=>Boolean(saved));
    assert.equal(saved.customer_id,null);
    assert.equal(saved.items.length,1);
    assert.equal(saved.items[0].rate,'0.15');
    await until(()=>evaluate("window.printPreviewURL==='/print.html?id=1'"));
    await evaluate("document.querySelector('[data-page=customers]').click()");
    await until(()=>evaluate("document.querySelector('#customerRows')?.textContent.includes('Old Customer')"));
    await evaluate(`(() => {
      const search=document.querySelector('#customerSearch');
      window.originalCustomerSearch=search;
      search.value='nothing matches';
      search.dispatchEvent(new Event('input'));
    })()`);
    await until(()=>evaluate("document.querySelector('#customerRows tbody')?.rows.length===0"));
    await evaluate(`window.originalCustomerSearch.value='Old';
      window.originalCustomerSearch.dispatchEvent(new Event('input'));`);
    await until(async()=>slowCustomerSearchStarted);
    await evaluate(`window.originalCustomerSearch.value='nothing matches';
      window.originalCustomerSearch.dispatchEvent(new Event('input'));`);
    await until(async()=>slowCustomerSearchFinished);
    assert.equal(await evaluate("document.querySelector('#customerRows tbody').rows.length"),0);
    await evaluate(`window.originalCustomerSearch.value='Old Customer';
      window.originalCustomerSearch.dispatchEvent(new Event('input'));`);
    await until(()=>evaluate("document.querySelector('#customerRows')?.textContent.includes('Old Customer')"));
    await evaluate("document.querySelector('#customerRows button').click()");
    await evaluate(`document.querySelector('#customerForm [name=phone]').value='777';
      document.querySelector('#customerForm button').click();`);
    await until(()=>evaluate("document.querySelector('#customerRows')?.textContent.includes('777')"));
    assert.ok(await evaluate("document.querySelector('#customerSearch')===window.originalCustomerSearch && window.originalCustomerSearch.value==='Old Customer'"));
    await evaluate("document.querySelector('#customerRows button').click()");
    await evaluate("document.querySelector('#customerForm [name=active]').checked=false; document.querySelector('#customerForm button').click()");
    await until(()=>evaluate("document.querySelector('#customerRows tbody')?.rows.length===0"));
    await evaluate(`(() => {
      const filter=document.querySelector('#customerStatus');
      filter.value='deactive';
      filter.dispatchEvent(new Event('change'));
    })()`);
    await until(()=>evaluate("document.querySelector('#customerRows')?.textContent.includes('Old Customer')"));
    assert.ok(await evaluate("document.querySelector('#customerRows').textContent.includes('Deactive')"));
    await evaluate("document.querySelector('[data-page=items]').click()");
    await until(()=>evaluate("document.querySelector('#itemRows')?.textContent.includes('Catalog Item')"));
    assert.ok(await evaluate("!document.querySelector('#itemRows').textContent.includes('Retired Item')"));
    await evaluate(`(() => {
      const filter=document.querySelector('#itemStatus');
      filter.value='deactive';
      filter.dispatchEvent(new Event('change'));
    })()`);
    await until(()=>evaluate("document.querySelector('#itemRows')?.textContent.includes('Retired Item')"));
    assert.ok(await evaluate("!document.querySelector('#itemRows').textContent.includes('Catalog Item')"));
    await evaluate("document.querySelector('[data-page=settings]').click()");
    await until(()=>evaluate("Boolean(document.querySelector('#settingsForm'))"));
    const fields=['pan_no','shop_gstin','bill_prefix','default_gst','bank_name','bank_account_no','bank_ifsc','bank_branch'];
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#settingsForm input'),input=>input.name)"),fields);
    await assertFieldHints('#settingsForm input');
    for(const openForm of ['customerForm({id:1})','itemForm({id:1})','paymentForm({id:1,grand_total:500,paid:0})','passwordForm()','restoreForm()']){
      await evaluate(openForm);
      assert.ok(await evaluate("document.querySelectorAll('#modalBody input, #modalBody select, #modalBody textarea').length"));
      await assertFieldHints('#modalBody input, #modalBody select, #modalBody textarea');
      await evaluate('closeModal()');
    }
    assert.ok(await evaluate("Boolean(document.querySelector('#lockBtn') && document.querySelector('#backupBtn') && document.querySelector('#restoreBtn'))"));
    await evaluate(`document.querySelector('[name=bank_name]').value='Updated Bank';
      document.querySelector('#settingsForm button[type=submit]').click();`);
    await until(async()=>Boolean(savedSettings));
    assert.deepEqual(Object.keys(savedSettings),fields);
    assert.equal(savedSettings.bank_name,'Updated Bank');
    await until(()=>evaluate("document.querySelector('#notice').textContent==='Settings saved.'"));
    await evaluate("window.confirm=()=>false; document.querySelector('#stopWebsiteBtn').click()");
    assert.equal(shutdownRequests,0);
    await evaluate("window.confirm=()=>true; document.querySelector('#stopWebsiteBtn').click()");
    await until(()=>evaluate("document.querySelector('[role=status] h1')?.textContent==='Website is shutting down'"));
    assert.equal(shutdownRequests,1);
    if(process.env.SM_QUOTATION_QA){
      const target=new URL(process.env.SM_QUOTATION_QA);
      assert.equal(target.hostname,'127.0.0.1');
      await send('Page.navigate',{url:target.origin+'/'});
      await until(()=>evaluate("document.querySelector('#content')?.textContent.includes('Quick Actions')"));
      await evaluate("document.querySelector('[data-page=quotations]').click()");
      await until(()=>evaluate("Boolean(document.querySelector('[data-quote]'))"));
      await evaluate("document.querySelector('#newQuotation').click()");
      await until(()=>evaluate("Boolean(document.querySelector('#billRows .desc'))"));
      assert.equal(await evaluate("document.querySelector('#paidAmount')"),null);
      await evaluate(`(() => {
        document.querySelector('#customerName').value='QA browser quotation';
        document.querySelector('#customerAddress').value='Virar City, India';
        const inputs=document.querySelector('#billRows tr');
        inputs.querySelector('.desc').value='Aluminium fitting with material';
        inputs.querySelector('.qty').value='2.5';
        inputs.querySelector('.rate').value='100';
        window.open=()=>({closed:false,location:{replace:value=>window.printPreviewURL=value}});
        document.querySelector('#savePrint').click();
      })()`);
      const quoteURL=await until(()=>evaluate("window.printPreviewURL"));
      assert.match(quoteURL,/type=quotation/);
      await send('Page.navigate',{url:target.origin+quoteURL});
      await until(()=>evaluate("Boolean(document.querySelector('.quotation-page [data-field=grand-total]')) && !document.querySelector('#printBill').disabled"));
      assert.equal(await pdfPages(),1);
      assert.equal(await evaluate("document.querySelector('[data-field=grand-total]').textContent"),'250.00');
      if(process.env.SM_QUOTATION_SCREENSHOT){
        await send('Emulation.setDeviceMetricsOverride',{width:1000,height:1230,deviceScaleFactor:1,mobile:false});
        const shot=await send('Page.captureScreenshot');
        await fs.writeFile(process.env.SM_QUOTATION_SCREENSHOT,Buffer.from(shot.data,'base64'));
      }
      await send('Page.navigate',{url:target.href});
      await until(()=>evaluate("Boolean(document.querySelector('.quotation-page [data-field=line-number]')) && !document.querySelector('#printBill').disabled"));
      assert.equal(await pdfPages(),2);
      assert.equal(await evaluate("document.querySelectorAll('[data-field=line-number]').length"),30);
      await send('Page.navigate',{url:target.origin+'/print.html?type=quotation&blank=1'});
      await until(()=>evaluate("location.search.includes('blank=1') && !document.querySelector('#printBill')?.disabled"));
      assert.equal(await evaluate("document.querySelector('.quotation-page img').getAttribute('src')"),'/quotation-reference.jpg');
      assert.equal(await pdfPages(),1);
    }
    if(process.env.SM_LIVE_QUOTATION){
      const liveURL=new URL(process.env.SM_LIVE_QUOTATION);
      assert.equal(liveURL.hostname,'127.0.0.1');
      await send('Page.navigate',{url:liveURL.href});
      await until(()=>evaluate("location.port==='3210' && document.querySelector('#printBill')?.disabled===false && Boolean(document.querySelector('.quotation-page'))"));
      assert.equal(await pdfPages(),3);
      assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.quotation-page'),page=>page.querySelectorAll('[data-field=line-number]').length)"),[24,24,2]);
      assert.equal(await evaluate("document.querySelectorAll('.quotation-grid').length"),2);
      assert.equal(await evaluate("document.querySelectorAll('.quotation-footer').length"),2);
      assert.equal(await evaluate("document.querySelectorAll('[data-field=grand-total]').length"),1);
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.quotation-grid'),grid=>
        grid.getBoundingClientRect().bottom<=grid.parentElement.querySelector('.quotation-footer').getBoundingClientRect().top)`+'.every(Boolean)'));
      if(process.env.SM_QUOTATION_SCREENSHOT){
        await send('Emulation.setDeviceMetricsOverride',{width:1000,height:1230,deviceScaleFactor:1,mobile:false});
        const shot=await send('Page.captureScreenshot');
        await fs.writeFile(process.env.SM_QUOTATION_SCREENSHOT,Buffer.from(shot.data,'base64'));
      }
    }
    if(process.env.SM_LIVE_BILL){
      const liveURL=new URL(process.env.SM_LIVE_BILL);
      assert.equal(liveURL.hostname,'127.0.0.1');
      await send('Page.navigate',{url:liveURL.href});
      await until(()=>evaluate("location.port==='3210' && document.querySelector('#printBill')?.disabled===false"));
      assert.equal(await pdfPages(),2);
      assert.equal(await evaluate("document.querySelectorAll('[data-field=line-number]').length"),30);
      if(process.env.SM_LIVE_SCREENSHOT){
        await send('Emulation.setDeviceMetricsOverride',{width:1000,height:1230,deviceScaleFactor:2,mobile:false});
        const shot=await send('Page.captureScreenshot',{clip:{x:100,y:435,width:800,height:290,scale:1}});
        await fs.writeFile(process.env.SM_LIVE_SCREENSHOT,Buffer.from(shot.data,'base64'));
      }
    }
    console.log('Browser: Settings save, Stop Website confirmation, invoice PDFs, and Save & Print passed.');
  }finally{
    socket?.close();
    chrome.kill();
    server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
