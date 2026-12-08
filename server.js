'use strict';
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const { restoreBackup } = require('./database/restore');

const ROOT = __dirname;
const BACKUPS=process.env.SM_BACKUP_DIR||path.join(ROOT,'backups');
const PORT = Number(process.env.APP_PORT || 3210);
const pool = mysql.createPool({host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3307),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME||'sm_billing',waitForConnections:true,connectionLimit:10,decimalNumbers:true,dateStrings:true});
const app = express();
app.disable('x-powered-by');

app.use((req,res,next)=>{
  const host=(req.headers.host||'').split(':')[0].toLowerCase();
  if(!['127.0.0.1','localhost','::1','[::1]'].includes(host)) return res.status(403).send('This app only works on this computer.');
  const origin=req.headers.origin;
  if(origin){ try { const u=new URL(origin); if(!['127.0.0.1','localhost','::1','[::1]'].includes(u.hostname.toLowerCase())) return res.status(403).send('Foreign requests are blocked.'); } catch { return res.status(403).send('Invalid origin.'); } }
  res.setHeader('X-Frame-Options','DENY'); res.setHeader('X-Content-Type-Options','nosniff'); res.setHeader('Referrer-Policy','same-origin'); next();
});
app.use(express.json({limit:'2mb'})); app.use(express.urlencoded({extended:false}));
app.use(session({secret:process.env.SESSION_SECRET||crypto.randomBytes(32).toString('hex'),resave:false,saveUninitialized:true,cookie:{httpOnly:true,sameSite:'strict',secure:false,maxAge:12*60*60*1000}}));
app.use((req,res,next)=>{ if(!req.session.csrf) req.session.csrf=crypto.randomBytes(24).toString('hex'); next(); });

