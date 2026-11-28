import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/album_rules.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
  late Directory dir;late Catalog cat;
  setUp(()async{
    dir=await Directory.systemTemp.createTemp('mnemosyne-rules-');
    cat=Catalog();await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
    await cat.db.insert('albums',{'id':'a','name':'Family'});await cat.db.insert('albums',{'id':'b','name':'Trip'});
  });
  tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
  Future<String> ingest(String name,String value,String source)async{
    final f=await File(p.join(dir.path,name)).writeAsString(value);
    await cat.ingest(f,name:name,source:source,modified:1,date:1);return digestFile(f);
  }
  test('rule preview is additive, preserves primary and excludes later arrivals',()async{
    final a=await ingest('Trip.jpg','a','DCIM/a');
    await cat.edit(a,['a'],'a','');
    final rule=AlbumRule('b',type:'photo',nameContains:'trip',sourceContains:'dcim');
    final preview=await previewAlbumRule(cat.db,rule);expect(preview.rows,hasLength(1));
    final b=await ingest('Trip2.jpg','b','DCIM/b');
    expect(await applyAlbumRule(cat.db,rule,preview),1);expect(await cat.members(a),containsAll(['a','b']));expect(await cat.members(b),isEmpty);
    expect((await cat.db.query('photos',where:'id=?',whereArgs:[a])).single['primary_album'],'a');
    expect(await applyAlbumRule(cat.db,rule,preview),0);
  });
  test('automatic rules are opt-in, new identities only, overlapping albums',()async{
    final rule=AlbumRule('a',nameContains:'trip');
    await saveAlbumRule(cat.db,rule);await saveAlbumRule(cat.db,AlbumRule('b',type:'photo'));
    final old=await ingest('Trip.jpg','old','DCIM/old');expect(await cat.members(old),isEmpty);
    await setAlbumRulesAutomatic(cat.db,true);
    final fresh=await ingest('Trip2.jpg','fresh','DCIM/new');expect(await cat.members(fresh),containsAll(['a','b']));
    await cat.edit(fresh,['b'],'b','');
    await ingest('Trip2.jpg','fresh','DCIM/duplicate');expect(await cat.members(fresh),['b']);
    await deleteAlbumRule(cat.db,'b');expect(await cat.members(fresh),['b']);
  });
  test('stale or trashed preview rows are skipped',()async{
    final a=await ingest('a.jpg','a','DCIM/a');
    final rule=AlbumRule('a',type:'photo'),preview=await previewAlbumRule(cat.db,rule);
    await cat.flag(a,'trashed',true);expect(await applyAlbumRule(cat.db,rule,preview),0);
    expect(await cat.members(a),isEmpty);
  });
  test('invalid and oversized rules rejected',()async{
    expect(()=>const AlbumRule('a').validate(),throwsArgumentError);
    await expectLater(saveAlbumRule(cat.db,const AlbumRule('missing',type:'photo')),throwsStateError);
    final tooMany=RulePreview(List.generate(maxRuleMatches+1,(i)=><String,Object?>{'id':i.toString()}));
    await expectLater(applyAlbumRule(cat.db,const AlbumRule('a',type:'photo'),tooMany),throwsArgumentError);
  });
}
