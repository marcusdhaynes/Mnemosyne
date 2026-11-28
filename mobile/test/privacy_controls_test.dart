import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/privacy_controls.dart';
import 'package:iris/content_labels.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
 TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
 test('privacy reset removes sensitive indexes without originals or ordinary organization',()async{
   final dir=await Directory.systemTemp.createTemp('mnemosyne-privacy-'),cat=Catalog();
   await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
   try{
     final src=await File(p.join(dir.path,'a.jpg')).writeAsString('original');
     await cat.ingest(src,name:'a.jpg',source:'fixture',modified:1,date:1);
     final id=await digestFile(src);
     await cat.db.insert('albums',{'id':'a','name':'Family'});
     await cat.edit(id,['a'],'a','ordinary-tag');
     await cat.db.insert('people',{'id':1,'name':'Private Person'});
     await cat.db.insert('faces',{'id':1,'photo':id,'person':1,'origin':'manual'});
     await cat.db.insert('face_embeddings',{'face':1,'model':'fixture','vector':'[1,0]'});
     await cat.storeOcr(id,'fixture','private secret text');
     await cat.storeContentLabels(id,modelSource,{'private label':0.9});
     await cat.storeContentLabels(id,rulesSource,{'landscape':1});
     await cat.saveSearch('Private query','private','all');
     await cat.setting('auto','1');await cat.setting('autoVolumes','1');
     await cat.setting('volume-trust:fixture','reference');
     await cat.setting('album-rule-auto-v1','1');
     await cat.fillSearchIndex();
     expect(await cat.photos('all','private secret text',10),hasLength(1));
     await clearPrivacyData(cat,const PrivacyOptions(people:true,ocr:true,modelLabels:true,savedSearches:true,automaticAccess:true));
     expect((await privacyCounts(cat)).values.every((n)=>n==0),true);
     expect(await cat.photos('all','private secret text',10),isEmpty);
     expect(await cat.photos('all','Private Person',10),isEmpty);
     expect(await cat.photos('all','landscape',10),hasLength(1));
     expect(await cat.members(id),['a']);expect(await cat.readSetting('auto'),'0');expect(await cat.readSetting('autoVolumes'),'0');
     expect(await cat.readSetting('album-rule-auto-v1'),'0');
     expect(await digestFile(src),id);expect(await cat.db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
   }finally{await cat.db.close();await dir.delete(recursive:true);}
 });
}
