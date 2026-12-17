import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,calculateMany,query,exclusionFor,reportColumns,exportWorkbook,readZip} from './engine.mjs';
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
  assert.deepEqual(data.rows.map(r=>r.mClass),['A','C','C','—','C','—']);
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

test('new report includes exactly the requested 11 source columns and computed values',async()=>{
  const row={...make('Категория',1,12,1),code:'0001',brand:'Brand',sourceValues:['0001','Наименование','Направление','Категория','Группа','Подгруппа 1','Подгруппа 2','Brand','Подгруппа 3',123,'Менеджер']};
  const data={duplicates:0,rows:[row]};calculateMany(data,{a:80,b:95,levels:['store','brand'],newFrom:'1'});
  const zip=await readZip(await exportWorkbook(data)),sheet=await zip.readText('xl/worksheets/sheet1.xml');
  assert.equal(zip.entries.size,6);assert.deepEqual(reportColumns.map(c=>c[1]),['Код товара','Наименование товара','Направление ИМ','Категория ИМ','Группа ИМ','Подгруппа 1 ИМ','Подгруппа 2','Бренд','Подгруппа 3 ИМ','Группа альтернатив ИМ','Менеджер ИМ']);
  assert.match(sheet,/<c r="K1"[^>]*>.*?Менеджер ИМ/);assert.match(sheet,/<c r="L1"[^>]*>.*?Продажи за 30 дней, шт\./);assert.match(sheet,/<c r="A2" t="inlineStr">.*?0001/);assert.match(sheet,/<c r="J2"><v>123<\/v>/);assert.match(sheet,/<c r="K2"[^>]*>.*?Менеджер/);assert.match(sheet,/<autoFilter ref="A1:AB2"/);assert.ok(!sheet.includes('Цена реализации'));assert.ok(sheet.includes('ABC по шт. — Бренд'));
});
