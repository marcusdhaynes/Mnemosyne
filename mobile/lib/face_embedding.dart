import 'dart:io';
import 'dart:math' as math;
import 'package:crypto/crypto.dart';
import 'package:image/image.dart' as im;
import 'package:tflite_flutter/tflite_flutter.dart';
import 'identity_matching.dart';

bool get embeddingSupported=>Platform.isAndroid||Platform.isIOS;
const maxModelBytes=32*1024*1024;

class LocalEmbeddingModel {
  final Interpreter _interpreter;
  final String fingerprint;
  final int dimensions;
  LocalEmbeddingModel._(this._interpreter,this.fingerprint,this.dimensions);
  static Future<LocalEmbeddingModel> open(File file) async {
    if(!embeddingSupported)throw UnsupportedError('Mobile inference only in this build');
    final len=await file.length();
    if(len<16||len>maxModelBytes)throw ArgumentError('Model must be between 16 bytes and 32 MiB');
    final bytes=await file.readAsBytes();
    if(bytes.length!=len||bytes[4]!=84||bytes[5]!=70||bytes[6]!=76||bytes[7]!=51)throw FormatException('Invalid TFLite model');
    final engine=Interpreter.fromBuffer(bytes);
    try{
      final input=engine.getInputTensor(0),output=engine.getOutputTensor(0);
      if(engine.getInputTensors().length!=1||engine.getOutputTensors().length!=1||
        input.shape.join(',')!='1,112,112,3'||input.type!=TensorType.float32||
        output.shape.length!=2||output.shape.first!=1||![128,192,512].contains(output.shape.last)||output.type!=TensorType.float32){
        throw FormatException('Expected float32 RGB [1,112,112,3] and [1,128/192/512]');
      }
      return LocalEmbeddingModel._(engine,sha256.convert(bytes).toString(),output.shape.last);
    }catch(_){engine.close();rethrow;}
  }
  Future<List<double>> embed(File file,Map<String,Object?> face) async {
    if(await file.length()>1024*1024)throw StateError('Preview too large');
    final image=im.decodeJpg(await file.readAsBytes());
    if(image==null||image.width>320||image.height>320)throw StateError('Invalid cached preview');
    final x=(face['x'] as num).toDouble(),y=(face['y'] as num).toDouble(),w=(face['w'] as num).toDouble(),h=(face['h'] as num).toDouble();
    final left=(x*image.width).floor().clamp(0,image.width-1).toInt();
    final top=(y*image.height).floor().clamp(0,image.height-1).toInt();
    final right=((x+w)*image.width).ceil().clamp(left+1,image.width).toInt();
    final bottom=((y+h)*image.height).ceil().clamp(top+1,image.height).toInt();
    if(math.min(right-left,bottom-top)<48)throw StateError('Face crop below 48 pixels');
    final crop=im.copyResize(im.copyCrop(image,x:left,y:top,width:right-left,height:bottom-top),width:112,height:112);
    final input=[List.generate(112,(y)=>List.generate(112,(x){
      final p=crop.getPixel(x,y);
      return [(p.r.toDouble()-127.5)/127.5,(p.g.toDouble()-127.5)/127.5,(p.b.toDouble()-127.5)/127.5];
    }))];
    final output=[List<double>.filled(dimensions,0)];
    _interpreter.run(input,output);
    return normalizeEmbedding(output.single);
  }
  void close()=>_interpreter.close();
}
