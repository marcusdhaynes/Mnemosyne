import 'package:sqflite/sqflite.dart';
import 'catalog.dart';

const maxBulkSelection=5000;
const bulkActions=['add-album','remove-album','primary-album','add-tags','remove-tags','favorite','unfavorite','trash','restore'];
List<String> parseBulkTags(String input){
  final result=<String>[],seen=<String>{};
  for(final raw in input.split(',')){
    final tag=raw.trim();
    if(tag.isEmpty)continue;
    if(tag.length>120||RegExp(r'[\x00-\x1f\x7f]').hasMatch(tag))throw ArgumentError('Invalid tag');
    if(seen.add(tag.toLowerCase()))result.add(tag);
    if(result.length>100)throw ArgumentError('Too many tags');
  }
  return result;
}
String mergeBulkTags(String existing,List<String> tags,{required bool remove}){
  final keys=tags.map((v)=>v.toLowerCase()).toSet();
  final original=existing.split(',').map((v)=>v.trim()).where((v)=>v.isNotEmpty).toList();
  if(remove)return original.where((v)=>!keys.contains(v.toLowerCase())).join(', ');
  final seen=original.map((v)=>v.toLowerCase()).toSet();
  return [...original,...tags.where((v)=>seen.add(v.toLowerCase()))].join(', ');
}
class BulkResult {
  final int changed,unchanged,skipped;
  const BulkResult(this.changed,this.unchanged,this.skipped);
}
/// All catalog changes commit together or roll back together. No media files
/// are written, renamed, moved or deleted.
Future<BulkResult> applyBulkEdit(Catalog catalog,Iterable<String> selection,String action,{String? album,String? tags})async{
  final ids=selection.toSet();
  if(ids.isEmpty||ids.length>maxBulkSelection||ids.any((id)=>!RegExp(r'^[a-f0-9]{64}$').hasMatch(id))||!bulkActions.contains(action))throw ArgumentError('Invalid bulk edit');
  final albumAction=action.endsWith('-album'),tagAction=action.endsWith('-tags');
  if(albumAction&&(album==null||album.isEmpty))throw ArgumentError('Choose an album');
  final words=tagAction?parseBulkTags(tags??''):<String>[];
  if(tagAction&&words.isEmpty)throw ArgumentError('Enter tags');
  return catalog.db.transaction((t)async{
    if(albumAction&&(await t.query('albums',columns:['id'],where:'id=?',whereArgs:[album],limit:1)).isEmpty)throw StateError('Album no longer exists');
    var changed=0,unchanged=0,skipped=0;
    for(final id in ids){
      final rows=await t.query('photos',columns:['id','tags','primary_album','favorite','trashed'],where:'id=?',whereArgs:[id],limit:1);
      if(rows.isEmpty){skipped++;continue;}
      final row=rows.single;
      if((action=='restore'&&row['trashed']!=1)||(action!='restore'&&action!='trash'&&row['trashed']==1)){skipped++;continue;}
      final patch=<String,Object?>{};
      var membershipChanged=false;
      if(albumAction){
        final members=(await t.query('memberships',columns:['album'],where:'photo=?',whereArgs:[id],orderBy:'album')).map((r)=>r['album'] as String).toList();
        if(action=='remove-album'){
          if(members.remove(album)){await t.delete('memberships',where:'photo=? AND album=?',whereArgs:[id,album]);membershipChanged=true;}
        }else if(!members.contains(album)){
          await t.insert('memberships',{'photo':id,'album':album});
          members.add(album!);membershipChanged=true;
        }
        final primary=choosePrimary(members,action=='primary-album'?album:row['primary_album'] as String?);
        if(primary!=row['primary_album'])patch['primary_album']=primary;
      }else if(tagAction){
        final original=(row['tags'] as String?)??'',next=mergeBulkTags(original,words,remove:action=='remove-tags');
        if(original!=next)patch['tags']=next;
      }else{
        final field=action=='favorite'||action=='unfavorite'?'favorite':'trashed';
        final value=action=='favorite'||action=='trash'?1:0;
        if(row[field]!=value)patch[field]=value;
      }
      if(patch.isNotEmpty)await t.update('photos',patch,where:'id=?',whereArgs:[id]);
      if(patch.isNotEmpty||membershipChanged){changed++;}else{unchanged++;}
    }
    return BulkResult(changed,unchanged,skipped);
  });
}
