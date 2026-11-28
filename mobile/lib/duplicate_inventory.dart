import 'dart:io';
import 'catalog.dart';

/// Count catalog links separately from actual files. A gallery identifier or
/// tracked-source identifier is not proof that an additional copy exists.
const duplicateInventorySql="WITH links AS (SELECT photo,COUNT(*) AS n FROM sources GROUP BY photo), refs AS (SELECT photo,COUNT(*) AS n FROM external_refs GROUP BY photo) SELECT p.*,COALESCE(l.n,0) AS links,COALESCE(r.n,0) AS refs FROM photos p LEFT JOIN links l ON l.photo=p.id LEFT JOIN refs r ON r.photo=p.id WHERE p.trashed=0 AND (COALESCE(l.n,0)>1 OR COALESCE(r.n,0)>0) ORDER BY p.bytes DESC,p.id ASC LIMIT ? OFFSET ?";
const duplicatePathLimit=100;
class CopyCheck {
  final String path,status;
  final bool managed;
  const CopyCheck(this.path,this.status,this.managed);
}
class CopyInventory {
  final List<CopyCheck> paths;
  final bool partial;
  final int bytes;
  const CopyInventory(this.paths,this.partial,this.bytes);
  int get verified=>paths.where((r)=>r.status=='verified').length;
  // Logical redundancy, not allocated filesystem bytes. Hard links, clones,
  // filesystem compression and cloud placeholders can change actual savings.
  int get logicalRedundantBytes=>verified>1?(verified-1)*bytes:0;
  CopyCheck? get recommended{
    for(final path in paths){if(path.managed&&path.status=='verified')return path;}
    for(final path in paths){if(path.status=='verified')return path;}
    return null;
  }
}
class DuplicateInventory {
  final Catalog catalog;
  DuplicateInventory(this.catalog);
  Future<List<Map<String,Object?>>> page({int offset=0,int limit=41})=>catalog.db.rawQuery(duplicateInventorySql,[limit.clamp(1,101).toInt(),offset<0?0:offset]);
  Future<CopyInventory> verify(Map<String,Object?> photo,{required bool Function() cancelled,required void Function(int) progress})async{
    final id=photo['id'] as String,bytes=photo['bytes'] as int;
    if(!RegExp(r'^[0-9a-f]{64}$').hasMatch(id)||bytes<0||!RegExp(r'^(\.[a-z0-9]+)?$').hasMatch(photo['extension'] as String))throw ArgumentError('Invalid catalog identity');
    final refs=await catalog.db.query('external_refs',columns:['path'],where:'photo=?',whereArgs:[id],orderBy:'path',limit:duplicatePathLimit+1);
    final managed=catalog.original(photo);
    final paths=[managed,...refs.take(duplicatePathLimit).map((r)=>r['path'] as String)];
    final seen=<String>{},result=<CopyCheck>[];
    var partial=refs.length>duplicatePathLimit;
    for(var i=0;i<paths.length;i++){
      if(cancelled()){partial=true;break;}
      final path=paths[i],file=File(path);
      var status='unavailable';
      try{
        final type=await FileSystemEntity.type(path,followLinks:false);
        if(type==FileSystemEntityType.link){status='alias or link';}
        else if(type==FileSystemEntityType.file){
          final canonical=await file.resolveSymbolicLinks();
          if(!seen.add(canonical)){status='alias or link';}
          else{
            final before=await file.stat();
            if(before.size!=bytes){status='changed';}
            else{
              final hash=await digestFile(file),after=await file.stat();
              status=hash==id&&before.size==after.size&&before.modified==after.modified&&before.changed==after.changed?'verified':'changed';
            }
          }
        }
      }catch(_){status='unavailable';}
      result.add(CopyCheck(path,status,i==0));progress(result.length);
    }
    return CopyInventory(result,partial,bytes);
  }
}
/// Resolution is a useful review hint, never a claim about visual quality.
String? higherResolutionSide(Map<String,Object?> row){
  int? pixels(String side){
    final w=row['width_'+side],h=row['height_'+side];
    if(w is! int||h is! int||w<=0||h<=0)return null;
    return w*h;
  }
  final a=pixels('a'),b=pixels('b');
  if(a==null||b==null||a==b)return null;
  return a>b?'a':'b';
}
