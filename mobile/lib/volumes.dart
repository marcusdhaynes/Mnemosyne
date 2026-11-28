import 'dart:io';
/// Mounted removable paths only. No raw device reads, no symlink traversal.
Future<Set<String>> mountedVolumes() async {
  final result=<String>{};
  if(Platform.isWindows){try{final r=await Process.run('powershell.exe',['-NoProfile','-NonInteractive','-Command',r'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2" | ForEach-Object {$_.DeviceID}']).timeout(const Duration(seconds:5));if(r.exitCode==0){for(final line in r.stdout.toString().split(RegExp(r'\r?\n'))){final v=line.trim();if(RegExp(r'^[A-Za-z]:$').hasMatch(v))result.add('$v\\');}}}catch(_){}return result;}
  final user=Platform.environment['USER']??'';final bases=Platform.isMacOS?['/Volumes']:Platform.isLinux?['/media/$user','/run/media/$user']: <String>[];
  for(final base in bases){try{await for(final e in Directory(base).list(followLinks:false)){if(e is Directory)result.add(e.path);}}catch(_){}}
  return result;
}
