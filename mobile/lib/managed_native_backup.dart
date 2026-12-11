import 'managed_transport_config.dart';
export 'managed_transport_config.dart' show managedPrefix, managedIntent;
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';
import 'package:path/path.dart' as p;
import 'catalog.dart';

const managedNativePreview = false; // release gate; leave disabled
const managedImportDisclosure = 'Import Photos keeps originals on this device and backs up selected imports to private Mnemosyne storage.';
 const _chunk=4*1024*1024,_max=5*1024*1024*1024;
final _hex=RegExp(r'^[a-f0-9]{64}$'), _opaque=RegExp(r'^[a-f0-9-]{36}$');
typedef ManagedCall = Future<Map<String,dynamic>> Function(String route,Map<String,String> headers,Stream<List<int>>? bytes,int length);

Future<Map<String,dynamic>> managedHttp(String route,Map<String,String> headers,Stream<List<int>>? bytes,int length) async {
  if(managedR2Preview&&(!managedR2Configured||route!='upload'))throw const HttpException('Isolated R2 backup endpoint unavailable');
  final client=HttpClient()..connectionTimeout=const Duration(seconds:15);
  try{
    final req=await client.postUrl(Uri.https(managedR2Preview?managedR2Host:'backup.somniel.com','/mnemosyne-managed-backup/$route'));
    req.followRedirects=false;
    headers.forEach((key,value)=>req.headers.set(key,value));
    req.contentLength=length;
    if(bytes!=null)await req.addStream(bytes).timeout(const Duration(seconds:25));
    final res=await req.close().timeout(const Duration(seconds:25));
    if(res.statusCode!=200)throw const HttpException('Managed storage waiting');
    final body=<int>[];
    await for(final part in res.timeout(const Duration(seconds:15))){
      if(body.length+part.length>4096)throw const FormatException('Invalid receipt');
      body.addAll(part);
    }
    final result=jsonDecode(utf8.decode(body));
    if(result is! Map<String,dynamic>)throw const FormatException('Invalid receipt');
    return result;
  }finally{client.close(force:true);}
}
bool managedReceipt(Map<String,dynamic> r,String id,int size)=>r['sha256']==id&&r['bytes']==size&&r['verified']==true&&r['receipt'] is String&&_opaque.hasMatch(r['receipt']);
Future<String?> sendManagedFile(File file,String id,int size,String secret,{ManagedCall call=managedHttp,bool Function()? keepGoing}) async {
  if(!_hex.hasMatch(id)||!_hex.hasMatch(secret)||size<=0||size>(managedR2Preview?_chunk:_max)||!await file.exists()||await file.length()!=size)throw const FormatException('Invalid local original');
  final headers={'Authorization':'Bearer $secret','X-Mnemosyne-Asset':id,'X-Mnemosyne-Size':'$size'};
  if(keepGoing?.call()==false)return null;
  if(size<=_chunk){
    final r=await call('upload',{...headers,'Content-Type':'application/octet-stream'},file.openRead(),size);
    if(!managedReceipt(r,id,size))throw const FormatException('Invalid receipt');
    return r['receipt'] as String;
  }
  var r=await call('start',headers,null,0);
  for(var part=0;part<3;part++){
    if(managedReceipt(r,id,size))return r['receipt'] as String;
    if(keepGoing?.call()==false)return null;
    final offset=r['offset'];
    if(r['chunkBytes']!=_chunk||offset is! int||offset<0||offset>=size||offset%262144!=0)throw const FormatException('Invalid resume offset');
    final end=min(offset+_chunk,size);
    r=await call('chunk',{...headers,'Content-Type':'application/octet-stream','X-Mnemosyne-Chunk':(end-offset).toString(),'X-Mnemosyne-Offset':'$offset'},file.openRead(offset,end),end-offset);
    if(!managedReceipt(r,id,size)&&r['offset']!=end)throw const FormatException('Invalid acknowledged offset');
  }
  return managedReceipt(r,id,size)?r['receipt'] as String:null;
}

class ManagedNativeBackup {
  ManagedNativeBackup(this.catalog,this.allowed,this.status,{this.call=managedHttp});
  final Catalog catalog;
  final ManagedCall call;
  final bool Function() allowed;
  final void Function(String) status;
  Timer? _timer;
  bool _active=false,_closed=false,_pending=false;
  bool get _canRun=>!_closed&&allowed();
  void stop(){_closed=true;_timer?.cancel();}
  void kick(){if(_canRun){
    if(_active){_pending=true;return;}
    _timer?.cancel();_timer=Timer(Duration.zero,()=>unawaited(_run()));
  }}
  Future<String> _identity() async {
    final parent=await getApplicationSupportDirectory();
    await parent.create(recursive:true);
    final file=File(p.join(parent.path,managedKeyFilename));
    if(!await file.exists()){
      final random=Random.secure();
      final secret=List.generate(32,(_)=>random.nextInt(256).toRadixString(16).padLeft(2,'0')).join();
      final part=File(p.join(parent.path,'$managedKeyFilename.new'));
      await part.writeAsString(secret,flush:true);
      await part.rename(file.path);
    }
    final secret=await file.readAsString();
    if(!_hex.hasMatch(secret))throw const FormatException('Invalid local backup identity');
    return secret;
  }
  Future<void> _run() async {
    if(_active||!_canRun)return;
    _active=true;
    try{
      final rows=await catalog.db.query('settings',where:'key LIKE ?',whereArgs:['$managedPrefix%']);
      var waiting=0,verified=0,large=0;
      var attempted=false;
      for(final row in rows){
        if(!_canRun)break;
        final job=jsonDecode(row['value'] as String) as Map<String,dynamic>;
        if(job['state']=='verified'){verified++;continue;}
        if((job['size'] as int)>(managedR2Preview?_chunk:_max)){large++;continue;}
        waiting++;
        if(attempted||(job['nextAt'] as int)>DateTime.now().millisecondsSinceEpoch)continue;
        attempted=true;
        final id=job['id'] as String,size=job['size'] as int;
        var stage='installation identity';
        try{
          final identity=await _identity();
          stage='local catalog lookup';
          final photo=await catalog.db.query('photos',where:'id=?',whereArgs:[id],limit:1);
          if(photo.isEmpty)throw const FormatException('Local original unavailable');
          stage='original transport or receipt';
          final receipt=await sendManagedFile(File(catalog.original(photo.single)),id,size,identity,call:call,keepGoing:()=>_canRun);
          if(receipt!=null){job['state']='verified';job['receipt']=receipt;verified++;waiting--;}
          job['nextAt']=DateTime.now().millisecondsSinceEpoch;
        }catch(e){
          if(kDebugMode)debugPrint('Managed backup waiting at $stage (${e.runtimeType})');
          final tries=min(999,(job['attempts'] as int)+1);
          job['attempts']=tries;
          job['nextAt']=DateTime.now().millisecondsSinceEpoch+min(3600000,20000*(1<<min(tries,8)));
        }
        if(!_closed)await catalog.setting(row['key'] as String,jsonEncode(job));
      }
      if(_canRun)status('$verified verified, $waiting waiting, $large too large. Originals remain local.');
    }catch(_){if(_canRun)status('Managed backup waiting. Originals remain local.');}
    finally{
      _active=false;
      if(_canRun){
        final next=_pending?Duration.zero:const Duration(seconds:20);
        _pending=false;_timer?.cancel();_timer=Timer(next,()=>unawaited(_run()));
      }
    }
  }
}
