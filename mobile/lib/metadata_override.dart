import 'package:sqflite/sqflite.dart';
import 'catalog.dart';
import 'timeline.dart';

const overrideModes=['leave','reset','set'];
const locationOverrideModes=['leave','reset','set','hide'];
bool validCaptureOverride(String value){
  if(!RegExp(r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$').hasMatch(value)||!validTimelineDate(value.substring(0,10)))return false;
  return int.parse(value.substring(11,13))<24&&int.parse(value.substring(14,16))<60&&int.parse(value.substring(17,19))<60;
}
class MetadataPatch{
  final String dateMode,locationMode;
  final String? captured;
  final double? latitude,longitude;
  const MetadataPatch({this.dateMode='leave',this.locationMode='leave',this.captured,this.latitude,this.longitude});
  void validate(){
    if(!overrideModes.contains(dateMode)||!locationOverrideModes.contains(locationMode)||(dateMode=='leave'&&locationMode=='leave'))throw ArgumentError('Choose a correction');
    if(dateMode=='set'&&(captured==null||!validCaptureOverride(captured!)))throw ArgumentError('Use YYYY-MM-DD HH:MM:SS');
    if(locationMode=='set'&&(latitude==null||longitude==null||!latitude!.isFinite||!longitude!.isFinite||latitude!.abs()>90||longitude!.abs()>180))throw ArgumentError('Invalid GPS coordinates');
  }
}
Future<int> applyMetadataPatch(Catalog catalog,Iterable<String> selection,MetadataPatch patch)async{
  patch.validate();
  final ids=selection.toSet();
  if(ids.isEmpty||ids.length>5000||ids.any((id)=>!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)))throw ArgumentError('Invalid selection');
  return catalog.db.transaction((t)async{
    final hasIndex=(await t.rawQuery("SELECT name FROM sqlite_master WHERE name='search_docs' AND type='table'")).isNotEmpty;
    var count=0;
    for(final id in ids){
      if((await t.query('photos',columns:['id'],where:'id=? AND trashed=0',whereArgs:[id],limit:1)).isEmpty)continue;
      final rows=await t.query('metadata_overrides',where:'photo=?',whereArgs:[id],limit:1);
      final old=rows.isEmpty?<String,Object?>{}:rows.single;
      final captured=patch.dateMode=='leave'?old['captured']:patch.dateMode=='set'?patch.captured:null;
      final mode=patch.locationMode=='leave'?(old['gps_mode']??'inherit'):patch.locationMode=='reset'?'inherit':patch.locationMode;
      final lat=mode=='set'?(patch.locationMode=='leave'?old['latitude']:patch.latitude):null;
      final lon=mode=='set'?(patch.locationMode=='leave'?old['longitude']:patch.longitude):null;
      if(captured==old['captured']&&mode==(old['gps_mode']??'inherit')&&lat==old['latitude']&&lon==old['longitude'])continue;
      if(captured==null&&mode=='inherit'){await t.delete('metadata_overrides',where:'photo=?',whereArgs:[id]);}
      else{await t.insert('metadata_overrides',{'photo':id,'captured':captured,'gps_mode':mode,'latitude':lat,'longitude':lon},conflictAlgorithm:ConflictAlgorithm.replace);}
      if(hasIndex)await t.delete('search_docs',where:'photo=?',whereArgs:[id]);
      count++;
    }
    return count;
  });
}
