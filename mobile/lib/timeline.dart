/// Local timeline and coarse location groups; no reverse-geocoding service.
const timelineDateSql="COALESCE(m.captured,strftime('%Y-%m-%d %H:%M:%S',p.date/1000,'unixepoch'),'0000-01-01 00:00:00')";
const locationCellSql="CASE WHEN m.latitude BETWEEN -90 AND 90 AND m.longitude BETWEEN -180 AND 180 THEN CAST(MIN(1799,CAST((m.latitude+90)*10 AS INTEGER)) AS TEXT)||','||CAST(MIN(3599,CAST((m.longitude+180)*10 AS INTEGER)) AS TEXT) ELSE NULL END";
const timelineDaySql="substr("+timelineDateSql+",1,10)";
const timelineMonthSql="substr("+timelineDateSql+",1,7)";
const timelineEventSql=timelineDaySql+"||':'||COALESCE(("+locationCellSql+"),'unlocated')";

bool validTimelineDate(String value){
  if(!RegExp(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$').hasMatch(value)||value.startsWith('0000'))return false;
  final date=DateTime.tryParse(value);
  return date!=null&&date.year==int.parse(value.substring(0,4))&&date.month==int.parse(value.substring(5,7))&&date.day==int.parse(value.substring(8,10));
}
bool validTimelineMonth(String value)=>RegExp(r'^[0-9]{4}-[0-9]{2}$').hasMatch(value)&&validTimelineDate(value+'-01');
bool validLocationCell(String value){
  final parts=value.split(',');
  if(parts.length!=2||parts.any((part)=>!RegExp(r'^(0|[1-9][0-9]{0,3})$').hasMatch(part)))return false;
  final lat=int.parse(parts[0]),lon=int.parse(parts[1]);
  return lat<1800&&lon<3600;
}
bool validTimelineEvent(String value){
  final parts=value.split(':');
  return parts.length==2&&validTimelineDate(parts[0])&&(parts[1]=='unlocated'||validLocationCell(parts[1]));
}
String locationCellLabel(String value){
  if(value=='unlocated')return 'Location unavailable';
  if(!validLocationCell(value))return 'Unknown area';
  final parts=value.split(',').map(int.parse).toList();
  final lat=(parts[0]+0.5)/10-90,lon=(parts[1]+0.5)/10-180;
  return 'Approx. '+lat.abs().toStringAsFixed(2)+'° '+(lat<0?'S':'N')+', '+lon.abs().toStringAsFixed(2)+'° '+(lon<0?'W':'E');
}
String timelineLabel(String kind,String value){
  if(kind=='place')return locationCellLabel(value);
  if(kind=='event'&&validTimelineEvent(value)){final parts=value.split(':');return parts[0]+' · '+locationCellLabel(parts[1]);}
  return value;
}
