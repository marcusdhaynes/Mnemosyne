import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/native_cache.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
 TestWidgetsFlutterBinding.ensureInitialized();
 sqfliteFfiInit();
 late Directory dir;
 late Catalog cat;
 setUp(()async{
  dir=await Directory.systemTemp.createTemp('mnemosyne-native-cache-');
  cat=Catalog();
  await cat.open(directory:Directory(p.join(dir.path,'library')),factory:databaseFactoryFfi);
 });
 tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
 Future<String> fixture(String name,{bool reference=false,bool corrupt=false})async{
  final source=await File(p.join(dir.path,name+'.jpg')).writeAsString(name);
  final id=await digestFile(source);
  if(reference){await cat.reference(source,name:name+'.jpg',source:source.path,modified:1,date:1);}
  else{await cat.ingest(source,name:name+'.jpg',source:source.path,modified:1,date:1);}
  final row=(await cat.db.query('photos',where:'id=?',whereArgs:[id])).single;
  if(corrupt)await File(cat.original(row)).writeAsString('broken');
  await File(cat.thumb(id)).writeAsBytes(List<int>.filled(128,1));
  return id;
 }
 test('trim removes only previews with verified managed originals',()async{
  final good=await fixture('good'),external=await fixture('external',reference:true),bad=await fixture('bad',corrupt:true);
  final extra=await File(p.join(cat.root.path,'thumbs','unknown.tmp')).writeAsString('retain');
  final result=await trimNativeCache(cat,1);
  expect(result.before,384);expect(result.after,256);expect(result.removed,1);expect(result.protectedCount,2);
  expect(await File(cat.thumb(good)).exists(),false);
  expect(await File(cat.thumb(external)).exists(),true);expect(await File(cat.thumb(bad)).exists(),true);expect(await extra.exists(),true);
  final row=(await cat.db.query('photos',where:'id=?',whereArgs:[good])).single;
  expect(await digestFile(File(cat.original(row))),good);
  expect((await cat.db.query('photos')).length,3);
 });
 test('oldest preview first, cancellation and unlimited target preserve originals',()async{
  final older=await fixture('old'),newer=await fixture('new');
  await File(cat.thumb(older)).setLastModified(DateTime.utc(2020));
  await File(cat.thumb(newer)).setLastModified(DateTime.utc(2021));
  expect((await trimNativeCache(cat,128,cancelled:()=>true)).paused,true);
  expect(await nativeCacheBytes(cat),256);
  expect((await applyNativeCacheBudget(cat,0)).removed,0);
  expect(await nativeCacheBudget(cat),0);
  expect((await trimNativeCache(cat,128)).removed,1);
  expect(await File(cat.thumb(older)).exists(),false);
  expect(await File(cat.thumb(newer)).exists(),true);
  expect((await applyNativeCacheBudget(cat,32)).removed,0);
  expect(await nativeCacheBudget(cat),32);
  await expectLater(applyNativeCacheBudget(cat,1),throwsArgumentError);
 });
}
