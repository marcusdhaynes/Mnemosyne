import 'dart:typed_data';
import 'package:image/image.dart' as im;

/// Difference hash, encoded as eight bytes (16 hex characters).
/// A low-texture image is intentionally excluded to reduce false matches.
String? visualFingerprint(Uint8List bytes){
  try{
    final input=im.decodeJpg(bytes);
    if(input==null||input.width<9||input.height<8)return null;
    final small=im.copyResize(input,width:9,height:8,interpolation:im.Interpolation.average);
    double gray(int x,int y){final p=small.getPixel(x,y);return .299*p.r+.587*p.g+.114*p.b;}
    final output=StringBuffer();
    double variation=0;
    for(var y=0;y<8;y++){
      var row=0;
      for(var x=0;x<8;x++){
        final d=gray(x+1,y)-gray(x,y);
        variation+=d.abs();
        row=(row<<1)|(d>0?1:0);
      }
      output.write(row.toRadixString(16).padLeft(2,'0'));
    }
    return variation/64<3?null:output.toString();
  }catch(_){return null;}
}
bool validVisualHash(String hash)=>RegExp(r'^[0-9a-f]{16}$').hasMatch(hash);
List<int> visualBands(String hash){
  if(!validVisualHash(hash))throw ArgumentError('Invalid visual hash');
  return [for(var i=0;i<16;i+=2)int.parse(hash.substring(i,i+2),radix:16)];
}
int visualDistance(String a,String b){
  final aa=visualBands(a),bb=visualBands(b);
  var distance=0;
  for(var i=0;i<8;i++){
    var x=aa[i]^bb[i];
    while(x!=0){x&=x-1;distance++;}
  }
  return distance;
}
const visualThreshold=6;
