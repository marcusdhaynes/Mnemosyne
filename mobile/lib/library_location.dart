import 'dart:io';
import 'dart:math';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

bool validLibraryName(String name)=>name=='Iris'||RegExp(r'^Iris-restored-[0-9]+-[0-9]+$').hasMatch(name);
String libraryToken()=>DateTime.now().microsecondsSinceEpoch.toString()+'-'+Random.secure().nextInt(1000000000).toString().padLeft(9,'0');
Future<Directory> libraryHome()=>getApplicationSupportDirectory();
Future<List<String>> availableLibraries(Directory home)async{
  await home.create(recursive:true);
  final names=<String>[];
  await for(final entry in home.list(followLinks:false)){
    if(entry is Directory&&validLibraryName(p.basename(entry.path))&&await FileSystemEntity.type(p.join(entry.path,'catalog.db'),followLinks:false)==FileSystemEntityType.file)names.add(p.basename(entry.path));
  }
  names.sort();return names;
}
Future<Directory> activeLibrary(Directory home)async{
  final selection=Directory(p.join(home.path,'Iris-library-selection'));
  if(await selection.exists()){
    final markers=<File>[];
    await for(final item in selection.list(followLinks:false)){
      if(item is File&&RegExp(r'^selection-[0-9]{20}-[0-9]{9}\.txt$').hasMatch(p.basename(item.path)))markers.add(item);
    }
    markers.sort((a,b)=>b.path.compareTo(a.path));
    for(final marker in markers){
      try{
        if(await marker.length()>128)continue;
        final name=(await marker.readAsString()).trim();
        if(!validLibraryName(name))continue;
        final dir=Directory(p.join(home.path,name));
        if(await FileSystemEntity.type(dir.path,followLinks:false)==FileSystemEntityType.directory&&await FileSystemEntity.type(p.join(dir.path,'catalog.db'),followLinks:false)==FileSystemEntityType.file)return dir;
      }catch(_){}
    }
  }
  return Directory(p.join(home.path,'Iris'));
}
Future<void> selectLibrary(Directory home,String name)async{
  if(!(await availableLibraries(home)).contains(name))throw ArgumentError('Unknown local library');
  final dir=await Directory(p.join(home.path,'Iris-library-selection')).create(recursive:true);
  var stamp=DateTime.now().microsecondsSinceEpoch;
  await for(final item in dir.list(followLinks:false)){
    final match=RegExp(r'^selection-([0-9]{20})-[0-9]{9}\.txt$').firstMatch(p.basename(item.path));
    if(match!=null){final old=int.tryParse(match[1]!);if(old!=null&&old>=stamp)stamp=old+1;}
  }
  final base='selection-'+stamp.toString().padLeft(20,'0')+'-'+Random.secure().nextInt(1000000000).toString().padLeft(9,'0');
  final temporary=File(p.join(dir.path,base+'.tmp'));
  await temporary.create(exclusive:true);
  await temporary.writeAsString(name,flush:true);
  await temporary.rename(p.join(dir.path,base+'.txt'));
}
