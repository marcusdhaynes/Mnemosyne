import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/media_export.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
void main(){
 TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
 test('export path segments avoid traversal and album collisions',(){
   expect(exportAlbumDirectory('a','../CON'),isNot(contains('/')));
   expect(exportAlbumDirectory('a','same'),isNot(exportAlbumDirectory('b','same')));
   expect(exportFileName({'id':'a'*64,'extension':'.jpg','name':'../../x.jpg'}),startsWith('media-x-'));
 });
 test('verified export preserves original, virtual memberships, metadata and privacy defaults',()async{
   final dir=await Directory.systemTemp.createTemp('mnemosyne-export-'),cat=Catalog();
   await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
   try{
     final src=await File(p.join(dir.path,'a.jpg')).writeAsString('original');
     await cat.ingest(src,name:'a.jpg',source:'private-source-path',modified:1,date:1);
     final id=await digestFile(src);
     await cat.db.insert('albums',{'id':'a','name':'Family'});await cat.db.insert('albums',{'id':'b','name':'Travel'});
     await cat.edit(id,['a','b'],'a','tag');
     await cat.db.rawInsert("INSERT OR REPLACE INTO photo_metadata(photo,captured,latitude,longitude) VALUES(?,?,?,?)",[id,'2024-06-10 09:00:00',40.1,-74.1]);
     final result=await exportMedia(cat,dir,cancelled:()=>false,progress:(_,__,___){});
     expect(result.copied,1);expect(result.failed,0);
     final lines=await File(p.join(result.directory.path,'manifest.jsonl')).readAsLines();
     final row=jsonDecode(lines.single) as Map<String,dynamic>;
     expect(row['albums'],hasLength(2));expect(row.containsKey('latitude'),false);expect(lines.single, isNot(contains('private-source-path')));
     final dest=File(p.join(result.directory.path,row['path'] as String));
     expect(await digestFile(dest),id);expect(await digestFile(src),id);
     expect(await File(dest.path+'.json').exists(),true);
     expect(jsonDecode(await File(p.join(result.directory.path,'export.json')).readAsString())['state'],'complete');
     final again=await exportMedia(cat,dir,cancelled:()=>true,progress:(_,__,___){});
     expect(again.cancelled,true);expect(again.copied,0);expect(again.directory.path,isNot(result.directory.path));
     expect(await digestFile(dest),id);
   }finally{await cat.db.close();await dir.delete(recursive:true);}
 });
}
