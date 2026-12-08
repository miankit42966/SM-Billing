'use strict';

// Each form keeps the pixel coordinates of its original artwork.
const params=new URLSearchParams(location.search);
const isQuotation=params.get('type')==='quotation';
const layout=isQuotation?{
  artwork:'/quotation-reference.jpg',width:896,height:1195,
  rowEdges:[507,530,552,575,597,620,642,665,687,709,731],
  footerStart:1043,extraRowHeight:22,summaryTop:470,headerEnd:460,
  cells:[[17,64],[91,353],[456,74],[537,82],[627,109],[745,128]],
  fields:{
    number:[148,345,111,20],date:[746,344,126,21],name:[184,386,347,19],
    address:[120,410,410,19],address2:[120,435,410,18],
    phone:[683,387,176,18],gstin:[695,412,163,18]
  }
}:{
  artwork:'/invoice-reference.jpg',width:1055,height:1491,
  rowEdges:[605,632,660,688,716,744,772,799,827,855,884],
  footerStart:1318,extraRowHeight:28,summaryTop:563,headerEnd:553,
  cells:[[21,81],[113,420],[544,97],[648,102],[758,124],[892,137]],
  fields:{
    number:[129,396,145,25],date:[884,396,141,25],name:[241,448,400,24],
    address:[154,480,488,24],address2:[154,512,488,24],
    phone:[832,448,182,24],gstin:[845,484,169,24]
  }
};
const {artwork,width,height,rowEdges,footerStart,extraRowHeight}=layout;
const templateRows=rowEdges.length-1;
const settlementStart=rowEdges.at(-1);
// The footer finishes with a solid navy band. Reclaim at most one row from that empty band.
const finalPageRows=templateRows+1;
const rowsBeforeFooter=templateRows+Math.floor((footerStart-settlementStart)/extraRowHeight);
const money=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const quantity=new Intl.NumberFormat('en-IN',{maximumFractionDigits:3});
const measure=document.createElement('canvas').getContext('2d');
const invoiceFont='"Arial Narrow","Roboto Condensed","Arial",sans-serif';
const itemTextSize=isQuotation?18:22;
const detailTextSize=isQuotation?19:23;
const invoiceStyles=getComputedStyle(document.documentElement);
const letterGap=Number(invoiceStyles.getPropertyValue('--invoice-letter-gap'));
const wordGap=Number(invoiceStyles.getPropertyValue('--invoice-word-gap'));

function setMeasurementFont(size,weight=700){
  measure.font=`${weight} ${size}px ${invoiceFont}`;
  measure.letterSpacing=`${size*letterGap}px`;
  measure.wordSpacing=`${size*wordGap}px`;
}

function field(parent,value,x,y,w,h,{size=detailTextSize,align='left',className='',label='',weight=700}={}){
  if(value===null||value===undefined||value==='')return;
  const box=document.createElement('div');
  box.className=`field ${className}`;
  if(label)box.dataset.field=label;
  Object.assign(box.style,{
    left:`${x/width*100}%`,top:`${y/height*100}%`,width:`${w/width*100}%`,
    height:`${h/height*100}%`,fontSize:`${size/width*100}cqw`,textAlign:align,fontWeight:weight
  });
  const text=String(value).replace(/\s+/g,' ').trim();
  setMeasurementFont(size,weight);
  const measured=measure.measureText(text).width;
  // Leave room for the added stroke on both edges of a fitted value.
  if(measured>w-4)box.style.fontSize=`${size*(w-4)/measured/width*100}cqw`;
  if(text.includes('i')){
    const contents=document.createElement('span');
    contents.className='dotted-text';
    // Align the dot to the bold stem in the font actually used for this field.
    const stem=measure.measureText('ı');
    const baseline=(size+stem.fontBoundingBoxAscent-stem.fontBoundingBoxDescent)/2;
    contents.style.setProperty('--i-dot-top',`${(baseline-stem.actualBoundingBoxAscent)/size-0.25}em`);
    contents.style.setProperty('--i-dot-center',`${(stem.actualBoundingBoxRight-stem.actualBoundingBoxLeft)/2/size}em`);
    const parts=text.split('i');
    parts.forEach((part,index)=>{
      if(index){
        const letter=document.createElement('span');
        letter.className='dotted-letter';
        const original=document.createElement('span');
        original.className='dotted-letter-text';
        original.textContent='i';
        letter.append(original);
        contents.append(letter);
      }
      contents.append(part);
    });
    box.append(contents);
  }else{
    box.textContent=text;
  }
  parent.append(box);
}

