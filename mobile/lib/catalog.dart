import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as im;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' as ffi;
bool isPhoto(String name) => RegExp(r'\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|dng|cr2|cr3|nef|arw|raf|orf|rw2)$', caseSensitive:false).hasMatch(name);
Future<String> digestFile(File f) async => (await sha256.bind(f.openRead()).first).toString();
String? choosePrimary(List<String> members,String? requested) => members.contains(requested) ? requested : (members.isEmpty?null:members.first);
Uint8List? makeThumb(String path) { try { final original=im.decodeImage(File(path).readAsBytesSync()); if(original==null)return null; final fixed=im.bakeOrientation(original); final factor=min(1.0,320/max(fixed.width,fixed.height)); final thumb=im.copyResize(fixed,width:max(1,(fixed.width*factor).round()),height:max(1,(fixed.height*factor).round()));return Uint8List.fromList(im.encodeJpg(thumb,quality:75)); } catch (_) { return null; } }
class Catalog {
  late final Database db; late final Directory root; bool _ingesting=false;
  static const schema=2;
  int recoveryWarnings=0;
  Future<void> open({Directory? directory,DatabaseFactory? factory}) async {
    root=directory??Directory(p.join((await getApplicationSupportDirectory()).path,'Iris'));
    await root.create(recursive:true);
    for(final name in ['originals','thumbs']){await Directory(p.join(root.path,name)).create(recursive:true);}
    if(factory==null&&(Platform.isWindows||Platform.isLinux)){ffi.sqfliteFfiInit();factory=ffi.databaseFactoryFfi;}
    final path=p.join(root.path,'catalog.db');
    db=factory!=null?await factory.openDatabase(path,options:OpenDatabaseOptions(version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade)):await openDatabase(path,version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade);
    await recoverPending();
  }
  Future<void> _upgrade(Database d,int old,int next) async {if(old<2)await _storageSchema(d);}
  Future<void> _storageSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS external_refs(path TEXT PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE)');
    await d.execute('CREATE INDEX IF NOT EXISTS external_refs_photo ON external_refs(photo)');
    await d.execute('CREATE TABLE IF NOT EXISTS pending_imports(job TEXT PRIMARY KEY,id TEXT NOT NULL,name TEXT NOT NULL,bytes INTEGER NOT NULL,date INTEGER NOT NULL,extension TEXT NOT NULL,source TEXT NOT NULL,modified INTEGER NOT NULL)');
  }
  Future<void> _configure(Database d) async {await d.execute('PRAGMA foreign_keys=ON');}
  Future<void> _create(Database d,int v) async {await d.execute('CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT NOT NULL,bytes INTEGER NOT NULL,date INTEGER NOT NULL,extension TEXT NOT NULL,favorite INTEGER DEFAULT 0,trashed INTEGER DEFAULT 0,tags TEXT DEFAULT \'\',primary_album TEXT)');await d.execute('CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE NOT NULL)');await d.execute('CREATE TABLE memberships(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,album TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,PRIMARY KEY(photo,album))');await d.execute('CREATE INDEX membership_album ON memberships(album,photo)');await d.execute('CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,modified INTEGER NOT NULL)');await d.execute('CREATE INDEX photo_date ON photos(date DESC)');await d.execute('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');await _storageSchema(d);}
  String original(Map<String,Object?> photo)=>p.join(root.path,'originals',photo['id'].toString()+photo['extension'].toString());
  String thumb(String id)=>p.join(root.path,'thumbs',id+'.jpg');
  Future<bool> known(String source,int modified) async {final r=await db.rawQuery('SELECT photos.id,photos.extension FROM sources JOIN photos ON photos.id=sources.photo WHERE source=? AND modified=?',[source,modified]);return r.isNotEmpty&&await File(original(r.first)).exists();}
  /// Resolve a managed or external original, verifying its content identity.
  Future<File?> resolveOriginal(Map<String,Object?> photo) async {
    final id=photo['id'] as String;
    final paths=[original(photo),...(await db.query('external_refs',where:'photo=?',whereArgs:[id],orderBy:'path')).map((r)=>r['path'] as String)];
    for(final path in paths){
      try{final file=File(path);if(await file.exists()&&await file.length()==photo['bytes']&&await digestFile(file)==id)return file;}catch(_){}
    }
    return null;
  }
  String _extension(String name)=>p.extension(name).toLowerCase().replaceAll(RegExp(r'[^a-z0-9.]'),'');
  Future<void> _attach(DatabaseExecutor t,Map<String,Object?> row,{String? reference}) async {
    final id=row['id'] as String;
    await t.insert('photos',{'id':id,'name':row['name'],'bytes':row['bytes'],'date':row['date'],'extension':row['extension']},conflictAlgorithm:ConflictAlgorithm.ignore);
    await t.insert('sources',{'source':row['source'],'photo':id,'modified':row['modified']},conflictAlgorithm:ConflictAlgorithm.replace);
    if(reference!=null){await t.insert('external_refs',{'path':reference,'photo':id},conflictAlgorithm:ConflictAlgorithm.replace);}
  }
  Future<void> _cacheThumb(File file,String id,int bytes) async {
    try{if(bytes>=40*1024*1024||await File(thumb(id)).exists())return;
      final thumbnail=await compute(makeThumb,file.path);
      if(thumbnail!=null){await File(thumb(id)).writeAsBytes(thumbnail,flush:true);}
    }catch(e){debugPrint('Thumbnail cache failed: $e');}
  }
  /// Reference only persistent, user-authorized filesystem paths.
  Future<bool> reference(File file,{required String name,required String source,required int modified,required int date}) async {
    if(_ingesting)throw StateError('Importer must be serialized');
    _ingesting=true;
    try{
      final path=await file.resolveSymbolicLinks();
      if(p.isWithin(root.path,path))throw StateError('Cannot reference internal library files');
      final originalFile=File(path),before=await originalFile.stat();
      final id=await digestFile(originalFile),after=await originalFile.stat();
      if(before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed)throw StateError('Source changed during indexing; retry');
      final old=await db.query('photos',where:'id=?',whereArgs:[id]);
      await db.transaction((t)=>_attach(t,{'id':id,'name':name,'bytes':after.size,'date':date,'extension':old.isEmpty?_extension(name):old.first['extension'],'source':source,'modified':modified},reference:path));
      await _cacheThumb(originalFile,id,after.size);
      return old.isEmpty;
    }finally{_ingesting=false;}
  }
  File _stage(String job)=>File(p.join(root.path,'originals','.stage-'+job));
  File _destination(Map<String,Object?> row)=>File(p.join(root.path,'originals',row['id'].toString()+row['extension'].toString()));
  Future<void> _finishPending(Map<String,Object?> row) async {
    final job=row['job'] as String,id=row['id'] as String;
    if(!RegExp(r'^[0-9]+
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {final args=<Object?>[];final where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];if(view=='favorites')where.add('p.favorite=1');if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id)');if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id AND m.album=?)');args.add(view.substring(6));}if(q.isNotEmpty){where.add('(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships m JOIN albums a ON a.id=m.album WHERE m.photo=p.id AND instr(lower(a.name),lower(?))>0))');args.addAll([q,q,q]);}args.add(limit);return db.rawQuery('SELECT p.* FROM photos p WHERE '+where.join(' AND ')+' ORDER BY p.date DESC LIMIT ?',args);}
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
).hasMatch(job)||!RegExp(r'^[0-9a-f]{64}
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {final args=<Object?>[];final where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];if(view=='favorites')where.add('p.favorite=1');if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id)');if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id AND m.album=?)');args.add(view.substring(6));}if(q.isNotEmpty){where.add('(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships m JOIN albums a ON a.id=m.album WHERE m.photo=p.id AND instr(lower(a.name),lower(?))>0))');args.addAll([q,q,q]);}args.add(limit);return db.rawQuery('SELECT p.* FROM photos p WHERE '+where.join(' AND ')+' ORDER BY p.date DESC LIMIT ?',args);}
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
).hasMatch(id)||!RegExp(r'^(\.[a-z0-9]+)?
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {final args=<Object?>[];final where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];if(view=='favorites')where.add('p.favorite=1');if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id)');if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id AND m.album=?)');args.add(view.substring(6));}if(q.isNotEmpty){where.add('(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships m JOIN albums a ON a.id=m.album WHERE m.photo=p.id AND instr(lower(a.name),lower(?))>0))');args.addAll([q,q,q]);}args.add(limit);return db.rawQuery('SELECT p.* FROM photos p WHERE '+where.join(' AND ')+' ORDER BY p.date DESC LIMIT ?',args);}
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
).hasMatch(row['extension'] as String))throw StateError('Invalid import journal');
    final stage=_stage(job),dest=_destination(row);
    if(await dest.exists()){
      if(await digestFile(dest)!=id)throw StateError('Managed original failed verification; retained');
    }else{
      if(!await stage.exists()||await digestFile(stage)!=id)throw StateError('Incomplete staged original; retained');
      await stage.rename(dest.path);
    }
    await db.transaction((t)async{
      await _attach(t,row);
      await t.delete('pending_imports',where:'job=?',whereArgs:[job]);
    });
    if(await stage.exists()&&await digestFile(stage)==id){try{await stage.delete();}catch(_){recoveryWarnings++;}}
    await _cacheThumb(dest,id,row['bytes'] as int);
  }
  Future<void> recoverPending() async {
    recoveryWarnings=0;
    for(final row in await db.query('pending_imports',orderBy:'job')){
      try{await _finishPending(row);}catch(e){recoveryWarnings++;debugPrint('Import recovery retained data: $e');}
    }
    await for(final file in Directory(p.join(root.path,'originals')).list(followLinks:false)){
      if(file is File&&p.basename(file.path).startsWith('.stage-')){
        final job=p.basename(file.path).substring(7);
        if((await db.query('pending_imports',where:'job=?',whereArgs:[job])).isEmpty)recoveryWarnings++;
      }
    }
  }
  Future<bool> ingest(File f,{required String name,required String source,required int modified,required int date}) async {
    if(_ingesting)throw StateError('Importer must be serialized');_ingesting=true;
    File? staged;bool journaled=false;
    try{
      final job=DateTime.now().microsecondsSinceEpoch.toString();
      final temp=_stage(job);staged=temp;
      final before=await f.stat();
      await f.copy(temp.path);
      final handle=await temp.open(mode:FileMode.append);try{await handle.flush();}finally{await handle.close();}
      final id=await digestFile(temp),bytes=await temp.length(),after=await f.stat();
      if(before.size!=bytes||before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed||await digestFile(f)!=id)throw StateError('Source changed during import; retry');
      final old=await db.query('photos',where:'id=?',whereArgs:[id]);
      final row=<String,Object?>{'job':job,'id':id,'name':name,'bytes':bytes,'date':date,'extension':old.isEmpty?_extension(name):old.first['extension'],'source':source,'modified':modified};
      await db.insert('pending_imports',row);journaled=true;
      await _finishPending(row);
      return old.isEmpty;
    }finally{
      try{if(!journaled&&staged!=null&&await staged.exists())await staged.delete();}finally{_ingesting=false;}
    }
  }
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {final args=<Object?>[];final where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];if(view=='favorites')where.add('p.favorite=1');if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id)');if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships m WHERE m.photo=p.id AND m.album=?)');args.add(view.substring(6));}if(q.isNotEmpty){where.add('(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships m JOIN albums a ON a.id=m.album WHERE m.photo=p.id AND instr(lower(a.name),lower(?))>0))');args.addAll([q,q,q]);}args.add(limit);return db.rawQuery('SELECT p.* FROM photos p WHERE '+where.join(' AND ')+' ORDER BY p.date DESC LIMIT ?',args);}
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
