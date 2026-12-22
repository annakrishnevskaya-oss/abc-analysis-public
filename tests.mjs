import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,calculateMany,query,exclusionFor,reportColumns,exportWorkbook,readZip,unavailableAverage,mapping,parseUtilityText,parseInput,utilityColumns} from './engine.mjs';
const make=(category,avg,price,row)=>({row,category,code:String(row),name:'Товар '+row,avg,price,blankAvg:avg===null,blankPrice:price===null,dup:false});

test('30 days, categories and independent ranking',()=>{
  const data={duplicates:0,rows:[make('X',8,1,1),make('X',1.5,50,2),make('X',.5,1,3),make('Y',2,5,4),make('Y',0,10,5)]};
  const s=calculate(data,{a:80,b:95,blankZero:true});
  assert.equal(data.rows[0].qty,240);assert.equal(data.rows[1].money,2250);
  assert.deepEqual(data.rows.map(r=>r.qClass),['A','B','C','A','C']);
  assert.deepEqual(data.rows.map(r=>r.mClass),['B','A','C','A','C']);
  assert.equal(s.cats.length,2);assert.equal(s.total.qty,360);assert.equal(s.total.money,2805);
  assert.equal(data.rows[0].qShare,80);assert.equal(data.rows[1].qCum,95);
  assert.equal(query(data,{category:'X',m:'A'}).rows[0].code,'2');
});
test('boundary item, missing values, zero-only category and independent missing price',()=>{
  const data={duplicates:0,rows:[make('X',99,1,1),make('X',1,1,2),make('X',null,2,3),make('Y',2,null,4),make('Z',0,3,5),make('',1,1,6)]};
  const s=calculate(data,{a:80,b:95,blankZero:true});
  assert.deepEqual(data.rows.map(r=>r.qClass),['A','C','C','A','C','—']);
  assert.deepEqual(data.rows.map(r=>r.mClass),['A','C','C','C','C','—']);
  assert.equal(s.warnings.blankAvg,1);assert.equal(s.warnings.missingPrice,1);assert.equal(s.warnings.missingCategory,1);
  calculate(data,{a:80,b:95,blankZero:false});assert.equal(data.rows[2].qClass,'C');assert.equal(data.rows[2].mClass,'C');
  assert.throws(()=>calculate(data,{a:95,b:80,blankZero:true}),/границы/);
});
test('empty and zero sales are always C, including rows without category; exclusions still win',()=>{
  const data={duplicates:0,rows:[make('X',null,10,1),make('X',0,null,2),make('',0,100,3),{...make('X',null,10,4),name:'Уцінка товар'},{...make('X',0,10,5),group:'Товары для маркетинга'},make('X',1,0,6)]};
  const s=calculate(data,{a:80,b:95});assert.deepEqual(data.rows.map(r=>r.qClass),['C','C','C','Уценка','Маркетинг','A']);assert.deepEqual(data.rows.map(r=>r.mClass),['C','C','C','Уценка','Маркетинг','C']);assert.equal(data.rows[2].qShare,null);assert.equal(s.total.count,4);
});
test('markdown and marketing rows are separately marked and excluded from both ABC denominators',()=>{
  const normal=[make('X',8,1,1),make('X',1.5,50,2),make('X',.5,1,3)];
  const specials=[{...make('X',10000,100,4),name:'Товар УЦЕНКА'}, {...make('X',9000,100,5),name:'Товар уцінка (дефект)'}, {...make('X',8000,100,6),group:'  ТОВАРЫ  ДЛЯ МАРКЕТИНГА '}, {...make('Y',7000,100,7),name:'Уцінка',group:'Товары для маркетинга'}];
  const data={duplicates:0,rows:normal.concat(specials)},s=calculate(data,{a:80,b:95,blankZero:true});
  assert.equal(s.sourceCount,7);assert.equal(s.total.count,3);assert.equal(s.total.qty,300);assert.equal(s.total.money,2505);assert.equal(s.cats.length,1);assert.deepEqual(s.allCategories,['X','Y']);
  assert.deepEqual(normal.map(r=>r.qClass),['A','B','C']);assert.deepEqual(normal.map(r=>r.mClass),['B','A','C']);assert.equal(normal[0].qShare,80);
  assert.deepEqual(specials.map(r=>r.qClass),['Уценка','Уценка','Маркетинг','Уценка + маркетинг']);assert.deepEqual(specials.map(r=>r.mClass),specials.map(r=>r.qClass));
  assert.ok(specials.every(r=>r.qShare===null&&r.mCum===null&&r.status.includes('Исключено из ABC')));
  assert.equal(s.excluded.count,4);assert.deepEqual(s.excluded.types.map(x=>x.count),[2,1,1]);assert.equal(s.excluded.qty,1020000);
  assert.equal(query(data,{q:'Уценка'}).total,2);assert.equal(query(data,{q:'Маркетинг'}).total,1);assert.equal(exclusionFor({name:'Обычный товар',group:'Другая группа'}),'');
});

