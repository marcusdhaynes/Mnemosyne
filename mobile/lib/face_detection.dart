import 'dart:io';
import 'dart:math' as math;
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:image/image.dart' as im;

bool get faceDetectionSupported=>Platform.isAndroid||Platform.isIOS;

Map<String,double>? normalizedFace(double left,double top,double right,double bottom,int width,int height){
  if(width<=0||height<=0||![left,top,right,bottom].every((v)=>v.isFinite))return null;
  final x=math.max(0.0,left/width),y=math.max(0.0,top/height);
  final r=math.min(1.0,right/width),b=math.min(1.0,bottom/height);
  if(r<=x||b<=y)return null;
  return {'x':x,'y':y,'w':r-x,'h':b-y};
}
class LocalFaceDetector{
  final FaceDetector _detector=FaceDetector(options:FaceDetectorOptions(performanceMode:FaceDetectorMode.accurate,minFaceSize:0.1));
  Future<List<Map<String,double>>> detect(File file) async {
    if(!faceDetectionSupported)throw UnsupportedError('Automatic detection currently supports Android and iOS');
    if(await file.length()>1024*1024)throw StateError('Preview too large');
    final preview=im.decodeJpg(await file.readAsBytes());
    if(preview==null||preview.width>320||preview.height>320)throw StateError('Invalid cached preview');
    final faces=await _detector.processImage(InputImage.fromFilePath(file.path));
    final boxes=<Map<String,double>>[];
    for(final face in faces){
      final r=face.boundingBox;
      final box=normalizedFace(r.left,r.top,r.right,r.bottom,preview.width,preview.height);
      if(box!=null)boxes.add(box);
    }
    return boxes;
  }
  Future<void> close()=>_detector.close();
}
