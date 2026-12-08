import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:iris/main.dart' as app;
import 'package:path/path.dart' as p;

Future<void> until(WidgetTester tester,bool Function() ready,String phase) async {
  for(var i=0;i<180;i++){
    await tester.pump(const Duration(milliseconds:250));
    if(ready())return;
  }
  fail('Timed out during $phase. Visible state: ${tester.widgetList<Text>(find.byType(Text)).map((item)=>item.data).whereType<String>().take(35).join(' | ')}');
}
void main(){
 IntegrationTestWidgetsFlutterBinding.ensureInitialized();
 testWidgets('real Import Photos UI saves local media before a managed receipt', (tester) async{
  expect(Platform.isAndroid||Platform.isIOS,isTrue);
  final temp=await Directory.systemTemp.createTemp('mn-managed-real-ui');
  final fixture=File(p.join(temp.path,'ManagedFixture.png'));
  final bytes=base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');
  await fixture.writeAsBytes(bytes,flush:true);
  final permitted=Completer<void>();
  var started=false;
  Object? fixtureFailure;
  try{
   await tester.pumpWidget(app.IrisApp(managedFixture:app.ManagedImportFixture(() async=>fixture,
      (route,headers,data,length)async{
       started=true;
       try{
       expect(route,'upload');
       expect(length,bytes.length);
       expect(headers['X-Mnemosyne-Asset'],sha256.convert(bytes).toString());
       expect(await data!.expand((part)=>part).toList(),bytes);
       }catch(e){fixtureFailure=e;rethrow;}
       await permitted.future;
       return {'receipt':'03635c95-1357-4150-8e38-ebc649aacb97','sha256':sha256.convert(bytes).toString(),'bytes':bytes.length,'verified':true};
      })));
   final button=find.byKey(const ValueKey('managed-import-photos'));
   await until(tester,()=>button.hitTestable().evaluate().isNotEmpty && find.text('Library ready').evaluate().isNotEmpty,'initial library readiness');
   expect(find.textContaining('backs up selected imports to private Mnemosyne storage'),findsOneWidget);
   expect(tester.takeException(),isNull);
   expect(started,isFalse);
   await tester.tap(button);
   await until(tester,()=>find.text('ManagedFixture.png').evaluate().isNotEmpty,'local original and visible catalog item');
   await until(tester,()=>started,'synthetic provider invocation');
   expect(fixtureFailure,isNull);
   expect(find.textContaining('1 verified'),findsNothing);
   permitted.complete();
   await until(tester,()=>find.textContaining('1 verified, 0 waiting').evaluate().isNotEmpty,'verified managed receipt');
   expect(fixtureFailure,isNull);
   expect(tester.takeException(),isNull);
  }finally{
   if(!permitted.isCompleted)permitted.complete();
   await tester.pumpWidget(const SizedBox.shrink());
   await temp.delete(recursive:true);
  }
 },timeout:const Timeout(Duration(minutes:5)));
}
