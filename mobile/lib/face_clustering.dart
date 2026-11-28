import 'identity_matching.dart';

const clusterThreshold=0.88;
const clusterMaxMembers=12;
const clusterWindow=256;

class UnknownFace {
  final int id;
  final String photo;
  final List<double> vector;
  UnknownFace(this.id,this.photo,List<double> vector):vector=normalizeEmbedding(vector);
}

String facePairKey(int a,int b)=>a<b?'$a:$b':'$b:$a';

/// Deterministic, bounded grouping. All members must independently match
/// every other member; a chain of weak matches cannot merge identities.
/// Never groups two detections from one photograph or rejected pairs.
List<List<UnknownFace>> groupUnknownFaces(List<UnknownFace> input,Set<String> excluded){
  if(input.length>clusterWindow)throw ArgumentError('Clustering window exceeded');
  final ordered=[...input]..sort((a,b)=>a.id.compareTo(b.id));
  final groups=<List<UnknownFace>>[];
  for(final face in ordered){
    List<UnknownFace>? best;
    var bestScore=clusterThreshold;
    for(final group in groups){
      if(group.length>=clusterMaxMembers)continue;
      double weakest=1;
      bool valid=true;
      for(final member in group){
        if(member.photo==face.photo||member.id==face.id||member.vector.length!=face.vector.length||excluded.contains(facePairKey(member.id,face.id))){valid=false;break;}
        final score=cosine(member.vector,face.vector);
        if(score<clusterThreshold){valid=false;break;}
        if(score<weakest)weakest=score;
      }
      if(valid&&(best==null||weakest>bestScore)){best=group;bestScore=weakest;}
    }
    if(best==null){groups.add([face]);}else{best.add(face);}
  }
  return groups.where((g)=>g.length>=2).toList(growable:false);
}
