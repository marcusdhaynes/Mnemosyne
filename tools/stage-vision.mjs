import {mkdtemp,rm,mkdir,copyFile,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const temp=await mkdtemp(join(tmpdir(),'mnemosyne-vision-')),out=resolve('web/vendor/vision-v1');
const modelOrigin='https://storage.googleapis.com/tfjs-models/tfjs/mobilenet_v1_0.25_224/';
const fixture='https://raw.githubusercontent.com/tensorflow/tfjs-examples/master/mobilenet/cat.jpg';
async function download(url,max){const r=await fetch(url,{signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error('Model asset download failed: '+r.status+' '+url);const b=Buffer.from(await r.arrayBuffer());if(!b.length||b.length>max)throw Error('Invalid asset size');return b}
async function pack(pkg,key){const target=join(temp,key);await mkdir(target);const r=JSON.parse(execFileSync('npm',['pack',pkg,'--ignore-scripts','--json','--pack-destination',temp],{encoding:'utf8'}));execFileSync('tar',['-xzf',join(temp,r[0].filename),'-C',target,'--strip-components=1']);return target}
try{
 await rm(out,{recursive:true,force:true});await mkdir(join(out,'model'),{recursive:true});
 const tf=await pack('@tensorflow/tfjs@4.22.0','tf'),mobile=await pack('@tensorflow-models/mobilenet@2.1.1','labels');
 await copyFile(join(tf,'dist','tf.min.js'),join(out,'tf.min.js'));
 for(const [dir,name,url] of [[tf,'tensorflow','https://raw.githubusercontent.com/tensorflow/tfjs/tfjs-v4.22.0/LICENSE'],[mobile,'mobilenet','https://raw.githubusercontent.com/tensorflow/tfjs-models/master/LICENSE']]){
  const file=(await readdir(dir)).find(x=>/^LICENSE(?:\.txt|\.md)?$/i.test(x));
  const data=file?await readFile(join(dir,file)):await download(url,100000);
  if(!data.toString().includes('Apache License'))throw Error('Expected Apache license for '+name);
  await writeFile(join(out,name+'-LICENSE.txt'),data);
 }
 const require=createRequire(join(mobile,'package.json')),classes=require('./dist/imagenet_classes.js').IMAGENET_CLASSES;
 const labels=Array.from({length:1000},(_,i)=>classes[i]);if(labels.some(x=>typeof x!=='string'))throw Error('Invalid ImageNet labels');await writeFile(join(out,'labels.json'),JSON.stringify(labels));
 const data=await download(modelOrigin+'model.json',4000000),model=JSON.parse(data);
 if(!model.modelTopology||!Array.isArray(model.weightsManifest))throw Error('Invalid MobileNet manifest');
 await writeFile(join(out,'model','model.json'),data);
 const digests={};for(const name of new Set(model.weightsManifest.flatMap(g=>g.paths))){if(!/^[a-zA-Z0-9_.-]+$/.test(name)||name==='.'||name==='..')throw Error('Invalid model path');const b=await download(modelOrigin+name,16000000);await writeFile(join(out,'model',name),b);digests[name]=createHash('sha256').update(b).digest('hex')}
 await writeFile(join(out,'provenance.json'),JSON.stringify({model:modelOrigin,modelSha256:createHash('sha256').update(data).digest('hex'),weights:digests,runtime:'@tensorflow/tfjs@4.22.0',labels:'@tensorflow-models/mobilenet@2.1.1'}));
 await mkdir('web/test-fixtures',{recursive:true});await writeFile('web/test-fixtures/mobilenet-cat.jpg',await download(fixture,2000000));
 console.log('Staged local MobileNet v1 0.25 assets and acceptance fixture');
}finally{await rm(temp,{recursive:true,force:true})}
