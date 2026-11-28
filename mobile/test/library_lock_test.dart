import 'package:flutter_test/flutter_test.dart';
import 'package:iris/library_lock.dart';
void main(){
 test('salted verifier round trip and wrong password rejection',()async{
   const password='a strong unique password';
   final a=await LibraryLockVerifier.create(password),b=await LibraryLockVerifier.create(password);
   expect(a.encode(),isNot(b.encode()));expect(a.encode(),isNot(contains(password)));
   final decoded=LibraryLockVerifier.decode(a.encode());
   expect(await decoded.matches(password),true);expect(await decoded.matches('another incorrect password'),false);
   expect(await decoded.matches('short'),false);
 },timeout:const Timeout(Duration(minutes:3)));
 test('malformed lock record is rejected',(){
   expect(()=>LibraryLockVerifier.decode('{}'),throwsFormatException);
   expect(()=>LibraryLockVerifier.decode('{"format":1,"salt":"AA==","verifier":"AA=="}'),throwsFormatException);
 });
}
