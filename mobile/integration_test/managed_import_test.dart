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
  final observed=Completer<({String route,int length,String? asset,List<int> payload})>();
  try{
   await tester.pumpWidget(app.IrisApp(managedFixture:app.ManagedImportFixture(() async=>fixture,
      (route,headers,data,length)async{
       // App worker callbacks can run during tester.pump; record observations
       // and assert them from the test driver, outside the Flutter guard.
       final payload=await data?.expand((part)=>part).toList()??<int>[];
       observed.complete((route:route,length:length,asset:headers['X-Mnemosyne-Asset'],payload:payload));
       await permitted.future;
       return {'receipt':'03635c95-1357-4150-8e38-ebc649aacb97','sha256':sha256.convert(bytes).toString(),'bytes':bytes.length,'verified':true};
      })));
   final button=find.byKey(const ValueKey('managed-import-photos'));
   await until(tester,()=>button.hitTestable().evaluate().isNotEmpty && find.text('Library ready').evaluate().isNotEmpty,'initial library readiness');
   expect(find.textContaining('backs up selected imports to private Mnemosyne storage'),findsOneWidget);
   expect(tester.takeException(),isNull);
   expect(observed.isCompleted,isFalse);
   await tester.tap(button);
   await until(tester,()=>find.text('ManagedFixture.png').evaluate().isNotEmpty,'local original and visible catalog item');
   await until(tester,()=>observed.isCompleted,'synthetic provider invocation');
   final sent=await observed.future;
   expect(sent.route,'upload');
   expect(sent.length,bytes.length);
   expect(sent.asset,sha256.convert(bytes).toString());
   expect(sent.payload,bytes);
   expect(find.textContaining('1 verified'),findsNothing);
   permitted.complete();
   await until(tester,()=>find.textContaining('1 verified, 0 waiting').evaluate().isNotEmpty,'verified managed receipt');
   expect(tester.takeException(),isNull);
  }finally{
   if(!permitted.isCompleted)permitted.complete();
   await tester.pumpWidget(const SizedBox.shrink());
   await temp.delete(recursive:true);
  }
 },timeout:const Timeout(Duration(minutes:5)));
}