test('new products are marked by inclusive numeric code, independent of ABC and exclusions',()=>{
  const rows=[{...make('X',1,5,1),code:'999'},{...make('X',0,10,2),code:'1000'},{...make('X',2,5,3),code:'001001'},{...make('X',1,10,4),code:'10000',group:'Товары для маркетинга'},{...make('X',1,10,5),code:'A1001'},{...make('X',5,1,6),code:'99'}];
  const data={duplicates:0,rows};
  calculate(data,{a:80,b:95});const classes=rows.map(r=>[r.qClass,r.mClass]);
  const s=calculate(data,{a:80,b:95,newFrom:'1000'});
  assert.deepEqual(rows.map(r=>r.isNew),[false,true,true,true,false,false]);assert.equal(s.newCount,3);assert.deepEqual(rows.map(r=>[r.qClass,r.mClass]),classes);
  assert.equal(rows[1].qClass,'C');assert.equal(rows[3].qClass,'Маркетинг');
  assert.throws(()=>calculate(data,{a:80,b:95,newFrom:''}),/начальный код/);assert.throws(()=>calculate(data,{a:80,b:95,newFrom:'12A'}),/начальный код/);
  calculate(data,{a:80,b:95,newFrom:'1001'});assert.deepEqual(rows.map(r=>r.isNew),[false,false,true,true,false,false]);
  assert.equal(calculate(data,{a:80,b:95,newFrom:null}).newCount,0);assert.ok(rows.every(r=>!r.isNew));
});

test('all seven ABC levels group the same rows according to the chosen column',()=>{
  const rows=[{...make('X',80,3,1),direction:'D1',group:'G1',subgroup1:'S1',subgroup2:'T1',brand:'B1'}, {...make('X',10,1,2),direction:'D1',group:'G2',subgroup1:'S2',subgroup2:'T2',brand:'B2'}, {...make('Y',10,10,3),direction:'D2',group:'G2',subgroup1:'S2',subgroup2:'T2',brand:'B2'}, {...make('Z',null,1,4),direction:'D2',group:'G3',subgroup1:'S3',subgroup2:'T3',brand:''}, {...make('Y',10000,1,5),name:'Уценка',direction:'D2',group:'G2',subgroup1:'S2',subgroup2:'T2',brand:'B2'}];
  const data={duplicates:0,rows};
  for(const [level,expected] of Object.entries({store:1,direction:2,category:3,group:3,subgroup1:3,subgroup2:3,brand:2})){
    const s=calculate(data,{a:80,b:95,level,newFrom:'3'});
    assert.equal(s.cats.length,expected,level);assert.equal(s.total.qty,3000,level);assert.equal(s.excluded.count,1);assert.equal(s.newCount,3);assert.equal(rows[3].qClass,'C');assert.equal(rows[4].qClass,'Уценка');
    const grouped=rows.filter(r=>!r.exclusion&&r.abcGroup);for(const g of new Set(grouped.map(r=>r.abcGroup))){const matching=grouped.filter(r=>r.abcGroup===g);if(matching.some(r=>r.qty>0))assert.ok(Math.abs(matching.reduce((sum,r)=>sum+(r.qShare??0),0)-100)<1e-8,level);}
    if(level==='store'){assert.deepEqual(rows.slice(0,3).map(r=>r.qClass),['A','B','B']);assert.equal(rows[0].qShare,80);assert.equal(rows[2].mClass,'A');}
    if(level==='brand'){assert.equal(rows[0].qShare,100);assert.equal(rows[2].qShare,50);assert.equal(rows[3].qShare,null);assert.equal(query(data,{abcGroup:'B2'}).total,3);}
  }
  assert.throws(()=>calculate({...data,schema:{map:{category:1}}},{a:80,b:95,level:'brand'}),/не найден столбец/);
});

