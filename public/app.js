const $=(s,p=document)=>p.querySelector(s), $$=(s,p=document)=>[...p.querySelectorAll(s)];
let csrf='',settings={},itemCatalog=[],customerCatalog=[],editingBill=null;const units=['Nos','Ft','Sq.ft','Rft','Mtr','Kg','Set','Job'];
const api=async(url,opt={})=>{opt.headers={...(opt.headers||{}),'X-CSRF-Token':csrf};if(opt.body&&!(opt.body instanceof FormData)){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(opt.body)}const r=await fetch(url,opt);const data=(r.headers.get('content-type')||'').includes('json')?await r.json():await r.text();if(!r.ok)throw new Error(data.error||data||'Request failed');return data};
const fmt=n=>'₹'+Number(n||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const iso=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const savedFilters=new Map();
let currentResults=null;

function liveResults(page,selectors,button,render,target,form=null){
  const controls=selectors.map(selector=>$(selector));
  const saved=savedFilters.get(page);
  if(saved)controls.forEach((control,index)=>{control.value=saved[index];});
  let revision=0;
  let timer;
  const update=async()=>{
    clearTimeout(timer);
    if(!target.isConnected)return;
    const requested=++revision;
    savedFilters.set(page,controls.map(control=>control.value));
    try{
      const html=await render(controls);
      if(requested===revision&&target.isConnected)target.innerHTML=html;
    }catch(error){
      if(requested===revision&&target.isConnected)toast(error.message,true);
    }
  };
  controls.forEach(control=>{
    if(control.tagName==='SELECT'||control.type==='date')control.addEventListener('change',update);
    else{
      control.addEventListener('input',()=>{
        savedFilters.set(page,controls.map(field=>field.value));
        revision++;
        clearTimeout(timer);
        timer=setTimeout(update,180);
      });
      if(!form)control.addEventListener('keydown',event=>{if(event.key==='Enter')update();});
    }
  });
  if(button)$(button).onclick=update;
  if(form)form.onsubmit=event=>{event.preventDefault();update();};
  currentResults={page,target,update};
  return update();
}

function refreshResults(page){
  if(currentResults?.page===page&&currentResults.target.isConnected)return currentResults.update();
}
function toast(msg,bad=false){const n=$('#notice');n.textContent=msg;n.className='notice'+(bad?' error':'');setTimeout(()=>n.classList.add('hidden'),3500)}
function status(s){return `<span class="status ${s}">${s}</span>`}
async function init(){const s=await fetch('/api/session').then(r=>r.json());csrf=s.csrf;if(s.locked&&!s.authenticated){$('#app').classList.add('hidden');$('#login').classList.remove('hidden');return}$('#login').classList.add('hidden');$('#app').classList.remove('hidden');$('#today').textContent=new Intl.DateTimeFormat('en-IN',{dateStyle:'full'}).format(new Date());settings=await api('/api/settings');navigate('dashboard')}
$('#loginForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/login',{method:'POST',body:{password:$('#loginPassword').value}});e.target.reset();await init()}catch(x){$('#loginError').textContent=x.message}};
$('#nav').onclick=e=>{const b=e.target.closest('button[data-page]');if(b)navigate(b.dataset.page)};$('#quickBill').onclick=()=>navigate('bill');$('#menuBtn').onclick=()=>$('.sidebar').classList.toggle('open');$('#modalClose').onclick=closeModal;$('#modal').onclick=e=>{if(e.target.id==='modal')closeModal()};
function navigate(page,arg){
  $$('#nav button').forEach(button=>button.classList.toggle('active',button.dataset.page===(page==='quotation'?'quotations':page)));
  $('.sidebar').classList.remove('open');
  const titles={dashboard:'Dashboard',bill:arg?'Edit Bill':'New Bill',bills:'All Bills',quotation:arg?'Edit Quotation':'New Quotation',quotations:'Quotations',customers:'Customers',items:'Item Master',payments:'Payments & Udhaar',reports:'Reports',settings:'Settings'};
  $('#pageTitle').textContent=titles[page];
  const handler={dashboard,bill,bills,quotation:id=>bill(id,true),quotations,customers,items,payments,reports,settings:settingsPage}[page];
  handler(arg).catch(error=>toast(error.message,true));
}
function modal(title,html){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=html;$('#modal').classList.remove('hidden')}function closeModal(){$('#modal').classList.add('hidden')}

async function dashboard(){const d=await api('/api/dashboard');$('#content').innerHTML=`<div class="stats"><div class="card stat"><small>Today's Sales</small><strong>${fmt(d.stats.today_sales)}</strong></div><div class="card stat"><small>This Month</small><strong>${fmt(d.stats.month_sales)}</strong></div><div class="card stat"><small>Pending Amount</small><strong>${fmt(d.stats.pending)}</strong></div><div class="card stat"><small>Total Bills</small><strong>${d.stats.total_bills}</strong></div></div><div class="grid-2"><div class="card"><div class="section-head"><h2>Recent Bills</h2><button class="link" onclick="navigate('bills')">View all</button></div>${billTable(d.recent)}</div><div class="card"><h2>Quick Actions</h2><p class="kicker">Common shop tasks</p><div class="actions"><button class="primary" onclick="navigate('bill')">+ Create Bill</button><button class="secondary" onclick="navigate('payments')">₹ Record Payment</button><button class="secondary" onclick="window.open('/print.html?blank=1','_blank')">▤ Blank Bill</button></div></div></div>`}
function billTable(rows){if(!rows.length)return '<div class="empty">No bills yet.</div>';return `<div class="table-wrap"><table><thead><tr><th>Bill</th><th>Date</th><th>Customer</th><th>Status</th><th class="money">Total</th><th></th></tr></thead><tbody>${rows.map(b=>`<tr><td><button class="link" onclick="viewBill(${b.id})">${esc(b.bill_no)}</button></td><td>${esc(b.bill_date)}</td><td>${esc(b.customer_name)}</td><td>${status(b.status)}</td><td class="money">${fmt(b.grand_total)}</td><td><button class="link" onclick="window.open('/print.html?id=${b.id}','_blank')">Print</button></td></tr>`).join('')}</tbody></table></div>`}

