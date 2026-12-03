import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/scan_walk.dart';
import 'package:path/path.dart' as p;
void main(){
  test('walk includes nested photos and videos but skips internal library and other files',()async{
    final root=await Directory.systemTemp.createTemp();
    try{
      final nested=await Directory(p.join(root.path,'nested')).create();
      final excluded=await Directory(p.join(root.path,'internal')).create();
      await File(p.join(root.path,'a.jpg')).writeAsString('a');
      await File(p.join(nested.path,'b.PNG')).writeAsString('b');
      await File(p.join(nested.path,'clip.MOV')).writeAsString('video');
      await File(p.join(excluded.path,'secret.jpg')).writeAsString('c');
      await File(p.join(root.path,'notes.txt')).writeAsString('d');
      final items=await walkPhotos(root,excludedRoot:excluded.path,cancelled:()=>false).toList();
      expect(items.map((x)=>p.basename(x.path)).toSet(),{'a.jpg','b.PNG','clip.MOV'});
    }finally{await root.delete(recursive:true);}
  });
  test('missing folder is reported rather than mistaken for empty success',()async{
    final root=await Directory.systemTemp.createTemp();
    try{
      final items=await walkPhotos(Directory(p.join(root.path,'missing')),excludedRoot:p.join(root.path,'internal'),cancelled:()=>false).toList();
      expect(items.single.error,isNotNull);
    }finally{await root.delete(recursive:true);}
  });
  test('device image scan excludes video, managed data and private directories while preserving nested paths',()async{
    final root=await Directory.systemTemp.createTemp();
    try{
      final nested=await Directory(p.join(root.path,'Pictures','Travel')).create(recursive:true);
      final private=await Directory(p.join(root.path,'AppData')).create();
      final excluded=await Directory(p.join(root.path,'internal')).create();
      await File(p.join(nested.path,'camera.CR3')).writeAsString('raw');
      await File(p.join(nested.path,'design.PSD')).writeAsString('psd');
      await File(p.join(nested.path,'clip.MOV')).writeAsString('video');
      await File(p.join(private.path,'cache.png')).writeAsString('private');
      await File(p.join(excluded.path,'original.jpg')).writeAsString('managed');
      final items=await walkPhotos(root,excludedRoot:excluded.path,cancelled:()=>false,imagesOnly:true,skipDirectory:(dir)=>p.basename(dir)=='AppData').toList();
      expect(items.map((x)=>p.relative(x.path,from:root.path)).toSet(),{p.join('Pictures','Travel','camera.CR3'),p.join('Pictures','Travel','design.PSD')});
    }finally{await root.delete(recursive:true);}
  });
  test('cancelled walk does not enumerate files',()async{
    final root=await Directory.systemTemp.createTemp();
    try{
      await File(p.join(root.path,'a.jpg')).writeAsString('a');
      expect(await walkPhotos(root,excludedRoot:p.join(root.path,'internal'),cancelled:()=>true).toList(),isEmpty);
    }finally{await root.delete(recursive:true);}
  });
}
