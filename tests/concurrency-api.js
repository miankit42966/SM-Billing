'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const base=process.env.TEST_URL||'http://127.0.0.1:3211';
let cookie='',csrf='';

async function request(url,options={}){
  options.headers={...(options.headers||{}),cookie,'x-csrf-token':csrf};
  if(options.body){options.headers['content-type']='application/json';options.body=JSON.stringify(options.body);}
  const response=await fetch(base+url,options);
  const setCookie=response.headers.get('set-cookie');if(setCookie)cookie=setCookie.split(';')[0];
  const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);return data;
}

function bill(index,total=100){return{bill_date:new Date().toISOString().slice(0,10),customer_name:`Concurrent Customer ${index}`,customer_address:'Virar West',customer_phone:`90000${String(index).padStart(5,'0')}`,customer_gstin:'',customer_state:'Maharashtra',gst_percent:0,paid_amount:0,payment_mode:'Cash',items:[{description:`Concurrent Item ${index}`,qty:1,unit:'Nos',rate:total,hsn_sac:''}]};}

(async()=>{
  const session=await request('/api/session');csrf=session.csrf;
  const created=await Promise.all(Array.from({length:12},(_,index)=>request('/api/bills',{method:'POST',body:bill(index+1)})));
  assert.equal(new Set(created.map(row=>row.bill_no)).size,12,'Concurrent bill numbers must be unique');
  const paymentBill=await request('/api/bills',{method:'POST',body:bill(99,250)});
  const paymentResults=await Promise.allSettled([1,2,3].map(()=>request(`/api/bills/${paymentBill.id}/payments`,{method:'POST',body:{payment_date:new Date().toISOString().slice(0,10),amount:100,mode:'UPI'}})));
  assert.equal(paymentResults.filter(result=>result.status==='fulfilled').length,2,'Only two ₹100 payments may fit a ₹250 balance');
  assert.equal(paymentResults.filter(result=>result.status==='rejected').length,1,'Concurrent overpayment must be rejected');
  const saved=await request(`/api/bills/${paymentBill.id}`);assert.equal(saved.paid,200);
  const payment={payment_date:saved.bill_date,amount:'10.00',mode:'Cash',request_id:randomUUID()};
  await Promise.all(Array.from({length:2},()=>request(`/api/bills/${paymentBill.id}/payments`,{method:'POST',body:payment})));
  assert.equal((await request(`/api/bills/${paymentBill.id}`)).paid,210);
  const create={...bill(101),request_id:randomUUID()};
  const sameBill=await Promise.all(Array.from({length:2},()=>request('/api/bills',{method:'POST',body:create})));
  assert.equal(sameBill[0].id,sameBill[1].id);
  const sameQuote=await Promise.all(Array.from({length:2},()=>request('/api/quotations',{method:'POST',body:create})));
  assert.equal(sameQuote[0].id,sameQuote[1].id);
  const current=await request(`/api/bills/${sameBill[0].id}`);
  await request(`/api/bills/${current.id}`,{method:'PUT',body:{...bill(101),revision:current.revision}});
  await assert.rejects(()=>request(`/api/bills/${current.id}`,{method:'PUT',body:{...bill(101),revision:current.revision}}),/edited elsewhere/);
  let reducedTotalBlocked=false;try{await request(`/api/bills/${paymentBill.id}`,{method:'PUT',body:bill(99,150)});}catch{reducedTotalBlocked=true;}assert.ok(reducedTotalBlocked,'Editing must not reduce total below payments already received');
  console.log(JSON.stringify({ok:true,parallel_bills:12,unique_numbers:true,parallel_payment_overflow_blocked:true,paid_total_edit_guard:true,retries_deduplicated:true,stale_edit_blocked:true}));
})().catch(error=>{console.error(error);process.exit(1);});
