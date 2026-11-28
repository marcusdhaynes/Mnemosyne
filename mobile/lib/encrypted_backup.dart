import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';
import 'package:cryptography/cryptography.dart';
import 'package:path/path.dart' as p;
import 'catalog.dart';
import 'library_backup.dart';
import 'library_location.dart';
import 'private_stage.dart';

const encryptedChunk=1024*1024;
const encryptedIterations=600000;
const encryptedMagic='MNBK0001';
final _cipher=AesGcm.with256bits();
void _checkCancel(bool Function() cancelled){if(cancelled())throw StateError('Encrypted backup cancelled');}
Future<SecretKey> _key(String password,List<int> salt)async{
  if(password.length<12||password.length>1024)throw ArgumentError('Use a password of 12–1024 characters');
  return Pbkdf2(macAlgorithm:Hmac.sha256(),iterations:encryptedIterations,bits:256).deriveKey(secretKey:SecretKey(utf8.encode(password)),nonce:salt);
}
bool _validEntry(String name)=>name=='catalog.db'||name=='backup.json'||RegExp(r'^originals/[a-f0-9]{64}(\.[a-z0-9]{1,16})?$').hasMatch(name);
Uint8List _nonce(int index){
  if(index<0||index>=0xffffffff)throw StateError('Archive record limit');
  final nonce=Uint8List(12);ByteData.sublistView(nonce).setUint32(8,index);return nonce;
}
Uint8List _frame(int type,int size){
  final bytes=Uint8List(5);bytes[0]=type;ByteData.sublistView(bytes).setUint32(1,size);return bytes;
}
Future<Uint8List> _read(RandomAccessFile file,int count)async{
  final bytes=Uint8List(count);var offset=0;
  while(offset<count){final n=await file.readInto(bytes,offset,count);if(n==0)throw const FormatException('Truncated encrypted backup');offset+=n;}
  return bytes;
}
class _Record {
  final int type;final List<int> bytes;
  const _Record(this.type,this.bytes);
}
class _Records{
  final RandomAccessFile file;final SecretKey key;final List<int> header;
  int index=0;
  _Records(this.file,this.key,this.header);
  Future<void> write(int type,List<int> bytes)async{
    if(bytes.length>encryptedChunk)throw ArgumentError('Record too large');
    final nonce=_nonce(index++),frame=_frame(type,bytes.length);
    final box=await _cipher.encrypt(bytes,secretKey:key,nonce:nonce,aad:[...header,...nonce,...frame]);
    await file.writeFrom(frame);await file.writeFrom(box.cipherText);await file.writeFrom(box.mac.bytes);
  }
  Future<_Record> read()async{
    final nonce=_nonce(index++),frame=await _read(file,5),size=ByteData.sublistView(frame).getUint32(1);
    if(size>encryptedChunk||frame[0]<1||frame[0]>4)throw const FormatException('Invalid encrypted record');
    final bytes=await _read(file,size),tag=await _read(file,16);
    final clear=await _cipher.decrypt(SecretBox(bytes,nonce:nonce,mac:Mac(tag)),secretKey:key,aad:[...header,...nonce,...frame]);
    return _Record(frame[0],clear);
  }
}
/// Single-file authenticated container. All entry names, metadata and contents
/// are encrypted; record lengths and total archive size are not hidden.
Future<void> encryptBackupFolder(Directory backup,File target,String password,{required bool Function() cancelled,void Function(int)? progress})async{
  final random=Random.secure();
  final salt=List<int>.generate(32,(_)=>random.nextInt(256));
  final header=[...ascii.encode(encryptedMagic),...salt];
  final key=await _key(password,salt);
  await target.create(exclusive:true);
  RandomAccessFile? handle;var complete=false,count=0;
  try{
    final output=await target.open(mode:FileMode.writeOnly);handle=output;await output.writeFrom(header);
    final records=_Records(output,key,header);
    Future<void> entry(String name,File file)async{
      _checkCancel(cancelled);
      if(!_validEntry(name)||await FileSystemEntity.type(file.path,followLinks:false)!=FileSystemEntityType.file)throw const FormatException('Invalid backup asset');
      await records.write(1,utf8.encode(name));
      final input=await file.open();
      try{
        while(true){
          _checkCancel(cancelled);
          final bytes=await input.read(encryptedChunk);if(bytes.isEmpty)break;
          await records.write(2,bytes);
        }
      }finally{await input.close();}
      await records.write(3,const []);progress?.call(++count);
    }
    await entry('catalog.db',File(p.join(backup.path,'catalog.db')));
    final originals=Directory(p.join(backup.path,'originals'));
    if(await FileSystemEntity.type(originals.path,followLinks:false)!=FileSystemEntityType.directory)throw const FormatException('Invalid backup folder');
    await for(final file in originals.list(followLinks:false)){
      if(file is! File)throw const FormatException('Unexpected backup entry');
      await entry('originals/'+p.basename(file.path),file);
    }
    await entry('backup.json',File(p.join(backup.path,'backup.json')));
    _checkCancel(cancelled);await records.write(4,const []);await output.flush();complete=true;
  }finally{
    try{await handle?.close();}finally{if(!complete){try{await target.delete();}catch(_){}}}
  }
}
/// Extract only into a newly created, app-owned directory. No unauthenticated
/// bytes are written; an archive without an authenticated final record fails.
Future<void> decryptBackupFile(File source,Directory destination,String password,{required bool Function() cancelled,void Function(int)? progress})async{
  if(await FileSystemEntity.type(source.path,followLinks:false)!=FileSystemEntityType.file)throw const FormatException('Invalid encrypted backup');
  if(await destination.exists())throw StateError('Extraction destination exists');
  final input=await source.open();RandomAccessFile? output;var created=false,complete=false,count=0;
  try{
    final header=await _read(input,40);
    if(ascii.decode(header.sublist(0,8),allowInvalid:true)!=encryptedMagic)throw const FormatException('Unsupported encrypted backup');
    final key=await _key(password,header.sublist(8));
    final records=_Records(input,key,header);
    // Authenticate first record before creating any plaintext output.
    var record=await records.read();
    if(record.type!=1||utf8.decode(record.bytes)!='catalog.db')throw const FormatException('Missing catalog');
    await destination.create();created=true;await Directory(p.join(destination.path,'originals')).create();
    final seen=<String>{};var markerSeen=false;
    while(true){
      _checkCancel(cancelled);
      if(record.type==4){
        if(output!=null||record.bytes.isNotEmpty||!markerSeen||await input.position()!=await input.length())throw const FormatException('Invalid archive termination');
        complete=true;break;
      }
      if(record.type==1){
        if(output!=null||markerSeen||record.bytes.length>256)throw const FormatException('Invalid entry order');
        final name=utf8.decode(record.bytes);
        if(!_validEntry(name)||!seen.add(name))throw const FormatException('Unsafe or repeated entry');
        final file=File(p.joinAll([destination.path,...name.split('/')]));
        await file.create(exclusive:true);output=await file.open(mode:FileMode.writeOnly);
        markerSeen=name=='backup.json';
      }else if(record.type==2){
        if(output==null||record.bytes.isEmpty)throw const FormatException('Unexpected data');
        await output.writeFrom(record.bytes);
      }else if(record.type==3){
        if(output==null||record.bytes.isNotEmpty)throw const FormatException('Unexpected entry ending');
        await output.flush();await output.close();output=null;progress?.call(++count);
      }
      record=await records.read();
    }
  }finally{
    try{await output?.close();}finally{
      try{await input.close();}finally{if(created&&!complete){try{await destination.delete(recursive:true);}catch(_){}}}
    }
  }
}
class EncryptedBackupResult{
  final File file;final int originals,missing;
  const EncryptedBackupResult(this.file,this.originals,this.missing);
}
Future<EncryptedBackupResult> createEncryptedLibraryBackup(Catalog catalog,Directory parent,String password,{required bool Function() cancelled,required void Function(int,int) progress,void Function(int)? cryptoProgress})async{
  if(password.length<12||password.length>1024)throw ArgumentError('Use a password of 12–1024 characters');
  final base=await parent.resolveSymbolicLinks(),active=await catalog.root.resolveSymbolicLinks();
  if(base==active||p.isWithin(active,base))throw ArgumentError('Choose a destination outside the active library');
  final home=await libraryHome();await home.create(recursive:true);
  final scratch=await createPrivateStage(home,'crypto');
  try{
    final plain=await createLibraryBackup(catalog,scratch,cancelled:cancelled,progress:progress);
    final target=File(p.join(base,'Mnemosyne-backup-'+libraryToken()+'.mnbak'));
    await encryptBackupFolder(plain.directory,target,password,cancelled:cancelled,progress:cryptoProgress);
    return EncryptedBackupResult(target,plain.originals,plain.missing);
  }finally{await scratch.delete(recursive:true);}
}
Future<BackupResult> restoreEncryptedLibraryBackup(File source,Directory home,String password,{required bool Function() cancelled,required void Function(int,int) progress,void Function(int)? cryptoProgress})async{
  await home.create(recursive:true);
  final scratch=await createPrivateStage(home,'crypto');
  try{
    final extracted=Directory(p.join(scratch.path,'extracted'));
    await decryptBackupFile(source,extracted,password,cancelled:cancelled,progress:cryptoProgress);
    return await restoreLibraryBackup(extracted,home,cancelled:cancelled,progress:progress);
  }finally{await scratch.delete(recursive:true);}
}
