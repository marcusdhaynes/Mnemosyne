import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/library_backup.dart';
import 'package:iris/library_location.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();
  late Directory home,parent;
  late Catalog cat;
  late File source;
  setUp(()async{
    home=await Directory.systemTemp.createTemp('mnemosyne-backup-test-');
    parent=await Directory(p.join(home.path,'backups')).create();
    cat=Catalog();
    await cat.open(directory:Directory(p.join(home.path,'Iris')),factory:databaseFactoryFfi);
    source=await File(p.join(home.path,'source.jpg')).writeAsString('original fixture');
  });
  tearDown(()async{await cat.db.close();await home.delete(recursive:true);});
  Future<BackupResult> backup({bool Function()? cancelled})=>createLibraryBackup(cat,parent,cancelled:cancelled??()=>false,progress:(_,__) {},factory:databaseFactoryFfi);
  Future<BackupResult> restore(Directory dir)=>restoreLibraryBackup(dir,home,cancelled:()=>false,progress:(_,__) {},factory:databaseFactoryFfi);
  test('complete backup restores catalog and verified original in a new library',()async{
    await cat.reference(source,name:'source.jpg',source:'file:'+source.path,modified:1,date:1);
    final id=await digestFile(source);
    await cat.storeOcr(id,'fixture','Invoice total 250');
    await cat.correctOcr(id,'Receipt total 300');
    await cat.setting('auto','1');
    await cat.setting('volume-trust:fixture','reference');
    await cat.db.update('photos',{'tags':'family'},where:'id=?',whereArgs:[id]);
    final saved=await backup();
    expect(saved.originals,1);expect(saved.missing,0);
    await cat.db.update('photos',{'tags':'changed'},where:'id=?',whereArgs:[id]);
    await source.delete();
    final result=await restore(saved.directory);
    final restored=Catalog();
    await restored.open(directory:result.directory,factory:databaseFactoryFfi);
    try{
      final row=(await restored.photos('all','',10)).single;
      expect(row['tags'],'family');
      expect((await restored.textFor(id))!['corrected'],'Receipt total 300');
      expect(await restored.readSetting('auto'),isNull);
      expect(await restored.readSetting('volume-trust:fixture'),isNull);
      expect(await restored.db.query('external_refs'),isEmpty);
      expect(await digestFile((await restored.resolveOriginal(row))!),id);
      expect((await cat.photos('all','',10)).single['tags'],'changed');
      expect(await cat.readSetting('auto'),'1');
      await selectLibrary(home,p.basename(result.directory.path));
      expect((await activeLibrary(home)).path,result.directory.path);
      await selectLibrary(home,'Iris');
      expect((await activeLibrary(home)).path,cat.root.path);
    }finally{await restored.db.close();}
  });
  test('missing reference remains represented, not silently deleted',()async{
    await cat.reference(source,name:'source.jpg',source:'file:'+source.path,modified:1,date:1);
    await source.delete();
    final saved=await backup();
    expect(saved.originals,0);expect(saved.missing,1);
    final result=await restore(saved.directory);
    final restored=Catalog();
    await restored.open(directory:result.directory,factory:databaseFactoryFfi);
    try{final row=(await restored.photos('all','',10)).single;expect(await restored.resolveOriginal(row),isNull);}
    finally{await restored.db.close();}
  });
  test('corrupt media aborts restore without changing active library',()async{
    await cat.ingest(source,name:'source.jpg',source:'file:'+source.path,modified:1,date:1);
    final id=await digestFile(source),saved=await backup();
    await File(p.join(saved.directory.path,'originals',id+'.jpg')).writeAsString('corrupted');
    await expectLater(restore(saved.directory),throwsA(isA<StateError>()));
    expect(await availableLibraries(home),['Iris']);
    expect((await cat.photos('all','',10)).single['id'],id);
  });
  test('cancelled backup does not publish a manifest',()async{
    await expectLater(backup(cancelled:()=>true),throwsA(isA<StateError>()));
    await for(final dir in parent.list()){expect(await File(p.join(dir.path,'backup.json')).exists(),false);}
  });
  test('rejects unsafe asset and library names',(){
    expect(validLibraryName('../Iris'),false);
    expect(validBackupAsset({'id':'a'*64,'extension':'/escape','bytes':1}),false);
    expect(validBackupAsset({'id':'a'*64,'extension':'.jpg','bytes':1}),true);
  });
}
