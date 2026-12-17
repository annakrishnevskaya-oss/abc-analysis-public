let data = null;
const progress = (message, percent) => postMessage({type:'progress', message, percent});
onmessage = async ({data: msg}) => {
  try {
    if (msg.type === 'load') {
      data = null;
      data = await parseWorkbook(msg.file, progress);
      postMessage({type:'ready',bundle:calculateMany(data,msg.options,progress)});
    } else if (msg.type === 'calculate') {
      if (!data) throw Error('Сначала загрузите Excel.');
      postMessage({type:'ready',bundle:calculateMany(data,msg.options,progress)});
    } else if (msg.type === 'query') {
      if(data?.summary)postMessage({type:'rows',id:msg.id,...query(data,msg.filters)});
    } else if (msg.type === 'export') {
      if (!data?.summary) throw Error('Сначала рассчитайте ABC.');
      postMessage({type:'export',blob:await exportWorkbook(data,progress)});
    }
  } catch(e) { postMessage({type:'error',operation:msg.type,message:e?.message??String(e)}); }
};