async function bill(id,isQuotation=false,copy=null){
  editingBill=id?await api(`${isQuotation?'/api/quotations':'/api/bills'}/${id}`):null;
  [itemCatalog,customerCatalog]=await Promise.all([api('/api/items'),api('/api/customers')]);
  const b=editingBill||copy||{
    bill_date:iso(),customer_state:'Maharashtra',gst_percent:settings.shop_gstin?settings.default_gst:0,
    paid_amount:0,payment_mode:'Cash',items:[{}]
  };
  $('#content').innerHTML=`
    <div class="bill-layout">
      <div class="bill-main">
        <div class="card"><div class="bill-top">
          <label>${isQuotation?'Quotation':'Bill'} Date<input id="billDate" type="date" value="${esc(b.bill_date)}" aria-describedby="billDateHint" required>
            <small id="billDateHint" class="field-hint">${isQuotation?'Quotation':'Bill'} ki tareekh chunein</small></label>
          <label>M/s / Customer<input id="customerName" list="customerList" value="${esc(b.customer_name)}" placeholder="Customer ka naam likhein" autocomplete="off" maxlength="180" required>
            <datalist id="customerList">${customerCatalog.filter(customer=>customer.active).map(c=>`<option value="${esc(c.name)}">${esc(c.phone)}</option>`).join('')}</datalist></label>
          <label>Contact No.<input id="customerPhone" type="tel" maxlength="30" value="${esc(b.customer_phone)}" placeholder="Mobile number likhein"></label>
          <label class="wide">Address<textarea id="customerAddress" placeholder="Poora address likhein">${esc(b.customer_address)}</textarea></label>
          <label>State<input id="customerState" value="${esc(b.customer_state||'Maharashtra')}" placeholder="State likhein, jaise Maharashtra"></label>
          <label>Customer GSTIN<input id="customerGstin" maxlength="20" value="${esc(b.customer_gstin)}" placeholder="Customer ka GSTIN likhein (optional)"></label>
        </div></div>
        <div class="card">
          <div class="section-head"><h2>Items / Services</h2><button id="addRow" class="secondary">+ Add Row</button></div>
          <div class="table-wrap"><table class="items-table">
            <thead><tr><th>#</th><th>Description</th>${settings.shop_gstin?'<th>HSN/SAC</th>':''}<th>Qty</th>
            <th>Unit<small id="billUnitHint" class="field-hint">Unit chunein</small></th><th>Rate ₹</th><th>Amount ₹</th><th></th></tr></thead>
            <tbody id="billRows"></tbody>
          </table></div>
        </div>
      </div>
      <aside class="card summary">
        <h2>${isQuotation?'Quotation':'Bill'} Summary</h2>
        <div class="summary-row"><span>Subtotal</span><b id="subtotal">₹0.00</b></div>
        <label>GST %<input id="gstPercent" type="number" min="0" max="100" step="0.01" value="${b.gst_percent||0}"
          placeholder="GST % daalein, jaise 18" ${settings.shop_gstin?'':'disabled title="GST ke liye Settings mein Shop GSTIN bharein"'}></label>
        <div class="summary-row"><span>GST Amount</span><b id="gstAmount">₹0.00</b></div>
        <div class="summary-row total"><span>Grand Total</span><b id="grandTotal">₹0.00</b></div>
        ${id||isQuotation?'':`<label>Advance Payment<input id="paidAmount" type="number" min="0" step="0.01" value="${b.paid_amount||''}" placeholder="Advance rakam daalein, jaise 500"></label>
        <label>Payment Mode<select id="paymentMode" aria-describedby="paymentModeHint">${['Cash','UPI','Bank','Cheque'].map(mode=>`<option ${b.payment_mode===mode?'selected':''}>${mode}</option>`).join('')}</select>
          <small id="paymentModeHint" class="field-hint">Advance kis tareeke se mila, chunein</small></label>`}
        ${isQuotation?'':'<div class="summary-row"><span>Balance</span><b id="balance" class="balance">₹0.00</b></div>'}
        <div class="actions"><button id="saveBill" class="secondary">Save</button><button id="savePrint" class="primary">Save & Print</button></div>
      </aside>
    </div>`;
  (b.items?.length?b.items:[{}]).forEach(addBillRow);
  $('#addRow').onclick=()=>addBillRow({});
  $('#billRows').oninput=calcBill;
  $('#billRows').onchange=calcBill;
  $('#gstPercent').oninput=calcBill;
  if($('#paidAmount'))$('#paidAmount').oninput=calcBill;
  $('#customerName').dataset.id=b.customer_id||'';
  $('#customerName').onchange=fillCustomer;
  const saveId=crypto.randomUUID();
  $('#saveBill').onclick=()=>saveBill(false,isQuotation,saveId);
  $('#savePrint').onclick=()=>saveBill(true,isQuotation,saveId);
  calcBill();
}
function addBillRow(x={}){const n=$$('#billRows tr').length+1;if(n>500)return toast('A bill can contain up to 500 rows.',true);$('#billRows').insertAdjacentHTML('beforeend',`<tr data-item-id="${x.item_id||''}"><td class="line-no">${n}</td><td><input class="desc" maxlength="500" aria-label="Item description" list="itemList" value="${esc(x.description||'')}" placeholder="Item ya service ka naam likhein"></td>${settings.shop_gstin?`<td><input placeholder="HSN/SAC code likhein" class="hsn" maxlength="20" aria-label="HSN or SAC" value="${esc(x.hsn_sac||'')}"></td>`:''}<td><input placeholder="Quantity daalein, jaise 2.5" class="qty num" aria-label="Quantity" type="number" min="0.001" step="0.001" value="${x.qty??''}"></td><td><select class="unit" aria-label="Unit" aria-describedby="billUnitHint" title="Unit chunein, jaise Nos ya Ft">${units.map(u=>`<option ${x.unit===u?'selected':''}>${u}</option>`).join('')}</select></td><td><input placeholder="Rate daalein, jaise 150" class="rate num" aria-label="Rate" type="number" min="0" step="0.01" value="${x.rate??''}"></td><td class="amount money">₹0.00</td><td><button class="link remove-row" title="Remove">×</button></td></tr>`);if(!$('#itemList'))$('#content').insertAdjacentHTML('beforeend',`<datalist id="itemList">${itemCatalog.filter(i=>i.active).map(i=>`<option value="${esc(i.name)}">${fmt(i.default_rate)} / ${i.unit}</option>`).join('')}</datalist>`);const row=$$('#billRows tr').at(-1);$('.desc',row).onchange=()=>{row.dataset.itemId='';const i=itemCatalog.find(a=>a.active&&a.name.toLowerCase()===$('.desc',row).value.trim().toLowerCase());if(i){row.dataset.itemId=i.id;$('.unit',row).value=i.unit;if(!$('.qty',row).value)$('.qty',row).value=1;$('.rate',row).value=i.default_rate;if($('.hsn',row))$('.hsn',row).value=i.hsn_sac}calcBill()};$('.remove-row',row).onclick=()=>{if($$('#billRows tr').length===1)return toast('A bill needs at least one row.',true);if(confirm('Remove this item row?')){row.remove();renumber();calcBill()}};$('.rate',row).onkeydown=e=>{if(e.key==='Enter'&&row===$$('#billRows tr').at(-1)){e.preventDefault();addBillRow({});$$('#billRows .desc').at(-1).focus()}}}
function renumber(){$$('#billRows tr').forEach((row,index)=>$('.line-no',row).textContent=index+1)}
const roundMoney=value=>Math.round((value+Number.EPSILON)*100)/100;
function calcBill(){
  let subtotal=0;
  for(const row of $$('#billRows tr')){
    const amount=roundMoney(Number($('.qty',row).value)*Number($('.rate',row).value));
    $('.amount',row).textContent=fmt(amount);
    subtotal+=amount;
  }
  subtotal=roundMoney(subtotal);
  const gst=settings.shop_gstin?roundMoney(subtotal*Number($('#gstPercent').value)/100):0;
  const grand=roundMoney(subtotal+gst);
  const paidInput=$('#paidAmount');
  if(paidInput)paidInput.max=grand.toFixed(2);
  const paid=Number(paidInput?.value||editingBill?.paid||0);
  $('#subtotal').textContent=fmt(subtotal);
  $('#gstAmount').textContent=fmt(gst);
  $('#grandTotal').textContent=fmt(grand);
  const balance=$('#balance');
  if(balance)balance.textContent=fmt(Math.max(0,roundMoney(grand-paid)));
  return grand;
}

