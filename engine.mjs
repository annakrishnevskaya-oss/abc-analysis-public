/* Local XLSX reader/writer and category-wise ABC calculation. No external dependencies. */
const enc = new TextEncoder(), dec = new TextDecoder();
const xml = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const unxml = s => String(s ?? '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,x)=>x[0]==='#'?String.fromCodePoint(x[1].toLowerCase()==='x'?parseInt(x.slice(2),16):+x.slice(1)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[x.toLowerCase()]));
function attr(s,k){ const m=new RegExp('(?:^|\\s)'+k.replace(':','\\:')+'\\s*=\\s*(["\'])(.*?)\\1').exec(s); return m?unxml(m[2]):null; }
function colNum(s){let n=0;for(const c of s)n=n*26+c.charCodeAt(0)-64;return n;}
function colName(n){let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
const number = v => {if(v===null||v===undefined||String(v).trim()==='')return null;const n=typeof v==='number'?v:Number(String(v).trim().replace(/[\s\u00a0]/g,'').replace(',','.'));return Number.isFinite(n)?n:null;};
// Product codes are compared numerically, not alphabetically (including leading zeros).
const numericCode=v=>{const code=String(v??'').trim();return /^\d+$/.test(code)?BigInt(code):null;};
const normal=s=>String(s??'').trim().toLowerCase().replace(/\s+/g,' ');
export function unavailableAverage(value){if(typeof value!=='string')return false;const key=value.toLowerCase().replace(/\s+/g,'').replace(/^#/,'').replace(/[!.]+$/,'');return key==='н/д'||key==='n/a';}
const view = b => new DataView(b.buffer,b.byteOffset,b.byteLength);
const u16=(v,p)=>v.getUint16(p,true),u32=(v,p)=>v.getUint32(p,true);
const p16=(v,p,x)=>v.setUint16(p,x,true),p32=(v,p,x)=>v.setUint32(p,x,true);

export async function readZip(file){
  const end=new Uint8Array(await file.slice(Math.max(0,file.size-65557)).arrayBuffer()),v=view(end);
  let e=end.length-22;while(e>=0&&u32(v,e)!==0x06054b50)e--;
  if(e<0)throw Error('Файл не является корректным XLSX.');
  const count=u16(v,e+10),size=u32(v,e+12),offset=u32(v,e+16);
  if(count===65535||offset===0xffffffff||u16(v,e+4)!==0||u16(v,e+6)!==0)throw Error('Архив ZIP64 или многотомный ZIP не поддерживается.');
  const data=new Uint8Array(await file.slice(offset,offset+size).arrayBuffer()),d=view(data),entries=new Map();let p=0;
  for(let i=0;i<count;i++){
    if(u32(d,p)!==0x02014b50)throw Error('Повреждён каталог XLSX.');
    const len=u16(d,p+28),extra=u16(d,p+30),comment=u16(d,p+32),name=dec.decode(data.subarray(p+46,p+46+len));
    const item={name,method:u16(d,p+10),flags:u16(d,p+8),time:u16(d,p+12),date:u16(d,p+14),crc:u32(d,p+16),compressed:u32(d,p+20),size:u32(d,p+24),offset:u32(d,p+42)};
    if(item.flags&1)throw Error('XLSX защищён паролем. Сохраните незашифрованную копию.');
    if(item.compressed===0xffffffff||item.size===0xffffffff)throw Error('ZIP64 не поддерживается.');
    entries.set(name,item);p+=46+len+extra+comment;
  }
  async function raw(item){const h=view(new Uint8Array(await file.slice(item.offset,item.offset+30).arrayBuffer()));if(u32(h,0)!==0x04034b50)throw Error('Повреждён элемент XLSX.');const start=item.offset+30+u16(h,26)+u16(h,28);return file.slice(start,start+item.compressed);}
  async function stream(name){const item=entries.get(name);if(!item)throw Error('В XLSX не найден '+name);const src=(await raw(item)).stream();if(item.method===0)return src;if(item.method===8)return src.pipeThrough(new DecompressionStream('deflate-raw'));throw Error('Не поддерживается метод сжатия '+item.method);}
  async function readText(name){const reader=(await stream(name)).pipeThrough(new TextDecoderStream()).getReader();let result='';try{while(true){const {done,value}=await reader.read();if(done)return result;result+=value;}}finally{reader.releaseLock();}}
  return {file,entries,raw,stream,readText};
}

// Splits a large XML stream into individual row/si elements without parsing a whole DOM.
async function* elements(stream,tag){
  const reader=stream.pipeThrough(new TextDecoderStream()).getReader(),startRE=new RegExp('<([A-Za-z_][\\w.-]*:)?'+tag+'(?=[\\s>/])');let buf='',done=false;
  try{
    while(!done||buf){
      let start=buf.search(startRE);
      if(start<0){if(done){if(buf)yield {text:buf,element:false};break;}if(buf.length>32){yield {text:buf.slice(0,-32),element:false};buf=buf.slice(-32);}}
      else if(start>0){yield {text:buf.slice(0,start),element:false};buf=buf.slice(start);continue;}
      else {const prefix=buf.match(startRE)?.[1]??'',close='</'+prefix+tag+'>';const openEnd=buf.indexOf('>');if(openEnd!==-1){const end=buf[openEnd-1]==='/'?openEnd+1:buf.indexOf(close,openEnd+1);if(end!==-1){const n=buf[openEnd-1]==='/'?end:end+close.length;yield {text:buf.slice(0,n),element:true};buf=buf.slice(n);continue;}}if(done)throw Error('Незавершённый элемент XML: '+tag);}
      if(!done){const r=await reader.read();done=r.done;buf+=r.value??'';}
    }
  }finally{reader.releaseLock();}
}
function richText(s){return [...s.matchAll(/<(?:[A-Za-z_][\w.-]*:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?t>/g)].map(m=>unxml(m[1])).join('');}
function rowCells(row,strings,only=null){
  const cells=new Map();let seq=0;for(const m of row.matchAll(/<(?:[A-Za-z_][\w.-]*:)?c(?=[\s>/])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?c>)/g)){
    const ref=attr(m[1],'r'),col=ref?colNum(ref.match(/^[A-Z]+/)[0]):seq+1;seq=col;
    if(only&&!only.has(col))continue;const t=attr(m[1],'t'),content=m[2]??'',v=content.match(/<(?:[A-Za-z_][\w.-]*:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?v>/)?.[1];
    let value=null;if(t==='s'&&v!==undefined)value=strings[Number(v)]??null;else if(t==='inlineStr')value=richText(content);else if(v!==undefined)value=t==='str'||t==='e'||t==='b'?unxml(v):number(v);
    cells.set(col,{value,style:attr(m[1],'s'),type:t,raw:v===undefined?null:unxml(v)});
  }return cells;
}
// Only these original columns are retained in the downloadable report, in this order.
export const reportColumns=[['code','Код товара',14],['name','Наименование товара',48],['direction','Направление ИМ',23],['category','Категория ИМ',25],['group','Группа ИМ',25],['subgroup1','Подгруппа 1 ИМ',25],['subgroup2','Подгруппа 2',25],['brand','Бренд',22],['subgroup3','Подгруппа 3 ИМ',25],['alternatives','Группа альтернатив ИМ',24],['manager','Менеджер ИМ',28]];
export const utilityColumns=[['code','Товар',14],['name','Наименование',48],['direction','Направление ИМ',23],['category','Категория ИМ',25],['group','Группа ИМ',25],['subgroup2','Подгруппа 2',25],['brand','Бренд',22],['rawQty','Количество',18],['rawMoney','Сумма ЦР1',20]];
// Category was added in the new template; older utility exports remain valid.
function utilitySourceColumns(schema){return utilityColumns.filter(([key])=>key!=='category'||!schema||!!schema.map.category);}
function utilityMapping(cells){
  const map={},headers={};let last=0;
  for(const [col,cell] of cells){const h=normal(cell.value);last=Math.max(last,col);headers[col]=cell.value;
    if(h.startsWith('abc по шт.')||h.startsWith('abc по грн'))throw Error('Это уже обработанный файл ABC. Загрузите исходную выгрузку утилиты.');
    const entry=utilityColumns.find(([,label])=>normal(label)===h);
    if(entry&&map[entry[0]]==null)map[entry[0]]=col;
  }
  if(!utilityColumns.every(([key])=>key==='category'||map[key]))return null;
  return {map,headers,last};
}
function utilityRow(get,rn,seen,schema){
  const code=String(get('code')??'').trim();if(!code)return null;
  const name=String(get('name')??''),direction=String(get('direction')??'').trim(),category=String(get('category')??'').trim(),group=String(get('group')??'').trim(),subgroup2=String(get('subgroup2')??'').trim(),brand=String(get('brand')??'').trim();
  const rawQty=get('rawQty'),rawMoney=get('rawMoney'),dup=seen.has(code);seen.add(code);
  return {row:rn,code,name,direction,category,group,subgroup2,brand,rawQty,rawMoney,dup,sourceValues:utilitySourceColumns(schema).map(([key])=>{const value=get(key);return key==='rawQty'||key==='rawMoney'?number(value)??value:value;})};
}
export function parseUtilityText(text,progress=()=>{}){
  const rows=[],seen=new Set();let schema=null,headerRow=0,duplicates=0,lastRow=0;
  const lines=String(text).replace(/^\uFEFF/,'').split(/\r\n|\n|\r/);
  for(let i=0;i<lines.length;i++){
    const line=lines[i],rn=i+1,cells=line.split('\t'),getCol=col=>cells[col-1]??null;lastRow=rn;
    if(!schema){if(rn>30)break;schema=utilityMapping(new Map(cells.map((value,j)=>[j+1,{value}])));if(schema)headerRow=rn;continue;}
    if(!cells.some(v=>v.trim()))continue;
    // The exported utility surrounds the actual table with timestamps. Never treat them as SKUs.
    if(cells.slice(1).every(v=>!v.trim())&&/^\d{1,2}\.\d{1,2}\.\d{4}\s+\d{1,2}:\d{2}:\d{2}\s*$/.test(cells[0].trim()))continue;
    if(!String(getCol(schema.map.code)??'').trim()||cells.length<Math.max(...Object.values(schema.map)))throw Error('Утилита: проверьте структуру строки '+rn+' (код товара или столбцы отсутствуют).');
    const r=utilityRow(key=>getCol(schema.map[key]),rn,seen,schema);if(!r)continue;rows.push(r);duplicates+=r.dup?1:0;
    if(rows.length%10000===0)progress('Прочитано '+rows.length.toLocaleString('ru-RU')+' товаров…',Math.min(67,18+rows.length/5500));
  }
  if(!schema)throw Error('Не найдены столбцы утилиты: Товар, Наименование, Направление ИМ, Группа ИМ, Подгруппа 2, Бренд, Количество, Сумма ЦР1. Используйте шаблон.');
  if(!rows.length)throw Error('Нет строк с кодами товаров. Заполните шаблон и загрузите снова.');
  return {source:'utility',schema,headerRow,rows,lastRow,duplicates,numberFormats:[]};
}
export async function parseInput(file,source='net',progress=()=>{}){
  if(source==='net')return parseWorkbook(file,progress);
  if(source!=='utility')throw Error('Неизвестный источник данных.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes[0]===0x50&&bytes[1]===0x4b)return parseWorkbook(new Blob([bytes]),progress,'utility');
  if(bytes[0]===0xd0&&bytes[1]===0xcf)throw Error('Этот .xls является старой двоичной книгой Excel. Сохраните её как .xlsx по шаблону или загрузите текстовую выгрузку утилиты .xls.');
  progress('Чтение выгрузки утилиты…',10);let text;
  if(bytes[0]===0xff&&bytes[1]===0xfe)text=new TextDecoder('utf-16le').decode(bytes);
  else if(bytes[0]===0xfe&&bytes[1]===0xff)text=new TextDecoder('utf-16be').decode(bytes);
  else{try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{text=new TextDecoder('windows-1251').decode(bytes);}}
  return parseUtilityText(text,progress);
}
export function mapping(cells){
  const map={},headers={},priorities={};let last=0;
  // The source template starts with the eleven IM fields in A–K. Later columns
  // can have the same or shortened headers but contain a different classification.
  // Prefer A–K, then the exact template header, then the first recognized alias.
  function prefer(key,col,h){
    const index=reportColumns.findIndex(([k])=>k===key);
    const priority=index<0?0:(col===index+1?4:0)+(h===normal(reportColumns[index][1])?2:0);
    if(map[key]==null||priority>priorities[key]){map[key]=col;priorities[key]=priority;}
  }
  for(const [col,cell] of cells){const h=normal(cell.value);last=Math.max(last,col);headers[col]=cell.value;
    if(h.startsWith('abc по шт.')||h.startsWith('abc по грн'))throw Error('Это уже обработанный файл ABC. Загрузите исходный отчёт без вычисленных столбцов.');
    if(h==='код товара'||h==='код товару'||h==='sku')prefer('code',col,h);
    if(h==='наименование товара'||h==='назва товару'||h==='наименование')prefer('name',col,h);
    if(h==='направление им'||h==='напрямок ім')prefer('direction',col,h);
    if(h==='категория им'||h==='категория'||h==='категорія ім'||h==='категорія')prefer('category',col,h);
    if(h==='группа им'||h==='группа'||h==='група ім'||h==='група')prefer('group',col,h);
    if(/^(подгруппа|підгрупа)\s*1(?: (?:им|ім))?$/.test(h))prefer('subgroup1',col,h);
    if(/^(подгруппа|підгрупа)\s*2(?: (?:им|ім))?$/.test(h))prefer('subgroup2',col,h);
    if(h==='бренд'||h==='brand')prefer('brand',col,h);
    if(/^(подгруппа|підгрупа)\s*3(?: (?:им|ім))?$/.test(h))prefer('subgroup3',col,h);
    if(h==='группа альтернатив им'||h==='группа альтернатив'||h==='група альтернатив ім'||h==='група альтернатив')prefer('alternatives',col,h);
    if(h==='менеджер им'||h==='менеджер ім'||h==='менеджер')prefer('manager',col,h);
    if(h==='цена реализации'||h==='ціна реалізації')prefer('price',col,h);
    if(h.startsWith('средняя продажа им')||h.startsWith('средние продажи')||h.startsWith('середній продаж'))prefer('avg',col,h);
  }
  if(!['code','name','category','group','price','avg'].every(k=>map[k]))return null;
  return {map,headers,last,headerStyle:cells.get(map.avg)?.style};
}
// Read the original Excel number formats, so an identifier displayed with leading zeros
// or a custom format is displayed the same way in the generated report.
function parseNumberFormats(styles){
  const custom=new Map();for(const m of styles.matchAll(/<(?:[A-Za-z_][\w.-]*:)?numFmt(?=[\s/>])([^>]*)>/g)){const id=Number(attr(m[1],'numFmtId')),code=attr(m[1],'formatCode');if(Number.isInteger(id)&&code!==null)custom.set(id,code);}
  const xfs=styles.match(/<(?:[A-Za-z_][\w.-]*:)?cellXfs(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?cellXfs>/)?.[1]??'';
  return [...xfs.matchAll(/<(?:[A-Za-z_][\w.-]*:)?xf(?=[\s/>])([^>]*)>/g)].map(m=>{const id=Number(attr(m[1],'numFmtId')??0);return {id,code:custom.get(id)??null};});
}
function defaultColumnStyle(prefix,index){let style=null;for(const m of prefix.matchAll(/<(?:[A-Za-z_][\w.-]*:)?col(?=[\s/>])([^>]*)>/g)){const min=Number(attr(m[1],'min')),max=Number(attr(m[1],'max'));if(index>=min&&index<=max&&attr(m[1],'style')!==null)style=attr(m[1],'style');}return style;}
function relativePath(target){if(target.startsWith('/'))return target.slice(1);return 'xl/'+target.replace(/^\.\//,'');}

export async function parseWorkbook(file,progress=()=>{},source='net'){
  progress('Копирование исходного Excel в память браузера…',2);
  // Selected Files may be backed by an on-disk file that changes or becomes locked after parsing.
  // Keep an immutable browser-local snapshot for later export; no data leaves the browser.
  let snapshot;try{const bytes=await file.arrayBuffer();if(bytes.byteLength!==file.size)throw Error('Размер файла изменился');snapshot=new Blob([bytes],{type:file.type||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});}catch(e){throw Error('Не удалось прочитать исходный Excel. Закройте файл в Excel, сохраните его локальную копию и загрузите снова. '+(e?.message||''));}
  progress('Чтение структуры Excel…',4);const zip=await readZip(snapshot);const wb=await zip.readText('xl/workbook.xml'),rels=await zip.readText('xl/_rels/workbook.xml.rels');
  const sheets=[...wb.matchAll(/<(?:[A-Za-z_][\w.-]*:)?sheet(?=[\s>])([^>]*)\/?\s*>/g)].map(x=>({name:attr(x[1],'name'),id:attr(x[1],'r:id')}));
  const sh=sheets.find(x=>normal(x.name)==='отчет'||normal(x.name)==='отчёт')??sheets[0];if(!sh)throw Error('В книге нет листов.');
  const relations=[...rels.matchAll(/<(?:[A-Za-z_][\w.-]*:)?Relationship(?=[\s>])([^>]*)\/?\s*>/g)].map(m=>({id:attr(m[1],'Id'),target:attr(m[1],'Target'),type:attr(m[1],'Type')}));
  const sheetPath=relativePath(relations.find(r=>r.id===sh.id)?.target??'worksheets/sheet1.xml');
  const shared=relations.find(r=>r.type?.endsWith('/sharedStrings'));let strings=[];
  if(shared||zip.entries.has('xl/sharedStrings.xml')){progress('Чтение текстовых значений…',10);for await(const p of elements(await zip.stream(shared?relativePath(shared.target):'xl/sharedStrings.xml'),'si'))if(p.element)strings.push(richText(p.text));}
  const stylesRel=relations.find(r=>r.type?.endsWith('/styles'));const stylePath=stylesRel?relativePath(stylesRel.target):'xl/styles.xml';const numberFormats=zip.entries.has(stylePath)?parseNumberFormats(await zip.readText(stylePath)):[];
  progress('Чтение строк отчёта…',18);let schema=null,headerRow=0,rows=[],lastRow=0,processed=0,seen=new Set(),duplicates=0,only=null,prefix='',alternativeDefaultStyle=null;
  for await(const p of elements(await zip.stream(sheetPath),'row')){
    if(!p.element){if(!schema)prefix+=p.text;continue;}const tag=p.text.slice(0,p.text.indexOf('>')+1),rn=Number(attr(tag,'r'))||lastRow+1;lastRow=rn;
    if(!schema){if(rn>30)throw Error(source==='utility'?'Не найдены обязательные столбцы утилиты. Используйте Excel-шаблон.':'Не найдены обязательные столбцы: код товара, наименование, категория ИМ, группа ИМ, цена реализации и средняя продажа ИМ.');schema=(source==='utility'?utilityMapping:mapping)(rowCells(p.text,strings));if(schema){headerRow=rn;only=new Set(Object.values(schema.map));alternativeDefaultStyle=defaultColumnStyle(prefix,schema.map.alternatives);prefix='';}continue;}
    const c=rowCells(p.text,strings,only),get=k=>c.get(schema.map[k])?.value??null,code=String(get('code')??'').trim();if(source==='utility'){if(!code){if(utilityColumns.some(([key])=>String(get(key)??'').trim()))throw Error('Утилита: отсутствует код товара в строке '+rn);continue;}const r=utilityRow(get,rn,seen,schema);rows.push(r);duplicates+=r.dup?1:0;if(++processed%10000===0)progress(`Прочитано ${processed.toLocaleString('ru-RU')} товаров…`,Math.min(67,18+processed/5500));continue;}if(!code)continue;
    const category=String(get('category')??'').trim(),name=String(get('name')??''),direction=String(get('direction')??'').trim(),group=String(get('group')??'').trim(),subgroup1=String(get('subgroup1')??'').trim(),subgroup2=String(get('subgroup2')??'').trim(),brand=String(get('brand')??'').trim(),rawAvg=get('avg'),rawPrice=get('price');
    const avg=number(rawAvg),price=number(rawPrice),blankAvg=rawAvg===null||String(rawAvg).trim()==='',blankPrice=rawPrice===null||String(rawPrice).trim()==='';
    const dup=seen.has(code+'\0'+category);duplicates+=dup?1:0;seen.add(code+'\0'+category);
    const alt=c.get(schema.map.alternatives),altStyle=alt?.style??alternativeDefaultStyle??'0';
    rows.push({row:rn,code,name,category,direction,group,subgroup1,subgroup2,brand,rawAvg,avg,price,blankAvg,blankPrice,dup,alternativeRaw:alt?.raw??null,alternativeType:alt?.type??null,alternativeStyle:altStyle,sourceValues:reportColumns.map(([key])=>get(key))});
    if(++processed%10000===0)progress(`Прочитано ${processed.toLocaleString('ru-RU')} товаров…`,Math.min(67,18+processed/5500));
  }
  if(!schema)throw Error(source==='utility'?'Не найдены обязательные столбцы утилиты. Используйте Excel-шаблон.':'Структура файла не соответствует шаблону. Проверьте столбцы «Категория ИМ», «Группа ИМ», код, название, цену и средние продажи.');if(!rows.length)throw Error('Нет строк с кодами товаров.');
  return {source,sh,sheetPath,schema,headerRow,rows,lastRow,duplicates,numberFormats};
}

const order=['A','B','C','—'];
export const abcLevels=Object.freeze({store:'Магазин Итого',direction:'Направление ИМ',category:'Категория ИМ',group:'Группа ИМ',subgroup1:'Подгруппа 1 ИМ',subgroup2:'Подгруппа 2',brand:'Бренд'});
export function groupFor(row,level='category'){return level==='store'?abcLevels.store:String(row[level]??'').trim();}
export const exclusionLabels=['Уценка','Маркетинг','Уценка + маркетинг'];
export function exclusionFor(row){const name=normal(row.name),group=normal(row.group),discount=name.includes('уценка')||name.includes('уцінка'),marketing=group==='товары для маркетинга'||group==='товари для маркетингу';return discount&&marketing?exclusionLabels[2]:discount?exclusionLabels[0]:marketing?exclusionLabels[1]:'';}
function classify(group,key,a,b){
  const cl=key==='qty'?'qClass':'mClass',share=key==='qty'?'qShare':'mShare',cum=key==='qty'?'qCum':'mCum';
  const valid=group.filter(r=>r[key]!==null),total=valid.reduce((s,r)=>s+r[key],0);
  if(!Number.isFinite(total))throw Error('Суммарные продажи превышают допустимый диапазон.');
  const positive=valid.filter(r=>r[key]>0).sort((x,y)=>y[key]-x[key]||x.row-y.row);let running=0;
  for(const r of positive){const before=running/total;running+=r[key];r[share]=r[key]/total*100;r[cum]=Math.min(100,running/total*100);r[cl]=before<a/100-1e-12?'A':before<b/100-1e-12?'B':'C';}
  for(const r of valid)if(r[key]===0){r[share]=0;r[cum]=total?100:0;r[cl]='C';}
  return total;
}
function validateLevel(data,level){
  if(!Object.hasOwn(abcLevels,level))throw Error('Выберите допустимый уровень ABC.');
  if(level!=='store'&&data.schema&&!data.schema.map[level])throw Error('В исходном файле не найден столбец «'+abcLevels[level]+'». Выберите другой уровень расчёта или загрузите полный шаблон.');
}
export function calculate(data,options={a:80,b:95},progress=()=>{}){
  const {a,b}=options;if(!Number.isFinite(a)||!Number.isFinite(b)||a<=0||b<=a||b>=100)throw Error('Укажите границы: 0 < A < B < 100%.');
  const utility=data.source==='utility',level=options.level??(utility&&!data.schema?.map.category?'group':'category');validateLevel(data,level);data.levelResults=null;data.multiSummary=null;
  const newFrom=options.newFrom==null?null:numericCode(options.newFrom);
  if(options.newFrom!=null&&newFrom===null)throw Error('Введите начальный код новинок — целое неотрицательное число.');
  let newCount=0;
  const groups=new Map(),allCategories=new Set(),warnings={blankAvg:0,unavailableAvg:0,invalidAvg:0,missingPrice:0,missingCategory:0,duplicates:0,blankQty:0,invalidQty:0,blankMoney:0,invalidMoney:0,missingAlternatives:!utility&&!!data.schema&&!data.schema.map.alternatives},excluded={count:0,qty:0,money:0,types:exclusionLabels.map(label=>({label,count:0,qty:0,money:0}))};
  for(const r of data.rows){const code=newFrom===null?null:numericCode(r.code);r.isNew=code!==null&&code>=newFrom;if(r.isNew)newCount++;r.exclusion=exclusionFor(r);r.qClass=r.mClass=r.exclusion||'—';r.qShare=r.qCum=r.mShare=r.mCum=null;const notes=[];const ordinary=!r.exclusion;
    r.abcGroup=groupFor(r,level);if(r.abcGroup)allCategories.add(r.abcGroup);
    if(!ordinary)notes.push('Исключено из ABC: '+r.exclusion);
    if(utility){
      const metric=(raw,blankKey,invalidKey,label)=>{if(raw==null||String(raw).trim()===''||unavailableAverage(raw)){if(ordinary)warnings[blankKey]++;notes.push(label+': пусто / н/д → 0');return 0;}const n=number(raw);if(n===null||n<0){if(ordinary)warnings[invalidKey]++;notes.push(label+': некорректное значение');return null;}return n;};
      r.qty=metric(r.rawQty,'blankQty','invalidQty','Количество');r.money=metric(r.rawMoney,'blankMoney','invalidMoney','Сумма ЦР1');r.avgUnavailable=false;r.priceMissing=false;
    }else{
    r.avgUnavailable=unavailableAverage(r.rawAvg);
    if(r.avgUnavailable){if(ordinary)warnings.unavailableAvg++;notes.push('Проверьте форматы и средние продажи: н/д → 0');}
    else if(r.blankAvg){if(ordinary)warnings.blankAvg++;notes.push('Пустые средние продажи → 0');}
    else if(r.avg===null||r.avg<0){if(ordinary)warnings.invalidAvg++;notes.push('Некорректные средние продажи');}
    const avg=r.blankAvg||r.avgUnavailable?0:r.avg;
    r.qty=avg!==null&&avg>=0&&Number.isFinite(avg*30)?avg*30:null;
    r.priceMissing=!Number.isFinite(r.price)||r.price<0;
    r.money=r.qty===0?0:r.qty!==null&&!r.priceMissing&&Number.isFinite(r.qty*r.price)?r.qty*r.price:null;
    if(r.priceMissing){if(ordinary){warnings.missingPrice++;r.mClass='C';}notes.push('Нет цены на товар в Нетстоке');}
    }
    if(!r.abcGroup){if(ordinary){warnings.missingCategory++;if(r.qty===0)r.qClass='C';if(r.money===0)r.mClass='C';}}
    else if(ordinary){if(!groups.has(r.abcGroup))groups.set(r.abcGroup,[]);groups.get(r.abcGroup).push(r);}
    if(!ordinary){const type=excluded.types[exclusionLabels.indexOf(r.exclusion)];type.count++;type.qty+=r.qty??0;type.money+=r.money??0;excluded.count++;excluded.qty+=r.qty??0;excluded.money+=r.money??0;}
    if(r.dup){if(ordinary)warnings.duplicates++;notes.push('Повтор кода в категории');}r.baseStatus=notes.join('; ');r.status=[r.baseStatus,!r.abcGroup?'Не заполнено: '+abcLevels[level]:''].filter(Boolean).join('; ');
  }
  progress('Независимый ABC по штукам и гривнам…',72);const cats=[];let i=0;
  for(const [category,group] of groups){const qty=classify(group,'qty',a,b),money=classify(group,'money',a,b),q=[0,0,0,0],m=[0,0,0,0],qValue=[0,0,0,0],mValue=[0,0,0,0];
    for(const r of group){const qi=order.indexOf(r.qClass),mi=order.indexOf(r.mClass);q[qi]++;m[mi]++;qValue[qi]+=r.qty??0;mValue[mi]+=r.money??0;}
    cats.push({category,count:group.length,qty,money,q,m,qValue,mValue});if(++i%10===0)progress(`Обработано групп расчёта: ${i} / ${groups.size}`,72+20*i/groups.size);
  }
  cats.sort((x,y)=>y.money-x.money||x.category.localeCompare(y.category,'ru'));
  const total={count:data.rows.length-excluded.count,qty:0,money:0,q:[0,0,0,0],m:[0,0,0,0],qValue:[0,0,0,0],mValue:[0,0,0,0]};
  for(const r of data.rows){if(r.exclusion)continue;const qi=order.indexOf(r.qClass),mi=order.indexOf(r.mClass);total.q[qi]++;total.m[mi]++;total.qty+=r.qty??0;total.money+=r.money??0;total.qValue[qi]+=r.qty??0;total.mValue[mi]+=r.money??0;}
  data.summary={source:utility?'utility':'net',cats,total,excluded,newCount,sourceCount:data.rows.length,allCategories:[...allCategories],warnings,options:{...options,level},levelLabel:abcLevels[level]};progress('Расчёт завершён',100);return data.summary;
}

// Cache compact per-level results instead of duplicating the original workbook rows.
export function calculateMany(data,options={a:80,b:95},progress=()=>{}){
  const levels=[...new Set(options.levels??[options.level??(data.source==='utility'&&!data.schema?.map.category?'group':'category')])];
  if(!levels.length)throw Error('Выберите хотя бы один уровень ABC.');
  levels.forEach(level=>validateLevel(data,level));
  const levelResults=new Map(),summaries={},n=data.rows.length;
  for(let i=0;i<levels.length;i++){
    const level=levels[i],report=(message,pct)=>progress(`${abcLevels[level]} (${i+1}/${levels.length}) · ${message}`,68+(i+(Math.max(0,Math.min(100,pct))-68)/32)*32/levels.length);
    const summary=calculate(data,{...options,level},report);summaries[level]=summary;
    const qClass=new Uint8Array(n),mClass=new Uint8Array(n),qShare=new Float64Array(n),qCum=new Float64Array(n),mShare=new Float64Array(n),mCum=new Float64Array(n);
    for(let j=0;j<n;j++){const r=data.rows[j];qClass[j]=order.indexOf(r.qClass);mClass[j]=order.indexOf(r.mClass);qShare[j]=r.qShare??NaN;qCum[j]=r.qCum??NaN;mShare[j]=r.mShare??NaN;mCum[j]=r.mCum??NaN;}
    levelResults.set(level,{qClass,mClass,qShare,qCum,mShare,mCum});
  }
  data.levelResults=levelResults;data.multiSummary={levels,summaries};progress('Расчёт всех выбранных уровней завершён',100);return data.multiSummary;
}
function savedClass(r,saved,key,index){return r.exclusion||order[saved[key][index]]||'—';}
function savedNumber(n){return Number.isNaN(n)?null:n;}
function rowForLevel(r,saved,level,i){const abcGroup=groupFor(r,level);return {...r,abcGroup,qClass:savedClass(r,saved,'qClass',i),mClass:savedClass(r,saved,'mClass',i),qShare:savedNumber(saved.qShare[i]),qCum:savedNumber(saved.qCum[i]),mShare:savedNumber(saved.mShare[i]),mCum:savedNumber(saved.mCum[i]),status:[r.baseStatus,!abcGroup?'Не заполнено: '+abcLevels[level]:''].filter(Boolean).join('; ')};}

const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
async function compressedPart(name,source){let crc=0xffffffff,size=0;const checksum=new TransformStream({transform(chunk,controller){for(let i=0;i<chunk.length;i++)crc=crcTable[(crc^chunk[i])&255]^(crc>>>8);size+=chunk.length;controller.enqueue(chunk);}});const reader=source.pipeThrough(checksum).pipeThrough(new CompressionStream('deflate-raw')).getReader(),chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;chunks.push(value);}}catch(e){throw Error('Не удалось сформировать лист Excel ('+name+'): '+(e?.message||String(e)));}finally{reader.releaseLock();}const blob=new Blob(chunks);return {name,method:8,crc:(crc^0xffffffff)>>>0,size,compressed:blob.size,blob,time:0,date:33};}
async function zipBlob(zip,replacements){const locals=[],central=[];let offset=0,cs=0;
  for(const [name,old] of zip.entries){const e=replacements.get(name)??{...old,blob:await zip.raw(old)},n=enc.encode(name),lh=new Uint8Array(30+n.length),lv=view(lh),ch=new Uint8Array(46+n.length),cv=view(ch);
    p32(lv,0,0x04034b50);p16(lv,4,20);p16(lv,6,0x800);p16(lv,8,e.method);p16(lv,10,e.time);p16(lv,12,e.date);p32(lv,14,e.crc);p32(lv,18,e.compressed);p32(lv,22,e.size);p16(lv,26,n.length);lh.set(n,30);
    p32(cv,0,0x02014b50);p16(cv,4,20);p16(cv,6,20);p16(cv,8,0x800);p16(cv,10,e.method);p16(cv,12,e.time);p16(cv,14,e.date);p32(cv,16,e.crc);p32(cv,20,e.compressed);p32(cv,24,e.size);p16(cv,28,n.length);p32(cv,42,offset);ch.set(n,46);
    locals.push(lh,e.blob);central.push(ch);offset+=lh.length+e.compressed;cs+=ch.length;
  }
  const end=new Uint8Array(22),ev=view(end);p32(ev,0,0x06054b50);p16(ev,8,central.length);p16(ev,10,central.length);p32(ev,12,cs);p32(ev,16,offset);
  if(offset+cs>0xffffffff)throw Error('Результат слишком большой для стандартного XLSX.');return new Blob([...locals,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const titles=['Средние продажи','ABC по шт.','ABC по грн','НОВИНКА','Проверьте форматы и средние продажи'];
function cellXml(ref,value,style,shared){if(value===null||value===undefined||value==='')return '';const s=style!=null?` s="${xml(style)}"`:'';if(typeof value==='number')return `<c r="${ref}"${s}><v>${Number(value.toPrecision(15))}</v></c>`;return `<c r="${ref}"${s} t="s"><v>${shared(String(value))}</v></c>`;}
function alternativeCellXml(ref,value,row,style,shared){
  const raw=row.alternativeRaw,type=row.alternativeType,sty=style==null?'':` s="${style}"`;
  if(raw!=null){
    if((type==null||type==='n')&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))return `<c r="${ref}"${sty}><v>${xml(raw)}</v></c>`;
    if((type==='b'||type==='e'||type==='d'))return `<c r="${ref}"${sty} t="${type}"><v>${xml(raw)}</v></c>`;
  }
  return cellXml(ref,value,style,shared);
}
function alternativeExportStyles(data){
  const styleMap=new Map(),numFormats=[],formats=new Map(),extraXfs=[];
  for(const row of data.rows){const key=row.alternativeStyle;if(key==null||styleMap.has(key))continue;const src=data.numberFormats?.[Number(key)];if(!src||!src.id){styleMap.set(key,null);continue;}
    let id=src.id;if(src.code!=null){if(!formats.has(src.code)){const next=164+numFormats.length;formats.set(src.code,next);numFormats.push({id:next,code:src.code});}id=formats.get(src.code);}else if(id>=164){styleMap.set(key,null);continue;}
    const index=3+extraXfs.length;extraXfs.push(`<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`);styleMap.set(key,index);
  }
  const numFmtXml=numFormats.length?`<numFmts count="${numFormats.length}">${numFormats.map(f=>`<numFmt numFmtId="${f.id}" formatCode="${xml(f.code)}"/>`).join('')}</numFmts>`:'';return {styleMap,numFmtXml,extraXfs};
}
function textStream(iterator){const it=iterator[Symbol.asyncIterator]();return new ReadableStream({async pull(controller){try{let chunk='';while(chunk.length<65536){const v=await it.next();if(v.done){if(chunk)controller.enqueue(enc.encode(chunk));controller.close();return;}chunk+=v.value;}controller.enqueue(enc.encode(chunk));}catch(e){controller.error(e);}}});}
const spreadsheetNs='http://schemas.openxmlformats.org/spreadsheetml/2006/main',relationshipNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships',packageNs='http://schemas.openxmlformats.org/package/2006/relationships',xmlDeclaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function workbookParts(fullRange,levels,alternativeStyles){
  const sheetOverrides=levels.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join(''),sheets=levels.map((level,i)=>`<sheet name="${xml(abcLevels[level])}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join(''),filterRange=fullRange.replace(/([A-Z]+)([0-9]+)/g,'$$$1$$$2'),filters=levels.map((level,i)=>`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xml(abcLevels[level])}'!${filterRange}</definedName>`).join(''),sheetRels=levels.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${relationshipNs}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('');
  return new Map([
  ['[Content_Types].xml',xmlDeclaration+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`],
  ['_rels/.rels',xmlDeclaration+`<Relationships xmlns="${packageNs}"><Relationship Id="rId1" Type="${relationshipNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
  ['xl/workbook.xml',xmlDeclaration+`<workbook xmlns="${spreadsheetNs}" xmlns:r="${relationshipNs}"><bookViews><workbookView/></bookViews><sheets>${sheets}</sheets><definedNames>${filters}</definedNames></workbook>`],
  ['xl/_rels/workbook.xml.rels',xmlDeclaration+`<Relationships xmlns="${packageNs}">${sheetRels}<Relationship Id="rId${levels.length+1}" Type="${relationshipNs}/styles" Target="styles.xml"/><Relationship Id="rId${levels.length+2}" Type="${relationshipNs}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
  ['xl/styles.xml',xmlDeclaration+`<styleSheet xmlns="${spreadsheetNs}">${alternativeStyles.numFmtXml}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC00000"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF147D73"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${3+alternativeStyles.extraXfs.length}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>${alternativeStyles.extraXfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]
]);}
export async function exportWorkbook(data,progress=()=>{}){
  if(!data.summary)throw Error('Сначала рассчитайте ABC.');const utility=data.source==='utility',sourceColumns=utility?utilitySourceColumns(data.schema):reportColumns,levels=data.multiSummary?.levels??[data.summary.options.level],headers=[...sourceColumns.map(c=>c[1]),...(utility?titles.slice(1,4):titles)],last=colName(headers.length),n=data.rows.length;
  if(n+1>1048576)throw Error('Размер отчёта превышает лимит Excel.');
  const fullRange=`A1:${last}${n+1}`,widths=[...sourceColumns.map(c=>c[2]),...(utility?[24,24,14]:[20,24,24,14,30])],cols=widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join(''),colNames=headers.map((_,i)=>colName(i+1));
  // Excel shared strings are reused over all sheets, substantially reducing file size for multiple ABC levels.
  const alternativeStyles=alternativeExportStyles(data);const strings=[],indices=new Map();let stringCount=0;function shared(value){stringCount++;if(indices.has(value))return indices.get(value);const i=strings.length;indices.set(value,i);strings.push(value);return i;}
  function valuesFor(r,i,saved){const source=r.sourceValues??sourceColumns.map(([key])=>r[key]??null);const abc=[saved?savedClass(r,saved,'qClass',i):r.qClass,saved?savedClass(r,saved,'mClass',i):r.mClass,r.isNew?'ДА':''];if(utility)return [...source,...abc];const avg=Object.hasOwn(r,'rawAvg')?r.rawAvg:r.avg;return [...source,avg,...abc,[r.avgUnavailable?'ДА':'',r.priceMissing?'Нет цены на товар в Нетстоке':''].filter(Boolean).join('; ')];}
  async function* transform(level,k){const saved=data.levelResults?.get(level);
    yield xmlDeclaration+`<worksheet xmlns="${spreadsheetNs}"><dimension ref="${fullRange}"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/><selection pane="topRight" activeCell="C1" sqref="C1"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/><selection pane="bottomRight" activeCell="C2" sqref="C2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData><row r="1" ht="48" customHeight="1">${headers.map((value,i)=>cellXml(colNames[i]+'1',value,i<sourceColumns.length?'1':'2',shared)).join('')}</row>`;
    for(let i=0;i<n;i++){const rn=i+2,row=data.rows[i],values=valuesFor(row,i,saved);yield `<row r="${rn}">${values.map((v,j)=>!utility&&j===9?alternativeCellXml(colNames[j]+rn,v,row,alternativeStyles.styleMap.get(row.alternativeStyle),shared):cellXml(colNames[j]+rn,v,null,shared)).join('')}</row>`;if((i+1)%10000===0)progress(`${abcLevels[level]} (${k+1}/${levels.length}) · запись ${(i+1).toLocaleString('ru-RU')} строк`,5+88*(k+(i+1)/n)/levels.length);}
    yield `</sheetData><autoFilter ref="${fullRange}"/></worksheet>`;
  }
  async function* stringTable(){yield xmlDeclaration+`<sst xmlns="${spreadsheetNs}" count="${stringCount}" uniqueCount="${strings.length}">`;for(const value of strings)yield `<si><t xml:space="preserve">${xml(value)}</t></si>`;yield '</sst>';}
  const parts=new Map();progress('Формирование отчёта…',5);
  for(let k=0;k<levels.length;k++){const level=levels[k],path=`xl/worksheets/sheet${k+1}.xml`;progress(`Формирование листа «${abcLevels[level]}» (${k+1}/${levels.length})`,5+88*k/levels.length);parts.set(path,await compressedPart(path,textStream(transform(level,k))));}
  progress('Сборка книги Excel…',94);for(const [name,content] of workbookParts(fullRange,levels,alternativeStyles))parts.set(name,await compressedPart(name,new Blob([content]).stream()));const sharedPath='xl/sharedStrings.xml';parts.set(sharedPath,await compressedPart(sharedPath,textStream(stringTable())));
  const result=await zipBlob({entries:parts},parts);progress('Отчёт готов',100);return result;
}

export function query(data,filters={}){
  const {category='',abcGroup='',q='',m='',search='',page=1,pageSize=50,sort='source'}=filters,term=normal(search),level=filters.level??data.summary?.options.level,saved=data.levelResults?.get(level);
  if(data.levelResults&&!saved)throw Error('Этот уровень ABC не рассчитан.');
  const list=[];for(let i=0;i<data.rows.length;i++){const r=data.rows[i];if(category&&r.category!==category)continue;if(abcGroup&&(saved?groupFor(r,level):r.abcGroup)!==abcGroup)continue;if(q&&(saved?savedClass(r,saved,'qClass',i):r.qClass)!==q)continue;if(m&&(saved?savedClass(r,saved,'mClass',i):r.mClass)!==m)continue;if(term&&!normal(r.code+' '+r.name).includes(term))continue;list.push(i);}
  if(sort==='qty')list.sort((a,b)=>(data.rows[b].qty??-1)-(data.rows[a].qty??-1)||data.rows[a].row-data.rows[b].row);else if(sort==='money')list.sort((a,b)=>(data.rows[b].money??-1)-(data.rows[a].money??-1)||data.rows[a].row-data.rows[b].row);
  const pages=Math.max(1,Math.ceil(list.length/pageSize)),p=Math.min(Math.max(1,page),pages);return {total:list.length,pages,page:p,rows:list.slice((p-1)*pageSize,p*pageSize).map(i=>saved?rowForLevel(data.rows[i],saved,level,i):data.rows[i])};
}
