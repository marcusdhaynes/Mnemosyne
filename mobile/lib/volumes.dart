import 'dart:convert';
import 'dart:io';

class MountedVolume {
  final String path;
  final String? identity;
  const MountedVolume(this.path,this.identity);
}

String? volumeIdentity(String platform,String? value){
  final v=value?.trim().toLowerCase();
  if(v==null||v.isEmpty||!RegExp(r'^[a-z0-9-]{4,128}$').hasMatch(v)||v.replaceAll('-','').split('').every((x)=>x=='0'))return null;
  return '$platform:$v';
}

/// Ambiguous identifiers (e.g. cloned volumes) are never auto-authorized.
Map<String,MountedVolume> distinctVolumes(Iterable<MountedVolume> values){
  final byPath={for(final v in values)v.path:v};
  final counts=<String,int>{};
  for(final v in byPath.values){final id=v.identity;if(id!=null)counts[id]=(counts[id]??0)+1;}
  return {for(final v in byPath.values)v.path:MountedVolume(v.path,v.identity!=null&&counts[v.identity]==1?v.identity:null)};
}

/// Mounted paths only. Filesystem IDs are convenience identifiers, not credentials.
Future<Map<String,MountedVolume>> discoverVolumes() async {
  final result=<MountedVolume>[];
  if(Platform.isWindows){
    try{
      final r=await Process.run('powershell.exe',['-NoProfile','-NonInteractive','-Command',r'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | Select-Object DeviceID,VolumeSerialNumber | ConvertTo-Json -Compress']).timeout(const Duration(seconds:5));
      if(r.exitCode==0&&r.stdout.toString().trim().isNotEmpty){
        final data=jsonDecode(r.stdout.toString());
        for(final row in data is List?data:[data]){
          if(row is! Map)continue;
          final drive=row['DeviceID']?.toString()??'';
          if(RegExp(r'^[A-Za-z]:$').hasMatch(drive))result.add(MountedVolume('$drive\\',volumeIdentity('windows',row['VolumeSerialNumber']?.toString())));
        }
      }
    }catch(_){}
    return distinctVolumes(result);
  }
  final user=Platform.environment['USER']??'';
  final bases=Platform.isMacOS?['/Volumes']:Platform.isLinux&&user.isNotEmpty?['/media/$user','/run/media/$user']:<String>[];
  final paths=<String>{};
  for(final base in bases){
    try{await for(final e in Directory(base).list(followLinks:false)){if(e is Directory)paths.add(e.path);}}catch(_){}
  }
  final ids=<String,String?>{};
  if(Platform.isLinux){
    try{
      final r=await Process.run('lsblk',['--json','--list','--output','UUID,MOUNTPOINTS']).timeout(const Duration(seconds:5));
      if(r.exitCode==0){
        final data=jsonDecode(r.stdout.toString());
        for(final row in (data['blockdevices'] as List)){
          final mounts=row['mountpoints'];
          if(mounts is! List)continue;
          for(final m in mounts){if(m is String&&paths.contains(m))ids[m]=volumeIdentity('linux',row['uuid']?.toString());}
        }
      }
    }catch(_){}
  }
  for(final path in paths){
    if(Platform.isMacOS){
      try{
        final r=await Process.run('diskutil',['info',path]).timeout(const Duration(seconds:3));
        if(r.exitCode==0){
          final match=RegExp(r'^\s*Volume UUID:\s*(\S+)\s*$',multiLine:true).firstMatch(r.stdout.toString());
          ids[path]=volumeIdentity('macos',match?.group(1));
        }
      }catch(_){}
    }
    result.add(MountedVolume(path,ids[path]));
  }
  return distinctVolumes(result);
}

Future<Set<String>> mountedVolumes() async=>(await discoverVolumes()).keys.toSet();

/// Enumerate fixed local Windows disks, never mapped network drives or removable media.
/// Discovery failure falls back to the current user's profile in the caller.
Future<List<String>> fixedWindowsPhotoRoots() async {
  if(!Platform.isWindows)return [];
  try{
    final r=await Process.run('powershell.exe',['-NoProfile','-NonInteractive','-Command',r'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object -ExpandProperty DeviceID']).timeout(const Duration(seconds:8));
    if(r.exitCode!=0)return [];
    return r.stdout.toString().split(RegExp(r'\r?\n')).map((s)=>s.trim()).where((s)=>RegExp(r'^[A-Za-z]:$').hasMatch(s)).map((s)=>s+r'\').toSet().toList()..sort();
  }catch(_){return [];}
}
