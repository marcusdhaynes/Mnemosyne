import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/private_stage.dart';
import 'package:path/path.dart' as p;
void main(){
 test('cleanup only selects marked, old, immediate stage directories',()async{
   final home=await Directory.systemTemp.createTemp('mnemosyne-stage-test-');
   try{
     final old=await createPrivateStage(home,'crypto'),fresh=await createPrivateStage(home,'ocr');
     final fake=await Directory(p.join(home.path,'Mnemosyne-crypto-stage-unmarked')).create();
     final library=await Directory(p.join(home.path,'Iris')).create();
     final now=DateTime.now();
     await File(p.join(old.path,'.mnemosyne-stage-v1')).setLastModified(now.subtract(const Duration(days:2)));
     final eligible=await stalePrivateStages(home,now:now);
     expect(eligible.map((d)=>d.path),[old.path]);
     expect(await removeStalePrivateStages(home,[old,fresh,fake,library],now:now),1);
     expect(await old.exists(),false);expect(await fresh.exists(),true);expect(await fake.exists(),true);expect(await library.exists(),true);
   }finally{await home.delete(recursive:true);}
 });
}
