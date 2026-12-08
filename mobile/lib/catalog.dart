import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:crypto/crypto.dart';
import 'photo_metadata.dart';
import 'visual_similarity.dart';
import 'dart:convert';
import 'identity_matching.dart';
import 'face_clustering.dart';
import 'content_labels.dart';
import 'video_metadata.dart';
import 'video_preview.dart';
import 'ocr_text.dart';
import 'search_spec.dart';
import 'library_location.dart';
import 'timeline.dart';
import 'album_rules.dart';
import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as im;
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' as ffi;
bool isPhoto(String name) => RegExp(r'\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|dng|cr2|cr3|nef|arw|raf|orf|rw2|jxl|j2k|jp2|jpf|jpx|psd|psb|exr|hdr|ico|cur|svg|svgz|eps|tga|pcx|pnm|pbm|pgm|ppm|pam|wbmp|dds|ktx|ktx2|qoi|jfif|jpe|sr2|srf|nrw|pef|rwl|3fr|iiq|mos|mef|mrw|x3f|erf|kdc|dcr|raw)$', caseSensitive:false).hasMatch(name);
Future<String> digestFile(File f) async => (await sha256.bind(f.openRead()).first).toString();
String? choosePrimary(List<String> members,String? requested) => members.contains(requested) ? requested : (members.isEmpty?null:members.first);
// Conservative limits: unsupported or oversized photos remain indexed, with
// their originals intact. The preview is optional, never an import requirement.
const maxThumbnailEncodedBytes=40*1024*1024;
const maxThumbnailSourcePixels=32000000;
bool thumbnailDimensionsAllowed(int width,int height)=>width>0&&height>0&&width<=16384&&height<=16384&&width*height<=maxThumbnailSourcePixels;
Future<Uint8List?> makeThumb(String path,String expectedDigest,{int maxEdge=320}) async {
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
    final scale=min(1.0,maxEdge.clamp(320,2048)/max(width,height));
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
  static const schema=16;
  bool searchAccelerated=false;
  int recoveryWarnings=0;
  Future<void> open({Directory? directory,DatabaseFactory? factory}) async {
    root=directory??await activeLibrary(await libraryHome());
    await root.create(recursive:true);
    for(final name in ['originals','thumbs']){await Directory(p.join(root.path,name)).create(recursive:true);}
    if(factory==null&&(Platform.isWindows||Platform.isLinux)){ffi.sqfliteFfiInit();factory=ffi.databaseFactoryFfi;}
    final path=p.join(root.path,'catalog.db');
    db=factory!=null?await factory.openDatabase(path,options:OpenDatabaseOptions(version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade)):await openDatabase(path,version:schema,onConfigure:_configure,onCreate:_create,onUpgrade:_upgrade);
    searchAccelerated=(await db.rawQuery("SELECT name FROM sqlite_master WHERE name='search_fts' AND type='table'")).isNotEmpty;
    await recoverPending();
    await db.update('tracked_sources',{'state':'partial'},where:"state='running'");
    await db.update('scan_jobs',{'state':'interrupted'},where:'state=?',whereArgs:['running']);
  }
  Future<void> _upgrade(Database d,int old,int next) async {if(old<2)await _storageSchema(d);if(old<3)await _scanSchema(d);if(old<4)await _volumeSchema(d);if(old<5)await _metadataSchema(d);if(old<6)await _visualSchema(d);if(old<7)await _peopleSchema(d);if(old<8)await _identitySchema(d);if(old<9)await _clusterSchema(d);if(old<10)await _contentSchema(d);if(old<11)await _videoSchema(d);if(old<12)await _ocrSchema(d);if(old<13)await _searchSchema(d);if(old<14)await _searchQueueSchema(d);if(old<15)await _trackedSourceSchema(d);if(old<16)await _overrideSchema(d);}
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
  Future<void> _clusterSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS face_clusters(id INTEGER PRIMARY KEY AUTOINCREMENT,model TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(id,model))');
    await d.execute('CREATE TABLE IF NOT EXISTS face_cluster_members(cluster INTEGER NOT NULL,model TEXT NOT NULL,face INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,PRIMARY KEY(model,face),FOREIGN KEY(cluster,model) REFERENCES face_clusters(id,model) ON DELETE CASCADE,FOREIGN KEY(face,model) REFERENCES face_embeddings(face,model) ON DELETE CASCADE)');
    await d.execute('CREATE INDEX IF NOT EXISTS cluster_members_group ON face_cluster_members(cluster,face)');
    await d.execute('CREATE TABLE IF NOT EXISTS face_pair_rejections(a INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,b INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,CHECK(a<b),PRIMARY KEY(a,b))');
  }
  Future<void> _contentSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS content_labels(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,label TEXT NOT NULL,source TEXT NOT NULL,score REAL NOT NULL CHECK(score>=0 AND score<=1),PRIMARY KEY(photo,label,source))');
    await d.execute('CREATE INDEX IF NOT EXISTS content_label_lookup ON content_labels(label,photo)');
    await d.execute('CREATE TABLE IF NOT EXISTS content_suppressed(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,label TEXT NOT NULL,PRIMARY KEY(photo,label))');
    await d.execute('CREATE TABLE IF NOT EXISTS content_scans(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,source TEXT NOT NULL,completed INTEGER NOT NULL,PRIMARY KEY(photo,source))');
  }
  Future<void> _videoSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS video_info(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,duration_ms INTEGER CHECK(duration_ms>0),video_width INTEGER CHECK(video_width>0),video_height INTEGER CHECK(video_height>0),container TEXT,scanned INTEGER NOT NULL DEFAULT 0)');
    await d.execute('CREATE INDEX IF NOT EXISTS video_duration ON video_info(duration_ms,photo)');
  }
  Future<void> _ocrSchema(DatabaseExecutor d) async {
    await d.execute("CREATE TABLE IF NOT EXISTS photo_text(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,source TEXT NOT NULL,extracted TEXT NOT NULL,corrected TEXT,search_text TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('empty','text','document','receipt','invoice')),hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),completed INTEGER NOT NULL)");
    await d.execute('CREATE INDEX IF NOT EXISTS photo_text_kind ON photo_text(kind,hidden,photo)');
  }
  Future<void> _searchSchema(DatabaseExecutor d) async {
    await d.execute('CREATE TABLE IF NOT EXISTS saved_searches(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL COLLATE NOCASE UNIQUE,query TEXT NOT NULL,view TEXT NOT NULL)');
    await d.execute('CREATE INDEX IF NOT EXISTS photo_active_date ON photos(trashed,date DESC,id DESC)');
    // FTS5 trigram is optional: system SQLite builds vary across platforms.
    try{
      await d.execute("CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(body,content='search_docs',content_rowid='id',tokenize='trigram')");
    }catch(_){return;}
    await d.execute('CREATE TABLE IF NOT EXISTS search_docs(id INTEGER PRIMARY KEY,photo TEXT UNIQUE NOT NULL REFERENCES photos(id) ON DELETE CASCADE,body TEXT NOT NULL)');
    await d.execute("CREATE TRIGGER IF NOT EXISTS search_doc_insert AFTER INSERT ON search_docs BEGIN INSERT INTO search_fts(rowid,body) VALUES(new.id,new.body); END");
    await d.execute("CREATE TRIGGER IF NOT EXISTS search_doc_delete AFTER DELETE ON search_docs BEGIN INSERT INTO search_fts(search_fts,rowid,body) VALUES('delete',old.id,old.body); END");
    // Removing the materialized row immediately invalidates the index. The
    // exact search scans unindexed rows until a bounded rebuild catches up.
    for(final table in ['photo_metadata','video_info','photo_text','memberships','faces','content_labels','content_suppressed']){
      for(final action in ['INSERT','UPDATE','DELETE']){
        final targets=action=='UPDATE'?'old.photo,new.photo':action=='DELETE'?'old.photo':'new.photo';
        await d.execute('CREATE TRIGGER IF NOT EXISTS search_invalidate_'+table+'_'+action.toLowerCase()+' AFTER '+action+' ON '+table+' BEGIN DELETE FROM search_docs WHERE photo IN ('+targets+'); END');
      }
    }
    await d.execute('CREATE TRIGGER IF NOT EXISTS search_invalidate_photo AFTER UPDATE OF name,tags,date,extension ON photos BEGIN DELETE FROM search_docs WHERE photo=new.id; END');
    await d.execute('CREATE TRIGGER IF NOT EXISTS search_invalidate_album AFTER UPDATE OF name ON albums BEGIN DELETE FROM search_docs WHERE photo IN (SELECT photo FROM memberships WHERE album=new.id); END');
    await d.execute('CREATE TRIGGER IF NOT EXISTS search_invalidate_person AFTER UPDATE OF name ON people BEGIN DELETE FROM search_docs WHERE photo IN (SELECT photo FROM faces WHERE person=new.id); END');
  }
  Future<void> _searchQueueSchema(DatabaseExecutor d)async{
    if((await d.rawQuery("SELECT name FROM sqlite_master WHERE name='search_fts' AND type='table'")).isEmpty)return;
    await d.execute('CREATE TABLE IF NOT EXISTS search_dirty(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE)');
    await d.execute('INSERT OR IGNORE INTO search_dirty(photo) SELECT p.id FROM photos p WHERE NOT EXISTS(SELECT 1 FROM search_docs d WHERE d.photo=p.id)');
    await d.execute('DROP TRIGGER IF EXISTS search_doc_insert');
    await d.execute('DROP TRIGGER IF EXISTS search_doc_delete');
    await d.execute("CREATE TRIGGER search_doc_insert AFTER INSERT ON search_docs BEGIN INSERT INTO search_fts(rowid,body) VALUES(new.id,new.body); DELETE FROM search_dirty WHERE photo=new.photo; END");
    await d.execute("CREATE TRIGGER search_doc_delete AFTER DELETE ON search_docs BEGIN INSERT INTO search_fts(search_fts,rowid,body) VALUES('delete',old.id,old.body); INSERT OR IGNORE INTO search_dirty(photo) SELECT id FROM photos WHERE id=old.photo; END");
    await d.execute('CREATE TRIGGER IF NOT EXISTS search_dirty_insert AFTER INSERT ON photos BEGIN INSERT OR IGNORE INTO search_dirty(photo) VALUES(new.id); END');
  }
  Future<void> _trackedSourceSchema(DatabaseExecutor d) async {
    await d.execute("CREATE TABLE IF NOT EXISTS tracked_sources(id INTEGER PRIMARY KEY AUTOINCREMENT,label TEXT NOT NULL,root TEXT NOT NULL UNIQUE,provider TEXT NOT NULL,mode TEXT NOT NULL CHECK(mode IN ('reference','copy')),state TEXT NOT NULL DEFAULT 'idle' CHECK(state IN ('idle','running','complete','partial','offline','paused','disabled')),generation INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL)");
    await d.execute("CREATE TABLE IF NOT EXISTS tracked_entries(source INTEGER NOT NULL REFERENCES tracked_sources(id) ON DELETE CASCADE,path TEXT NOT NULL,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,generation INTEGER NOT NULL,availability TEXT NOT NULL CHECK(availability IN ('seen','not_seen')),PRIMARY KEY(source,path))");
    await d.execute('CREATE INDEX IF NOT EXISTS tracked_entry_photo ON tracked_entries(photo,source)');
    await d.execute('CREATE INDEX IF NOT EXISTS tracked_entry_generation ON tracked_entries(source,generation)');
  }
  Future<void> _overrideSchema(DatabaseExecutor d)async{
    await d.execute("CREATE TABLE IF NOT EXISTS metadata_overrides(photo TEXT PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,captured TEXT,gps_mode TEXT NOT NULL DEFAULT 'inherit' CHECK(gps_mode IN ('inherit','set','hide')),latitude REAL,longitude REAL,CHECK((gps_mode='set' AND latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180) OR (gps_mode<>'set' AND latitude IS NULL AND longitude IS NULL)))");
    await d.execute("CREATE VIEW IF NOT EXISTS effective_metadata AS SELECT p.id AS photo,m.format,COALESCE(o.captured,m.captured) AS captured,m.make,m.model,m.width,m.height,m.orientation,CASE o.gps_mode WHEN 'hide' THEN NULL WHEN 'set' THEN o.latitude ELSE m.latitude END AS latitude,CASE o.gps_mode WHEN 'hide' THEN NULL WHEN 'set' THEN o.longitude ELSE m.longitude END AS longitude,m.screenshot,o.captured AS corrected_capture,COALESCE(o.gps_mode,'inherit') AS corrected_gps FROM photos p LEFT JOIN photo_metadata m ON m.photo=p.id LEFT JOIN metadata_overrides o ON o.photo=p.id");
  }
  Future<void> _configure(Database d) async {await d.execute('PRAGMA foreign_keys=ON');await d.execute('PRAGMA secure_delete=ON');}
  Future<void> _create(Database d,int v) async {await d.execute('CREATE TABLE photos(id TEXT PRIMARY KEY,name TEXT NOT NULL,bytes INTEGER NOT NULL,date INTEGER NOT NULL,extension TEXT NOT NULL,favorite INTEGER DEFAULT 0,trashed INTEGER DEFAULT 0,tags TEXT DEFAULT \'\',primary_album TEXT)');await d.execute('CREATE TABLE albums(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE NOT NULL)');await d.execute('CREATE TABLE memberships(photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,album TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,PRIMARY KEY(photo,album))');await d.execute('CREATE INDEX membership_album ON memberships(album,photo)');await d.execute('CREATE TABLE sources(source TEXT PRIMARY KEY,photo TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,modified INTEGER NOT NULL)');await d.execute('CREATE INDEX photo_date ON photos(date DESC)');await d.execute('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');await _storageSchema(d);await _scanSchema(d);await _volumeSchema(d);await _metadataSchema(d);await _visualSchema(d);await _peopleSchema(d);await _identitySchema(d);await _clusterSchema(d);await _contentSchema(d);await _videoSchema(d);await _ocrSchema(d);await _searchSchema(d);await _searchQueueSchema(d);await _trackedSourceSchema(d);await _overrideSchema(d);}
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
    final isNew=(await t.query('photos',columns:['id'],where:'id=?',whereArgs:[id],limit:1)).isEmpty;
    await t.insert('photos',{'id':id,'name':row['name'],'bytes':row['bytes'],'date':row['date'],'extension':row['extension']},conflictAlgorithm:ConflictAlgorithm.ignore);
    if(isVideo(row['extension'].toString()))await t.insert('video_info',{'photo':id},conflictAlgorithm:ConflictAlgorithm.ignore);
    await t.insert('sources',{'source':row['source'],'photo':id,'modified':row['modified']},conflictAlgorithm:ConflictAlgorithm.replace);
    if(reference!=null){await t.insert('external_refs',{'path':reference,'photo':id},conflictAlgorithm:ConflictAlgorithm.replace);}
    if(isNew)await applyAutomaticAlbumRules(t,id);
  }
  Future<void> storeContentLabels(String photo,String source,Map<String,double> raw) async {
    if(![rulesSource,modelSource].contains(source))throw ArgumentError('Unknown content source');
    final labels=sanitizeLabels(raw,minimum:source==rulesSource?1:0.65);
    await db.transaction((t)async{
      await t.delete('content_labels',where:'photo=? AND source=?',whereArgs:[photo,source]);
      for(final e in labels.entries){await t.insert('content_labels',{'photo':photo,'label':e.key,'source':source,'score':e.value});}
      await t.insert('content_scans',{'photo':photo,'source':source,'completed':DateTime.now().millisecondsSinceEpoch},conflictAlgorithm:ConflictAlgorithm.replace);
    });
  }
  Future<bool> indexRuleLabels(String id,String name) async {
    final rows=await db.query('photo_metadata',where:'photo=?',whereArgs:[id],limit:1);
    if(rows.isEmpty)return false;
    await storeContentLabels(id,rulesSource,metadataLabels(name,rows.single));
    return true;
  }
  Future<List<Map<String,Object?>>> pendingContent(String source,{String after='',int limit=100})=>db.rawQuery('SELECT p.id,p.name FROM photos p WHERE p.id>? AND p.trashed=0 AND NOT EXISTS (SELECT 1 FROM video_info v WHERE v.photo=p.id) AND NOT EXISTS (SELECT 1 FROM content_scans s WHERE s.photo=p.id AND s.source=?) ORDER BY p.id LIMIT ?',[after,source,limit]);
  Future<List<Map<String,Object?>>> contentCollections()=>db.rawQuery('SELECT c.label,COUNT(DISTINCT c.photo) AS count FROM content_labels c JOIN photos p ON p.id=c.photo WHERE p.trashed=0 AND NOT EXISTS (SELECT 1 FROM content_suppressed s WHERE s.photo=c.photo AND s.label=c.label) GROUP BY c.label ORDER BY count DESC,c.label');
  Future<List<Map<String,Object?>>> contentFor(String photo)=>db.rawQuery('SELECT c.label,c.source,c.score,CASE WHEN s.label IS NULL THEN 0 ELSE 1 END AS hidden FROM content_labels c LEFT JOIN content_suppressed s ON s.photo=c.photo AND s.label=c.label WHERE c.photo=? ORDER BY c.label,c.source',[photo]);
  Future<void> setContentHidden(String photo,String raw,bool hidden) async {
    final label=canonicalLabel(raw);
    if(!validContentLabel(label))throw ArgumentError('Invalid label');
    if(hidden){await db.insert('content_suppressed',{'photo':photo,'label':label},conflictAlgorithm:ConflictAlgorithm.ignore);}
    else{await db.delete('content_suppressed',where:'photo=? AND label=?',whereArgs:[photo,label]);}
  }
  Future<void> clearModelLabels() async {
    await db.transaction((t)async{
      await t.delete('content_labels',where:'source=?',whereArgs:[modelSource]);
      await t.delete('content_scans',where:'source=?',whereArgs:[modelSource]);
    });
  }
  Future<List<Map<String,Object?>>> pendingOcr(String source,{String after='',int limit=60})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.id>? AND p.trashed=0 AND NOT EXISTS(SELECT 1 FROM video_info v WHERE v.photo=p.id) AND NOT EXISTS(SELECT 1 FROM photo_text o WHERE o.photo=p.id AND (o.source=? OR o.hidden=1)) ORDER BY p.id LIMIT ?',[after,source,limit]);
  Future<Map<String,Object?>?> textFor(String photo)async{
    final rows=await db.query('photo_text',where:'photo=?',whereArgs:[photo],limit:1);
    return rows.isEmpty?null:rows.single;
  }
  Future<void> storeOcr(String photo,String source,String raw)async{
    final extracted=cleanOcrText(raw);
    await db.transaction((t)async{
      if((await t.query('video_info',where:'photo=?',whereArgs:[photo],limit:1)).isNotEmpty)throw ArgumentError('OCR only supports still images');
      final rows=await t.query('photo_text',where:'photo=?',whereArgs:[photo],limit:1);
      final old=rows.isEmpty?null:rows.single;
      if(old?['hidden']==1)return;
      final corrected=old?['corrected'] as String?;
      final effective=corrected??extracted;
      await t.insert('photo_text',{'photo':photo,'source':source,'extracted':extracted,'corrected':corrected,'search_text':searchableOcrText(effective),'kind':documentKind(effective),'hidden':0,'completed':DateTime.now().millisecondsSinceEpoch},conflictAlgorithm:ConflictAlgorithm.replace);
    });
  }
  Future<void> correctOcr(String photo,String? raw)async{
    await db.transaction((t)async{
      final rows=await t.query('photo_text',where:'photo=?',whereArgs:[photo],limit:1);
      if(rows.isEmpty)throw StateError('No OCR record');
      final corrected=raw==null?null:cleanOcrText(raw),effective=corrected??rows.single['extracted'] as String;
      await t.update('photo_text',{'corrected':corrected,'search_text':searchableOcrText(effective),'kind':documentKind(effective)},where:'photo=?',whereArgs:[photo]);
    });
  }
  Future<void> hideOcr(String photo,bool hidden)async{
    await db.update('photo_text',{'hidden':hidden?1:0},where:'photo=?',whereArgs:[photo]);
  }
  Future<void> clearOcr()async{await db.delete('photo_text');}
  Future<List<Map<String,Object?>>> ocrCollections()=>db.rawQuery("SELECT o.kind AS label,COUNT(*) AS count FROM photo_text o JOIN photos p ON p.id=o.photo WHERE p.trashed=0 AND o.hidden=0 AND o.kind<>'empty' GROUP BY o.kind ORDER BY o.kind");
  Future<List<Map<String,Object?>>> pendingPreviews({String after='',int limit=100})=>db.query('photos',where:'id>? AND trashed=0',whereArgs:[after],orderBy:'id',limit:limit);
  Future<bool> rebuildPreview(Map<String,Object?> item)async{
    final id=item['id'] as String;
    if(await File(thumb(id)).exists())return true;
    final file=await resolveOriginal(item);
    if(file==null)return false;
    await _cacheThumb(file,id,item['bytes'] as int);
    return File(thumb(id)).exists();
  }
  Future<List<Map<String,Object?>>> pendingVideos({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p JOIN video_info v ON v.photo=p.id WHERE p.id>? AND p.trashed=0 ORDER BY p.id LIMIT ?',[after,limit]);
  Future<bool> refreshVideo(Map<String,Object?> item) async {
    final original=await resolveOriginal(item);
    if(original==null)return false;
    final id=item['id'] as String;
    final ok=await indexVideoMetadata(original,id);
    await _cacheThumb(original,id,item['bytes'] as int);
    return ok;
  }
  Future<bool> indexVideoMetadata(File file,String id) async {
    try{
      final row=await db.query('video_info',where:'photo=?',whereArgs:[id]);
      if(row.isEmpty)return false;
      if(row.single['scanned']==1)return true;
      final before=await file.stat(),metadata=await readVideoMetadata(file),after=await file.stat();
      if(before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed||await digestFile(file)!=id)return false;
      await db.update('video_info',{...metadata,'scanned':1},where:'photo=?',whereArgs:[id]);
      return true;
    }catch(e){debugPrint('Video metadata deferred: $e');return false;}
  }
  Future<bool> indexMetadata(File file,String id,String name) async {
    if((await db.query('video_info',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty)return indexVideoMetadata(file,id);
    try{
      if((await db.query('photo_metadata',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty){if((await db.query('content_scans',where:'photo=? AND source=?',whereArgs:[id,rulesSource],limit:1)).isEmpty)await indexRuleLabels(id,name);return true;}
      final before=await file.stat();
      final metadata=await readPhotoMetadata(file);
      final actual=await digestFile(file),after=await file.stat();
      if(actual!=id||before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed)return false;
      await db.insert('photo_metadata',{'photo':id,...metadata,'screenshot':screenshotName(name)?1:0},conflictAlgorithm:ConflictAlgorithm.ignore);
      await indexRuleLabels(id,name);
      return true;
    }catch(e){debugPrint('Metadata indexing deferred: $e');return false;}
  }
  Future<List<Map<String,Object?>>> pendingMetadata({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.id>? AND NOT EXISTS (SELECT 1 FROM video_info v WHERE v.photo=p.id) AND NOT EXISTS (SELECT 1 FROM photo_metadata m WHERE m.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<List<Map<String,Object?>>> timelineGroups(String kind,{int offset=0,int limit=60})async{
    final expression=switch(kind){'month'=>timelineMonthSql,'day'=>timelineDaySql,'place'=>locationCellSql,'event'=>timelineEventSql,_=>throw ArgumentError('Invalid timeline group')};
    final dateRequired=kind=='place'?'1':"("+timelineDaySql+"<>'0000-01-01')";
    return db.rawQuery("SELECT "+expression+" AS label,COUNT(*) AS count,SUM(CASE WHEN m.captured IS NULL THEN 1 ELSE 0 END) AS fallback_count FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id WHERE p.trashed=0 AND "+dateRequired+" GROUP BY label HAVING label IS NOT NULL AND label<>'' ORDER BY "+(kind=='place'?'count DESC,label ASC':'label DESC')+" LIMIT ? OFFSET ?",[limit.clamp(1,121).toInt(),offset<0?0:offset]);
  }
  Future<List<Map<String,Object?>>> smartGroups(String kind) async {
    final expression=kind=='year'?"substr(COALESCE(m.captured,strftime('%Y-%m-%d',p.date/1000,'unixepoch')),1,4)":kind=='camera'?"trim(COALESCE(m.make,'')||' '||COALESCE(m.model,''))":null;
    if(expression==null)throw ArgumentError('Invalid smart group');
    return db.rawQuery("SELECT "+expression+" AS label,COUNT(*) AS count FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id WHERE p.trashed=0 GROUP BY label HAVING label IS NOT NULL AND label!='' ORDER BY label DESC");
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
  Future<List<Map<String,Object?>>> pendingVisual({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.id>? AND p.trashed=0 AND NOT EXISTS (SELECT 1 FROM video_info v WHERE v.photo=p.id) AND NOT EXISTS (SELECT 1 FROM visual_hashes h WHERE h.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<List<Map<String,Object?>>> visualReview({String decision='pending',int limit=100,int offset=0})=>db.rawQuery('SELECT v.*,a.name AS name_a,b.name AS name_b,a.bytes AS bytes_a,b.bytes AS bytes_b,a.favorite AS favorite_a,b.favorite AS favorite_b,ma.width AS width_a,ma.height AS height_a,mb.width AS width_b,mb.height AS height_b FROM visual_pairs v JOIN photos a ON a.id=v.a JOIN photos b ON b.id=v.b LEFT JOIN photo_metadata ma ON ma.photo=a.id LEFT JOIN photo_metadata mb ON mb.photo=b.id WHERE v.decision=? AND a.trashed=0 AND b.trashed=0 ORDER BY v.distance,v.a,v.b LIMIT ? OFFSET ?',[decision,limit.clamp(1,101).toInt(),offset<0?0:offset]);
  Future<void> reviewVisual(String a,String b,String decision) async {
    if(!['pending','distinct','similar'].contains(decision))throw ArgumentError('Invalid decision');
    final changed=await db.update('visual_pairs',{'decision':decision},where:'a=? AND b=?',whereArgs:[a,b]);
    if(changed!=1)throw StateError('Unknown visual pair');
  }
  Future<void> _cacheThumb(File file,String id,int bytes) async {
    final video=(await db.query('video_info',where:'photo=?',whereArgs:[id],limit:1)).isNotEmpty;
    final destination=File(thumb(id)),temporary=File(thumb(id)+'.tmp');
    try{
      if(await destination.exists()){if(!video)await indexVisual(id);return;}
      if(video){
        if(!videoThumbnailSupported)return;
        final before=await file.stat();
        final data=await createVideoThumbnail(file);
        final after=await file.stat();
        if(data==null||data.length>1024*1024||before.size!=after.size||before.modified!=after.modified||before.changed!=after.changed||await digestFile(file)!=id)return;
        await temporary.writeAsBytes(data,flush:true);await temporary.rename(destination.path);return;
      }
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
      final intent='managed-backup-v1:intent:'+job;
      final included=await t.delete('settings',where:'key=?',whereArgs:[intent]);
      if(included==1)await _managedJob(t,row);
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
  Future<void> _managedJob(DatabaseExecutor t, Map<String,Object?> row) async {
    final id=row['id'] as String;
    await t.insert('settings',{'key':'managed-backup-v1:asset:'+id,'value':jsonEncode({'id':id,'size':row['bytes'],'state':'waiting','attempts':0,'nextAt':0})},conflictAlgorithm:ConflictAlgorithm.ignore);
  }
  Future<bool> ingest(File f,{required String name,required String source,required int modified,required int date,bool managedBackup=false}) async {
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
        await db.transaction((t)async{await _attach(t,row);if(managedBackup)await _managedJob(t,row);});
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
      await db.transaction((t)async{
        await t.insert('pending_imports',row);
        if(managedBackup)await t.insert('settings',{'key':'managed-backup-v1:intent:'+job,'value':'1'});
      });journaled=true;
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
    if(!RegExp(r'^[0-9a-f]{64}$').hasMatch(model))throw ArgumentError('Invalid model fingerprint');
    final norm=normalizeEmbedding(vector);
    await db.insert('face_embeddings',{'face':face,'model':model,'vector':jsonEncode(norm)},conflictAlgorithm:ConflictAlgorithm.replace);
  }
  Future<void> rejectIdentity(int face,int person) async {
    await db.insert('identity_rejections',{'face':face,'person':person},conflictAlgorithm:ConflictAlgorithm.ignore);
  }
  Future<void> clearEmbeddings() async {
    await db.transaction((t)async{await t.delete('face_clusters');await t.delete('face_pair_rejections');await t.delete('face_embeddings');await t.delete('identity_rejections');await t.delete('settings',where:'key=?',whereArgs:['identityModel']);});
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
  Future<void> _pruneClusters(DatabaseExecutor t) async {
    await t.rawDelete('DELETE FROM face_cluster_members WHERE face IN (SELECT f.id FROM faces f JOIN photos p ON p.id=f.photo WHERE f.person IS NOT NULL OR f.ignored=1 OR p.trashed=1)');
    await t.rawDelete('DELETE FROM face_clusters WHERE (SELECT COUNT(*) FROM face_cluster_members m WHERE m.cluster=face_clusters.id)<2');
  }
  Future<List<Map<String,Object?>>> unknownClusterCandidates(String model,{int after=0})=>db.rawQuery("SELECT f.id,f.photo,e.vector FROM faces f JOIN photos p ON p.id=f.photo JOIN face_embeddings e ON e.face=f.id WHERE f.id>? AND f.origin='detected' AND f.person IS NULL AND f.ignored=0 AND p.trashed=0 AND e.model=? AND NOT EXISTS (SELECT 1 FROM face_cluster_members m WHERE m.face=f.id AND m.model=e.model) ORDER BY f.id LIMIT ?",[after,model,clusterWindow]);
  Future<int> groupClusterWindow(String model,List<Map<String,Object?>> rows) async {
    if(rows.length>clusterWindow)throw ArgumentError('Clustering window exceeded');
    final candidates=rows.map((r)=>UnknownFace(r['id'] as int,r['photo'] as String,_decodeEmbedding(r['vector']))).toList();
    if(candidates.length<2)return 0;
    final ids=candidates.map((r)=>r.id).toList();
    final slots=List.filled(ids.length,'?').join(',');
    final exclusions=await db.rawQuery('SELECT a,b FROM face_pair_rejections WHERE a IN ('+slots+') AND b IN ('+slots+')',[...ids,...ids]);
    final groups=groupUnknownFaces(candidates,exclusions.map((r)=>facePairKey(r['a'] as int,r['b'] as int)).toSet());
    return db.transaction((t)async{
      await _pruneClusters(t);
      var created=0;
      for(final group in groups){
        var valid=true;
        for(final face in group){
          final current=await t.rawQuery("SELECT f.id FROM faces f JOIN photos p ON p.id=f.photo JOIN face_embeddings e ON e.face=f.id WHERE f.id=? AND f.person IS NULL AND f.ignored=0 AND p.trashed=0 AND e.model=? AND NOT EXISTS(SELECT 1 FROM face_cluster_members m WHERE m.face=f.id AND m.model=e.model)",[face.id,model]);
          if(current.isEmpty){valid=false;break;}
        }
        if(!valid)continue;
        for(var i=0;i<group.length&&valid;i++){
          for(var j=i+1;j<group.length;j++){
            final a=group[i].id,b=group[j].id;
            if((await t.query('face_pair_rejections',where:'a=? AND b=?',whereArgs:[min(a,b),max(a,b)],limit:1)).isNotEmpty){valid=false;break;}
          }
        }
        if(!valid)continue;
        final id=await t.insert('face_clusters',{'model':model,'created':DateTime.now().millisecondsSinceEpoch});
        for(final face in group){await t.insert('face_cluster_members',{'cluster':id,'model':model,'face':face.id});}
        created++;
      }
      return created;
    });
  }
  Future<List<Map<String,Object?>>> unknownClusters(String model,{int after=0,int limit=30}) async {
    await db.transaction((t)=>_pruneClusters(t));
    return db.rawQuery('SELECT c.id,COUNT(m.face) AS count FROM face_clusters c JOIN face_cluster_members m ON m.cluster=c.id WHERE c.model=? AND c.id>? GROUP BY c.id HAVING COUNT(m.face)>=2 ORDER BY c.id LIMIT ?',[model,after,limit]);
  }
  Future<List<Map<String,Object?>>> clusterFaces(int id)=>db.rawQuery('SELECT f.*,p.name AS photo_name FROM face_cluster_members m JOIN faces f ON f.id=m.face JOIN photos p ON p.id=f.photo WHERE m.cluster=? AND f.person IS NULL AND f.ignored=0 AND p.trashed=0 ORDER BY f.id',[id]);
  Future<void> rejectCluster(int id,{int? removeFace}) async {
    await db.transaction((t)async{
      final members=await t.query('face_cluster_members',where:'cluster=?',whereArgs:[id]);
      final ids=members.map((r)=>r['face'] as int).toList()..sort();
      if(removeFace!=null&&!ids.contains(removeFace))throw StateError('Cluster changed');
      for(var i=0;i<ids.length;i++){for(var j=i+1;j<ids.length;j++){
        if(removeFace==null||ids[i]==removeFace||ids[j]==removeFace)await t.insert('face_pair_rejections',{'a':ids[i],'b':ids[j]},conflictAlgorithm:ConflictAlgorithm.ignore);
      }}
      if(removeFace==null){await t.delete('face_clusters',where:'id=?',whereArgs:[id]);}
      else{await t.delete('face_cluster_members',where:'cluster=? AND face=?',whereArgs:[id,removeFace]);}
      await _pruneClusters(t);
    });
  }
  Future<void> confirmCluster(int id,List<int> reviewed,int person) async {
    await db.transaction((t)async{
      await _pruneClusters(t);
      final current=(await t.query('face_cluster_members',where:'cluster=?',whereArgs:[id],orderBy:'face')).map((r)=>r['face'] as int).toList();
      final expected=[...reviewed]..sort();
      if(current.length<2||current.join(',')!=expected.join(','))throw StateError('Cluster changed; review it again');
      if((await t.query('people',where:'id=?',whereArgs:[person])).isEmpty)throw StateError('Unknown person');
      for(final face in current){
        await t.update('faces',{'person':person,'ignored':0},where:'id=? AND person IS NULL AND ignored=0',whereArgs:[face]);
        await t.delete('identity_rejections',where:'face=? AND person=?',whereArgs:[face,person]);
      }
      await _pruneClusters(t);
    });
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
  Future<List<Map<String,Object?>>> pendingFaces({String after='',int limit=100})=>db.rawQuery('SELECT p.* FROM photos p WHERE p.trashed=0 AND p.id>? AND NOT EXISTS (SELECT 1 FROM video_info v WHERE v.photo=p.id) AND NOT EXISTS (SELECT 1 FROM face_scans s WHERE s.photo=p.id) ORDER BY p.id LIMIT ?',[after,limit]);
  Future<int> unassignedFaces() async => (await db.rawQuery('SELECT COUNT(*) AS n FROM faces f JOIN photos p ON p.id=f.photo WHERE p.trashed=0 AND f.person IS NULL AND f.ignored=0')).single['n'] as int;
  Future<List<Map<String,Object?>>> albums()=>db.query('albums',orderBy:'name COLLATE NOCASE');
  Future<void> addAlbum(String name) async {name=name.trim();if(name.isEmpty)throw ArgumentError('Empty name');await db.insert('albums',{'id':DateTime.now().microsecondsSinceEpoch.toString(),'name':name});}
  Future<int> fillSearchIndex({int batch=128})async{
    if(!searchAccelerated)return 0;
    final count=batch.clamp(1,256).toInt();
    return db.transaction((t)async{
      final rows=await t.rawQuery("SELECT p.id,COALESCE(p.name,'')||' '||COALESCE(p.tags,'')||' '||COALESCE(m.make,'')||' '||COALESCE(m.model,'')||' '||COALESCE(m.format,v.container,'')||' '||p.extension||' '||CASE WHEN v.photo IS NULL THEN 'photo' ELSE 'video' END||' '||COALESCE(m.captured,strftime('%Y-%m-%d %H:%M:%S',p.date/1000,'unixepoch'),'0000-01-01 00:00:00')||' '||COALESCE((SELECT group_concat(a.name,' ') FROM memberships b JOIN albums a ON a.id=b.album WHERE b.photo=p.id),'')||' '||COALESCE((SELECT group_concat(z.name,' ') FROM faces f JOIN people z ON z.id=f.person WHERE f.photo=p.id AND f.ignored=0),'')||' '||COALESCE((SELECT group_concat(c.label,' ') FROM content_labels c WHERE c.photo=p.id AND NOT EXISTS (SELECT 1 FROM content_suppressed s WHERE s.photo=c.photo AND s.label=c.label)),'')||' '||CASE WHEN o.hidden=0 THEN COALESCE(o.search_text,'') ELSE '' END AS body FROM search_dirty pending JOIN photos p ON p.id=pending.photo LEFT JOIN effective_metadata m ON m.photo=p.id LEFT JOIN video_info v ON v.photo=p.id LEFT JOIN photo_text o ON o.photo=p.id ORDER BY pending.photo LIMIT ?",[count]);
      final writes=t.batch();
      for(final row in rows){writes.insert('search_docs',{'photo':row['id'],'body':row['body']});}
      await writes.commit(noResult:true);
      return rows.length;
    });
  }
  Future<List<Map<String,Object?>>> savedSearches()=>db.query('saved_searches',orderBy:'name COLLATE NOCASE');
  Future<int> saveSearch(String name,String query,String view)async{
    final title=name.trim();
    if(title.isEmpty||title.length>80||query.length>2048||view.length>256)throw ArgumentError('Invalid saved search');
    return db.insert('saved_searches',{'name':title,'query':query,'view':view});
  }
  Future<void> deleteSearch(int id)async{await db.delete('saved_searches',where:'id=?',whereArgs:[id]);}
  Future<List<Map<String,Object?>>> photos(String view,String q,int limit,{SearchCursor? before}) async {
    final spec=SearchSpec.parse(q);
    if(searchAccelerated&&spec.indexedTerms.isNotEmpty){
      try{await fillSearchIndex();return await _searchPhotos(view,spec,limit,before:before,accelerated:true);}catch(e){debugPrint('Search acceleration deferred: '+e.runtimeType.toString());}
    }
    return _searchPhotos(view,spec,limit,before:before,accelerated:false);
  }
  Future<List<Map<String,Object?>>> _searchPhotos(String view,SearchSpec spec,int limit,{SearchCursor? before,required bool accelerated}) async {

    final args=<Object?>[],where=<String>[view=='trash'?'p.trashed=1':'p.trashed=0'];
    const timeline="COALESCE(m.captured,strftime('%Y-%m-%d %H:%M:%S',p.date/1000,'unixepoch'),'0000-01-01 00:00:00')";
    if(view=='favorites')where.add('p.favorite=1');
    if(view=='ocr-all')where.add("o.hidden=0 AND o.kind<>'empty'");
    if(view.startsWith('ocr:')){where.add('o.hidden=0 AND o.kind=?');args.add(view.substring(4));}
    if(view=='images')where.add('v.photo IS NULL');
    if(view=='videos')where.add('v.photo IS NOT NULL');
    if(view=='shorts')where.add('v.duration_ms IS NOT NULL AND v.duration_ms<=180000');
    if(view=='long-videos')where.add('v.duration_ms>180000');
    if(view=='unknown-duration')where.add('v.photo IS NOT NULL AND v.duration_ms IS NULL');
    if(view=='unfiled')where.add('NOT EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id)');
    if(view=='screenshots')where.add('m.screenshot=1');
    if(view=='located')where.add('m.latitude IS NOT NULL AND m.longitude IS NOT NULL');
    if(view.startsWith('content:')){where.add('EXISTS (SELECT 1 FROM content_labels c WHERE c.photo=p.id AND c.label=? AND NOT EXISTS (SELECT 1 FROM content_suppressed s WHERE s.photo=c.photo AND s.label=c.label))');args.add(canonicalLabel(view.substring(8)));}
    if(view=='unassigned-faces')where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person IS NULL AND f.ignored=0)');
    if(view.startsWith('person:')){where.add('EXISTS (SELECT 1 FROM faces f WHERE f.photo=p.id AND f.person=? AND f.ignored=0)');args.add(int.tryParse(view.substring(7))??-1);}
    if(view.startsWith('year:')){where.add('substr('+timeline+',1,4)=?');args.add(view.substring(5));}
    if(view.startsWith('month:')){final value=view.substring(6);if(!validTimelineMonth(value)){where.add('0');}else{where.add(timelineMonthSql+'=?');args.add(value);}}
    if(view.startsWith('day:')){final value=view.substring(4);if(!validTimelineDate(value)){where.add('0');}else{where.add(timelineDaySql+'=?');args.add(value);}}
    if(view.startsWith('place:')){final value=view.substring(6);if(!validLocationCell(value)){where.add('0');}else{where.add('('+locationCellSql+')=?');args.add(value);}}
    if(view.startsWith('event:')){final value=view.substring(6);if(!validTimelineEvent(value)){where.add('0');}else{where.add('('+timelineEventSql+')=?');args.add(value);}}
    if(view.startsWith('camera:')){where.add("trim(COALESCE(m.make,'')||' '||COALESCE(m.model,''))=?");args.add(view.substring(7));}
    if(view.startsWith('album:')){where.add('EXISTS (SELECT 1 FROM memberships a WHERE a.photo=p.id AND a.album=?)');args.add(view.substring(6));}
    final filters=spec.filters;
    if(filters['type']=='photo')where.add('v.photo IS NULL');
    if(filters['type']=='video')where.add('v.photo IS NOT NULL');
    if(filters.containsKey('year')){where.add('substr('+timeline+',1,4)=?');args.add(filters['year']);}
    if(filters.containsKey('month')){where.add(timelineMonthSql+'=?');args.add(filters['month']);}
    if(filters.containsKey('date')){where.add(timelineDaySql+'=?');args.add(filters['date']);}
    if(filters.containsKey('after')){where.add(timelineDaySql+'>=?');args.add(filters['after']);}
    if(filters.containsKey('before')){where.add("("+timelineDaySql+"<>'0000-01-01')");where.add(timelineDaySql+'<=?');args.add(filters['before']);}
    if(filters['gps']=='true')where.add('('+locationCellSql+') IS NOT NULL');
    if(filters['gps']=='false')where.add('('+locationCellSql+') IS NULL');
    if(filters.containsKey('favorite')){where.add('p.favorite=?');args.add(filters['favorite']=='true'?1:0);}
    if(filters.containsKey('ocr')){where.add('o.hidden=0 AND o.kind=?');args.add(filters['ocr']);}
    if(filters['duration']=='short')where.add('v.duration_ms IS NOT NULL AND v.duration_ms<=180000');
    if(filters['duration']=='long')where.add('v.duration_ms>180000');
    if(filters['duration']=='unknown')where.add('v.photo IS NOT NULL AND v.duration_ms IS NULL');
    if(accelerated&&spec.ftsQuery.isNotEmpty){
      where.add('p.id IN (SELECT d.photo FROM search_fts JOIN search_docs d ON d.id=search_fts.rowid WHERE search_fts MATCH ? UNION ALL SELECT photo FROM search_dirty)');
      args.add(spec.ftsQuery);
    }
    if(before!=null){where.add('('+timeline+'<? OR ('+timeline+'=? AND p.id<?))');args.addAll([before.time,before.time,before.id]);}
    for(final term in spec.terms){
      where.add("(instr(lower(p.name),lower(?))>0 OR instr(lower(p.tags),lower(?))>0 OR instr(lower(COALESCE(m.make,'')||' '||COALESCE(m.model,'')||' '||COALESCE(m.format,v.container,'')||' '||p.extension||' '||CASE WHEN v.photo IS NULL THEN 'photo' ELSE 'video' END||' '||"+timeline+"),lower(?))>0 OR EXISTS (SELECT 1 FROM memberships a JOIN albums b ON b.id=a.album WHERE a.photo=p.id AND instr(lower(b.name),lower(?))>0) OR EXISTS (SELECT 1 FROM faces f JOIN people z ON z.id=f.person WHERE f.photo=p.id AND f.ignored=0 AND instr(lower(z.name),lower(?))>0) OR EXISTS (SELECT 1 FROM content_labels c WHERE c.photo=p.id AND instr(c.label,lower(?))>0 AND NOT EXISTS (SELECT 1 FROM content_suppressed s WHERE s.photo=c.photo AND s.label=c.label)) OR (o.hidden=0 AND instr(o.search_text,lower(?))>0))");
      args.addAll([term,term,term,term,term,term,term.toLowerCase()]);
    }
    args.add(limit);
    return db.rawQuery('SELECT p.*,m.format,m.captured,m.make,m.model,m.width,m.height,m.orientation,m.latitude,m.longitude,m.screenshot,m.corrected_capture,m.corrected_gps,v.photo AS video_id,v.duration_ms,v.video_width,v.video_height,v.container AS video_container,'+timeline+' AS search_time FROM photos p LEFT JOIN effective_metadata m ON m.photo=p.id LEFT JOIN video_info v ON v.photo=p.id LEFT JOIN photo_text o ON o.photo=p.id WHERE '+where.join(' AND ')+' ORDER BY '+timeline+' DESC,p.id DESC LIMIT ?',args);
  }
  Future<List<String>> members(String id)async=>(await db.query('memberships',where:'photo=?',whereArgs:[id])).map((x)=>x['album'] as String).toList();
  Future<void> edit(String id,List<String> groups,String? primary,String tags)async{await db.transaction((t)async{await t.delete('memberships',where:'photo=?',whereArgs:[id]);for(final group in groups.toSet()){await t.insert('memberships',{'photo':id,'album':group});}await t.update('photos',{'primary_album':choosePrimary(groups,primary),'tags':tags},where:'id=?',whereArgs:[id]);});}
  Future<void> flag(String id,String field,bool value)async{if(!['favorite','trashed'].contains(field))throw ArgumentError('Invalid field');await db.update('photos',{field:value?1:0},where:'id=?',whereArgs:[id]);}
  Future<void> setting(String key,String value)async{await db.insert('settings',{'key':key,'value':value},conflictAlgorithm:ConflictAlgorithm.replace);}
  Future<String?> readSetting(String key)async{final rows=await db.query('settings',where:'key=?',whereArgs:[key]);return rows.isEmpty?null:rows.first['value'] as String;}
}
