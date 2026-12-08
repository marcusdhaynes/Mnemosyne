import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/owner_drive.dart';

void main() {
  test('original reaches the authenticated relay in chunks; reject owner change and forged completion', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final dir = await Directory.systemTemp.createTemp('mnemosyne-drive-test');
    final file = await File('${dir.path}/original.png').writeAsBytes(List.generate(262147, (i) => i % 256));
    final original = await file.readAsBytes();
    final hash = sha256.convert(original).toString();
    final received = <int>[];
    const code = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';
    var owner = 'device_test_owner', begins = 0, premature = false;
    server.listen((request) async {
      expect(request.headers.value('authorization'), 'Bearer $code');
      Object result;
      if (request.method == 'POST') {
        final json = jsonDecode(await utf8.decoder.bind(request).join());
        if (json['action'] == 'status') {
          result = {'connected':true,'account':owner};
        } else {
          expect(json['id'],hash);
          expect(json['size'],original.length);
          expect(json['name'],'original.png');
          expect(json['deviceLabel'],'iPhone');
          begins++;
          received.clear();
          result = {'session':'opaque-session','chunk':262144};
        }
      } else {
        expect(request.headers.value('x-upload-session'),'opaque-session');
        expect(request.headers.value('x-upload-offset'),'${received.length}');
        await for (final bytes in request) {received.addAll(bytes);}
        result = premature || received.length == original.length
            ? {'receipt':{'driveId':'mock_FileID','verifiedAt':1}} : {'next':received.length};
      }
      request.response.write(jsonEncode(result));
      await request.response.close();
    });
    final relay = OwnerRelay(testEndpoint: Uri.parse('http://127.0.0.1:${server.port}'));
    addTearDown(() async {relay.close();await server.close(force:true);await dir.delete(recursive:true);});
    Future<String> go({bool allow = true}) => relay.upload(code,owner:'device_test_owner',file:file,hash:hash,
      size:original.length,name:'original.png',device:'test',batch:'202612080101',deviceLabel:'iPhone',allowed:()=>allow);
    expect(await go(),'mock_FileID');
    expect(received,original);
    owner='wrong_owner';
    await expectLater(go(),throwsA(isA<DriveIssue>()));
    expect(begins,1);
    await expectLater(go(allow:false),throwsA(isA<DriveIssue>()));
    expect(begins,1);
    owner='device_test_owner';
    premature=true;
    await expectLater(go(),throwsA(isA<DriveIssue>()));
    expect(received.length,262144);
  });
}
