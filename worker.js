let data = null;
const progress = (message, percent) => postMessage({type:'progress', message, percent});
const calculationProgress=(message,pct)=>progress(message,pct*.82);
async function prepareReport(automatic){
  try{const notify=automatic?(message,pct)=>progress(message,82+pct*.18):progress;postMessage({type:'export',blob:await exportWorkbook(data,notify)});}
  catch(e){postMessage({type:'error',operation:'export',message:e?.message??String(e)});}
}
onmessage = async ({data: msg}) => {
  try {
    if(msg.type==='inspect'){
      data=null;data=await parseInput(msg.file,msg.source,progress);
      postMessage({type:'input-ready',hasCategory:!!data.schema.map.category,count:data.rows.length});
    } else if (msg.type === 'load'||msg.type === 'calculate') {
      if(msg.type==='load'){data=null;data=await parseInput(msg.file,msg.source,calculationProgress);}
      if(!data)throw Error('Сначала загрузите Excel.');
      const bundle=calculateMany(data,msg.options,calculationProgress);
      postMessage({type:'ready',bundle});
      await prepareReport(true);
    } else if (msg.type === 'query') {
      if(data?.summary)postMessage({type:'rows',id:msg.id,...query(data,msg.filters)});
    } else if (msg.type === 'export') {
      if (!data?.summary) throw Error('Сначала рассчитайте ABC.');
      await prepareReport(false);
    }
  } catch(e) { postMessage({type:'error',operation:msg.type,message:e?.message??String(e)}); }
};
