import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/managed_native_backup.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();
  test('explicit import and reselect enqueue originals but not earlier or unselected files',() async {
    final base=await Directory.systemTemp.createTemp('managed-native-import');
    final cat=Catalog();
    try{
      await cat.open(directory:Directory(p.join(base.path,'library')),factory:databaseFactoryFfi);
      final first=await File(p.join(base.path,'first.png')).writeAsString('local prior fixture');
      final recent=await File(p.join(base.path,'new.png')).writeAsString('new fixture');
      await cat.ingest(first,name:'first.png',source:'manual:first',modified:1,date:1);
      final query=()=>cat.db.query('settings',where:'key LIKE ?',whereArgs:['$managedPrefix%']);
      expect(await query(),isEmpty);
      expect(await cat.ingest(recent,name:'new.png',source:'manual:new',modified:1,date:1,managedBackup:true),isTrue);
      expect(await query(),hasLength(1));
      expect(await cat.ingest(first,name:'first.png',source:'manual:first',modified:1,date:1,managedBackup:true),isFalse);
      expect(await query(),hasLength(2));
      final id=await digestFile(recent), local=cat.original((await cat.db.query('photos',where:'id=?',whereArgs:[id])).single);
      Future<Map<String,dynamic>> failing(String path,Map<String,String> headers,Stream<List<int>>? body,int bytes)async{
        expect(path,'upload');throw const HttpException('Scope denied');
      }
      await expectLater(sendManagedFile(File(local),id,await recent.length(),List.filled(64,'a').join(),call:failing),throwsA(isA<HttpException>()));
      expect(await File(local).readAsString(),'new fixture');
    }finally{try{await cat.db.close();}catch(_){}await base.delete(recursive:true);}
  });
}
