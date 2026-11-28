import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/video_metadata.dart';

List<int> box(String type,List<int> payload){
  final h=ByteData(8)..setUint32(0,8+payload.length);
  for(var i=0;i<4;i++){h.setUint8(4+i,type.codeUnitAt(i));}
  return [...h.buffer.asUint8List(),...payload];
}
void main(){
  test('video extensions are case insensitive but not arbitrary suffixes',(){
    expect(isVideo('clip.MOV'),true);
    expect(isVideo('video.webm'),true);
    expect(isVideo('clip.mp4.txt'),false);
  });
  test('reads duration and track dimensions without decoding the media payload',()async{
    final dir=await Directory.systemTemp.createTemp();
    try{
      final mvhd=ByteData(20)..setUint32(12,1000)..setUint32(16,180000);
      final tkhd=ByteData(84)..setUint32(76,1920*65536)..setUint32(80,1080*65536);
      final f=await File('${dir.path}/clip.mp4').writeAsBytes([
        ...box('ftyp',[105,115,111,109]),
        ...box('mdat',List.filled(1024,0)),
        ...box('moov',[...box('mvhd',mvhd.buffer.asUint8List()),...box('trak',box('tkhd',tkhd.buffer.asUint8List()))])
      ]);
      final data=await readVideoMetadata(f);
      expect(data['duration_ms'],180000);
      expect(data['video_width'],1920);
      expect(data['video_height'],1080);
    }finally{await dir.delete(recursive:true);}
  });
  test('truncated and unsupported files remain unknown rather than short',()async{
    final dir=await Directory.systemTemp.createTemp();
    try{
      final f=await File('${dir.path}/bad.mp4').writeAsBytes([0,0,0,100,109,111,111,118,1]);
      expect((await readVideoMetadata(f))['duration_ms'],isNull);
    }finally{await dir.delete(recursive:true);}
  });
}