function wrap(text,maxWidth,size){
  setMeasurementFont(size);
  const lines=[];
  let line='';
  for(const word of String(text??'').trim().split(/\s+/).filter(Boolean)){
    const next=line?`${line} ${word}`:word;
    if(measure.measureText(next).width<=maxWidth){line=next;continue;}
    if(line)lines.push(line);
    line='';
    for(const character of word){
      if(measure.measureText(line+character).width>maxWidth){
        lines.push(line);
        line='';
      }
      line+=character;
    }
  }
  if(line)lines.push(line);
  return lines;
}

function splitRows(items){
  const rows=items.flatMap((item,index)=>{
    const description=item.hsn_sac?`${item.description} · HSN/SAC: ${item.hsn_sac}`:item.description;
    const lines=wrap(description,layout.cells[1][1]-6,itemTextSize);
    return (lines.length?lines:['']).map((line,part)=>({line,item:part===0?item:null,number:index+1}));
  });
  const pages=[];
  let offset=0;
  while(rows.length-offset>finalPageRows){
    pages.push({rows:rows.slice(offset,offset+rowsBeforeFooter),settlement:false});
    offset+=rowsBeforeFooter;
  }
  pages.push({rows:rows.slice(offset),settlement:true});
  return pages;
}

function addArtworkSlice(page,source,start,end,top=start,styleClass=''){
  const slice=document.createElement('div');
  slice.className=`artwork-slice ${styleClass}`;
  slice.setAttribute('aria-hidden','true');
  const sliceHeight=end-start;
  slice.style.top=`${top/height*100}%`;
  slice.style.height=`${sliceHeight/height*100}%`;
  const image=source.cloneNode();
  image.alt='';
  image.style.top=`${-start/sliceHeight*100}%`;
  image.style.height=`${height/sliceHeight*100}%`;
  slice.append(image);
  page.append(slice);
}

function addFooter(page,source){
  addArtworkSlice(page,source,footerStart,height,footerStart,isQuotation?'quotation-footer':'');
}

function addQuotationGrid(page,edges,joinSummary){
  const start=edges[0],end=edges.at(-1);
  const grid=document.createElementNS('http://www.w3.org/2000/svg','svg');
  grid.classList.add('quotation-grid');
  grid.setAttribute('aria-hidden','true');
  grid.setAttribute('viewBox',`0 0 ${width} ${end-start}`);
  grid.setAttribute('preserveAspectRatio','none');
  grid.style.top=`${start/height*100}%`;
  grid.style.height=`${(end-start)/height*100}%`;
  const bottom=end-start;
  const border=joinSummary
    ?`M15 0V${bottom} M879 0V${bottom}`
    :`M15 0V${bottom-5}Q15 ${bottom-1} 20 ${bottom-1}H874Q879 ${bottom-1} 879 ${bottom-5}V0`;
  const columns=[83,452,533,623,741].map(x=>`M${x} 0V${bottom-(joinSummary?0:1)}`);
  const separators=edges.slice(1,-1).map(y=>`M15 ${y-start}H879`);
  for(const [data,weight] of [[border,2],[columns.join(' '),1.7],[separators.join(' '),1.2]]){
    const line=document.createElementNS(grid.namespaceURI,'path');
    line.setAttribute('d',data);
    line.setAttribute('fill','none');
    line.setAttribute('stroke','#081b48');
    line.setAttribute('stroke-width',weight);
    grid.append(line);
  }
  page.append(grid);
}

