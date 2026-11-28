import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/photo_metadata.dart';

Uint8List exifFixture(Endian endian){
  final b=ByteData(256);
  b.setUint16(0,endian==Endian.little?0x4949:0x4d4d);
  void s(int p,int v)=>b.setUint16(p,v,endian);
  void l(int p,int v)=>b.setUint32(p,v,endian);
  void entry(int p,int tag,int type,int count,int value){
    s(p,tag);s(p+2,type);l(p+4,count);
    if(type==3&&count==1){s(p+8,value);}else{l(p+8,value);}
  }
  void str(int p,String text){for(var i=0;i<text.length;i++){b.setUint8(p+i,text.codeUnitAt(i));}}
  s(2,42);l(4,8);
  s(8,5);
  entry(10,0x010f,2,6,80);
  entry(22,0x0110,2,6,86);
  entry(34,0x0112,3,1,6);
  entry(46,0x8769,4,1,100);
  entry(58,0x8825,4,1,140);
  str(80,'Canon');str(86,'EOS R');
  s(100,1);entry(102,0x9003,2,20,116);
  str(116,'2020:02:29 14:30:12');
  s(140,4);
  entry(142,1,2,2,0);b.setUint8(150,78);
  entry(154,2,5,3,196);
  entry(166,3,2,2,0);b.setUint8(174,87);
  entry(178,4,5,3,220);
  for(final pair in [(196,40),(204,30),(212,0),(220,74),(228,0),(236,0)]){
    l(pair.$1,pair.$2);l(pair.$1+4,1);
  }
  final data=b.buffer.asUint8List();
  final length=data.length+8;
  return Uint8List.fromList([0xff,0xd8,0xff,0xe1,length>>8,length&255,69,120,105,102,0,0,...data,0xff,0xc0,0,11,8,0,32,0,64,1,1,0x11,0,0xff,0xd9]);
}
void main(){
  for(final endian in [Endian.little,Endian.big]){
    test('reads EXIF camera, wall clock, orientation and signed GPS',(){
      final m=parsePhotoMetadata(exifFixture(endian));
      expect(m['format'],'JPEG');
      expect(m['captured'],'2020-02-29 14:30:12');
      expect(m['make'],'Canon');
      expect(m['model'],'EOS R');
      expect(m['orientation'],6);
      expect(m['latitude'],40.5);
      expect(m['longitude'],-74.0);
      expect(m['width'],64);
      expect(m['height'],32);
    });
  }
  test('truncated metadata never throws',(){
    final bytes=exifFixture(Endian.little);
    for(var i=0;i<bytes.length;i++){
      expect(()=>parsePhotoMetadata(Uint8List.sublistView(bytes,0,i)),returnsNormally);
    }
  });
  test('validates calendar dates and distinguishes screenshot filename matches',(){
    expect(normalizeCaptureDate('2023:02:29 01:02:03'),isNull);
    expect(normalizeCaptureDate('2024:02:29 01:02:03'),'2024-02-29 01:02:03');
    expect(normalizeCaptureDate('2024:12:01 25:00:00'),isNull);
    expect(screenshotName('Screenshot_2024.png'),true);
    expect(screenshotName('holiday.jpg'),false);
  });
}
