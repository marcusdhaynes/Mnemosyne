import 'dart:io';
import 'dart:typed_data';

const metadataReadLimit=1024*1024;
Future<Map<String,Object?>> readPhotoMetadata(File file) async {
  final h=await file.open();
  try{return parsePhotoMetadata(await h.read(metadataReadLimit));}
  finally{await h.close();}
}

Map<String,Object?> parsePhotoMetadata(Uint8List bytes){
  final out=<String,Object?>{};
  if(bytes.length<4)return out;
  final b=ByteData.sublistView(bytes);
  if(bytes.length>=24&&b.getUint32(0)==0x89504e47&&b.getUint32(4)==0x0d0a1a0a&&b.getUint32(12)==0x49484452){
    out['format']='PNG';out['width']=b.getUint32(16);out['height']=b.getUint32(20);
    return out;
  }
  if(bytes[0]!=0xff||bytes[1]!=0xd8)return out;
  out['format']='JPEG';
  var i=2;
  while(i+4<=bytes.length){
    if(bytes[i++]!=0xff)break;
    while(i<bytes.length&&bytes[i]==0xff){i++;}
    if(i>=bytes.length)break;
    final marker=bytes[i++];
    if(marker==0xda||marker==0xd9)break;
    if(marker==0x01||(marker>=0xd0&&marker<=0xd7))continue;
    if(i+2>bytes.length)break;
    final length=b.getUint16(i);
    if(length<2||i+length>bytes.length)break;
    final start=i+2,end=i+length;
    if(const [0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].contains(marker)&&length>=8){
      out['height']=b.getUint16(start+1);out['width']=b.getUint16(start+3);
    }
    if(marker==0xe1&&end-start>=14&&b.getUint32(start)==0x45786966&&b.getUint16(start+4)==0){
      try{out.addAll(_Exif(ByteData.sublistView(bytes,start+6,end)).read());}catch(_){}
    }
    i=end;
  }
  return out;
}

String? normalizeCaptureDate(String? input){
  if(input==null)return null;
  final m=RegExp(r'^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$').firstMatch(input.trim());
  if(m==null)return null;
  final n=[for(var i=1;i<=6;i++)int.parse(m.group(i)!)];
  if(n[0]<1)return null;
  final d=DateTime.utc(n[0],n[1],n[2],n[3],n[4],n[5]);
  if(d.year!=n[0]||d.month!=n[1]||d.day!=n[2]||d.hour!=n[3]||d.minute!=n[4]||d.second!=n[5])return null;
  // Preserve EXIF wall clock without inventing a timezone.
  return m.group(1)!+'-'+m.group(2)!+'-'+m.group(3)!+' '+m.group(4)!+':'+m.group(5)!+':'+m.group(6)!;
}

class _Exif {
  final ByteData b;
  late final Endian e;
  _Exif(this.b){
    final order=b.getUint16(0);
    if(order!=0x4949&&order!=0x4d4d)throw const FormatException('TIFF byte order');
    e=order==0x4949?Endian.little:Endian.big;
    if(u16(2)!=42)throw const FormatException('TIFF signature');
  }
  bool fits(int p,int n)=>p>=0&&n>=0&&p<=b.lengthInBytes&&n<=b.lengthInBytes-p;
  int u16(int p)=>b.getUint16(p,e);
  int u32(int p)=>b.getUint32(p,e);
  Map<int,int> directory(int p){
    if(!fits(p,2))return {};
    final count=u16(p);
    if(count>512||!fits(p+2,count*12))return {};
    return {for(var i=0;i<count;i++)u16(p+2+i*12):p+2+i*12};
  }
  int? pointer(int? p)=>p!=null&&u16(p+2)==4&&u32(p+4)==1?u32(p+8):null;
  int? number(int? p){
    if(p==null||u32(p+4)!=1)return null;
    final t=u16(p+2);
    return t==3?u16(p+8):t==4?u32(p+8):null;
  }
  int? data(int p,int size){
    final offset=size<=4?p+8:u32(p+8);
    return fits(offset,size)?offset:null;
  }
  String? ascii(int? p){
    if(p==null||u16(p+2)!=2)return null;
    final count=u32(p+4);
    if(count==0||count>512)return null;
    final offset=data(p,count);
    if(offset==null)return null;
    final s=String.fromCharCodes([for(var j=0;j<count;j++)b.getUint8(offset+j)]).split('\u0000').first.trim();
    if(s.isEmpty)return null;
    return s.replaceAll(RegExp(r'[\x00-\x1f\x7f]'),' ').trim();
  }
  double? coordinate(int? p,String? ref,bool lat){
    if(p==null||u16(p+2)!=5||u32(p+4)!=3)return null;
    if(lat?ref!='N'&&ref!='S':ref!='E'&&ref!='W')return null;
    final offset=data(p,24);if(offset==null)return null;
    final values=<double>[];
    for(var i=0;i<3;i++){
      final denominator=u32(offset+i*8+4);
      if(denominator==0)return null;
      values.add(u32(offset+i*8)/denominator);
    }
    if(values[1]>=60||values[2]>=60)return null;
    final v=values[0]+values[1]/60+values[2]/3600;
    if(v>(lat?90:180))return null;
    return ref=='S'||ref=='W'?-v:v;
  }
  Map<String,Object?> read(){
    final root=directory(u32(4)),exif=directory(pointer(root[0x8769])??-1),gps=directory(pointer(root[0x8825])??-1);
    final date=normalizeCaptureDate(ascii(exif[0x9003]))??normalizeCaptureDate(ascii(exif[0x9004]));
    final make=ascii(root[0x010f]),model=ascii(root[0x0110]);
    final lat=coordinate(gps[2],ascii(gps[1]),true),lon=coordinate(gps[4],ascii(gps[3]),false);
    final orientation=number(root[0x0112]);
    return {
      if(date!=null)'captured':date,
      if(make!=null)'make':make,
      if(model!=null)'model':model,
      if(orientation!=null&&orientation>=1&&orientation<=8)'orientation':orientation,
      if(lat!=null&&lon!=null)'latitude':lat,
      if(lat!=null&&lon!=null)'longitude':lon,
    };
  }
}
bool screenshotName(String name)=>RegExp(r'(^|[^a-z])(?:screen[ _-]?shot|screen[ _-]?capture|screencap)([^a-z]|$)',caseSensitive:false).hasMatch(name);
