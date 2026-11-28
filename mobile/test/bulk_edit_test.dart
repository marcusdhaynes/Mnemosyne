import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/bulk_edit.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
 TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
 late Directory dir;late Catalog cat;late File source;late String id,other;
 setUp(()async{
   dir=await Directory.systemTemp.createTemp('mnemosyne-bulk-');
   cat=Catalog();await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
   source=await File(p.join(dir.path,'a.jpg')).writeAsString('original');
   final b=await File(p.join(dir.path,'b.jpg')).writeAsString('other');
   await cat.ingest(source,name:'a.jpg',source:'a',modified:1,date:1);
   await cat.ingest(b,name:'b.jpg',source:'b',modified:1,date:1);
   id=await digestFile(source);other=await digestFile(b);
   await cat.db.insert('albums',{'id':'a','name':'Alpha'});await cat.db.insert('albums',{'id':'b','name':'Beta'});
 });
 tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
 test('add and remove virtual membership while keeping valid primary',()async{
   expect((await applyBulkEdit(cat,[id,other,id],'add-album',album:'a')).changed,2);
   await applyBulkEdit(cat,[id,other],'primary-album',album:'b');
   expect(await cat.members(id),containsAll(['a','b']));
   await applyBulkEdit(cat,[id],'remove-album',album:'b');
   final row=(await cat.db.query('photos',where:'id=?',whereArgs:[id])).single;
   expect(row['primary_album'],'a');expect(await cat.members(id),['a']);expect(await digestFile(source),id);
 });
 test('tags merge and remove case-insensitively without overwriting unrelated tags',()async{
   await cat.db.update('photos',{'tags':'Family, Trip'},where:'id=?',whereArgs:[id]);
   await applyBulkEdit(cat,[id],'add-tags',tags:'family, Beach, beach');
   expect((await cat.db.query('photos',where:'id=?',whereArgs:[id])).single['tags'],'Family, Trip, Beach');
   await applyBulkEdit(cat,[id],'remove-tags',tags:'TRIP');
   expect((await cat.db.query('photos',where:'id=?',whereArgs:[id])).single['tags'],'Family, Beach');
 });
 test('trash is reversible, ordinary edits skip trash, originals untouched',()async{
   await applyBulkEdit(cat,[id,other],'favorite');
   await applyBulkEdit(cat,[id],'trash');
   expect((await applyBulkEdit(cat,[id,other],'unfavorite')).skipped,1);
   expect(await cat.photos('trash','',10),hasLength(1));
   await applyBulkEdit(cat,[id],'restore');
   expect(await cat.photos('all','',10),hasLength(2));
   expect(await digestFile(source),id);
 });
 test('invalid album and oversized selection leave catalog unchanged',()async{
   await expectLater(applyBulkEdit(cat,[id,other],'add-album',album:'missing'),throwsStateError);
   expect(await cat.members(id),isEmpty);expect(await cat.members(other),isEmpty);
   await expectLater(applyBulkEdit(cat,List.generate(maxBulkSelection+1,(i)=>i.toRadixString(16).padLeft(64,'0')),'favorite'),throwsArgumentError);
 });
 test('missing records are reported and idempotent operations are unchanged',()async{
   final missing='f'*64;
   final r=await applyBulkEdit(cat,[id,missing],'favorite');expect(r.changed,1);expect(r.skipped,1);
   expect((await applyBulkEdit(cat,[id],'favorite')).unchanged,1);
 });
}
