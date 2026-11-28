"""Verify the production local timeline SQL against independent SQLite fixtures."""
from pathlib import Path
import re
import sqlite3

source=(Path(__file__).resolve().parents[1]/'mobile/lib/timeline.dart').read_text()
def literal(name):
    return re.search(r'const '+name+r'="([^"\n]+)";',source).group(1)
timeline=literal('timelineDateSql')
cell=literal('locationCellSql')
day='substr('+timeline+',1,10)'
month='substr('+timeline+',1,7)'
event=day+"||':'||COALESCE(("+cell+"),'unlocated')"
db=sqlite3.connect(':memory:')
db.executescript('CREATE TABLE photos(id TEXT PRIMARY KEY,date INTEGER,trashed INTEGER DEFAULT 0);CREATE TABLE photo_metadata(photo TEXT PRIMARY KEY,captured TEXT,latitude REAL,longitude REAL);')
db.executemany('INSERT INTO photos VALUES(?,?,?)',[
 ('a',1700000000000,0),('b',1700000000000,0),('c',1700000000000,0),('d',1700000000000,0),('e',1700000000000,0),('f',1700000000000,1),('g',1700000000000,0),('h',1700000000000,0),('i',999999999999999999,0)])
db.executemany('INSERT INTO photo_metadata VALUES(?,?,?,?)',[
 ('a','2024-06-10 09:00:00',40.11,-74.11),('b','2024-06-10 17:00:00',40.12,-74.12),('c','2024-06-10 12:00:00',41.12,-74.12),('d','2024-06-11 00:00:00',None,None),('f','2024-06-10 09:00:00',40.11,-74.11),('g','2024-06-11 23:59:59',90,180),('h','2024-06-11 11:00:00',91,180)])
base=' FROM photos p LEFT JOIN photo_metadata m ON m.photo=p.id WHERE p.trashed=0'
def groups(kind,limit=60,offset=0):
    expr={'month':month,'day':day,'place':cell,'event':event}[kind]
    valid='1' if kind=='place' else '('+day+"<>'0000-01-01')"
    order='count DESC,label ASC' if kind=='place' else 'label DESC'
    return db.execute('SELECT '+expr+' AS label,COUNT(*) AS count,SUM(CASE WHEN m.captured IS NULL THEN 1 ELSE 0 END) AS fallback_count'+base+' AND '+valid+" GROUP BY label HAVING label IS NOT NULL AND label<>'' ORDER BY "+order+' LIMIT ? OFFSET ?',(limit,offset)).fetchall()
assert groups('day')==[('2024-06-11',3,0),('2024-06-10',3,0),('2023-11-14',1,1)]
assert groups('month')==[('2024-06',6,0),('2023-11',1,1)]
print('PASS day/month grouping, capture preference, fallback and invalid date exclusion')
assert ('2024-06-10:1301,1058',2,0) in groups('event')
assert ('2024-06-10:1311,1058',1,0) in groups('event')
assert ('2024-06-11:unlocated',2,0) in groups('event')
print('PASS date/area grouping and separate unknown location')
assert dict((row[0],row[1]) for row in groups('place'))=={'1301,1058':2,'1311,1058':1,'1799,3599':1}
print('PASS valid GPS boundaries and invalid GPS exclusion')
assert db.execute('SELECT p.id'+base+' AND ('+event+')=? ORDER BY p.id',('2024-06-10:1301,1058',)).fetchall()==[('a',),('b',)]
print('PASS exact event membership and trash exclusion')
assert db.execute('SELECT p.id'+base+' AND '+day+'>=? AND '+day+'<=? ORDER BY p.id',('2024-06-10','2024-06-11')).fetchall()==[(x,) for x in 'abcdgh']
print('PASS inclusive date range including end of day')
assert db.execute('SELECT p.id'+base+' AND ('+cell+') IS NOT NULL ORDER BY p.id').fetchall()==[(x,) for x in 'abcg']
print('PASS GPS filter')
whole=groups('event')
assert groups('event',2,0)+groups('event',2,2)+groups('event',2,4)==whole
print('PASS bounded group pagination')
