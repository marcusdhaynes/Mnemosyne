import 'dart:io';
import 'package:path/path.dart' as p;

const _marker='.mnemosyne-stage-v1';
const _kinds=['crypto','ocr'];
Future<Directory> createPrivateStage(Directory home,String kind)async{
  if(!_kinds.contains(kind))throw ArgumentError('Invalid stage type');
  await home.create(recursive:true);
  final dir=await home.createTemp('Mnemosyne-'+kind+'-stage-');
  try{
    final marker=File(p.join(dir.path,_marker));
    await marker.create(exclusive:true);
    await marker.writeAsString('Mnemosyne stage v1:'+kind,flush:true);
    return dir;
  }catch(_){try{await dir.delete(recursive:true);}catch(_){}rethrow;}
}
Future<bool> _eligible(Directory home,Directory dir,DateTime now)async{
  try{
    final root=await home.resolveSymbolicLinks();
    if(await FileSystemEntity.type(dir.path,followLinks:false)!=FileSystemEntityType.directory)return false;
    final canonical=await dir.resolveSymbolicLinks(),name=p.basename(canonical);
    if(p.dirname(canonical)!=root)return false;
    final match=RegExp(r'^Mnemosyne-(crypto|ocr)-stage-[A-Za-z0-9_-]+$').firstMatch(name);
    if(match==null)return false;
    final marker=File(p.join(canonical,_marker));
    if(await FileSystemEntity.type(marker.path,followLinks:false)!=FileSystemEntityType.file||await marker.length()>64)return false;
    if(await marker.readAsString()!='Mnemosyne stage v1:'+match[1]!)return false;
    final stat=await marker.stat();
    return now.difference(stat.modified)>=const Duration(hours:24);
  }catch(_){return false;}
}
Future<List<Directory>> stalePrivateStages(Directory home,{DateTime? now})async{
  if(!await home.exists())return [];
  final result=<Directory>[],clock=now??DateTime.now();
  await for(final entry in home.list(followLinks:false)){
    if(entry is Directory&&await _eligible(home,entry,clock))result.add(entry);
  }
  return result;
}
Future<int> removeStalePrivateStages(Directory home,List<Directory> approved,{DateTime? now})async{
  final clock=now??DateTime.now();var count=0;
  for(final dir in approved){
    if(await _eligible(home,dir,clock)){
      await dir.delete(recursive:true);count++;
    }
  }
  return count;
}
