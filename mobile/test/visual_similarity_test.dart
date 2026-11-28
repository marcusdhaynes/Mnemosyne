import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as im;
import 'package:iris/visual_similarity.dart';

void main(){
  test('Hamming distance checks all 64 bits',(){
    expect(visualDistance('0000000000000000','ffffffffffffffff'),64);
    expect(visualDistance('123456789abcdef0','123456789abcdef1'),1);
    expect(visualDistance('123456789abcdef0','123456789abcdef0'),0);
    expect(()=>visualBands('bad'),throwsArgumentError);
  });
  test('scaled and recompressed gradient images have similar fingerprints',(){
    final image=im.Image(width:90,height:80);
    for(var y=0;y<80;y++){for(var x=0;x<90;x++){
      final value=(x*2+y%10).clamp(0,255).toInt();
      image.setPixelRgb(x,y,value,value,value);
    }}
    final a=visualFingerprint(Uint8List.fromList(im.encodeJpg(image,quality:95)));
    final b=visualFingerprint(Uint8List.fromList(im.encodeJpg(im.copyResize(image,width:180,height:160),quality:70)));
    expect(a,isNotNull);expect(b,isNotNull);
    expect(visualDistance(a!,b!),lessThanOrEqualTo(visualThreshold));
  });
  test('flat images and invalid JPEG data are excluded',(){
    expect(visualFingerprint(Uint8List.fromList(im.encodeJpg(im.Image(width:90,height:80)))),isNull);
    expect(visualFingerprint(Uint8List.fromList([1,2,3])),isNull);
  });
}
