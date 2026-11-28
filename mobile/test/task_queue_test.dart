import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/catalog.dart';
import 'package:iris/task_queue.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
void main(){
  TestWidgetsFlutterBinding.ensureInitialized();sqfliteFfiInit();
  late Directory dir;late Catalog cat;late LibraryTaskQueue queue;
  setUp(()async{dir=await Directory.systemTemp.createTemp('mnemosyne-tasks-');cat=Catalog();await cat.open(directory:dir,factory:databaseFactoryFfi);queue=LibraryTaskQueue(cat);});
  tearDown(()async{await cat.db.close();await dir.delete(recursive:true);});
  test('queue priority, deduplication and pause',()async{
    await queue.enqueue('search');await queue.enqueue('previews');await queue.enqueue('previews');
    expect(await queue.list(),hasLength(2));expect((await queue.next())!.kind,'previews');
    await queue.pause('previews');expect((await queue.next())!.kind,'search');
    await queue.enqueue('previews');expect((await queue.next())!.kind,'previews');
  });
  test('running checkpoint persists, recovers interrupted and resumes',()async{
    await queue.enqueue('metadata');final task=(await queue.next())!.withState('running').checkpoint('a'*64,true).checkpoint('b'*64,false);await queue.save(task);
    await cat.db.close();cat=Catalog();await cat.open(directory:dir,factory:databaseFactoryFfi);queue=LibraryTaskQueue(cat);await queue.recover();
    final restored=(await queue.read('metadata'))!;expect(restored.state,'interrupted');expect(restored.cursor,'b'*64);expect(restored.done,1);expect(restored.skipped,1);expect(await queue.next(),isNull);
    await queue.enqueue('metadata');expect((await queue.next())!.cursor,'b'*64);
    await queue.enqueue('metadata',restart:true);expect((await queue.next())!.cursor,'');
  });
  test('completed work restarts, sensitive tasks are not accepted',()async{
    await queue.save(const LibraryTask('visual',state:'completed',done:3));await queue.enqueue('visual');expect((await queue.next())!.done,0);
    expect(()=>queue.key('ocr'),throwsArgumentError);expect(()=>queue.key('faces'),throwsArgumentError);
  });
  test('rejects corrupt checkpoint',(){expect(()=>LibraryTask.decode('metadata','{"state":"queued","cursor":"../x","done":0,"skipped":0}'),throwsFormatException);});
}