test('multi-level results match independent calculations, remain separate and reset on recalculation',()=>{
  const rows=[{...make('X',80,3,1),brand:'B1'},{...make('X',10,1,2),brand:'B2'},{...make('Y',10,10,3),brand:'B2'},{...make('Z',null,1,4),brand:''},{...make('Y',10000,1,5),name:'Уценка',brand:'B2'}];
  const data={duplicates:0,rows};const opts={a:80,b:95,newFrom:'3'};const levels=['store','category','brand'];
  const expected={};for(const level of levels){const s=calculate(data,{...opts,level});expected[level]={summary:s,rows:rows.map(r=>[r.qClass,r.mClass,r.qShare,r.qCum,r.mShare,r.mCum,r.status])};}
  const bundle=calculateMany(data,{...opts,levels});assert.deepEqual(bundle.levels,levels);
  for(const level of levels){const result=query(data,{level,pageSize:100});assert.deepEqual(result.rows.map(r=>[r.qClass,r.mClass,r.qShare,r.qCum,r.mShare,r.mCum,r.status]),expected[level].rows);assert.deepEqual(bundle.summaries[level].total,expected[level].summary.total);}
  assert.equal(query(data,{level:'store',q:'B'}).total,2);assert.equal(query(data,{level:'brand',q:'A',abcGroup:'B2'}).total,2);
  assert.equal(query(data,{level:'brand'}).rows[3].status,'Пустые средние продажи → 0; Не заполнено: Бренд');assert.ok(query(data,{level:'store'}).rows[3].status.includes('Пустые средние продажи'));
  assert.throws(()=>calculateMany(data,{...opts,levels:[]}),/хотя бы один/);
  assert.throws(()=>calculateMany({...data,schema:{map:{category:1}}},{...opts,levels:['store','brand']}),/не найден столбец/);
  calculateMany(data,{...opts,levels:['brand'],newFrom:null});assert.equal(data.levelResults.size,1);assert.throws(()=>query(data,{level:'store'}),/не рассчитан/);assert.ok(rows.every(r=>!r.isNew));
});

test('report has one sheet per selected ABC level and exactly 16 columns on every sheet',async()=>{
  const row={...make('Категория',1,12,1),code:'0001',brand:'Brand',sourceValues:['0001','Наименование','Направление','Категория','Группа','Подгруппа 1','Подгруппа 2','Brand','Подгруппа 3',123,'Менеджер']};
  const data={duplicates:0,rows:[row]};calculateMany(data,{a:80,b:95,levels:['store','brand'],newFrom:'1'});
  const zip=await readZip(await exportWorkbook(data)),wb=await zip.readText('xl/workbook.xml'),strings=await zip.readText('xl/sharedStrings.xml');
  const table=[...strings.matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)].map(m=>m[1]);
  assert.equal(zip.entries.size,8);assert.match(wb,/<sheet name="Магазин Итого" sheetId="1"/);assert.match(wb,/<sheet name="Бренд" sheetId="2"/);
  const expected=['Код товара','Наименование товара','Направление ИМ','Категория ИМ','Группа ИМ','Подгруппа 1 ИМ','Подгруппа 2','Бренд','Подгруппа 3 ИМ','Группа альтернатив ИМ','Менеджер ИМ','Средние продажи','ABC по шт.','ABC по грн','НОВИНКА','Проверьте форматы и средние продажи'];
  for(let i=1;i<=2;i++){const sheet=await zip.readText(`xl/worksheets/sheet${i}.xml`);const headers=[...sheet.matchAll(/<c r="[A-P]1"[^>]* t="s"><v>(\d+)<\/v><\/c>/g)].map(m=>table[+m[1]]);assert.deepEqual(headers,expected);assert.match(sheet,/<autoFilter ref="A1:P2"/);assert.match(sheet,/<c r="J2"><v>123<\/v>/);const value=ref=>table[+sheet.match(new RegExp(`<c r="${ref}" t="s"><v>(\\d+)<\\/v><\\/c>`))[1]];assert.equal(value('A2'),'0001');assert.equal(value('K2'),'Менеджер');assert.match(sheet,/<c r="L2"><v>1<\/v>/);assert.equal(value('M2'),'A');assert.equal(value('N2'),'A');assert.equal(value('O2'),'ДА');assert.ok(!sheet.includes('r="P2"'));}
  calculateMany(data,{a:80,b:95,levels:['category'],newFrom:null});const one=await readZip(await exportWorkbook(data));assert.match(await one.readText('xl/workbook.xml'),/<sheet name="Категория ИМ"/);assert.ok(!one.entries.has('xl/worksheets/sheet2.xml'));assert.ok(!(await one.readText('xl/worksheets/sheet1.xml')).includes('r="O2"'));
});

