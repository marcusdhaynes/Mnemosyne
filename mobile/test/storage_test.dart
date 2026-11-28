import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:iris/catalog.dart';
import 'package:iris/volumes.dart';
import 'package:iris/photo_metadata.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();
  late Directory dir;
  late Catalog cat;
  late File source;
  setUp(()async{
    dir=await Directory.systemTemp.createTemp('mnemosyne-test-');
    cat=Catalog();
    await cat.open(directory:Directory(p.join(dir.path,'library')),factory:databaseFactoryFfi);
    source=await File(p.join(dir.path,'sample.jpg')).writeAsString('test-original');
  });
  tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
  Future<bool> reference(File f)=>cat.reference(f,name:p.basename(f.path),source:'file:'+f.path,modified:1,date:1);
  Future<bool> copy(File f)=>cat.ingest(f,name:p.basename(f.path),source:'file:'+f.path,modified:1,date:1);
  Future<List<Map<String,Object?>>> all()=>cat.photos('all','',100);
  test('reference indexes without creating a managed original; duplicate paths are aliases',()async{
    expect(await reference(source),true);
    final other=await source.copy(p.join(dir.path,'same.jpg'));
    expect(await reference(other),false);
    final photos=await all();expect(photos.length,1);
    expect(await Directory(p.join(cat.root.path,'originals')).list().length,0);
    expect(await cat.resolveOriginal(photos.single),isNotNull);
    await source.delete();expect((await cat.resolveOriginal(photos.single))?.path,other.path);
    await other.delete();expect(await cat.resolveOriginal(photos.single),isNull);
  });
  test('changed external original is never returned for old identity',()async{
    await reference(source);final old=(await all()).single;
    await source.writeAsString('different-content');expect(await cat.resolveOriginal(old),isNull);
    expect(await reference(source),true);expect((await all()).length,2);
    expect(await cat.resolveOriginal(old),isNull);
  });
  test('managed copy upgrades referenced asset without duplicate catalog row',()async{
    await reference(source);expect(await copy(source),false);
    final photo=(await all()).single;await source.delete();
    expect(await cat.resolveOriginal(photo),isNotNull);
    expect(await Directory(p.join(cat.root.path,'originals')).list().length,1);
  });
  test('journal recovers a staged original after restart',()async{
    final id=await digestFile(source);final stage=await source.copy(p.join(cat.root.path,'originals','.stage-123'));
    await cat.db.insert('pending_imports',{'job':'123','id':id,'name':'sample.jpg','bytes':await stage.length(),'date':1,'extension':'.jpg','source':'test','modified':1});
    final root=cat.root;await cat.db.close();cat=Catalog();await cat.open(directory:root,factory:databaseFactoryFfi);
    expect((await all()).single['id'],id);expect(await stage.exists(),false);
    expect(await cat.db.query('pending_imports'),isEmpty);
    expect(await source.exists(),true);
  });
  test('corrupt journal stage is preserved and reported',()async{
    final id=await digestFile(source);final stage=await File(p.join(cat.root.path,'originals','.stage-456')).writeAsString('corrupt');
    await cat.db.insert('pending_imports',{'job':'456','id':id,'name':'sample.jpg','bytes':await source.length(),'date':1,'extension':'.jpg','source':'test','modified':1});
    await cat.recoverPending();expect(cat.recoveryWarnings,greaterThan(0));expect(await stage.exists(),true);expect(await all(),isEmpty);
  });

  test('verified managed duplicates reuse the same original and preserve metadata',()async{
    expect(await copy(source),true);
    final item=(await all()).single,id=item['id'] as String;
    await cat.flag(id,'favorite',true);
    final other=await source.copy(p.join(dir.path,'renamed.png'));
    expect(await copy(other),false);
    expect((await all()).single['favorite'],1);
    expect(await cat.db.query('sources'),hasLength(2));
    expect(await cat.db.query('pending_imports'),isEmpty);
    expect(await Directory(p.join(cat.root.path,'originals')).list().length,1);
    expect(await cat.resolveOriginal(item),isNotNull);
  });
  test('duplicate import does not overwrite a corrupt managed original',()async{
    await copy(source);
    final item=(await all()).single;
    final managed=File(cat.original(item));
    await managed.writeAsString('corrupted');
    await expectLater(copy(source),throwsStateError);
    expect(await managed.readAsString(),'corrupted');
    expect(await source.readAsString(),'test-original');
    expect(await cat.db.query('pending_imports'),isEmpty);
    expect(await Directory(p.join(cat.root.path,'originals')).list().length,1);
  });
  test('journal with incorrect recorded byte count is retained',()async{
    final id=await digestFile(source);
    final stage=await source.copy(p.join(cat.root.path,'originals','.stage-789'));
    await cat.db.insert('pending_imports',{'job':'789','id':id,'name':'sample.jpg','bytes':(await stage.length())+1,'date':1,'extension':'.jpg','source':'test','modified':1});
    await cat.recoverPending();
    expect(cat.recoveryWarnings,greaterThan(0));
    expect(await stage.exists(),true);
    expect(await cat.db.query('pending_imports'),hasLength(1));
    expect(await all(),isEmpty);
  });

  test('thumbnail dimension guard rejects decompression bombs and invalid geometry',(){
    expect(thumbnailDimensionsAllowed(4000,6000),true);
    expect(thumbnailDimensionsAllowed(8000,8000),false);
    expect(thumbnailDimensionsAllowed(20000,1),false);
    expect(thumbnailDimensionsAllowed(0,100),false);
  });
  test('thumbnail uses bounded aspect ratio and verifies the source digest',()async{
    final image=im.Image(width:800,height:400);
    final png=await File(p.join(dir.path,'actual.png')).writeAsBytes(im.encodePng(image));
    final id=await digestFile(png);
    final bytes=await makeThumb(png.path,id);
    expect(bytes,isNotNull);
    final decoded=im.decodeJpg(bytes!);
    expect(decoded?.width,320);
    expect(decoded?.height,160);
    expect(await makeThumb(png.path,'wrong-digest'),isNull);
    expect(await copy(png),true);
    expect(await File(cat.thumb(id)).exists(),true);
    expect(await File(cat.thumb(id)+'.tmp').exists(),false);
  });
  for(final version in [1,2]){
    test('schema $version upgrade retains catalog data and adds recovery tables',()async{
      await copy(source);
      final id=(await all()).single['id'] as String;
      await cat.addAlbum('Preserved');
      final album=(await cat.albums()).single['id'] as String;
      await cat.edit(id,[album],album,'important');
      await cat.flag(id,'favorite',true);
      await cat.setting('auto','1');
      final root=cat.root;
      // Reconstruct the prior additive schema using the unchanged base tables.
      await cat.db.execute('DROP TABLE face_scans');
    await cat.db.execute('DROP TABLE faces');
    await cat.db.execute('DROP TABLE people');
    await cat.db.execute('DROP TABLE visual_pairs');
    await cat.db.execute('DROP TABLE visual_bands');
    await cat.db.execute('DROP TABLE visual_hashes');
    await cat.db.execute('DROP TABLE photo_metadata');
      await cat.db.execute('DROP TABLE scan_entries');
      await cat.db.execute('DROP TABLE scan_jobs');
      if(version==1){
        await cat.db.execute('DROP TABLE external_refs');
        await cat.db.execute('DROP TABLE pending_imports');
      }
      await cat.db.setVersion(version);
      await cat.db.close();
      cat=Catalog();
      await cat.open(directory:root,factory:databaseFactoryFfi);
      expect(await cat.db.getVersion(),Catalog.schema);
      final photo=(await all()).single;
      expect(photo['id'],id);
      expect(photo['favorite'],1);
      expect(photo['tags'],'important');
      expect(photo['primary_album'],album);
      expect(await cat.members(id),[album]);
      expect(await cat.readSetting('auto'),'1');
      expect(await cat.resolveOriginal(photo),isNotNull);
      expect(await cat.db.query('pending_imports'),isEmpty);
      expect(await cat.db.query('external_refs'),isEmpty);
      expect(await cat.scanHistory(),isEmpty);
      expect(await cat.db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
    });
  }
  test('running scan becomes interrupted after reopening without losing attempts',()async{
    final job=await cat.beginScan(dir.path,'copy');
    await cat.recordScanEntry(job,source.path,await source.stat(),true);
    await cat.recordScanError(job);
    final root=cat.root;
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    final row=(await cat.scanHistory()).single;
    expect(row['state'],'interrupted');
    expect(row['added'],1);
    expect(row['errors'],1);
    expect(await cat.db.query('scan_entries'),hasLength(1));
  });

  test('volume IDs normalize and ambiguous clones are not trusted',(){
    expect(volumeIdentity('windows',' A1B2C3D4 '),'windows:a1b2c3d4');
    expect(volumeIdentity('windows','00000000'),isNull);
    expect(volumeIdentity('linux',null),isNull);
    final volumes=distinctVolumes(const [MountedVolume('/a','linux:abcd'),MountedVolume('/b','linux:abcd'),MountedVolume('/c','linux:efgh')]);
    expect(volumes['/a']?.identity,isNull);
    expect(volumes['/b']?.identity,isNull);
    expect(volumes['/c']?.identity,'linux:efgh');
  });
  test('unapproved volume cannot create a persistent automatic job',()async{
    expect(await cat.queueVolume('linux:abcd','/media/example','reference'),isNull);
    expect(await cat.queuedVolumes(),isEmpty);
    await cat.setVolumeTrust('linux:abcd','reference');
    expect(await cat.queueVolume('linux:abcd','/media/example','copy'),isNull);
    expect(await cat.queuedVolumes(),isEmpty);
  });
  test('approved volume queue persists through restart and follows its mount path',()async{
    const id='linux:abcd';
    await cat.setVolumeTrust(id,'reference');
    final job=await cat.queueVolume(id,'/old','reference');
    expect(job,isNotNull);
    final root=cat.root;
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.volumeTrust(id),'reference');
    expect((await cat.queuedVolumes()).single['id'],job);
    expect(await cat.queueVolume(id,'/new','reference'),job);
    expect((await cat.queuedVolumes()).single['root'],'/new');
    await cat.startScan(job!,'/new');
    expect(await cat.queuedVolumes(),isEmpty);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect((await cat.scanHistory()).single['state'],'interrupted');
    expect(await cat.queueVolume(id,'/again','reference'),job);
    expect((await cat.queuedVolumes()).single['root'],'/again');
  });
  test('paused volume is not auto-resumed and revocation discards its pending job',()async{
    const id='linux:abcd';
    await cat.setVolumeTrust(id,'reference');
    final job=(await cat.queueVolume(id,'/old','reference'))!;
    await cat.startScan(job,'/old');
    await cat.setScanState(job,'paused');
    expect(await cat.queueVolume(id,'/new','reference'),isNull);
    await cat.setVolumeTrust(id,null);
    expect(await cat.volumeTrust(id),isNull);
    expect(await cat.trustedVolumes(),isEmpty);
    expect((await cat.scanHistory()).single['state'],'discarded');
    await expectLater(cat.startScan(job,'/old'),throwsStateError);
    expect(await cat.queueVolume(id,'/new','reference'),isNull);
  });
  test('schema 3 upgrades to 4 without losing existing scan jobs',()async{
    final job=await cat.beginScan(dir.path,'copy');
    await cat.setScanState(job,'paused');
    final root=cat.root;
    await cat.db.execute('DROP TABLE face_scans');
    await cat.db.execute('DROP TABLE faces');
    await cat.db.execute('DROP TABLE people');
    await cat.db.execute('DROP TABLE visual_pairs');
    await cat.db.execute('DROP TABLE visual_bands');
    await cat.db.execute('DROP TABLE visual_hashes');
    await cat.db.execute('DROP TABLE photo_metadata');
    await cat.db.execute('DROP INDEX scan_jobs_volume');
    await cat.db.execute('ALTER TABLE scan_jobs DROP COLUMN volume_id');
    await cat.db.setVersion(3);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.db.getVersion(),Catalog.schema);
    final row=(await cat.scanHistory()).single;
    expect(row['id'],job);
    expect(row['state'],'paused');
    expect(row['volume_id'],isNull);
  });

  test('PNG metadata persists and filename screenshot collection is searchable',()async{
    final png=await File(p.join(dir.path,'Screenshot 2026.png')).writeAsBytes(im.encodePng(im.Image(width:64,height:32)));
    expect(await copy(png),true);
    final item=(await cat.photos('screenshots','PNG Screenshot',20)).single;
    expect(item['width'],64);
    expect(item['height'],32);
    expect(item['format'],'PNG');
    expect(item['screenshot'],1);
    expect(await cat.photos('located','',20),isEmpty);
    expect(await cat.pendingMetadata(),isEmpty);
  });
  test('schema 4 upgrades and pending metadata can be filled without changing originals',()async{
    final png=await File(p.join(dir.path,'photo.png')).writeAsBytes(im.encodePng(im.Image(width:48,height:32)));
    await copy(png);
    final item=(await all()).single,id=item['id'] as String;
    await cat.flag(id,'favorite',true);
    final root=cat.root;
    await cat.db.execute('DROP TABLE face_scans');
    await cat.db.execute('DROP TABLE faces');
    await cat.db.execute('DROP TABLE people');
    await cat.db.execute('DROP TABLE visual_pairs');
    await cat.db.execute('DROP TABLE visual_bands');
    await cat.db.execute('DROP TABLE visual_hashes');
    await cat.db.execute('DROP TABLE photo_metadata');
    await cat.db.setVersion(4);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.db.getVersion(),Catalog.schema);
    expect((await cat.pendingMetadata()).single['id'],id);
    final file=await cat.resolveOriginal(item);
    expect(file,isNotNull);
    expect(await cat.indexMetadata(file!,id,'photo.png'),true);
    expect(await cat.pendingMetadata(),isEmpty);
    expect((await all()).single['favorite'],1);
    expect((await all()).single['width'],48);
    expect(await digestFile(file!),id);
  });
  test('smart groups filter by captured date, camera and GPS without moving files',()async{
    await copy(source);
    final id=(await all()).single['id'];
    await cat.db.update('photo_metadata',{'captured':'2019-06-01 12:00:00','make':'Canon','model':'EOS R','latitude':1.5,'longitude':-2.0},where:'photo=?',whereArgs:[id]);
    expect((await cat.smartGroups('year')).single['label'],'2019');
    expect((await cat.smartGroups('camera')).single['label'],'Canon EOS R');
    expect(await cat.photos('year:2019','Canon 2019',10),hasLength(1));
    expect(await cat.photos('camera:Canon EOS R','EOS',10),hasLength(1));
    expect(await cat.photos('located','',10),hasLength(1));
    expect(await cat.photos('year:2020','',10),isEmpty);
    expect(await source.readAsString(),'test-original');
  });

  test('visual pair detection uses Hamming threshold, preserves review and survives restart',()async{
    await copy(source);
    final other=await File(p.join(dir.path,'other.jpg')).writeAsString('other distinct bytes');
    final far=await File(p.join(dir.path,'far.jpg')).writeAsString('far distinct bytes');
    await copy(other);await copy(far);
    final a=await digestFile(source),b=await digestFile(other),z=await digestFile(far);
    await cat.storeVisualHash(a,'123456789abcdef0');
    await cat.storeVisualHash(b,'123456789abcdef1');
    await cat.storeVisualHash(z,'edcba9876543210f');
    final pair=(await cat.visualReview()).single;
    expect(pair['distance'],1);
    final first=pair['a'] as String,second=pair['b'] as String;
    await cat.reviewVisual(first,second,'distinct');
    expect(await cat.visualReview(),isEmpty);
    final root=cat.root;
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect((await cat.visualReview(decision:'distinct')).single['a'],first);
    await cat.storeVisualHash(a,'123456789abcdef0');
    expect(await cat.visualReview(),isEmpty);
    await cat.reviewVisual(first,second,'pending');
    expect(await cat.visualReview(),hasLength(1));
    expect(await all(),hasLength(3));
    expect(await source.readAsString(),'test-original');
  });
  test('schema 5 upgrades and visual index can be populated on existing photos',()async{
    await copy(source);
    final id=await digestFile(source),root=cat.root;
    await cat.db.execute('DROP TABLE face_scans');
    await cat.db.execute('DROP TABLE faces');
    await cat.db.execute('DROP TABLE people');
    await cat.db.execute('DROP TABLE visual_pairs');
    await cat.db.execute('DROP TABLE visual_bands');
    await cat.db.execute('DROP TABLE visual_hashes');
    await cat.db.setVersion(5);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.db.getVersion(),Catalog.schema);
    expect((await cat.pendingVisual()).single['id'],id);
    await cat.storeVisualHash(id,'123456789abcdef0');
    expect(await cat.pendingVisual(),isEmpty);
    expect(await cat.resolveOriginal((await all()).single),isNotNull);
  });

  test('person collections count distinct photos, support multiple names and search',()async{
    await copy(source);
    final photo=await digestFile(source);
    final a=await cat.addPerson('Alice'),b=await cat.addPerson('Bob');
    await cat.addManualFace(photo,a);await cat.addManualFace(photo,b);
    expect(await cat.photos('person:$a','Alice',10),hasLength(1));
    expect(await cat.photos('person:$b','Bob',10),hasLength(1));
    expect(await cat.photos('all','Alice Bob',10),hasLength(1));
    await cat.renamePerson(a,'Alicia');
    expect(await cat.photos('all','Alicia',10),hasLength(1));
    await cat.mergePeople(a,b);
    expect((await cat.people()).single['count'],1);
    expect(await cat.photos('all','Alicia',10),isEmpty);
    expect(await source.readAsString(),'test-original');
  });
  test('detected faces persist, can be reassigned or ignored and are not duplicated by repeat scan',()async{
    await copy(source);
    final photo=await digestFile(source);
    final a=await cat.addPerson('Alice'),b=await cat.addPerson('Bob');
    final boxes=[{'x':0.1,'y':0.2,'w':0.3,'h':0.4}];
    await cat.storeDetectedFaces(photo,boxes,'test-v1');
    await cat.storeDetectedFaces(photo,boxes,'test-v1');
    final face=(await cat.facesFor(photo)).single['id'] as int;
    expect(await cat.unassignedFaces(),1);
    expect(await cat.pendingFaces(),isEmpty);
    await cat.assignFace(face,a);
    await cat.assignFace(face,b);
    expect(await cat.photos('person:$a','',10),isEmpty);
    expect(await cat.photos('person:$b','',10),hasLength(1));
    await cat.assignFace(face,null,ignored:true);
    expect(await cat.unassignedFaces(),0);
    await cat.assignFace(face,null);
    expect(await cat.unassignedFaces(),1);
    await cat.assignFace(face,b);
    await cat.removePerson(b);
    expect(await cat.unassignedFaces(),1);
    expect(await cat.resolveOriginal((await all()).single),isNotNull);
  });
  test('invalid face box rolls back scan and assignments survive restart',()async{
    await copy(source);
    final photo=await digestFile(source),root=cat.root;
    await expectLater(cat.storeDetectedFaces(photo,[{'x':0.8,'y':0.2,'w':0.5,'h':0.4}],'test'),throwsArgumentError);
    expect(await cat.facesFor(photo),isEmpty);
    expect(await cat.pendingFaces(),hasLength(1));
    final person=await cat.addPerson('Alice');
    await cat.addManualFace(photo,person);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.photos('person:$person','',10),hasLength(1));
  });
  test('schema 6 upgrade retains photo data and creates people collections',()async{
    await copy(source);
    final photo=await digestFile(source),root=cat.root;
    await cat.db.execute('DROP TABLE face_scans');
    await cat.db.execute('DROP TABLE faces');
    await cat.db.execute('DROP TABLE people');
    await cat.db.setVersion(6);
    await cat.db.close();
    cat=Catalog();
    await cat.open(directory:root,factory:databaseFactoryFfi);
    expect(await cat.db.getVersion(),Catalog.schema);
    expect((await all()).single['id'],photo);
    expect(await cat.people(),isEmpty);
    expect(await cat.pendingFaces(),hasLength(1));
  });
}
