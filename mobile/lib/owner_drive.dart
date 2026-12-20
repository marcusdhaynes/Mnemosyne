import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'catalog.dart';

const ownerSetup = 'https://marcusdhaynes.github.io/Mnemosyne/owner-setup.html';
const _relay = 'https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-owner-backup';
final _code = RegExp(r'^[A-Za-z0-9_-]{43,128}$');
final _identity = RegExp(r'^[A-Za-z0-9_-]{1,256}$');
final _hash = RegExp(r'^[a-f0-9]{64}$');

class DriveIssue implements Exception {
  DriveIssue(this.message);
  final String message;
}

class DriveFileIssue extends DriveIssue {
  DriveFileIssue(super.message);
}

String _deviceId() {
  final random = Random.secure();
  final bytes = List.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0,8)}-${hex.substring(8,12)}-${hex.substring(12,16)}-${hex.substring(16,20)}-${hex.substring(20)}';
}

class OwnerRelay {
  OwnerRelay({HttpClient? client, Uri? testEndpoint})
      : _http = client ?? HttpClient(), _endpoint = testEndpoint ?? Uri.parse(_relay) {
    _http.connectionTimeout = const Duration(seconds: 15);
  }
  final HttpClient _http;
  final Uri _endpoint;
  static const timeout = Duration(seconds: 45);
  void close() => _http.close(force: true);
  Future<Map<String,dynamic>> _request(String code, {Map<String,Object?>? json, List<int>? bytes, String? session, int? offset}) async {
    final req = await _http.openUrl(bytes == null ? 'POST' : 'PUT', _endpoint).timeout(timeout);
    req.followRedirects = false;
    req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $code');
    if (bytes == null) {
      req.headers.contentType = ContentType.json;
      req.write(jsonEncode(json));
    } else {
      req.headers.contentType = ContentType.binary;
      req.headers.set('X-Upload-Session', session!);
      req.headers.set('X-Upload-Offset', offset!);
      req.headers.set('X-Upload-Length', bytes.length);
      req.contentLength = bytes.length;
      req.add(bytes);
    }
    try {
      final res = await req.close().timeout(timeout);
      final data = <int>[];
      await for (final chunk in res.timeout(timeout)) {
        if (data.length + chunk.length > 32768) throw DriveIssue('Invalid Drive reply.');
        data.addAll(chunk);
      }
      if (res.statusCode == 400 && json != null && json['action'] == 'begin') {
        throw DriveFileIssue('Drive rejected this file type, name, or size.');
      }
      switch (res.statusCode) {
        case 200: return (jsonDecode(utf8.decode(data)) as Map).cast<String,dynamic>();
        case 401: throw DriveIssue('Owner device code rejected. Reconnect in Google Drive backup.');
        case 503: throw DriveIssue('The storage administrator has not connected Google Drive, or the service is unavailable.');
        default: throw DriveIssue('Drive upload service returned HTTP ${res.statusCode}.');
      }
    } catch (_) {
      req.abort();
      rethrow;
    }
  }

  Future<Map<String,dynamic>> provision(String installId, String label) async {
    final req = await _http.openUrl('POST', _endpoint.replace(path: '${_endpoint.path}/provision')).timeout(timeout);
    req.followRedirects = false;
    req.headers.contentType = ContentType.json;
    req.write(jsonEncode({'installId':installId,'label':label}));
    try {
      final res = await req.close().timeout(timeout);
      final data = <int>[];
      await for (final chunk in res.timeout(timeout)) {
        if (data.length + chunk.length > 32768) throw DriveIssue('Invalid Drive reply.');
        data.addAll(chunk);
      }
      if (res.statusCode != 200) throw DriveIssue('Automatic backup setup is unavailable right now.');
      final result = (jsonDecode(utf8.decode(data)) as Map).cast<String,dynamic>();
      final key = result['deviceKey'], account = result['account'];
      if (key is! String || !_code.hasMatch(key) || account is! String || !_identity.hasMatch(account)) {
        throw DriveIssue('Automatic backup setup returned an invalid reply.');
      }
      return result;
    } catch (_) {
      req.abort();
      rethrow;
    }
  }

