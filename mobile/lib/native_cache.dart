import 'dart:io';
import 'package:path/path.dart' as p;
import 'catalog.dart';

const nativeCacheBudgetKey='native-preview-budget-mib';
const nativeCacheBudgets=[0,32,64,128,256,512,1024];
const _mib=1024*1024;
final _thumbName=RegExp(r'^[a-f0-9]{64}\.jpg$');
class NativeCacheEntry {
 final String id,path;
 final int bytes;
 final DateTime modified;
 const NativeCacheEntry(this.id,this.path,this.bytes,this.modified);
}
class NativeCacheResult {
 final int before,after,removed,protectedCount;
 final bool paused;
 const NativeCacheResult(this.before,this.after,this.removed,this.protectedCount,this.paused);
}
Future<List<NativeCacheEntry>> inventoryNativeCache(Catalog cat)async{
 final directory=Directory(p.join(cat.root.path,'thumbs'));
 if(await FileSystemEntity.type(directory.path,followLinks:false)!=FileSystemEntityType.directory)throw StateError('Preview directory unavailable');
 final rows=<NativeCacheEntry>[];
 await for(final entity in directory.list(followLinks:false)){
  final name=p.basename(entity.path);
  if(entity is! File||!_thumbName.hasMatch(name))continue;
  if(rows.length>=250000)throw StateError('Preview inventory exceeds maintenance limit');
  final stat=await entity.stat();
  if(stat.type!=FileSystemEntityType.file)continue;
  rows.add(NativeCacheEntry(name.substring(0,64),entity.path,stat.size,stat.modified));
 }
 return rows;
}
Future<int> nativeCacheBytes(Catalog cat)async=>(await inventoryNativeCache(cat)).fold<int>(0,(sum,row)=>sum+row.bytes);
Future<int> nativeCacheBudget(Catalog cat)async{
 final value=int.tryParse(await cat.readSetting(nativeCacheBudgetKey)??'')??0;
 return nativeCacheBudgets.contains(value)?value:0;
}
Future<NativeCacheResult> applyNativeCacheBudget(Catalog cat,int mib,{bool Function()? cancelled})async{
 if(!nativeCacheBudgets.contains(mib))throw ArgumentError('Unsupported cache budget');
 await cat.setting(nativeCacheBudgetKey,mib.toString());
 return trimNativeCache(cat,mib*_mib,cancelled:cancelled);
}
/// Explicit, serialized maintenance only. Oldest written previews first, not LRU.
/// Keep reference-only and damaged/unavailable originals' previews.
Future<NativeCacheResult> trimNativeCache(Catalog cat,int maxBytes,{bool Function()? cancelled})async{
 if(maxBytes<0)throw ArgumentError('Invalid cache budget');
 final rows=await inventoryNativeCache(cat);
 final before=rows.fold<int>(0,(sum,row)=>sum+row.bytes);
 var remaining=before,removed=0,protectedCount=0,paused=false;
 if(maxBytes==0)return NativeCacheResult(before,before,0,0,false);
 rows.sort((a,b){final order=a.modified.compareTo(b.modified);return order!=0?order:a.id.compareTo(b.id);});
 for(final row in rows){
  if(remaining<=maxBytes)break;
  if(cancelled?.call()==true){paused=true;break;}
  try{
   final photos=await cat.db.query('photos',where:'id=?',whereArgs:[row.id],limit:1);
   if(photos.isEmpty){protectedCount++;continue;}
   final photo=photos.single;
   final extension=photo['extension'];
   if(extension is! String||!RegExp(r'^\.[a-z0-9]+$').hasMatch(extension)){protectedCount++;continue;}
   final original=File(cat.original(photo));
   if(await FileSystemEntity.type(original.path,followLinks:false)!=FileSystemEntityType.file||await original.length()!=photo['bytes']||await digestFile(original)!=row.id){protectedCount++;continue;}
   if(cancelled?.call()==true){paused=true;break;}
   final file=File(row.path);
   if(await FileSystemEntity.type(file.path,followLinks:false)!=FileSystemEntityType.file){protectedCount++;continue;}
   final stat=await file.stat();
   if(stat.size!=row.bytes||stat.modified!=row.modified){protectedCount++;continue;}
   await file.delete();
   remaining-=row.bytes;removed++;
  }catch(_){protectedCount++;}
  await Future<void>.delayed(Duration.zero);
 }
 return NativeCacheResult(before,remaining,removed,protectedCount,paused);
}
