import {fieldError} from './planSave.js';
export async function api(path, options={}) {
  const headers=new Headers(options.headers);
  if(options.body && !(options.body instanceof FormData)) headers.set('Content-Type','application/json');
  const response=await fetch('/api'+path,{credentials:'same-origin',...options,headers});
  let result;
  try{result=await response.json();}catch{throw Error('서버 응답을 읽을 수 없습니다.');}
  if(!response.ok){
    const d=result?.detail;
    const err=Error(typeof d==='string'?d:Array.isArray(d)?d.map(x=>fieldError(x)).join(', '):'요청을 처리하지 못했습니다.');
    err.status=response.status;err.fields=Array.isArray(d)?d:null;throw err;
  }
  return result;
}
export const post=(path,obj)=>api(path,{method:'POST',body:JSON.stringify(obj)});