test('NA sales get C and preserve the original value plus a warning on every sheet',async()=>{
  const raws=['н/д','#Н/Д','#N/A',' N/A ',' Н / Д ',null,0,2,'ошибка'];
  const rows=raws.map((raw,i)=>({...make(i===4?'':'X',typeof raw==='number'?raw:null,10,i+1),rawAvg:raw,blankAvg:raw===null,brand:'B'}));rows.push({...make('X',null,10,10),rawAvg:'#N/A',blankAvg:false,name:'Уценка',brand:'B'});
  const data={duplicates:0,rows};const levels=['category','brand'];const bundle=calculateMany(data,{a:80,b:95,levels});
  for(const level of levels){const r=query(data,{level,pageSize:100}).rows;assert.deepEqual(r.slice(0,7).map(x=>[x.qClass,x.mClass]),Array(7).fill(['C','C']));assert.deepEqual(r.slice(0,5).map(x=>x.avgUnavailable),Array(5).fill(true));assert.ok(!r[5].avgUnavailable&&!r[6].avgUnavailable);assert.equal(r[8].qClass,'—');assert.equal(r[9].qClass,'Уценка');assert.equal(bundle.summaries[level].warnings.unavailableAvg,5);}
  assert.ok(unavailableAverage('#Н/Д'));assert.ok(!unavailableAverage('н/д товар'));
  const zip=await readZip(await exportWorkbook(data)),table=[...(await zip.readText('xl/sharedStrings.xml')).matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)].map(m=>m[1]);
  for(const i of [1,2]){const sheet=await zip.readText(`xl/worksheets/sheet${i}.xml`);const val=ref=>{const m=sheet.match(new RegExp(`<c r="${ref}" t="s"><v>(\\d+)<\\/v><\\/c>`));return m?table[+m[1]]:null};assert.equal(val('L2'),'н/д');assert.equal(val('M2'),'C');assert.equal(val('N2'),'C');assert.equal(val('P2'),'ДА');assert.equal(val('L4'),'#N/A');assert.equal(val('P4'),'ДА');assert.equal(val('P7'),null);assert.equal(val('P8'),null);assert.equal(val('P11'),'ДА');}
});

test('alternative identifiers preserve original numeric XML and number format on every ABC sheet',async()=>{
  const sourceValues=['1','Товар','D','X','G','S','T','B','S3',1234567890123456,'M'];
  const row={...make('X',1,12,1),brand:'B',sourceValues,alternativeRaw:'1234567890123456',alternativeType:'n',alternativeStyle:'5'};
  const data={duplicates:0,rows:[row],numberFormats:Array.from({length:6},(_,i)=>i===5?{id:164,code:'000000'}:{id:0})};
  calculateMany(data,{a:80,b:95,levels:['store','brand']});
  const zip=await readZip(await exportWorkbook(data));
  for(const i of [1,2])assert.match(await zip.readText(`xl/worksheets/sheet${i}.xml`),/<c r="J2" s="3"><v>1234567890123456<\/v><\/c>/);
  assert.match(await zip.readText('xl/styles.xml'),/<numFmt numFmtId="164" formatCode="000000"\/>/);
});