function renderPage(source,bill,settings,sheet,index,count){
  const page=document.createElement('section');
  page.className=`page reference-page${isQuotation?' quotation-page':''}`;
  const rows=sheet?.rows||[];
  const summaryOnly=bill&&sheet.settlement&&!rows.length&&count>1;
  const extended=bill&&rows.length>templateRows;
  const settlementShift=summaryOnly?layout.summaryTop-settlementStart:extended&&sheet.settlement?extraRowHeight:0;
  const edges=[...rowEdges];
  if(extended&&isQuotation){
    addArtworkSlice(page,source,0,edges[0]);
    for(let index=templateRows;index<rows.length;index++)edges.push(edges.at(-1)+extraRowHeight);
    addQuotationGrid(page,edges,sheet.settlement);
    if(sheet.settlement){
      addArtworkSlice(page,source,settlementStart,height-settlementShift,settlementStart+settlementShift);
    }else addFooter(page,source);
  }else if(extended){
    // Repeat a clean middle-row strip and finish with the original bottom border.
    const lastRowTop=rowEdges.at(-2);
    addArtworkSlice(page,source,0,lastRowTop);
    let top=lastRowTop;
    for(let row=templateRows-1;row<rows.length-1;row++){
      addArtworkSlice(page,source,lastRowTop-extraRowHeight,lastRowTop,top);
      top+=extraRowHeight;
      edges[row+1]=top;
    }
    addArtworkSlice(page,source,lastRowTop,sheet.settlement?settlementStart:settlementStart+2,top);
    edges[rows.length]=top+settlementStart-lastRowTop;
    if(sheet.settlement){
      addArtworkSlice(page,source,settlementStart,height-settlementShift,settlementStart+settlementShift);
    }else addFooter(page,source);
  }else if(summaryOnly){
    addArtworkSlice(page,source,0,layout.headerEnd);
    addArtworkSlice(page,source,settlementStart,isQuotation?1080:footerStart,layout.summaryTop,isQuotation?'quotation-summary-art':'');
    addFooter(page,source);
  }else{
    const background=source.cloneNode();
    background.alt=`SM Enterprises ${bill?'':'blank '}${isQuotation?'quotation':'invoice'}`;
    page.append(background);
  }
  if(!bill)return page;
  const reversed=String(bill.bill_date||'').split('-').reverse().join('/');
  const placement=layout.fields;
  field(page,isQuotation?bill.enquiry_no:bill.bill_no,...placement.number,{label:'bill-number'});
  field(page,reversed,...placement.date,{label:'bill-date'});
  field(page,bill.customer_name,...placement.name,{label:'customer-name'});
  const address=wrap(bill.customer_address,placement.address[2]-4,detailTextSize);
  field(page,address[0],...placement.address,{label:'address'});
  field(page,address.slice(1).join(' '),...placement.address2);
  field(page,bill.customer_phone,...placement.phone,{label:'phone'});
  field(page,bill.customer_gstin,...placement.gstin,{label:'customer-gstin'});

  const registered=Boolean(String(settings.shop_gstin||'').trim());
  const hasTax=Number(bill.gst_percent)>0||Number(bill.gst_amount)>0;
  const gstPosition=isQuotation?[221,207,210,19]:[264,239,249,23];
  const panPosition=isQuotation?[28,207,185,19]:[39,239,217,23];
  if(!registered&&!hasTax){
    if(!isQuotation)field(page,'BILL / ESTIMATE',350,350,365,52,{size:39,weight:900,align:'center',className:'estimate-title'});
    field(page,'GSTIN : —',...gstPosition,{size:isQuotation?14:18,className:'shop-tax'});
  }else if(registered&&settings.shop_gstin.trim().toUpperCase()!=='27AGCFS8696J1Z3'){
    field(page,`GSTIN : ${settings.shop_gstin.trim()}`,...gstPosition,{size:isQuotation?14:18,className:'shop-tax'});
  }
  if(settings.pan_no&&settings.pan_no.trim().toUpperCase()!=='AGCFS8696J'){
    field(page,`PAN NO. : ${settings.pan_no.trim()}`,...panPosition,{size:isQuotation?14:18,className:'shop-tax'});
  }

  rows.forEach(({line,item,number},row)=>{
    const top=edges[row]+1,cellHeight=edges[row+1]-top-1;
    const cell=(column,value,options)=>{
      const [left,cellWidth]=layout.cells[column];
      field(page,value,left,top,cellWidth,cellHeight,options);
    };
    cell(1,line,{size:itemTextSize,label:'description'});
    if(!item)return;
    cell(0,number,{align:'center',label:'line-number'});
    cell(2,quantity.format(item.qty),{align:'center'});
    cell(3,item.unit,{align:'center'});
    cell(4,money.format(item.rate),{align:'right'});
    cell(5,money.format(item.amount),{align:'right',label:'line-amount'});
  });
  if(sheet.settlement){
    const details=document.createElement('div');
    details.className='settlement-fields';
    if(settlementShift)details.style.transform=`translateY(${settlementShift/height*100}%)`;
    if(isQuotation)renderQuotationTotals(details,bill,settings);
    else renderSettlement(details,bill,settings);
    page.append(details);
  }
  if(count>1){
    const message=index===count-1?`Page ${index+1} of ${count}`:`Page ${index+1} of ${count} · Continued on next page`;
    field(page,message,...(isQuotation?[465,1156,399,19]:[585,1444,440,25]),{align:'right',className:'page-number'});
  }
  if(bill.status==='Cancelled')field(page,'CANCELLED',...(isQuotation?[195,564,506,66]:[235,709,585,83]),{size:75,weight:900,align:'center',className:'cancelled'});
  return page;
}

