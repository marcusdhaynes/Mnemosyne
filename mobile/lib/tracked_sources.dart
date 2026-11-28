import 'dart:io';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'catalog.dart';

const sourceProviders=<String,String>{'folder':'Local folder','drive':'Google Drive synced folder','icloud':'iCloud Drive / Photos export','onedrive':'OneDrive synced folder','dropbox':'Dropbox synced folder','other':'Other mounted or synced folder'};
bool validRelativeSourcePath(String value){
  if(value.isEmpty||value.length>4096||value.contains('\u0000')||value.contains('\\')||value.startsWith('/')||RegExp(r'^[A-Za-z]:').hasMatch(value))return false;
  return value.split('/').every((part)=>part.isNotEmpty&&part!='.'&&part!='..');
}
class TrackedSources {
  final Catalog catalog;
  TrackedSources(this.catalog);
  Database get db=>catalog.db;
  int get now=>DateTime.now().millisecondsSinceEpoch;
  Future<int> register(Directory root,String provider,String mode)async{
    if(!sourceProviders.containsKey(provider)||!['reference','copy'].contains(mode))throw ArgumentError('Invalid source');
    final canonical=await root.resolveSymbolicLinks(),library=await catalog.root.resolveSymbolicLinks();
    if(canonical==library||p.isWithin(library,canonical)||p.isWithin(canonical,library))throw ArgumentError('Choose a folder outside the active library and its parents');
    if(await FileSystemEntity.type(canonical,followLinks:false)!=FileSystemEntityType.directory)throw StateError('Source unavailable');
    return db.insert('tracked_sources',{'label':p.basename(canonical),'root':canonical,'provider':provider,'mode':mode,'updated':now});
  }
  Future<List<Map<String,Object?>>> list()=>db.rawQuery("SELECT s.*, (SELECT count(*) FROM tracked_entries e WHERE e.source=s.id AND e.availability='seen') AS seen,(SELECT count(*) FROM tracked_entries e WHERE e.source=s.id AND e.availability='not_seen') AS not_seen FROM tracked_sources s ORDER BY s.label COLLATE NOCASE,s.id");
  Future<int> begin(int id)async{
    return db.transaction((t)async{
      final row=(await t.query('tracked_sources',where:'id=?',whereArgs:[id])).single;
      if(['running','disabled'].contains(row['state']))throw StateError('Source unavailable or disabled');
      final next=(row['generation'] as int)+1;
      await t.update('tracked_sources',{'generation':next,'state':'running','updated':now},where:'id=?',whereArgs:[id]);
      return next;
    });
  }
  Future<void> seen(int id,int generation,String relative,String sourceKey)async{
    if(!validRelativeSourcePath(relative))throw ArgumentError('Invalid relative path');
    await db.transaction((t)async{
      final rows=await t.query('tracked_sources',where:"id=? AND generation=? AND state='running'",whereArgs:[id,generation]);
      if(rows.isEmpty)throw StateError('Scan no longer active');
      final source=await t.query('sources',where:'source=?',whereArgs:[sourceKey],limit:1);
      if(source.isEmpty)throw StateError('Imported source not committed');
      await t.insert('tracked_entries',{'source':id,'path':relative,'photo':source.single['photo'],'generation':generation,'availability':'seen'},conflictAlgorithm:ConflictAlgorithm.replace);
    });
  }
  Future<void> finish(int id,int generation,String state)async{
    if(!['complete','partial','offline','paused'].contains(state))throw ArgumentError('Invalid scan result');
    await db.transaction((t)async{
      final changed=await t.update('tracked_sources',{'state':state,'updated':now},where:"id=? AND generation=? AND state='running'",whereArgs:[id,generation]);
      if(changed!=1)throw StateError('Scan no longer active');
      if(state=='complete')await t.update('tracked_entries',{'availability':'not_seen'},where:'source=? AND generation<>?',whereArgs:[id,generation]);
    });
  }
  Future<void> disable(int id)async{
    await db.update('tracked_sources',{'state':'disabled','updated':now},where:"id=? AND state<>'running'",whereArgs:[id]);
  }
  Future<void> enable(int id)async{
    await db.update('tracked_sources',{'state':'idle','updated':now},where:"id=? AND state='disabled'",whereArgs:[id]);
  }
}
