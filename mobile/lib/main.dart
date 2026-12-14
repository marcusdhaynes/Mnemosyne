import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:file_picker/file_picker.dart';
import 'package:path/path.dart' as p;
import 'package:photo_manager/photo_manager.dart';
import 'package:url_launcher/url_launcher.dart';
import 'owner_drive.dart';
import 'catalog.dart';
import 'face_detection.dart';
import 'face_embedding.dart';
import 'content_labels.dart';
import 'video_metadata.dart';
import 'video_preview.dart';
import 'ocr_engine.dart';
import 'ocr_text.dart';
import 'search_spec.dart';
import 'library_backup.dart';
import 'library_location.dart';
import 'task_queue.dart';
import 'tracked_sources.dart';
import 'timeline.dart';
import 'bulk_edit.dart';
import 'album_rules.dart';
import 'duplicate_inventory.dart';
import 'metadata_override.dart';
import 'media_export.dart';
import 'privacy_controls.dart';
import 'encrypted_backup.dart';
import 'library_lock.dart';
import 'private_stage.dart';
import 'volumes.dart';
import 'scan_walk.dart';
import 'native_cache.dart';
import 'somniel_login.dart';
import 'app_update.dart';
const buildCommit=String.fromEnvironment('BUILD_SHA',defaultValue:'local-development');
const buildChannel=String.fromEnvironment('BUILD_CHANNEL',defaultValue:'development');
void main(){WidgetsFlutterBinding.ensureInitialized();SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(statusBarColor:Colors.transparent,statusBarIconBrightness:Brightness.light,systemNavigationBarColor:Colors.transparent,systemNavigationBarIconBrightness:Brightness.light));final cache=PaintingBinding.instance.imageCache;cache.maximumSize=200;cache.maximumSizeBytes=64*1024*1024;runApp(const IrisApp());}
final libraryLocked=ValueNotifier<bool>(false);
LibraryLockVerifier? activeLockVerifier;
bool invalidLockRecord=false;
class IrisApp extends StatelessWidget{
 const IrisApp({super.key});
 @override Widget build(BuildContext context)=>MaterialApp(title:'Mnemosyne',debugShowCheckedModeBanner:false,theme:ThemeData(colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xffb9a4ff),brightness:Brightness.dark),useMaterial3:true),home:const Library(),builder:(context,child)=>ValueListenableBuilder<bool>(valueListenable:libraryLocked,builder:(context,locked,_)=>
   Stack(fit:StackFit.expand,children:[
     Offstage(offstage:locked,child:ExcludeFocus(excluding:locked,child:ExcludeSemantics(excluding:locked,child:child??const SizedBox.shrink()))),
     if(locked)Navigator(onGenerateRoute:(_)=>MaterialPageRoute<void>(builder:(_)=>const LibraryUnlockScreen()))
   ])));
}
class LibraryUnlockScreen extends StatefulWidget{
 const LibraryUnlockScreen({super.key});
 @override State<LibraryUnlockScreen> createState()=>_LibraryUnlockScreenState();
}
class _LibraryUnlockScreenState extends State<LibraryUnlockScreen>{
 final password=TextEditingController();
 bool checking=false;String error='';
 @override void dispose(){password.dispose();super.dispose();}
 Future<void> unlock()async{
   if(checking||invalidLockRecord||activeLockVerifier==null)return;
   setState((){checking=true;error='';});
   var ok=false;
   try{ok=await activeLockVerifier!.matches(password.text);}catch(_){}
   if(!mounted)return;
   password.clear();
   if(ok&&WidgetsBinding.instance.lifecycleState==AppLifecycleState.resumed){libraryLocked.value=false;return;}
   if(ok){setState((){checking=false;error='Return to the foreground and unlock again';});return;}
   await Future<void>.delayed(const Duration(seconds:2));
   if(mounted)setState((){checking=false;error='Password incorrect or unavailable';});
 }
 @override Widget build(BuildContext context)=>Material(color:Theme.of(context).colorScheme.surface,child:SafeArea(child:Center(child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:420),child:Padding(padding:const EdgeInsets.all(24),child:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
   const Icon(Icons.lock_outline,size:64),const SizedBox(height:16),Text('Mnemosyne locked',style:Theme.of(context).textTheme.headlineSmall),
   const Text('Library viewing protection. Files on disk are not encrypted.'),
   if(invalidLockRecord)const Text('Lock record is invalid. Restore a trusted backup or contact support.'),
   if(!invalidLockRecord)...[const SizedBox(height:16),TextField(controller:password,obscureText:true,autocorrect:false,enableSuggestions:false,enabled:!checking,decoration:InputDecoration(labelText:'Library password',errorText:error.isEmpty?null:error),onSubmitted:(_)=>unlock()),const SizedBox(height:12),FilledButton(onPressed:checking?null:unlock,child:Text(checking?'Checking…':'Unlock'))]
 ])))))));
}