test('original IM columns A–K win over alternate classifications appended at the end',()=>{
  const headers=new Map(reportColumns.map(([,label],i)=>[i+1,{value:label}]));
  headers.set(20,{value:'Цена реализации'});headers.set(21,{value:'Средняя продажа ИМ в целом за 1 день'});
  for(const [col,label] of [[111,'Категория'],[112,'Группа'],[113,'Подгруппа 1'],[114,'Подгруппа 3'],[115,'Группа альтернатив'],[116,'Категория ИМ'],[117,'Группа ИМ'],[118,'Бренд'],[119,'Код товара']])headers.set(col,{value:label});
  const {map}=mapping(headers);for(const [i,[key]] of reportColumns.entries())assert.equal(map[key],i+1,key);
  assert.equal(map.price,20);assert.equal(map.avg,21);
  // If the original template columns are rearranged, favor full IM headers.
  const rearranged=new Map([...headers].filter(([i])=>![4,5].includes(i)));rearranged.set(120,{value:'Категория ИМ'});rearranged.set(121,{value:'Группа ИМ'});
  assert.equal(mapping(rearranged).map.category,116);assert.equal(mapping(rearranged).map.group,117);
});


test('Utility input uses actual units and amounts independently, with unavailable levels rejected',async()=>{
  const oldColumns=utilityColumns.filter(x=>x[0]!=='category'),h=oldColumns.map(x=>x[1]).join('\t'),line=(...x)=>x.join('\t');
  const text=['18.12.2026 13:56:28 ','',h,line('001','Товар A','D','G','S','B',80,'10,5'),line('2','Товар B','D','G','S','B',20,90),line('3','Товар C','D','G','S','B',0,1),line('4','Товар D','D','G','S','B',0,0),line('5','Уцінка товар','D','G','S','B',1000,1000),line('6','Промо','D','Товары для маркетинга','S','B',1000,1000),line('7','Неполные продажи','D','G','S','B','н/д',''),line('8','Некорректная сумма','D','G','S','B',1,'ошибка'),'18.12.2026 13:56:29 '].join('\r\n');
  const d=await parseInput(new Blob([text]),'utility');assert.equal(d.rows.length,8);assert.equal(d.source,'utility');assert.equal(d.rows[0].code,'001');assert.equal(d.rows[0].sourceValues[7],10.5);assert.throws(()=>calculate(d,{a:80,b:95,level:'category'}),/не найден столбец/);
  const result=calculateMany(d,{a:80,b:95,levels:['store','group','brand'],newFrom:'3'});assert.deepEqual(result.levels,['store','group','brand']);assert.equal(result.summaries.store.total.qty,101);assert.equal(result.summaries.store.total.money,101.5);assert.equal(result.summaries.store.excluded.qty,2000);assert.equal(result.summaries.store.excluded.money,2000);assert.equal(result.summaries.store.warnings.invalidMoney,1);assert.equal(result.summaries.store.warnings.missingAlternatives,false);
  const rows=query(d,{level:'store',pageSize:100}).rows;assert.equal(rows[0].qty,80);assert.equal(rows[0].money,10.5);assert.equal(rows[2].qClass,'C');assert.notEqual(rows[2].mClass,'—');assert.deepEqual([rows[3].qClass,rows[3].mClass],['C','C']);assert.deepEqual([rows[6].qClass,rows[6].mClass],['C','C']);assert.equal(rows[7].mClass,'—');assert.equal(rows[4].qClass,'Уценка');assert.equal(rows[5].qClass,'Маркетинг');assert.equal(rows[0].isNew,false);assert.equal(rows[2].isNew,true);
  const zip=await readZip(await exportWorkbook(d)),strings=[...(await zip.readText('xl/sharedStrings.xml')).matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)].map(m=>m[1]);
  for(let i=1;i<=3;i++){const sheet=await zip.readText(`xl/worksheets/sheet${i}.xml`);const headers=[...sheet.matchAll(/<c r="[A-K]1"[^>]* t="s"><v>(\d+)<\/v><\/c>/g)].map(m=>strings[+m[1]]);assert.deepEqual(headers,[...oldColumns.map(x=>x[1]),'ABC по шт.','ABC по грн','НОВИНКА']);assert.match(sheet,/<autoFilter ref="A1:K9"/);assert.match(sheet,/<c r="G2"><v>80<\/v>/);assert.match(sheet,/<c r="H2"><v>10.5<\/v>/);}
  assert.throws(()=>parseUtilityText('wrong headers\n123'),/Не найдены столбцы утилиты/);assert.throws(()=>parseUtilityText(h),/Нет строк/);
});


