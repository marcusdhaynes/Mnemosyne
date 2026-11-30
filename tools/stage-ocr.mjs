import {mkdtemp,rm,mkdir,copyFile,readdir,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
const dir=await mkdtemp(join(tmpdir(),'mnemosyne-ocr-')),out=resolve('web/vendor/ocr-v1');
const packages=[['tesseract.js@6.0.1','engine'],['tesseract.js-core@6.0.0','core'],['@tesseract.js-data/eng@1.0.0','english'],['@tesseract.js-data/ara@1.0.0','arabic'],['@tesseract.js-data/ind@1.0.0','indonesian']];
async function find(root,name){for(const entry of await readdir(root,{withFileTypes:true})){const p=join(root,entry.name);if(entry.isDirectory()){const f=await find(p,name);if(f)return f}else if(entry.name===name)return p}return null}
try{
 for(const [pkg,key] of packages){const target=join(dir,key);await mkdir(target);const result=JSON.parse(execFileSync('npm',['pack',pkg,'--ignore-scripts','--json','--pack-destination',dir],{encoding:'utf8'}));execFileSync('tar',['-xzf',join(dir,result[0].filename),'-C',target,'--strip-components=1']);}
 await rm(out,{recursive:true,force:true});await mkdir(join(out,'core'),{recursive:true});await mkdir(join(out,'lang'),{recursive:true});
 for(const name of ['tesseract.min.js','worker.min.js'])await copyFile(join(dir,'engine','dist',name),join(out,name));
 const names=(await readdir(join(dir,'core'))).filter(n=>/^tesseract-core.*\.wasm(?:\.js)?$/.test(n));
 if(!names.includes('tesseract-core-lstm.wasm.js')||!names.includes('tesseract-core-simd-lstm.wasm.js'))throw Error('Missing expected OCR core variants');
 for(const name of names)await copyFile(join(dir,'core',name),join(out,'core',name));
 for(const [key,lang] of [['english','eng'],['arabic','ara'],['indonesian','ind']]){const name=lang+'.traineddata.gz',preferred=join(dir,key,'4.0.0_best_int',name);const data=await stat(preferred).then(()=>preferred).catch(()=>find(join(dir,key),name));if(!data)throw Error('Missing OCR language model '+lang);await copyFile(data,join(out,'lang',name))}
 for(const [,key] of packages){const license=await find(join(dir,key),'LICENSE')||await find(join(dir,key),'LICENSE.md');if(license)await copyFile(license,join(out,key+'-LICENSE.txt'))}
 await writeFile(join(out,'versions.json'),JSON.stringify(packages.map(x=>x[0])));
 console.log('Staged pinned local OCR assets',names);
}finally{await rm(dir,{recursive:true,force:true})}
