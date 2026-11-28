import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:iris/album_rules.dart';
import 'package:iris/bulk_edit.dart';
import 'package:iris/catalog.dart';
import 'package:iris/encrypted_backup.dart';
import 'package:iris/library_backup.dart';
import 'package:iris/media_export.dart';
import 'package:iris/metadata_override.dart';
import 'package:iris/privacy_controls.dart';
import 'package:iris/search_spec.dart';
import 'package:iris/tracked_sources.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
 TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
 test('native_catalog_acceptance: import, dedup, organization, export, encrypted restore, privacy',()async{
   final home=await Directory.systemTemp.createTemp('mnemosyne-acceptance-');
   final catalog=Catalog();Catalog? restored;
   await catalog.open(directory:Directory(p.join(home.path,'Iris')),factory:databaseFactoryFfi);
   try{
     final source=await Directory(p.join(home.path,'camera')).create();
     final output=await Directory(p.join(home.path,'output')).create();
     final picture=im.Image(width:64,height:48);
     im.fill(picture,color:im.ColorRgb8(25,130,220));
     final bytes=im.encodePng(picture);
     final original=await File(p.join(source.path,'Trip.png')).writeAsBytes(bytes);
     final duplicate=await File(p.join(source.path,'Trip-copy.png')).writeAsBytes(bytes);
     final id=await digestFile(original);
     await catalog.db.insert('albums',{'id':'trip','name':'Trip'});
     await catalog.db.insert('albums',{'id':'family','name':'Family'});
     await saveAlbumRule(catalog.db,const AlbumRule('trip',nameContains:'Trip'));
     await setAlbumRulesAutomatic(catalog.db,true);
     final tracked=TrackedSources(catalog),sourceId=await tracked.register(source,'folder','copy'),generation=await tracked.begin(sourceId);
     const date=1700000000000;
     final key='tracked:$sourceId:Trip.png';
     expect(await catalog.ingest(original,name:'Trip.png',source:key,modified:1,date:date),true);
     await tracked.seen(sourceId,generation,'Trip.png',key);
     final copyKey='tracked:$sourceId:Trip-copy.png';
     await catalog.ingest(duplicate,name:'Trip-copy.png',source:copyKey,modified:1,date:date);
     await tracked.seen(sourceId,generation,'Trip-copy.png',copyKey);
     await tracked.finish(sourceId,generation,'complete');
     expect((await tracked.list()).single['seen'],2);
     expect(await catalog.photos('all','',10),hasLength(1));
     expect(await catalog.members(id),['trip']);
     expect(await File(catalog.thumb(id)).exists(),true);
     expect((await applyBulkEdit(catalog,[id],'add-album',album:'family')).changed,1);
     expect((await applyBulkEdit(catalog,[id],'add-tags',tags:'vacation')).changed,1);
     await applyBulkEdit(catalog,[id],'favorite');
     await applyMetadataPatch(catalog,[id],const MetadataPatch(dateMode:'set',captured:'2025-05-15 10:00:00',locationMode:'set',latitude:35.1,longitude:139.1));
     await catalog.storeOcr(id,'fixture','private invoice text');
     await catalog.saveSearch('Vacation search','vacation','all');
     expect(await catalog.photos('album:family','vacation date:2025-05-15 gps:true favorite:true',10),hasLength(1));
     expect((await catalog.timelineGroups('day')).single['label'],'2025-05-15');
     await applyBulkEdit(catalog,[id],'trash');
     expect(await catalog.photos('all','',10),isEmpty);
     await applyBulkEdit(catalog,[id],'restore');
     final exported=await exportMedia(catalog,output,cancelled:()=>false,progress:(_,__,___){});
     expect(exported.copied,1);expect(exported.failed,0);
     final manifest=jsonDecode((await File(p.join(exported.directory.path,'manifest.jsonl')).readAsLines()).single) as Map<String,dynamic>;
     expect(manifest['albums'],hasLength(2));expect(manifest['capture_date'],'2025-05-15 10:00:00');
     expect(manifest.containsKey('latitude'),false);
     expect(await digestFile(File(p.join(exported.directory.path,manifest['path'] as String))),id);
     await catalog.setting('auto','1');await catalog.setting('volume-trust:fixture','copy');
     final snapshot=await createLibraryBackup(catalog,output,cancelled:()=>false,progress:(_,__){},factory:databaseFactoryFfi);
     expect(snapshot.originals,1);expect(snapshot.missing,0);
     final archive=File(p.join(output.path,'acceptance.mnbak'));
     const password='acceptance fixture password';
     await encryptBackupFolder(snapshot.directory,archive,password,cancelled:()=>false);
     final extracted=Directory(p.join(home.path,'authenticated'));
     await decryptBackupFile(archive,extracted,password,cancelled:()=>false);
     final recovered=await restoreLibraryBackup(extracted,home,cancelled:()=>false,progress:(_,__){},factory:databaseFactoryFfi);
     final recoveredCatalog=Catalog();restored=recoveredCatalog;
     await recoveredCatalog.open(directory:recovered.directory,factory:databaseFactoryFfi);
     final row=(await recoveredCatalog.photos('all','vacation date:2025-05-15',10)).single;
     expect(row['id'],id);expect(row['favorite'],1);
     expect(await recoveredCatalog.members(id),unorderedEquals(['trip','family']));
     expect(await digestFile((await recoveredCatalog.resolveOriginal(row))!),id);
     expect(await recoveredCatalog.readSetting('auto'),isNull);
     expect(await recoveredCatalog.readSetting('volume-trust:fixture'),isNull);
     expect(await albumRulesAutomatic(recoveredCatalog.db),false);
     expect((await TrackedSources(recoveredCatalog).list()).single['state'],'disabled');
     expect(await recoveredCatalog.photos('all','private invoice text',10),hasLength(1));
     await clearPrivacyData(recoveredCatalog,const PrivacyOptions(ocr:true,savedSearches:true));
     expect(await recoveredCatalog.photos('all','private invoice text',10),isEmpty);
     expect(await recoveredCatalog.savedSearches(),isEmpty);
     expect(await recoveredCatalog.photos('all','vacation',10),hasLength(1));
     expect(await catalog.photos('all','private invoice text',10),hasLength(1));
     expect(await digestFile(original),id);expect(await digestFile(duplicate),id);
     expect(await recoveredCatalog.db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
   }finally{await restored?.db.close();await catalog.db.close();await home.delete(recursive:true);}
 },timeout:const Timeout(Duration(minutes:8)));
 test('large_catalog_acceptance: 10000 records, stable pages, indexed and exact query parity',()async{
   final home=await Directory.systemTemp.createTemp('mnemosyne-large-acceptance-'),catalog=Catalog();
   await catalog.open(directory:home,factory:databaseFactoryFfi);
   try{
     const count=10000;
     // This is a catalog/query scale test, not 10,000 image decode or import operations.
     await catalog.db.transaction((t)async{
       for(var start=0;start<count;start+=500){
         final batch=t.batch();
         for(var i=start;i<start+500;i++){
           batch.insert('photos',{'id':i.toRadixString(16).padLeft(64,'0'),'name':i%100==0?'needle-$i.png':'photo-$i.png','bytes':128,'date':1700000000000+(i%4)*86400000,'extension':'.png','favorite':i%100==0?1:0});
         }
         await batch.commit(noResult:true);
       }
     });
     if(catalog.searchAccelerated){
       var indexed=0;
       while(true){final n=await catalog.fillSearchIndex(batch:256);if(n==0)break;indexed+=n;expect(indexed,lessThanOrEqualTo(count));}
       expect(indexed,count);
     }
     final seen=<String>{};SearchCursor? cursor;
     var pages=0;
     final watch=Stopwatch()..start();
     while(true){
       final rows=await catalog.photos('all','',120,before:cursor);
       if(rows.isEmpty)break;
       for(final row in rows){expect(seen.add(row['id'] as String),true);}
       final last=rows.last;cursor=SearchCursor(last['search_time'] as String,last['id'] as String);pages++;
     }
     watch.stop();
     expect(seen.length,count);expect(pages,84);
     final matches=await catalog.photos('all','needle favorite:true',120);
     expect(matches,hasLength(100));
     final expected={for(var i=0;i<count;i+=100)i.toRadixString(16).padLeft(64,'0')};
     expect(matches.map((r)=>r['id']).toSet(),expected);
     // Two-character exact term avoids the optional trigram accelerator.
     expect((await catalog.photos('all','ne favorite:true',120)).map((r)=>r['id']).toSet(),expected);
     print('CATALOG_ACCEPTANCE rows=$count pages=$pages traversal_ms='+watch.elapsedMilliseconds.toString()+' fts='+catalog.searchAccelerated.toString());
   }finally{await catalog.db.close();await home.delete(recursive:true);}
 },timeout:const Timeout(Duration(minutes:8)));
}