function fillCustomer(){
  const input=$('#customerName');
  const matches=customerCatalog.filter(customer=>customer.active&&customer.name.toLowerCase()===input.value.trim().toLowerCase());
  const previousId=input.dataset.id;
  input.dataset.id='';
  if(matches.length!==1){
    if(previousId){
      for(const selector of ['#customerPhone','#customerAddress','#customerGstin'])$(selector).value='';
      $('#customerState').value='Maharashtra';
    }
    return;
  }
  const [customer]=matches;
  input.dataset.id=customer.id;
  $('#customerPhone').value=customer.phone;
  $('#customerAddress').value=customer.address;
  $('#customerState').value=customer.state;
  $('#customerGstin').value=customer.gstin;
}

async function saveBill(print,isQuotation=false,saveId=null){
  const buttons=[$('#saveBill'),$('#savePrint')];
  const billToEdit=editingBill;
  let preview=null;
  try{
    const customerName=$('#customerName').value.trim();
    if(!customerName){$('#customerName').focus();throw new Error('Enter a customer name.')}
    for(const input of [$('#billDate'),$('#gstPercent'),$('#paidAmount')].filter(Boolean)){
      if(!input.reportValidity())return;
    }
    const items=[];
    for(const [index,row] of $$('#billRows tr').entries()){
      const description=$('.desc',row).value.trim();
      const qty=$('.qty',row),rate=$('.rate',row),hsn=$('.hsn',row)?.value.trim()||'';
      if(!description&&!qty.value&&!rate.value&&!hsn&&!qty.validity.badInput&&!rate.validity.badInput)continue;
      if(!description||!qty.value||!rate.value||!qty.validity.valid||!rate.validity.valid){
        (!description?$('.desc',row):!qty.value||!qty.validity.valid?qty:rate).focus();
        throw new Error(`Row ${index+1}: enter a description, positive quantity and valid rate.`);
      }
      items.push({item_id:row.dataset.itemId||null,description,qty:qty.value,rate:rate.value,unit:$('.unit',row).value,hsn_sac:hsn});
    }
    if(!items.length)throw new Error('Add at least one item before saving.');
    buttons.forEach(button=>button.disabled=true);
    if(print)preview=window.open('about:blank','_blank');
    const body={
      bill_date:$('#billDate').value,customer_id:$('#customerName').dataset.id||null,
      customer_name:customerName,customer_address:$('#customerAddress').value.trim(),
      customer_phone:$('#customerPhone').value.trim(),customer_gstin:$('#customerGstin').value.trim(),
      customer_state:$('#customerState').value.trim()||'Maharashtra',gst_percent:Number($('#gstPercent').value),
      paid_amount:Number($('#paidAmount')?.value||0),payment_mode:$('#paymentMode')?.value||billToEdit?.payment_mode||'Cash',
      notes:billToEdit?.notes||'',revision:billToEdit?.revision,request_id:saveId,items
    };
    const endpoint=isQuotation?'/api/quotations':'/api/bills';
    const saved=await api(billToEdit?`${endpoint}/${billToEdit.id}`:endpoint,{method:billToEdit?'PUT':'POST',body});
    toast(`${isQuotation?'Quotation':'Bill'} ${saved.enquiry_no||saved.bill_no} saved.`);
    if(print){
      const url=`/print.html?id=${saved.id}${isQuotation?'&type=quotation':''}`;
      if(preview&&!preview.closed)preview.location.replace(url);
      else {location.assign(url);return;}
    }
    navigate(isQuotation?'quotations':'bills');
  }catch(error){
    if(preview&&!preview.closed)preview.close();
    toast(error.message,true);
  }finally{buttons.forEach(button=>button.disabled=false);}
}