let restoring=false,activeRequests=0,inFlightHandlers=0;
app.use('/api',(req,res,next)=>{
  if(restoring)return res.status(503).json({error:'Backup restore is running. Try again in a moment.'});
  activeRequests++;
  res.once('close',()=>activeRequests--);
  next();
});
const asyncRoute=(fn,{track=true}={})=>async(req,res,next)=>{
  if(track)inFlightHandlers++;
  try{await fn(req,res,next);}
  catch(error){next(error);}
  finally{if(track)inFlightHandlers--;}
};
const money=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const cents=value=>BigInt(Math.round(Number(value)*100));
const rupees=value=>Number(value)/100;
function badInput(message,status=400){return Object.assign(new Error(message),{status});}
function textInput(value,label,max){
  if(value==null)return '';
  if(typeof value!=='string'||value.trim().length>max)throw badInput(`Enter valid ${label} (up to ${max} characters).`);
  return value.trim();
}
function customerValues(body={}){
  const name=textInput(body.name,'customer name',180);
  if(!name)throw badInput('Customer name is required.');
  return [name,textInput(body.address,'address',10000),textInput(body.phone,'phone number',30),
    textInput(body.gstin,'GSTIN',20),textInput(body.state,'state',80)||'Maharashtra'];
}
function itemValues(body={}){
  const name=textInput(body.name,'item name',200);
  if(!name)throw badInput('Item name is required.');
  const rate=String(body.default_rate??'').trim()||'0';
  if(!/^\d+(?:\.\d{1,2})?$/.test(rate)||Number(rate)>=1e13)throw badInput('Enter a valid rate with up to two decimal places.');
  return [name,textInput(body.unit,'unit',20)||'Nos',rate,textInput(body.hsn_sac,'HSN/SAC',20)];
}
function requestId(value){
  if(value==null)return null;
  if(typeof value!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value))throw badInput('Invalid save request identifier.');
  return value;
}
function validDate(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const value=new Date(date);
  return Number.isFinite(value.getTime())&&value.toISOString().slice(0,10)===date&&date>='1000-01-01';
}
const shopDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function readSnapshot(read){
  const conn=await pool.getConnection();
  try{
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const result=await read(conn);
    await conn.commit();
    return result;
  }catch(error){await conn.rollback();throw error;}
  finally{conn.release();}
}
const parseJson=v=>typeof v==='string'?JSON.parse(v):v;
const indianWords=(value)=>{
  const ones=['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const two=n=>n<20?ones[n]:`${tens[Math.floor(n/10)]}${n%10?' '+ones[n%10]:''}`;
  const three=n=>`${n>=100?ones[Math.floor(n/100)]+' Hundred ':''}${two(n%100)}`.trim();
  let rupees=Math.floor(Math.abs(Number(value)||0)), paise=Math.round((Math.abs(Number(value)||0)-rupees)*100), out=[];
  const parts=[[10000000,'Crore'],[100000,'Lakh'],[1000,'Thousand'],[100,'Hundred']];
  for(const [div,label] of parts){
    const q=Math.floor(rupees/div);
    if(q){
      const words=q>=1000?indianWords(q).slice(7,-5):div===100?ones[q]:three(q);
      out.push(words+' '+label);
      rupees%=div;
    }
  }
  if(rupees) out.push(two(rupees)); if(!out.length) out.push('Zero');
  return `Rupees ${out.join(' ')}${paise?` and ${two(paise)} Paise`:''} Only`;
};
const validateBill=b=>{
  if(!b||!String(b.customer_name||'').trim()) throw Object.assign(new Error('Customer name is required.'),{status:400});
  if(!validDate(b.bill_date))
    throw Object.assign(new Error('A valid bill date is required.'),{status:400});
  textInput(b.customer_address,'address',10000);
  textInput(b.notes,'notes',10000);
  if(b.customer_id!=null&&b.customer_id!==''&&(!Number.isSafeInteger(Number(b.customer_id))||Number(b.customer_id)<1))
    throw badInput('Choose a valid customer.');
  if(b.payment_mode&&!['Cash','UPI','Bank','Cheque'].includes(b.payment_mode))
    throw badInput('Choose a valid payment mode.');
  for(const [key,max] of Object.entries({customer_name:180,customer_phone:30,customer_gstin:20,customer_state:80})){
    if(b[key]!=null&&(typeof b[key]!=='string'||b[key].length>max))throw badInput(`Enter a valid ${key.replaceAll('_',' ')} (up to ${max} characters).`);
  }
  if(!Number.isFinite(Number(b.paid_amount??0))||Number(b.paid_amount??0)<0)
    throw Object.assign(new Error('Advance payment must be zero or greater.'),{status:400});
  if(!Number.isFinite(Number(b.gst_percent??0))||Number(b.gst_percent??0)<0||Number(b.gst_percent??0)>100)
    throw Object.assign(new Error('GST must be between 0 and 100 percent.'),{status:400});
  if(!Array.isArray(b.items)||!b.items.length) throw Object.assign(new Error('Add at least one item.'),{status:400});
  if(b.items.length>500) throw Object.assign(new Error('A bill can contain at most 500 item rows.'),{status:400});
  const items=b.items.map((item,index)=>{
    const qty=Number(item?.qty),rate=Number(item?.rate);
    const description=String(item?.description??'').trim();
    if(!description||description.length>500||!Number.isFinite(qty)||qty<=0||
      qty!==Number(qty.toFixed(3))||item.rate==null||String(item.rate).trim()===''||
      !Number.isFinite(rate)||rate<0||rate!==money(rate)||qty>=1e12||rate>=1e13||qty*rate>=1e13){
      throw Object.assign(new Error(`Check item row ${index+1}: quantity supports 3 decimals and rate supports 2.`),{status:400});
    }
    const itemId=item.item_id==null||item.item_id===''?null:Number(item.item_id);
    if(itemId!==null&&(!Number.isSafeInteger(itemId)||itemId<1))throw badInput(`Check the item selected on row ${index+1}.`);
    const amount=rupees((BigInt(Math.round(qty*1000))*cents(rate)+500n)/1000n);
    return {item_id:itemId,description,qty,rate,amount,unit:String(item.unit||'Nos').slice(0,20),hsn_sac:String(item.hsn_sac||'').slice(0,20)};
  });
  return items;
};
function documentTotals(items,body,settings){
  const gstPct=String(settings.shop_gstin||'').trim()?money(Number(body.gst_percent)||0):0;
  const subtotalCents=items.reduce((sum,item)=>sum+cents(item.amount),0n);
  const taxCents=(subtotalCents*cents(gstPct)+5000n)/10000n;
  const subtotal=rupees(subtotalCents),gstAmount=rupees(taxCents),grand=rupees(subtotalCents+taxCents);
  const local=(body.customer_state||'Maharashtra').trim().toLowerCase()==='maharashtra';
  const cgstCents=local?(taxCents+1n)/2n:0n;
  const cgst=rupees(cgstCents),sgst=local?rupees(taxCents-cgstCents):0;
  if(grand>=1e13)throw Object.assign(new Error('Total exceeds the supported amount.'),{status:400});
  return {subtotal,gstPct,gstAmount,cgst,sgst,igst:local?0:gstAmount,grand};
}
async function authState(){const [[s]]=await pool.query('SELECT password_lock FROM settings WHERE id=1');return !!s.password_lock;}
let authGeneration=0;
const authenticated=req=>req.session.authGeneration===authGeneration;
app.get('/api/session',asyncRoute(async(req,res)=>res.json({csrf:req.session.csrf,locked:await authState(),authenticated:authenticated(req)})));
app.post('/api/login',asyncRoute(async(req,res)=>{
  if(req.headers['x-csrf-token']!==req.session.csrf)return res.status(403).json({error:'Security token expired. Refresh and try again.'});
  const generation=authGeneration;
  const [[owner]]=await pool.execute('SELECT password_hash FROM users WHERE username=?',['owner']);
  if(!owner||!await bcrypt.compare(String(req.body?.password||''),owner.password_hash)||generation!==authGeneration)
    return res.status(401).json({error:'Wrong password.'});
  req.session.authGeneration=generation;
  res.json({ok:true});
}));
app.use('/api',asyncRoute(async(req,res,next)=>{
  if(!['GET','HEAD'].includes(req.method)&&req.headers['x-csrf-token']!==req.session.csrf)
    return res.status(403).json({error:'Security token expired. Refresh and try again.'});
  if(await authState()&&!authenticated(req))return res.status(401).json({error:'Password required.'});
  next();
}));
app.post('/api/logout',(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.get('/api/settings',asyncRoute(async(req,res)=>{const [[s]]=await pool.query('SELECT * FROM settings WHERE id=1');s.services=parseJson(s.services);s.terms=parseJson(s.terms);res.json(s);}));
app.put('/api/settings',asyncRoute(async(req,res)=>{
  const body=req.body||{};
  const limits={pan_no:20,shop_gstin:20,bill_prefix:20,bank_name:160,bank_account_no:80,bank_ifsc:30,bank_branch:160};
  const values={};
  for(const [field,limit] of Object.entries(limits)){
    if(typeof body[field]!=='string'||body[field].trim().length>limit){
      return res.status(400).json({error:`Enter a valid ${field.replaceAll('_',' ')} (up to ${limit} characters).`});
    }
    values[field]=body[field].trim();
  }
  const gstText=String(body.default_gst??'').trim();
  const gst=Number(gstText);
  if(!/^\d+(?:\.\d{1,2})?$/.test(gstText)||gst<0||gst>100){
    return res.status(400).json({error:'Enter a default GST rate from 0 to 100 with up to two decimal places.'});
  }
  await pool.execute(`UPDATE settings SET pan_no=?,shop_gstin=?,bank_name=?,bank_account_no=?,bank_ifsc=?,bank_branch=?,bill_title=?,bill_prefix=?,default_gst=? WHERE id=1`,[
    values.pan_no,values.shop_gstin,values.bank_name,values.bank_account_no,values.bank_ifsc,values.bank_branch,
    values.shop_gstin?'TAX INVOICE / BILL':'BILL / ESTIMATE',values.bill_prefix,gst
  ]);
  res.json({ok:true});
}));
app.post('/api/settings/password',asyncRoute(async(req,res)=>{
  const {enable,password}=req.body||{};
  if(typeof enable!=='boolean')throw badInput('Choose whether password lock should be enabled.');
  if(enable&&(typeof password!=='string'||password.length<6||Buffer.byteLength(password)>72))
    throw badInput('Enter a password with at least 6 characters and up to 72 UTF-8 bytes.');
  const hash=enable?await bcrypt.hash(password,12):null;
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    await conn.query('SELECT id FROM settings WHERE id=1 FOR UPDATE');
    if(enable)await conn.execute('INSERT INTO users(username,password_hash) VALUES(?,?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash)',['owner',hash]);
    await conn.execute('UPDATE settings SET password_lock=? WHERE id=1',[enable]);
    await conn.commit();
    authGeneration++;
    if(enable)req.session.authGeneration=authGeneration;
    res.json({ok:true});
  }catch(error){await conn.rollback();throw error;}
  finally{conn.release();}
}));
app.post('/api/settings/shutdown',(req,res)=>{
  const origin=req.get('origin');
  if(origin&&origin!==`http://${req.get('host')}`)return res.status(403).json({error:'Use the SM Billing Settings page to stop the website.'});
  if(!app.locals.stopWebsite)return res.status(503).json({error:'The website cannot be stopped from this server.'});
  res.once('finish',app.locals.stopWebsite);
  return res.status(202).json({ok:true});
});

app.get('/api/dashboard',asyncRoute(async(req,res)=>{
  const today=shopDate();
  const result=await readSnapshot(async conn=>{
    const [[stats]]=await conn.execute(`SELECT
      COALESCE(SUM(CASE WHEN b.bill_date=? AND b.status<>'Cancelled' THEN b.grand_total ELSE 0 END),0) today_sales,
      COALESCE(SUM(CASE WHEN b.bill_date BETWEEN ? AND ? AND b.status<>'Cancelled' THEN b.grand_total ELSE 0 END),0) month_sales,
      COUNT(*) total_bills,
      COALESCE(SUM(CASE WHEN b.status IN ('Pending','Partial') THEN b.grand_total-COALESCE(p.paid,0) ELSE 0 END),0) pending
      FROM bills b LEFT JOIN (SELECT bill_id,SUM(amount) paid FROM payments GROUP BY bill_id) p ON p.bill_id=b.id`,
      [today,today.slice(0,8)+'01',today]);
    const [recent]=await conn.query("SELECT id,bill_no,bill_date,customer_name,status,grand_total FROM bills WHERE status<>'Cancelled' ORDER BY id DESC LIMIT 8");
    return {stats,recent};
  });
  res.json(result);
}));

app.get('/api/customers',asyncRoute(async(req,res)=>{
  const q=`%${String(req.query.q||'').slice(0,180)}%`;
  const active=req.query.status==='deactive'?0:1;
  const rows=await readSnapshot(async conn=>{
    const [customers]=await conn.execute('SELECT * FROM customers WHERE active=? AND (name LIKE ? OR phone LIKE ?) ORDER BY name,id LIMIT 200',[active,q,q]);
    if(!customers.length)return customers;
    const [openBills]=await conn.query(
      "SELECT id,customer_id,grand_total FROM bills FORCE INDEX (idx_bills_customer_lookup) WHERE customer_id IN (?) AND status IN ('Pending','Partial')",
      [customers.map(customer=>customer.id)]);
    const paid=await paymentsByBill(conn,openBills.map(bill=>bill.id));
    const totals=new Map();
    for(const bill of openBills)totals.set(bill.customer_id,(totals.get(bill.customer_id)||0n)+cents(bill.grand_total)-cents(paid.get(bill.id)||0));
    return customers.map(customer=>({...customer,outstanding:rupees(totals.get(customer.id)||0n)}));
  });
  res.json(rows);
}));
app.post('/api/customers',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute('INSERT INTO customers(name,address,phone,gstin,state) VALUES(?,?,?,?,?)',customerValues(req.body));
  res.status(201).json({id:result.insertId});
}));
app.put('/api/customers/:id',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute('UPDATE customers SET name=?,address=?,phone=?,gstin=?,state=?,active=? WHERE id=?',[...customerValues(req.body),req.body.active!==false,req.params.id]);
  if(!result.affectedRows)throw badInput('Record not found.',404);
  res.json({ok:true});
}));
app.get('/api/customers/:id/bills',asyncRoute(async(req,res)=>{
  const cancelled=req.query.status==='Cancelled';
  const [rows]=await pool.execute(`SELECT b.*,COALESCE((SELECT SUM(amount) FROM payments WHERE bill_id=b.id),0) paid
    FROM bills b WHERE customer_id=? AND status ${cancelled?'=':'<>'} 'Cancelled' ORDER BY bill_date DESC,id DESC`,[req.params.id]);
  res.json(rows);
}));

