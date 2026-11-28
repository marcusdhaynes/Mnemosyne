import 'package:flutter_test/flutter_test.dart';
import 'package:iris/face_detection.dart';
void main(){
  test('normalizes and clamps detected preview rectangles',(){
    final box=normalizedFace(-10,20,110,120,100,100)!;
    expect(box['x'],0);
    expect(box['y'],0.2);
    expect(box['w'],1);
    expect(box['h'],0.8);
  });
  test('rejects invalid or outside-image face coordinates',(){
    expect(normalizedFace(0,0,10,10,0,20),isNull);
    expect(normalizedFace(double.nan,0,10,10,20,20),isNull);
    expect(normalizedFace(30,30,40,40,20,20),isNull);
    expect(normalizedFace(10,10,5,5,20,20),isNull);
  });
}