async function bills(){
  $('#content').innerHTML=`<div class="card"><div class="toolbar"><input id="f_q" type="search" aria-label="Bill dhoondein" placeholder="Bill no., customer ya phone se dhoondein"><label class="filter-field">Status<select aria-describedby="f_statusHint" id="f_status"><option value="">Active bills</option>${['Paid','Partial','Pending','Cancelled'].map(x=>`<option>${x}</option>`).join('')}</select><small id="f_statusHint" class="field-hint">Bill ka status chunein</small></label><label class="filter-field">From<input aria-describedby="f_fromHint" id="f_from" type="date"><small id="f_fromHint" class="field-hint">Bill search ki shuru ki tareekh chunein</small></label><label class="filter-field">To<input aria-describedby="f_toHint" id="f_to" type="date"><small id="f_toHint" class="field-hint">Bill search ki aakhri tareekh chunein</small></label><button id="filterBills" class="primary">Search</button></div><div id="billResults"></div></div>`;
  await liveResults('bills',['#f_q','#f_status','#f_from','#f_to'],'#filterBills',async controls=>{
    const query=new URLSearchParams();
    controls.forEach(control=>{if(control.value)query.set(control.id.slice(2),control.value);});
    return billTable(await api('/api/bills?'+query));
  },$('#billResults'));
}
async function viewBill(id){const b=await api('/api/bills/'+id);modal(`Bill ${b.bill_no}`,`<div class="form-grid"><div><b>${esc(b.customer_name)}</b><p>${esc(b.customer_address)}</p><p>${esc(b.customer_phone)}</p></div><div><p>Date: ${b.bill_date}</p><p>Status: ${status(b.status)}</p><p>Paid: ${fmt(b.paid)}</p><p>Balance: ${fmt(b.grand_total-b.paid)}</p></div></div><div class="table-wrap"><table><thead><tr><th>#</th><th>Description</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${b.items.map(x=>`<tr><td>${x.line_no}</td><td>${esc(x.description)}</td><td>${x.qty}</td><td>${x.unit}</td><td>${fmt(x.rate)}</td><td>${fmt(x.amount)}</td></tr>`).join('')}</tbody></table></div><h3 class="money">Grand Total: ${fmt(b.grand_total)}</h3><div class="actions"><button class="primary" onclick="window.open('/print.html?id=${b.id}','_blank')">Print / PDF</button>${b.status!=='Cancelled'?`<button class="secondary" onclick="closeModal();navigate('bill',${b.id})">Edit</button><button class="secondary" onclick="duplicateBill(${b.id})">Duplicate</button><button class="danger" onclick="cancelBill(${b.id})">Cancel Bill</button>`:''}</div>`)}
async function duplicateBill(id){const b=await api('/api/bills/'+id);delete b.id;b.bill_no=null;b.bill_date=iso();b.paid_amount=0;editingBill=null;closeModal();await bill();$('#pageTitle').textContent='New Bill';$('#customerName').value=b.customer_name;$('#customerName').dataset.id=b.customer_id||'';$('#gstPercent').value=settings.shop_gstin?b.gst_percent:0;$('#customerAddress').value=b.customer_address;$('#customerPhone').value=b.customer_phone;$('#customerGstin').value=b.customer_gstin;$('#customerState').value=b.customer_state;$('#billRows').innerHTML='';b.items.forEach(addBillRow);calcBill();toast('Copy created. Review and save to get a new bill number.')}
async function cancelBill(id){
  if(!confirm('Cancel this bill? Its number will never be reused.'))return;
  try{
    await api(`/api/bills/${id}/cancel`,{method:'POST',body:{}});
    closeModal();
    toast('Bill cancelled.');
    if(currentResults?.page==='bills'&&currentResults.target.isConnected)refreshResults('bills');
    else if($('#nav [data-page=dashboard]').classList.contains('active'))navigate('dashboard');
    else if($('#nav [data-page=customers]').classList.contains('active'))refreshResults('customers');
  }catch(error){toast(error.message,true);}
}

