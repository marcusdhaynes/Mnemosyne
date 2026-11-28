import 'dart:convert';
import 'dart:math';
import 'package:cryptography/cryptography.dart';

const libraryLockKey='library-lock-v1';
const lockIterations=600000;
bool validLockPassword(String password)=>password.length>=12&&password.length<=1024;
Future<List<int>> _derive(String password,List<int> salt)async{
  final key=await Pbkdf2(macAlgorithm:Hmac.sha256(),iterations:lockIterations,bits:256).deriveKey(secretKey:SecretKey(utf8.encode(password)),nonce:salt);
  return key.extractBytes();
}
class LibraryLockVerifier{
  final List<int> salt,verifier;
  LibraryLockVerifier._(this.salt,this.verifier);
  static Future<LibraryLockVerifier> create(String password)async{
    if(!validLockPassword(password))throw ArgumentError('Use 12–1024 characters');
    final random=Random.secure(),salt=List<int>.generate(32,(_)=>random.nextInt(256));
    return LibraryLockVerifier._(salt,await _derive(password,salt));
  }
  factory LibraryLockVerifier.decode(String raw){
    if(raw.length>512)throw const FormatException('Invalid lock record');
    final value=jsonDecode(raw);
    if(value is! Map<String,dynamic>||value['format']!=1||value['salt'] is! String||value['verifier'] is! String)throw const FormatException('Invalid lock record');
    final salt=base64Decode(value['salt'] as String),verifier=base64Decode(value['verifier'] as String);
    if(salt.length!=32||verifier.length!=32)throw const FormatException('Invalid lock record');
    return LibraryLockVerifier._(salt,verifier);
  }
  String encode()=>jsonEncode({'format':1,'salt':base64Encode(salt),'verifier':base64Encode(verifier)});
  Future<bool> matches(String password)async{
    if(!validLockPassword(password))return false;
    final candidate=await _derive(password,salt);
    var difference=0;
    for(var i=0;i<verifier.length;i++){difference|=candidate[i]^verifier[i];}
    return difference==0;
  }
}
