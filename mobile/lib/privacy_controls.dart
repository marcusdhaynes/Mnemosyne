import 'package:sqflite/sqflite.dart';
import 'catalog.dart';
import 'content_labels.dart';

class PrivacyOptions {
  final bool people,ocr,modelLabels,savedSearches,automaticAccess;
  const PrivacyOptions({this.people=false,this.ocr=false,this.modelLabels=false,this.savedSearches=false,this.automaticAccess=false});
  bool get any=>people||ocr||modelLabels||savedSearches||automaticAccess;
}
Future<Map<String,int>> privacyCounts(Catalog catalog)async{
  final result=<String,int>{};
  for(final table in ['people','faces','face_embeddings','photo_text','saved_searches']){
    result[table]=(await catalog.db.rawQuery('SELECT count(*) AS n FROM '+table)).single['n'] as int;
  }
  result['model_labels']=(await catalog.db.rawQuery('SELECT count(*) AS n FROM content_labels WHERE source=?',[modelSource])).single['n'] as int;
  result['trusted_drives']=(await catalog.db.rawQuery("SELECT count(*) AS n FROM settings WHERE key LIKE 'volume-trust:%'")).single['n'] as int;
  return result;
}
/// Logical catalog deletion, not forensic erasure or OS permission revocation.
Future<Map<String,int>> clearPrivacyData(Catalog catalog,PrivacyOptions options)async{
  if(!options.any)throw ArgumentError('Choose at least one category');
  return catalog.db.transaction((t)async{
    final removed=<String,int>{};
    if(options.people){
      for(final table in ['face_cluster_members','face_clusters','face_pair_rejections','identity_rejections','face_embeddings','face_scans','faces','people']){
        removed[table]=await t.delete(table);
      }
      await t.delete('settings',where:'key=?',whereArgs:['identityModel']);
    }
    if(options.ocr){
      removed['photo_text']=await t.delete('photo_text');
      await t.delete('settings',where:'key=?',whereArgs:['ocrLanguages']);
    }
    if(options.modelLabels){
      removed['model_labels']=await t.delete('content_labels',where:'source=?',whereArgs:[modelSource]);
      await t.delete('content_scans',where:'source=?',whereArgs:[modelSource]);
    }
    if(options.savedSearches)removed['saved_searches']=await t.delete('saved_searches');
    if(options.automaticAccess){
      removed['trusted_drives']=await t.delete('settings',where:"key LIKE 'volume-trust:%'");
      for(final key in ['auto','autoVolumes','album-rule-auto-v1']){
        await t.insert('settings',{'key':key,'value':'0'},conflictAlgorithm:ConflictAlgorithm.replace);
      }
      await t.update('scan_jobs',{'state':'discarded'},where:"volume_id IS NOT NULL AND state IN ('queued','interrupted','errors','paused')");
      await t.update('tracked_sources',{'state':'disabled'},where:"state<>'running'");
      await t.delete('settings',where:"key LIKE 'task-v1:%'");
    }
    // Existing source invalidation triggers remove affected materialized search
    // docs. Clear any remaining docs as defense in depth, then rebuild lazily.
    if((options.people||options.ocr||options.modelLabels)&&catalog.searchAccelerated){
      await t.delete('search_docs');
    }
    return removed;
  });
}
