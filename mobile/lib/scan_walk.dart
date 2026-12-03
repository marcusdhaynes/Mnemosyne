import 'dart:io';
import 'package:path/path.dart' as p;
import 'catalog.dart';
import 'video_metadata.dart';

class ScanEntry {
  final String path;
  final File? file;
  final Object? error;
  ScanEntry.file(File value):path=value.path,file=value,error=null;
  const ScanEntry.failure(this.path,this.error):file=null;
}
/// Do not follow links or index the managed library. Directory failures are isolated.
Stream<ScanEntry> walkPhotos(Directory root,{required String excludedRoot,required bool Function() cancelled,bool imagesOnly=false,bool Function(String)? skipDirectory}) async* {
  if(cancelled())return;
  final absolute=p.normalize(p.absolute(root.path)),excluded=p.normalize(p.absolute(excludedRoot));
  if(absolute==excluded||p.isWithin(excluded,absolute)||skipDirectory?.call(absolute)==true)return;
  try{
    if(await FileSystemEntity.type(root.path,followLinks:false)==FileSystemEntityType.link)return;
    await for(final entry in root.list(followLinks:false)){
      if(cancelled())return;
      if(entry is Link)continue;
      final path=p.normalize(p.absolute(entry.path));
      if(path==excluded||p.isWithin(excluded,path))continue;
      if(entry is Directory){
        yield* walkPhotos(entry,excludedRoot:excluded,cancelled:cancelled,imagesOnly:imagesOnly,skipDirectory:skipDirectory);
      }else if(entry is File&&(isPhoto(entry.path)||(!imagesOnly&&isVideo(entry.path)))){
        yield ScanEntry.file(entry);
      }
    }
  }catch(error){yield ScanEntry.failure(root.path,error);}
}
