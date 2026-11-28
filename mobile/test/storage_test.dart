import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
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
}
