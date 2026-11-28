import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/tracked_sources.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
  late Directory dir,folder,other;
  late Catalog cat;late TrackedSources sources;
  setUp(()async{
    dir=await Directory.systemTemp.createTemp('mnemosyne-sources-');
    folder=await Directory(p.join(dir.path,'drive')).create();
    other=await Directory(p.join(dir.path,'icloud')).create();
    cat=Catalog();await cat.open(directory:Directory(p.join(dir.path,'library')),factory:databaseFactoryFfi);
    sources=TrackedSources(cat);
  });
  tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
  Future<void> ingest(int id,int generation,File file,String relative)async{
    final key='tracked:'+id.toString()+':'+relative;
    await cat.ingest(file,name:p.basename(file.path),source:key,modified:1,date:1);
    await sources.seen(id,generation,relative,key);
  }
  test('cross-source duplicates share a catalog identity',()async{
    final a=await sources.register(folder,'drive','copy'),b=await sources.register(other,'icloud','copy');
    final file=await File(p.join(folder.path,'a.jpg')).writeAsString('same');
    final copy=await File(p.join(other.path,'b.jpg')).writeAsString('same');
    final g=await sources.begin(a);await ingest(a,g,file,'a.jpg');await sources.finish(a,g,'complete');
    final k=await sources.begin(b);await ingest(b,k,copy,'b.jpg');await sources.finish(b,k,'complete');
    expect(await cat.photos('all','',10),hasLength(1));
    expect(await cat.db.query('tracked_entries'),hasLength(2));
  });
  test('partial/offline scans retain seen files; complete scan marks absence without deleting',()async{
    final id=await sources.register(folder,'drive','copy'),a=await File(p.join(folder.path,'a.jpg')).writeAsString('a'),b=await File(p.join(folder.path,'b.jpg')).writeAsString('b');
    var g=await sources.begin(id);await ingest(id,g,a,'a.jpg');await ingest(id,g,b,'b.jpg');await sources.finish(id,g,'complete');
    for(final state in ['partial','offline','paused']){
      g=await sources.begin(id);await ingest(id,g,a,'a.jpg');await sources.finish(id,g,state);
      expect((await sources.list()).single['not_seen'],0);
    }
    g=await sources.begin(id);await ingest(id,g,a,'a.jpg');await sources.finish(id,g,'complete');
    expect((await sources.list()).single['not_seen'],1);expect(await cat.photos('all','',10),hasLength(2));
    g=await sources.begin(id);await ingest(id,g,a,'a.jpg');await ingest(id,g,b,'b.jpg');await sources.finish(id,g,'complete');
    expect((await sources.list()).single['not_seen'],0);
  });
  test('interrupted source recovers and disabled source cannot scan',()async{
    final id=await sources.register(folder,'folder','copy');await sources.begin(id);
    final root=cat.root;await cat.db.close();cat=Catalog();await cat.open(directory:root,factory:databaseFactoryFfi);sources=TrackedSources(cat);
    expect((await sources.list()).single['state'],'partial');
    await sources.disable(id);await expectLater(sources.begin(id),throwsStateError);
    await sources.enable(id);expect(await sources.begin(id),2);
  });
  test('schema 14 upgrade preserves existing media',()async{
    final file=await File(p.join(folder.path,'a.jpg')).writeAsString('original');
    await cat.ingest(file,name:'a.jpg',source:'fixture',modified:1,date:1);
    final root=cat.root;await cat.db.execute('DROP TABLE tracked_entries');await cat.db.execute('DROP TABLE tracked_sources');await cat.db.setVersion(14);
    await cat.db.close();cat=Catalog();await cat.open(directory:root,factory:databaseFactoryFfi);sources=TrackedSources(cat);
    expect(await cat.db.getVersion(),Catalog.schema);expect(await cat.photos('all','',10),hasLength(1));expect(await sources.list(),isEmpty);
  });
  test('relative paths reject traversal and absolute paths',(){
    expect(validRelativeSourcePath('DCIM/a.jpg'),true);expect(validRelativeSourcePath('../a.jpg'),false);expect(validRelativeSourcePath('/a.jpg'),false);expect(validRelativeSourcePath('C:/a.jpg'),false);
  });
}
