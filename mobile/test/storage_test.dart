import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:iris/catalog.dart';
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
}