function renderSettlement(page,bill,settings){
  const words=wrap(bill.amount_words,397,detailTextSize);
  field(page,words[0],240,900,401,27,{label:'amount-in-words'});
  field(page,words.slice(1).join(' '),25,931,616,29);
  [
    [settings.bank_name,1021],
    [settings.bank_account_no,1053],
    [settings.bank_ifsc,1085],
    [settings.bank_branch,1117]
  ].forEach(([value,y])=>field(page,value,229,y,387,21,{size:22}));

  const amount=(value,y,h,label)=>field(page,money.format(Number(value||0)),893,y,133,h,{
    align:'right',label,...(label==='grand-total'?{size:26,weight:800}:{})
  });
  amount(bill.subtotal,888,29,'subtotal');
  const taxRate=Number(bill.gst_percent||0);
  if(Number(bill.igst_amount)>0){
    field(page,`IGST @ ${taxRate}% (+)`,686,921,199,30,{className:'tax-label'});
    field(page,' ',686,955,199,30,{className:'tax-label'});
    amount(bill.igst_amount,922,29,'igst');
  }else{
    if(taxRate){
      field(page,taxRate/2,785,921,36,29,{size:18,align:'center'});
      field(page,taxRate/2,785,954,36,29,{size:18,align:'center'});
    }
    amount(bill.cgst_amount,922,29,'cgst');
    amount(bill.sgst_amount,955,29,'sgst');
  }
  amount(bill.grand_total,990,33,'grand-total');

  const paid=Number(bill.paid||0);
  const advance=(bill.payments||[]).filter(payment=>payment.notes==='Opening payment')
    .reduce((total,payment)=>total+Number(payment.amount),0);
  const payment=(value,y,label)=>field(page,money.format(value),931,y,87,24,{
    size:label==='balance'?25:22,weight:label==='balance'?800:700,align:'right',label
  });
  payment(advance,1034,'advance');
  payment(Math.max(0,paid-advance),1068,'part-payment');
  payment(Math.max(0,Number(bill.grand_total||0)-paid),1112,'balance');
}

async function readJSON(url){
  const response=await fetch(url,{cache:'no-store'});
  if(response.status===401)throw new Error('Unlock SM Billing and open the invoice again.');
  if(!response.ok)throw new Error('The saved bill could not be loaded.');
  return response.json();
}

function renderQuotationTotals(page,quote,settings){
  const words=wrap(quote.amount_words,338,17);
  field(page,words[0],193,739,338,19,{size:17,label:'amount-in-words'});
  field(page,words.slice(1).join(' '),193,762,338,19,{size:17});
  [settings.bank_name,settings.bank_account_no,settings.bank_ifsc,settings.bank_branch]
    .forEach((value,index)=>field(page,value,182,824+index*21,334,17,{size:17}));

  const amount=(value,y,h,label)=>field(page,money.format(Number(value||0)),746,y,127,h,{
    align:'right',label,...(label==='grand-total'?{size:23,weight:800}:{size:18})
  });
  amount(quote.subtotal,734,24,'subtotal');
  const rate=Number(quote.gst_percent||0);
  if(Number(quote.igst_amount)>0){
    field(page,`IGST @ ${rate}% (+)`,569,762,167,24,{size:17,className:'tax-label'});
    field(page,' ',569,790,167,23,{className:'tax-label'});
    amount(quote.igst_amount,762,24,'igst');
  }else{
    if(rate){
      field(page,rate/2,643,762,37,24,{size:15,align:'center'});
      field(page,rate/2,643,790,37,23,{size:15,align:'center'});
    }
    amount(quote.cgst_amount,762,24,'cgst');
    amount(quote.sgst_amount,790,23,'sgst');
  }
  amount(quote.grand_total,818,31,'grand-total');
}

async function load(){
  const printButton=document.querySelector('#printBill');
  printButton.onclick=()=>window.print();
  document.querySelector('#printArtwork').href=artwork;
  if(isQuotation){
    document.title='SM Enterprises Quotation';
    document.querySelector('#printArtwork').textContent='View uploaded quotation template';
  }
  const source=new Image();
  source.src=artwork;
  await source.decode();
  const pages=document.querySelector('#pages');
  if(params.has('blank')){
    pages.replaceChildren(renderPage(source));
  }else{
    const id=params.get('id');
    if(!/^\d+$/.test(id||''))throw new Error(isQuotation?'Choose a saved quotation.':'Choose a saved bill from All Bills.');
    const [bill,settings]=await Promise.all([readJSON(`/api/${isQuotation?'quotations':'bills'}/${id}`),readJSON('/api/settings')]);
    const sheets=splitRows(bill.items||[]);
    document.title=`${isQuotation?bill.enquiry_no:bill.bill_no} - SM Enterprises`;
    pages.replaceChildren(...sheets.map((sheet,index)=>renderPage(source,bill,settings,sheet,index,sheets.length)));
  }
  await Promise.all(Array.from(pages.querySelectorAll('img'),image=>image.decode()));
  printButton.disabled=false;
}

load().catch(error=>{
  const pages=document.querySelector('#pages');
  pages.className='print-error';
  pages.textContent=error.message;
});
