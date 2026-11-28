"""Independent Python implementation of the MNBK0001 record protocol.
Does not execute or certify the Dart implementation."""
import hashlib
import struct
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag

MAGIC=b'MNBK0001'
CHUNK=1024*1024
SALT=bytes(range(32)) # fixed fixture only; production uses random salt
HEADER=MAGIC+SALT
PASSWORD=b'a strong test passphrase'
def key(password,header):
    return AESGCM(hashlib.pbkdf2_hmac('sha256',password,header[8:],600000,32))
def nonce(i):return bytes(8)+struct.pack('>I',i)
def encode(records):
    cipher=key(PASSWORD,HEADER)
    frames=[]
    for i,(kind,data) in enumerate(records):
        frame=struct.pack('>BI',kind,len(data))
        frames.append(frame+cipher.encrypt(nonce(i),data,HEADER+nonce(i)+frame))
    return frames

def decode(data,password=PASSWORD):
    header=data[:40]
    if len(header)!=40 or header[:8]!=MAGIC:raise ValueError('header')
    cipher=key(password,header);pos=40;i=0;result=[]
    while True:
        if len(data)-pos<5:raise ValueError('truncated')
        frame=data[pos:pos+5];kind,n=struct.unpack('>BI',frame);pos+=5
        if not 1<=kind<=4 or n>CHUNK or len(data)-pos<n+16:raise ValueError('frame')
        clear=cipher.decrypt(nonce(i),data[pos:pos+n+16],header+nonce(i)+frame)
        pos+=n+16;i+=1;result.append((kind,clear))
        if kind==4:
            if clear or pos!=len(data):raise ValueError('termination')
            return result

records=[(1,b'catalog.db'),(2,b'private catalog'),(3,b''),(1,b'originals/'+b'a'*64+b'.jpg'),(2,bytes(range(256))*4096),(2,b'tail'),(3,b''),(1,b'backup.json'),(2,b'private manifest'),(3,b''),(4,b'')]
frames=encode(records);archive=HEADER+b''.join(frames)
assert decode(archive)==records
assert b'private catalog' not in archive and b'catalog.db' not in archive
print('PASS multi-chunk authenticated round trip and encrypted names')
def rejects(label,data,password=PASSWORD):
    try:decode(data,password)
    except (ValueError,InvalidTag):print('PASS '+label)
    else:raise AssertionError(label)
rejects('wrong password',archive,b'another wrong passphrase')
bad=bytearray(archive);bad[60]^=1;rejects('ciphertext tampering',bytes(bad))
rejects('record reordering',HEADER+frames[1]+frames[0]+b''.join(frames[2:]))
rejects('truncated final tag',archive[:-1])
rejects('missing final record',HEADER+b''.join(frames[:-1]))
rejects('trailing data',archive+b'extra')
bad=bytearray(archive);bad[15]^=1;rejects('salt tampering',bytes(bad))
