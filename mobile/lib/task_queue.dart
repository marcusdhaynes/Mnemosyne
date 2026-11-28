import 'dart:convert';
import 'catalog.dart';

const taskKinds=<String,String>{
  'previews':'Missing previews','metadata':'Photo metadata','videos':'Video metadata',
  'rules':'Rule-based collections','visual':'Visual similarity','search':'Search index'
};
const taskStates=['queued','running','paused','interrupted','completed','failed'];
class LibraryTask {
  final String kind,state,cursor;
  final int done,skipped;
  const LibraryTask(this.kind,{this.state='queued',this.cursor='',this.done=0,this.skipped=0});
  factory LibraryTask.decode(String kind,String raw){
    final data=jsonDecode(raw);
    if(!taskKinds.containsKey(kind)||data is! Map<String,dynamic>||!taskStates.contains(data['state'])||data['cursor'] is! String||data['done'] is! int||data['skipped'] is! int||(data['done'] as int)<0||(data['skipped'] as int)<0)throw const FormatException('Invalid task checkpoint');
    final cursor=data['cursor'] as String;
    if(cursor.isNotEmpty&&!RegExp(r'^[0-9a-f]{64}$').hasMatch(cursor))throw const FormatException('Invalid task cursor');
    return LibraryTask(kind,state:data['state'] as String,cursor:cursor,done:data['done'] as int,skipped:data['skipped'] as int);
  }
  String encode()=>jsonEncode({'state':state,'cursor':cursor,'done':done,'skipped':skipped});
  LibraryTask withState(String value){
    if(!taskStates.contains(value))throw ArgumentError('Invalid task state');
    return LibraryTask(kind,state:value,cursor:cursor,done:done,skipped:skipped);
  }
  LibraryTask checkpoint(String id,bool success)=>LibraryTask(kind,state:state,cursor:id,done:done+(success?1:0),skipped:skipped+(success?0:1));
  LibraryTask indexed(int count)=>LibraryTask(kind,state:state,cursor:cursor,done:done+count,skipped:skipped);
}
class LibraryTaskQueue {
  final Catalog catalog;
  LibraryTaskQueue(this.catalog);
  String key(String kind){
    if(!taskKinds.containsKey(kind))throw ArgumentError('Unknown task');
    return 'task-v1:'+kind;
  }
  Future<LibraryTask?> read(String kind)async{
    final raw=await catalog.readSetting(key(kind));
    return raw==null?null:LibraryTask.decode(kind,raw);
  }
  Future<void> save(LibraryTask task)=>catalog.setting(key(task.kind),task.encode());
  Future<List<LibraryTask>> list()async{
    final tasks=<LibraryTask>[];
    for(final kind in taskKinds.keys){final task=await read(kind);if(task!=null)tasks.add(task);}
    return tasks;
  }
  Future<void> recover()async{
    for(final task in await list()){if(task.state=='running')await save(task.withState('interrupted'));}
  }
  Future<void> enqueue(String kind,{bool restart=false})async{
    final old=await read(kind);
    if(old?.state=='running')throw StateError('Task already running');
    if(old==null||restart||old.state=='completed'){await save(LibraryTask(kind));}
    else{await save(old.withState('queued'));}
  }
  Future<LibraryTask?> next()async{
    for(final task in await list()){if(task.state=='queued')return task;}
    return null;
  }
  Future<void> pause(String kind)async{
    final task=await read(kind);
    if(task!=null&&task.state!='completed'&&task.state!='running')await save(task.withState('paused'));
  }
}
