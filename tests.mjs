import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,query} from './engine.mjs';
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
  calculate(data,{a:80,b:95,blankZero:false});assert.equal(data.rows[2].qClass,'—');
  assert.throws(()=>calculate(data,{a:95,b:80,blankZero:true}),/границы/);
});
