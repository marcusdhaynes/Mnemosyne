import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/metadata_override.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
  test('validated timestamps and GPS',(){
    expect(validCaptureOverride('2024-02-29 23:59:59'),true);
    expect(validCaptureOverride('2023-02-29 00:00:00'),false);
    expect(validCaptureOverride('2024-02-29 24:00:00'),false);
    expect(()=>const MetadataPatch(locationMode:'set',latitude:91,longitude:0).validate(),throwsArgumentError);
  });
  test('catalog overrides survive raw changes, search and reset',()async{
    final dir=await Directory.systemTemp.createTemp('mnemosyne-overrides-'),cat=Catalog();
    await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
    final original=await File(p.join(dir.path,'a.jpg')).writeAsString('original');
    final id=await digestFile(original);
    try{
      await cat.ingest(original,name:'a.jpg',source:'a',modified:1,date:1);
      await cat.db.rawInsert("INSERT OR REPLACE INTO photo_metadata(photo,captured,latitude,longitude) VALUES(?,?,?,?)",[id,'2024-06-10 09:00:00',40.1,-74.1]);
      await cat.fillSearchIndex();
      expect(await applyMetadataPatch(cat,[id],const MetadataPatch(dateMode:'set',captured:'2025-01-01 12:00:00',locationMode:'hide')),1);
      expect(await cat.photos('all','date:2025-01-01 gps:false',10),hasLength(1));
      expect(await cat.photos('all','2025',10),hasLength(1));
      expect(await cat.photos('all','2024',10),isEmpty);
      expect(await cat.photos('located','',10),isEmpty);
      expect((await cat.timelineGroups('day')).single['label'],'2025-01-01');
      await cat.db.update('photo_metadata',{'captured':'2024-06-11 08:00:00','latitude':41},where:'photo=?',whereArgs:[id]);
      expect((await cat.photos('all','',10)).single['captured'],'2025-01-01 12:00:00');
      expect(await applyMetadataPatch(cat,[id],const MetadataPatch(dateMode:'reset',locationMode:'reset')),1);
      expect((await cat.photos('located','',10)).single['captured'],'2024-06-11 08:00:00');
      expect((await cat.photos('all','',10)).single['latitude'],41);
      expect(await digestFile(original),id);
    }finally{await cat.db.close();await dir.delete(recursive:true);}
  });
}