const quotationPrint=(id)=>`/print.html?type=quotation&${id?`id=${id}`:'blank=1'}`;

async function quotations(){
  const content=$('#content');
  content.innerHTML=`<section class="card">
    <form class="toolbar" id="quotationFilters">
      <input name="q" type="search" aria-label="Quotation dhoondein" placeholder="Enquiry no., naam ya phone">
      <label class="filter-field">Status<select name="status" title="Quotation ka status chunein"><option value="Open">Open</option><option>Cancelled</option></select></label>
      <label class="filter-field">From<input name="from" type="date" title="Shuru ki tareekh chunein"></label>
      <label class="filter-field">To<input name="to" type="date" title="Aakhri tareekh chunein"></label>
      <button class="secondary" type="submit">Search</button>
      <a class="secondary" href="${quotationPrint()}" target="_blank" rel="noopener">Blank Quotation</a>
      <button class="primary" id="newQuotation" type="button">+ New Quotation</button>
    </form><div id="quotationResults"></div></section>`;
  $('#newQuotation').onclick=()=>navigate('quotation');
  const filters=$('#quotationFilters');
  const results=$('#quotationResults');
  const load=async()=>{
    const rows=await api('/api/quotations?'+new URLSearchParams(new FormData(filters)));
    return rows.length?`<div class="table-wrap"><table>
      <thead><tr><th>Enquiry No.</th><th>Date</th><th>Customer</th><th>Status</th><th class="money">Total</th><th>Print</th></tr></thead>
      <tbody>${rows.map(row=>`<tr>
        <td><button class="link" data-quote="${row.id}">${esc(row.enquiry_no)}</button></td>
        <td>${esc(row.bill_date)}</td><td>${esc(row.customer_name)}</td>
        <td>${status(row.status)}</td><td class="money">${fmt(row.grand_total)}</td>
        <td><a class="link" href="${quotationPrint(row.id)}" target="_blank" rel="noopener">Print</a></td>
      </tr>`).join('')}</tbody></table></div>`:'<div class="empty">No quotations found.</div>';
  };
  results.onclick=event=>{
    const button=event.target.closest('[data-quote]');
    if(button)viewQuotation(button.dataset.quote).catch(error=>toast(error.message,true));
  };
  await liveResults('quotations',['#quotationFilters [name=q]','#quotationFilters [name=status]','#quotationFilters [name=from]','#quotationFilters [name=to]'],null,load,results,filters);
}

async function viewQuotation(id){
  const quote=await api('/api/quotations/'+id);
  const active=quote.status!=='Cancelled';
  modal(`Quotation ${quote.enquiry_no}`,`
    <div class="form-grid">
      <div><b>${esc(quote.customer_name)}</b><p>${esc(quote.customer_address)}</p><p>${esc(quote.customer_phone)}</p></div>
      <div><p>Date: ${esc(quote.bill_date)}</p><p>Status: ${status(quote.status)}</p></div>
    </div>
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Description</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Amount</th></tr></thead>
      <tbody>${quote.items.map(item=>`<tr><td>${item.line_no}</td><td>${esc(item.description)}</td><td>${item.qty}</td><td>${esc(item.unit)}</td><td>${fmt(item.rate)}</td><td>${fmt(item.amount)}</td></tr>`).join('')}</tbody></table></div>
    <h3 class="money">Grand Total: ${fmt(quote.grand_total)}</h3>
    <div class="actions">
      <a class="primary" href="${quotationPrint(id)}" target="_blank" rel="noopener">Print / PDF</a>
      <button class="secondary" id="duplicateQuotation">Duplicate</button>
      ${active?'<button class="secondary" id="editQuotation">Edit</button><button class="secondary" id="quotationToBill">Create Bill Draft</button><button class="danger" id="cancelQuotation">Cancel Quotation</button>':''}
    </div>`);
  const openDraft=async(isQuotation)=>{
    closeModal();
    $('#pageTitle').textContent=isQuotation?'New Quotation':'New Bill';
    await bill(null,isQuotation,{...quote,bill_date:iso(),paid_amount:0,payment_mode:'Cash'});
    toast(isQuotation?'Copy ready. Save to create a new quotation.':'Bill draft ready. Review it and save to create the bill.');
  };
  $('#duplicateQuotation').onclick=()=>openDraft(true).catch(error=>toast(error.message,true));
  if(!active)return;
  $('#editQuotation').onclick=()=>{closeModal();navigate('quotation',id);};
  $('#quotationToBill').onclick=()=>openDraft(false).catch(error=>toast(error.message,true));
  $('#cancelQuotation').onclick=async()=>{
    if(!confirm('Cancel this quotation?'))return;
    try{
      await api(`/api/quotations/${id}/cancel`,{method:'POST',body:{}});
      closeModal();
      toast('Quotation cancelled.');
      refreshResults('quotations');
    }catch(error){toast(error.message,true);}
  };
}

