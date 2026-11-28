import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import 'catalog.dart';
import 'library_location.dart';

const exportPageSql="SELECT p.*,m.captured,m.corrected_capture,m.corrected_gps,m.latitude,m.longitude,m.make,m.model,m.width,m.height,v.duration_ms,a.name AS primary_name FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id LEFT JOIN video_info v ON v.photo=p.id LEFT JOIN albums a ON a.id=p.primary_album WHERE p.trashed=0 AND p.id>? AND (? IS NULL OR EXISTS(SELECT 1 FROM memberships x WHERE x.photo=p.id AND x.album=?)) ORDER BY p.id LIMIT ?";
String exportSlug(String value){
  final safe=value.replaceAll(RegExp(r'[^A-Za-z0-9_-]+'),'-').replaceAll(RegExp(r'^-+|-+$'),'');
  return safe.isEmpty?'item':safe.length>48?safe.substring(0,48):safe;
}
String exportAlbumDirectory(String id,String name)=>'album-'+exportSlug(name)+'-'+sha256.convert(utf8.encode(id)).toString();
String exportFileName(Map<String,Object?> row){
  final id=row['id'] as String,extension=row['extension'] as String;
  if(!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)||!RegExp(r'^(\.[a-z0-9]+)?$').hasMatch(extension)||extension.length>16)throw ArgumentError('Invalid asset identity');
  return 'media-'+exportSlug(p.basenameWithoutExtension(row['name'] as String))+'-'+id+extension;
}
class MediaExportResult {
  final Directory directory;
  final int copied,missing,failed;
  final bool cancelled;
  const MediaExportResult(this.directory,this.copied,this.missing,this.failed,this.cancelled);
}
Future<MediaExportResult> exportMedia(Catalog catalog,Directory parent,{Set<String>? selection,String? album,bool organize=true,bool sidecars=true,bool includeGps=false,required bool Function() cancelled,required void Function(int,int,int) progress})async{
  if(selection!=null&&(selection.isEmpty||selection.length>5000||selection.any((id)=>!RegExp(r'^[a-f0-9]{64}$').hasMatch(id))))throw ArgumentError('Invalid selection');
  if(selection!=null&&album!=null)throw ArgumentError('Choose one export scope');
  final base=await parent.resolveSymbolicLinks(),active=await catalog.root.resolveSymbolicLinks();
  if(base==active||p.isWithin(active,base))throw ArgumentError('Choose a destination outside the active library');
  final directory=Directory(p.join(base,'Mnemosyne-export-'+libraryToken()));
  if(await directory.exists())throw StateError('Export destination already exists');
  await directory.create();
  final media=await Directory(p.join(directory.path,'media')).create();
  final manifest=File(p.join(directory.path,'manifest.jsonl'));
  await manifest.create(exclusive:true);
  final output=await manifest.open(mode:FileMode.writeOnly);
  var copied=0,missing=0,failed=0;
  final selected=selection?.toList();selected?.sort();
  final chosenRows=album==null?<Map<String,Object?>>[]:await catalog.db.query('albums',where:'id=?',whereArgs:[album],limit:1);
  final chosen=chosenRows.isEmpty?null:chosenRows.single;
  try{
    if(album!=null&&chosen==null)throw StateError('Album no longer exists');
    var cursor='',index=0;
    while(!cancelled()){
      final List<Map<String,Object?>> rows;
      if(selected==null){
        rows=await catalog.db.rawQuery(exportPageSql,[cursor,album,album,100]);
      }else{
        if(index>=selected.length)break;
        final ids=selected.skip(index).take(100).toList();index+=ids.length;
        final placeholders=List.filled(ids.length,'?').join(',');
        rows=await catalog.db.rawQuery("SELECT p.*,m.captured,m.corrected_capture,m.corrected_gps,m.latitude,m.longitude,m.make,m.model,m.width,m.height,v.duration_ms,a.name AS primary_name FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id LEFT JOIN video_info v ON v.photo=p.id LEFT JOIN albums a ON a.id=p.primary_album WHERE p.trashed=0 AND p.id IN ("+placeholders+") ORDER BY p.id",ids);
        final found=rows.map((r)=>r['id']).toSet();
        for(final id in ids.where((id)=>!found.contains(id))){missing++;await output.writeString(jsonEncode({'id':id,'status':'missing-or-trashed'})+'\n');}
        if(rows.isEmpty)continue;
      }
      if(rows.isEmpty)break;
      for(final row in rows){
        if(cancelled())break;
        final id=row['id'] as String;cursor=id;
        final groups=await catalog.db.rawQuery('SELECT a.id,a.name FROM memberships m JOIN albums a ON a.id=m.album WHERE m.photo=? ORDER BY a.id',[id]);
        final record=<String,Object?>{'id':id,'name':row['name'],'bytes':row['bytes'],'tags':row['tags'],'favorite':row['favorite']==1,'albums':groups,'primary_album':row['primary_album'],'capture_date':row['captured'],'capture_corrected':row['corrected_capture']!=null,'camera_make':row['make'],'camera_model':row['model'],'width':row['width'],'height':row['height'],'duration_ms':row['duration_ms'],if(includeGps)'latitude':row['latitude'],if(includeGps)'longitude':row['longitude']};
        File? target,side;bool ownTarget=false,ownSide=false;
        try{
          final source=await catalog.resolveOriginal(row);
          if(source==null){missing++;record['status']='unavailable';}
          else{
            final folder=organize?(chosen!=null?exportAlbumDirectory(chosen['id'] as String,chosen['name'] as String):row['primary_name']!=null?exportAlbumDirectory(row['primary_album'] as String,row['primary_name'] as String):'unfiled'):'all';
            final out=await Directory(p.join(media.path,folder)).create(recursive:true);
            final name=exportFileName(row);
            target=File(p.join(out.path,name));
            await target.create(exclusive:true);ownTarget=true;
            await source.copy(target.path);
            if(await target.length()!=row['bytes']||await digestFile(target)!=id)throw StateError('Copy verification failed');
            final handle=await target.open(mode:FileMode.append);try{await handle.flush();}finally{await handle.close();}
            record['path']='media/'+folder+'/'+name;
            record['status']='copied';
            if(sidecars){
              side=File(target.path+'.json');await side.create(exclusive:true);ownSide=true;
              await side.writeAsString(jsonEncode(record),flush:true);
            }
            copied++;
          }
        }catch(_){
          failed++;record.remove('path');record['status']='failed';
          if(ownSide){try{await side?.delete();}catch(_){}}
          if(ownTarget){try{await target?.delete();}catch(_){}}
        }
        await output.writeString(jsonEncode(record)+'\n');
        progress(copied,missing,failed);
      }
    }
    await output.flush();
  }finally{await output.close();}
  final stopped=cancelled();
  final marker=File(p.join(directory.path,'export.tmp'));
  await marker.create(exclusive:true);
  await marker.writeAsString(jsonEncode({'format':1,'state':stopped?'cancelled':'complete','copied':copied,'missing':missing,'failed':failed,'gps_in_metadata':includeGps,'sidecars':sidecars,'layout':organize?'primary-album':'flat','manifest':'manifest.jsonl','original_bytes_preserved':true}),flush:true);
  await marker.rename(p.join(directory.path,'export.json'));
  return MediaExportResult(directory,copied,missing,failed,stopped);
}
