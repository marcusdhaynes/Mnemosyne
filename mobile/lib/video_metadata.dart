import 'dart:io';
import 'dart:typed_data';

const videoExtensions=['mp4','mov','m4v','mkv','webm','avi','mpeg','mpg','3gp','mts','m2ts','wmv'];
bool isVideo(String name)=>RegExp(r'\.('+videoExtensions.join('|')+r')$',caseSensitive:false).hasMatch(name);
const shortVideoMs=180000;

/// Read container headers only; skip large media payloads by seeking.
Future<Map<String,Object?>> readVideoMetadata(File file) async {
  final handle=await file.open();
  try{
    final length=await handle.length();
    final parser=_Boxes(handle);
    await parser.walk(0,length,0);
    return parser.result;
  }finally{await handle.close();}
}
class _Boxes{
  final RandomAccessFile file;
  final result=<String,Object?>{};
  int budget=4096;
  bool recognized=false;
  _Boxes(this.file);
  Future<ByteData?> read(int position,int count) async {
    await file.setPosition(position);
    final bytes=await file.read(count);
    return bytes.length==count?ByteData.sublistView(bytes):null;
  }
  Future<void> walk(int start,int end,int depth) async {
    if(depth>4)return;
    var pos=start;
    while(pos+8<=end&&budget-->0){
      final header=await read(pos,8);if(header==null)return;
      var size=header.getUint32(0),head=8;
      final type=String.fromCharCodes([for(var i=4;i<8;i++)header.getUint8(i)]);
      if(size==1){
        final ext=await read(pos+8,8);if(ext==null)return;
        final hi=ext.getUint32(0),lo=ext.getUint32(4);
        if(hi>0x1fffff)return;
        size=hi*4294967296+lo;head=16;
      }else if(size==0){size=end-pos;}
      if(size<head||size>end-pos)return;
      final body=pos+head,stop=pos+size;
      if(depth==0&&type=='ftyp'){recognized=true;result['container']='ISO BMFF';}
      if(depth==0&&type=='moov'){
        recognized=true;result['container']='ISO BMFF';
        await walk(body,stop,depth+1);
      }else if(recognized&&depth==1&&type=='mvhd'){
        final version=await read(body,1);
        if(version!=null){
          final v=version.getUint8(0);
          final offset=v==0?12:v==1?20:-1;
          final count=v==0?8:12;
          if(offset>=0&&body+offset+count<=stop){
            final data=await read(body+offset,count);
            if(data!=null){
              final scale=data.getUint32(0);
              final high=v==1?data.getUint32(4):0;
              final low=data.getUint32(v==1?8:4);
              if(scale>0&&high<=0x1fffff&&!(v==0&&low==0xffffffff)){
                final ms=((high*4294967296+low)*1000/scale).round();
                if(ms>0&&ms<=315576000000)result['duration_ms']=ms;
              }
            }
          }
        }
      }else if(recognized&&depth==1&&type=='trak'){
        await walk(body,stop,depth+1);
      }else if(recognized&&depth==2&&type=='tkhd'&&stop-body>=84){
        final version=await read(body,1);
        if(version!=null){
          final v=version.getUint8(0),offset=v==0?76:v==1?88:-1;
          if(offset>=0&&body+offset+8<=stop){
            final data=await read(body+offset,8);
            if(data!=null){
              final w=data.getUint32(0)~/65536,h=data.getUint32(4)~/65536;
              if(w>0&&h>0&&w*h>((result['video_width'] as int? ?? 0)*(result['video_height'] as int? ?? 0))){
                result['video_width']=w;result['video_height']=h;
              }
            }
          }
        }
      }
      pos=stop;
    }
  }
}