  Future<String> owner(String code) async {
    if (!_code.hasMatch(code)) throw DriveIssue('Enter a valid private owner device code.');
    final result = await _request(code, json:{'action':'status'});
    final owner = result['account'];
    if (result['connected'] != true || owner is! String || !_identity.hasMatch(owner)) {
      throw DriveIssue('Drive did not confirm the storage owner.');
    }
    return owner;
  }

  Future<String> upload(String code, {required String owner, required File file, required String hash,
    required int size, required String name, required String device, required String batch,
    required String deviceLabel, required bool Function() allowed}) async {
    void check() {if (!allowed()) throw DriveIssue('Drive backup paused.');}
    String receipt(dynamic value) {
      if (value is! Map || value['driveId'] is! String || !_identity.hasMatch(value['driveId'] as String) ||
          value['verifiedAt'] is! num || (value['verifiedAt'] as num) <= 0) throw DriveIssue('No verified Drive receipt.');
      return value['driveId'] as String;
    }
    check();
    if (!_hash.hasMatch(hash) || size < 1 || await file.length() != size ||
        (await sha256.bind(file.openRead()).first).toString() != hash) throw DriveFileIssue('Original size or checksum changed.');
    check();
    // Check before each new file; the relay also pins the owner in the chunk session.
    if (await this.owner(code) != owner) throw DriveIssue('The Drive storage account changed. No files were sent to it.');
    check();
    final start = await _request(code, json:{'action':'begin','id':hash,'size':size,'name':name,'device':device,
      'batch':batch,'deviceLabel':deviceLabel});
    if (start['receipt'] != null) return receipt(start['receipt']);
    final session = start['session'], chunk = start['chunk'];
    if (session is! String || session.isEmpty || session.length > 12000 ||
        chunk is! int || chunk < 262144 || chunk > 4194304 || chunk % 262144 != 0) throw DriveIssue('Invalid Drive upload session.');
    final reader = await file.open();
    try {
      var offset = 0;
      while (offset < size) {
        check();
        final count = min(chunk, size-offset);
        final bytes = await reader.read(count);
        if (bytes.length != count) throw DriveIssue('Original became unavailable.');
        check();
        final reply = await _request(code, bytes:bytes, session:session, offset:offset);
        final end = offset+count;
        if (reply['receipt'] != null) {
          if (end != size) throw DriveIssue('Premature Drive receipt.');
          return receipt(reply['receipt']);
        }
        if (reply['next'] != end || end >= size) throw DriveIssue('Invalid Drive upload offset.');
        offset=end;
      }
      throw DriveIssue('No verified Drive receipt.');
    } finally { await reader.close(); }
  }
}

class MobileDriveBackup {
  MobileDriveBackup(this.catalog);
  final Catalog catalog;
  static const _store = MethodChannel('mnemosyne/owner-drive');
  static const _owner = 'drive-owner-v1', _device = 'drive-device-v1', _batch = 'drive-batch-v1', _enabled = 'drive-enabled-v1';
  OwnerRelay? _client;
  bool get active => _client != null;
  bool _requested = false, _paused = false;
  final _receipts = 'owner_drive_receipts_v1';

  Future<bool> get enabled async => await catalog.readSetting(_enabled) == '1';

  Future<void> connect(String code) async {
    final client = OwnerRelay();
    try {
      final owner = await client.owner(code);
      final pinned = await catalog.readSetting(_owner);
      if (pinned != null && pinned != owner) throw DriveIssue('This library is pinned to a different Drive account.');
      if (pinned == null) await catalog.setting(_owner,owner);
      if (await catalog.readSetting(_device) == null) await catalog.setting(_device,_deviceId());
      if (await catalog.readSetting(_batch) == null) {
        await catalog.setting(_batch,DateTime.now().toUtc().toIso8601String().replaceAll(RegExp(r'[^0-9]'),'').substring(0,12));
      }
      await _store.invokeMethod<void>('save',code);
      await catalog.setting(_enabled,'1');
      _paused=false;
    } finally {client.close();}
  }
  Future<void> autoConnect() async {
    final existing = await _store.invokeMethod<String>('read');
    if (existing != null) {
      if (!await enabled) await catalog.setting(_enabled,'1');
      _paused=false;
      return;
    }
    var device = await catalog.readSetting(_device);
    if (device == null) {
      device = _deviceId();
      await catalog.setting(_device,device);
    }
    final client = OwnerRelay();
    try {
      final result = await client.provision(device, Platform.isIOS ? 'iPhone' : 'Android');
      await connect(result['deviceKey'] as String);
    } finally { client.close(); }
  }

