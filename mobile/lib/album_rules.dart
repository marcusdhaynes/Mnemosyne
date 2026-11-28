import 'dart:convert';
import 'package:sqflite/sqflite.dart';

const albumRulePrefix='album-rule-v1:';
const albumRuleAutoKey='album-rule-auto-v1';
const maxAlbumRules=32,maxRuleMatches=5000;
const albumRulePredicate="p.trashed=0 AND (?='all' OR (?='video' AND EXISTS(SELECT 1 FROM video_info v WHERE v.photo=p.id)) OR (?='photo' AND NOT EXISTS(SELECT 1 FROM video_info v WHERE v.photo=p.id))) AND (?='' OR instr(lower(p.name),lower(?))>0) AND (?='' OR EXISTS(SELECT 1 FROM sources s WHERE s.photo=p.id AND instr(lower(s.source),lower(?))>0)) AND NOT EXISTS(SELECT 1 FROM memberships a WHERE a.photo=p.id AND a.album=?)";
class AlbumRule {
  final String album,nameContains,sourceContains,type;
  const AlbumRule(this.album,{this.nameContains='',this.sourceContains='',this.type='all'});
  void validate(){
    if(album.isEmpty||!['all','photo','video'].contains(type)||nameContains.length>120||sourceContains.length>240||nameContains.contains('\u0000')||sourceContains.contains('\u0000')||(type=='all'&&nameContains.trim().isEmpty&&sourceContains.trim().isEmpty))throw ArgumentError('Specify a media type or a filename/source condition');
  }
  factory AlbumRule.decode(String album,String raw){
    final json=jsonDecode(raw);
    if(json is! Map<String,dynamic>||json['name'] is! String||json['source'] is! String||json['type'] is! String)throw const FormatException('Invalid album rule');
    final rule=AlbumRule(album,nameContains:json['name'] as String,sourceContains:json['source'] as String,type:json['type'] as String);
    rule.validate();return rule;
  }
  String encode()=>jsonEncode({'name':nameContains,'source':sourceContains,'type':type});
  List<Object?> get args=>[type,type,type,nameContains.trim(),nameContains.trim(),sourceContains.trim(),sourceContains.trim(),album];
  String get description=>[if(type!='all')type=='photo'?'Photos':'Videos',if(nameContains.trim().isNotEmpty)'Filename contains: '+nameContains,if(sourceContains.trim().isNotEmpty)'Source contains: '+sourceContains].join(' · ');
}
class RulePreview {
  final List<Map<String,Object?>> rows;
  const RulePreview(this.rows);
  bool get oversized=>rows.length>maxRuleMatches;
}
Future<List<AlbumRule>> readAlbumRules(DatabaseExecutor db)async{
  final rules=<AlbumRule>[];
  final rows=await db.query('settings',where:'key LIKE ?',whereArgs:[albumRulePrefix+'%'],orderBy:'key',limit:maxAlbumRules);
  for(final row in rows){
    try{rules.add(AlbumRule.decode((row['key'] as String).substring(albumRulePrefix.length),row['value'] as String));}on FormatException{continue;}on ArgumentError{continue;}
  }
  return rules;
}
Future<bool> albumRulesAutomatic(DatabaseExecutor db)async{
  final rows=await db.query('settings',where:'key=?',whereArgs:[albumRuleAutoKey],limit:1);
  return rows.isNotEmpty&&rows.single['value']=='1';
}
Future<void> setAlbumRulesAutomatic(Database db,bool value)async{
  await db.insert('settings',{'key':albumRuleAutoKey,'value':value?'1':'0'},conflictAlgorithm:ConflictAlgorithm.replace);
}
Future<void> saveAlbumRule(Database db,AlbumRule rule)async{
  rule.validate();
  await db.transaction((t)async{
    if((await t.query('albums',where:'id=?',whereArgs:[rule.album],limit:1)).isEmpty)throw StateError('Album missing');
    final key=albumRulePrefix+rule.album;
    final existing=await t.query('settings',where:'key=?',whereArgs:[key],limit:1);
    if(existing.isEmpty&&((await t.rawQuery('SELECT COUNT(*) AS n FROM settings WHERE key LIKE ?',[albumRulePrefix+'%'])).single['n'] as int) >=maxAlbumRules)throw StateError('Rule limit reached');
    await t.insert('settings',{'key':key,'value':rule.encode()},conflictAlgorithm:ConflictAlgorithm.replace);
  });
}
Future<void> deleteAlbumRule(Database db,String album)async{
  await db.delete('settings',where:'key=?',whereArgs:[albumRulePrefix+album]);
}
Future<RulePreview> previewAlbumRule(DatabaseExecutor db,AlbumRule rule)async{
  rule.validate();
  return RulePreview(await db.rawQuery('SELECT p.id,p.name FROM photos p WHERE '+albumRulePredicate+' ORDER BY p.id LIMIT ?',[...rule.args,maxRuleMatches+1]));
}
Future<bool> _assign(DatabaseExecutor db,String id,String album)async{
  final changed=await db.rawInsert('INSERT OR IGNORE INTO memberships(photo,album) VALUES(?,?)',[id,album]);
  // The album is virtual and existing primary choices are never replaced.
  await db.rawUpdate('UPDATE photos SET primary_album=? WHERE id=? AND primary_album IS NULL',[album,id]);
  return changed!=0;
}
Future<int> applyAlbumRule(Database db,AlbumRule rule,RulePreview preview)async{
  rule.validate();
  if(preview.oversized)throw ArgumentError('Narrow this rule to at most 5,000 matches');
  return db.transaction((t)async{
    if((await t.query('albums',where:'id=?',whereArgs:[rule.album],limit:1)).isEmpty)throw StateError('Album missing');
    var count=0;
    // Revalidate only the identities explicitly included in the approved preview.
    for(final row in preview.rows){
      final id=row['id'] as String;
      if((await t.rawQuery('SELECT p.id FROM photos p WHERE p.id=? AND '+albumRulePredicate,[id,...rule.args])).isEmpty)continue;
      await _assign(t,id,rule.album);count++;
    }
    return count;
  });
}
/// Called inside the existing import transaction, only for a newly created
/// media identity. Rescans never recreate a manually removed membership.
Future<void> applyAutomaticAlbumRules(DatabaseExecutor db,String id)async{
  if(!await albumRulesAutomatic(db))return;
  for(final rule in await readAlbumRules(db)){
    if((await db.query('albums',where:'id=?',whereArgs:[rule.album],limit:1)).isEmpty)continue;
    if((await db.rawQuery('SELECT p.id FROM photos p WHERE p.id=? AND '+albumRulePredicate,[id,...rule.args])).isNotEmpty)await _assign(db,id,rule.album);
  }
}