async function customers(){
  $('#content').innerHTML=`<div class="card"><div class="toolbar"><input id="customerSearch" type="search" aria-label="Customer dhoondein" placeholder="Naam ya phone se dhoondein">${activeFilter("customerStatus")}<button id="searchCustomer" class="secondary">Search</button><button id="newCustomer" class="primary">+ Add Customer</button></div><div id="customerRows"></div></div>`;
  $('#newCustomer').onclick=()=>customerForm();
  await liveResults('customers',['#customerSearch','#customerStatus'],'#searchCustomer',async ([search,filter])=>
    customerTable(await api('/api/customers?'+new URLSearchParams({q:search.value,status:filter.value}))),$('#customerRows'));
}
function customerTable(rows){return `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>State</th><th>Outstanding</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(c.state)}</td><td>${fmt(c.outstanding)}</td><td>${c.active?'Active':'Deactive'}</td><td><button class="link" onclick='customerForm(${esc(JSON.stringify(c))})'>Edit</button> <button class="link" onclick="customerHistory(${c.id},${esc(JSON.stringify(c.name))})">Bills</button></td></tr>`).join('')}</tbody></table></div>`}
function customerForm(c={}){modal(c.id?'Edit Customer':'Add Customer',`<form id="customerForm" class="form-grid"><label>Name<input placeholder="Customer ka naam likhein" name="name" value="${esc(c.name||'')}" required></label><label>Phone<input placeholder="Mobile number likhein" name="phone" value="${esc(c.phone||'')}"></label><label class="wide">Address<textarea placeholder="Poora address likhein" name="address">${esc(c.address||'')}</textarea></label><label>GSTIN<input placeholder="Customer ka GSTIN likhein (optional)" name="gstin" value="${esc(c.gstin||'')}"></label><label>State<input placeholder="State likhein, jaise Maharashtra" name="state" value="${esc(c.state||'Maharashtra')}"></label>${c.id?`<label><input type="checkbox" name="active" ${c.active?'checked':''} title="Active rakhne ke liye tick karein"> Active rakhne ke liye tick karein</label>`:''}<div class="wide actions"><button class="primary">Save Customer</button></div></form>`);$('#customerForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button[type=submit],button:not([type])');button.disabled=true;try{const o=Object.fromEntries(new FormData(e.target));o.active=e.target.active?.checked!==false;await api(c.id?`/api/customers/${c.id}`:'/api/customers',{method:c.id?'PUT':'POST',body:o});closeModal();toast('Customer saved.');refreshResults('customers')}catch(error){toast(error.message,true)}finally{button.disabled=false}}}
async function customerHistory(id,name){
  modal(`${name} — Bill History`,`<label>Bill Status<select id="historyStatus" title="Bill ka status chunein"><option value="">Active bills</option><option>Cancelled</option></select></label><div id="historyResults"></div>`);
  const filter=$('#historyStatus'),target=$('#historyResults');
  let revision=0;
  const refresh=async()=>{
    const requested=++revision;
    try{
      const rows=await api(`/api/customers/${id}/bills?`+new URLSearchParams({status:filter.value}));
      if(requested===revision&&target.isConnected)target.innerHTML=billTable(rows);
    }catch(error){if(requested===revision&&target.isConnected)toast(error.message,true);}
  };
  filter.onchange=refresh;
  await refresh();
}

function itemTable(rows){return `<div class="table-wrap"><table><thead><tr><th>Item / Service</th><th>Unit</th><th>Default Rate</th><th>HSN/SAC</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(i=>`<tr><td>${esc(i.name)}</td><td>${i.unit}</td><td>${fmt(i.default_rate)}</td><td>${esc(i.hsn_sac)}</td><td>${i.active?'Active':'Deactive'}</td><td><button class="link" onclick='itemForm(${esc(JSON.stringify(i))})'>Edit</button></td></tr>`).join('')}</tbody></table></div>`}
async function items(){ return itemPage(); }
async function payments(){const rows=await api('/api/bills?status=Pending');const partial=await api('/api/bills?status=Partial');const all=[...rows,...partial];$('#content').innerHTML=`<div class="card"><div class="section-head"><h2>Pending Bills</h2><span class="kicker">Record part or full payments; overpayment is blocked</span></div><div class="table-wrap"><table><thead><tr><th>Bill</th><th>Customer</th><th>Total</th><th>Paid</th><th>Balance</th><th></th></tr></thead><tbody>${all.map(b=>`<tr><td>${b.bill_no}</td><td>${esc(b.customer_name)}</td><td>${fmt(b.grand_total)}</td><td>${fmt(b.paid)}</td><td>${fmt(b.grand_total-b.paid)}</td><td><button class="primary" onclick='paymentForm(${esc(JSON.stringify(b))})'>Receive</button></td></tr>`).join('')}</tbody></table></div></div>`}
function paymentForm(b){const requestId=crypto.randomUUID();modal(`Payment — ${b.bill_no}`,`<form id="paymentForm" class="form-grid"><p class="wide">Customer: <b>${esc(b.customer_name)}</b> · Balance: <b>${fmt(b.grand_total-b.paid)}</b></p><label>Payment Date<input aria-describedby="paymentDateHint" type="date" name="payment_date" value="${iso()}" required><small id="paymentDateHint" class="field-hint">Payment milne ki tareekh chunein</small></label><label>Amount<input placeholder="Mili hui rakam daalein" type="number" name="amount" min="0.01" max="${roundMoney(b.grand_total-b.paid).toFixed(2)}" step="0.01" required></label><label>Mode<select aria-describedby="paymentMethodHint" name="mode">${['Cash','UPI','Bank','Cheque'].map(x=>`<option>${x}</option>`)}</select><small id="paymentMethodHint" class="field-hint">Payment ka tareeka chunein</small></label><label>Reference No.<input placeholder="UPI ya cheque reference likhein (optional)" name="reference_no"></label><label class="wide">Notes<input placeholder="Payment ka note likhein (optional)" name="notes"></label><div class="wide"><button class="primary">Record Payment</button></div></form>`);$('#paymentForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button[type=submit],button:not([type])');button.disabled=true;try{await api(`/api/bills/${b.id}/payments`,{method:'POST',body:{...Object.fromEntries(new FormData(e.target)),request_id:requestId}});closeModal();toast('Payment recorded.');navigate('payments')}catch(error){toast(error.message,true)}finally{button.disabled=false}}}

async function reports(){const from=iso().slice(0,8)+'01',to=iso();$('#content').innerHTML=`<div class="card"><div class="toolbar"><label class="filter-field">From<input aria-describedby="rFromHint" id="rFrom" type="date" value="${from}"><small id="rFromHint" class="field-hint">Report ki shuru ki tareekh chunein</small></label><label class="filter-field">To<input aria-describedby="rToHint" id="rTo" type="date" value="${to}"><small id="rToHint" class="field-hint">Report ki aakhri tareekh chunein</small></label><button id="runReport" class="primary">Run Report</button><button id="exportCsv" class="secondary">Export CSV</button></div><div id="reportBody"></div></div>`;const render=async([start,end])=>{if(!start.value||!end.value)return '<div class="empty">Dono tareekhein chunein.</div>';if(start.value>end.value)return '<div class="empty">From tareekh To se pehle honi chahiye.</div>';const d=await api(`/api/reports?from=${start.value}&to=${end.value}`),max=Math.max(1,...d.daily.map(x=>x.sales));return `<div class="stats"><div class="card stat"><small>Sales</small><strong>${fmt(d.totals.sales)}</strong></div><div class="card stat"><small>GST Collected</small><strong>${fmt(d.totals.gst)}</strong></div><div class="card stat"><small>Payments Received</small><strong>${fmt(d.totals.payments)}</strong></div><div class="card stat"><small>Pending Dues</small><strong>${fmt(d.totals.pending)}</strong></div></div><h2>Daily Sales</h2>${d.daily.length?d.daily.map(x=>`<div class="chart-row"><span>${x.bill_date}</span><div class="bar"><i style="width:${x.sales/max*100}%"></i></div><b>${fmt(x.sales)}</b></div>`).join(''):'<div class="empty">No sales in this date range.</div>'}`};$('#exportCsv').onclick=()=>location.href=`/api/reports.csv?from=${$('#rFrom').value}&to=${$('#rTo').value}`;await liveResults('reports',['#rFrom','#rTo'],'#runReport',render,$('#reportBody'))}

async function settingsPage(){
  settings=await api('/api/settings');
  $('#content').innerHTML=`
    <form id="settingsForm" class="card form-grid">
      <div class="wide settings-section"><span>Tax and bill numbering</span><small>The prefix applies to new bills.</small></div>
      <label>PAN No.<input placeholder="Shop ka PAN likhein" name="pan_no" maxlength="20" value="${esc(settings.pan_no)}"></label>
      <label>Shop GSTIN<input name="shop_gstin" maxlength="20" value="${esc(settings.shop_gstin)}" placeholder="GSTIN likhein, ya khaali chhodein"></label>
      <label>Bill Prefix<input placeholder="Bill prefix likhein, jaise SM-" name="bill_prefix" maxlength="20" value="${esc(settings.bill_prefix)}"></label>
      <label>Default GST %<input placeholder="Default GST % daalein, jaise 18" name="default_gst" type="number" min="0" max="100" step="0.01" required value="${esc(settings.default_gst)}"></label>
      <div class="wide settings-section"><span>Bank details</span><small>Printed in the bank-details box on the invoice.</small></div>
      <label>Bank Name<input placeholder="Bank ka naam likhein" name="bank_name" maxlength="160" value="${esc(settings.bank_name)}"></label>
      <label>Account No.<input placeholder="Bank account number likhein" name="bank_account_no" maxlength="80" value="${esc(settings.bank_account_no)}"></label>
      <label>IFSC Code<input placeholder="Branch ka IFSC code likhein" name="bank_ifsc" maxlength="30" value="${esc(settings.bank_ifsc)}"></label>
      <label>Branch<input placeholder="Bank branch ka naam likhein" name="bank_branch" maxlength="160" value="${esc(settings.bank_branch)}"></label>
      <div class="wide actions"><button class="primary" type="submit">Save Settings</button><button type="button" id="lockBtn" class="secondary">${settings.password_lock?'Disable':'Enable'} Password Lock</button></div>
    </form>
    <div class="card danger-zone" style="margin-top:20px"><h2>Backup & Restore</h2><p>Download a full SQL backup. Restore automatically makes a safety backup first.</p><div class="actions"><button id="backupBtn" class="primary">Download Backup</button><button id="restoreBtn" class="danger">Restore Backup</button></div></div>
    <div class="card" style="margin-top:20px"><h2>Website Controls</h2><p>Stop the billing website. To start it again, open the SM Billing desktop shortcut.</p><button id="stopWebsiteBtn" type="button" class="danger">Stop Website</button></div>`;
  $('#settingsForm').onsubmit=async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    try{
      await api('/api/settings',{method:'PUT',body:Object.fromEntries(new FormData(form))});
      settings=await api('/api/settings');
      toast('Settings saved.');
    }catch(error){toast(error.message,true);}
    finally{button.disabled=false;}
  };
  $('#lockBtn').onclick=passwordForm;$('#backupBtn').onclick=()=>location.href='/api/backup';$('#restoreBtn').onclick=restoreForm;
  $('#stopWebsiteBtn').onclick=stopWebsite;
}
async function stopWebsite(event){
  if(!confirm('Stop the billing website now? Save any unfinished work in other billing tabs first.'))return;
  const button=event.currentTarget;
  button.disabled=true;
  try{
    await api('/api/settings/shutdown',{method:'POST'});
    closeModal();
    $('#app').classList.add('hidden');
    const stopped=document.createElement('div');
    stopped.className='login';
    stopped.innerHTML='<div class="card login-card" role="status"><h1>Website is shutting down</h1><p>To open billing again, double-click the SM Billing desktop shortcut.</p></div>';
    document.body.append(stopped);
  }catch(error){
    toast(error.message,true);
    button.disabled=false;
  }
}
function passwordForm(){if(settings.password_lock){if(!confirm('Disable the owner password lock?'))return;api('/api/settings/password',{method:'POST',body:{enable:false}}).then(()=>{toast('Password lock disabled.');navigate('settings')})}else{modal('Enable Password Lock',`<form id="passwordForm"><label>New Password (minimum 6 characters)<input placeholder="Naya password likhein (kam se kam 6 characters)" name="password" type="password" minlength="6" required></label><br><button class="primary">Enable Lock</button></form>`);$('#passwordForm').onsubmit=async e=>{e.preventDefault();await api('/api/settings/password',{method:'POST',body:{enable:true,password:e.target.password.value}});closeModal();toast('Password lock enabled.');navigate('settings')}}}
function restoreForm(){modal('Restore SQL Backup',`<p><b>Warning:</b> restore replaces current data with the selected backup. An automatic safety backup is made first.</p><form id="restoreForm"><label>SQL backup<input aria-describedby="backupFileHint" name="backup" type="file" accept=".sql" required><small id="backupFileHint" class="field-hint">Restore ke liye .sql backup file chunein</small></label><label>Type RESTORE<input placeholder="Confirm karne ke liye RESTORE likhein" name="confirm" required autocomplete="off"></label><br><button class="danger">Restore Now</button></form>`);$('#restoreForm').onsubmit=async e=>{e.preventDefault();if(!confirm('Final confirmation: restore this backup now?'))return;const fd=new FormData(e.target);const r=await fetch('/api/restore',{method:'POST',headers:{'X-CSRF-Token':csrf},body:fd});const d=await r.json();if(!r.ok)return toast(d.error,true);closeModal();await init();toast('Backup restored successfully.')}}

// Item page is assigned after declarations to avoid collision with the shared items array.
function activeFilter(id){
  return `<label class="filter-field">Status<select id="${id}" title="Active ya Deactive chunein"><option value="active">Active</option><option value="deactive">Deactive</option></select></label>`;
}

async function itemPage(){
  $('#content').innerHTML=`<div class="card"><div class="toolbar">
    <input id="itemSearch" type="search" aria-label="Item dhoondein" placeholder="Item ya service ka naam dhoondein">${activeFilter('itemStatus')}
    <button id="searchItem" class="secondary">Search</button>
    <button id="newItem" class="primary">+ Add Item</button></div><div id="itemRows"></div></div>`;
  $('#newItem').onclick=()=>itemForm();
  await liveResults('items',['#itemSearch','#itemStatus'],'#searchItem',async ([search,filter])=>
    itemTable(await api('/api/items?'+new URLSearchParams({q:search.value,status:filter.value}))),$('#itemRows'));
}
function itemForm(i={}){modal(i.id?'Edit Item':'Add Item',`<form id="itemForm" class="form-grid"><label>Item / Service Name<input placeholder="Item ya service ka naam likhein" name="name" value="${esc(i.name||'')}" required></label><label>Unit<select aria-describedby="itemUnitHint" name="unit">${units.map(x=>`<option ${i.unit===x?'selected':''}>${x}</option>`).join('')}</select><small id="itemUnitHint" class="field-hint">Item ki unit chunein, jaise Nos ya Ft</small></label><label>Default Rate<input placeholder="Default rate daalein, jaise 150" name="default_rate" type="number" min="0" step="0.01" value="${i.default_rate||0}"></label><label>HSN/SAC<input placeholder="HSN/SAC code likhein (optional)" name="hsn_sac" value="${esc(i.hsn_sac||'')}"></label>${i.id?`<label><input type="checkbox" name="active" ${i.active?'checked':''} title="Active rakhne ke liye tick karein"> Active rakhne ke liye tick karein</label>`:''}<div class="wide"><button class="primary">Save Item</button></div></form>`);$('#itemForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button[type=submit],button:not([type])');button.disabled=true;try{const o=Object.fromEntries(new FormData(e.target));o.active=e.target.active?.checked!==false;await api(i.id?`/api/items/${i.id}`:'/api/items',{method:i.id?'PUT':'POST',body:o});closeModal();toast('Item saved.');refreshResults('items')}catch(error){toast(error.message,true)}finally{button.disabled=false}}}
init().catch(e=>{document.body.innerHTML=`<div class="login"><div class="card login-card"><h1>SM Billing could not start</h1><p class="error">${esc(e.message)}</p><p>Run <b>start.bat</b> and try again.</p></div></div>`});


