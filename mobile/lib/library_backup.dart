import 'dart:convert';
import 'dart:io';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' as ffi;
import 'catalog.dart';
import 'library_location.dart';

class BackupResult {
  final Directory directory;
  final int originals,missing;
  const BackupResult(this.directory,this.originals,this.missing);
}
bool validBackupAsset(Map<String,Object?> row)=>row['id'] is String&&RegExp(r'^[0-9a-f]{64}$').hasMatch(row['id'] as String)&&row['extension'] is String&&RegExp(r'^(\.[a-z0-9]+)?$').hasMatch(row['extension'] as String)&&row['bytes'] is int&&(row['bytes'] as int)>=0;
String assetName(Map<String,Object?> row){
  if(!validBackupAsset(row))throw const FormatException('Invalid catalog asset path');
  return (row['id'] as String)+(row['extension'] as String);
}
Future<Database> _snapshotDb(File file,{bool readOnly=true,DatabaseFactory? factory})async{
  if(factory==null&&(Platform.isWindows||Platform.isLinux)){ffi.sqfliteFfiInit();factory=ffi.databaseFactoryFfi;}
  return (factory??databaseFactory).openDatabase(file.path,options:OpenDatabaseOptions(readOnly:readOnly,singleInstance:false));
}
Future<void> _checkDb(Database db)async{
  if(await db.getVersion()!=Catalog.schema)throw StateError('Backup schema does not match this version of Mnemosyne');
  if((await db.rawQuery('PRAGMA quick_check')).any((r)=>r.values.single!='ok')||(await db.rawQuery('PRAGMA foreign_key_check')).isNotEmpty)throw StateError('Backup catalog integrity check failed');
  if((await db.query('pending_imports',limit:1)).isNotEmpty)throw StateError('Recover pending imports before backing up or restoring');
}
Future<void> _copyVerified(File from,File to,String digest,int bytes)async{
  if(await FileSystemEntity.type(from.path,followLinks:false)!=FileSystemEntityType.file)throw StateError('Source is not a regular file');
  await from.copy(to.path);
  if(await to.length()!=bytes||await digestFile(to)!=digest)throw StateError('File verification failed: '+p.basename(to.path));
  final handle=await to.open(mode:FileMode.append);try{await handle.flush();}finally{await handle.close();}
}
Future<List<Map<String,Object?>>> _page(Database db,String after)=>db.query('photos',where:'id>?',whereArgs:[after],orderBy:'id',limit:128);
void _cancel(bool Function() cancelled){if(cancelled())throw StateError('Backup or restore cancelled');}
Future<BackupResult> createLibraryBackup(Catalog catalog,Directory parent,{required bool Function() cancelled,required void Function(int,int) progress,DatabaseFactory? factory})async{
  final base=await parent.resolveSymbolicLinks(),active=await catalog.root.resolveSymbolicLinks();
  if(base==active||p.isWithin(active,base))throw ArgumentError('Choose a backup destination outside the active library');
  final dest=Directory(p.join(base,'Mnemosyne-backup-'+libraryToken()));
  if(await dest.exists())throw StateError('Backup destination already exists');
  await dest.create();
  final originals=await Directory(p.join(dest.path,'originals')).create();
  Database? snapshot;
  var good=0,missing=0;
  try{
    _cancel(cancelled);
    final dbFile=File(p.join(dest.path,'catalog.db'));
    // VACUUM INTO takes a consistent database snapshot, including WAL data.
    await catalog.db.execute('VACUUM INTO ?',[dbFile.path]);
    snapshot=await _snapshotDb(dbFile,factory:factory);
    await _checkDb(snapshot);
    var cursor='';
    while(true){
      final rows=await _page(snapshot,cursor);if(rows.isEmpty)break;
      for(final row in rows){
        _cancel(cancelled);
        cursor=row['id'] as String;final name=assetName(row);
        final source=await catalog.resolveOriginal(row);
        if(source==null){missing++;}else{
          await _copyVerified(source,File(p.join(originals.path,name)),cursor,row['bytes'] as int);good++;
        }
        progress(good,missing);
      }
    }
    await snapshot.close();snapshot=null;
    _cancel(cancelled);
    final manifest={'format':1,'schema':Catalog.schema,'created':DateTime.now().toUtc().toIso8601String(),'catalogSha256':await digestFile(dbFile),'catalogBytes':await dbFile.length(),'originals':good,'missing':missing};
    // A backup is valid only after this final marker is published.
    final tmp=File(p.join(dest.path,'backup.tmp'));
    await tmp.writeAsString(jsonEncode(manifest),flush:true);
    await tmp.rename(p.join(dest.path,'backup.json'));
    return BackupResult(dest,good,missing);
  }catch(_){
    try{await snapshot?.close();}catch(_){}
    // No marker is left for a failed snapshot. Retain partial data for diagnosis.
    rethrow;
  }
}

