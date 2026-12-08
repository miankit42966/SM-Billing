'use strict';

const fs=require('node:fs');
const readline=require('node:readline');

// Parents first for inserts, children first for deletes.
const tables=['users','settings','customers','items','bills','bill_items','payments','quotations','quotation_items'];
const required=tables.slice(0,7);
const value=String.raw`(?:NULL|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|'(?:[^'\\]|\\[\s\S]|'')*')`;
const tuple=new RegExp(String.raw`\((?:${value})(?:,${value})*\)`,'iy');
const invalid=()=>Object.assign(new Error('Choose a complete SQL backup downloaded from SM Billing.'),{status:400});

function checkValues(values){
  let offset=0;
  while(offset<values.length){
    tuple.lastIndex=offset;
    if(!tuple.exec(values))throw invalid();
    offset=tuple.lastIndex;
    if(offset===values.length)return;
    if(values[offset++]!==',')throw invalid();
  }
  throw invalid();
}

async function restoreBackup(conn,file){
  const columnsByTable=new Map();
  const imported=new Set();
  let activeTable=null,header=false,complete=false;
  const modeResult=await conn.query('SELECT @@SESSION.sql_mode AS mode');
  const oldMode=modeResult[0][0].mode;
  const sqlMode=oldMode.split(',').filter(mode=>mode!=='NO_BACKSLASH_ESCAPES').join(',');
  await conn.query('SET SESSION sql_mode=?',[sqlMode]);
  const input=fs.createReadStream(file,{encoding:'utf8'});
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{
    for await(const source of lines){
      const line=source.replace(/^\ufeff/,'');
      if(line.startsWith('-- MySQL dump ')){header=true;continue;}
      if(!header&&line.trim())throw invalid();
      if(line.startsWith('-- Dump completed on ')){complete=true;continue;}
      if(complete&&line.trim())throw invalid();
      const create=line.match(/^CREATE TABLE `([a-z_]+)` \($/);
      if(create){
        activeTable=create[1];
        if(!tables.includes(activeTable)||columnsByTable.has(activeTable))throw invalid();
        columnsByTable.set(activeTable,[]);
        continue;
      }
      if(activeTable){
        const column=line.match(/^  `([a-z_]+)` /);
        if(column)columnsByTable.get(activeTable).push(column[1]);
        if(line.startsWith(')')){
          await conn.query(`CREATE TEMPORARY TABLE restore_${activeTable} LIKE ${activeTable}`);
          imported.add(activeTable);
          activeTable=null;
        }
        continue;
      }
      if(!/^INSERT\b/i.test(line))continue;
      const insert=line.match(/^INSERT INTO `([a-z_]+)` VALUES (.*);$/);
      if(!insert||!imported.has(insert[1]))throw invalid();
      const [,table,values]=insert;
      const columns=columnsByTable.get(table);
      if(!columns.length)throw invalid();
      checkValues(values);
      // Only validated literals and column names are accepted. Uploaded SQL is never executed as a script.
      await conn.query(`INSERT INTO restore_${table} (${columns.map(column=>conn.escapeId(column)).join(',')}) VALUES ${values}`);
    }
    if(!header||!complete||activeTable||required.some(table=>!imported.has(table))||imported.has('quotations')!==imported.has('quotation_items'))throw invalid();
    const [[settings]]=await conn.query('SELECT COUNT(*) AS total,COALESCE(SUM(id=1),0) AS singleton FROM restore_settings');
    if(settings.total!==1||Number(settings.singleton)!==1)throw invalid();

    await conn.beginTransaction();
    const [[sequence]]=await conn.query('SELECT next_bill_number FROM settings WHERE id=1 FOR UPDATE');
    await conn.execute('UPDATE restore_settings SET next_bill_number=GREATEST(next_bill_number,?)',[sequence.next_bill_number]);
    for(const table of ['bills','quotations'].filter(name=>imported.has(name))){
      await conn.query(`UPDATE restore_${table} restored JOIN ${table} current_row ON current_row.id=restored.id
        SET restored.revision=GREATEST(restored.revision,current_row.revision)+1`);
    }
    const ordered=tables.filter(table=>imported.has(table));
    for(const table of [...ordered].reverse())await conn.query(`DELETE FROM ${table}`);
    for(const table of ordered)await conn.query(`INSERT INTO ${table} SELECT * FROM restore_${table}`);
    await conn.commit();
  }catch(error){
    await conn.rollback();
    if(error.code?.startsWith('ER_'))throw invalid();
    throw error;
  }finally{
    lines.close();
    input.destroy();
    for(const table of imported)await conn.query(`DROP TEMPORARY TABLE IF EXISTS restore_${table}`);
    await conn.query('SET SESSION sql_mode=?',[oldMode]);
  }
}

module.exports={restoreBackup};
