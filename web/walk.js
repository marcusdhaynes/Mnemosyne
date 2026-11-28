// Permission-aware traversal. Errors are yielded as records, not swallowed or thrown out of sibling traversal.
export async function* walkDirectory(handle,{cancelled=()=>false,prefix=''}={}){
  try{
    for await(const [name,entry] of handle.entries()){
      if(cancelled())return;
      const path=prefix+name;
      if(entry.kind==='directory'){yield* walkDirectory(entry,{cancelled,prefix:path+'/'});continue;}
      if(entry.kind!=='file')continue;
      try{yield {file:await entry.getFile(),path};}
      catch(error){yield {error:String(error),path};}
    }
  }catch(error){yield {error:String(error),path:prefix||handle.name||'Selected folder'};}
}
