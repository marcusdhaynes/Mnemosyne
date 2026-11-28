import 'dart:math' as math;

const recognitionThreshold=0.82;
const recognitionMargin=0.08;

List<double> normalizeEmbedding(List<double> values){
  if(![128,192,512].contains(values.length)||!values.every((v)=>v.isFinite))throw ArgumentError('Invalid embedding');
  final norm=math.sqrt(values.fold<double>(0,(sum,v)=>sum+v*v));
  if(!norm.isFinite||norm<1e-9)throw ArgumentError('Degenerate embedding');
  return values.map((v)=>v/norm).toList(growable:false);
}
double cosine(List<double> a,List<double> b){
  if(a.length!=b.length)throw ArgumentError('Incompatible embeddings');
  var dot=0.0;
  for(var i=0;i<a.length;i++){dot+=a[i]*b[i];}
  return dot.clamp(-1.0,1.0).toDouble();
}
class IdentityCandidate {
  final int person,face;
  final double score;
  const IdentityCandidate(this.person,this.face,this.score);
}
/// Conservative suggestions only; scores are cosine similarity, not probabilities.
IdentityCandidate? bestIdentity(List<IdentityCandidate> matches){
  final byPerson=<int,IdentityCandidate>{};
  for(final candidate in matches){
    if(!candidate.score.isFinite)continue;
    if(!byPerson.containsKey(candidate.person)||byPerson[candidate.person]!.score<candidate.score)byPerson[candidate.person]=candidate;
  }
  final ranked=byPerson.values.toList()..sort((a,b)=>b.score.compareTo(a.score));
  if(ranked.isEmpty||ranked.first.score<recognitionThreshold)return null;
  if(ranked.length>1&&ranked.first.score-ranked[1].score<recognitionMargin)return null;
  return ranked.first;
}
