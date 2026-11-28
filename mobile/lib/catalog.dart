import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:crypto/crypto.dart';
import 'photo_metadata.dart';
import 'visual_similarity.dart';
import 'dart:convert';
import 'identity_matching.dart';
import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as im;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' as ffi;
bool isPhoto(String name) => RegExp(r'\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|dng|cr2|cr3|nef|arw|raf|orf|rw2)$', caseSensitive:false).hasMatch(name);
Future<String> digestFile(File f) async => (await sha256.bind(f.openRead()).first).toString();
String? choosePrimary(List<String> members,String? requested) => members.contains(requested) ? requested : (members.isEmpty?null:members.first);
// Conservative limits: unsupported or oversized photos remain indexed, with
// their originals intact. The preview is optional, never an import requirement.
const maxThumbnailEncodedBytes=40*1024*1024;
const maxThumbnailSourcePixels=32000000;
bool thumbnailDimensionsAllowed(int width,int height)=>width>0&&height>0&&width<=16384&&height<=16384&&width*height<=maxThumbnailSourcePixels;
Future<Uint8List?> makeThumb(String path,String expectedDigest) async {
  ui.ImmutableBuffer? buffer;
  ui.ImageDescriptor? descriptor;
  ui.Codec? codec;
  ui.Image? frame;
  try {
    final file=File(path);
    final length=await file.length();
    if(length<=0||length>maxThumbnailEncodedBytes)return null;
    final handle=await file.open();
    final Uint8List bytes;
    try{bytes=await handle.read(length+1);}finally{await handle.close();}
    if(bytes.length!=length||sha256.convert(bytes).toString()!=expectedDigest)return null;
    buffer=await ui.ImmutableBuffer.fromUint8List(bytes);
    descriptor=await ui.ImageDescriptor.encoded(buffer);
    final width=descriptor.width,height=descriptor.height;
    if(!thumbnailDimensionsAllowed(width,height))return null;
    final scale=min(1.0,320/max(width,height));
    codec=await descriptor.instantiateCodec(targetWidth:max(1,(width*scale).round()),targetHeight:max(1,(height*scale).round()));
    frame=(await codec.getNextFrame()).image;
    final rgba=await frame.toByteData(format:ui.ImageByteFormat.rawStraightRgba);
    if(rgba==null)return null;
    final small=im.Image.fromBytes(width:frame.width,height:frame.height,bytes:rgba.buffer,bytesOffset:rgba.offsetInBytes,order:im.ChannelOrder.rgba);
    return Uint8List.fromList(im.encodeJpg(small,quality:75));
  }catch(_){return null;}finally{
    frame?.dispose();codec?.dispose();descriptor?.dispose();buffer?.dispose();
  }
}
class Catalog {
  late final Database db; late final Directory root; bool _ingesting=false;
  static const schema=8;
  int recoveryWarnings=0;
  Future<void> open({Directory? directory,DatabaseFactory? factory}) async {
    root=directory??Directory(p.join((await getApplicationSupportDirectory()).path,'Iris'));
    await root.create(recursive:true);
    for(final name in ['originals','thumbs']){await Directory(p.join(root.path,name)).create(recursive:true);}
    if(factory==null&&(Platform.isWindows||Platform.isLinux)){ffi.sqfliteFfiInit();factory=ffi.databaseFactoryFfi;}
    final path=p.join(root.path,'catalog.db');
    db=factory!=null?await factory.openDatabase(path,options:OpenDatabaseOptions(version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade)):await openDatabase(path,version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade);
    await recoverPending();
    await db.update('scan_jobs',{'state':'interrupted'},where:'state=?',whereArgs:['running']);
  }
  Future<void> _upgrade(Database d,int old,int next) async {if(old<2)await _storageSchema(d);if(old<3)await _scanSchema(d);if(old<4)await _volumeSchema(d);if(old<5)await _metadataSchema(d);if(old<6)await _visualSchema(d);if(old<7)await _peopleSchema(d);if(old<8)await _identitySchema(d);}
  Future<void> _storageSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS external_refs(path TEXT PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE)');
    await d.execute('CREATE INDEX IF NOT EXISTS external_refs_photo ON external_refs(photo)');
    await d.execute('CREATE TABLE IF NOT EXISTS pending_imports(job TEXT PRIMARY KEY,id TEXT NOT NULL,name TEXT NOT NULL,bytes INTEGER NOT NULL,date INTEGER NOT NULL,extension TEXT NOT NULL,source TEXT NOT NULL,modified INTEGER NOT NULL)');
  }
  Future<void> _scanSchema(DatabaseExecutor d) async {
    await d.execute("CREATE TABLE IF NOT EXISTS scan_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,root TEXT NOT NULL,mode TEXT NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,added INTEGER DEFAULT 0,linked INTEGER DEFAULT 0,errors INTEGER DEFAULT 0)");
    await d.execute('CREATE TABLE IF NOT EXISTS scan_entries(job INTEGER NOT NULL REFERENCES scan_jobs(id) ON DELETE CASCADE,path TEXT NOT NULL,size INTEGER NOT NULL,modified INTEGER NOT NULL,changed INTEGER NOT NULL,PRIMARY KEY(job,path))');
    await d.execute('CREATE INDEX IF NOT EXISTS scan_jobs_state ON scan_jobs(state,updated)');
  }
  Future<void> _volumeSchema(DatabaseExecutor d) async {
    await d.execute('ALTER TABLE scan_jobs ADD COLUMN volume_id TEXT');
    await d.execute('CREATE INDEX IF NOT EXISTS scan_jobs_volume ON scan_jobs(volume_id,state)');
  }
  Future<void> _metadataSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS photo_metadata(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,format TEXT,captured TEXT,make TEXT,model TEXT,width INTEGER,height INTEGER,orientation INTEGER,latitude REAL,longitude REAL,screenshot INTEGER NOT NULL DEFAULT 0)');
    await d.execute('CREATE INDEX IF NOT EXISTS meta_capture ON photo_metadata(captured)');
    await d.execute('CREATE INDEX IF NOT EXISTS meta_camera ON photo_metadata(make,model)');
  }
  Future<void> _visualSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS visual_hashes(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,hash TEXT NOT NULL)');
    await d.execute('CREATE TABLE IF NOT EXISTS visual_bands(photo TEXT NOT NULL REFERENCES visual_hashes(photo) ON DELETE CASCADE,band INTEGER NOT NULL,value INTEGER NOT NULL,PRIMARY KEY(photo,band))');
    await d.execute('CREATE INDEX IF NOT EXISTS visual_band_lookup ON visual_bands(band,value,photo)');
    await d.execute("CREATE TABLE IF NOT EXISTS visual_pairs(a TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,b TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,distance INTEGER NOT NULL CHECK(distance BETWEEN 0 AND 6),decision TEXT NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','distinct','similar')),CHECK(a<b),PRIMARY KEY(a,b))");
    await d.execute('CREATE INDEX IF NOT EXISTS visual_review ON visual_pairs(decision,distance,a,b)');
  }
  Future<void> _peopleSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 120))');
    await d.execute("CREATE TABLE IF NOT EXISTS faces(id INTEGER PRIMARY KEY AUTOINCREMENT,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,person INTEGER REFERENCES people(id) ON DELETE SET NULL,x REAL,y REAL,w REAL,h REAL,origin TEXT NOT NULL CHECK(origin IN ('manual','detected')),ignored INTEGER NOT NULL DEFAULT 0 CHECK(ignored IN (0,1)),CHECK((x IS NULL AND y IS NULL AND w IS NULL AND h IS NULL) OR (x>=0 AND y>=0 AND w>0 AND h>0 AND x+w<=1.000001 AND y+h<=1.000001)))");
    await d.execute('CREATE INDEX IF NOT EXISTS faces_person_photo ON faces(person,photo)');
    await d.execute('CREATE INDEX IF NOT EXISTS faces_photo ON faces(photo)');
    await d.execute('CREATE TABLE IF NOT EXISTS face_scans(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,detector TEXT NOT NULL,completed INTEGER NOT NULL)');
  }
  Future<void> _identitySchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS face_embeddings(face INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,model TEXT NOT NULL,vector TEXT NOT NULL,PRIMARY KEY(face,model))');
    await d.execute('CREATE INDEX IF NOT EXISTS face_embeddings_model ON face_embeddings(model,face)');
    await d.execute('CREATE TABLE IF NOT EXISTS identity_rejections(face INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,person INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,PRIMARY KEY(face,person))');
  }
  Future<void> _configure(Database d) async {await d.execute('PRAGMA foreign_keys=ON');}
  Future<void> _create(Database d,int v) async {await d.execute('CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT NOT NULL,bytes INTEGER NOT NULL,date INTEGER NOT NULL,extension TEXT NOT NULL,favorite INTEGER DEFAULT 0,trashed INTEGER DEFAULT 0,tags TEXT DEFAULT \'\',primary_album TEXT)');await d.execute('CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE NOT NULL)');await d.execute('CREATE TABLE memberships(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,album TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,PRIMARY KEY(photo,album))');await d.execute('CREATE INDEX membership_album ON memberships(album,photo)');await d.execute('CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,modified INTEGER NOT NULL)');await d.execute('CREATE INDEX photo_date ON photos(date DESC)');await d.execute('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');await _storageSchema(d);await _scanSchema(d);await _volumeSchema(d);await _metadataSchema(d);await _visualSchema(d);await _peopleSchema(d);await _identitySchema(d);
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
  Future<bool> indexMetadata(File file,String id,String name) async {
    try{
      if((await db.query('photo_metadata',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty)return true;
      final before=await file.stat();
      final metadata=await readPhotoMetadata(file);
      final actual=await digestFile(file),after=await file.stat();
      if(actual!=id||before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed)return false;
      await db.insert('photo_metadata',{'photo':id,...metadata,'screenshot':screenshotName(name)?1:0},conflictAlgorithm:ConflictAlgorithm.ignore);
      return true;
    }catch(e){debugPrint('Metadata indexing deferred: $e');return false;}
  }
  Future<List<Map<String,Object?>>> pendingMetadata({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.id>? AND NOT EXISTS (SELECT 1 FROM photo_metadata m WHERE m.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<List<Map<String,Object?>>> smartGroups(String kind) async {
    final expression=kind=='year'?"substr(COALESCE(m.captured,strftime('%Y-%m-%d',p.date/1000,'unixepoch')),1,4)":kind=='camera'?"trim(COALESCE(m.make,'')||' '||COALESCE(m.model,''))":null;
    if(expression==null)throw ArgumentError('Invalid smart group');
    return db.rawQuery("SELECT "+expression+" AS label,COUNT(*) AS count FROM photos p LEFT JOIN photo_metadata m ON m.photo=p.id WHERE p.trashed=0 GROUP BY label HAVING label IS NOT NULL AND label!='' ORDER BY label DESC");
  }
  Future<void> storeVisualHash(String id,String hash) async {
    final bands=visualBands(hash);
    await db.transaction((t)async{
      if((await t.query('visual_hashes',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty)return;
      final predicates=<String>[],args=<Object?>[];
      for(var i=0;i<bands.length;i++){predicates.add('(b.band=? AND b.value=?)');args.addAll([i,bands[i]]);}
      // A distance <=6 guarantees at least two matching byte bands.
      final matches=await t.rawQuery('SELECT h.photo,h.hash FROM visual_bands b JOIN visual_hashes h ON h.photo=b.photo WHERE '+predicates.join(' OR ')+' GROUP BY h.photo,h.hash HAVING COUNT(*)>=2',args);
      await t.insert('visual_hashes',{'photo':id,'hash':hash});
      for(var i=0;i<bands.length;i++){await t.insert('visual_bands',{'photo':id,'band':i,'value':bands[i]});}
      for(final m in matches){
        final other=m['photo'] as String,d=visualDistance(hash,m['hash'] as String);
        if(d>visualThreshold)continue;
        final order=[id,other]..sort();
        await t.insert('visual_pairs',{'a':order[0],'b':order[1],'distance':d},conflictAlgorithm:ConflictAlgorithm.ignore);
      }
    });
  }
  Future<bool> indexVisual(String id) async {
    try{
      if((await db.query('visual_hashes',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty)return true;
      final file=File(thumb(id));
      if(!await file.exists()||await file.length()>1024*1024)return false;
      final hash=await compute(visualFingerprint,await file.readAsBytes());
      if(hash==null)return false;
      await storeVisualHash(id,hash);
      return true;
    }catch(e){debugPrint('Visual index deferred: $e');return false;}
  }
  Future<List<Map<String,Object?>>> pendingVisual({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.id>? AND p.trashed=0 AND NOT EXISTS (SELECT 1 FROM visual_hashes h WHERE h.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<List<Map<String,Object?>>> visualReview({String decision='pending',int limit=100})=>db.rawQuery('SELECT v.*,a.name AS name_a,b.name AS name_b,a.bytes AS bytes_a,b.bytes AS bytes_b FROM visual_pairs v JOIN photos a ON a.id=v.a JOIN photos b ON b.id=v.b WHERE v.decision=? AND a.trashed=0 AND b.trashed=0 ORDER BY v.distance,v.a,v.b LIMIT ?',[decision,limit]);
  Future<void> reviewVisual(String a,String b,String decision) async {
    if(!['pending','distinct','similar'].contains(decision))throw ArgumentError('Invalid decision');
    final changed=await db.update('visual_pairs',{'decision':decision},where:'a=? AND b=?',whereArgs:[a,b]);
    if(changed!=1)throw StateError('Unknown visual pair');
  }
  Future<void> _cacheThumb(File file,String id,int bytes) async {
    final destination=File(thumb(id)),temporary=File(thumb(id)+'.tmp');
    try{
      if(await destination.exists()){await indexVisual(id);return;}
      if(bytes>maxThumbnailEncodedBytes)return;
      final thumbnail=await makeThumb(file.path,id);
      if(thumbnail==null)return;
      await temporary.writeAsBytes(thumbnail,flush:true);
      await temporary.rename(destination.path);
      await indexVisual(id);
    }catch(e){debugPrint('Thumbnail cache failed: $e');}
    finally{try{if(await temporary.exists())await temporary.delete();}catch(_){} }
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
      await indexMetadata(originalFile,id,name);
      await _cacheThumb(originalFile,id,after.size);
      return old.isEmpty;
    }finally{_ingesting=false;}
  }
  File _stage(String job)=>File(p.join(root.path,'originals','.stage-'+job));
  File _destination(Map<String,Object?> row)=>File(p.join(root.path,'originals',row['id'].toString()+row['extension'].toString()));
  Future<void> _finishPending(Map<String,Object?> row) async {
    final job=row['job'] as String,id=row['id'] as String;
    if(!RegExp(r'^[0-9]+$').hasMatch(job)||!RegExp(r'^[0-9a-f]{64}$').hasMatch(id)||!RegExp(r'^(\.[a-z0-9]+)?$').hasMatch(row['extension'] as String))throw StateError('Invalid import journal');
    final stage=_stage(job),dest=_destination(row);
    if(await dest.exists()){
      if(await dest.length()!=row['bytes']||await digestFile(dest)!=id)throw StateError('Managed original failed verification; retained');
    }else{
      if(!await stage.exists()||await stage.length()!=row['bytes']||await digestFile(stage)!=id)throw StateError('Incomplete staged original; retained');
      await stage.rename(dest.path);
    }
    await db.transaction((t)async{
      await _attach(t,row);
      await t.delete('pending_imports',where:'job=?',whereArgs:[job]);
    });
    if(await stage.exists()&&await digestFile(stage)==id){try{await stage.delete();}catch(_){recoveryWarnings++;}}
    await indexMetadata(dest,id,row['name'] as String);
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
      final before=await f.stat();
      if(before.type!=FileSystemEntityType.file)throw StateError('Source is not a regular file');
      final id=await digestFile(f),afterHash=await f.stat();
      bool unchanged(FileStat a,FileStat b)=>a.type==b.type&&a.size==b.size&&a.modified==b.modified&&a.changed==b.changed;
      if(!unchanged(before,afterHash))throw StateError('Source changed during hashing; retry');
      final old=await db.query('photos',where:'id=?',whereArgs:[id]);
      final row=<String,Object?>{'id':id,'name':name,'bytes':before.size,'date':date,'extension':old.isEmpty?_extension(name):old.first['extension'],'source':source,'modified':modified};
      final dest=_destination(row);
      // An existing managed original must be verified before reuse. A duplicate
      // never needs a second full-size temporary copy.
      if(await dest.exists()){
        if(await dest.length()!=before.size||await digestFile(dest)!=id)throw StateError('Managed original failed verification; retained');
        if(!unchanged(before,await f.stat()))throw StateError('Source changed during indexing; retry');
        await db.transaction((t)=>_attach(t,row));
        await indexMetadata(dest,id,name);
        await _cacheThumb(dest,id,before.size);
        return old.isEmpty;
      }
      // Reserve a unique stage without overwriting a previous recovery file.
      final job=DateTime.now().microsecondsSinceEpoch.toString()+Random.secure().nextInt(1000000000).toString().padLeft(9,'0');
      final temp=_stage(job);
      await temp.create(exclusive:true);
      staged=temp;
      await f.copy(temp.path);
      final handle=await temp.open(mode:FileMode.append);try{await handle.flush();}finally{await handle.close();}
      final bytes=await temp.length(),after=await f.stat();
      if(bytes!=before.size||!unchanged(before,after)||await digestFile(temp)!=id)throw StateError('Source changed during import; retry');
      row['job']=job;
      await db.insert('pending_imports',row);journaled=true;
      await _finishPending(row);
      return old.isEmpty;
    }finally{
      try{if(!journaled&&staged!=null&&await staged.exists())await staged.delete();}finally{_ingesting=false;}
    }
  }
  Future<int> beginScan(String rootPath,String mode) async {
    final now=DateTime.now().millisecondsSinceEpoch;
    return db.insert('scan_jobs',{'root':rootPath,'mode':mode,'state':'running','created':now,'updated':now});
  }
  /// A persistent queue entry is created only after explicit per-volume approval.
  Future<int?> queueVolume(String identity,String path,String mode) async {
    if(!['reference','copy'].contains(mode)||identity.isEmpty)throw ArgumentError('Invalid volume job');
    return db.transaction((t)async{
      final trust=await t.query('settings',where:'key=?',whereArgs:['volume-trust:'+identity]);
      if(trust.isEmpty||trust.first['value']!=mode)return null;
      final existing=await t.query('scan_jobs',where:"volume_id=? AND state IN ('queued','running','interrupted','errors','paused')",whereArgs:[identity],orderBy:'id DESC',limit:1);
      if(existing.isNotEmpty){
        final row=existing.single;
        if(row['state']=='paused'||row['state']=='running')return null;
        await t.update('scan_jobs',{'root':path,'mode':mode,'state':'queued','updated':DateTime.now().millisecondsSinceEpoch},where:'id=?',whereArgs:[row['id']]);
        return row['id'] as int;
      }
      final now=DateTime.now().millisecondsSinceEpoch;
      return t.insert('scan_jobs',{'root':path,'mode':mode,'state':'queued','created':now,'updated':now,'volume_id':identity});
    });
  }
  Future<List<Map<String,Object?>>> queuedVolumes()=>db.query('scan_jobs',where:"volume_id IS NOT NULL AND state='queued'",orderBy:'created,id');
  Future<String?> volumeTrust(String id)=>readSetting('volume-trust:'+id);
  Future<List<Map<String,Object?>>> trustedVolumes()=>db.query('settings',where:"key LIKE 'volume-trust:%'",orderBy:'key');
  Future<void> startScan(int job,String path) async {
    final changed=await db.update('scan_jobs',{'root':path,'state':'running','updated':DateTime.now().millisecondsSinceEpoch},where:"id=? AND state IN ('queued','running','interrupted','errors','paused')",whereArgs:[job]);
    if(changed!=1)throw StateError('Scan no longer authorized or available');
  }
  Future<void> setVolumeTrust(String id,String? mode) async {
    if(mode!=null&&!['reference','copy'].contains(mode))throw ArgumentError('Invalid mode');
    await db.transaction((t)async{
      if(mode==null){
        await t.delete('settings',where:'key=?',whereArgs:['volume-trust:'+id]);
        await t.update('scan_jobs',{'state':'discarded'},where:"volume_id=? AND state IN ('queued','interrupted','errors','paused')",whereArgs:[id]);
      }else{
        await t.insert('settings',{'key':'volume-trust:'+id,'value':mode},conflictAlgorithm:ConflictAlgorithm.replace);
      }
    });
  }
  Future<List<Map<String,Object?>>> scanHistory()=>db.query('scan_jobs',orderBy:'updated DESC',limit:100);
  Future<void> setScanState(int job,String state) async {
    if(!['queued','running','paused','interrupted','finished','errors','discarded'].contains(state))throw ArgumentError('Invalid scan state');
    await db.update('scan_jobs',{'state':state,'updated':DateTime.now().millisecondsSinceEpoch},where:'id=?',whereArgs:[job]);
  }
  Future<bool> scanEntryDone(int job,String path,FileStat stat) async {
    return (await db.query('scan_entries',where:'job=? AND path=? AND size=? AND modified=? AND changed=?',whereArgs:[job,path,stat.size,stat.modified.millisecondsSinceEpoch,stat.changed.millisecondsSinceEpoch],limit:1)).isNotEmpty;
  }
  Future<void> recordScanEntry(int job,String path,FileStat stat,bool fresh) async {
    await db.transaction((t)async{
      await t.insert('scan_entries',{'job':job,'path':path,'size':stat.size,'modified':stat.modified.millisecondsSinceEpoch,'changed':stat.changed.millisecondsSinceEpoch},conflictAlgorithm:ConflictAlgorithm.replace);
      await t.rawUpdate('UPDATE scan_jobs SET added=added+?,linked=linked+?,updated=? WHERE id=?',[fresh?1:0,fresh?0:1,DateTime.now().millisecondsSinceEpoch,job]);
    });
  }
  Future<void> recordScanError(int job) async {
    await db.rawUpdate('UPDATE scan_jobs SET errors=errors+1,updated=? WHERE id=?',[DateTime.now().millisecondsSinceEpoch,job]);
  }
  Future<List<Map<String,Object?>>> pendingEmbeddings(String model,{int after=0,int limit=100})=>db.rawQuery("SELECT f.* FROM faces f JOIN photos p ON p.id=f.photo WHERE f.id>? AND f.origin='detected' AND f.ignored=0 AND p.trashed=0 AND NOT EXISTS (SELECT 1 FROM face_embeddings e WHERE e.face=f.id AND e.model=?) ORDER BY f.id LIMIT ?",[after,model,limit]);
  Future<void> storeEmbedding(int face,String model,List<double> vector) async {
    if(!RegExp(r'^[0-9a-f]{64}=>db.rawQuery('SELECT p.id,p.name,COUNT(DISTINCT CASE WHEN a.trashed=0 AND f.ignored=0 THEN f.photo END) AS count FROM people p LEFT JOIN faces f ON f.person=p.id LEFT JOIN photos a ON a.id=f.photo GROUP BY p.id,p.name ORDER BY p.name COLLATE NOCASE');
  String _personName(String name){final n=name.trim();if(n.isEmpty||n.length>120)throw ArgumentError('Name must contain 1–120 characters');return n;}
  Future<int> addPerson(String name)=>db.insert('people',{'name':_personName(name)});
  Future<void> renamePerson(int id,String name) async {await db.update('people',{'name':_personName(name)},where:'id=?',whereArgs:[id]);}
  Future<void> mergePeople(int from,int into) async {
    if(from==into)return;
    await db.transaction((t)async{
      if((await t.query('people',where:'id=?',whereArgs:[into])).isEmpty)throw StateError('Unknown target person');
      await t.update('faces',{'person':into},where:'person=?',whereArgs:[from]);
      await t.delete('people',where:'id=?',whereArgs:[from]);
    });
  }
  Future<void> removePerson(int id) async {await db.delete('people',where:'id=?',whereArgs:[id]);}
  Future<List<Map<String,Object?>>> facesFor(String photo)=>db.rawQuery('SELECT f.*,p.name FROM faces f LEFT JOIN people p ON p.id=f.person WHERE f.photo=? ORDER BY f.id',[photo]);
  Future<int> addManualFace(String photo,int person)=>db.insert('faces',{'photo':photo,'person':person,'origin':'manual'});
  Future<void> assignFace(int face,int? person,{bool ignored=false}) async {
    if(person!=null&&ignored)throw ArgumentError('Ignored face cannot be assigned');
    await db.transaction((t)async{
      final old=await t.query('faces',where:'id=?',whereArgs:[face],limit:1);
      if(old.isEmpty)throw StateError('Unknown face');
      final previous=old.single['person'];
      if(previous!=null&&previous!=person)await t.insert('identity_rejections',{'face':face,'person':previous},conflictAlgorithm:ConflictAlgorithm.ignore);
      if(person!=null)await t.delete('identity_rejections',where:'face=? AND person=?',whereArgs:[face,person]);
      await t.update('faces',{'person':person,'ignored':ignored?1:0},where:'id=?',whereArgs:[face]);
    });
  }
  Future<void> removeFace(int face) async {await db.delete('faces',where:'id=? AND origin=?',whereArgs:[face,'manual']);}
  Future<void> storeDetectedFaces(String photo,List<Map<String,double>> boxes,String detector) async {
    await db.transaction((t)async{
      if((await t.query('face_scans',where:'photo=?',whereArgs:[photo])).isNotEmpty)return;
      for(final box in boxes){
        final x=box['x'],y=box['y'],w=box['w'],h=box['h'];
        if(x==null||y==null||w==null||h==null||![x,y,w,h].every((v)=>v.isFinite)||x<0||y<0||w<=0||h<=0||x+w>1.000001||y+h>1.000001)throw ArgumentError('Invalid face bounds');
        await t.insert('faces',{'photo':photo,'x':x,'y':y,'w':w,'h':h,'origin':'detected'});
      }
      await t.insert('face_scans',{'photo':photo,'detector':detector,'completed':DateTime.now().millisecondsSinceEpoch});
    });
  }
  Future<List<Map<String,Object?>>> pendingFaces({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.trashed=0 AND p.id>? AND NOT EXISTS (SELECT 1 FROM face_scans s WHERE s.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<int> unassignedFaces() async => (await db.rawQuery('SELECT COUNT(*) AS n FROM faces f JOIN photos p ON p.id=f.photo WHERE p.trashed=0 AND f.person IS NULL AND f.ignored=0')).single['n'] as int;
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {
    final args=<Object?>[],where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];
    const timeline="COALESCE(m.captured,strftime('%Y-%m-%d %H:%M:%S',p.date/1000,'unixepoch'))";
    if(view=='favorites')where.add('p.favorite=1');
    if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id)');
    if(view=='screenshots')where.add('m.screenshot=1');
    if(view=='located')where.add('m.latitude IS NOT NULL AND m.longitude IS NOT NULL');
    if(view=='unassigned-faces')where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person IS NULL AND f.ignored=0)');
    if(view.startsWith('person:')){where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person=? AND f.ignored=0)');args.add(int.tryParse(view.substring(7))??-1);}
    if(view.startsWith('year:')){where.add('substr('+timeline+',1,4)=?');args.add(view.substring(5));}
    if(view.startsWith('camera:')){where.add("trim(COALESCE(m.make,'')||' '||COALESCE(m.model,''))=?");args.add(view.substring(7));}
    if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id AND a.album=?)');args.add(view.substring(6));}
    for(final term in q.trim().split(RegExp(r'\s+')).where((s)=>s.isNotEmpty).take(12)){
      where.add("(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR instr(lower(COALESCE(m.make,'')||' '||COALESCE(m.model,'')||' '||COALESCE(m.format,'')||' '||"+timeline+"),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships a JOIN albums b ON b.id=a.album WHERE a.photo=p.id AND instr(lower(b.name),lower(?))>0) OR EXISTS (SELECT 1 FROM faces f JOIN people z ON z.id=f.person WHERE f.photo=p.id AND f.ignored=0 AND instr(lower(z.name),lower(?))>0))");
      args.addAll([term,term,term,term,term]);
    }
    args.add(limit);
    return db.rawQuery('SELECT p.*,m.format,m.captured,m.make,m.model,m.width,m.height,m.orientation,m.latitude,m.longitude,m.screenshot FROM photos p LEFT JOIN photo_metadata m ON m.photo=p.id WHERE '+where.join(' AND ')+' ORDER BY '+timeline+' DESC,p.id DESC LIMIT ?',args);
  }
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
).hasMatch(model))throw ArgumentError('Invalid model fingerprint');
    final norm=normalizeEmbedding(vector);
    await db.insert('face_embeddings',{'face':face,'model':model,'vector':jsonEncode(norm)},conflictAlgorithm:ConflictAlgorithm.replace);
  }
  Future<void> rejectIdentity(int face,int person) async {
    await db.insert('identity_rejections',{'face':face,'person':person},conflictAlgorithm:ConflictAlgorithm.ignore);
  }
  Future<void> clearEmbeddings() async {
    await db.transaction((t)async{await t.delete('face_embeddings');await t.delete('identity_rejections');await t.delete('settings',where:'key=?',whereArgs:['identityModel']);});
  }
  List<double> _decodeEmbedding(Object? raw)=>normalizeEmbedding((jsonDecode(raw as String) as List).map((v)=>(v as num).toDouble()).toList());
  Future<List<Map<String,Object?>>> identitySuggestions(String model,{int after=0,int limit=30}) async {
    // Limit work per call; only explicitly assigned detected faces are references.
    final targets=await db.rawQuery('SELECT f.id,f.photo,f.x,f.y,f.w,f.h,e.vector FROM faces f JOIN photos p ON p.id=f.photo JOIN face_embeddings e ON e.face=f.id WHERE f.id>? AND f.person IS NULL AND f.ignored=0 AND p.trashed=0 AND e.model=? ORDER BY f.id LIMIT ?',[after,model,limit]);
    final result=<Map<String,Object?>>[];
    for(final target in targets){
      final vector=_decodeEmbedding(target['vector']);
      final matches=<int,IdentityCandidate>{};
      int cursor=0;
      while(true){
        final refs=await db.rawQuery('SELECT f.id,f.person,e.vector FROM faces f JOIN photos p ON p.id=f.photo JOIN face_embeddings e ON e.face=f.id WHERE f.id>? AND f.person IS NOT NULL AND f.ignored=0 AND p.trashed=0 AND e.model=? AND f.photo<>? AND NOT EXISTS (SELECT 1 FROM identity_rejections r WHERE r.face=? AND r.person=f.person) ORDER BY f.id LIMIT 200',[cursor,model,target['photo'],target['id']]);
        if(refs.isEmpty)break;
        for(final ref in refs){
          cursor=ref['id'] as int;
          final v=_decodeEmbedding(ref['vector']);
          if(v.length==vector.length){
            final person=ref['person'] as int,score=cosine(vector,v);
            if(!matches.containsKey(person)||matches[person]!.score<score)matches[person]=IdentityCandidate(person,cursor,score);
          }
        }
        if(refs.length<200)break;
      }
      final best=bestIdentity(matches.values.toList());
      final row=<String,Object?>{...target}..remove('vector');
      if(best!=null){
        final person=await db.query('people',where:'id=?',whereArgs:[best.person],limit:1);
        if(person.isNotEmpty)row.addAll({'suggested_person':best.person,'suggested_name':person.single['name'],'score':best.score,'reference_face':best.face});
      }
      result.add(row);
    }
    return result;
  }
  Future<List<Map<String,Object?>>> people()=>db.rawQuery('SELECT p.id,p.name,COUNT(DISTINCT CASE WHEN a.trashed=0 AND f.ignored=0 THEN f.photo END) AS count FROM people p LEFT JOIN faces f ON f.person=p.id LEFT JOIN photos a ON a.id=f.photo GROUP BY p.id,p.name ORDER BY p.name COLLATE NOCASE');
  String _personName(String name){final n=name.trim();if(n.isEmpty||n.length>120)throw ArgumentError('Name must contain 1–120 characters');return n;}
  Future<int> addPerson(String name)=>db.insert('people',{'name':_personName(name)});
  Future<void> renamePerson(int id,String name) async {await db.update('people',{'name':_personName(name)},where:'id=?',whereArgs:[id]);}
  Future<void> mergePeople(int from,int into) async {
    if(from==into)return;
    await db.transaction((t)async{
      if((await t.query('people',where:'id=?',whereArgs:[into])).isEmpty)throw StateError('Unknown target person');
      await t.update('faces',{'person':into},where:'person=?',whereArgs:[from]);
      await t.delete('people',where:'id=?',whereArgs:[from]);
    });
  }
  Future<void> removePerson(int id) async {await db.delete('people',where:'id=?',whereArgs:[id]);}
  Future<List<Map<String,Object?>>> facesFor(String photo)=>db.rawQuery('SELECT f.*,p.name FROM faces f LEFT JOIN people p ON p.id=f.person WHERE f.photo=? ORDER BY f.id',[photo]);
  Future<int> addManualFace(String photo,int person)=>db.insert('faces',{'photo':photo,'person':person,'origin':'manual'});
  Future<void> assignFace(int face,int? person,{bool ignored=false}) async {
    if(person!=null&&ignored)throw ArgumentError('Ignored face cannot be assigned');
    await db.update('faces',{'person':person,'ignored':ignored?1:0},where:'id=?',whereArgs:[face]);
  }
  Future<void> removeFace(int face) async {await db.delete('faces',where:'id=? AND origin=?',whereArgs:[face,'manual']);}
  Future<void> storeDetectedFaces(String photo,List<Map<String,double>> boxes,String detector) async {
    await db.transaction((t)async{
      if((await t.query('face_scans',where:'photo=?',whereArgs:[photo])).isNotEmpty)return;
      for(final box in boxes){
        final x=box['x'],y=box['y'],w=box['w'],h=box['h'];
        if(x==null||y==null||w==null||h==null||![x,y,w,h].every((v)=>v.isFinite)||x<0||y<0||w<=0||h<=0||x+w>1.000001||y+h>1.000001)throw ArgumentError('Invalid face bounds');
        await t.insert('faces',{'photo':photo,'x':x,'y':y,'w':w,'h':h,'origin':'detected'});
      }
      await t.insert('face_scans',{'photo':photo,'detector':detector,'completed':DateTime.now().millisecondsSinceEpoch});
    });
  }
  Future<List<Map<String,Object?>>> pendingFaces({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.trashed=0 AND p.id>? AND NOT EXISTS (SELECT 1 FROM face_scans s WHERE s.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<int> unassignedFaces() async => (await db.rawQuery('SELECT COUNT(*) AS n FROM faces f JOIN photos p ON p.id=f.photo WHERE p.trashed=0 AND f.person IS NULL AND f.ignored=0')).single['n'] as int;
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit) async {
    final args=<Object?>[],where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];
    const timeline="COALESCE(m.captured,strftime('%Y-%m-%d %H:%M:%S',p.date/1000,'unixepoch'))";
    if(view=='favorites')where.add('p.favorite=1');
    if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id)');
    if(view=='screenshots')where.add('m.screenshot=1');
    if(view=='located')where.add('m.latitude IS NOT NULL AND m.longitude IS NOT NULL');
    if(view=='unassigned-faces')where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person IS NULL AND f.ignored=0)');
    if(view.startsWith('person:')){where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person=? AND f.ignored=0)');args.add(int.tryParse(view.substring(7))??-1);}
    if(view.startsWith('year:')){where.add('substr('+timeline+',1,4)=?');args.add(view.substring(5));}
    if(view.startsWith('camera:')){where.add("trim(COALESCE(m.make,'')||' '||COALESCE(m.model,''))=?");args.add(view.substring(7));}
    if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id AND a.album=?)');args.add(view.substring(6));}
    for(final term in q.trim().split(RegExp(r'\s+')).where((s)=>s.isNotEmpty).take(12)){
      where.add("(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR instr(lower(COALESCE(m.make,'')||' '||COALESCE(m.model,'')||' '||COALESCE(m.format,'')||' '||"+timeline+"),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships a JOIN albums b ON b.id=a.album WHERE a.photo=p.id AND instr(lower(b.name),lower(?))>0) OR EXISTS (SELECT 1 FROM faces f JOIN people z ON z.id=f.person WHERE f.photo=p.id AND f.ignored=0 AND instr(lower(z.name),lower(?))>0))");
      args.addAll([term,term,term,term,term]);
    }
    args.add(limit);
    return db.rawQuery('SELECT p.*,m.format,m.captured,m.make,m.model,m.width,m.height,m.orientation,m.latitude,m.longitude,m.screenshot FROM photos p LEFT JOIN photo_metadata m ON m.photo=p.id WHERE '+where.join(' AND ')+' ORDER BY '+timeline+' DESC,p.id DESC LIMIT ?',args);
  }
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
