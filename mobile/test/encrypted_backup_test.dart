import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/encrypted_backup.dart';
import 'package:path/path.dart' as p;
void main(){
 TestWidgetsFlutterBinding.ensureInitialized();
 test('authenticated backup round trip, wrong password, tampering and truncation',()async{
   final root=await Directory.systemTemp.createTemp('mnemosyne-encrypted-');
   try{
     final plain=await Directory(p.join(root.path,'plain')).create(),originals=await Directory(p.join(plain.path,'originals')).create();
     final asset='a'*64+'.jpg';
     final bytes=List<int>.generate(encryptedChunk+13,(i)=>i%251);
     await File(p.join(plain.path,'catalog.db')).writeAsString('private catalog');
     await File(p.join(plain.path,'backup.json')).writeAsString('private marker');
     await File(p.join(originals.path,asset)).writeAsBytes(bytes);
     final archive=File(p.join(root.path,'backup.mnbak'));
     const password='a strong test passphrase';
     await encryptBackupFolder(plain,archive,password,cancelled:()=>false);
     final out=Directory(p.join(root.path,'restored'));
     await decryptBackupFile(archive,out,password,cancelled:()=>false);
     expect(await File(p.join(out.path,'catalog.db')).readAsString(),'private catalog');
     expect(await File(p.join(out.path,'originals',asset)).readAsBytes(),bytes);
     final wrong=Directory(p.join(root.path,'wrong'));
     await expectLater(decryptBackupFile(archive,wrong,'another wrong password',cancelled:()=>false),throwsA(anything));
     expect(await wrong.exists(),false);
     final encrypted=await archive.readAsBytes();
     final corrupted=File(p.join(root.path,'corrupt.mnbak'));
     encrypted[70]^=1;await corrupted.writeAsBytes(encrypted);
     final bad=Directory(p.join(root.path,'bad'));
     await expectLater(decryptBackupFile(corrupted,bad,password,cancelled:()=>false),throwsA(anything));
     expect(await bad.exists(),false);
     encrypted[70]^=1;await corrupted.writeAsBytes(encrypted.sublist(0,encrypted.length-1));
     await expectLater(decryptBackupFile(corrupted,bad,password,cancelled:()=>false),throwsA(anything));
     expect(await bad.exists(),false);
     await expectLater(encryptBackupFolder(plain,archive,password,cancelled:()=>false),throwsA(anything));
     expect(await archive.exists(),true);
   }finally{await root.delete(recursive:true);}
 },timeout:const Timeout(Duration(minutes:5)));
}
