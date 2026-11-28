import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/duplicate_inventory.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
 TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
 test('links, verified paths, changed content and read-only copy accounting',()async{
   final dir=await Directory.systemTemp.createTemp('mnemosyne-dups-'),cat=Catalog();
   await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
   try{
     final a=await File(p.join(dir.path,'a.jpg')).writeAsString('original'),b=await File(p.join(dir.path,'b.jpg')).writeAsString('original');
     final id=await digestFile(a);
     await cat.ingest(a,name:'a.jpg',source:'gallery:1',modified:1,date:1);
     await cat.reference(a,name:'a.jpg',source:'file:a',modified:1,date:1);
     await cat.reference(b,name:'b.jpg',source:'file:b',modified:1,date:1);
     final inventory=DuplicateInventory(cat),row=(await inventory.page()).single;
     expect(row['links'],3);expect(row['refs'],2);
     var result=await inventory.verify(row,cancelled:()=>false,progress:(_){});
     expect(result.verified,3);expect(result.logicalRedundantBytes,16);expect(result.recommended!.managed,true);
     await b.writeAsString('modified');
     result=await inventory.verify(row,cancelled:()=>false,progress:(_){});
     expect(result.verified,2);expect(result.logicalRedundantBytes,8);expect(result.paths.last.status,'changed');
     expect(await digestFile(a),id);expect(await b.readAsString(),'modified');
     result=await inventory.verify(row,cancelled:()=>true,progress:(_){});
     expect(result.partial,true);expect(result.verified,0);
   }finally{await cat.db.close();await dir.delete(recursive:true);}
 });
 test('resolution hint is not inferred from size or missing dimensions',(){
   expect(higherResolutionSide({'width_a':100,'height_a':100,'width_b':200,'height_b':200}),'b');
   expect(higherResolutionSide({'width_a':100,'height_a':100,'bytes_b':900}),isNull);
 });
}