Future<BackupResult> restoreLibraryBackup(Directory backup,Directory home,{required bool Function() cancelled,required void Function(int,int) progress,DatabaseFactory? factory})async{
  final marker=File(p.join(backup.path,'backup.json'));
  if(await FileSystemEntity.type(marker.path,followLinks:false)!=FileSystemEntityType.file||await marker.length()>4096)throw const FormatException('Missing or invalid backup manifest');
  final value=jsonDecode(await marker.readAsString());
  if(value is! Map<String,dynamic>||value['format']!=1||value['schema']!=Catalog.schema||value['catalogSha256'] is! String||!RegExp(r'^[0-9a-f]{64}$').hasMatch(value['catalogSha256'] as String)||value['catalogBytes'] is! int||value['originals'] is! int||value['missing'] is! int)throw const FormatException('Unsupported backup manifest');
  final sourceDb=File(p.join(backup.path,'catalog.db')),sourceOriginals=Directory(p.join(backup.path,'originals'));
  if(await FileSystemEntity.type(sourceOriginals.path,followLinks:false)!=FileSystemEntityType.directory)throw const FormatException('Invalid backup originals directory');
  await home.create(recursive:true);
  final token=libraryToken(),stage=Directory(p.join(home.path,'Iris-restore-stage-'+token)),destination=Directory(p.join(home.path,'Iris-restored-'+token));
  if(await stage.exists()||await destination.exists())throw StateError('Restore destination already exists');
  await stage.create();
  final originals=await Directory(p.join(stage.path,'originals')).create();
  await Directory(p.join(stage.path,'thumbs')).create();
  Database? db;var good=0,missing=0;
  try{
    _cancel(cancelled);
    final targetDb=File(p.join(stage.path,'catalog.db'));
    await _copyVerified(sourceDb,targetDb,value['catalogSha256'] as String,value['catalogBytes'] as int);
    db=await _snapshotDb(targetDb,readOnly:false,factory:factory);
    await db.execute('PRAGMA foreign_keys=ON');
    await _checkDb(db);
    var cursor='';
    while(true){
      final rows=await _page(db,cursor);if(rows.isEmpty)break;
      for(final row in rows){
        _cancel(cancelled);
        cursor=row['id'] as String;final name=assetName(row);
        final file=File(p.join(sourceOriginals.path,name));
        final type=await FileSystemEntity.type(file.path,followLinks:false);
        if(type==FileSystemEntityType.notFound){missing++;}else{
          await _copyVerified(file,File(p.join(originals.path,name)),cursor,row['bytes'] as int);good++;
        }
        progress(good,missing);
      }
    }
    if(good!=value['originals']||missing!=value['missing'])throw StateError('Backup original counts do not match manifest');
    _cancel(cancelled);
    await db.transaction((t)async{
      // Do not inherit access to devices or old automatic-scan permissions.
      await t.delete('external_refs');
      await t.update('tracked_sources',{'state':'disabled'});
      await t.delete('settings',where:"key LIKE 'volume-trust:%' OR key LIKE 'task-v1:%' OR key LIKE 'managed-backup-v1:%' OR key LIKE 'managed-r2-v1:%' OR key IN ('auto','autoVolumes','album-rule-auto-v1')");
      await t.update('scan_jobs',{'state':'interrupted'},where:"state IN ('queued','running','paused')");
    });
    await _checkDb(db);
    await db.close();db=null;
    _cancel(cancelled);
    await stage.rename(destination.path);
    return BackupResult(destination,good,missing);
  }catch(_){
    try{await db?.close();}catch(_){}
    // Delete only this newly created, app-owned staging directory.
    try{if(await stage.exists())await stage.delete(recursive:true);}catch(_){}
    rethrow;
  }
}