app.get('/api/items',asyncRoute(async(req,res)=>{
  const q=`%${String(req.query.q||'').slice(0,200)}%`;
  const active=req.query.status==='deactive'?0:1;
  const [rows]=await pool.execute('SELECT * FROM items WHERE active=? AND name LIKE ? ORDER BY name,id LIMIT 300',[active,q]);
  res.json(rows);
}));
app.post('/api/items',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute('INSERT INTO items(name,unit,default_rate,hsn_sac) VALUES(?,?,?,?)',itemValues(req.body));
  res.status(201).json({id:result.insertId});
}));
app.put('/api/items/:id',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute('UPDATE items SET name=?,unit=?,default_rate=?,hsn_sac=?,active=? WHERE id=?',[...itemValues(req.body),req.body.active!==false,req.params.id]);
  if(!result.affectedRows)throw badInput('Record not found.',404);
  res.json({ok:true});
}));

async function paymentsByBill(conn,ids){
  if(!ids.length)return new Map();
  const [rows]=await conn.query('SELECT bill_id,SUM(amount) paid FROM payments WHERE bill_id IN (?) GROUP BY bill_id',[ids]);
  return new Map(rows.map(row=>[row.bill_id,row.paid]));
}
app.get('/api/bills',asyncRoute(async(req,res)=>{
  const filters=[],params=[];
  if(req.query.q){
    filters.push('(bill_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)');
    params.push(...Array(3).fill(`%${String(req.query.q).slice(0,180)}%`));
  }
  if(['Paid','Partial','Pending','Cancelled'].includes(req.query.status)){
    filters.push('status=?');params.push(req.query.status);
  }else filters.push("status<>'Cancelled'");
  if(req.query.from){filters.push('bill_date>=?');params.push(req.query.from);}
  if(req.query.to){filters.push('bill_date<=?');params.push(req.query.to);}
  const where=filters.length?'WHERE '+filters.join(' AND '):'';
  const rows=await readSnapshot(async conn=>{
    const [bills]=await conn.execute(`SELECT * FROM bills ${where} ORDER BY bill_date DESC,id DESC LIMIT 500`,params);
    const paid=await paymentsByBill(conn,bills.map(bill=>bill.id));
    return bills.map(bill=>({...bill,paid:paid.get(bill.id)||0}));
  });
  res.json(rows);
}));
app.get('/api/bills/:id',asyncRoute(async(req,res)=>{
  const bill=await readSnapshot(async conn=>{
    const [[data]]=await conn.execute('SELECT * FROM bills WHERE id=?',[req.params.id]);
    if(!data)return null;
    const [items]=await conn.execute('SELECT * FROM bill_items WHERE bill_id=? ORDER BY line_no',[data.id]);
    const [payments]=await conn.execute('SELECT * FROM payments WHERE bill_id=? ORDER BY payment_date,id',[data.id]);
    return {...data,paid:rupees(payments.reduce((sum,payment)=>sum+cents(payment.amount),0n)),items,payments};
  });
  if(!bill)return res.status(404).json({error:'Bill not found.'});
  res.json(bill);
}));

