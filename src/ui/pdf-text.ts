import { GlobalWorkerOptions,getDocument } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc=worker;
export async function pdfLines(file:File) {
  if(file.size>10_000_000) throw new Error('Максимальный размер PDF — 10 МБ.');
  const parser=getDocument({data:await file.arrayBuffer(),stopAtErrors:true});
  try{
    const doc=await parser.promise;
    if(doc.numPages>30)throw new Error('Раздели выписку на файлы не больше 30 страниц.');
    const result:string[]=[];
    for(let page=1;page<=doc.numPages;page++){
      const content=await (await doc.getPage(page)).getTextContent();
      const lines=new Map<number,{text:string;x:number}[]>();
      for(const item of content.items){
        if(!('str' in item)||!item.str.trim())continue;
        const y=Math.round(item.transform[5]??0);
        const row=lines.get(y)??[];
        row.push({text:item.str,x:item.transform[4]??0}); lines.set(y,row);
      }
      result.push(...[...lines].sort(([a],[b])=>b-a).map(([,row])=>row.sort((a,b)=>a.x-b.x).map(part=>part.text).join(' ')));
    }
    return result;
  }finally{await parser.destroy();}
}
