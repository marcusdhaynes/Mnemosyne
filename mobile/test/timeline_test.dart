import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/search_spec.dart';
import 'package:iris/timeline.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
  test('strict dates, GPS cells and event syntax',(){
    expect(validTimelineDate('2024-02-29'),true);
    expect(validTimelineDate('2023-02-29'),false);
    expect(validTimelineMonth('2024-13'),false);
    expect(validLocationCell('1799,3599'),true);
    expect(validLocationCell('1800,3599'),false);
    expect(validTimelineEvent('2024-06-10:unlocated'),true);
    expect(validTimelineEvent('2024-06-10:../x'),false);
  });
  test('date filters combine with search and existing syntax',(){
    final s=SearchSpec.parse('after:2024-06-01 before:2024-06-30 gps:true type:photo "family trip"');
    expect(s.filters,{'after':'2024-06-01','before':'2024-06-30','gps':'true','type':'photo'});
    expect(s.terms,['family trip']);
    expect(SearchSpec.parse('date:2023-02-29').filters,isEmpty);
  });
  test('catalog event groups, date range, GPS and fallback',()async{
    final dir=await Directory.systemTemp.createTemp('mnemosyne-timeline-');
    final cat=Catalog();await cat.open(directory:Directory(p.join(dir.path,'catalog')),factory:databaseFactoryFfi);
    Future<String> seed(String name,{String? captured,double? lat,double? lon})async{
      final id=await digestFile(await File(p.join(dir.path,name+'.jpg')).writeAsString(name));
      await cat.db.insert('photos',{'id':id,'name':name+'.jpg','bytes':name.length,'date':DateTime.utc(2023,11,14).millisecondsSinceEpoch,'extension':'.jpg'});
      if(captured!=null)await cat.db.insert('photo_metadata',{'photo':id,'captured':captured,'latitude':lat,'longitude':lon});
      return id;
    }
    try{
      final a=await seed('a',captured:'2024-06-10 09:00:00',lat:40.11,lon:-74.11);
      final b=await seed('b',captured:'2024-06-10 17:00:00',lat:40.12,lon:-74.12);
      final c=await seed('c',captured:'2024-06-11 23:59:59');
      await seed('fallback');
      final trash=await seed('trash',captured:'2024-06-10 09:00:00',lat:40.11,lon:-74.11);
      await cat.db.update('photos',{'trashed':1},where:'id=?',whereArgs:[trash]);
      final events=await cat.timelineGroups('event');
      expect(events,hasLength(3));
      final group=events.firstWhere((r)=>r['label']=='2024-06-10:1301,1058');
      expect(group['count'],2);
      expect((await cat.photos('event:'+group['label'].toString(),'',10)).map((r)=>r['id']).toSet(),{a,b});
      expect((await cat.photos('all','after:2024-06-10 before:2024-06-11',10)).map((r)=>r['id']).toSet(),{a,b,c});
      expect((await cat.photos('all','gps:true month:2024-06',10)).map((r)=>r['id']).toSet(),{a,b});
      expect((await cat.timelineGroups('month')).last['fallback_count'],1);
      expect((await cat.timelineGroups('event',limit:1,offset:1)).single['label'],events[1]['label']);
    }finally{await cat.db.close();await dir.delete(recursive:true);}
  });
}