  void interrupt() { _client?.close(); }
  Future<void> pause() async {
    _paused=true;
    _requested=false;
    interrupt();
    await catalog.setting(_enabled,'0');
  }
  Future<void> drain({required bool Function() allowed, required void Function(String) progress}) async {
    if (_paused || !allowed()) return;
    if (active) {_requested=true;return;}
    _requested=false;
    final client = OwnerRelay();
    _client = client;
    try {
      if (await _store.invokeMethod<String>('read') == null) {
        try {
          await autoConnect();
        } on DriveIssue catch (issue) {
          progress('${issue.message} Local originals retained.');
          return;
        }
      }
      if (!await enabled) {
        progress('Drive backup is off. Originals are local. Open Google Drive backup to connect.');
        return;
      }
      final code = await _store.invokeMethod<String>('read');
      final owner = await catalog.readSetting(_owner);
      final device = await catalog.readSetting(_device);
      // Every backup run is one import: its files land in a folder named for
      // this run's timestamp (YYYYMMDDHHMMSS) under this user's folder.
      final batch = DateTime.now().toUtc().toIso8601String().replaceAll(RegExp(r'[^0-9]'),'').substring(0,14);
      await catalog.setting(_batch,batch);
      if (code == null || owner == null || device == null || batch == null) throw DriveIssue('Reconnect the owner device in Google Drive backup.');
      if (!allowed()) return;
      await catalog.db.execute('CREATE TABLE IF NOT EXISTS $_receipts (owner TEXT NOT NULL, photo TEXT NOT NULL, remote TEXT NOT NULL, PRIMARY KEY(owner,photo))');
      var cursor='', uploaded=0, missing=0;
      while (allowed()) {
        // The catalog is a durable queue; receipts survive interruption and only
        // locally copied originals are eligible (not cached previews or references).
        final rows = await catalog.db.rawQuery('SELECT p.id,p.name,p.bytes,p.extension FROM photos p WHERE p.trashed=0 AND p.id>? AND NOT EXISTS(SELECT 1 FROM $_receipts r WHERE r.owner=? AND r.photo=p.id) ORDER BY p.id LIMIT 64',[cursor,owner]);
        if (rows.isEmpty) break;
        for (final row in rows) {
          if (!allowed()) break;
          cursor = row['id'] as String;
          final file = File(catalog.original(row));
          if (!await file.exists()) {missing++; continue;}
          final rawName = p.basename((row['name'] as String).replaceAll('\\','/'));
          if (rawName.isEmpty || rawName.contains(RegExp(r'[\x00-\x1f]'))) {missing++;continue;}
          progress('Backing up originals to Drive · $uploaded verified…');
          String remote;
          try {
            remote = await client.upload(code,owner:owner,file:file,hash:cursor,size:row['bytes'] as int,
              name:rawName,device:device,batch:batch,deviceLabel:Platform.isIOS?'iPhone':'Android',allowed:()=>!_paused&&allowed());
          } on DriveFileIssue {missing++;continue;} on FileSystemException {missing++;continue;}
          await catalog.db.insert(_receipts,{'owner':owner,'photo':cursor,'remote':remote},conflictAlgorithm:ConflictAlgorithm.ignore);
          uploaded++;
        }
      }
      if (_paused || !allowed()) return;
      final count = Sqflite.firstIntValue(await catalog.db.rawQuery('SELECT count(*) FROM photos p JOIN $_receipts r ON r.photo=p.id WHERE p.trashed=0 AND r.owner=?',[owner])) ?? 0;
      progress('Google Drive: $count originals verified${missing==0?'':' · $missing originals unavailable or skipped'}');
    } on DriveIssue catch (issue) {
      if (!_paused && allowed()) progress('${issue.message} Local originals retained.');
    } catch (_) {
      if (!_paused && allowed()) progress('Drive backup interrupted. Local originals retained. Retry from Google Drive backup.');
    } finally {
      client.close();
      _client = null;
      if (_requested && allowed()) await drain(allowed:allowed,progress:progress);
    }
  }
}
