import {createHash} from 'node:crypto';
import {segment} from './business-drive.mjs';

const API='https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,md5Checksum,sha256Checksum,parents';
const blockSize=8*1024*1024;

// Server-only adapter. Caller resolves identity, validates image type using actual bytes,
// checks current consent, serializes jobs, reserves quota, and supplies trusted original bytes.
// Do not expose the upload URL, access token, or arbitrary Drive folder IDs to clients.
export async function uploadOriginal({drive,getAccessToken,context,relativeFolders=[],name,mimeType,size,readRange,fetchImpl=fetch,checkConsent,recordResult}) {
  if (typeof checkConsent!=='function'||typeof recordResult!=='function'||typeof readRange!=='function') throw new Error('Missing trusted upload dependencies');
  if(context?.consent!==true || !await checkConsent(context)) throw new Error('Cloud backup consent required');
  if(!Number.isSafeInteger(size)||size<=0) throw new Error('Invalid image size');
  if(typeof mimeType!=='string'||!/^image\/[a-z0-9][a-z0-9.+-]*$/i.test(mimeType)) throw new Error('Expected validated image MIME type');
  const filename=segment(name);
  const parent=await drive.ensureOriginalParent(context,relativeFolders);
  const token=await getAccessToken();
  if(!token)throw new Error('Business OAuth unavailable');
  const start=await fetchImpl(API,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Upload-Content-Type':mimeType,'X-Upload-Content-Length':String(size)},body:JSON.stringify({name:filename,mimeType,parents:[parent]})});
  if(!start.ok)throw new Error('Drive upload initialization failed: '+start.status);
  const uri=new URL(start.headers.get('location')||'invalid');
  if(uri.origin!=='https://www.googleapis.com'||!uri.pathname.startsWith('/upload/drive/v3/files'))throw new Error('Unexpected Drive upload location');
  const sha=createHash('sha256'),md5=createHash('md5');
  let final;
  for(let offset=0;offset<size;offset+=blockSize){
    if(!await checkConsent(context))throw new Error('Cloud backup consent revoked');
    const count=Math.min(blockSize,size-offset);
    const bytes=await readRange(offset,count);
    if(!(bytes instanceof Uint8Array)||bytes.byteLength!==count)throw new Error('Original bytes unavailable');
    sha.update(bytes);md5.update(bytes);
    const res=await fetchImpl(uri.toString(),{method:'PUT',redirect:'manual',headers:{'Content-Type':mimeType,'Content-Length':String(count),'Content-Range':'bytes '+offset+'-'+(offset+count-1)+'/'+size},body:bytes});
    if(offset+count<size){
      if(res.status!==308||res.headers.get('range')!=='bytes=0-'+(offset+count-1))throw new Error('Drive upload interrupted; reconcile before retry');
    }else{
      if(!res.ok)throw new Error('Drive upload finalization failed: '+res.status);
      final=await res.json();
    }
  }
  const sha256=sha.digest('hex'),md5Checksum=md5.digest('hex');
  if(!final?.id||Number(final.size)!==size||!final.parents?.includes(parent)||final.md5Checksum!==md5Checksum||(final.sha256Checksum&&final.sha256Checksum!==sha256))throw new Error('Drive verification failed; reconcile before retry');
  await recordResult({context,relativeFolders,filename,size,sha256,driveFileId:final.id});
  return {fileId:final.id,sha256,size};
}