async function persistBill(req,res,isEdit=false){
  const items=validateBill(req.body),b=req.body;
  const saveId=isEdit?null:requestId(b.request_id);
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const [[settings]]=await conn.query(isEdit?'SELECT * FROM settings WHERE id=1':'SELECT * FROM settings WHERE id=1 FOR UPDATE');
    if(saveId){
      const [[existing]]=await conn.execute('SELECT id,bill_no,grand_total FROM bills WHERE request_id=?',[saveId]);
      if(existing){await conn.commit();return res.json(existing);}
    }
    const {subtotal,gstPct,gstAmount,cgst,sgst,igst,grand}=documentTotals(items,b,settings);
    let id,billNo,paid=0n;
    if(isEdit){
      id=Number(req.params.id);
      const [[old]]=await conn.execute('SELECT bill_no,status,revision,customer_id FROM bills WHERE id=? FOR UPDATE',[id]);
      if(!old||old.status==='Cancelled')throw badInput('Cancelled or missing bill cannot be edited.');
      if(b.revision!=null&&b.revision!==old.revision)throw badInput('This bill was edited elsewhere. Reopen it before saving.',409);
      const [paymentRows]=await conn.execute('SELECT amount FROM payments WHERE bill_id=? FOR UPDATE',[id]);
      paid=paymentRows.reduce((sum,row)=>sum+cents(row.amount),0n);
      if(paid>cents(grand))throw badInput(`Grand total cannot be lower than already received payment ₹${rupees(paid).toFixed(2)}.`);
      billNo=old.bill_no;
    }
    let customerId=b.customer_id||null;
    if(customerId){
      await conn.execute('UPDATE customers SET name=?,address=?,phone=?,gstin=?,state=? WHERE id=?',[b.customer_name,b.customer_address||'',b.customer_phone||'',b.customer_gstin||'',b.customer_state||'Maharashtra',customerId]);
    }else{
      const [cr]=await conn.execute('INSERT INTO customers(name,address,phone,gstin,state) VALUES(?,?,?,?,?)',[b.customer_name,b.customer_address||'',b.customer_phone||'',b.customer_gstin||'',b.customer_state||'Maharashtra']);
      customerId=cr.insertId;
    }
    if(isEdit){
      await conn.execute(`UPDATE bills SET bill_date=?,customer_id=?,customer_name=?,customer_address=?,customer_phone=?,customer_gstin=?,customer_state=?,subtotal=?,gst_percent=?,gst_amount=?,cgst_amount=?,sgst_amount=?,igst_amount=?,grand_total=?,amount_words=?,notes=?,revision=revision+1 WHERE id=?`,[b.bill_date,customerId,b.customer_name,b.customer_address||'',b.customer_phone||'',b.customer_gstin||'',b.customer_state||'Maharashtra',subtotal,gstPct,gstAmount,cgst,sgst,igst,grand,indianWords(grand),b.notes||'',id]);
      await conn.execute('DELETE FROM bill_items WHERE bill_id=?',[id]);
    }else{
      billNo=`${settings.bill_prefix}${String(settings.next_bill_number).padStart(4,'0')}`;
      await conn.execute('UPDATE settings SET next_bill_number=next_bill_number+1 WHERE id=1');
      const [br]=await conn.execute(`INSERT INTO bills(bill_no,bill_date,customer_id,customer_name,customer_address,customer_phone,customer_gstin,customer_state,subtotal,gst_percent,gst_amount,cgst_amount,sgst_amount,igst_amount,grand_total,amount_words,status,payment_mode,notes,request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[billNo,b.bill_date,customerId,b.customer_name,b.customer_address||'',b.customer_phone||'',b.customer_gstin||'',b.customer_state||'Maharashtra',subtotal,gstPct,gstAmount,cgst,sgst,igst,grand,indianWords(grand),'Pending',b.payment_mode||null,b.notes||'',saveId]);
      id=br.insertId;
    }
    const lines=items.map((item,index)=>[id,index+1,item.item_id||null,item.description,item.hsn_sac,item.qty,item.unit,item.rate,item.amount]);
    await conn.query('INSERT INTO bill_items(bill_id,line_no,item_id,description,hsn_sac,qty,unit,rate,amount) VALUES ?',[lines]);
    if(!isEdit){
      paid=cents(b.paid_amount||0);
      if(paid>cents(grand))throw badInput('Paid amount cannot exceed grand total.');
      if(paid>0n)await conn.execute('INSERT INTO payments(bill_id,payment_date,amount,mode,notes) VALUES(?,?,?,?,?)',[id,b.bill_date,rupees(paid),b.payment_mode||'Cash','Opening payment']);
    }
    const status=paid>=cents(grand)?'Paid':paid>0n?'Partial':'Pending';
    await conn.execute('UPDATE bills SET status=? WHERE id=?',[status,id]);
    await conn.commit();
    res.status(isEdit?200:201).json({id,bill_no:billNo,grand_total:grand});
  }catch(e){
    await conn.rollback();
    throw e;
  }finally{conn.release();}
}
app.post('/api/bills',asyncRoute((req,res)=>persistBill(req,res,false))); app.put('/api/bills/:id',asyncRoute((req,res)=>persistBill(req,res,true)));
app.post('/api/bills/:id/cancel',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute("UPDATE bills SET status='Cancelled',cancelled_at=COALESCE(cancelled_at,NOW()) WHERE id=?",[req.params.id]);
  if(!result.affectedRows)return res.status(404).json({error:'Bill not found.'});
  res.json({ok:true});
}));
app.post('/api/bills/:id/payments',asyncRoute(async(req,res)=>{
  const {amount,payment_date=shopDate(),mode='Cash',reference_no='',notes='',request_id=null}=req.body||{};
  const input=String(amount??'').trim();
  if(!/^\d+(?:\.\d{1,2})?$/.test(input)||Number(input)<=0||Number(input)>=1e13)throw badInput('Enter a positive payment with up to two decimal places.');
  if(!validDate(payment_date))throw badInput('Enter a valid payment date.');
  if(!['Cash','UPI','Bank','Cheque'].includes(mode))throw badInput('Choose a valid payment mode.');
  if(typeof reference_no!=='string'||reference_no.length>100||typeof notes!=='string'||notes.length>500)throw badInput('Payment reference or notes are too long.');
  if(request_id!==null&&(typeof request_id!=='string'||!/^[0-9a-f-]{36}$/i.test(request_id)))throw badInput('Invalid payment request identifier.');
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const [[bill]]=await conn.execute('SELECT * FROM bills WHERE id=? FOR UPDATE',[req.params.id]);
    if(!bill)throw badInput('Bill not found.',404);
    if(request_id){
      const [[existing]]=await conn.execute('SELECT amount,payment_date,mode,reference_no,notes FROM payments WHERE bill_id=? AND request_id=?',[bill.id,request_id]);
      if(existing){
        if(cents(existing.amount)!==cents(input)||existing.payment_date!==payment_date||existing.mode!==mode||existing.reference_no!==reference_no||existing.notes!==notes)
          throw badInput('This payment request was already used for different details.',409);
        await conn.commit();
        return res.json({ok:true,replayed:true});
      }
    }
    if(bill.status==='Cancelled')throw badInput('Payment cannot be added to this bill.');
    const [[{paid}]]=await conn.execute('SELECT COALESCE(SUM(amount),0) paid FROM payments WHERE bill_id=?',[bill.id]);
    const balance=cents(bill.grand_total)-cents(paid);
    if(cents(input)>balance)throw badInput(`Payment cannot exceed balance ₹${rupees(balance).toFixed(2)}.`);
    await conn.execute('INSERT INTO payments(bill_id,payment_date,amount,mode,reference_no,notes,request_id) VALUES(?,?,?,?,?,?,?)',
      [bill.id,payment_date,input,mode,reference_no,notes,request_id]);
    await conn.execute('UPDATE bills SET status=? WHERE id=?',[cents(input)===balance?'Paid':'Partial',bill.id]);
    await conn.commit();
    res.status(201).json({ok:true});
  }catch(error){await conn.rollback();throw error;}
  finally{conn.release();}
}));

function reportDates(query,defaultFrom,defaultTo){
  const from=query.from||defaultFrom,to=query.to||defaultTo;
  if(!validDate(from)||!validDate(to)||from>to)throw badInput('Choose a valid From and To date range.');
  return {from,to};
}
app.get('/api/reports',asyncRoute(async(req,res)=>{
  const today=shopDate();
  const {from,to}=reportDates(req.query,today.slice(0,8)+'01',today);
  const report=await readSnapshot(async conn=>{
    const [daily]=await conn.execute(`SELECT b.bill_date,COUNT(*) bills,SUM(b.grand_total) sales,SUM(b.gst_amount) gst,
      SUM(CASE WHEN b.status IN ('Pending','Partial') THEN b.grand_total-COALESCE(p.paid,0) ELSE 0 END) pending
      FROM bills b LEFT JOIN (SELECT bill_id,SUM(amount) paid FROM payments GROUP BY bill_id) p ON p.bill_id=b.id
      WHERE b.status<>'Cancelled' AND b.bill_date BETWEEN ? AND ? GROUP BY b.bill_date ORDER BY b.bill_date`,[from,to]);
    const [[{payments}]]=await conn.execute(`SELECT COALESCE(SUM(p.amount),0) payments FROM payments p
      JOIN bills b ON b.id=p.bill_id WHERE b.status<>'Cancelled' AND p.payment_date BETWEEN ? AND ?`,[from,to]);
    const totals={bill_count:0,sales:0n,gst:0n,pending:0n};
    for(const day of daily){
      totals.bill_count+=day.bills;
      for(const key of ['sales','gst','pending'])totals[key]+=cents(day[key]);
    }
    return {from,to,daily,totals:{bill_count:totals.bill_count,sales:rupees(totals.sales),gst:rupees(totals.gst),pending:rupees(totals.pending),payments}};
  });
  res.json(report);
}));
app.get('/api/reports.csv',asyncRoute(async(req,res)=>{const {from,to}=reportDates(req.query,'2000-01-01','2099-12-31');const [rows]=await pool.execute(`SELECT bill_no,bill_date,customer_name,customer_phone,subtotal,gst_percent,gst_amount,grand_total,status FROM bills WHERE status<>'Cancelled' AND bill_date BETWEEN ? AND ? ORDER BY bill_date,bill_no`,[from,to]);const esc=v=>`"${String(v??'').replace(/^[\s]*[=+\-@]/,match=>"'"+match).replace(/"/g,'""')}"`;res.type('text/csv').set('Content-Disposition',`attachment; filename="SM-Sales-${from}-to-${to}.csv"`).send('\ufeff'+[['Bill No','Date','Customer','Phone','Subtotal','GST %','GST Amount','Grand Total','Status'],...rows.map(Object.values)].map(r=>r.map(esc).join(',')).join('\r\n'));}));

async function dumpFile(file){
  const bin=path.join(process.env.MYSQL_BIN||'',process.platform==='win32'?'mysqldump.exe':'mysqldump');
  const args=[`-h${process.env.DB_HOST}`,`-P${process.env.DB_PORT}`,`-u${process.env.DB_USER}`,'--single-transaction','--no-tablespaces','--default-character-set=utf8mb4',process.env.DB_NAME];
  const temporary=`${file}.${crypto.randomUUID()}.tmp`;
  const child=spawn(bin,args,{windowsHide:true,env:{...process.env,MYSQL_PWD:process.env.DB_PASSWORD}});
  let stderr='';
  child.stderr.on('data',data=>{stderr=(stderr+data).slice(-4096);});
  try{
    const [[code]]=await Promise.all([
      once(child,'close'),pipeline(child.stdout,fs.createWriteStream(temporary,{flags:'wx'}))
    ]);
    if(code!==0)throw new Error(stderr||'Backup tool could not finish.');
    await fs.promises.rename(temporary,file);
  }catch(error){
    child.kill();
    await fs.promises.rm(temporary,{force:true});
    throw error;
  }
}
const backupPath=prefix=>path.join(BACKUPS,`${prefix}-${new Date().toISOString().replace(/[:.]/g,'-')}-${crypto.randomUUID()}.sql`);
app.get('/api/backup',asyncRoute(async(req,res)=>{
  const file=backupPath('SMBilling');
  await dumpFile(file);
  res.download(file);
}));
const backupUpload=multer({dest:BACKUPS,limits:{fileSize:256*1024*1024,files:1,fields:1}});
app.post('/api/restore',backupUpload.single('backup'),asyncRoute(async(req,res)=>{
  let ownsRestore=false;
  let conn;
  try{
    if(req.body.confirm!=='RESTORE')return res.status(400).json({error:'Type RESTORE to confirm.'});
    if(!req.file)return res.status(400).json({error:'Choose a SQL backup.'});
    if(restoring||activeRequests>1||inFlightHandlers>0)return res.status(409).json({error:'Another request is running. Wait a moment and try again.'});
    restoring=true;
    ownsRestore=true;
    const safetyCopy=backupPath('before-restore');
    await dumpFile(safetyCopy);
    conn=await pool.getConnection();
    await restoreBackup(conn,req.file.path);
    authGeneration++;
    res.json({ok:true,automatic_backup:path.basename(safetyCopy)});
  }finally{
    conn?.release();
    if(ownsRestore)restoring=false;
    if(req.file)await fs.promises.rm(req.file.path,{force:true}).catch(error=>console.error('Could not remove temporary upload:',error.message));
  }
},{track:false}));

app.get('/api/quotations',asyncRoute(async(req,res)=>{
  const filters=[],parameters=[];
  if(req.query.q){
    filters.push('(enquiry_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)');
    parameters.push(...Array(3).fill(`%${String(req.query.q).slice(0,180)}%`));
  }
  for(const [key,operator] of [['from','>='],['to','<=']]){
    if(/^\d{4}-\d{2}-\d{2}$/.test(req.query[key]||'')){
      filters.push(`quotation_date ${operator} ?`);
      parameters.push(req.query[key]);
    }
  }
  filters.push('status=?');
  parameters.push(req.query.status==='Cancelled'?'Cancelled':'Open');
  const where=filters.length?'WHERE '+filters.join(' AND '):'';
  const [rows]=await pool.execute(`SELECT id,enquiry_no,quotation_date AS bill_date,customer_name,status,grand_total FROM quotations ${where} ORDER BY quotation_date DESC,id DESC LIMIT 500`,parameters);
  res.json(rows);
}));

app.get('/api/quotations/:id',asyncRoute(async(req,res)=>{
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const [[quote]]=await conn.execute('SELECT *,quotation_date AS bill_date FROM quotations WHERE id=?',[req.params.id]);
    if(!quote){await conn.rollback();return res.status(404).json({error:'Quotation not found.'});}
    const [items]=await conn.execute('SELECT * FROM quotation_items WHERE quotation_id=? ORDER BY line_no',[quote.id]);
    await conn.commit();
    res.json({...quote,items});
  }catch(error){
    await conn.rollback();
    throw error;
  }finally{conn.release();}
}));

async function saveQuotation(req,res){
  const body=req.body;
  const items=validateBill(body);
  const saveId=req.params.id?null:requestId(body.request_id);
  const conn=await pool.getConnection();
  try{
    await conn.beginTransaction();
    const [[settings]]=await conn.query('SELECT shop_gstin FROM settings WHERE id=1');
    const totals=documentTotals(items,body,settings);
    const values=[
      body.bill_date,body.customer_id||null,String(body.customer_name).trim(),
      body.customer_address||'',body.customer_phone||'',body.customer_gstin||'',
      body.customer_state||'Maharashtra',totals.subtotal,totals.gstPct,totals.gstAmount,totals.cgst,
      totals.sgst,totals.igst,totals.grand,indianWords(totals.grand),body.notes||''
    ];
    let id=req.params.id;
    let enquiryNo;
    if(id){
      const [[quote]]=await conn.execute('SELECT enquiry_no,status,revision FROM quotations WHERE id=? FOR UPDATE',[id]);
      if(!quote||quote.status==='Cancelled'){
        await conn.rollback();
        return res.status(quote?409:404).json({error:quote?'Cancelled quotations cannot be edited.':'Quotation not found.'});
      }
      enquiryNo=quote.enquiry_no;
      if(body.revision!=null&&body.revision!==quote.revision)throw badInput('This quotation was edited elsewhere. Reopen it before saving.',409);
      await conn.execute(`UPDATE quotations SET quotation_date=?,customer_id=?,customer_name=?,customer_address=?,customer_phone=?,customer_gstin=?,customer_state=?,subtotal=?,gst_percent=?,gst_amount=?,cgst_amount=?,sgst_amount=?,igst_amount=?,grand_total=?,amount_words=?,notes=?,revision=revision+1 WHERE id=?`,[...values,id]);
      await conn.execute('DELETE FROM quotation_items WHERE quotation_id=?',[id]);
    }else{
      const [inserted]=await conn.execute(`INSERT INTO quotations(quotation_date,customer_id,customer_name,customer_address,customer_phone,customer_gstin,customer_state,subtotal,gst_percent,gst_amount,cgst_amount,sgst_amount,igst_amount,grand_total,amount_words,notes,request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[...values,saveId]);
      id=inserted.insertId;
      enquiryNo=`QT-${String(id).padStart(4,'0')}`;
      await conn.execute('UPDATE quotations SET enquiry_no=? WHERE id=?',[enquiryNo,id]);
    }
    const lines=items.map((item,index)=>[id,index+1,item.item_id||null,item.description,item.hsn_sac,item.qty,item.unit,item.rate,item.amount]);
    await conn.query('INSERT INTO quotation_items(quotation_id,line_no,item_id,description,hsn_sac,qty,unit,rate,amount) VALUES ?',[lines]);
    await conn.commit();
    res.status(req.params.id?200:201).json({id,enquiry_no:enquiryNo,grand_total:totals.grand});
  }catch(error){
    await conn.rollback();
    if(saveId&&error.code==='ER_DUP_ENTRY'){
      const [[existing]]=await conn.execute('SELECT id,enquiry_no,grand_total FROM quotations WHERE request_id=?',[saveId]);
      if(existing)return res.json(existing);
    }
    throw error;
  }finally{conn.release();}
}
app.post('/api/quotations',asyncRoute(saveQuotation));
app.put('/api/quotations/:id',asyncRoute(saveQuotation));
app.post('/api/quotations/:id/cancel',asyncRoute(async(req,res)=>{
  const [result]=await pool.execute("UPDATE quotations SET status='Cancelled' WHERE id=?",[req.params.id]);
  if(!result.affectedRows)return res.status(404).json({error:'Quotation not found.'});
  res.json({ok:true});
}));

app.get('/invoice-reference.jpg',(req,res)=>{
  res.set('Cache-Control','no-store');
  res.sendFile(path.join(ROOT,'reference','bill.jpeg'),{cacheControl:false});
});
app.get('/quotation-reference.jpg',(req,res)=>{
  res.set('Cache-Control','no-store');
  res.sendFile(path.join(ROOT,'reference','quotation .jpeg'),{cacheControl:false});
});
app.use(express.static(path.join(ROOT,'public'),{
  setHeaders(res,file){if(/\.(html|js|css)$/i.test(file))res.setHeader('Cache-Control','no-cache');}
}));
app.use((req,res,next)=>req.method==='GET'?res.sendFile(path.join(ROOT,'public','index.html')):next());
app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  const expected=err.status&&err.status<500;
  if(err.code==='ER_DUP_ENTRY')return res.status(409).json({error:'That name or number already exists.'});
  if(err.code==='ER_NO_REFERENCED_ROW_2')return res.status(409).json({error:'A selected customer or item no longer exists. Refresh the list and try again.'});
  if(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(err.code))return res.status(409).json({error:'Another save is in progress. Please try again.'});
  if(err instanceof multer.MulterError)return res.status(400).json({error:'Choose one valid SQL backup file up to 256 MB.'});
  if(!expected)console.error(err);
  res.status(err.status||500).json({error:expected?err.message:'The request could not be completed. Please try again.'});
});

async function ensureMigrations(){
  const quotationSchema=fs.readFileSync(path.join(ROOT,'database','quotations.sql'),'utf8');
  for(const statement of quotationSchema.split(';').map(sql=>sql.trim()).filter(Boolean))await pool.query(statement);
  const additions={
    pan_no:"VARCHAR(20) NOT NULL DEFAULT '' AFTER state",
    bank_name:"VARCHAR(160) NOT NULL DEFAULT '' AFTER shop_gstin",
    bank_account_no:"VARCHAR(80) NOT NULL DEFAULT '' AFTER bank_name",
    bank_ifsc:"VARCHAR(30) NOT NULL DEFAULT '' AFTER bank_account_no",
    bank_branch:"VARCHAR(160) NOT NULL DEFAULT '' AFTER bank_ifsc"
  };
  const [columns]=await pool.execute(`SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='settings'`,[process.env.DB_NAME]);
  const existing=new Set(columns.map(x=>x.COLUMN_NAME));
  for(const [name,definition] of Object.entries(additions)) if(!existing.has(name)) await pool.query(`ALTER TABLE settings ADD COLUMN \`${name}\` ${definition}`);
  for(const table of ['bills','quotations']){
    const [revision]=await pool.query(`SHOW COLUMNS FROM ${table} LIKE 'revision'`);
    if(!revision.length)await pool.query(`ALTER TABLE ${table} ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 1`);
    const [saveId]=await pool.query(`SHOW COLUMNS FROM ${table} LIKE 'request_id'`);
    if(!saveId.length)await pool.query(`ALTER TABLE ${table} ADD COLUMN request_id CHAR(36) NULL, ADD UNIQUE KEY uq_document_request (request_id)`);
  }
  const [requestId]=await pool.query("SHOW COLUMNS FROM payments LIKE 'request_id'");
  if(!requestId.length)await pool.query('ALTER TABLE payments ADD COLUMN request_id CHAR(36) NULL, ADD UNIQUE KEY uq_payment_request (bill_id,request_id)');
  const [customerIndex]=await pool.query("SHOW INDEX FROM bills WHERE Key_name='idx_bills_customer_lookup'");
  if(!customerIndex.length)await pool.query('ALTER TABLE bills ADD INDEX idx_bills_customer_lookup (customer_id,status)');
}

function listen(port=PORT){
  const server=app.listen(port,'127.0.0.1');
  let stopping=false;
  app.locals.stopWebsite=()=>{
    if(stopping)return;
    stopping=true;
    server.close(error=>{
      if(error)console.error('Could not close the website:',error.message);
      pool.end().catch(error=>console.error('Could not close the website database connections:',error.message));
    });
  };
  return server;
}

async function startup(){
  try{
    await pool.query('SELECT 1');
    await ensureMigrations();
    const dir=BACKUPS;
    fs.mkdirSync(dir,{recursive:true});
    const today=path.join(dir,`auto-${new Date().toISOString().slice(0,10)}.sql`);
    if(!fs.existsSync(today)){
      activeRequests++;
      dumpFile(today).then(async()=>{
        const files=(await fs.promises.readdir(dir)).filter(name=>/^auto-\d{4}-\d{2}-\d{2}\.sql$/.test(name)).sort().reverse();
        for(const file of files.slice(30))await fs.promises.unlink(path.join(dir,file));
      }).catch(error=>console.error('Automatic backup failed:',error.message)).finally(()=>activeRequests--);
    }
    listen().once('listening',()=>console.log(`SM Billing running at http://127.0.0.1:${PORT}`));
  }catch(error){
    console.error('SM Billing could not start.\n'+error.message);
    process.exitCode=1;
    await pool.end();
  }
}
if(require.main===module)startup();
module.exports={app,pool,indianWords,money,ensureMigrations,listen};
