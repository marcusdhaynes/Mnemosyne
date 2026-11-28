import 'dart:math' as math;
import 'package:flutter_test/flutter_test.dart';
import 'package:iris/face_clustering.dart';

UnknownFace face(int id,String photo,double angle){
  final v=List<double>.filled(128,0)..[0]=math.cos(angle)..[1]=math.sin(angle);
  return UnknownFace(id,photo,v);
}
void main(){
  test('groups compatible faces from distinct photographs deterministically',(){
    final rows=[face(3,'c',0.15),face(1,'a',0),face(2,'b',0.1)];
    expect(groupUnknownFaces(rows,{}).single.map((f)=>f.id).toList(),[1,2,3]);
  });
  test('does not merge a chain of individually similar faces',(){
    final rows=[face(1,'a',0),face(2,'b',0.4),face(3,'c',0.8)];
    expect(groupUnknownFaces(rows,{}).single.map((f)=>f.id).toList(),[1,2]);
  });
  test('same photograph and rejected pair never share a group',(){
    expect(groupUnknownFaces([face(1,'a',0),face(2,'a',0)],{}),isEmpty);
    expect(groupUnknownFaces([face(1,'a',0),face(2,'b',0)],{facePairKey(2,1)}),isEmpty);
  });
  test('bounds group sizes and window sizes',(){
    final rows=List.generate(24,(i)=>face(i+1,'photo-$i',0));
    expect(groupUnknownFaces(rows,{}).map((g)=>g.length).toList(),[12,12]);
    expect(()=>groupUnknownFaces(List.generate(257,(i)=>face(i,'$i',0)),{}),throwsArgumentError);
  });
}
