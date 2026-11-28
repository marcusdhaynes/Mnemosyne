import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'ocr_text.dart';

bool get mobileOcr=>Platform.isAndroid||Platform.isIOS;
bool get desktopOcr=>Platform.isWindows||Platform.isLinux||Platform.isMacOS;
bool validOcrLanguages(String value)=>value.length<=64&&RegExp(r'^[a-zA-Z0-9_]+(\+[a-zA-Z0-9_]+)*$').hasMatch(value);

class LocalOcr {
  final String languages;
  final TextRecognizer? _recognizer;
  LocalOcr({this.languages='eng'}):_recognizer=mobileOcr?TextRecognizer(script:TextRecognitionScript.latin):null{
    if(!validOcrLanguages(languages))throw ArgumentError('Invalid OCR language codes');
  }
  String get source=>mobileOcr?'mlkit-latin-v1':'tesseract-v1:'+languages;
  Future<String> recognize(File image) async {
    if(mobileOcr){
      final result=await _recognizer!.processImage(InputImage.fromFilePath(image.path));
      return cleanOcrText(result.text);
    }
    if(!desktopOcr)throw UnsupportedError('OCR not available on this platform');
    final process=await Process.start('tesseract',[image.path,'stdout','-l',languages],runInShell:false);
    final output=<int>[];
    var overflow=false;
    final stdoutDone=process.stdout.forEach((chunk){
      if(output.length+chunk.length>512*1024){overflow=true;process.kill();}else if(!overflow){output.addAll(chunk);}
    });
    final stderrDone=process.stderr.drain<void>();
    final code=await process.exitCode.timeout(const Duration(seconds:45),onTimeout:(){process.kill();return -1;});
    await Future.wait<void>([stdoutDone,stderrDone]).timeout(const Duration(seconds:5));
    if(code!=0||overflow)throw StateError('Local OCR failed; check Tesseract installation and language packs.');
    return cleanOcrText(utf8.decode(output,allowMalformed:true));
  }
  Future<void> close()async{await _recognizer?.close();}
}