test('new utility category is preserved in D and used for independent ABC; H/I are period totals',async()=>{
  const h=utilityColumns.map(x=>x[1]).join('\t');const text=[h,['100','Товар A','Дом','Категория A','Группа общая','S','B',95,5].join('\t'),['101','Товар B','Дом','Категория A','Группа общая','S','B',5,95].join('\t'),['102','Товар C','Дом','Категория B','Группа общая','S','B',1,1].join('\t')].join('\n');
  const d=await parseInput(new Blob([text]),'utility');assert.equal(d.schema.map.category,4);assert.equal(d.schema.map.rawQty,8);assert.equal(d.schema.map.rawMoney,9);assert.equal(d.rows[2].category,'Категория B');assert.equal(d.rows[2].sourceValues[3],'Категория B');
  const bundle=calculateMany(d,{a:80,b:95,levels:['category','store']});assert.equal(bundle.summaries.category.cats.length,2);assert.equal(bundle.summaries.category.total.qty,101);assert.equal(bundle.summaries.category.total.money,101);assert.equal(query(d,{level:'category',pageSize:100}).rows[2].qClass,'A');assert.equal(query(d,{level:'category',pageSize:100}).rows[2].mClass,'A');assert.equal(query(d,{level:'store',pageSize:100}).rows[2].qClass,'C');
  const zip=await readZip(await exportWorkbook(d)),strings=[...(await zip.readText('xl/sharedStrings.xml')).matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)].map(m=>m[1]);
  for(let i=1;i<=2;i++){const sheet=await zip.readText(`xl/worksheets/sheet${i}.xml`);const headers=[...sheet.matchAll(/<c r="[A-L]1"[^>]* t="s"><v>(\d+)<\/v><\/c>/g)].map(m=>strings[+m[1]]);assert.deepEqual(headers,[...utilityColumns.map(x=>x[1]),'ABC по шт.','ABC по грн','НОВИНКА']);assert.match(sheet,/<autoFilter ref="A1:L4"/);assert.match(sheet,/<c r="H2"><v>95<\/v>/);assert.match(sheet,/<c r="I2"><v>5<\/v>/);}
});

test('NetStock missing prices get C by money and exact comments per sheet without affecting units or exclusions',async()=>{
  const comment='Нет цены на товар в Нетстоке';
  const rows=[
    make('X',10,null,1), make('X',8,100,2),make('X',2,50,3),
    make('X',1,-2,4),make('X',0,null,5),make('X',1,0,6),
    {...make('X',null,null,7),rawAvg:'#N/A',blankAvg:false},
    {...make('X',1,null,8),name:'Уценка'},
    {...make('X',1,null,9),group:'Товары для маркетинга'},
    make('',1,null,10)
  ].map(r=>({...r,brand:'B'}));
  const data={duplicates:0,rows};
  const summary=calculateMany(data,{a:80,b:95,levels:['store','category']});
  for(const level of ['store','category']){
    const results=query(data,{level,pageSize:100}).rows;
    assert.deepEqual(results.map(r=>r.mClass),['C','A','B','C','C','C','C','Уценка','Маркетинг','C']);
    assert.equal(results[0].qClass,'A');
    assert.equal(results[0].money,null);
    assert.equal(results[0].mShare,null);
    assert.equal(results[1].mShare,24000/27000*100);
    assert.equal(summary.summaries[level].total.money,27000);
    assert.equal(summary.summaries[level].warnings.missingPrice,5);
  }
  const zip=await readZip(await exportWorkbook(data));
  const table=[...(await zip.readText('xl/sharedStrings.xml')).matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/g)].map(m=>m[1]);
  for(const i of [1,2]){
    const sheet=await zip.readText('xl/worksheets/sheet'+i+'.xml');
    const val=ref=>{const m=sheet.match(new RegExp('<c r="'+ref+'" t="s"><v>(\\d+)</v></c>'));return m?table[+m[1]]:null;};
    for(const r of [2,5,6,9,10,11]) assert.equal(val('P'+r),comment);
    for(const r of [3,4,7])assert.equal(val('P'+r),null);
    assert.equal(val('P8'),'ДА; '+comment);
    assert.equal(val('N2'),'C');assert.equal(val('N9'),'Уценка');assert.equal(val('N10'),'Маркетинг');
  }
});