class Library extends StatefulWidget{const Library({super.key});@override State<Library> createState()=>_LibraryState();}
class _LibraryState extends State<Library> with WidgetsBindingObserver{
 late final driveBackup=MobileDriveBackup(cat);
 late final somniel=SomnielLoginService(read:cat.readSetting,write:cat.setting,delete:cat.deleteSetting);
 SomnielProfile? somnielProfile;bool somnielBusy=false;
 AppUpdate? pendingUpdate;bool updateDismissed=false;bool updateBusy=false;
 final cat=Catalog(),search=TextEditingController();final bulkSelected=<String>{};bool selecting=false,bulkApplying=false;List<Map<String,Object?>> photos=[],albums=[];String view='all',status='Opening library…';bool ready=false,busy=false,cancel=false,auto=false,again=false;int limit=120,revision=0,scanErrors=0;Timer? debounce,volumeTimer,searchTimer,taskTimer;late final taskQueue=LibraryTaskQueue(cat);bool taskEnabled=false,taskForeground=true;SearchCursor? pageCursor;final previousPages=<SearchCursor?>[];bool hasNext=false,loadingPage=false;bool autoVolumes=false,checkingVolumes=false,referenceFolders=true;Map<String,MountedVolume> volumes={};Set<String> seenVolumeIds={};bool get driveSupported=>Platform.isAndroid||Platform.isIOS;bool get desktop=>Platform.isWindows||Platform.isLinux||Platform.isMacOS;bool get mobile=>Platform.isAndroid||Platform.isIOS||Platform.isMacOS;
 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);libraryLocked.addListener(onLockChanged);HardwareKeyboard.instance.addHandler(handleLibraryShortcut);init();}
 Future<void> init()async{try{await cat.open();final rawLock=await cat.readSetting(libraryLockKey);if(rawLock!=null){try{activeLockVerifier=LibraryLockVerifier.decode(rawLock);}catch(_){invalidLockRecord=true;}libraryLocked.value=true;}await taskQueue.recover();taskTimer=Timer.periodic(const Duration(seconds:2),(_)=>unawaited(runTaskSlice()));auto=await cat.readSetting('auto')=='1';autoVolumes=await cat.readSetting('autoVolumes')=='1';referenceFolders=await cat.readSetting('referenceFolders')!='0';if(autoVolumes&&desktop)await startVolumes();if(!mounted)return;setState(()=>ready=true);await refresh();message(cat.recoveryWarnings==0?'Library ready':'Library ready · ${cat.recoveryWarnings} recovery warnings; staged data retained');unawaited(initSomnielLogin());if(Platform.isAndroid)unawaited(checkAppUpdate());if(auto&&mobile&&!libraryLocked.value){await observe();await scanLibrary(prompt:false);}if(driveSupported)unawaited(syncDrive(onlyIfEnabled:true));}catch(e){message('Cannot open library: $e');}}
 Future<void> observe()async{if(!mobile)return;PhotoManager.removeChangeCallback(changed);PhotoManager.addChangeCallback(changed);await PhotoManager.startChangeNotify();}
 void changed(MethodCall call){if(!auto||libraryLocked.value)return;debounce?.cancel();debounce=Timer(const Duration(seconds:2),()=>scanLibrary(prompt:false));}
 @override void didChangeAppLifecycleState(AppLifecycleState state){taskForeground=state==AppLifecycleState.resumed;if((state==AppLifecycleState.hidden||state==AppLifecycleState.paused)&&activeLockVerifier!=null)lockLibrary();if(!taskForeground&&driveSupported)driveBackup.interrupt();if(taskForeground&&ready&&!libraryLocked.value){if(auto&&mobile)scanLibrary(prompt:false);if(driveSupported)unawaited(syncDrive(onlyIfEnabled:true));}}
 @override void dispose(){if(driveSupported)driveBackup.interrupt();WidgetsBinding.instance.removeObserver(this);libraryLocked.removeListener(onLockChanged);HardwareKeyboard.instance.removeHandler(handleLibraryShortcut);debounce?.cancel();volumeTimer?.cancel();searchTimer?.cancel();taskTimer?.cancel();if(mobile){PhotoManager.removeChangeCallback(changed);PhotoManager.stopChangeNotify();}search.dispose();super.dispose();}
 Future<void> startVolumes()async{
   volumeTimer?.cancel();seenVolumeIds.clear();
   volumeTimer=Timer.periodic(const Duration(seconds:2),(_)=>unawaited(pollVolumes()));
   unawaited(pollVolumes());
 }
 Future<void> pollVolumes()async{
   if(checkingVolumes||!mounted||!ready||!autoVolumes||libraryLocked.value)return;
   checkingVolumes=true;
   try{
     final current=await discoverVolumes();
     if(!mounted||!autoVolumes||libraryLocked.value)return;
     final ids=current.values.map((v)=>v.identity).whereType<String>().toSet();
     final previous=seenVolumeIds;
     volumes=current;
     for(final v in current.values){
       final id=v.identity;
       if(id==null||previous.contains(id))continue;
       final mode=await cat.volumeTrust(id);
       if(mode!=null&&autoVolumes&&!libraryLocked.value)await cat.queueVolume(id,v.path,mode);
     }
     seenVolumeIds=ids;
     if(!busy&&autoVolumes&&mounted&&!libraryLocked.value){
       for(final job in await cat.queuedVolumes()){
         final id=job['volume_id'] as String;
         final matching=current.values.where((v)=>v.identity==id).toList();
         if(matching.length!=1)continue;
         final mode=await cat.volumeTrust(id);
         if(mode==null||mode!=job['mode'])continue;
         if(!busy&&mounted&&autoVolumes&&!libraryLocked.value)unawaited(importDirectory(matching.single.path,resumeJob:job['id'] as int,previousMode:mode,expectedVolume:id));
         break;
       }
     }
   }catch(e){debugPrint('Volume detection failed: $e');}finally{checkingVolumes=false;}
 }
 Future<void> toggleVolumes(bool value)async{
   await cat.setting('autoVolumes',value?'1':'0');
   if(!mounted)return;
   setState(()=>autoVolumes=value);
   if(value){await startVolumes();message('Watching for approved drives. Use Connected drives to authorize a device.');}
   else{volumeTimer?.cancel();seenVolumeIds.clear();volumes={};}
 }
 Future<void> showTrustedVolumes()async{
   final trusted=await cat.trustedVolumes();if(!mounted)return;
   final selected=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Authorized drives'),
     content:SizedBox(width:480,height:320,child:trusted.isEmpty?const Text('No remembered drive permissions.'):ListView(children:[
       for(final t in trusted)ListTile(title:Text((t['key'] as String).substring('volume-trust:'.length)),subtitle:Text(t['value'] as String),trailing:const Icon(Icons.remove_circle_outline),onTap:()=>Navigator.pop(ctx,(t['key'] as String).substring('volume-trust:'.length)))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   if(selected==null||!mounted||busy)return;
   final confirm=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Forget this drive?'),content:const Text('Future automatic scanning and queued retries will be disabled. Indexed photos and originals will not be deleted.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Forget'))]));
   if(confirm==true&&mounted&&!busy){await cat.setVolumeTrust(selected,null);message('Drive authorization removed.');}
 }
 Future<void> showVolumes()async{
   final found=await discoverVolumes();if(!mounted)return;
   final selected=await showDialog<MountedVolume>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Connected drives'),
     content:SizedBox(width:480,height:320,child:found.isEmpty?const Text('No supported mounted drives detected. You can still select a folder manually.'):ListView(children:[
       for(final v in found.values)ListTile(title:Text(v.path),subtitle:Text(v.identity==null?'Unidentified or ambiguous · manual scan only':'Identified volume · select to manage permission'),onTap:()=>Navigator.pop(ctx,v))
     ])),
     actions:[TextButton(onPressed:(){Navigator.pop(ctx);unawaited(showTrustedVolumes());},child:const Text('Authorized drives')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   if(selected==null||!mounted||busy)return;
   final id=selected.identity;
   final trust=id==null?null:await cat.volumeTrust(id);
   if(!mounted||busy)return;
   final mode=referenceFolders?'reference':'copy';
   final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
     title:Text(selected.path),content:Text('Scan photos using $mode mode. '+(id==null?'This volume has no reliable unique identity. It cannot be remembered.':trust==null?'Allow future automatic scans of this volume?':'Previously authorized for $trust mode.')),
     actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),if(trust!=null)TextButton(onPressed:()=>Navigator.pop(ctx,'forget'),child:const Text('Forget')),TextButton(onPressed:()=>Navigator.pop(ctx,'once'),child:const Text('Scan once')),if(id!=null)FilledButton(onPressed:()=>Navigator.pop(ctx,'always'),child:const Text('Always allow'))]));
   if(action==null||!mounted||busy)return;
   if(action=='forget'&&id!=null){await cat.setVolumeTrust(id,null);message('Drive authorization removed.');return;}
   final current=await discoverVolumes();if(!mounted||busy)return;
   if(!current.containsKey(selected.path)||current[selected.path]!.identity!=id){message('Drive changed or disconnected. Select it again.');return;}
   if(action=='always'&&id!=null){
     await cat.setVolumeTrust(id,mode);
     final job=await cat.queueVolume(id,selected.path,mode);
     if(job!=null&&mounted&&!busy)await importDirectory(selected.path,resumeJob:job,previousMode:mode,expectedVolume:id);
     else message('Drive authorized. Check Scan history for a paused job.');
   }else if(action=='once'){await importDirectory(selected.path,previousMode:mode,expectedVolume:id,requireTrust:false);}
 }

 Future<void> initSomnielLogin()async{
   try{
     final cached=await somniel.cachedProfile();
     if(mounted&&cached!=null)setState(()=>somnielProfile=cached);
     SomnielDeepLinks.listen((uri)=>unawaited(handleSomnielReturn(uri)));
     final initial=await SomnielDeepLinks.initialLink();
     if(initial!=null)await handleSomnielReturn(initial);
   }catch(_){}
 }
 Future<void> handleSomnielReturn(Uri uri)async{
   if(somnielBusy)return;
   somnielBusy=true;
   try{
     final profile=await somniel.completeSignIn(uri);
     if(!mounted)return;
     setState(()=>somnielProfile=profile);
     message('Signed in to Somniel as '+profile.label);
   }catch(e){
     message(e is FormatException?e.message:'Somniel sign-in failed. Try again.');
   }finally{somnielBusy=false;}
 }
 
 Future<void> checkAppUpdate()async{final update=await checkForUpdate();if(mounted&&update!=null)setState(()=>pendingUpdate=update);}
 Future<void> applyAppUpdate()async{
   final update=pendingUpdate;if(update==null||updateBusy)return;
   setState(()=>updateBusy=true);
   final result=await installUpdate(update);
   if(mounted){setState(()=>updateBusy=false);message(result);}
 }
 Future<void> showUpdates()async{
   await checkAppUpdate();if(!mounted)return;
   final update=pendingUpdate;
   await showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Updates'),
     content:Text(update==null?'Mnemosyne v$mnemosyneVersion+$mnemosyneBuild is up to date.':'Update available · ${update.label}+${update.build}${update.prerelease?' (beta)':''}. It installs silently where Android permits; your library is preserved.'),
     actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),
       if(update!=null)FilledButton(onPressed:updateBusy?null:(){Navigator.pop(ctx);applyAppUpdate();},child:const Text('Update now'))]));
 }
 Widget updateRibbonWidget(){
   final update=pendingUpdate;
   if(update==null||updateDismissed||libraryLocked.value)return const SizedBox.shrink();
   return Positioned(top:MediaQuery.of(context).padding.top+8,left:0,right:0,child:Center(child:Material(color:Colors.black54,borderRadius:BorderRadius.circular(999),
     child:InkWell(borderRadius:BorderRadius.circular(999),onTap:updateBusy?null:applyAppUpdate,
       child:Padding(padding:const EdgeInsets.only(left:12,right:4,top:3,bottom:3),child:Row(mainAxisSize:MainAxisSize.min,children:[
         Text(updateBusy?'Updating…':'Update available · ${update.label}',style:const TextStyle(fontSize:12)),
         IconButton(tooltip:'Dismiss this update',iconSize:14,visualDensity:VisualDensity.compact,
           icon:const Icon(Icons.close),onPressed:()=>setState(()=>updateDismissed=true))]))))));
 }
 Future<void> showSomnielLogin()async{
   if(!mounted||libraryLocked.value)return;
   final profile=somnielProfile;
   if(profile==null){
     final go=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Somniel Login'),
       content:const Text('Sign in with your Somniel account in your browser (Google or Telegram). Your library stays on this device and works signed out.'),
       actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Sign in'))]));
     if(go!=true||!mounted)return;
     var launched=false;
     try{launched=await somniel.launchSignIn();}catch(_){}
     if(mounted)message(launched?'Finish signing in in your browser, then return to Mnemosyne.':'Could not open the browser for Somniel sign-in.');
     return;
   }
   final signOut=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Somniel Login'),
     content:Text('Signed in as '+profile.label+(profile.email!=null&&profile.username!=null?'\n'+profile.email!:'')),
     actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Close')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Sign out'))]));
   if(signOut!=true||!mounted)return;
   await somniel.signOut();
   if(!mounted)return;
   setState(()=>somnielProfile=null);
   message('Signed out of Somniel. Your library is unchanged.');
 }
 void message(String text){if(mounted)setState(()=>status=text);}
 Future<void> refresh()async{
   final r=++revision,currentView=view,query=search.text,cursor=pageCursor;
   if(!mounted)return;
   setState(()=>loadingPage=true);
   try{
     final a=await cat.albums(),b=await cat.photos(currentView,query,limit+1,before:cursor);
     if(mounted&&r==revision)setState((){albums=a;hasNext=b.length>limit;photos=b.take(limit).toList();loadingPage=false;});
   }catch(e){if(mounted&&r==revision){setState(()=>loadingPage=false);message('Search unavailable: '+e.runtimeType.toString());}}
 }
 void resetPages(){pageCursor=null;previousPages.clear();hasNext=false;limit=120;}
 void searchChanged(String value){
   searchTimer?.cancel();revision++;
   setState((){resetPages();bulkSelected.clear();selecting=false;loadingPage=true;});
   searchTimer=Timer(const Duration(milliseconds:250),refresh);
 }
 void nextPage(){
   if(loadingPage||!hasNext||photos.isEmpty)return;
   final last=photos.last;
   setState((){previousPages.add(pageCursor);pageCursor=SearchCursor(last['search_time'] as String,last['id'] as String);});
   refresh();
 }
 void previousPage(){
   if(loadingPage||previousPages.isEmpty)return;
   setState(()=>pageCursor=previousPages.removeLast());refresh();
 }
 Future<void> buildSearchIndex()async{
   if(busy||!mounted)return;
   if(!cat.searchAccelerated){message('This SQLite build uses exact search without trigram acceleration.');return;}
   setState((){busy=true;cancel=false;});
   var total=0;
   try{
     while(mounted&&!cancel){
       final count=await cat.fillSearchIndex();
       if(count==0)break;
       total+=count;message('Search index: $total records prepared');
       await Future<void>.delayed(Duration.zero);
     }
     message((cancel?'Paused':'Search index ready')+': $total records prepared');
   }catch(e){message('Indexing interrupted. Exact search remains available.');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 Future<void> runTaskSlice()async{
   if(!ready||!mounted||busy||!taskEnabled||!taskForeground||libraryLocked.value||loadingPage||ModalRoute.of(context)?.isCurrent!=true)return;
   setState((){busy=true;cancel=false;});
   LibraryTask? task;
   try{
     task=await taskQueue.next();
     if(task==null){taskEnabled=false;return;}
     task=task.withState('running');await taskQueue.save(task);
     message('Maintenance: '+taskKinds[task.kind]!+' · '+task.done.toString()+' ready');
     if(task.kind=='search'){
       if(!cat.searchAccelerated)throw StateError('Search acceleration unavailable');
       final count=await cat.fillSearchIndex(batch:64);
       task=task.indexed(count).withState(count==0?'completed':cancel?'paused':'queued');
       await taskQueue.save(task);
     }else{
       final rows=await taskRows(task);
       var processed=0;
       for(final row in rows){
         if(cancel||!mounted||!taskForeground||!taskEnabled)break;
         final id=row['id'] as String;
         var ok=false;
         try{
           switch(task!.kind){
             case 'previews':ok=await cat.rebuildPreview(row);break;
             case 'metadata':
               if(row['trashed']!=1){final file=await cat.resolveOriginal(row);ok=file!=null&&await cat.indexMetadata(file,id,row['name'] as String);}break;
             case 'videos':ok=await cat.refreshVideo(row);break;
             case 'rules':ok=await cat.indexRuleLabels(id,row['name'] as String);break;
             case 'visual':ok=await cat.indexVisual(id);break;
           }
         }catch(e){debugPrint('Maintenance item deferred: '+e.runtimeType.toString());}
         task=task!.checkpoint(id,ok);await taskQueue.save(task);processed++;
         await Future<void>.delayed(Duration.zero);
       }
       task=task!.withState(cancel?'paused':processed==rows.length&&rows.length<12?'completed':'queued');
       await taskQueue.save(task);
     }
     message(taskKinds[task.kind]!+': '+task.state+' · '+task.done.toString()+' ready · '+task.skipped.toString()+' deferred');
   }catch(e){
     if(task!=null){try{await taskQueue.save(task.withState('failed'));}catch(_){}}
     taskEnabled=false;message('Maintenance interrupted: '+e.runtimeType.toString());
   }finally{
     if(mounted){setState(()=>busy=false);if(task!=null)await refresh();}
   }
 }
 Future<List<Map<String,Object?>>> taskRows(LibraryTask task){
   switch(task.kind){
     case 'previews':return cat.pendingPreviews(after:task.cursor,limit:12);
     case 'metadata':return cat.pendingMetadata(after:task.cursor,limit:12);
     case 'videos':return cat.pendingVideos(after:task.cursor,limit:12);
     case 'rules':return cat.pendingContent(rulesSource,after:task.cursor,limit:12);
     case 'visual':return cat.pendingVisual(after:task.cursor,limit:12);
   }
   throw ArgumentError('Unsupported maintenance task');
 }
 Future<void> showTaskQueue()async{
   while(mounted&&!busy){
     final tasks=await taskQueue.list();
     if(!mounted||busy)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Library maintenance queue'),content:SizedBox(width:520,height:420,child:ListView(children:[
       const Text('Runs one bounded task slice at a time while Mnemosyne is open and active. Paused or interrupted jobs keep their checkpoint; resume explicitly. Face recognition and OCR are not included.'),
       ListTile(title:Text(taskEnabled?'Stop after current slice':'Start queued maintenance'),leading:Icon(taskEnabled?Icons.pause_circle_outline:Icons.play_circle_outline),onTap:()=>Navigator.pop(ctx,'toggle')),
       for(final entry in taskKinds.entries)ListTile(title:Text(entry.value),subtitle:Text(tasks.any((t)=>t.kind==entry.key)?tasks.where((t)=>t.kind==entry.key).map((t)=>t.state+' · '+t.done.toString()+' ready · '+t.skipped.toString()+' deferred').single:'Not queued'),onTap:()=>Navigator.pop(ctx,'queue:'+entry.key),trailing:PopupMenuButton<String>(onSelected:(v)=>Navigator.pop(ctx,v+':'+entry.key),itemBuilder:(_)=>[const PopupMenuItem(value:'queue',child:Text('Queue / resume')),const PopupMenuItem(value:'pause',child:Text('Pause')),const PopupMenuItem(value:'restart',child:Text('Restart from beginning'))]))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'all'),child:const Text('Queue all')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted||busy)return;
     try{
       if(action=='toggle'){setState(()=>taskEnabled=!taskEnabled);return;}
       if(action=='all'){for(final kind in taskKinds.keys){if(kind!='search'||cat.searchAccelerated)await taskQueue.enqueue(kind);}continue;}
       final parts=action.split(':');if(parts.length!=2)continue;
       if(parts[0]=='pause'){await taskQueue.pause(parts[1]);}
       else{await taskQueue.enqueue(parts[1],restart:parts[0]=='restart');}
     }catch(e){message('Task queue unavailable: '+e.runtimeType.toString());return;}
   }
 }
 void lockLibrary(){
   if(activeLockVerifier==null||libraryLocked.value)return;
   FocusManager.instance.primaryFocus?.unfocus();
   libraryLocked.value=true;
 }
 void onLockChanged(){
   if(libraryLocked.value&&driveSupported)driveBackup.interrupt();
   if(!libraryLocked.value&&driveSupported&&ready)unawaited(syncDrive(onlyIfEnabled:true));
   if(!mounted)return;
   if(libraryLocked.value){
     cancel=true;again=false;taskEnabled=false;debounce?.cancel();
     PaintingBinding.instance.imageCache.clear();
     PaintingBinding.instance.imageCache.clearLiveImages();
   }else if(ready){
     seenVolumeIds.clear();
     if(autoVolumes&&desktop)unawaited(pollVolumes());
     if(auto&&mobile)unawaited(observe().then((_)=>scanLibrary(prompt:false)).catchError((Object e){debugPrint('Observer unavailable');}));
   }
   setState((){});
 }
 Future<void> configureLibraryLock()async{
   if(!ready||busy||libraryLocked.value||!mounted)return;
   final existing=activeLockVerifier,first=TextEditingController(),second=TextEditingController(),current=TextEditingController();
   try{
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Library viewing lock'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
       const Text('Optional screen lock for this library. It hides the application interface on lock or backgrounding. It does not encrypt files, protect against local filesystem access, or guarantee OS task-switcher concealment. No password recovery.'),
       if(existing!=null)TextField(controller:current,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Current password')),
       TextField(controller:first,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'New password (12+ characters)')),
       TextField(controller:second,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Confirm new password'))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),if(existing!=null)TextButton(onPressed:()=>Navigator.pop(ctx,'disable'),child:const Text('Disable')),FilledButton(onPressed:()=>Navigator.pop(ctx,'save'),child:const Text('Save'))]));
     if(action==null||busy||!mounted||libraryLocked.value)return;
     setState(()=>busy=true);
     try{
       if(existing!=null&&!await existing.matches(current.text)){message('Current password incorrect');return;}
       if(libraryLocked.value)return;
       if(action=='disable'){
         await cat.db.delete('settings',where:'key=?',whereArgs:[libraryLockKey]);activeLockVerifier=null;message('Library viewing lock disabled');
       }else{
         if(!validLockPassword(first.text)||first.text!=second.text){message('Password length or confirmation invalid');return;}
         final verifier=await LibraryLockVerifier.create(first.text);
         if(libraryLocked.value)return;
         await cat.setting(libraryLockKey,verifier.encode());activeLockVerifier=verifier;if(!taskForeground)lockLibrary();message('Library viewing lock enabled');
       }
     }finally{if(mounted)setState(()=>busy=false);}
   }catch(e){message('Lock configuration failed: '+e.runtimeType.toString());}
   finally{first.dispose();second.dispose();current.dispose();}
 }
 Future<void> cleanupPrivateStages()async{
   if(!mounted||busy||libraryLocked.value)return;
   try{
     final home=await libraryHome(),stages=await stalePrivateStages(home);
     if(!mounted||busy||libraryLocked.value)return;
     if(stages.isEmpty){message('No marked temporary stages older than 24 hours');return;}
     final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Remove stale temporary plaintext?'),content:Text(stages.length.toString()+' marked OCR or encryption staging directories older than 24 hours. Close every other Mnemosyne instance first. This is ordinary file deletion, not forensic erasure. Backups and libraries are not selected.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Remove stale stages'))]));
     if(ok!=true||!mounted||busy||libraryLocked.value)return;
     setState(()=>busy=true);
     try{final count=await removeStalePrivateStages(home,stages);message('Removed '+count.toString()+' marked temporary directories');}
     finally{if(mounted)setState(()=>busy=false);}
   }catch(e){message('Temporary cleanup failed: '+e.runtimeType.toString());}
 }
 Future<void> showPrivacyControls()async{
   if(busy||!mounted)return;
   final counts=await privacyCounts(cat);
   if(!mounted||busy)return;
   bool people=false,ocr=false,labels=false,saved=false,access=false;
   final options=await showDialog<PrivacyOptions>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,local)=>AlertDialog(
     title:const Text('Privacy and sensitive data'),
     content:SizedBox(width:510,child:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
       const Text('Remove selected derived data or turn off remembered automatic access. Originals, virtual albums and tags remain. This is logical deletion, not forensic erasure; backups, embedded metadata, filesystem copies and OS permissions are unaffected.'),
       CheckboxListTile(value:people,onChanged:(v)=>local(()=>people=v==true),title:const Text('Remove people and biometric data'),subtitle:Text(counts['people'].toString()+' people · '+counts['faces'].toString()+' face records · '+counts['face_embeddings'].toString()+' embeddings')),
       CheckboxListTile(value:ocr,onChanged:(v)=>local(()=>ocr=v==true),title:const Text('Remove recognized and corrected text'),subtitle:Text(counts['photo_text'].toString()+' indexed items')),
       CheckboxListTile(value:labels,onChanged:(v)=>local(()=>labels=v==true),title:const Text('Remove AI-generated labels'),subtitle:Text(counts['model_labels'].toString()+' labels; rule-based labels remain')),
       CheckboxListTile(value:saved,onChanged:(v)=>local(()=>saved=v==true),title:const Text('Remove saved searches'),subtitle:Text(counts['saved_searches'].toString()+' searches')),
       CheckboxListTile(value:access,onChanged:(v)=>local(()=>access=v==true),title:const Text('Disable automatic access and remembered drive approvals'),subtitle:Text(counts['trusted_drives'].toString()+' trusted drives; existing source references remain usable manually'))
     ]))),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:people||ocr||labels||saved||access?()=>Navigator.pop(ctx,PrivacyOptions(people:people,ocr:ocr,modelLabels:labels,savedSearches:saved,automaticAccess:access)):null,child:const Text('Continue'))])));
   if(options==null||!mounted||busy)return;
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Confirm privacy reset'),content:const Text('Selected catalog data will be removed and cannot be undone except from an existing backup. Automatic access can be enabled again manually.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Reset selected data'))]));
   if(approved!=true||!mounted||busy)return;
   setState((){busy=true;bulkApplying=true;if(options.automaticAccess){auto=false;autoVolumes=false;again=false;taskEnabled=false;}});
   if(options.automaticAccess){debounce?.cancel();volumeTimer?.cancel();seenVolumeIds.clear();volumes={};}
   try{
     final removed=await clearPrivacyData(cat,options);
     if(options.automaticAccess&&mobile){try{PhotoManager.removeChangeCallback(changed);await PhotoManager.stopChangeNotify();}catch(_){}}
     if(!mounted)return;
     search.clear();select('all');
     message('Privacy reset complete · '+removed.values.fold<int>(0,(a,b)=>a+b).toString()+' catalog records removed');
   }catch(e){message('Privacy reset failed: '+e.runtimeType.toString()+'. Automatic activity remains paused for this session.');}
   finally{if(mounted)setState((){busy=false;bulkApplying=false;});}
 }
 Future<void> showExport({Set<String>? selection})async{
   if(!mounted||busy)return;
   String scope='all';bool organize=true,sidecars=true,gps=false;
   final accepted=await showDialog<bool>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,local)=>AlertDialog(title:const Text('Export media'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
     Text(selection==null?'Export original files and a portable JSON Lines catalog. Each original is copied once.':'Export '+selection.length.toString()+' selected media items.'),
     if(selection==null)DropdownButtonFormField<String>(value:scope,decoration:const InputDecoration(labelText:'Scope'),items:[const DropdownMenuItem(value:'all',child:Text('Entire active library')),for(final a in albums)DropdownMenuItem(value:'album:'+a['id'].toString(),child:Text(a['name'] as String))],onChanged:(v)=>local(()=>scope=v??'all')),
     SwitchListTile(title:const Text('Organize into primary album folders'),value:organize,onChanged:(v)=>local(()=>organize=v)),
     SwitchListTile(title:const Text('Individual JSON metadata sidecars'),value:sidecars,onChanged:(v)=>local(()=>sidecars=v)),
     SwitchListTile(title:const Text('Include GPS in exported catalog metadata'),value:gps,onChanged:(v)=>local(()=>gps=v)),
     const Text('Original files are byte-for-byte copies and may still contain embedded GPS. Exported names, tags and album names may be private. OCR text, face embeddings and source paths are not included. No existing files are overwritten.')
   ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Choose destination'))])));
   if(accepted!=true||!mounted||busy)return;
   try{
     final folder=await FilePicker.getDirectoryPath();if(folder==null||!mounted||busy)return;
     setState((){busy=true;cancel=false;});
     final result=await exportMedia(cat,Directory(folder),selection:selection,album:scope.startsWith('album:')?scope.substring(6):null,organize:organize,sidecars:sidecars,includeGps:gps,cancelled:()=>cancel||!mounted,progress:(good,missing,failed)=>message('Export: '+good.toString()+' copied · '+missing.toString()+' unavailable · '+failed.toString()+' failed'));
     if(!mounted)return;
     await showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:Text(result.cancelled?'Partial export saved':'Export finished'),content:Text(result.directory.path+'\n'+result.copied.toString()+' verified copies · '+result.missing.toString()+' unavailable · '+result.failed.toString()+' failed. See manifest.jsonl and export.json.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   }catch(e){message('Export interrupted: '+e.runtimeType.toString());}
   finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> encryptedBackupTools(bool restore)async{
   if(!mounted||busy)return;
   final password=TextEditingController(),confirm=TextEditingController();
   String? secret;
   try{
     secret=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:Text(restore?'Unlock encrypted backup':'Create encrypted backup'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
       const Text('Use a strong unique password of at least 12 characters. No password recovery. Temporary plaintext staging in app storage requires extra free space; the active and restored libraries are not encrypted. A crash can leave staging files behind.'),
       TextField(controller:password,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Password')),
       if(!restore)TextField(controller:confirm,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Confirm password'))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:(){if(password.text.length>=12&&password.text.length<=1024&&(restore||password.text==confirm.text)){Navigator.pop(ctx,password.text);}else{ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Check password length and confirmation.')));}},child:const Text('Continue'))]));
   }finally{password.dispose();confirm.dispose();}
   if(secret==null||!mounted||busy)return;
   try{
     String? path;
     if(restore){final picked=await FilePicker.pickFiles(type:FileType.custom,allowedExtensions:['mnbak']);path=picked?.files.single.path;}
     else{path=await FilePicker.getDirectoryPath();}
     if(path==null||!mounted||busy)return;
     setState((){busy=true;cancel=false;});
     void progress(int good,int missing)=>message('Backup: '+good.toString()+' verified · '+missing.toString()+' unavailable');
     void cryptoProgress(int n)=>message((restore?'Authenticating':'Encrypting')+' · '+n.toString()+' files');
     if(restore){
       final result=await restoreEncryptedLibraryBackup(File(path),await libraryHome(),secret,cancelled:()=>cancel||!mounted,progress:progress,cryptoProgress:cryptoProgress);
       if(!mounted)return;
       final open=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Authenticated restore complete'),content:Text(result.originals.toString()+' originals · '+result.missing.toString()+' missing. Open restored library next launch?'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep current')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Switch on next launch'))]));
       if(open==true){await selectLibrary(await libraryHome(),p.basename(result.directory.path));message('Close and reopen Mnemosyne to switch libraries.');}
     }else{
       final result=await createEncryptedLibraryBackup(cat,Directory(path),secret,cancelled:()=>cancel||!mounted,progress:progress,cryptoProgress:cryptoProgress);
       message('Encrypted backup saved: '+result.file.path);
     }
   }catch(e){message('Encrypted backup failed or password incorrect: '+e.runtimeType.toString());}
   finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> backupTools()async{
   if(busy||!mounted)return;
   final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Library backup and recovery'),scrollable:true,content:SizedBox(width:460,child:Column(mainAxisSize:MainAxisSize.min,children:[
     const Text('Backups contain a local database and copies of available originals, including sensitive OCR, locations and face information. Choose an encrypted archive or an unencrypted folder. Missing source media remains listed. Restore into a separate library; existing libraries are preserved.'),
     if(driveSupported)ListTile(leading:const Icon(Icons.cloud_upload_outlined),title:const Text('Google Drive backup'),onTap:()=>Navigator.pop(ctx,'drive')),
     ListTile(title:const Text('Export media and metadata'),onTap:()=>Navigator.pop(ctx,'export')),
     ListTile(title:const Text('Create encrypted backup'),onTap:()=>Navigator.pop(ctx,'encrypt')),
     ListTile(title:const Text('Restore encrypted backup'),onTap:()=>Navigator.pop(ctx,'decrypt')),
     ListTile(title:const Text('Create unencrypted backup folder'),onTap:()=>Navigator.pop(ctx,'backup')),
     ListTile(title:const Text('Restore trusted backup folder'),onTap:()=>Navigator.pop(ctx,'restore')),
     ListTile(title:const Text('Switch local library on next launch'),onTap:()=>Navigator.pop(ctx,'switch')),
     ListTile(title:const Text('Remove stale temporary plaintext'),onTap:()=>Navigator.pop(ctx,'cleanup')),
     ListTile(title:const Text('Rebuild missing previews'),onTap:()=>Navigator.pop(ctx,'previews'))
   ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   if(action==null||busy||!mounted)return;
   if(action=='drive'){await showOwnerDrive();return;}
   if(action=='encrypt'||action=='decrypt'){await encryptedBackupTools(action=='decrypt');return;}
   if(action=='export'){await showExport();return;}
   if(action=='switch'){await chooseLibrary();return;}
   if(action=='cleanup'){await cleanupPrivateStages();return;}
   if(action=='previews'){await rebuildPreviews();return;}
   try{
     final selected=await FilePicker.getDirectoryPath();
     if(selected==null||!mounted||busy)return;
     if(action=='restore'){
       final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Restore trusted backup?'),content:const Text('Only restore a backup you created or otherwise trust. Checksums detect corruption, not malicious alteration. A new local library is created. Missing media stays unavailable and drive permissions are cleared.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Restore'))]));
       if(approved!=true||!mounted||busy)return;
     }
     setState((){busy=true;cancel=false;});
     void progress(int good,int missing){message('Backup / restore: $good verified · $missing unavailable');}
     final result=action=='backup'?await createLibraryBackup(cat,Directory(selected),cancelled:()=>cancel,progress:progress):await restoreLibraryBackup(Directory(selected),await libraryHome(),cancelled:()=>cancel,progress:progress);
     if(!mounted)return;
     message((action=='backup'?'Backup saved: ':'Restored separate library: ')+result.directory.path+' · '+result.originals.toString()+' originals · '+result.missing.toString()+' missing');
     if(action=='restore'){
       final switchNow=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Restore verified'),content:Text('Verified originals: '+result.originals.toString()+'; unavailable: '+result.missing.toString()+'. Open the restored library on next launch? Rebuild previews from backup tools afterward.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Keep current library')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Switch on next launch'))]));
       if(switchNow==true){await selectLibrary(await libraryHome(),p.basename(result.directory.path));message('Close and reopen Mnemosyne to switch libraries.');}
     }
   }catch(e){message('Backup / restore failed: $e');}
   finally{if(mounted)setState(()=>busy=false);}
 }
 Future<void> chooseLibrary()async{
   final home=await libraryHome(),names=await availableLibraries(home);
   if(!mounted||busy)return;
   final name=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Choose library for next launch'),content:SizedBox(width:480,height:340,child:ListView(children:[for(final name in names)ListTile(title:Text(name),subtitle:name==p.basename(cat.root.path)?const Text('Currently open'):null,onTap:()=>Navigator.pop(ctx,name))])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel'))]));
   if(name!=null&&mounted&&!busy){try{await selectLibrary(home,name);message('Close and reopen Mnemosyne to switch libraries.');}catch(e){message('Library selection failed: $e');}}
 }
 Future<void> rebuildPreviews()async{
   if(!mounted||busy)return;
   setState((){busy=true;cancel=false;});
   var cursor='',good=0,missing=0;
   try{while(mounted&&!cancel){
     final rows=await cat.pendingPreviews(after:cursor);if(rows.isEmpty)break;
     for(final row in rows){if(cancel||!mounted)break;cursor=row['id'] as String;if(await cat.rebuildPreview(row)){good++;}else{missing++;}if((good+missing)%20==0)message('Previews: $good ready · $missing unavailable');}
   }message((cancel?'Paused':'Preview rebuild finished')+': $good ready · $missing unavailable');}
   catch(e){message('Preview rebuild interrupted: $e');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 Future<void> showSearchTools()async{
   while(mounted&&!busy){
     final saved=await cat.savedSearches();
     if(!mounted)return;
     final picked=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Search tools'),content:SizedBox(width:500,height:400,child:ListView(children:[
       const Text('Combine ordinary words or quoted phrases with filters: type:photo, type:video, year:2024, favorite:true, ocr:receipt, duration:short, month:2024-06, after:2024-01-01, before:2024-12-31, gps:true. Filters combine with the selected collection.'),
       ListTile(leading:const Icon(Icons.speed),title:Text(cat.searchAccelerated?'Prepare fast search index':'Exact search mode'),subtitle:const Text('Local index; new or edited records remain searchable.'),onTap:cat.searchAccelerated?()=>Navigator.pop(ctx,'index'):null),
       const ListTile(title:Text('Saved searches')),
       if(saved.isEmpty)const ListTile(title:Text('No saved searches')),
       for(final row in saved)ListTile(title:Text(row['name'] as String),subtitle:Text(row['query'] as String),onTap:()=>Navigator.pop(ctx,'open:'+row['id'].toString()),trailing:IconButton(tooltip:'Delete saved search',icon:const Icon(Icons.delete_outline),onPressed:()=>Navigator.pop(ctx,'delete:'+row['id'].toString())))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'save'),child:const Text('Save current search')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(picked==null||!mounted)return;
     if(picked=='index'){await buildSearchIndex();continue;}
     if(picked=='save'){
       final name=await personName('Save search');
       if(name!=null&&name.isNotEmpty){try{await cat.saveSearch(name,search.text,view);}catch(e){message('Invalid or duplicate search name.');}}
       continue;
     }
     final parts=picked.split(':');if(parts.length!=2)continue;
     final id=int.tryParse(parts[1]);if(id==null)continue;
     if(parts[0]=='delete'){await cat.deleteSearch(id);continue;}
     if(parts[0]=='open'){
       final row=saved.firstWhere((r)=>r['id']==id);
       searchTimer?.cancel();
       search.text=row['query'] as String;
       select(row['view'] as String);return;
     }
   }
 }
 Future<void> runScan(Future<void> Function(void Function(bool) count) scan)async{if(busy||!mounted||libraryLocked.value)return;setState((){busy=true;cancel=false;});int added=0,linked=0;scanErrors=0;final scanClock=Stopwatch()..start();var lastRefresh=0,lastStatus=0;void count(bool fresh){fresh?added++:linked++;final elapsed=scanClock.elapsedMilliseconds;if(elapsed-lastStatus>=200){lastStatus=elapsed;message('$added new · $linked already indexed');}if(elapsed-lastRefresh>=2000&&!loadingPage){lastRefresh=elapsed;unawaited(refresh());}}bool interrupted=false;try{await scan(count);}catch(e){interrupted=true;scanErrors++;debugPrint('Scan interrupted: $e');}finally{if(mounted){try{await refresh();}catch(e){interrupted=true;scanErrors++;debugPrint('Catalog refresh failed: $e');}if(mounted){setState(()=>busy=false);message((interrupted?'Interrupted':cancel?'Paused':scanErrors>0?'Finished with errors':'Finished')+': $added new · $linked known · $scanErrors scan errors');}}if(mounted&&again&&auto){again=false;unawaited(scanLibrary(prompt:false));}}}
 Future<void> scanLibrary({required bool prompt,bool imagesOnly=false,bool backupAfter=false})async{if(!ready||!mobile||libraryLocked.value)return;if(busy){if(auto)again=true;return;}try{final permission=prompt?await PhotoManager.requestPermissionExtend():await PhotoManager.getPermissionState(requestOption:const PermissionRequestOption());if(!permission.hasAccess){message('Photo access not granted.');return;}await runScan((count)async{final paths=await PhotoManager.getAssetPathList(type:imagesOnly?RequestType.image:RequestType.common,onlyAll:true);for(final album in paths){for(int page=0;!cancel;page++){final items=await album.getAssetListPaged(page:page,size:100);if(items.isEmpty)break;for(final asset in items){if(cancel)break;final source='gallery:'+asset.id,modified=asset.modifiedDateTime.millisecondsSinceEpoch;try{final f=await asset.originFile;if(f==null){scanErrors++;continue;}var title=asset.title??p.basename(f.path);if(asset.type==AssetType.video&&!isVideo(title)){final ext=p.extension(f.path);if(!isVideo('video'+ext)){scanErrors++;continue;}title+=ext;}count(await cat.ingest(f,name:title,source:source,modified:modified,date:asset.createDateTime.millisecondsSinceEpoch));}catch(e){scanErrors++;debugPrint('Asset import failed: $e');}}if(items.length<100)break;}}});if(backupAfter)unawaited(syncDrive());}catch(e){message('Photo access error: $e');}}
 Future<void> pickFiles()async{try{final files=await FilePicker.pickFiles(allowMultiple:true,type:FileType.custom,allowedExtensions:['jpg','jpeg','png','gif','webp','heic','heif','avif','bmp','tif','tiff','dng','cr2','cr3','nef','arw','raf','orf','rw2',...videoExtensions]);if(files==null)return;await runScan((count)async{for(final f in files.files){if(cancel)break;if(f.path==null){scanErrors++;continue;}try{final file=File(f.path!);final m=(await file.lastModified()).millisecondsSinceEpoch;count(await cat.ingest(file,name:f.name,source:'file:'+file.path,modified:m,date:m));}catch(e){scanErrors++;debugPrint('File import failed: $e');}}});}catch(e){message('Picker unavailable: $e');}}
 Future<void> showTrackedSources()async{
   final sources=TrackedSources(cat);
   while(mounted&&!busy){
     final rows=await sources.list();if(!mounted||busy)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Media sources'),content:SizedBox(width:520,height:440,child:ListView(children:[
       const Text('Connect a local folder or a folder synchronized by your cloud provider. Mnemosyne reads files with your permission; cloud placeholders may be downloaded by the provider. No direct cloud login or deletion.'),
       for(final row in rows)ListTile(title:Text(row['label'] as String),subtitle:Text(sourceProviders[row['provider']]??'Folder'),onTap:()=>Navigator.pop(ctx,'scan:'+row['id'].toString()),trailing:PopupMenuButton<String>(onSelected:(v)=>Navigator.pop(ctx,v+':'+row['id'].toString()),itemBuilder:(_)=>[PopupMenuItem(value:'scan',enabled:row['state']!='disabled',child:const Text('Scan now')),PopupMenuItem(value:row['state']=='disabled'?'enable':'disable',child:Text(row['state']=='disabled'?'Enable':'Disable')),PopupMenuItem(enabled:false,child:Text(row['state'].toString()+' · '+row['seen'].toString()+' seen · '+row['not_seen'].toString()+' not seen'))]))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'add'),child:const Text('Connect folder')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted||busy)return;
     try{
       if(action=='add'){
         final provider=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(title:const Text('Source type'),children:[for(final entry in sourceProviders.entries)SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,entry.key),child:Text(entry.value))]));
         if(provider==null||!mounted||busy)continue;
         final folder=await FilePicker.getDirectoryPath();if(folder==null||!mounted||busy)continue;
         final mode=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Choose storage mode'),content:const Text('Copy keeps an independent original. Reference reads the authorized local file in place; offline cloud items may be unavailable. Both preserve the source.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),if(desktop)TextButton(onPressed:()=>Navigator.pop(ctx,'reference'),child:const Text('Reference')),FilledButton(onPressed:()=>Navigator.pop(ctx,'copy'),child:const Text('Copy'))]));
         if(mode==null||!mounted||busy)continue;
         await sources.register(Directory(folder),provider,mode);continue;
       }
       final parts=action.split(':');if(parts.length!=2)continue;
       final id=int.tryParse(parts[1]);if(id==null)continue;
       if(parts[0]=='disable'){await sources.disable(id);continue;}
       if(parts[0]=='enable'){await sources.enable(id);continue;}
       final row=rows.firstWhere((r)=>r['id']==id);
       if(row['state']=='disabled')continue;
       final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Scan authorized source?'),content:Text('Confirm access to the same folder: '+row['root'].toString()+'. Files may be hydrated by your cloud provider. Missing items are not deleted.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Scan'))]));
       if(approved==true&&mounted&&!busy){await scanTrackedSource(sources,row);return;}
     }catch(e){message('Source action failed: '+e.runtimeType.toString());}
   }
 }
 Future<void> scanTrackedSource(TrackedSources sources,Map<String,Object?> row)async{
   if(busy||!mounted)return;
   final id=row['id'] as int,root=row['root'] as String,mode=row['mode'] as String;
   await runScan((count)async{
     final generation=await sources.begin(id);
     var state='partial';
     try{
       final directory=Directory(root);
       if(!await directory.exists()||await directory.resolveSymbolicLinks()!=root){state='offline';throw StateError('Source disconnected or replaced');}
       await for(final entry in walkPhotos(directory,excludedRoot:cat.root.path,cancelled:()=>cancel)){
         if(cancel)break;
         if(entry.error!=null){scanErrors++;continue;}
         try{
           final file=entry.file!,relative=p.relative(file.path,from:root).split(p.separator).join('/');
           if(!validRelativeSourcePath(relative))throw StateError('Invalid source path');
           final key='tracked:'+id.toString()+':'+relative;
           final stat=await file.stat(),modified=stat.modified.millisecondsSinceEpoch;
           final fresh=await (mode=='reference'?cat.reference:cat.ingest)(file,name:p.basename(file.path),source:key,modified:modified,date:modified);
           await sources.seen(id,generation,relative,key);count(fresh);
         }catch(e){scanErrors++;debugPrint('Tracked source entry deferred: '+e.runtimeType.toString());}
       }
       state=cancel?'paused':scanErrors>0?'partial':'complete';
       if(!await directory.exists()||await directory.resolveSymbolicLinks()!=root)state='offline';
     }finally{await sources.finish(id,generation,state);}
   });
 }
 Future<void> syncDrive({bool onlyIfEnabled=false})async{
   if(!driveSupported||!mounted||!ready||!taskForeground||libraryLocked.value)return;
   if(onlyIfEnabled&&!await driveBackup.enabled)return;
   await driveBackup.drain(allowed:()=>mounted&&taskForeground&&!libraryLocked.value,progress:message);
 }
 Future<void> showOwnerDrive()async{
   if(!driveSupported||!ready||libraryLocked.value)return;
   final enabled=await driveBackup.enabled;
   if(!mounted)return;
   final input=TextEditingController();
   (String,String?)? action;
   try{
     action=await showDialog<(String,String?)>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Google Drive backup'),
       content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
         Text(enabled?'Imports are authorized for private owner storage. Leave Mnemosyne open while uploading.':
           'Authorize this device once to copy imported originals, including embedded metadata, to Mnemosyne’s private owner storage. Local originals will never be deleted.'),
         TextButton(onPressed:()=>launchUrl(Uri.parse(ownerSetup),mode:LaunchMode.externalApplication),child:const Text('Open owner setup')),
         TextField(controller:input,obscureText:true,autocorrect:false,enableSuggestions:false,
           decoration:const InputDecoration(labelText:'Private owner device code')),
       ])),
       actions:[
         TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),
         if(enabled)TextButton(onPressed:()=>Navigator.pop(ctx,('pause',null)),child:const Text('Pause backup')),
         if(enabled)TextButton(onPressed:()=>Navigator.pop(ctx,('retry',null)),child:const Text('Retry uploads')),
         FilledButton(onPressed:()=>Navigator.pop(ctx,('connect',input.text.trim())),child:const Text('Connect and back up')),
       ]));
   }finally{input.dispose();}
   if(!mounted||action==null||libraryLocked.value)return;
   try{
     if(action.$1=='pause'){await driveBackup.pause();message('Drive backup paused. Originals kept on this device.');return;}
     if(action.$1=='connect'){await driveBackup.connect(action.$2!);}
     await syncDrive();
   }on DriveIssue catch(e){message(e.message);}
   catch(_){message('Could not connect Google Drive. Local originals retained.');}
 }
 Future<void> importDevicePhotos()async{
   if(!ready||busy||libraryLocked.value)return;
   if(driveSupported){await scanLibrary(prompt:true,backupAfter:true);return;}
   if(Platform.isMacOS){await scanLibrary(prompt:true,imagesOnly:true);if(cancel||!mounted||libraryLocked.value)return;}
   // Desktop: start one cancellable scan across the current profile and fixed local
   // data drives. Never elevate privileges, scan other user profiles, or traverse links.
   final env=Platform.environment;
   final home=Platform.isWindows?env['USERPROFILE']:env['HOME'];
   if(home==null||home.trim().isEmpty||!p.isAbsolute(home)||!await Directory(home).exists()){
     message('Device photo folder unavailable. Select a folder in import options.');return;
   }
   await runScan((count)async{
     final fixed=fixedWindowsPhotoRoots();
     Stream<String> roots()async*{yield home;yield* Stream.fromIterable(await fixed);}
     final normalizedHome=p.normalize(p.absolute(home)).toLowerCase();
     await for(final root in roots()){
       if(cancel||!mounted||libraryLocked.value)break;
       final rootKey=p.normalize(p.absolute(root)).toLowerCase();
       final profile=rootKey==normalizedHome;
       final mode=referenceFolders?'reference':'copy';
       final job=await cat.beginScan(root,mode);
       final before=scanErrors;
       await cat.startScan(job,root);
       try{
         await for(final entry in walkPhotos(Directory(root),excludedRoot:cat.root.path,cancelled:()=>cancel||libraryLocked.value,imagesOnly:true,skipDirectory:(dir){
           final key=p.normalize(p.absolute(dir)).toLowerCase();
           if(key==rootKey)return false;
           final name=p.basename(dir).toLowerCase();
           if(name.startsWith('.')||name=='appdata'||name=='node_modules')return true;
           if(Platform.isMacOS&&profile&&p.dirname(dir)==home&&name=='library')return true;
           if(Platform.isWindows&&!profile){
             if(key==normalizedHome||key.startsWith(normalizedHome+p.separator))return true;
             if(p.dirname(key)==rootKey&&const {'windows','users','documents and settings','program files','program files (x86)','programdata','system volume information',r'$recycle.bin','recovery','perflogs'}.contains(name))return true;
           }
           return false;
         })){
           if(cancel||libraryLocked.value)break;
           if(entry.error!=null){scanErrors++;await cat.recordScanError(job);continue;}
           final file=entry.file!;
           try{
             final stat=await file.stat(),modified=stat.modified.millisecondsSinceEpoch;
             final fresh=await (referenceFolders?cat.reference:cat.ingest)(file,name:p.basename(file.path),source:'file:'+file.path,modified:modified,date:modified);
             await cat.recordScanEntry(job,file.path,stat,fresh);count(fresh);
           }catch(_){scanErrors++;await cat.recordScanError(job);}
         }
         await cat.setScanState(job,cancel||libraryLocked.value?'paused':scanErrors>before?'errors':'finished');
       }catch(e){await cat.setScanState(job,'interrupted');scanErrors++;debugPrint('Device scan interrupted: ${e.runtimeType}');}
     }
   });
 }
 Future<void> scanFolder()async{try{final folder=await FilePicker.getDirectoryPath();if(folder==null)return;await importDirectory(folder);}catch(e){message('Folder access unavailable: $e');}}
 Future<void> importDirectory(String folder,{int? resumeJob,String? previousMode,String? expectedVolume,bool requireTrust=true,bool imagesOnly=false})async{
   if(busy||!mounted)return;
   final useReference=previousMode!=null?previousMode=='reference':desktop&&referenceFolders;
   await runScan((count)async{
     final job=resumeJob??await cat.beginScan(folder,useReference?'reference':'copy');
     await cat.startScan(job,folder);
     try{
       if(expectedVolume!=null){
         final current=await discoverVolumes();
         if(autoVolumes)volumes=current;
         if(current[folder]?.identity!=expectedVolume||(requireTrust&&await cat.volumeTrust(expectedVolume)!=(useReference?'reference':'copy')))throw StateError('Drive disconnected or authorization changed');
       }
       await for(final entry in walkPhotos(Directory(folder),excludedRoot:cat.root.path,cancelled:()=>cancel)){
         if(cancel)break;
         if(expectedVolume!=null&&autoVolumes&&volumes[folder]?.identity!=expectedVolume)throw StateError('Drive disconnected or replaced');
         if(entry.error!=null){scanErrors++;await cat.recordScanError(job);debugPrint('Scan error: ${entry.path}');continue;}
         final file=entry.file!;
         if(imagesOnly&&!isPhoto(file.path))continue;
         try{
           final stat=await file.stat(),modified=stat.modified.millisecondsSinceEpoch;
           final fresh=await (useReference?cat.reference:cat.ingest)(file,name:p.basename(file.path),source:'file:'+file.path,modified:modified,date:modified);
           await cat.recordScanEntry(job,file.path,stat,fresh);
           count(fresh);
         }catch(e){scanErrors++;await cat.recordScanError(job);debugPrint('File import failed: $e');}
       }
       await cat.setScanState(job,cancel?'paused':scanErrors>0?'errors':'finished');
     }catch(e){await cat.setScanState(job,'interrupted');rethrow;}
   });
 }
 Future<void> showScanHistory()async{
   final jobs=await cat.scanHistory();if(!mounted)return;
   final selected=await showDialog<Map<String,Object?>>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Folder scan history'),
     content:SizedBox(width:500,height:360,child:jobs.isEmpty?const Text('No folder scans yet.'):ListView(children:[
       for(final j in jobs)ListTile(title:Text(j['root'] as String),subtitle:Text('${j['state']} · ${j['mode']} · ${j['added']} new · ${j['linked']} linked · ${j['errors']} errors (attempts)'),trailing:!busy&&['paused','interrupted','errors'].contains(j['state'])?const Icon(Icons.play_arrow):null,onTap:!busy&&['paused','interrupted','errors'].contains(j['state'])?()=>Navigator.pop(ctx,j):null)
     ])),
     actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   if(selected==null||!mounted||busy)return;
   final folder=selected['root'] as String;
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Retry this source?'),content:Text('Confirm this is the same authorized folder or drive: $folder. Previously committed photos will be deduplicated.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Retry'))]));
   if(approved==true&&mounted&&!busy){
     final id=selected['volume_id'] as String?;
     if(id==null){await importDirectory(folder,resumeJob:selected['id'] as int,previousMode:selected['mode'] as String);return;}
     final current=await discoverVolumes();
     final matching=current.values.where((v)=>v.identity==id).toList();
     if(matching.length!=1){message('Reconnect the authorized drive before retrying.');return;}
     await importDirectory(matching.single.path,resumeJob:selected['id'] as int,previousMode:selected['mode'] as String,expectedVolume:id);
   }
 }
 Future<void> toggleAuto(bool value)async{try{if(value&&mobile){final permission=await PhotoManager.requestPermissionExtend();if(!permission.hasAccess){message('Photo permission required');return;}}if(!mounted)return;setState(()=>auto=value);await cat.setting('auto',value?'1':'0');if(value){await observe();await scanLibrary(prompt:false);}else if(mobile){PhotoManager.removeChangeCallback(changed);await PhotoManager.stopChangeNotify();}}catch(e){message('Automatic indexing unavailable: $e');}}
 Future<void> rebuildMetadata()async{
   if(busy||!mounted)return;
   setState((){busy=true;cancel=false;});
   int processed=0,unavailable=0;
   var cursor='';
   try{
     while(!cancel&&mounted){
       final batch=await cat.pendingMetadata(after:cursor);
       if(batch.isEmpty)break;
       for(final item in batch){
         if(cancel||!mounted)break;
         cursor=item['id'] as String;
         final file=await cat.resolveOriginal(item);
         if(file==null||!await cat.indexMetadata(file,cursor,item['name'] as String)){unavailable++;}else{processed++;}
         if((processed+unavailable)%20==0)message('Metadata: $processed indexed · $unavailable unavailable');
       }
     }
     message((cancel?'Paused':'Metadata pass finished')+': $processed indexed · $unavailable unavailable');
   }catch(e){message('Metadata pass interrupted: $e');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 Future<void> buildVisualIndex()async{
   if(busy||!mounted)return;
   setState((){busy=true;cancel=false;});
   var cursor='';int indexed=0,skipped=0;
   try{
     while(mounted&&!cancel){
       final rows=await cat.pendingVisual(after:cursor);
       if(rows.isEmpty)break;
       for(final row in rows){
         if(cancel||!mounted)break;
         cursor=row['id'] as String;
         if(await cat.indexVisual(cursor)){indexed++;}else{skipped++;}
         if((indexed+skipped)%20==0)message('Visual index: $indexed indexed · $skipped without usable previews');
       }
     }
     message((cancel?'Paused':'Visual index finished')+': $indexed indexed · $skipped skipped');
   }catch(e){message('Visual indexing interrupted: $e');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 String logicalBytes(int bytes)=>bytes>=1073741824?(bytes/1073741824).toStringAsFixed(2)+' GiB':bytes>=1048576?(bytes/1048576).toStringAsFixed(2)+' MiB':bytes>=1024?(bytes/1024).toStringAsFixed(1)+' KiB':bytes.toString()+' bytes';
 Future<void> showDuplicateInventory()async{
   if(!mounted||busy)return;
   final inventory=DuplicateInventory(cat);var offset=0;
   while(mounted&&!busy){
     final rows=await inventory.page(offset:offset);
     if(!mounted||busy)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Exact-copy inventory'),content:SizedBox(width:560,height:420,child:Column(children:[
       const Text('Catalog links share a SHA-256 identity; they do not necessarily represent separate files. Verify a group to inspect accessible paths. This is read-only.'),
       Expanded(child:rows.isEmpty?const Center(child:Text('No matching catalog links.')):ListView.builder(itemCount:rows.length>40?40:rows.length,itemBuilder:(_,i){
         final row=rows[i];return ListTile(leading:Image.file(File(cat.thumb(row['id'] as String)),width:48,height:48,fit:BoxFit.cover,cacheWidth:160,errorBuilder:(_,__,___)=>const Icon(Icons.image_outlined)),title:Text(row['name'] as String),subtitle:Text(logicalBytes(row['bytes'] as int)+' · '+row['links'].toString()+' source links · '+row['refs'].toString()+' external paths'),onTap:()=>Navigator.pop(ctx,'verify:'+i.toString()));
       })),
       Row(mainAxisAlignment:MainAxisAlignment.center,children:[IconButton(tooltip:'Previous groups',onPressed:offset==0?null:()=>Navigator.pop(ctx,'previous'),icon:const Icon(Icons.chevron_left)),Text('Page '+(offset~/40+1).toString()),IconButton(tooltip:'Next groups',onPressed:rows.length<=40?null:()=>Navigator.pop(ctx,'next'),icon:const Icon(Icons.chevron_right))])
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted||busy)return;
     if(action=='next'){offset+=40;continue;}
     if(action=='previous'){offset=offset>=40?offset-40:0;continue;}
     if(!action.startsWith('verify:'))continue;
     final row=rows[int.parse(action.substring(7))];
     final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Verify original copies?'),content:const Text('Read and hash up to 100 previously registered external paths and the managed copy. Cloud providers may download placeholders. Files are never modified.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Verify'))]));
     if(approved!=true||!mounted||busy)continue;
     setState((){busy=true;cancel=false;});
     CopyInventory? report;
     try{report=await inventory.verify(row,cancelled:()=>cancel||!mounted,progress:(count)=>message('Verified or checked '+count.toString()+' paths'));}
     catch(e){message('Copy verification interrupted: '+e.runtimeType.toString());}
     finally{if(mounted)setState(()=>busy=false);}
     if(!mounted||report==null)return;
     final result=report;
     await showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:Text(row['name'] as String),content:SizedBox(width:560,height:430,child:ListView(children:[
       Text(result.verified.toString()+' verified distinct canonical paths'),
       Text('Logical redundant bytes: '+logicalBytes(result.logicalRedundantBytes)),
       const Text('Not a disk-space savings estimate: hard links, shared extents, cloud storage and compression are not measured.'),
       if(result.partial)const Text('Partial verification: additional paths may remain.'),
       if(result.recommended!=null)ListTile(title:const Text('Preferred accessible original'),subtitle:Text(result.recommended!.path),leading:const Icon(Icons.check_circle_outline)),
       for(final copy in result.paths)ListTile(title:Text(copy.managed?'Managed original':'External path'),subtitle:Text(copy.path),trailing:Text(copy.status))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   }
 }
 Future<void> showVisualReview()async{
   String decision='pending';var offset=0;
   while(mounted){
     final rows=await cat.visualReview(decision:decision,limit:41,offset:offset);
     if(!mounted)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:Text('Visual matches · '+decision),
       content:SizedBox(width:560,height:440,child:Column(children:[
         Wrap(spacing:6,children:[for(final state in ['pending','similar','distinct'])ChoiceChip(label:Text(state),selected:decision==state,onSelected:(_)=>Navigator.pop(ctx,'filter:'+state))]),
         const Text('Suggestions only. Higher pixel count is a review hint, not proof of image quality. No photos are deleted or merged.'),
         Expanded(child:rows.isEmpty?const Center(child:Text('No matches in this review category.')):ListView.builder(itemCount:rows.length>40?40:rows.length,itemBuilder:(context,i){
           final row=rows[i];
           Widget preview(String side)=>Expanded(child:Column(children:[
             Image.file(File(cat.thumb(row[side] as String)),height:100,fit:BoxFit.contain,cacheWidth:320,errorBuilder:(_,__,___)=>const Icon(Icons.image_not_supported_outlined)),
             Text(row['name_'+side].toString(),maxLines:2,overflow:TextOverflow.ellipsis),
             Text(logicalBytes(row['bytes_'+side] as int)),
             if(row['width_'+side]!=null&&row['height_'+side]!=null)Text(row['width_'+side].toString()+' × '+row['height_'+side].toString()),
             if(row['favorite_'+side]==1)const Text('Favorite'),
             if(higherResolutionSide(row)==side)const Text('Higher resolution')
           ]));
           return Card(child:Padding(padding:const EdgeInsets.all(8),child:Column(children:[
             Row(children:[preview('a'),preview('b')]),
             Text('Fingerprint distance: '+row['distance'].toString()+' / 64'),
             Wrap(spacing:8,children:[for(final state in ['similar','distinct','pending'])if(state!=decision)TextButton(onPressed:()=>Navigator.pop(ctx,'review:$i:$state'),child:Text(state=='similar'?'Mark similar':state=='distinct'?'Keep distinct':'Review again'))])
           ])));
         })),
         Row(mainAxisAlignment:MainAxisAlignment.center,children:[IconButton(tooltip:'Previous pairs',onPressed:offset==0?null:()=>Navigator.pop(ctx,'previous'),icon:const Icon(Icons.chevron_left)),Text('Page '+(offset~/40+1).toString()),IconButton(tooltip:'Next pairs',onPressed:rows.length<=40?null:()=>Navigator.pop(ctx,'next'),icon:const Icon(Icons.chevron_right))])
       ])),actions:[TextButton(onPressed:busy?null:()=>Navigator.pop(ctx,'exact'),child:const Text('Exact copies')),TextButton(onPressed:busy?null:()=>Navigator.pop(ctx,'index'),child:const Text('Index existing photos')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted)return;
     if(action=='index'){await buildVisualIndex();continue;}
     if(action=='exact'){await showDuplicateInventory();continue;}
     if(action=='next'){offset+=40;continue;}
     if(action=='previous'){offset=offset>=40?offset-40:0;continue;}
     if(action.startsWith('filter:')){decision=action.substring(7);offset=0;continue;}
     final parts=action.split(':');
     if(parts.length==3&&parts[0]=='review'){
       final row=rows[int.parse(parts[1])];
       await cat.reviewVisual(row['a'] as String,row['b'] as String,parts[2]);offset=0;
     }
   }
 }
 Future<String?> personName(String title,{String initial=''}) async {
   final controller=TextEditingController(text:initial);
   try{return await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:Text(title),content:TextField(controller:controller,autofocus:true,maxLength:120,decoration:const InputDecoration(labelText:'Person name')),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,controller.text.trim()),child:const Text('Save'))]));}finally{controller.dispose();}
 }
 Future<int?> choosePerson()async{
   final people=await cat.people();if(!mounted)return null;
   final choice=await showDialog<int>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Choose a person'),content:SizedBox(width:400,height:300,child:ListView(children:[for(final p in people)ListTile(title:Text(p['name'] as String),onTap:()=>Navigator.pop(ctx,p['id'] as int))])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,-1),child:const Text('New person'))]));
   if(choice!=-1)return choice;
   if(!mounted)return null;
   final name=await personName('New person');
   if(name==null||name.isEmpty)return null;
   try{return await cat.addPerson(name);}catch(e){message('Name already exists or is invalid.');return null;}
 }
 Future<void> scanFaces()async{
   if(!faceDetectionSupported||busy||!mounted)return;
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Detect faces locally?'),content:const Text('Analyze cached previews on this device. Faces will remain unnamed until you confirm a person. No photo or face data is uploaded.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Detect faces'))]));
   if(approved!=true||!mounted||busy)return;
   setState((){busy=true;cancel=false;});
   LocalFaceDetector? detector;
   var cursor='';int done=0,skipped=0,found=0;
   try{
     detector=LocalFaceDetector();
     while(mounted&&!cancel){
       final rows=await cat.pendingFaces(after:cursor);
       if(rows.isEmpty)break;
       for(final row in rows){
         if(cancel||!mounted)break;
         cursor=row['id'] as String;
         try{
           final file=File(cat.thumb(cursor));
           if(!await file.exists()){skipped++;continue;}
           final boxes=await detector.detect(file);
           await cat.storeDetectedFaces(cursor,boxes,'mlkit-preview-v1');
           done++;found+=boxes.length;
         }catch(e){skipped++;debugPrint('Face detection deferred: $e');}
         if((done+skipped)%10==0)message('Faces: $done photos · $found detected · $skipped skipped');
       }
     }
     message((cancel?'Paused':'Face scan finished')+': $done photos · $found faces · $skipped skipped');
   }catch(e){message('Face scan interrupted: $e');}
   finally{try{await detector?.close();}finally{if(mounted){setState(()=>busy=false);await refresh();}}}
 }
 Future<void> editPhotoPeople(Map<String,Object?> item)async{
   final photo=item['id'] as String;
   while(mounted){
     final faces=await cat.facesFor(photo);
     if(!mounted)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('People in this photo'),content:SizedBox(width:450,height:420,child:ListView(children:[
       Image.file(File(cat.thumb(photo)),height:160,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.image_not_supported)),
       for(final f in faces)ListTile(
         leading:f['x']==null?const Icon(Icons.person_outline):_facePreview(photo,f),
         title:Text(f['ignored']==1?'Ignored':(f['name'] as String? ?? 'Unnamed face')),
         subtitle:Text(f['origin']=='manual'?'Manual photo tag':'Detected face'),
         onTap:()=>Navigator.pop(ctx,'assign:'+f['id'].toString()),
         trailing:PopupMenuButton<String>(onSelected:(v)=>Navigator.pop(ctx,v+':'+f['id'].toString()),itemBuilder:(_)=>[const PopupMenuItem(value:'clear',child:Text('Remove assignment')),if(f['origin']=='detected')const PopupMenuItem(value:'ignore',child:Text('Ignore face')),if(f['origin']=='manual')const PopupMenuItem(value:'remove',child:Text('Remove tag'))])),
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),FilledButton(onPressed:()=>Navigator.pop(ctx,'manual'),child:const Text('Tag person'))]));
     if(action==null||!mounted)return;
     if(action=='manual'){final id=await choosePerson();if(id!=null)await cat.addManualFace(photo,id);continue;}
     final parts=action.split(':');if(parts.length!=2)continue;
     final id=int.parse(parts[1]);
     if(parts[0]=='assign'){final person=await choosePerson();if(person!=null)await cat.assignFace(id,person);}
     if(parts[0]=='clear')await cat.assignFace(id,null);
     if(parts[0]=='ignore')await cat.assignFace(id,null,ignored:true);
     if(parts[0]=='remove')await cat.removeFace(id);
   }
 }
 Widget _facePreview(String photo,Map<String,Object?> face){
   final x=(face['x'] as num).toDouble(),y=(face['y'] as num).toDouble(),w=(face['w'] as num).toDouble(),h=(face['h'] as num).toDouble();
   return SizedBox(width:64,height:64,child:Stack(fit:StackFit.expand,children:[
     Image.file(File(cat.thumb(photo)),fit:BoxFit.fill,errorBuilder:(_,__,___)=>const Icon(Icons.person_outline)),
     Positioned(left:x*64,top:y*64,width:w*64,height:h*64,child:Container(decoration:BoxDecoration(border:Border.all(color:Colors.amber,width:2))))
   ]));
 }
 Future<void> generateIdentityIndex()async{
   if(!embeddingSupported||busy||!mounted)return;
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Local identity model'),content:const Text('Select a trusted, licensed face embedding TFLite model: float32 RGB 112×112, normalized to -1…1, with 128, 192 or 512 outputs. The model runs locally. Suggestions require your confirmation; nothing is uploaded.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Select model'))]));
   if(approved!=true||!mounted||busy)return;
   final picked=await FilePicker.pickFiles(type:FileType.custom,allowedExtensions:['tflite']);
   final path=picked?.files.single.path;
   if(path==null||!mounted||busy)return;
   setState((){busy=true;cancel=false;});
   LocalEmbeddingModel? engine;
   int done=0,skipped=0,cursor=0;
   try{
     engine=await LocalEmbeddingModel.open(File(path));
     await cat.setting('identityModel',engine.fingerprint);
     while(mounted&&!cancel){
       final rows=await cat.pendingEmbeddings(engine.fingerprint,after:cursor);
       if(rows.isEmpty)break;
       for(final face in rows){
         if(cancel||!mounted)break;
         cursor=face['id'] as int;
         try{
           final vector=await engine.embed(File(cat.thumb(face['photo'] as String)),face);
           await cat.storeEmbedding(cursor,engine.fingerprint,vector);
           done++;
         }catch(e){skipped++;debugPrint('Face embedding deferred: $e');}
         if((done+skipped)%10==0)message('Identity index: $done embedded · $skipped skipped');
         await Future<void>.delayed(Duration.zero);
       }
     }
     message((cancel?'Paused':'Identity index finished')+': $done embedded · $skipped skipped');
   }catch(e){message('Identity model unavailable: $e');}
   finally{try{engine?.close();}finally{if(mounted){setState(()=>busy=false);await refresh();}}}
 }
 Future<void> showIdentitySuggestions()async{
   if(busy||!mounted)return;
   final model=await cat.readSetting('identityModel');
   if(model==null){message('Generate the local identity index first.');return;}
   int cursor=0;
   while(mounted&&!busy){
     final rows=await cat.identitySuggestions(model,after:cursor);
     if(!mounted)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Review identity suggestions'),
       content:SizedBox(width:480,height:420,child:ListView(children:[
         const Text('Confirm only people you recognize. Similarity is not a probability. Name at least one detected face per person first.'),
         for(final r in rows)ListTile(
           leading:_facePreview(r['photo'] as String,r),
           title:Text(r['suggested_name'] as String? ?? 'No confident match'),
           subtitle:Text(r['score']==null?'Assign manually': 'Cosine similarity '+(r['score'] as num).toStringAsFixed(3)),
           onTap:()=>Navigator.pop(ctx,'manual:'+r['id'].toString()),
           trailing:r['suggested_person']==null?null:Row(mainAxisSize:MainAxisSize.min,children:[
             IconButton(tooltip:'Confirm',icon:const Icon(Icons.check),onPressed:()=>Navigator.pop(ctx,'accept:'+r['id'].toString())),
             IconButton(tooltip:'Reject',icon:const Icon(Icons.close),onPressed:()=>Navigator.pop(ctx,'reject:'+r['id'].toString()))
           ]))
       ])),
       actions:[TextButton(onPressed:cursor==0?null:()=>Navigator.pop(ctx,'first'),child:const Text('First page')),TextButton(onPressed:rows.length<30?null:()=>Navigator.pop(ctx,'next'),child:const Text('Next page')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted)return;
     if(action=='first'){cursor=0;continue;}
     if(action=='next'){cursor=rows.last['id'] as int;continue;}
     final parts=action.split(':');if(parts.length!=2)continue;
     final face=int.parse(parts[1]),row=rows.firstWhere((r)=>r['id']==face);
     if(parts[0]=='accept'){
       // Recalculate the suggestion before assigning; never accept a stale match.
       final fresh=await cat.identitySuggestions(model,after:face-1,limit:1);
       if(fresh.isNotEmpty&&fresh.single['id']==face&&fresh.single['suggested_person']==row['suggested_person'])await cat.assignFace(face,row['suggested_person'] as int);
     }
     if(parts[0]=='reject')await cat.rejectIdentity(face,row['suggested_person'] as int);
     if(parts[0]=='manual'){final person=await choosePerson();if(person!=null)await cat.assignFace(face,person);}
     await refresh();
   }
 }
 Future<void> eraseIdentityIndex()async{
   if(busy||!mounted)return;
   final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Erase biometric embeddings?'),content:const Text('Deletes all stored face vectors, proposed groups and rejected suggestions. Confirmed names, tags and photographs remain.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Erase'))]));
   if(ok==true&&!busy&&mounted){await cat.clearEmbeddings();message('Identity index erased.');}
 }
 Future<void> buildUnknownClusters()async{
   if(busy||!mounted)return;
   final model=await cat.readSetting('identityModel');
   if(model==null){message('Generate the local identity index first.');return;}
   if(busy||!mounted)return;
   setState((){busy=true;cancel=false;});
   int cursor=0,examined=0,created=0;
   try{
     await cat.unknownClusters(model);
     while(mounted&&!cancel){
       final rows=await cat.unknownClusterCandidates(model,after:cursor);
       if(rows.isEmpty)break;
       cursor=rows.last['id'] as int;
       created+=await cat.groupClusterWindow(model,rows);
       examined+=rows.length;
       message('Grouping: $examined faces · $created new groups');
       await Future<void>.delayed(Duration.zero);
     }
     message((cancel?'Paused':'Grouping finished')+': $created proposed groups · $examined faces examined');
   }catch(e){message('Grouping interrupted: $e');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 Future<void> reviewUnknownCluster(int id)async{
   while(mounted&&!busy){
     final faces=await cat.clusterFaces(id);
     if(!mounted||faces.length<2)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:Text('Review group $id'),
       content:SizedBox(width:480,height:420,child:ListView(children:[
         const Text('Check every face before naming the group. Remove any incorrect match first.'),
         for(final face in faces)ListTile(
           leading:_facePreview(face['photo'] as String,face),
           title:Text(face['photo_name'].toString()),
           subtitle:const Text('Proposed recurring face'),
           trailing:IconButton(tooltip:'Separate this face',icon:const Icon(Icons.call_split),onPressed:()=>Navigator.pop(ctx,'split:'+face['id'].toString())))
       ])),
       actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'reject'),child:const Text('Reject group')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),FilledButton(onPressed:()=>Navigator.pop(ctx,'name'),child:const Text('Confirm all'))]));
     if(action==null||!mounted)return;
     if(action.startsWith('split:')){await cat.rejectCluster(id,removeFace:int.parse(action.substring(6)));continue;}
     if(action=='reject'){await cat.rejectCluster(id);return;}
     if(action=='name'){
       final person=await choosePerson();
       if(person==null||!mounted)continue;
       try{await cat.confirmCluster(id,faces.map((f)=>f['id'] as int).toList(),person);await refresh();return;}
       catch(e){message('Group changed. Review again.');}
     }
   }
 }
 Future<void> showUnknownClusters()async{
   if(busy||!mounted)return;
   final model=await cat.readSetting('identityModel');
   if(model==null){message('Generate the local identity index first.');return;}
   int cursor=0;
   while(mounted&&!busy){
     final groups=await cat.unknownClusters(model,after:cursor);
     if(!mounted)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Recurring unnamed faces'),
       content:SizedBox(width:450,height:380,child:ListView(children:[
         const Text('Proposed local groups, not confirmed identities.'),
         if(groups.isEmpty)const ListTile(title:Text('No groups on this page.')),
         for(final group in groups)ListTile(leading:const Icon(Icons.groups_outlined),title:Text('Group '+group['id'].toString()),subtitle:Text(group['count'].toString()+' faces to review'),onTap:()=>Navigator.pop(ctx,'open:'+group['id'].toString()))
       ])),
       actions:[TextButton(onPressed:cursor==0?null:()=>Navigator.pop(ctx,'first'),child:const Text('First page')),TextButton(onPressed:groups.length<30?null:()=>Navigator.pop(ctx,'next'),child:const Text('Next page')),TextButton(onPressed:()=>Navigator.pop(ctx,'build'),child:const Text('Find groups')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted)return;
     if(action=='build'){await buildUnknownClusters();cursor=0;continue;}
     if(action=='first'){cursor=0;continue;}
     if(action=='next'){cursor=groups.last['id'] as int;continue;}
     if(action.startsWith('open:')){await reviewUnknownCluster(int.parse(action.substring(5)));}
   }
 }
 Future<void> showPeople()async{
   while(mounted){
     final people=await cat.people(),unassigned=await cat.unassignedFaces();if(!mounted)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('People collections'),content:SizedBox(width:460,height:400,child:ListView(children:[
       if(embeddingSupported)ListTile(leading:const Icon(Icons.memory),title:const Text('Generate identity index'),onTap:busy?null:()=>Navigator.pop(ctx,'embed')),ListTile(leading:const Icon(Icons.groups_outlined),title:const Text('Recurring unnamed faces'),onTap:busy?null:()=>Navigator.pop(ctx,'clusters')),ListTile(leading:const Icon(Icons.fact_check_outlined),title:const Text('Review identity suggestions'),onTap:busy?null:()=>Navigator.pop(ctx,'suggest')),ListTile(leading:const Icon(Icons.delete_outline),title:const Text('Erase biometric embeddings'),onTap:busy?null:()=>Navigator.pop(ctx,'erase')),ListTile(leading:const Icon(Icons.face),title:const Text('Unnamed faces'),trailing:Text('$unassigned'),onTap:()=>Navigator.pop(ctx,'unassigned')),
       for(final p in people)ListTile(title:Text(p['name'] as String),subtitle:Text(p['count'].toString()+' photos'),onTap:()=>Navigator.pop(ctx,'open:'+p['id'].toString()),trailing:PopupMenuButton<String>(onSelected:(v)=>Navigator.pop(ctx,v+':'+p['id'].toString()),itemBuilder:(_)=>const [PopupMenuItem(value:'rename',child:Text('Rename')),PopupMenuItem(value:'merge',child:Text('Merge into another person')),PopupMenuItem(value:'forget',child:Text('Remove person'))]))
     ])),actions:[if(faceDetectionSupported)TextButton(onPressed:busy?null:()=>Navigator.pop(ctx,'detect'),child:const Text('Detect faces')),TextButton(onPressed:()=>Navigator.pop(ctx,'new'),child:const Text('New person')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted)return;
     if(action=='detect'){await scanFaces();continue;}
     if(action=='embed'){await generateIdentityIndex();continue;}
     if(action=='suggest'){await showIdentitySuggestions();continue;}
     if(action=='clusters'){await showUnknownClusters();continue;}
     if(action=='erase'){await eraseIdentityIndex();continue;}
     if(action=='new'){final name=await personName('New person');if(name!=null&&name.isNotEmpty){try{await cat.addPerson(name);}catch(e){message('Name already exists or is invalid.');}}continue;}
     if(action=='unassigned'){select('unassigned-faces');return;}
     final parts=action.split(':');if(parts.length!=2)continue;
     final id=int.parse(parts[1]),person=people.firstWhere((p)=>p['id']==id);
     if(parts[0]=='open'){select('person:$id');return;}
     if(parts[0]=='rename'){final name=await personName('Rename person',initial:person['name'] as String);if(name!=null&&name.isNotEmpty){try{await cat.renamePerson(id,name);}catch(e){message('Name already exists or is invalid.');}}}
     if(parts[0]=='merge'){final target=await choosePerson();if(target!=null&&target!=id&&mounted){final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Merge people?'),content:const Text('Move all assignments to the selected person. Photos are not changed.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Merge'))]));if(ok==true)await cat.mergePeople(id,target);}}
     if(parts[0]=='forget'){final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Remove person?'),content:const Text('Remove the name and return their face assignments to unnamed. Photos are preserved.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Remove'))]));if(ok==true)await cat.removePerson(id);}
   }
 }
 Future<void> indexContent({required bool useModel})async{
   if(busy||!mounted)return;
   if(useModel&&!contentModelSupported){message('Visual content labeling is available on Android and iOS.');return;}
   if(useModel){
     final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Classify photographs locally?'),content:const Text('The bundled image labeler analyzes cached previews. Results are suggestions and can be hidden. No photographs are uploaded.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Classify'))]));
     if(approved!=true||!mounted||busy)return;
   }
   setState((){busy=true;cancel=false;});
   LocalContentLabeler? engine;
   var cursor='';int done=0,skipped=0;
   try{
     if(useModel)engine=LocalContentLabeler();
     final source=useModel?modelSource:rulesSource;
     while(mounted&&!cancel){
       final rows=await cat.pendingContent(source,after:cursor);
       if(rows.isEmpty)break;
       for(final row in rows){
         if(cancel||!mounted)break;
         cursor=row['id'] as String;
         try{
           if(useModel){final labels=await engine!.classify(File(cat.thumb(cursor)));await cat.storeContentLabels(cursor,source,labels);}
           else if(!await cat.indexRuleLabels(cursor,row['name'] as String)){skipped++;continue;}
           done++;
         }catch(e){skipped++;debugPrint('Content classification deferred: $e');}
         if((done+skipped)%20==0)message('Content: $done processed · $skipped skipped');
         await Future<void>.delayed(Duration.zero);
       }
     }
     message((cancel?'Paused':'Content indexing finished')+': $done processed · $skipped skipped');
   }catch(e){message('Content indexing interrupted: $e');}
   finally{try{await engine?.close();}finally{if(mounted){setState(()=>busy=false);await refresh();}}}
 }
 Future<void> reviewContent(String photo)async{
   while(mounted&&!busy){
     final rows=await cat.contentFor(photo);
     if(!mounted)return;
     final action=await showDialog<Map<String,Object?>>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Automatic labels'),content:SizedBox(width:450,height:340,child:ListView(children:[
       const Text('Automatic suggestions are separate from your own tags. Hide an incorrect label to exclude it from search and collections.'),
       if(rows.isEmpty)const ListTile(title:Text('No automatic labels yet.')),
       for(final r in rows)ListTile(title:Text(r['label'].toString()),subtitle:Text(r['source']==rulesSource?'Metadata / filename rule':'Visual model · score '+(r['score'] as num).toStringAsFixed(2)),trailing:IconButton(tooltip:r['hidden']==1?'Restore label':'Hide label',icon:Icon(r['hidden']==1?Icons.visibility_off:Icons.visibility),onPressed:()=>Navigator.pop(ctx,r)))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted)return;
     await cat.setContentHidden(photo,action['label'] as String,action['hidden']!=1);
     await refresh();
   }
 }
 Future<void> showContentCollections()async{
   while(mounted&&!busy){
     final rows=await cat.contentCollections();
     if(!mounted)return;
     final picked=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Content collections'),content:SizedBox(width:480,height:400,child:ListView(children:[
       const Text('Organized automatically by metadata and optional on-device visual classification.'),
       if(rows.isEmpty)const ListTile(title:Text('No content labels yet. Index your library first.')),
       for(final row in rows)ListTile(title:Text(row['label'].toString()),trailing:Text(row['count'].toString()),onTap:()=>Navigator.pop(ctx,'content:'+row['label'].toString()))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'rules'),child:const Text('Index metadata tags')),if(contentModelSupported)TextButton(onPressed:()=>Navigator.pop(ctx,'model'),child:const Text('Classify images')),TextButton(onPressed:()=>Navigator.pop(ctx,'clear'),child:const Text('Clear visual labels')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(picked==null||!mounted)return;
     if(picked=='rules'){await indexContent(useModel:false);continue;}
     if(picked=='model'){await indexContent(useModel:true);continue;}
     if(picked=='clear'){
       final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Clear visual labels?'),content:const Text('Deletes model-generated tags and scan markers. Personal tags, metadata labels and corrections remain.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Clear'))]));
       if(ok==true&&!busy&&mounted){await cat.clearModelLabels();await refresh();}
       continue;
     }
     select(picked);return;
   }
 }
 Future<void> indexOcr()async{
   if(busy||!mounted)return;
   final controller=TextEditingController(text:await cat.readSetting('ocrLanguages')??'eng');
   if(!mounted){controller.dispose();return;}
   String? languages;
   try{
     languages=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Recognize text locally'),
       content:Column(mainAxisSize:MainAxisSize.min,children:[
         const Text('Scan verified original images at up to 2048 pixels. Extracted text is stored locally and becomes searchable. No images or text are uploaded.'),
         if(desktopOcr)TextField(controller:controller,decoration:const InputDecoration(labelText:'Installed Tesseract languages',hintText:'eng+ind+ara')),
         if(mobileOcr)const Text('Mobile engine: Latin-script recognition.')
       ]),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,mobileOcr?'eng':controller.text.trim()),child:const Text('Recognize'))]));
   }finally{controller.dispose();}
   if(languages==null||busy||!mounted)return;
   if(!validOcrLanguages(languages)){message('Invalid language codes. Use installed Tesseract codes such as eng+ind.');return;}
   setState((){busy=true;cancel=false;});
   LocalOcr? engine;Directory? temp;int done=0,skipped=0;var cursor='';
   try{
     engine=LocalOcr(languages:languages);
     await cat.setting('ocrLanguages',languages);
     temp=await createPrivateStage(await libraryHome(),'ocr');
     while(mounted&&!cancel){
       final rows=await cat.pendingOcr(engine.source,after:cursor);
       if(rows.isEmpty)break;
       for(final item in rows){
         if(cancel||!mounted)break;
         cursor=item['id'] as String;
         final input=File(p.join(temp.path,'input.jpg'));
         try{
           final original=await cat.resolveOriginal(item);
           if(original==null){skipped++;continue;}
           final data=await makeThumb(original.path,cursor,maxEdge:2048);
           if(data==null){skipped++;continue;}
           await input.writeAsBytes(data,flush:true);
           final text=await engine.recognize(input);
           await cat.storeOcr(cursor,engine.source,text);
           done++;
         }on ProcessException{rethrow;}catch(e){skipped++;debugPrint('OCR deferred: '+e.runtimeType.toString());}
         finally{try{if(await input.exists())await input.delete();}catch(_){}}
         if((done+skipped)%5==0)message('OCR: $done processed · $skipped deferred');
         await Future<void>.delayed(Duration.zero);
       }
     }
     message((cancel?'Paused':'OCR pass finished')+': $done processed · $skipped deferred');
   }catch(e){message('OCR unavailable. On desktop check Tesseract and installed language packs.');}
   finally{
     try{await engine?.close();}catch(_){}
     try{await temp?.delete(recursive:true);}catch(_){}
     if(mounted){setState(()=>busy=false);await refresh();}
   }
 }
 Future<void> reviewOcr(String photo)async{
   if(busy||!mounted)return;
   final row=await cat.textFor(photo);
   if(!mounted)return;
   if(row==null){message('No recognized text. Run OCR from Smart collections.');return;}
   final controller=TextEditingController(text:(row['corrected']??row['extracted']) as String);
   String? action;
   try{
     action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Recognized text'),
       content:SizedBox(width:550,child:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
         Text(row['hidden']==1?'Hidden from search':row['kind'].toString()+' · '+row['source'].toString()),
         TextField(controller:controller,maxLines:12,maxLength:maxOcrCharacters,decoration:const InputDecoration(labelText:'Recognized / corrected text'))
       ]))),
       actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'hide'),child:Text(row['hidden']==1?'Restore search':'Hide from search')),TextButton(onPressed:()=>Navigator.pop(ctx,'reset'),child:const Text('Reset correction')),TextButton(onPressed:()=>Navigator.pop(ctx,'copy'),child:const Text('Copy')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close')),FilledButton(onPressed:()=>Navigator.pop(ctx,'save'),child:const Text('Save correction'))]));
     if(!mounted||busy)return;
     if(action=='save')await cat.correctOcr(photo,controller.text);
     if(action=='reset')await cat.correctOcr(photo,null);
     if(action=='hide')await cat.hideOcr(photo,row['hidden']!=1);
     if(action=='copy')await Clipboard.setData(ClipboardData(text:controller.text));
     await refresh();
   }finally{controller.dispose();}
 }
 Future<void> showOcrCollections()async{
   while(mounted&&!busy){
     final rows=await cat.ocrCollections();
     if(!mounted)return;
     final picked=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Documents and recognized text'),content:SizedBox(width:460,height:340,child:ListView(children:[
       const Text('Document categories are suggestions inferred from recognized text.'),
       ListTile(title:const Text('All images with text'),onTap:()=>Navigator.pop(ctx,'ocr-all')),
       for(final row in rows)ListTile(title:Text(row['label'].toString()),trailing:Text(row['count'].toString()),onTap:()=>Navigator.pop(ctx,'ocr:'+row['label'].toString()))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'scan'),child:const Text('Recognize text')),TextButton(onPressed:()=>Navigator.pop(ctx,'erase'),child:const Text('Erase OCR index')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(picked==null||!mounted)return;
     if(picked=='scan'){await indexOcr();continue;}
     if(picked=='erase'){
       final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Erase OCR index?'),content:const Text('Remove extracted text, corrections and OCR categories from the active catalog. Originals and personal tags remain. This is not forensic erasure.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Erase'))]));
       if(ok==true&&!busy&&mounted){await cat.clearOcr();await refresh();}
       continue;
     }
     select(picked);return;
   }
 }
 Future<void> showTimeline()async{
   if(!mounted||busy)return;
   var kind='event',offset=0;
   while(mounted&&!busy){
     final rows=await cat.timelineGroups(kind,offset:offset,limit:61);
     if(!mounted||busy)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
       title:const Text('Timeline and events'),
       content:SizedBox(width:540,height:440,child:Column(children:[
         Wrap(spacing:4,children:[for(final item in {'event':'Events','month':'Months','day':'Days','place':'Areas'}.entries)ChoiceChip(label:Text(item.value),selected:kind==item.key,onSelected:(_)=>Navigator.pop(ctx,'kind:'+item.key))]),
         const Padding(padding:EdgeInsets.symmetric(vertical:8),child:Text('Suggested events use calendar day and a coarse GPS area. Without capture metadata, the file date is used. Areas are approximate, not named places.')),
         Expanded(child:rows.isEmpty?const Center(child:Text('No matching media. Index metadata first.')):ListView(children:[
           for(final row in rows.take(60))ListTile(title:Text(timelineLabel(kind,row['label'] as String)),subtitle:(row['fallback_count'] as int)>0?Text(row['fallback_count'].toString()+' use file date'):null,trailing:Text(row['count'].toString()),onTap:()=>Navigator.pop(ctx,'open:'+row['label'].toString()))
         ])),
         Row(mainAxisAlignment:MainAxisAlignment.center,children:[IconButton(tooltip:'Previous groups',onPressed:offset==0?null:()=>Navigator.pop(ctx,'previous'),icon:const Icon(Icons.chevron_left)),Text('Page '+(offset~/60+1).toString()),IconButton(tooltip:'Next groups',onPressed:rows.length<=60?null:()=>Navigator.pop(ctx,'next'),icon:const Icon(Icons.chevron_right))])
       ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'range'),child:const Text('Date range')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted||busy)return;
     if(action.startsWith('kind:')){kind=action.substring(5);offset=0;continue;}
     if(action=='next'){offset+=60;continue;}
     if(action=='previous'){offset=offset>=60?offset-60:0;continue;}
     if(action=='range'){
       final range=await showDateRangePicker(context:context,firstDate:DateTime(1800),lastDate:DateTime(DateTime.now().year+10,12,31));
       if(range==null||!mounted||busy)continue;
       String iso(DateTime value)=>value.toIso8601String().substring(0,10);
       search.text='after:'+iso(range.start)+' before:'+iso(range.end);
       select('all');return;
     }
     if(action.startsWith('open:')){search.clear();select(kind+':'+action.substring(5));return;}
   }
 }
 Future<void> showAlbumRules()async{
   while(mounted&&!busy){
     final rules=await readAlbumRules(cat.db),automatic=await albumRulesAutomatic(cat.db);
     if(!mounted||busy)return;
     final action=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Album automation'),content:SizedBox(width:520,height:420,child:ListView(children:[
       const Text('Rules add virtual memberships only. All conditions must match. Existing primary albums are preserved; no files are moved or deleted. Automatic rules run only for newly indexed originals.'),
       SwitchListTile(title:const Text('Automatically organize new imports'),value:automatic,onChanged:(_)=>Navigator.pop(ctx,'toggle')),
       for(final rule in rules)ListTile(title:Text(albums.firstWhere((a)=>a['id']==rule.album,orElse:()=>{'name':'Unavailable album'})['name'].toString()),subtitle:Text(rule.description),onTap:()=>Navigator.pop(ctx,'preview:'+rule.album),trailing:PopupMenuButton<String>(onSelected:(v)=>Navigator.pop(ctx,v+':'+rule.album),itemBuilder:(_)=>[const PopupMenuItem(value:'preview',child:Text('Preview and apply')),const PopupMenuItem(value:'edit',child:Text('Edit rule')),const PopupMenuItem(value:'delete',child:Text('Remove rule'))]))
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,'add'),child:const Text('Add rule')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
     if(action==null||!mounted||busy)return;
     try{
       if(action=='toggle'){await setAlbumRulesAutomatic(cat.db,!automatic);continue;}
       if(action=='add'){await editAlbumRule();continue;}
       final colon=action.indexOf(':');if(colon<0)continue;
       final verb=action.substring(0,colon),id=action.substring(colon+1),rule=rules.firstWhere((r)=>r.album==id);
       if(verb=='edit'){await editAlbumRule(existing:rule);continue;}
       if(verb=='delete'){
         final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Remove automation rule?'),content:const Text('Existing album memberships remain unchanged.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Remove'))]));
         if(confirmed==true&&mounted&&!busy)await deleteAlbumRule(cat.db,id);continue;
       }
       final preview=await previewAlbumRule(cat.db,rule);
       if(!mounted||busy)return;
       final confirmed=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:Text(preview.oversized?'More than 5,000 matches':preview.rows.length.toString()+' new album memberships'),content:SizedBox(width:440,height:320,child:ListView(children:[const Text('Preview of media not already in the album. Only the previewed identities will be considered. Existing memberships are preserved.'),for(final row in preview.rows.take(20))ListTile(dense:true,title:Text(row['name'] as String)),if(preview.rows.length>20)Text('Showing first 20 of '+preview.rows.length.toString()+(preview.oversized?'+ matches. Narrow the rule.':' matches.'))])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Close')),FilledButton(onPressed:preview.oversized||preview.rows.isEmpty?null:()=>Navigator.pop(ctx,true),child:const Text('Apply'))]));
       if(confirmed!=true||!mounted||busy)continue;
       setState((){busy=true;bulkApplying=true;});
       try{final count=await applyAlbumRule(cat.db,rule,preview);message('Rule applied: '+count.toString()+' new album memberships');await refresh();}
       finally{if(mounted)setState((){busy=false;bulkApplying=false;});}
     }catch(e){message('Album rule unavailable: '+e.runtimeType.toString());}
   }
 }
 Future<void> editAlbumRule({AlbumRule? existing})async{
   if(albums.isEmpty){message('Create an album before creating a rule.');return;}
   String? album=existing?.album;String type=existing?.type??'all';
   final filename=TextEditingController(text:existing?.nameContains??''),source=TextEditingController(text:existing?.sourceContains??'');
   try{
     final rule=await showDialog<AlbumRule>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,setLocal)=>AlertDialog(title:const Text('Album rule'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
       DropdownButtonFormField<String>(value:album,decoration:const InputDecoration(labelText:'Target album'),items:[for(final row in albums)DropdownMenuItem(value:row['id'] as String,child:Text(row['name'] as String))],onChanged:existing!=null?null:(v)=>setLocal(()=>album=v)),
       DropdownButtonFormField<String>(value:type,decoration:const InputDecoration(labelText:'Media type'),items:const [DropdownMenuItem(value:'all',child:Text('Any media')),DropdownMenuItem(value:'photo',child:Text('Photos')),DropdownMenuItem(value:'video',child:Text('Videos'))],onChanged:(v)=>setLocal(()=>type=v??'all')),
       TextField(controller:filename,maxLength:120,decoration:const InputDecoration(labelText:'Filename contains (optional)')),
       TextField(controller:source,maxLength:240,decoration:const InputDecoration(labelText:'Stored source identifier contains (optional)',hintText:'DCIM or gallery:')),
       const Text('One rule per album. Saving replaces its previous rule; preview before applying to existing items.')
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:album==null?null:(){final result=AlbumRule(album!,nameContains:filename.text.trim(),sourceContains:source.text.trim(),type:type);try{result.validate();Navigator.pop(ctx,result);}catch(_){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Choose a media type or enter a condition.')));}},child:const Text('Save rule'))])));
     if(rule!=null&&mounted&&!busy)await saveAlbumRule(cat.db,rule);
   }finally{filename.dispose();source.dispose();}
 }
 Future<void> showSmartCollections()async{
   final years=await cat.smartGroups('year'),cameras=await cat.smartGroups('camera');
   if(!mounted)return;
   final picked=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(
     title:const Text('Smart collections'),
     content:SizedBox(width:480,height:420,child:ListView(children:[
       ListTile(leading:const Icon(Icons.folder_special_outlined),title:const Text('Album automation'),onTap:busy?null:()=>Navigator.pop(ctx,'album-rules')),
       ListTile(leading:const Icon(Icons.calendar_month_outlined),title:const Text('Timeline and events'),onTap:()=>Navigator.pop(ctx,'timeline-browser')),
       ListTile(leading:const Icon(Icons.text_snippet_outlined),title:const Text('Documents and recognized text'),onTap:()=>Navigator.pop(ctx,'ocr-browser')),
       ListTile(leading:const Icon(Icons.video_library_outlined),title:const Text('Refresh video metadata / previews'),onTap:busy?null:()=>Navigator.pop(ctx,'refresh-videos')),
       ListTile(leading:const Icon(Icons.category_outlined),title:const Text('Content collections'),onTap:()=>Navigator.pop(ctx,'content-browser')),
       ListTile(title:const Text('Screenshots (filename match)'),onTap:()=>Navigator.pop(ctx,'screenshots')),
       ListTile(title:const Text('Photos with GPS'),onTap:()=>Navigator.pop(ctx,'located')),
       const ListTile(title:Text('Years')),
       for(final y in years)ListTile(title:Text(y['label'].toString()),trailing:Text(y['count'].toString()),onTap:()=>Navigator.pop(ctx,'year:'+y['label'].toString())),
       const ListTile(title:Text('Cameras')),
       for(final a in cameras)ListTile(title:Text(a['label'].toString()),trailing:Text(a['count'].toString()),onTap:()=>Navigator.pop(ctx,'camera:'+a['label'].toString())),
     ])),actions:[TextButton(onPressed:busy?null:()=>Navigator.pop(ctx,'rebuild'),child:const Text('Index existing photos')),TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   if(!mounted||picked==null)return;
   if(picked=='album-rules'){await showAlbumRules();return;}
   if(picked=='timeline-browser'){await showTimeline();return;}
   if(picked=='rebuild'){await rebuildMetadata();return;}
   if(picked=='content-browser'){await showContentCollections();return;}
   if(picked=='refresh-videos'){await refreshVideos();return;}
   if(picked=='ocr-browser'){await showOcrCollections();return;}
   select(picked);
 }
 bool handleLibraryShortcut(KeyEvent event){
   if(!desktop||!mounted||!ready||busy||libraryLocked.value||ModalRoute.of(context)?.isCurrent!=true)return false;
   final keyboard=HardwareKeyboard.instance;
   if(event is KeyDownEvent&&event.logicalKey==LogicalKeyboardKey.keyN&&(Platform.isMacOS?keyboard.isMetaPressed:keyboard.isControlPressed)&&!keyboard.isAltPressed){
     unawaited(addAlbum());return true;
   }
   return false;
 }
 Future<void> addAlbum()async{
   if(busy||!ready||libraryLocked.value||!mounted)return;
   var draft='';
   final name=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:const Text('New album'),content:TextField(autofocus:true,decoration:const InputDecoration(hintText:'Album name'),onChanged:(value)=>draft=value,onSubmitted:(value)=>Navigator.pop(ctx,value)),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,draft),child:const Text('Create'))]));
   if(name!=null&&mounted&&!busy&&!libraryLocked.value){try{await cat.addAlbum(name);await refresh();}catch(e){message('Album must have a unique, nonempty name.');}}
 }
 String durationLabel(Object? ms){
   if(ms is! num)return 'Unknown duration';
   final d=Duration(milliseconds:ms.toInt());
   final minutes=d.inMinutes.remainder(60).toString().padLeft(2,'0'),seconds=d.inSeconds.remainder(60).toString().padLeft(2,'0');
   return d.inHours>0?d.inHours.toString()+':'+minutes+':'+seconds:minutes+':'+seconds;
 }
 Future<void> refreshVideos()async{
   if(!mounted||busy)return;
   setState((){busy=true;cancel=false;});
   var cursor='';int done=0,skipped=0;
   try{
     while(mounted&&!cancel){
       final rows=await cat.pendingVideos(after:cursor);
       if(rows.isEmpty)break;
       for(final row in rows){
         if(cancel||!mounted)break;
         cursor=row['id'] as String;
         if(await cat.refreshVideo(row)){done++;}else{skipped++;}
         if((done+skipped)%10==0)message('Video index: $done checked · $skipped unavailable');
       }
     }
     message((cancel?'Paused':'Video indexing finished')+': $done checked · $skipped unavailable');
   }catch(e){message('Video indexing interrupted: $e');}
   finally{if(mounted){setState(()=>busy=false);await refresh();}}
 }
 Future<void> playVideo(Map<String,Object?> item)async{
   final file=await cat.resolveOriginal(item);
   if(!mounted)return;
   if(file==null){message('Video original unavailable or changed. Reconnect the source.');return;}
   if(inlineVideoSupported){
     await showDialog<void>(context:context,builder:(ctx)=>AlertDialog(title:Text(item['name'] as String),content:SizedBox(width:640,child:LocalVideoPreview(file:file)),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Close'))]));
   }else{
     try{if(!await openExternalVideo(file))message('No compatible external player is available.');}catch(e){message('Unable to open video: $e');}
   }
 }
 void toggleBulk(String id){
   if(busy||loadingPage)return;
   if(!bulkSelected.contains(id)&&bulkSelected.length>=maxBulkSelection){message('Selection limit: '+maxBulkSelection.toString());return;}
   setState((){selecting=true;if(!bulkSelected.remove(id))bulkSelected.add(id);});
 }
 void selectPage(){
   if(busy||loadingPage)return;
   setState((){selecting=true;for(final row in photos){if(bulkSelected.length>=maxBulkSelection)break;bulkSelected.add(row['id'] as String);}});
 }
 Future<void> editMetadata(Set<String> ids)async{
   if(!mounted||busy||ids.isEmpty)return;
   var dateMode='leave',gpsMode='leave';
   final capture=TextEditingController(),lat=TextEditingController(),lon=TextEditingController();
   MetadataPatch? patch;
   try{
     patch=await showDialog<MetadataPatch>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,local)=>AlertDialog(title:Text('Correct metadata · '+ids.length.toString()+' items'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
       const Text('Changes affect the local catalog only. Embedded metadata and original bytes are preserved. Reset restores the indexed original value. Hiding GPS does not erase GPS from the file.'),
       DropdownButtonFormField<String>(value:dateMode,decoration:const InputDecoration(labelText:'Capture date'),items:const [DropdownMenuItem(value:'leave',child:Text('Keep current')),DropdownMenuItem(value:'set',child:Text('Set corrected date')),DropdownMenuItem(value:'reset',child:Text('Reset to original'))],onChanged:(v)=>local(()=>dateMode=v??'leave')),
       if(dateMode=='set')TextField(controller:capture,decoration:const InputDecoration(labelText:'Camera-local date and time',hintText:'2024-06-10 14:30:00')),
       DropdownButtonFormField<String>(value:gpsMode,decoration:const InputDecoration(labelText:'Location'),items:const [DropdownMenuItem(value:'leave',child:Text('Keep current')),DropdownMenuItem(value:'set',child:Text('Set coordinates')),DropdownMenuItem(value:'hide',child:Text('Hide GPS in catalog')),DropdownMenuItem(value:'reset',child:Text('Reset to original'))],onChanged:(v)=>local(()=>gpsMode=v??'leave')),
       if(gpsMode=='set')...[
         TextField(controller:lat,keyboardType:const TextInputType.numberWithOptions(decimal:true,signed:true),decoration:const InputDecoration(labelText:'Latitude')),
         TextField(controller:lon,keyboardType:const TextInputType.numberWithOptions(decimal:true,signed:true),decoration:const InputDecoration(labelText:'Longitude'))
       ]
     ])),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:dateMode=='leave'&&gpsMode=='leave'?null:(){final value=MetadataPatch(dateMode:dateMode,locationMode:gpsMode,captured:capture.text.trim(),latitude:double.tryParse(lat.text.trim()),longitude:double.tryParse(lon.text.trim()));try{value.validate();Navigator.pop(ctx,value);}catch(_){ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Check date format and coordinate ranges.')));}},child:const Text('Continue'))])));
   }finally{capture.dispose();lat.dispose();lon.dispose();}
   if(patch==null||!mounted||busy)return;
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:const Text('Apply catalog corrections?'),content:Text('Apply selected corrections to '+ids.length.toString()+' items? This does not edit original media.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Apply'))]));
   if(approved!=true||!mounted||busy)return;
   setState((){busy=true;bulkApplying=true;});
   try{final count=await applyMetadataPatch(cat,ids,patch);if(mounted){setState((){bulkSelected.clear();selecting=false;resetPages();});message('Metadata corrected: '+count.toString()+' items');await refresh();}}
   catch(e){message('Metadata correction failed: '+e.runtimeType.toString());}
   finally{if(mounted)setState((){busy=false;bulkApplying=false;});}
 }
 Future<void> editSelected()async{
   if(busy||loadingPage||bulkSelected.isEmpty||!mounted)return;
   final selection=Set<String>.of(bulkSelected);
   final labels=view=='trash'?{'restore':'Restore selected'}:{'add-album':'Add to album','remove-album':'Remove from album','primary-album':'Set primary album','add-tags':'Add tags','remove-tags':'Remove tags','favorite':'Favorite','unfavorite':'Unfavorite','metadata':'Correct metadata','export':'Export selected','trash':'Move to trash'};
   final action=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(title:Text('Organize '+selection.length.toString()+' items'),children:[for(final entry in labels.entries)SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,entry.key),child:Padding(padding:const EdgeInsets.symmetric(vertical:8),child:Text(entry.value))),SimpleDialogOption(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel'))]));
   if(action==null||busy||!mounted)return;
   if(action=='metadata'){await editMetadata(selection);return;}
   if(action=='export'){await showExport(selection:selection);return;}
   String? album,tags;
   if(action.endsWith('-album')){
     if(albums.isEmpty){message('Create an album first.');return;}
     album=await showDialog<String>(context:context,builder:(ctx)=>SimpleDialog(title:const Text('Choose virtual album'),children:[for(final row in albums)SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,row['id'] as String),child:Text(row['name'] as String))]));
     if(album==null||busy||!mounted)return;
   }
   if(action.endsWith('-tags')){
     final controller=TextEditingController();
     try{tags=await showDialog<String>(context:context,builder:(ctx)=>AlertDialog(title:Text(labels[action]!),content:TextField(controller:controller,autofocus:true,decoration:const InputDecoration(labelText:'Comma-separated tags')),actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,controller.text),child:const Text('Continue'))]));}finally{controller.dispose();}
     if(tags==null||busy||!mounted)return;
   }
   final approved=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:Text(labels[action]!),content:Text('Apply to '+selection.length.toString()+' selected items? Original media files will not be changed.'),actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Apply'))]));
   if(approved!=true||busy||!mounted)return;
   setState((){busy=true;bulkApplying=true;});
   try{
     final result=await applyBulkEdit(cat,selection,action,album:album,tags:tags);
     if(!mounted)return;
     setState((){bulkSelected.clear();selecting=false;resetPages();});
     message('Bulk edit: '+result.changed.toString()+' changed · '+result.unchanged.toString()+' unchanged · '+result.skipped.toString()+' skipped');
     await refresh();
   }catch(e){message('Bulk edit rolled back: '+e.runtimeType.toString());}
   finally{if(mounted)setState((){busy=false;bulkApplying=false;});}
 }
 Future<void> openPhoto(Map<String,Object?> item)async{final id=item['id'] as String,groups=await cat.members(id);String? primary=item['primary_album'] as String?;final tags=TextEditingController(text:item['tags'] as String);final originalFile=await cat.resolveOriginal(item);if(!mounted){tags.dispose();return;}await showDialog<void>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,setLocal)=>AlertDialog(title:Text(item['name'] as String),content:SizedBox(width:500,child:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[if(item['video_id']!=null)Column(children:[Image.file(File(cat.thumb(id)),height:180,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.video_library_outlined,size:72)),Text(durationLabel(item['duration_ms'])),if(item['video_width']!=null&&item['video_height']!=null)Text(item['video_width'].toString()+' × '+item['video_height'].toString()),FilledButton.icon(onPressed:originalFile==null?null:()async{Navigator.pop(ctx);await playVideo(item);},icon:const Icon(Icons.play_arrow),label:const Text('Play video')),if(originalFile==null)const Text('Reconnect original source to play.')])else if(originalFile==null)Column(children:[Image.file(File(cat.thumb(id)),height:180,fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.image_not_supported_outlined)),const Text('Original unavailable or changed. Reconnect the source or rescan; cached preview may still be available.')])else Image.file(originalFile,height:220,fit:BoxFit.contain,cacheWidth:1000,errorBuilder:(_,__,___)=>const Text('Preview not supported; original is preserved.')),Text(item['bytes'].toString()+' bytes · SHA-256 '+id.substring(0,12)),if(item['captured']!=null)Text('Captured: '+item['captured'].toString()+(item['corrected_capture']!=null?' (catalog correction)':' (camera local time)')),if(item['corrected_gps']=='hide')const Text('GPS hidden in catalog; embedded GPS unchanged'),if(item['corrected_gps']=='set')const Text('GPS corrected in catalog'),if(item['make']!=null||item['model']!=null)Text('Camera: '+[item['make'],item['model']].whereType<String>().join(' ')),if(item['width']!=null&&item['height']!=null)Text(item['width'].toString()+' × '+item['height'].toString()+' · '+(item['format']?.toString()??'')),if(item['latitude']!=null&&item['longitude']!=null)Text('GPS: '+item['latitude'].toString()+', '+item['longitude'].toString()),if(item['screenshot']==1)const Text('Possible screenshot (filename match)'),TextField(controller:tags,decoration:const InputDecoration(labelText:'Tags')),const SizedBox(height:12),const Text('Virtual albums'),...albums.map((a){final aid=a['id'] as String;return CheckboxListTile(title:Text(a['name'] as String),value:groups.contains(aid),onChanged:(v)=>setLocal((){if(v==true){groups.add(aid);}else{groups.remove(aid);if(primary==aid)primary=null;}}));}),DropdownButton<String>(isExpanded:true,value:groups.contains(primary)?primary:'',items:[const DropdownMenuItem(value:'',child:Text('Automatic primary album')),...albums.where((a)=>groups.contains(a['id'])).map((a)=>DropdownMenuItem(value:a['id'] as String,child:Text(a['name'] as String)))],onChanged:(v)=>setLocal(()=>primary=v))]))),actions:[if(item['trashed']!=1)TextButton(onPressed:busy?null:()async{Navigator.pop(ctx);await editMetadata({id});},child:const Text('Metadata')),if(item['video_id']==null)TextButton(onPressed:()async{Navigator.pop(ctx);await reviewOcr(id);},child:const Text('Text')),if(item['video_id']==null)TextButton(onPressed:()async{Navigator.pop(ctx);await reviewContent(id);},child:const Text('Labels')),if(item['video_id']==null)TextButton(onPressed:()async{Navigator.pop(ctx);await editPhotoPeople(item);},child:const Text('People')),TextButton(onPressed:()async{await cat.flag(id,'favorite',item['favorite']!=1);if(ctx.mounted)Navigator.pop(ctx);},child:Text(item['favorite']==1?'Unfavorite':'Favorite')),TextButton(onPressed:()async{await cat.flag(id,'trashed',item['trashed']!=1);if(ctx.mounted)Navigator.pop(ctx);},child:Text(item['trashed']==1?'Restore':'Trash')),FilledButton(onPressed:()async{await cat.edit(id,groups,primary,tags.text);if(ctx.mounted)Navigator.pop(ctx);},child:const Text('Save'))])));tags.dispose();await refresh();}
 Future<void> showPreviewStorage()async{
   if(!mounted||busy||libraryLocked.value)return;
   int bytes,budget;
   try{bytes=await nativeCacheBytes(cat);budget=await nativeCacheBudget(cat);}catch(e){message('Preview storage unavailable: '+e.runtimeType.toString());return;}
   if(!mounted||busy||libraryLocked.value)return;
   final selected=await showDialog<int>(context:context,builder:(ctx)=>StatefulBuilder(builder:(ctx,local)=>AlertDialog(
    title:const Text('Preview storage'),
    content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
     Text('Cached previews: '+logicalBytes(bytes)),
     const Text('Choose a target and trim now. Oldest written previews are removed first only when an intact managed original is verified. Reference-only and damaged originals retain their previews. The target may not be achievable. Missing previews can be rebuilt in Maintenance queue.'),
     DropdownButton<int>(isExpanded:true,value:budget,items:[for(final value in nativeCacheBudgets)DropdownMenuItem(value:value,child:Text(value==0?'Unlimited':value.toString()+' MiB'))],onChanged:(v)=>local(()=>budget=v??0))
    ])),
    actions:[TextButton(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancel')),FilledButton(onPressed:()=>Navigator.pop(ctx,budget),child:const Text('Save and trim'))])));
   if(selected==null||!mounted||busy||libraryLocked.value)return;
   setState((){busy=true;cancel=false;});
   try{
    final result=await applyNativeCacheBudget(cat,selected,cancelled:()=>cancel||!mounted||!taskForeground||libraryLocked.value);
    PaintingBinding.instance.imageCache.clear();
    PaintingBinding.instance.imageCache.clearLiveImages();
    message((result.paused?'Preview trim paused':'Preview trim finished')+' · '+result.removed.toString()+' removed · '+logicalBytes(result.after)+' remaining · '+result.protectedCount.toString()+' protected/skipped'+(selected>0&&result.after>selected*1024*1024?' · target not reached':''));
    if(mounted)await refresh();
   }catch(e){message('Preview maintenance interrupted: '+e.runtimeType.toString());}
   finally{if(mounted)setState(()=>busy=false);}
 }
 void select(String v){searchTimer?.cancel();setState((){view=v;resetPages();bulkSelected.clear();selecting=false;});refresh();}
 @override Widget build(BuildContext context){
 if(!ready)return Scaffold(body:Center(child:Text(status)));
 final tools=<({String label,IconData icon,VoidCallback? action})>[
   (label:'Build information',icon:Icons.info_outline,action:()=>showAboutDialog(context:context,applicationName:'Mnemosyne',applicationVersion:'$mnemosyneVersion+$mnemosyneBuild · $buildChannel',children:[Text('Commit: $buildCommit'),Text('Catalog schema: ${Catalog.schema}')])),
   (label:'Media sources',icon:Icons.cloud_outlined,action:busy?null:showTrackedSources),
   (label:'Maintenance queue',icon:Icons.task_alt,action:busy?null:showTaskQueue),
   (label:'Preview storage',icon:Icons.storage_outlined,action:busy?null:showPreviewStorage),
   (label:'Lock settings',icon:Icons.lock_person_outlined,action:busy?null:configureLibraryLock),
   if(activeLockVerifier!=null)(label:'Lock library',icon:Icons.lock_outline,action:lockLibrary),
   (label:'Privacy controls',icon:Icons.privacy_tip_outlined,action:busy?null:showPrivacyControls),
   (label:'Backup and recovery',icon:Icons.backup_outlined,action:busy?null:backupTools),
   (label:'Scan history',icon:Icons.history,action:busy?null:showScanHistory),
   (label:'Review visual duplicates',icon:Icons.compare_outlined,action:busy?null:showVisualReview),
   (label:'People collections',icon:Icons.people_outline,action:busy?null:showPeople),
   (label:'Smart collections',icon:Icons.auto_awesome_mosaic_outlined,action:busy?null:showSmartCollections),
   (label:'New album',icon:Icons.create_new_folder_outlined,action:busy?null:addAlbum),
   (label:somnielProfile==null?'Somniel Login':'Somniel · '+somnielProfile!.label,icon:somnielProfile==null?Icons.login:Icons.account_circle_outlined,action:showSomnielLogin),
   (label:'Updates',icon:Icons.system_update_outlined,action:showUpdates)
 ];
 final compact=MediaQuery.sizeOf(context).width<1000;
 return Stack(children:[Scaffold(appBar:AppBar(title:const Text('Mnemosyne'),actions:[
   if(compact)PopupMenuButton<int>(tooltip:'Library tools',icon:const Icon(Icons.more_vert),onSelected:(index){if(!libraryLocked.value)tools[index].action?.call();},itemBuilder:(_)=>[for(var i=0;i<tools.length;i++)PopupMenuItem(value:i,enabled:tools[i].action!=null,child:Row(children:[Icon(tools[i].icon),const SizedBox(width:12),Flexible(child:Text(tools[i].label))]))])
   else for(final tool in tools)IconButton(tooltip:tool.label,icon:Icon(tool.icon),onPressed:tool.action),
IconButton(tooltip:'Import Photos',onPressed:busy?null:importDevicePhotos,icon:const Icon(Icons.add_photo_alternate_outlined)),PopupMenuButton<String>(tooltip:'Import options',enabled:!busy,onSelected:(v){if(v=='library')scanLibrary(prompt:true);if(v=='files')pickFiles();if(v=='folder')scanFolder();},itemBuilder:(_)=>[if(mobile)const PopupMenuItem(value:'library',child:Text('Scan device media')),const PopupMenuItem(value:'files',child:Text('Select media')),const PopupMenuItem(value:'folder',child:Text('Select folder / drive'))],icon:const Icon(Icons.more_vert))]),body:SafeArea(child:Column(children:[Padding(padding:const EdgeInsets.symmetric(horizontal:12),child:TextField(controller:search,decoration:InputDecoration(prefixIcon:const Icon(Icons.search),hintText:'Search text, people, tags; type:video',suffixIcon:IconButton(tooltip:'Search tools',onPressed:busy?null:showSearchTools,icon:const Icon(Icons.tune))),onChanged:searchChanged)),SizedBox(height:50,child:ListView(scrollDirection:Axis.horizontal,padding:const EdgeInsets.symmetric(horizontal:10),children:[for(final entry in {'all':'All media','images':'Photos','videos':'Videos','shorts':'Shorts (≤3 min)','long-videos':'Long videos','unknown-duration':'Unknown duration','favorites':'Favorites','unfiled':'Unfiled','trash':'Trash','ocr-all':'Recognized text',if(view.startsWith('ocr:'))view:view.substring(4),if(view.startsWith('content:'))view:view.substring(8),if(view.startsWith('person:'))view:'Person collection',if(view=='unassigned-faces')view:'Unnamed faces',if(view.startsWith('year:'))view:view.substring(5),if(view.startsWith('month:'))view:view.substring(6),if(view.startsWith('day:'))view:view.substring(4),if(view.startsWith('place:'))view:timelineLabel('place',view.substring(6)),if(view.startsWith('event:'))view:timelineLabel('event',view.substring(6)),if(view.startsWith('camera:'))view:view.substring(7),'screenshots':'Screenshots','located':'GPS photos',for(final a in albums)'album:'+a['id'].toString():a['name'] as String}.entries)Padding(padding:const EdgeInsets.only(right:6),child:ChoiceChip(label:Text(entry.value),selected:view==entry.key,onSelected:(_)=>select(entry.key)))])),if(desktop)SwitchListTile(dense:true,title:const Text('Automatically scan authorized drives'),subtitle:const Text('Only individually approved, identifiable drives'),value:autoVolumes,onChanged:busy?null:toggleVolumes),if(desktop)ListTile(dense:true,title:const Text('Connected drives'),trailing:const Icon(Icons.usb),onTap:busy?null:showVolumes),if(desktop)SwitchListTile(dense:true,title:const Text('Reference folder media in place'),subtitle:const Text('No extra original copy. Keep source connected to open full resolution.'),value:referenceFolders,onChanged:busy?null:(v)async{await cat.setting('referenceFolders',v?'1':'0');if(mounted)setState(()=>referenceFolders=v);}),if(mobile)SwitchListTile(dense:true,title:const Text('Automatically index device media'),subtitle:const Text('While active or when returning to Mnemosyne'),value:auto,onChanged:busy?null:toggleAuto),Padding(padding:const EdgeInsets.symmetric(horizontal:12),child:Row(children:[Expanded(child:Text(status,style:Theme.of(context).textTheme.bodySmall)),if(busy&&!bulkApplying)TextButton(onPressed:()=>cancel=true,child:const Text('Pause'))])),if(busy||loadingPage)const LinearProgressIndicator(),if(!busy)Wrap(spacing:6,alignment:WrapAlignment.center,children:[TextButton.icon(onPressed:loadingPage?null:()=>setState((){selecting=!selecting;if(!selecting)bulkSelected.clear();}),icon:Icon(selecting?Icons.close:Icons.check_box_outlined),label:Text(selecting?'Cancel selection':'Select media')),if(selecting)...[TextButton(onPressed:loadingPage?null:selectPage,child:const Text('Select page')),TextButton(onPressed:bulkSelected.isEmpty?null:()=>setState(()=>bulkSelected.clear()),child:const Text('Clear')),FilledButton(onPressed:bulkSelected.isEmpty||loadingPage?null:editSelected,child:Text('Organize '+bulkSelected.length.toString()))]]),Row(mainAxisAlignment:MainAxisAlignment.center,children:[IconButton(tooltip:'Previous page',onPressed:loadingPage||previousPages.isEmpty?null:previousPage,icon:const Icon(Icons.chevron_left)),Text('Page '+(previousPages.length+1).toString()),IconButton(tooltip:'Next page',onPressed:loadingPage||!hasNext?null:nextPage,icon:const Icon(Icons.chevron_right))]),Expanded(child:photos.isEmpty?const Center(child:Text('No media here. Use + to import.')):GridView.builder(padding:const EdgeInsets.all(10),gridDelegate:const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent:155,crossAxisSpacing:6,mainAxisSpacing:6),itemCount:photos.length,itemBuilder:(context,i){final item=photos[i],id=item['id'] as String;return InkWell(onLongPress:busy||loadingPage?null:()=>toggleBulk(id),onTap:(){if(selecting){toggleBulk(id);}else if(!bulkApplying){openPhoto(item);}},child:Card(clipBehavior:Clip.antiAlias,margin:EdgeInsets.zero,child:Stack(fit:StackFit.expand,children:[Image.file(File(cat.thumb(id)),fit:BoxFit.cover,cacheWidth:320,errorBuilder:(_,__,___)=>Center(child:Icon(item['video_id']!=null?Icons.video_library_outlined:Icons.image_outlined))),if(item['video_id']!=null)Positioned(top:5,left:5,child:Container(color:Colors.black54,padding:const EdgeInsets.all(3),child:Text(durationLabel(item['duration_ms']),style:const TextStyle(fontSize:10)))),Align(alignment:Alignment.bottomCenter,child:Container(width:double.infinity,color:Colors.black54,padding:const EdgeInsets.all(5),child:Text(item['name'] as String,maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(fontSize:11)))),if(item['favorite']==1&&!selecting)const Positioned(top:5,right:5,child:Icon(Icons.star,color:Colors.amber)),if(selecting)Positioned(top:0,right:0,child:Checkbox(value:bulkSelected.contains(id),onChanged:busy||loadingPage?null:(_)=>toggleBulk(id)))])));} ))]))),updateRibbonWidget()]);}
}
