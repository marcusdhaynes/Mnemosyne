import 'package:flutter_test/flutter_test.dart';
import 'package:iris/identity_matching.dart';
void main(){
  test('normalizes finite nonzero supported vectors',(){
    final a=List<double>.filled(128,0)..[0]=3..[1]=4;
    final b=normalizeEmbedding(a);
    expect(b[0],closeTo(0.6,1e-8));expect(b[1],closeTo(0.8,1e-8));
    expect(cosine(b,b),closeTo(1,1e-8));
    expect(()=>normalizeEmbedding(List.filled(128,0.0)),throwsArgumentError);
    expect(()=>normalizeEmbedding(List.filled(128,double.nan)),throwsArgumentError);
    expect(()=>normalizeEmbedding([1.0]),throwsArgumentError);
  });
  test('selects a strong distinct person, not multiple samples of same person',(){
    final best=bestIdentity(const [IdentityCandidate(1,11,0.93),IdentityCandidate(1,12,0.92),IdentityCandidate(2,21,0.80)]);
    expect(best?.person,1);expect(best?.face,11);
  });
  test('abstains below threshold or when different people are too close',(){
    expect(bestIdentity(const [IdentityCandidate(1,11,0.81)]),isNull);
    expect(bestIdentity(const [IdentityCandidate(1,11,0.92),IdentityCandidate(2,21,0.90)]),isNull);
    expect(bestIdentity([]),isNull);
  });
}
